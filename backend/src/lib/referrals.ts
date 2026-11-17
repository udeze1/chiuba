import { normalizeNigerianMobile, legacyPhoneForms } from "./phone";
import { v4 as uuidv4 } from "uuid";
import { supabase } from "./supabase";
import { emitEvent } from "./events";
import { chargePlatformExpense } from "./ledger";
import { insertIdempotentTransaction } from "./idempotency";
import { getUserAccount } from "./groupAccounts";
import { getChiubaOperatingAccount } from "./platformAccounts";
import { checkDiscretionarySpend, parseDiscretionaryBlock } from "./operatingPolicy";
import { notificationProviders } from "./notificationProviders";
import { getActiveReferralRewardPolicy, computeReferralRewardAmount, type ReferralRewardTriggerType } from "./referralRewardPolicy";

// ── Referral Program (RW-04/RW-05/RL-07/RW-07) ──────────────────────────────
//
// Built on two columns that already existed and were already correctly
// designed for this — profiles.referral_code (generated at signup,
// auth.ts's createUserAccount) and profiles.referred_by (uuid, FK to
// auth.users, nullable) — but nothing ever wrote to referred_by; no
// registration flow accepted an entered code. Same "pre-provisioned, never
// finished" pattern as several earlier features this pass.
//
// This file is infrastructure only — attribution, invitation, status
// tracking, notification hooks. It does NOT decide the reward amount or
// which milestone qualifies; that's referralRewardPolicy.ts, deliberately
// kept out of code because the commercial terms aren't finalized with VFD.

export async function sendReferralInvitation(referrerUserId: string, phone: string): Promise<{ success: boolean; error?: string }> {
  const { data: referrer } = await supabase
    .from("profiles")
    .select("referral_code, full_name")
    .eq("user_id", referrerUserId)
    .maybeSingle();
  if (!referrer?.referral_code) return { success: false, error: "Referral code not found for this account" };

  // The invited number is stored in the canonical form so it can be matched when that person signs up, however it was typed.
  const canonicalPhone = normalizeNigerianMobile(phone);
  if (!canonicalPhone) return { success: false, error: "Enter a valid Nigerian mobile number" };
  phone = canonicalPhone;

  const inviterName = referrer.full_name?.split(" ")[0] ?? "A friend";
  const message = `${inviterName} invited you to Chiuba. Use code ${referrer.referral_code} when you sign up.`;

  await notificationProviders.sendSMS({ phoneNumber: phone, message }).catch(err =>
    console.error("[REFERRALS] invitation SMS failed:", (err as Error).message)
  );

  const { error } = await supabase.from("referrals").insert({ referrer_user_id: referrerUserId, referred_phone: phone });
  if (error) return { success: false, error: error.message };

  await emitEvent({
    eventType: "invitation_sent",
    aggregateId: referrerUserId,
    aggregateType: "user",
    payload: { inviteePhone: phone },
    source: "referrals",
  }).catch(err => console.error("[EVENTS] invitation_sent failed:", (err as Error).message));

  return { success: true };
}

// Called from registration (auth.ts) once a new account is fully created.
// Never blocks or fails signup — an invalid/unknown code is silently
// ignored, same fire-and-forget posture as consent recording.
export async function linkReferralOnSignup(newUserId: string, newUserPhone: string, referredByCode: string | undefined | null): Promise<void> {
  if (!referredByCode) return;

  const { data: referrer } = await supabase
    .from("profiles")
    .select("user_id")
    .eq("referral_code", referredByCode)
    .maybeSingle();
  if (!referrer || referrer.user_id === newUserId) return; // unknown code, or self-referral

  await supabase.from("profiles").update({ referred_by: referrer.user_id }).eq("user_id", newUserId);

  // Reconcile with a real prior in-app invite if one exists (matched by
  // phone) — otherwise this is organic code-sharing with no tracked invite
  // to reconcile, so a fresh 'joined' row is the real record.
  const { data: existingInvite } = await supabase
    .from("referrals")
    .select("id")
    .eq("referrer_user_id", referrer.user_id)
    .in("referred_phone", legacyPhoneForms(newUserPhone))      // invitations stored before the canonical form may be 0801.../234801...
    .eq("status", "invited")
    .maybeSingle();

  if (existingInvite) {
    await supabase.from("referrals").update({
      status: "joined", referred_user_id: newUserId, joined_at: new Date().toISOString(),
    }).eq("id", existingInvite.id);
  } else {
    await supabase.from("referrals").insert({
      referrer_user_id: referrer.user_id, referred_phone: newUserPhone,
      referred_user_id: newUserId, status: "joined", joined_at: new Date().toISOString(),
    });
  }
}

// Called from every real milestone a referred user can hit — first
// contribution (routes/groups.ts), KYC verified (routes/auth.ts), first
// payout (payoutEngine.ts). Which one actually credits a reward is entirely
// down to the active referral_reward_policies row's triggerType — the other
// two call sites no-op for that same referral. Never signup alone,
// deliberately, so a fake/dormant referred account never earns its referrer
// a reward regardless of which trigger is configured active.
//
// Idempotent: only ever finds a 'joined' row (never re-matches one already
// 'rewarded'), so calling this twice for the same user/trigger is safe, and
// calling it for a different trigger after another already rewarded is
// also safe (status is already 'rewarded' by then).
export async function creditReferralRewardIfEligible(
  referredUserId: string,
  triggerType: ReferralRewardTriggerType,
  context: { baseAmount?: number } = {}
): Promise<void> {
  const policy = await getActiveReferralRewardPolicy();
  if (!policy || policy.config.triggerType !== triggerType) return;

  const { data: referral } = await supabase
    .from("referrals")
    .select("id, referrer_user_id")
    .eq("referred_user_id", referredUserId)
    .eq("status", "joined")
    .maybeSingle();
  if (!referral) return;

  const referrerAccount = await getUserAccount(referral.referrer_user_id);
  if (!referrerAccount) return;

  const rewardAmount = computeReferralRewardAmount(policy.config, context.baseAmount);
  if (rewardAmount <= 0) return;

  // OPERATING-ACCOUNT RULE 3 (D-MF-29): a referral reward is DISCRETIONARY spending. It is refused BEFORE any claim row exists unless the operating floor and monthly budget are configured and it fits inside them
  // (an unreadable policy also blocks: fail closed). The referral stays 'joined', so it can be paid later once funding and budget allow. The database repeats the check authoritatively inside
  // process_platform_expense after locking the accounts, so concurrent rewards cannot overspend together. Customer obligations (refunds, reversals) are never gated.
  const gate = await checkDiscretionarySpend(rewardAmount);
  if (!gate.allowed) {
    console.warn(`[REFERRALS] reward of ₦${rewardAmount} for referral ${referral.id} NOT paid (${gate.reason}): ${gate.message}`);
    return;
  }

  const transactionId = uuidv4();
  const reference = `RWD-${Date.now()}-${Math.random().toString(36).substring(2, 8).toUpperCase()}`;
  // Deterministic key — one referral can only ever pay one reward, so the
  // referral's own id is the natural idempotency key. Closes the real race
  // the "status='joined'" pre-check alone can't: two concurrent triggers
  // (e.g. first_contribution firing twice under a retry) both reading
  // 'joined' before either's status UPDATE below commits would otherwise
  // both reach this insert and double-credit.
  const idempotencyKey = `referral-reward-${referral.id}`;
  let rewardTransactionId = transactionId;

  try {
    const txInsert = await insertIdempotentTransaction({
      id: transactionId,
      reference,
      transaction_type: "reward",
      status: "success",
      total_amount: rewardAmount,
      currency: "NGN",
      initiated_by: referral.referrer_user_id,
      idempotency_key: idempotencyKey,
      metadata: { referralId: referral.id, referredUserId, policyId: policy.id, triggerType },
    });
    rewardTransactionId = txInsert.transaction.transactionId;
    if (txInsert.isReplay && txInsert.transaction.status === "failed") {
      // An earlier attempt was refused by the discretionary gate and closed as failed with no ledger entry: reopen THE SAME claim (same id, same key), so this referral can only ever get one reward.
      await supabase.from("transactions").update({ status: "success" }).eq("id", rewardTransactionId).eq("status", "failed");
    }
    if (txInsert.isReplay) {
      // Another concurrent call already created this exact reward's
      // transaction row — but the row existing doesn't prove the credit
      // itself posted (insertIdempotentTransaction and chargePlatformExpense
      // are two separate calls below; a prior run could have created the
      // row then failed the credit). Verify the real ledger entry exists
      // before treating this as already handled.
      const { data: existingEntry } = await supabase
        .from("ledger_entries")
        .select("id")
        .eq("transaction_id", rewardTransactionId)
        .limit(1)
        .maybeSingle();
      if (existingEntry) return;
    }
    // Funded FROM chiuba_operating, not a one-sided credit from nowhere — a
    // reward is a real business expense. Atomic (debit operating + credit
    // referrer, one RPC); the operating debit is deliberately allowed to go
    // negative — see docs/archive/ACCOUNT_ARCHITECTURE_AUDIT.md.
    const operatingAccount = await getChiubaOperatingAccount();
    if (!operatingAccount) throw new Error("chiuba_operating account not found");
    await chargePlatformExpense({
      operatingAccountId: operatingAccount.id,
      recipientAccountId: referrerAccount.id,
      transactionId: rewardTransactionId,
      amount: rewardAmount,
      description: "Referral reward",
    });
  } catch (err) {
    const block = parseDiscretionaryBlock(err);
    if (block.blocked) {
      // The pre-check passed but the authoritative database check refused (a concurrent reward used the room). The claim row has no ledger entry, so it must not stay "success": close it as failed with the reason.
      // The referral stays 'joined' and the same claim is reopened if it is paid later.
      await supabase.from("transactions").update({ status: "failed", metadata: { referralId: referral.id, referredUserId, policyId: policy.id, triggerType, discretionaryBlocked: true, blockedReason: block.reason } }).eq("id", rewardTransactionId).eq("status", "success");
      console.warn(`[REFERRALS] reward for referral ${referral.id} refused by the database gate (${block.reason}): ${block.message}`);
      return;
    }
    console.error("[REFERRALS] reward crediting failed:", (err as Error).message);
    return;
  }

  await supabase.from("referrals").update({
    status: "rewarded", reward_amount: rewardAmount, rewarded_at: new Date().toISOString(),
  }).eq("id", referral.id);

  const { data: referredProfile } = await supabase.from("profiles").select("full_name").eq("user_id", referredUserId).maybeSingle();
  const referredName = referredProfile?.full_name?.split(" ")[0] ?? "your referral";

  await Promise.all([
    emitEvent({
      eventType: "referral_reward_earned",
      aggregateId: referral.referrer_user_id,
      aggregateType: "user",
      payload: { referredName },
      amount: rewardAmount,
      transactionId: rewardTransactionId,
      initiatedBy: referral.referrer_user_id,
      source: "referrals",
    }),
    emitEvent({
      eventType: "referral_milestone_achieved",
      aggregateId: referral.referrer_user_id,
      aggregateType: "user",
      payload: { referredName },
      initiatedBy: referral.referrer_user_id,
      source: "referrals",
    }),
    emitEvent({
      eventType: "reward_earned",
      aggregateId: referral.referrer_user_id,
      aggregateType: "user",
      payload: { rewardName: "Referral Bonus" },
      amount: rewardAmount,
      transactionId: rewardTransactionId,
      initiatedBy: referral.referrer_user_id,
      source: "referrals",
    }),
  ]).catch(err => console.error("[EVENTS] referral reward events failed:", (err as Error).message));
}
