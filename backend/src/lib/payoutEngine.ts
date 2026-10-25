import { v4 as uuidv4 } from "uuid";
import { readAll } from "./pagedRead";
import { supabase } from "./supabase";
import { emitEvent } from "./events";
import { transferBetweenAccounts, processGroupPayoutWithDebtRepayment } from "./ledger";
import { recordOutcome } from "./outcomes";
import { emitSignal, RULES } from "./signals";
import { triggerGroupHealth } from "./groupHealth";
import { triggerGroupBehavior } from "./groupBehavior";
import { enforceRules } from "./rules";
import { triggerLiquidityEvent } from "./treasury";
import { findIdempotentReplay, insertIdempotentTransaction } from "./idempotency";
import { openCycle, awardMilestone } from "./groupCycles";
import { isWithinGracePeriod, isOverdueByMoreThan } from "./groupCalendar";
import {
  getUserAccount,
  getGroupPoolAccount,
  getGroupEmergencyFundAccount,
  EMERGENCY_FUND_CONTRIBUTION_RATE,
} from "./groupAccounts";
import { scoreToBand } from "./trust";
import { rankByCriteria, payoutRankCriteria } from "./payoutRanking";
import { ENABLE_PAID_EARLY_ACCESS } from "../config/groupSavingsConfig";
import { creditReferralRewardIfEligible } from "./referrals";
import { reconcileEmergencyFundDebtsForCycle, getOutstandingDebtsForMemberInGroup } from "./emergencyFundDebt";

// The single payout-execution path — always system-triggered (Payout System
// item 1: a leader never chooses, approves, executes, or triggers a
// payout). `initiatedBy` is null for a true scheduled-engine run — same
// "system-driven, not a person" convention groupMembership.ts's
// removeDefaultingMember() already uses for events (which correctly omit
// initiatedBy). The transactions table still needs one concrete actor for
// its own audit column, though, so system-triggered payouts record the
// recipient's own id there (the real party the ledger entry is for).
export type ExecuteGroupPayoutParams = {
  groupId: string;
  recipientUserId: string;
  idempotencyKey?: string;
  initiatedBy: string | null;
  // Audit item 10 — "Recipient Selected" / "Early Payout Executed": set by
  // the caller when recipientUserId differs from this cycle's originally
  // scheduled recipient, so payout_requested/payout_completed carry the
  // full "who was supposed to get paid, who actually did, and why" record
  // rather than silently only showing the final result.
  promotionContext?: { originalScheduledUserId: string; reason: "missed_contribution" | "paid_early_access" };
};

export type ExecuteGroupPayoutResult =
  | {
      ok: true;
      idempotentReplay?: true;
      transactionId: string;
      reference: string | null;
      amount: number;
      recipientNewBalance?: number;
      groupPoolBalance?: number;
      emergencyFundToppedUp?: number;
    }
  | { ok: false; httpStatus: number; error: string };

// ── Resuming an unfinished payout (stuck-payout recovery) ──────────────────────────────────────────────────────
// A payout is a chain of steps: record the transaction (pending), move the money (one atomic ledger call), then do
// the bookkeeping (mark success, mark the member collected, complete the cycle, advance to the next). Every step
// after the first can fail or be cut short on its own. The deterministic per-cycle key stops a SECOND payout, but it
// also used to freeze an unfinished one forever: the scheduler's next run found its own earlier row, said "still
// pending, no funds moved", and never tried again. So a cycle could stall for good after one transient failure.
//
// Now an earlier attempt for the SAME cycle is resumed, but only when it is provably not still running, and exactly
// once:
//   * its row has not been touched for PAYOUT_RESUME_LEASE_MS (otherwise another run is probably still working: wait);
//   * we win an atomic compare-and-set on its updated_at (of any number of overlapping runs, one matches);
//   * the ledger is checked first. If the payout's entries are already there the money moved, so only the unfinished
//     bookkeeping is completed and nothing is paid again; if they are not there nothing moved, so the same transaction
//     is simply retried.
// An attempt that belongs to an EARLIER cycle (the key carries the cycle number) is never resumed here.
const PAYOUT_RESUME_LEASE_MS = 5 * 60 * 1000;

type PayoutResume = { transactionId: string; reference: string | null; moneyAlreadyMoved: boolean };
type ResumeDecision =
  | { kind: "done" }
  | { kind: "busy"; status: string }
  | { kind: "resume"; resume: PayoutResume };

async function decidePayoutResume(p: {
  attempt: { transactionId: string; status: string; reference: string | null };
  idempotencyKey: string | undefined;
  groupCurrentCycle: number;
}): Promise<ResumeDecision> {
  const m = /-cycle-(\d+)$/.exec(p.idempotencyKey ?? "");
  const attemptCycle = m ? Number(m[1]) : null;
  const finished = p.attempt.status === "success";

  // No cycle in the key (a hand-made key), or the attempt is for a cycle the group has already moved past:
  // exactly the old behaviour.
  if (attemptCycle === null || attemptCycle !== p.groupCurrentCycle) {
    return finished ? { kind: "done" } : { kind: "busy", status: p.attempt.status };
  }
  if (!finished && p.attempt.status !== "pending" && p.attempt.status !== "processing") {
    return { kind: "busy", status: p.attempt.status };
  }

  const { data: tx } = await supabase.from("transactions").select("updated_at").eq("id", p.attempt.transactionId).maybeSingle();
  if (!tx) return { kind: "busy", status: p.attempt.status };

  // A success whose group is STILL on that cycle means the bookkeeping never advanced it. A fresh one is a run that is
  // finishing right now: leave it alone.
  if (Date.now() - new Date(tx.updated_at as string).getTime() < PAYOUT_RESUME_LEASE_MS) {
    return finished ? { kind: "done" } : { kind: "busy", status: p.attempt.status };
  }

  const { data: claimed } = await supabase
    .from("transactions")
    .update({ updated_at: new Date().toISOString() })
    .eq("id", p.attempt.transactionId)
    .eq("updated_at", tx.updated_at as string)
    .select("id");
  if (!claimed || claimed.length !== 1) return finished ? { kind: "done" } : { kind: "busy", status: p.attempt.status };

  const { data: entry } = await supabase.from("ledger_entries").select("id").eq("transaction_id", p.attempt.transactionId).limit(1).maybeSingle();
  return { kind: "resume", resume: { transactionId: p.attempt.transactionId, reference: p.attempt.reference, moneyAlreadyMoved: finished || !!entry } };
}

/** The balances a finished payout left, read back from its own ledger entries (used when only bookkeeping is resumed). */
async function readPayoutResultFromLedger(transactionId: string, poolAccountId: string, recipientAccountId: string) {
  const { data: entries } = await supabase
    .from("ledger_entries")
    .select("account_id, entry_type, balance_before, balance_after")
    .eq("transaction_id", transactionId);
  const pool = (entries ?? []).find(e => e.account_id === poolAccountId && e.entry_type === "debit");
  const recipient = (entries ?? []).find(e => e.account_id === recipientAccountId && e.entry_type === "credit");
  const { data: acct } = await supabase.from("accounts").select("balance").eq("id", recipientAccountId).maybeSingle();
  return {
    senderBalanceBefore: Number(pool?.balance_before ?? 0),
    senderBalanceAfter: Number(pool?.balance_after ?? 0),
    recipientBalanceBefore: Number(recipient?.balance_before ?? acct?.balance ?? 0),
    recipientBalanceAfter: Number(recipient?.balance_after ?? acct?.balance ?? 0),
  };
}

/** Successful payouts for this group, counting this one: an idempotent total, safe to recompute on a resumed payout. */
async function countGroupPayouts(groupId: string, includingTransactionId: string): Promise<number> {
  const { data } = await supabase
    .from("transactions").select("id")
    .eq("transaction_type", "payout").eq("status", "success")
    .contains("metadata", { group_id: groupId });
  return new Set([...(data ?? []).map(r => r.id as string), includingTransactionId]).size;
}

export async function executeGroupPayout(params: ExecuteGroupPayoutParams): Promise<ExecuteGroupPayoutResult> {
  const { groupId, recipientUserId, idempotencyKey, initiatedBy, promotionContext } = params;
  // transactions.initiated_by needs one concrete real user id — events,
  // below, still correctly omit initiatedBy for system runs.
  const actorId = initiatedBy ?? recipientUserId;
  // Populated once computed inside the try block below — GS-12's failure
  // notification needs the real attempted amount, not a blank/zero one, but
  // `payoutAmount` itself is block-scoped to try and unreachable from catch.
  let payoutAmountForFailureReport: number | undefined;

  try {
    const replay = await findIdempotentReplay(idempotencyKey);
    if (replay) {
      // Real defect found on re-audit (2026-08-05): this unconditionally
      // reported ok:true regardless of the replayed row's real status. This
      // job's own caller treats ok:true as "executed" and never retries that
      // cycle again — but the row is inserted 'pending' below and only
      // flipped to 'success' after the payout RPC completes; a crash/throw
      // in between (the RPC is atomic, so it either fully lands or never
      // touches the ledger at all) leaves it stuck 'pending' forever, and
      // this branch was permanently reporting that non-payout as done,
      // silently skipping the member's entire rotation payout for good.
      // ok:false here lets the existing "not yet payable, retried
      // automatically on the next run" fallback do exactly what it's for.
      // Stuck-payout recovery: an unfinished earlier attempt for the SAME cycle is no longer frozen. It is decided
      // below, once the group's current cycle is known (see decidePayoutResume). Only a status that is neither
      // finished nor in progress (e.g. failed) is still refused outright.
      if (replay.status !== "success" && replay.status !== "pending" && replay.status !== "processing") {
        return { ok: false, httpStatus: 409, error: `A previous payout attempt for this cycle is ${replay.status} — no funds were moved` };
      }
    }

    const { data: group, error: groupError } = await supabase
      .from("groups")
      .select("id, name, status, contribution_amount, current_member_count, total_payouts_completed, current_cycle, total_cycles_planned")
      .eq("id", groupId)
      .single();

    if (groupError || !group) {
      return { ok: false, httpStatus: 404, error: "Group not found" };
    }
    if (group.status !== "active") {
      return { ok: false, httpStatus: 400, error: "Group is not active" };
    }

    let resume: PayoutResume | null = null;
    if (replay) {
      const decision = await decidePayoutResume({ attempt: replay, idempotencyKey, groupCurrentCycle: group.current_cycle ?? 1 });
      if (decision.kind === "done") {
        return { ok: true, idempotentReplay: true, transactionId: replay.transactionId, reference: replay.reference, amount: 0 };
      }
      if (decision.kind === "busy") {
        return { ok: false, httpStatus: 409, error: `A previous payout attempt for this cycle is still ${decision.status} and may still be running — nothing was paid twice` };
      }
      resume = decision.resume;
    }
    const moneyAlreadyMoved = resume?.moneyAlreadyMoved === true;

    const { data: recipientMember, error: recipientError } = await supabase
      .from("group_members")
      .select("id, status, payout_collected")
      .eq("group_id", groupId)
      .eq("user_id", recipientUserId)
      .single();

    if (recipientError || !recipientMember) {
      return { ok: false, httpStatus: 404, error: "Recipient is not a member of this group" };
    }
    if (recipientMember.status !== "active") {
      return { ok: false, httpStatus: 400, error: "Recipient membership is not active" };
    }
    if (recipientMember.payout_collected && !resume) {
      return { ok: false, httpStatus: 400, error: "This member has already received their payout this cycle" };
    }

    const currentCycle = group.current_cycle ?? 1;

    const { data: cycleRow } = await supabase
      .from("group_cycles")
      .select("id, cycle_number, payout_recipient_user_id")
      .eq("group_id", groupId)
      .eq("cycle_number", currentCycle)
      .maybeSingle();

    // payout_order_type is no longer read here — every group's schedule
    // comes from the same activation-time ranking regardless of what that
    // column says (Payout System item 3: manual order no longer exists as
    // a real behavior).
    const hasRealSchedule = !!cycleRow?.payout_recipient_user_id;

    if (hasRealSchedule && cycleRow!.payout_recipient_user_id !== recipientUserId) {
      return {
        ok: false, httpStatus: 400,
        error: `It's not this member's turn yet. This group's automatic rotation has a different member assigned to cycle ${currentCycle}.`,
      };
    }

    const netPerMemberContribution = group.contribution_amount - Math.round(group.contribution_amount * EMERGENCY_FUND_CONTRIBUTION_RATE);
    const payoutAmount = netPerMemberContribution * (group.current_member_count ?? 0);
    payoutAmountForFailureReport = payoutAmount;

    // AML risk-state check on the recipient — payout moves money into their
    // control. CBN daily/balance limits deliberately don't apply — internal
    // pool→wallet move, not new money entering the regulated system.
    const payoutRule = await enforceRules(recipientUserId, "payout", { amount: payoutAmount, groupId });
    if (!payoutRule.allowed) {
      return { ok: false, httpStatus: 403, error: payoutRule.reason };
    }

    const poolAccount = await getGroupPoolAccount(groupId);
    if (!poolAccount) {
      return { ok: false, httpStatus: 404, error: "Group pool account not found" };
    }

    let emergencyFundToppedUp = 0;
    if (!moneyAlreadyMoved && poolAccount.balance < payoutAmount) {
      // Emergency Fund reliability fix, Bug A (2026-10-03): the old version
      // computed topUpAmount from the POOL'S AGGREGATE shortfall and
      // disbursed unconditionally on every call -- a retry of a still-
      // underfunded cycle would drain MORE of the Emergency Fund for the
      // exact same already-covered missed obligation(s), confirmed live.
      //
      // Fix: one EF coverage event per missed obligation, ever, enforced by
      // an atomic per-row claim -- NOT a group+cycle-level lock, since
      // multiple different members can legitimately miss in the same cycle
      // and each one's coverage is independently eligible (confirmed from
      // real data: a single disbursement can already span several missed
      // members at once). The claim is the conditional UPDATE itself
      // (WHERE status='missed' AND ef_coverage_claimed_at IS NULL) --
      // database-enforced, survives concurrent callers and process
      // restarts, not an in-memory flag.
      const { data: missedForClaim } = await supabase
        .from("group_cycle_contributions")
        .select("id")
        .eq("group_id", groupId)
        .eq("cycle_number", currentCycle)
        .eq("status", "missed")
        .is("ef_coverage_claimed_at", null);

      const claimedIds: string[] = [];
      const claimTimestamp = new Date().toISOString();
      for (const row of missedForClaim ?? []) {
        const { data: claimed } = await supabase
          .from("group_cycle_contributions")
          .update({ ef_coverage_claimed_at: claimTimestamp })
          .eq("id", row.id)
          .eq("status", "missed")
          .is("ef_coverage_claimed_at", null)
          .select("id");
        if (claimed && claimed.length > 0) claimedIds.push(row.id);
      }

      // Scoped to exactly the obligations claimed by THIS call -- not the
      // pool's whole aggregate gap, which could include members already
      // covered by an earlier attempt (whose share the pool should already
      // reflect) or a gap unrelated to a missed contribution at all.
      if (claimedIds.length > 0) {
        const amountNeededForNewClaims = claimedIds.length * netPerMemberContribution;
        const emergencyFundAccount = await getGroupEmergencyFundAccount(groupId);
        const efBalance = emergencyFundAccount?.balance ?? 0;
        const topUpAmount = emergencyFundAccount ? Math.min(amountNeededForNewClaims, efBalance) : 0;

        if (emergencyFundAccount && topUpAmount > 0) {
          const efTransactionId = uuidv4();
          try {
            // Pending-first, same convention as every other real money
            // movement in this codebase (e.g. wallet.ts's transfer route) --
            // the prior version inserted this row as already "success"
            // before the transfer was even attempted, so a thrown transfer
            // would have left a real transaction row claiming success with
            // no corresponding ledger movement behind it.
            await supabase.from("transactions").insert({
              id: efTransactionId,
              reference: `EFD-${Date.now()}-${Math.random().toString(36).substring(2, 8).toUpperCase()}`,
              transaction_type: "emergency_fund_disbursement",
              status: "pending",
              total_amount: topUpAmount,
              currency: "NGN",
              initiated_by: actorId,
              metadata: { group_id: groupId, group_name: group.name, cycle: currentCycle, reason: "payout_shortfall_cover" },
            });
            await transferBetweenAccounts({
              senderAccountId: emergencyFundAccount.id,
              recipientAccountId: poolAccount.id,
              transactionId: efTransactionId,
              amount: topUpAmount,
              description: `Emergency Fund cover for ${group.name}, cycle ${currentCycle}`,
            });
            await supabase.from("transactions").update({ status: "success", updated_at: new Date().toISOString() }).eq("id", efTransactionId);

            emergencyFundToppedUp = topUpAmount;
            poolAccount.balance += topUpAmount;

            await emitEvent({
              eventType: "emergency_fund_disbursed",
              aggregateId: groupId,
              aggregateType: "group",
              // recipientUserId — the cycle's payout recipient is who this
              // shortfall-cover actually benefits; the mapping resolves userId
              // from here, not from aggregate_id (that's the group's id).
              payload: { groupId, groupName: group.name, cycle: currentCycle, amount: topUpAmount, fullyCovered: topUpAmount >= amountNeededForNewClaims, recipientUserId },
              amount: topUpAmount,
              transactionId: efTransactionId,
              initiatedBy: initiatedBy ?? undefined,
              destinationId: recipientUserId,
              source: "groups",
            });
          } catch (efErr) {
            // Atomicity: the transfer never happened (or we can't confirm it
            // did), so this obligation was never actually covered. Release
            // the claim so a future retry can cleanly re-attempt it, instead
            // of permanently stranding it in a "claimed but never covered"
            // state. Mark the transaction failed rather than leaving it
            // pending forever.
            await Promise.resolve(supabase.from("transactions").update({ status: "failed", updated_at: new Date().toISOString() }).eq("id", efTransactionId)).catch(() => {});
            await Promise.resolve(supabase.from("group_cycle_contributions").update({ ef_coverage_claimed_at: null }).in("id", claimedIds)).catch(() => {});
            console.error("[EMERGENCY_FUND] top-up transfer failed, claim released for retry:", (efErr as Error).message);
          }
        }
        // topUpAmount === 0 (EF empty or missing) is a legitimate, final
        // outcome, not a failure to retry -- the claim stays, per the
        // existing product rule that an EF coverage event happens at most
        // once per missed obligation regardless of how much it could
        // actually disburse. The resulting gap is captured as variance by
        // reconcileEmergencyFundDebtsForCycle() below, exactly as today.
      }
    }

    // Emergency Fund Debt Attribution & Recovery — attributes whatever real
    // shortfall-cover disbursement(s) exist for this cycle to the specific
    // member(s) who missed their contribution. Runs on every attempt for
    // this cycle (not gated on the top-up block above having just fired),
    // so a crash between the top-up committing and this running is
    // self-healing on the very next retry. A reconciliation failure must
    // never block the payout itself — fire-and-forget-with-await, same
    // posture as triggerGroupHealth/triggerGroupBehavior below.
    try {
      await reconcileEmergencyFundDebtsForCycle({
        groupId, groupName: group.name, cycleNumber: currentCycle, contributionAmount: group.contribution_amount,
      });
    } catch (err) {
      console.error("[EMERGENCY_FUND_DEBT] reconciliation failed:", (err as Error).message);
    }

    if (!moneyAlreadyMoved && poolAccount.balance < payoutAmount) {
      // GS-13 — pool insufficient, payout blocked. Distinct from GS-12
      // (generic payout failure below): this is a specific, named business
      // condition with its own recipient shape (recipient + leader, per the
      // Canonical Registry), not a catch-all error.
      const { data: leaderForBlock } = await supabase
        .from("group_members")
        .select("user_id")
        .eq("group_id", groupId)
        .eq("role", "leader")
        .eq("status", "active")
        .maybeSingle();

      const blockRecipients = [recipientUserId, ...(leaderForBlock?.user_id && leaderForBlock.user_id !== recipientUserId ? [leaderForBlock.user_id] : [])];
      for (const uid of blockRecipients) {
        // At most one alert per person per group cycle (this runs on every daily retry). Same dedup pattern as
        // payout_delayed. The payout itself is released automatically and the recipient is told when it lands.
        const { data: alreadyTold } = await supabase
          .from("events")
          .select("id")
          .eq("event_type", "payout_pool_insufficient")
          .eq("aggregate_id", uid)
          .contains("payload", { groupId, cycle: currentCycle })
          .maybeSingle();
        if (alreadyTold) continue;
        await emitEvent({
          eventType: "payout_pool_insufficient",
          aggregateId: uid,
          aggregateType: "user",
          payload: { groupId, groupName: group.name, cycle: currentCycle, shortfall: payoutAmount - poolAccount.balance },
          initiatedBy: initiatedBy ?? undefined,
          source: "groups",
        }).catch(err => console.error("[EVENTS] payout_pool_insufficient failed:", (err as Error).message));
      }

      return {
        ok: false, httpStatus: 400,
        error: `Insufficient pool balance even after Emergency Fund cover. Pool has ₦${poolAccount.balance}, payout requires ₦${payoutAmount}.`,
      };
    }

    const recipientAccount = await getUserAccount(recipientUserId);
    if (!recipientAccount) {
      return { ok: false, httpStatus: 404, error: "Recipient wallet not found" };
    }

    // GS-42 first-payout detection — same pre-insert count pattern as
    // MM-15/MM-28/GS-41, checked before this payout is recorded.
    const { count: priorPayoutCount } = await supabase
      .from("transactions")
      .select("id", { count: "exact", head: true })
      .eq("initiated_by", recipientUserId)
      .eq("transaction_type", "payout")
      .eq("status", "success");
    const isFirstPayout = (priorPayoutCount ?? 0) === 0;

    const transactionId = resume ? resume.transactionId : uuidv4();
    const reference = resume?.reference ?? `PAY-${Date.now()}-${Math.random().toString(36).substring(2, 8).toUpperCase()}`;

    if (!resume) {
    let txInsert;
    try {
      txInsert = await insertIdempotentTransaction({
        id: transactionId,
        reference,
        transaction_type: "payout",
        status: "pending",
        total_amount: payoutAmount,
        currency: "NGN",
        initiated_by: actorId,
        idempotency_key: idempotencyKey ?? null,
        metadata: {
          group_id: groupId,
          group_name: group.name,
          recipient_user_id: recipientUserId,
          recipient_member_id: recipientMember.id,
          pool_account_id: poolAccount.id,
          recipient_account_id: recipientAccount.id,
          triggered_by: "system",
        },
      });
    } catch {
      return { ok: false, httpStatus: 500, error: "Failed to create payout transaction" };
    }
    if (txInsert.isReplay) {
      if (txInsert.transaction.status !== "success") {
        return { ok: false, httpStatus: 409, error: `A previous payout attempt for this cycle is still ${txInsert.transaction.status} — no funds were moved yet` };
      }
      return {
        ok: true, idempotentReplay: true,
        transactionId: txInsert.transaction.transactionId,
        reference: txInsert.transaction.reference,
        amount: payoutAmount,
      };
    }

    await emitEvent({
      eventType: "payout_requested",
      aggregateId: groupId,
      aggregateType: "group",
      payload: {
        groupId, transactionId, recipientUserId, amount: payoutAmount,
        // Audit item 10 — "Recipient Selected": present only when this
        // payout is going to someone other than the cycle's originally
        // scheduled recipient (early-payout promotion or Paid Early Access).
        ...(promotionContext ? {
          originalScheduledUserId: promotionContext.originalScheduledUserId,
          recipientReassignedReason: promotionContext.reason,
        } : {}),
      },
      amount: payoutAmount,
      transactionId,
      initiatedBy: initiatedBy ?? undefined,
      destinationId: recipientUserId,
      source: "groups",
    });
    } // end: only a fresh payout records its transaction and announces the request (a resumed one already did)

    // Emergency Fund Debt Attribution & Recovery — the default repayment
    // path: if the recipient has outstanding EF debt in THIS group, it's
    // deducted atomically from this payout before it reaches them, in the
    // same Postgres transaction that closes the debt row(s). Scoped to this
    // group's own debt only (Emergency Fund belongs to the group that
    // covered it) — debt owed to a different group is untouched here. When
    // there's no debt, this is byte-for-byte the same transferBetweenAccounts
    // call as before — zero behavior change for the common case.
    const outstandingDebts = moneyAlreadyMoved ? [] : await getOutstandingDebtsForMemberInGroup(recipientUserId, groupId);

    let result: { senderBalanceBefore: number; senderBalanceAfter: number; recipientBalanceBefore: number; recipientBalanceAfter: number };
    let debtIdsRepaid: string[] = [];
    let deductedForDebt = 0;

    if (outstandingDebts.length > 0) {
      const rpcResult = await processGroupPayoutWithDebtRepayment({
        poolAccountId: poolAccount.id,
        recipientAccountId: recipientAccount.id,
        efAccountId: (await getGroupEmergencyFundAccount(groupId))!.id,
        transactionId,
        payoutAmount,
        debtIds: outstandingDebts.map(d => d.id),
        description: `Payout from ${group.name}`,
      });
      result = {
        senderBalanceBefore: rpcResult.poolBalanceBefore,
        senderBalanceAfter: rpcResult.poolBalanceAfter,
        recipientBalanceBefore: rpcResult.recipientBalanceBefore,
        recipientBalanceAfter: rpcResult.recipientBalanceAfter,
      };
      debtIdsRepaid = outstandingDebts.map(d => d.id);
      deductedForDebt = rpcResult.totalDeducted;

      if (deductedForDebt > 0) {
        await supabase.from("transactions").update({
          metadata: { group_id: groupId, group_name: group.name, recipient_user_id: recipientUserId, recipient_member_id: recipientMember.id, pool_account_id: poolAccount.id, recipient_account_id: recipientAccount.id, triggered_by: "system", deducted_for_debt: deductedForDebt, debt_ids_repaid: debtIdsRepaid },
        }).eq("id", transactionId);

        recordOutcome({
          transactionId, operationType: "emergency_fund_repayment", product: "group_savings",
          status: "success", amount: deductedForDebt,
          happyPath: true, recoveryType: "self_recovered",
          metadata: { debtIds: debtIdsRepaid, repaymentType: "payout_deduction" },
        }).catch(err => console.error("[EMERGENCY_FUND_DEBT] recordOutcome failed:", (err as Error).message));

        // GS-47 — only for the debts this deduction actually closed out.
        const { data: nowRepaid } = await supabase
          .from("group_emergency_fund_debts")
          .select("id")
          .in("id", debtIdsRepaid)
          .eq("status", "repaid");

        for (const debt of nowRepaid ?? []) {
          emitEvent({
            eventType: "emergency_fund_debt_repaid",
            aggregateId: recipientUserId,
            aggregateType: "user",
            payload: { groupId, groupName: group.name, debtId: debt.id },
            amount: deductedForDebt,
            transactionId,
            source: "emergencyFundDebt",
          }).catch(err => console.error("[EMERGENCY_FUND_DEBT] GS-47 emit failed:", (err as Error).message));
        }
      }
    } else if (moneyAlreadyMoved) {
      // Resumed after the ledger step already landed: pay nobody again, just read back what it did.
      result = await readPayoutResultFromLedger(transactionId, poolAccount.id, recipientAccount.id);
    } else {
      result = await transferBetweenAccounts({
        senderAccountId: poolAccount.id,
        recipientAccountId: recipientAccount.id,
        transactionId,
        amount: payoutAmount,
        description: `Payout from ${group.name}`,
      });
    }

    const payoutsCompletedAfterResume = resume ? await countGroupPayouts(groupId, transactionId) : 0;
    await Promise.all([
      supabase.from("transactions").update({ status: "success", updated_at: new Date().toISOString() }).eq("id", transactionId),
      supabase.from("group_members").update({
        payout_collected: true,
        payout_collected_at: new Date().toISOString(),
        payout_amount: payoutAmount,
      }).eq("id", recipientMember.id),
      supabase.from("groups").update({
        total_payouts_completed: resume ? payoutsCompletedAfterResume : (group.total_payouts_completed ?? 0) + 1,
      }).eq("id", groupId),
      cycleRow
        ? supabase.from("group_cycles").update({ status: "completed", updated_at: new Date().toISOString() }).eq("id", cycleRow.id)
        : Promise.resolve(),
    ]);

    const totalCyclesPlanned = group.total_cycles_planned ?? group.current_member_count ?? currentCycle;
    const nextCycle = currentCycle + 1;

    if (nextCycle > totalCyclesPlanned) {
      await supabase.from("groups").update({ status: "completed" }).eq("id", groupId);
      const { data: allMembersForCompletion } = await supabase
        .from("group_members").select("id, user_id, total_contributions_missed").eq("group_id", groupId).eq("status", "active");

      await supabase.from("group_members").update({ status: "completed" }).eq("group_id", groupId).eq("status", "active");

      for (const m of allMembersForCompletion ?? []) {
        // IG-11 first-circle-completion detection — checked before this
        // member's own group_cycle_completed is emitted below, against the
        // events table (completing a circle isn't a transaction_type, so the
        // transactions-table count pattern GS-41/GS-42 use doesn't apply
        // here; events is the equivalent source of truth).
        //
        // Cycle/Circle Semantic Correction (2026-08-08): this block only
        // ever runs once per group, at full-rotation completion (the
        // `nextCycle > totalCyclesPlanned` guard above) — i.e. it fires on
        // circle completion, not per cycle. The event_type wire values
        // "group_cycle_completed" / "first_savings_cycle_completed" are kept
        // exactly as-is (unrenamed) for backward compatibility with every
        // already-emitted historical event row this same count query reads;
        // renaming the string would make this query find zero prior rows for
        // existing users and re-fire their first-completion event. Only the
        // human-facing registry name/copy (GS-30, IG-11) and internal
        // variable names below were corrected to say "circle".
        const { count: priorCircleCompletions } = await supabase
          .from("events")
          .select("id", { count: "exact", head: true })
          .eq("aggregate_id", m.user_id)
          .eq("event_type", "group_cycle_completed");
        const isFirstCircleCompletion = (priorCircleCompletions ?? 0) === 0;

        await emitEvent({
          eventType: "group_cycle_completed",
          aggregateId: m.user_id,
          aggregateType: "user",
          payload: { groupId, groupName: group.name, totalCycles: totalCyclesPlanned },
          initiatedBy: initiatedBy ?? undefined,
          source: "groups",
        });

        if (isFirstCircleCompletion) {
          await emitEvent({
            eventType: "first_savings_cycle_completed",
            aggregateId: m.user_id,
            aggregateType: "user",
            payload: { groupId, groupName: group.name },
            initiatedBy: initiatedBy ?? undefined,
            source: "groups",
          }).catch(err => console.error("[EVENTS] first_savings_cycle_completed failed:", (err as Error).message));
        }

        await awardMilestone({ userId: m.user_id, groupId, milestoneType: "group_completed", groupName: group.name });
        if ((m.total_contributions_missed ?? 0) === 0) {
          await awardMilestone({ userId: m.user_id, groupId, milestoneType: "perfect_record", groupName: group.name });
        }
      }
    } else {
      await supabase.from("groups").update({ current_cycle: nextCycle }).eq("id", groupId);
      await openCycle(groupId, nextCycle);
    }

    // GS-29 (group_fully_funded) deliberately NOT checked here — moved to
    // POST /groups/contribute (Roadmap continuation, Feature 4/9), the
    // moment the actual last unpaid contribution clears, not here where a
    // payout has already executed (by which point "fully funded" is stale
    // news, and re-checking the same "no unpaid rows" condition here would
    // just re-fire the same fact a second time for the same cycle).

    const payoutEvent = await emitEvent({
      eventType: "payout_completed",
      aggregateId: groupId,
      aggregateType: "group",
      payload: {
        groupId, transactionId, recipientUserId, amount: payoutAmount,
        recipientNewBalance: result.recipientBalanceAfter,
        poolBalance: result.senderBalanceAfter,
        // Audit item 10 — "Cycle Advanced": this same event already fires
        // at the exact moment the cycle advances, so it carries that
        // transition directly instead of needing a separate event type.
        previousCycle: currentCycle,
        newCycle: nextCycle,
        // "Early Payout Executed": same promotion context as payout_requested.
        ...(promotionContext ? {
          originalScheduledUserId: promotionContext.originalScheduledUserId,
          recipientReassignedReason: promotionContext.reason,
        } : {}),
      },
      amount: payoutAmount,
      transactionId,
      initiatedBy: initiatedBy ?? undefined,
      destinationId: recipientUserId,
      source: "groups",
    });

    // GS-42 — first payout received. Additional event alongside GS-11 above,
    // same "additional, not replacing" shape as GS-41/MM-15/MM-28.
    if (isFirstPayout) {
      await emitEvent({
        eventType: "first_payout_completed",
        aggregateId: recipientUserId,
        aggregateType: "user",
        payload: { groupId, groupName: group.name, amount: payoutAmount },
        amount: payoutAmount,
        transactionId,
        initiatedBy: initiatedBy ?? undefined,
        source: "groups",
      }).catch(err => console.error("[EVENTS] first_payout_completed failed:", (err as Error).message));

      // RW-05/RL-07/RW-07 — first_payout is one of the possible reward
      // triggers (see referralRewardPolicy.ts). No-ops unless the active
      // policy is configured for this exact trigger.
      creditReferralRewardIfEligible(recipientUserId, "first_payout", { baseAmount: payoutAmount }).catch(err =>
        console.error("[REFERRALS] creditReferralRewardIfEligible failed:", (err as Error).message)
      );
    }

    await Promise.all([
      recordOutcome({
        transactionId, eventId: payoutEvent.id, operationType: "payout", product: "group_savings",
        status: "success", amount: payoutAmount,
        happyPath: emergencyFundToppedUp === 0,
        frictionType: emergencyFundToppedUp > 0 ? "extended_recovery" : undefined,
        recoveryType: emergencyFundToppedUp > 0 ? "emergency_fund" : undefined,
        metadata: emergencyFundToppedUp > 0 ? { emergencyFundToppedUp } : undefined,
      }),
      emitSignal({
        userId: actorId,
        eventId: payoutEvent.id,
        eventType: "payout_completed",
        ruleId: RULES.PAYOUT_COMPLETED,
        signalCore: "consistency",
        rawSignal: 0.5,
        signalDirection: "positive",
        intentClass: "good_intent",
        productType: "group_savings",
        groupId,
        transactionId,
      }),
    ]);

    triggerGroupHealth(groupId).catch(err => {
      console.error("[GROUP_HEALTH] payout trigger failed:", (err as Error).message);
    });
    // Automatic Payout Flow steps 10-11: Group Behaviour + Trust Engine
    // recalculation immediately on payout completion, not just the nightly
    // batch. triggerGroupBehavior() cascades into triggerTrust() itself.
    triggerGroupBehavior(recipientUserId).catch(err => {
      console.error("[GROUP_BEHAVIOR] payout trigger failed:", (err as Error).message);
    });

    triggerLiquidityEvent({ eventType: "payout_disbursed", amount: payoutAmount, referenceId: transactionId, referenceType: "transaction" });

    return {
      ok: true,
      transactionId,
      reference,
      amount: payoutAmount,
      recipientNewBalance: result.recipientBalanceAfter,
      groupPoolBalance: result.senderBalanceAfter,
      emergencyFundToppedUp,
    };
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Payout failed";
    const httpStatus = message === "Insufficient funds" ? 400 : 500;

    // GS-12 — payout failed. Same group-aggregate shape the existing
    // mapping case for payout_failed already expects (verified in
    // notificationEventMapping.ts): aggregateType "group", real recipient
    // resolved from payload.recipientUserId, not aggregate_id directly —
    // matches payout_completed/payout_requested above exactly.
    await emitEvent({
      eventType: "payout_failed",
      aggregateId: groupId,
      aggregateType: "group",
      payload: { groupId, recipientUserId, reason: message },
      amount: payoutAmountForFailureReport,
      initiatedBy: initiatedBy ?? undefined,
      destinationId: recipientUserId,
      source: "groups",
    }).catch(emitErr => console.error("[EVENTS] payout_failed failed:", (emitErr as Error).message));

    return { ok: false, httpStatus, error: message };
  }
}

// ── Early Payout: automatic promotion-on-default ──────────────────────────────
// Trigger (per the approved design): a cycle's originally-scheduled
// recipient keeps their own slot as long as they're in good standing in
// this group. Only when they currently have a missed contribution here does
// the backend look for someone else to promote — it never re-ranks the
// whole queue, and never bumps someone who's simply a lower Trust band but
// otherwise compliant. This is a like-for-like backend replacement of the
// old self-service swap (POST /:groupId/request-early-payout, now
// informational-only) — same swap mechanic, system-triggered instead of
// user-requested.

type EarlyPayoutCandidate = {
  userId: string;
  memberId: string;
  cycleRowId: string;   // group_cycles row currently holding this candidate's own future slot
  cycleNumber: number;
  payoutPosition: number;
};

// Ranks every eligible, not-yet-paid member whose own scheduled position is
// later than `currentCycle` — i.e. candidates who could be promoted into a
// defaulting recipient's slot. Eligibility itself is the Trust Engine's
// single early_payout rule (rules.ts), not re-derived here.
export async function rankEarlyPayoutCandidates(
  groupId: string,
  currentCycle: number
): Promise<EarlyPayoutCandidate | null> {
  const { data: futureCycles } = await supabase
    .from("group_cycles")
    .select("id, cycle_number, payout_position, payout_recipient_user_id")
    .eq("group_id", groupId)
    .gt("cycle_number", currentCycle)
    .not("payout_recipient_user_id", "is", null);

  if (!futureCycles || futureCycles.length === 0) return null;

  const candidateUserIds = [...new Set(futureCycles.map(c => c.payout_recipient_user_id as string))];

  const { data: members } = await supabase
    .from("group_members")
    .select("id, user_id, status, payout_collected, total_contributions_made, consecutive_on_time, joined_at")
    .eq("group_id", groupId)
    .in("user_id", candidateUserIds);

  const activeUnpaid = (members ?? []).filter(m => m.status === "active" && !m.payout_collected);
  if (activeUnpaid.length === 0) return null;

  const [trustRes, behaviorRes] = await Promise.all([
    supabase.from("trust_engine").select("user_id, chiuba_trust_score").in("user_id", activeUnpaid.map(m => m.user_id)),
    supabase.from("group_behavior_metrics").select("user_id, group_behavior_score").in("user_id", activeUnpaid.map(m => m.user_id)).eq("window_type", "lifetime"),
  ]);
  const trustScoreByUser    = new Map((trustRes.data    ?? []).map(r => [r.user_id, r.chiuba_trust_score    ?? 0]));
  const behaviorScoreByUser = new Map((behaviorRes.data ?? []).map(r => [r.user_id, r.group_behavior_score ?? 0]));

  // enforceRules("early_payout") is the one eligibility check — Trust Band ≥
  // Trusted, no active violation, group health ≥ floor, clean history in
  // this group, minimum history satisfied. Run per-candidate, sequentially
  // (candidate counts per group are small — active members, not all users).
  // Ranked via the one shared engine (payoutRanking.ts) — no local
  // weighting/tuple logic duplicated here.
  const eligible: { entity: EarlyPayoutCandidate; criteria: ReturnType<typeof payoutRankCriteria> }[] = [];
  for (const member of activeUnpaid) {
    const rule = await enforceRules(member.user_id, "early_payout", { groupId });
    if (!rule.allowed) continue;

    const ownFutureCycle = futureCycles
      .filter(c => c.payout_recipient_user_id === member.user_id)
      .sort((a, b) => a.cycle_number - b.cycle_number)[0];
    if (!ownFutureCycle) continue;

    eligible.push({
      entity: {
        userId: member.user_id,
        memberId: member.id,
        cycleRowId: ownFutureCycle.id,
        cycleNumber: ownFutureCycle.cycle_number,
        payoutPosition: ownFutureCycle.payout_position,
      },
      criteria: payoutRankCriteria({
        groupBehaviorScore: behaviorScoreByUser.get(member.user_id) ?? 0,
        contributionConsistency: member.consecutive_on_time ?? 0,
        completedContributionHistory: member.total_contributions_made ?? 0,
        trustBand: scoreToBand(trustScoreByUser.get(member.user_id) ?? 0),
        // Closest available proxy for "earliest eligible position" now that
        // there's no user-initiated request to time-stamp.
        earliestTiebreakMs: member.joined_at ? new Date(member.joined_at).getTime() : Date.now(),
      }),
    });
  }

  if (eligible.length === 0) return null;

  return rankByCriteria(eligible)[0];
}

// Performs the actual swap — identical mechanic to the old self-service
// route: the candidate takes over the current cycle's slot, the defaulting
// recipient takes over the candidate's former (later) slot. Returns the
// candidate's userId (the new effective recipient for `currentCycleRowId`).
export async function promoteEarlyPayoutCandidate(params: {
  currentCycleRowId: string;
  currentCyclePosition: number;
  defaultingUserId: string;
  candidate: EarlyPayoutCandidate;
}): Promise<void> {
  const { currentCycleRowId, currentCyclePosition, defaultingUserId, candidate } = params;
  const now = new Date().toISOString();

  await supabase.from("group_cycles").update({
    payout_recipient_user_id: candidate.userId,
    payout_position: candidate.payoutPosition,
    updated_at: now,
  }).eq("id", currentCycleRowId);

  await supabase.from("group_cycles").update({
    payout_recipient_user_id: defaultingUserId,
    payout_position: currentCyclePosition,
    updated_at: now,
  }).eq("id", candidate.cycleRowId);
}

// ── Paid Early Access (infrastructure only — see
// docs/post-launch/paid-early-access.md) ──────────────────────────────────────
// Disabled behind ENABLE_PAID_EARLY_ACCESS. No route in this codebase moves
// real money into group_early_access_requests yet — `paid_at` is populated
// by the gated stub endpoint below as a stand-in, so this ranking logic is
// fully real and testable before the actual payment flow exists.
//
// Section 9's algorithm: when nobody has paid, the normal schedule/early-
// payout-on-default logic applies untouched — this function simply returns
// null in that case. When one or more members have paid for this cycle,
// only the paid members are ranked among themselves (same criteria as
// early-payout eligibility, tie-broken by earliest payment); the top-ranked
// paid member takes this cycle's slot. After that single payout, the
// backend returns to normal ranking — this function is deliberately
// per-cycle only, it never remembers a "next paid member in line."
export async function rankPaidEarlyAccessCandidates(
  groupId: string,
  cycleNumber: number
): Promise<EarlyPayoutCandidate | null> {
  if (!ENABLE_PAID_EARLY_ACCESS) return null;

  const { data: paidRequests } = await (supabase as any)
    .from("group_early_access_requests")
    .select("member_id, user_id, paid_at")
    .eq("group_id", groupId)
    .eq("cycle_number", cycleNumber);

  if (!paidRequests || paidRequests.length === 0) return null;

  const paidUserIds = paidRequests.map((r: { user_id: string }) => r.user_id);

  const { data: members } = await supabase
    .from("group_members")
    .select("id, user_id, status, payout_collected, total_contributions_made, consecutive_on_time")
    .eq("group_id", groupId)
    .in("user_id", paidUserIds);

  const activeUnpaidPayers = (members ?? []).filter(m => m.status === "active" && !m.payout_collected);
  if (activeUnpaidPayers.length === 0) return null;

  const [trustRes, behaviorRes] = await Promise.all([
    supabase.from("trust_engine").select("user_id, chiuba_trust_score").in("user_id", activeUnpaidPayers.map(m => m.user_id)),
    supabase.from("group_behavior_metrics").select("user_id, group_behavior_score").in("user_id", activeUnpaidPayers.map(m => m.user_id)).eq("window_type", "lifetime"),
  ]);
  const trustScoreByUser    = new Map((trustRes.data    ?? []).map(r => [r.user_id, r.chiuba_trust_score    ?? 0]));
  const behaviorScoreByUser = new Map((behaviorRes.data ?? []).map(r => [r.user_id, r.group_behavior_score ?? 0]));
  const paidAtByUser = new Map(paidRequests.map((r: { user_id: string; paid_at: string }) => [r.user_id, r.paid_at]));

  // Ranked via the one shared engine (payoutRanking.ts) — same criteria
  // shape rankEarlyPayoutCandidates uses, just "earliest payment request"
  // instead of "earliest joined" as the final tie-break.
  const ranked = rankByCriteria(activeUnpaidPayers.map(member => {
    const paidAt = paidAtByUser.get(member.user_id) as string | undefined;
    return {
      entity: member,
      criteria: payoutRankCriteria({
        groupBehaviorScore: behaviorScoreByUser.get(member.user_id) ?? 0,
        contributionConsistency: member.consecutive_on_time ?? 0,
        completedContributionHistory: member.total_contributions_made ?? 0,
        trustBand: scoreToBand(trustScoreByUser.get(member.user_id) ?? 0),
        earliestTiebreakMs: paidAt ? new Date(paidAt).getTime() : Date.now(),
      }),
    };
  }));

  const winner = ranked[0];

  // The winner's own currently-scheduled slot — needed so promoting them
  // into `cycleNumber` can swap positions the same way the default early-
  // payout path does (their real future row, wherever it actually is; may
  // already equal cycleNumber if nothing needs to move).
  const { data: ownScheduledRow } = await supabase
    .from("group_cycles")
    .select("id, cycle_number, payout_position")
    .eq("group_id", groupId)
    .eq("payout_recipient_user_id", winner.user_id)
    .maybeSingle();

  if (!ownScheduledRow) return null; // no schedule row for this user — nothing safe to swap

  return {
    userId: winner.user_id,
    memberId: winner.id,
    cycleRowId: ownScheduledRow.id,
    cycleNumber: ownScheduledRow.cycle_number,
    payoutPosition: ownScheduledRow.payout_position,
  };
}

// ── Automatic payout engine ────────────────────────────────────────────────────
// Every active group — the sole path to a payout, period; there's no
// leader-triggered route anymore (Payout System item 1/3). Runs daily,
// after group_missed_contribution_detection (5am WAT), so contribution
// statuses for the cycle are already settled (missed vs. paid) before this
// decides whether the Emergency Fund needs to cover a gap — same
// grace_ends_at threshold that job uses, for the same reason.
// `opts.groupIds` limits the run to those groups (Developer Edition simulation). With no
// argument, as the scheduler calls it, every active group is processed, a page at a time
// (the old single select stopped at 1,000 rows).
export async function runAutomaticGroupPayouts(opts: { groupIds?: string[] } = {}): Promise<{ success: boolean; errors: string[]; executed: number }> {
  const errors: string[] = [];
  let executed = 0;
  const now = new Date();

  // Every active group, regardless of payout_order_type — activation
  // already generates a real schedule unconditionally (rankPayoutOrder +
  // generateCycleSchedule), so a pre-existing group still labeled 'manual'
  // has just as real a schedule as one labeled 'automatic'. Manual order no
  // longer changes execution behavior at all (Payout System item 3).
  const activeGroups = await readAll<{ id: string; name: string; current_cycle: number | null }>((from, to) => {
    let q = supabase.from("groups").select("id, name, current_cycle").eq("status", "active").order("id").range(from, to);
    if (opts.groupIds) q = q.in("id", opts.groupIds);
    return q;
  });

  for (const group of activeGroups ?? []) {
    try {
      const currentCycle = group.current_cycle ?? 1;

      const { data: cycleRow } = await supabase
        .from("group_cycles")
        .select("id, grace_ends_at, payout_recipient_user_id, payout_position")
        .eq("group_id", group.id)
        .eq("cycle_number", currentCycle)
        .maybeSingle();

      if (!cycleRow?.payout_recipient_user_id) continue; // no schedule row yet for this cycle — nothing to pay out
      if (isWithinGracePeriod(cycleRow.grace_ends_at, now)) continue; // not this cycle's turn yet

      const { data: recipientMember } = await supabase
        .from("group_members")
        .select("payout_collected, total_contributions_missed")
        .eq("group_id", group.id)
        .eq("user_id", cycleRow.payout_recipient_user_id)
        .maybeSingle();

      if (recipientMember?.payout_collected) {
        // Collected, yet the group is STILL on this cycle: the payout went through but the bookkeeping that advances
        // the cycle did not finish. Hand it back to executeGroupPayout, which completes it exactly once (and does
        // nothing unless this cycle's payout transaction actually exists, so it can never pay anyone again).
        const stuckKey = `group-payout-${group.id}-cycle-${currentCycle}`;
        if (await findIdempotentReplay(stuckKey)) {
          const finished = await executeGroupPayout({ groupId: group.id, recipientUserId: cycleRow.payout_recipient_user_id, idempotencyKey: stuckKey, initiatedBy: null });
          if (finished.ok) executed++;
          else console.warn(`[PAYOUT_ENGINE] group ${group.id} cycle ${currentCycle}: unfinished payout not resumed yet: ${finished.error}`);
        }
        continue;
      }

      const originalScheduledUserId = cycleRow.payout_recipient_user_id;
      let effectiveRecipientUserId = originalScheduledUserId;
      let promotionReason: "missed_contribution" | "paid_early_access" | null = null;

      // Paid Early Access (infrastructure only — see docs/post-launch/
      // paid-early-access.md). rankPaidEarlyAccessCandidates() always
      // returns null while ENABLE_PAID_EARLY_ACCESS is false, so this is a
      // no-op today — the integration point exists so real payment can be
      // plugged in later with no change to this loop. Checked before the
      // default early-payout-on-default logic below: a paid member jumps
      // the queue regardless of whether the scheduled recipient defaulted.
      const paidCandidate = await rankPaidEarlyAccessCandidates(group.id, currentCycle);
      if (paidCandidate && paidCandidate.userId !== effectiveRecipientUserId) {
        await promoteEarlyPayoutCandidate({
          currentCycleRowId: cycleRow.id,
          currentCyclePosition: cycleRow.payout_position,
          defaultingUserId: cycleRow.payout_recipient_user_id,
          candidate: paidCandidate,
        });
        effectiveRecipientUserId = paidCandidate.userId;
        promotionReason = "paid_early_access";
      }

      // Early Payout override: the scheduled recipient keeps their own slot
      // unless they currently have a missed contribution in this group —
      // only then does the backend look for someone better-ranked to
      // promote from later in the queue. Never re-ranks a compliant
      // recipient out of their own turn. Skipped entirely if Paid Early
      // Access already decided this cycle's recipient above.
      if (effectiveRecipientUserId === cycleRow.payout_recipient_user_id
          && (recipientMember?.total_contributions_missed ?? 0) > 0) {
        const candidate = await rankEarlyPayoutCandidates(group.id, currentCycle);
        if (candidate) {
          await promoteEarlyPayoutCandidate({
            currentCycleRowId: cycleRow.id,
            currentCyclePosition: cycleRow.payout_position,
            defaultingUserId: cycleRow.payout_recipient_user_id,
            candidate,
          });
          effectiveRecipientUserId = candidate.userId;
          promotionReason = "missed_contribution";
        }
        // No eligible candidate → proceed with the originally-scheduled
        // (defaulting) recipient anyway, same as today — the Emergency Fund
        // exists precisely to cover this, and holding the rotation
        // indefinitely would be worse than the shortfall it's already built
        // to absorb.
      }

      // Deterministic idempotency key — this job re-scans every active group
      // on every run; a crash/retry (or two overlapping runs, however
      // unlikely given the scheduler's single-active-run lock) must never
      // pay the same group's same cycle twice. group+cycle uniquely
      // identifies "this payout" regardless of who the effective recipient
      // ends up being (early-access/default promotion can change the
      // recipient without changing which payout this is).
      const result = await executeGroupPayout({
        groupId: group.id,
        recipientUserId: effectiveRecipientUserId,
        idempotencyKey: `group-payout-${group.id}-cycle-${currentCycle}`,
        initiatedBy: null,
        promotionContext: promotionReason
          ? { originalScheduledUserId, reason: promotionReason }
          : undefined,
      });

      if (result.ok) {
        executed++;
      } else {
        // Most commonly "insufficient pool balance even after Emergency Fund
        // cover" for a badly-defaulting cycle — not an error, just not ready
        // yet. Retried automatically on the next run.
        console.warn(`[PAYOUT_ENGINE] group ${group.id} cycle ${currentCycle} not yet payable: ${result.error}`);

        // GS-38: a payout is "delayed" (distinct from simply not-yet-due) once
        // it has stayed unpaid for a full day past its grace period ending —
        // i.e. it has already survived at least one retry on a prior run and
        // is still stuck. Dedup by cycle so the recipient is told once per
        // stuck cycle, not once per daily retry.
        if (isOverdueByMoreThan(cycleRow.grace_ends_at, 24 * 60 * 60 * 1000, now)) {
          const { data: alreadyFlagged } = await supabase
            .from("events")
            .select("id")
            .eq("event_type", "payout_delayed")
            .eq("aggregate_id", effectiveRecipientUserId)
            .contains("payload", { groupId: group.id, cycle: currentCycle })
            .maybeSingle();

          if (!alreadyFlagged) {
            await emitEvent({
              eventType: "payout_delayed",
              aggregateId: effectiveRecipientUserId,
              aggregateType: "user",
              payload: {
                groupId: group.id,
                groupName: group.name,
                cycle: currentCycle,
                expectedBy: new Date(now.getTime() + 48 * 60 * 60 * 1000).toISOString(),
              },
              source: "groups",
            }).catch(err => console.error("[EVENTS] payout_delayed failed:", (err as Error).message));
          }
        }
      }
    } catch (err) {
      errors.push(`${group.id}: ${(err as Error).message}`);
    }
  }

  return { success: errors.length === 0, errors, executed };
}
