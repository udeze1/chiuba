import "../tests/guard/assertScriptTarget";
/**
 * CHiUBA — Launch-Readiness Audit (2026-08-05): live verification of the
 * "claim-then-move-money-separately, replay assumes success" defect class
 * found and fixed this pass across strandedTransactionRecovery.ts,
 * referrals.ts, payoutEngine.ts, emergencyFundDebt.ts, and the shared
 * describeIdempotentReplay() helper (wallet/utilities/groups/admin).
 *
 * Verifies:
 *   A. describeIdempotentReplay(): success → 200/success:true, failed →
 *      200/success:false+requiresRetry, pending → 202/success:true (still
 *      processing, not a false confirmation either way).
 *   B. strandedTransactionRecovery: a reversal transaction row that exists
 *      (idempotency claim landed) but has NO ledger entry (the credit never
 *      posted) is completed on the next run, not wrongly marked "reversed"
 *      with the money never having moved.
 *   C. referrals.ts: a reward transaction row that exists but has no ledger
 *      entry is completed on retry, not silently skipped forever.
 *   D. payoutEngine.executeGroupPayout: a payout transaction stuck at
 *      'pending' (crashed before the RPC ran) returns ok:false on replay —
 *      NOT ok:true — so the scheduler's "retried automatically" fallback
 *      actually retries it instead of marking the cycle permanently done.
 *   E. emergencyFundDebt.voluntarilyRepayDebt: same ok:false-on-stuck-replay
 *      check.
 *
 * Requires the backend running locally on port 3000 (npm run dev) only for
 * environment/env parity; no HTTP calls are made — these are direct
 * function-level checks against live Supabase, same convention as every
 * other verify_*.ts this session.
 *
 * Run: npx ts-node --transpile-only scripts/verify_launch_readiness_replay_fixes.ts
 */

import path from "path";
import dotenv from "dotenv";
dotenv.config({ path: path.join(__dirname, "../.env") });

import { v4 as uuidv4 } from "uuid";
import { supabase } from "../src/lib/supabase";
import { getUserAccount } from "../src/lib/groupAccounts";
import { describeIdempotentReplay } from "../src/lib/idempotency";
import { recoverStrandedTransactions } from "../src/lib/strandedTransactionRecovery";
import { creditReferralRewardIfEligible } from "../src/lib/referrals";
import { executeGroupPayout } from "../src/lib/payoutEngine";
import { voluntarilyRepayDebt } from "../src/lib/emergencyFundDebt";

let failures = 0;
function check(label: string, pass: boolean, detail?: unknown) {
  if (pass) { console.log(`  PASS  ${label}`); }
  else { failures++; console.log(`  FAIL  ${label}`); if (detail !== undefined) console.log(`        ${JSON.stringify(detail)}`); }
}

async function createSignedInUser(emailPrefix: string) {
  const unique = `${Date.now()}${Math.floor(Math.random() * 1000)}`;
  const email = `${emailPrefix}-${unique}@chiuba-launch-verify.test`;
  const phone = `+2347${unique.slice(-9).padStart(9, "0")}`;
  const { data: created, error } = await supabase.auth.admin.createUser({ email, phone, password: `Verify!${unique}`, email_confirm: true, phone_confirm: true });
  if (error || !created.user) throw new Error(`createUser failed: ${error?.message}`);
  const userId = created.user.id;
  const accountNumber = unique.slice(-10).padStart(10, "0");
  const referralCode = `ZZL-${unique.slice(-6)}`;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { error: rpcError } = await (supabase as any).rpc("create_user_onboarding", {
    p_user_id: userId, p_phone: phone, p_email: email, p_full_name: `ZZ_TEST_LAUNCH_VERIFY (${emailPrefix})`,
    p_account_number: accountNumber, p_referral_code: referralCode,
  });
  if (rpcError) throw new Error(`onboarding failed: ${rpcError.message}`);
  return { userId, accountNumber };
}

async function main() {
  console.log("\n=== A. describeIdempotentReplay() response shaping ===");
  {
    const r1 = describeIdempotentReplay({ transactionId: "tx-1", status: "success", reference: "REF-1" }, "transfer");
    check("success replay -> 200 success:true", r1.statusCode === 200 && r1.body.success === true, r1);

    const r2 = describeIdempotentReplay({ transactionId: "tx-2", status: "failed", reference: "REF-2" }, "transfer");
    check("failed replay -> 200 success:false requiresRetry:true", r2.statusCode === 200 && r2.body.success === false && r2.body.requiresRetry === true, r2);

    const r3 = describeIdempotentReplay({ transactionId: "tx-3", status: "pending", reference: "REF-3" }, "transfer");
    check("pending replay -> 202, not a confirmed outcome either way", r3.statusCode === 202 && r3.body.status === "pending", r3);

    const r4 = describeIdempotentReplay({ transactionId: "tx-4", status: "reversed", reference: "REF-4" }, "withdrawal");
    check("reversed replay -> 200 success:true (original attempt did complete)", r4.statusCode === 200 && r4.body.success === true, r4);
  }

  console.log("\n=== B. strandedTransactionRecovery: completes an interrupted reversal ===");
  {
    const user = await createSignedInUser("stranded");
    const account = await getUserAccount(user.userId);
    if (!account) throw new Error("no account for stranded test user");

    const originalTxId = uuidv4();
    await supabase.from("transactions").insert({
      id: originalTxId, reference: `ZZORIG-${Date.now()}`, transaction_type: "withdrawal", status: "failed",
      total_amount: 500, currency: "NGN", initiated_by: user.userId,
      metadata: { account_id: account.id, requiresManualReview: true, manualReviewReason: "reversal_failed_after_provider_failure" },
    });

    // Simulate a PRIOR recovery run that created the reversal transaction
    // claim but crashed before creditAccount() posted the ledger entry —
    // exactly the gap the fix closes.
    const reversalTxId = uuidv4();
    await supabase.from("transactions").insert({
      id: reversalTxId, reference: `ZZRCV-${Date.now()}`, transaction_type: "reversal", status: "pending",   // W5 (Day 78): a crashed earlier run leaves a PENDING claim (the insert guard refuses a success row without ledger entries)
      total_amount: 500, currency: "NGN", initiated_by: user.userId,
      idempotency_key: `recovery-reversal-${originalTxId}`,
      metadata: { originalTransactionId: originalTxId, reason: "stranded_transaction_recovery" },
    });

    const { data: entriesBefore } = await supabase.from("ledger_entries").select("id").eq("transaction_id", reversalTxId);
    check("precondition: no ledger entry exists yet for the phantom reversal", (entriesBefore ?? []).length === 0);

    const result = await recoverStrandedTransactions();
    check("recovery run reports at least 1 recovered", result.recovered >= 1, result);

    const { data: entriesAfter } = await supabase.from("ledger_entries").select("id, amount, entry_type").eq("transaction_id", reversalTxId);
    check("ledger entry now exists for the previously-phantom reversal", (entriesAfter ?? []).length === 1 && entriesAfter![0].amount === 500 && entriesAfter![0].entry_type === "credit", entriesAfter);

    const { data: originalAfter } = await supabase.from("transactions").select("status").eq("id", originalTxId).maybeSingle();
    check("original stuck transaction now marked reversed", originalAfter?.status === "reversed", originalAfter);

    const { data: acctAfter } = await supabase.from("accounts").select("balance").eq("id", account.id).maybeSingle();
    check("user actually received the ₦500 credit", (acctAfter?.balance ?? 0) >= 500, acctAfter);

    // Idempotency: running it again must not double-credit.
    const result2 = await recoverStrandedTransactions();
    const { data: entriesFinal } = await supabase.from("ledger_entries").select("id").eq("transaction_id", reversalTxId);
    check("second run does not double-credit (still exactly 1 ledger entry)", (entriesFinal ?? []).length === 1, { result2, entriesFinal });
  }

  console.log("\n=== C. referrals.ts: completes an interrupted reward credit ===");
  {
    const referrer = await createSignedInUser("referrer");
    const referred = await createSignedInUser("referred");

    const { data: policy } = await supabase.from("referral_reward_policies").select("id, config").eq("is_active", true).maybeSingle();
    if (!policy) {
      console.log("  SKIP  no active referral_reward_policies row — cannot exercise this path live");
    } else {
      const referralId = uuidv4();
      await supabase.from("referrals").insert({
        id: referralId, referrer_user_id: referrer.userId, referred_user_id: referred.userId, status: "joined",
      });

      const rewardTxId = uuidv4();
      const idempotencyKey = `referral-reward-${referralId}`;
      await supabase.from("transactions").insert({
        id: rewardTxId, reference: `ZZRWD-${Date.now()}`, transaction_type: "reward", status: "pending",   // W5 (Day 78): a crashed earlier run leaves a PENDING claim (the insert guard refuses a success row without ledger entries)
        total_amount: 100, currency: "NGN", initiated_by: referrer.userId, idempotency_key: idempotencyKey,
        metadata: { referralId, referredUserId: referred.userId, policyId: policy.id, triggerType: (policy.config as { triggerType?: string })?.triggerType ?? "first_contribution" },
      });

      const { data: entriesBefore } = await supabase.from("ledger_entries").select("id").eq("transaction_id", rewardTxId);
      check("precondition: no ledger entry exists yet for the phantom reward", (entriesBefore ?? []).length === 0);

      const triggerType = ((policy.config as { triggerType?: string })?.triggerType ?? "first_contribution") as Parameters<typeof creditReferralRewardIfEligible>[1];
      await creditReferralRewardIfEligible(referred.userId, triggerType, { baseAmount: 1000 });

      const { data: entriesAfter } = await supabase.from("ledger_entries").select("id").eq("transaction_id", rewardTxId);
      check("ledger entry now exists for the previously-phantom reward", (entriesAfter ?? []).length >= 1, entriesAfter);

      const { data: referralAfter } = await supabase.from("referrals").select("status").eq("id", referralId).maybeSingle();
      check("referral now marked rewarded", referralAfter?.status === "rewarded", referralAfter);
    }
  }

  console.log("\n=== D. payoutEngine.executeGroupPayout: ok:false on a stuck-pending replay ===");
  {
    const fakeGroupId = uuidv4();
    const fakeUserId = uuidv4();
    const cycle = 1;
    const idempotencyKey = `group-payout-${fakeGroupId}-cycle-${cycle}`;
    const stuckTxId = uuidv4();
    await supabase.from("transactions").insert({
      id: stuckTxId, reference: `ZZPAY-${Date.now()}`, transaction_type: "payout", status: "pending",
      total_amount: 1000, currency: "NGN", initiated_by: fakeUserId, idempotency_key: idempotencyKey,
      metadata: { group_id: fakeGroupId },
    });

    const result = await executeGroupPayout({ groupId: fakeGroupId, recipientUserId: fakeUserId, idempotencyKey, initiatedBy: null });
    check("stuck-pending replay returns ok:false (not a false ok:true)", result.ok === false, result);
    if (!result.ok) {
      check("ok:false carries a 409 and mentions the real status", result.httpStatus === 409 && /pending/.test(result.error), result);
    }
  }

  console.log("\n=== E. emergencyFundDebt.voluntarilyRepayDebt: ok:false on a stuck-pending replay ===");
  {
    const fakeUserId = uuidv4();
    const idempotencyKey = `zz-efrepay-test-${Date.now()}`;
    const stuckTxId = uuidv4();
    await supabase.from("transactions").insert({
      id: stuckTxId, reference: `ZZEFR-${Date.now()}`, transaction_type: "emergency_fund_repayment", status: "pending",
      total_amount: 100, currency: "NGN", initiated_by: fakeUserId, idempotency_key: idempotencyKey,
      metadata: {},
    });

    const result = await voluntarilyRepayDebt({ userId: fakeUserId, debtId: uuidv4(), amount: 100, idempotencyKey });
    check("stuck-pending replay returns ok:false (not a false ok:true)", result.ok === false, result);
  }

  console.log(`\n${failures === 0 ? "ALL CHECKS PASSED" : `${failures} CHECK(S) FAILED`}\n`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch(err => {
  console.error("Verification script crashed:", err);
  process.exit(1);
});
