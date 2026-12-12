import { rankingBandsForSet, isTrustThreeStateEnforced } from "./trustThreeState";
import { auditSystemMovement } from "./systemAudit";
import { assessMemberObligations, consumerActive, decideFromResolved, effectiveCountersFor, isResolverObserving, memberKey, observe } from "./obligationAssessment";
import { v4 as uuidv4 } from "uuid";
import { runChecked, reportBookkeepingFailure, type CheckedWrite } from "./bookkeeping";
import { decideMoneyOutcome, flagLedgerStateUnknown, closeAsFailedUnlessMoved } from "./moneyOutcome";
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
  effectiveEmergencyFundRate,
  emergencyFundEnabled,
} from "./groupAccounts";
import { scoreToBand } from "./trust";
import { rankByCriteria, payoutRankCriteria } from "./payoutRanking";
import { promotionAllowed, isMigratedInitialRotation } from "./migrationTrustBoundary";
import { drawKey, payoutDrawSeed } from "./payoutDraw";
import { getRotationInfo, rotationEndCycle } from "./groupRotation";
import { findOriginatingRankingDecision } from "./decisionSnapshots";
import { loadRotationVerdict } from "./rotationEvidence";
import { recordCompletedRotation } from "./groupRotationHistory";
import { ENABLE_PAID_EARLY_ACCESS } from "../config/groupSavingsConfig";
import { creditReferralRewardIfEligible } from "./referrals";
import { reconcileEmergencyFundDebtsForCycle, getOutstandingDebtsForMemberInGroup } from "./emergencyFundDebt";
import { evaluatePayoutHold, PAYOUT_HELD_MESSAGE } from "./payoutHold";

import { groupOrigin } from "./transactionOrigin";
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
  | { ok: false; httpStatus: number; error: string; held?: true };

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
  // Set once the payout's transaction id and accounts are known, i.e. once money may start to move. A thrown error AFTER that point is judged by the ledger.
  let payoutLedgerWatch: { transactionId: string; poolAccountId: string; recipientAccountId: string } | undefined;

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

    const netPerMemberContribution = group.contribution_amount - Math.round(group.contribution_amount * effectiveEmergencyFundRate());
    const payoutAmount = netPerMemberContribution * (group.current_member_count ?? 0);
    payoutAmountForFailureReport = payoutAmount;

    // AML risk-state check on the recipient — payout moves money into their
    // control. CBN daily/balance limits deliberately don't apply — internal
    // pool→wallet move, not new money entering the regulated system.
    const payoutRule = await enforceRules(recipientUserId, "payout", { amount: payoutAmount, groupId });
    if (!payoutRule.allowed) {
      return { ok: false, httpStatus: 403, error: payoutRule.reason };
    }

    // A4 (Day 78): a restricted recipient account HOLDS the payout here, BEFORE the pool lookup, any Emergency Fund claim or top-up, the payout transaction, the ledger and the rotation state.
    // Skipped only when the money has already moved (resuming bookkeeping must finish whatever the account status is now). See lib/payoutHold.ts.
    if (!moneyAlreadyMoved) {
      const hold = await evaluatePayoutHold({ groupId, groupName: group.name, cycle: currentCycle, recipientUserId });
      if (hold.held) return { ok: false, httpStatus: 423, error: PAYOUT_HELD_MESSAGE, held: true };
    }

    const poolAccount = await getGroupPoolAccount(groupId);
    if (!poolAccount) {
      return { ok: false, httpStatus: 404, error: "Group pool account not found" };
    }

    let emergencyFundToppedUp = 0;
    // V1 scope: no Emergency Fund cover is claimed or paid while the Emergency Fund is off (an obligation is not stamped as "covered" when nothing can cover it).
    if (emergencyFundEnabled() && !moneyAlreadyMoved && poolAccount.balance < payoutAmount) {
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
        const { data: claimed, error: claimError } = await supabase
          .from("group_cycle_contributions")
          .update({ ef_coverage_claimed_at: claimTimestamp })
          .eq("id", row.id)
          .eq("status", "missed")
          .is("ef_coverage_claimed_at", null)
          .select("id");
        if (claimError) {
          // A FAILED claim is not "another worker already took it" (that is a successful query returning zero rows). Whether this statement
          // committed is unknown, and nothing has been disbursed yet, so undo what this run claimed (including this row, only where the claim
          // carries OUR timestamp, never another worker's) and stop: the payout is retried by the next run, which claims afresh.
          const ours = [...claimedIds, row.id];
          const undone = await runChecked(() => supabase.from("group_cycle_contributions").update({ ef_coverage_claimed_at: null }).in("id", ours).eq("ef_coverage_claimed_at", claimTimestamp));
          reportBookkeepingFailure({
            operation: "payout.ef_coverage_claim", moneyMoved: false, next: undone.ok ? "retry_next_run" : "needs_reconciliation",
            entityType: "group_cycle_contributions", entityId: row.id,
            detail: `claim failed: ${claimError.message}${undone.ok ? "; this run's claims were undone" : `; undoing this run's claims ALSO failed (${undone.error}) -- rows ${ours.join(",")} may be left claimed with no disbursement`}`,
          });
          return { ok: false, httpStatus: 503, error: "The Emergency Fund cover could not be set up just now and nothing was paid. The payout will be retried automatically." };
        }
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
        const topUpAmount = emergencyFundAccount && emergencyFundEnabled() ? Math.min(amountNeededForNewClaims, efBalance) : 0;      // V1: no Emergency Fund cover is ever paid, so no debt can be created

        if (emergencyFundAccount && topUpAmount > 0) {
          const efTransactionId = uuidv4();
          let transferred = false;
          try {
            // Pending-first, same convention as every other real money
            // movement in this codebase (e.g. wallet.ts's transfer route) --
            // the prior version inserted this row as already "success"
            // before the transfer was even attempted, so a thrown transfer
            // would have left a real transaction row claiming success with
            // no corresponding ledger movement behind it. The claimed obligation ids are recorded on the row so a later
            // reconciliation can release exactly this run's claims if the disbursement is proven never to have happened.
            const inserted = await supabase.from("transactions").insert({
              id: efTransactionId,
              reference: `EFD-${Date.now()}-${Math.random().toString(36).substring(2, 8).toUpperCase()}`,
              transaction_type: "emergency_fund_disbursement", ...groupOrigin(),
              status: "pending",
              total_amount: topUpAmount,
              currency: "NGN",
              initiated_by: actorId,
              metadata: {
                group_id: groupId, group_name: group.name, cycle: currentCycle, reason: "payout_shortfall_cover",
                claimed_obligation_ids: claimedIds, claim_timestamp: claimTimestamp,
                emergency_fund_account_id: emergencyFundAccount.id, pool_account_id: poolAccount.id,
              },
            });
            if (inserted.error) throw new Error(`could not record the disbursement: ${inserted.error.message}`);   // nothing was attempted: the cleanup below is correct
            try {
              await transferBetweenAccounts({
                senderAccountId: emergencyFundAccount.id,
                recipientAccountId: poolAccount.id,
                transactionId: efTransactionId,
                amount: topUpAmount,
                description: `Emergency Fund cover for ${group.name}, cycle ${currentCycle}`,
              });
              transferred = true;
            } catch (transferErr) {
              // A thrown transfer does not say whether the money moved. The ledger decides (lib/moneyOutcome.ts): posted -> the cover stands;
              // confirmed failure -> the cleanup below; unknown -> KEEP the claims and the pending disbursement (releasing them could let the same
              // obligation be covered twice), flag it, and stop this run. The reconciliation job settles it from the ledger.
              const verdict = await decideMoneyOutcome(efTransactionId, [
                { accountId: emergencyFundAccount.id, entryType: "debit" }, { accountId: poolAccount.id, entryType: "credit" },
              ], transferErr);
              if (verdict.kind === "succeeded") {
                console.error("[EMERGENCY_FUND] top-up call errored but the ledger shows it posted; continuing as completed", { efTransactionId });
                transferred = true;
              } else if (verdict.kind === "unknown") {
                await flagLedgerStateUnknown({ transactionId: efTransactionId, operationType: "payout", product: "group_savings", amount: topUpAmount, accountId: emergencyFundAccount.id, reason: `emergency_fund_disbursement_ledger_state_unknown: ${verdict.reason}` });
                reportBookkeepingFailure({
                  operation: "payout.ef_disbursement_outcome_unknown", moneyMoved: "unknown", next: "needs_reconciliation",
                  entityType: "transactions", entityId: efTransactionId, transactionId: efTransactionId, detail: `${verdict.reason}; claims kept: ${claimedIds.join(",")}`,
                });
                return { ok: false, httpStatus: 503, error: "The Emergency Fund cover is being confirmed and nothing further was paid. The payout will be retried automatically." };
              } else {
                throw transferErr;   // confirmed failure
              }
            }
          } catch (efErr) {
            // Confirmed: the transfer never happened (no ledger entry and the database itself refused, or nothing was attempted). Release
            // the claim so a future retry can cleanly re-attempt it, instead
            // of permanently stranding it in a "claimed but never covered"
            // state. Mark the transaction failed rather than leaving it
            // pending forever.
            // Both writes were silently dropped before (supabase-js returns errors, so .catch never saw them). They are idempotent, so they are
            // checked and retried; the release only matches rows still carrying THIS run's claim. If the release cannot be done the obligations stay
            // claimed with no disbursement behind them, which nothing retries on its own: that is reported for reconciliation.
            const closed = await closeAsFailedUnlessMoved(efTransactionId);    // atomic: refuses if a delayed statement moved the money after the verdict
            if (closed.kind === "moved") {
              await flagLedgerStateUnknown({ transactionId: efTransactionId, operationType: "payout", product: "group_savings", amount: topUpAmount, accountId: emergencyFundAccount.id, reason: "emergency_fund_disbursement_moved_after_failure_verdict" });
              reportBookkeepingFailure({ operation: "payout.ef_disbursement_moved_after_failure_verdict", moneyMoved: true, next: "needs_reconciliation", entityType: "transactions", entityId: efTransactionId, transactionId: efTransactionId, detail: `claims kept: ${claimedIds.join(",")}` });
              return { ok: false, httpStatus: 503, error: "The Emergency Fund cover is being confirmed and nothing further was paid. The payout will be retried automatically." };
            }
            const markedFailed = closed.kind === "error" ? { ok: false as const, error: closed.error } : { ok: true as const };
            const released = await runChecked(() => supabase.from("group_cycle_contributions").update({ ef_coverage_claimed_at: null }).in("id", claimedIds).eq("ef_coverage_claimed_at", claimTimestamp));
            if (!markedFailed.ok || !released.ok) {
              reportBookkeepingFailure({
                operation: "payout.ef_cleanup_after_failed_transfer", moneyMoved: false, next: "needs_reconciliation",
                entityType: "transactions", entityId: efTransactionId, transactionId: efTransactionId,
                detail: [!markedFailed.ok && `disbursement not marked failed: ${markedFailed.error}`, !released.ok && `claims not released (${claimedIds.join(",")}): ${released.error}`].filter(Boolean).join("; "),
              });
            }
            console.error("[EMERGENCY_FUND] top-up transfer failed" + (released.ok ? ", claim released for retry:" : ", claim NOT released:"), (efErr as Error).message);
          }

          if (transferred) {
            // The transfer committed (the call returned, or the ledger proves it). Everything below is bookkeeping: an error here must NOT be
            // mistaken for a failed transfer (it used to fall into the cleanup above and release the claims of a cover that had really been paid).
            // Marking the disbursement successful is idempotent; if it persistently fails the cover still stands and the transaction is reported.
            const markedSuccess = await runChecked(() => supabase.from("transactions").update({ status: "success", updated_at: new Date().toISOString() }).eq("id", efTransactionId));
            if (!markedSuccess.ok) {
              reportBookkeepingFailure({ operation: "payout.ef_disbursement_status", moneyMoved: true, next: "needs_reconciliation", entityType: "transactions", entityId: efTransactionId, transactionId: efTransactionId, detail: markedSuccess.error ?? "unknown" });
            }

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
            }).catch(err => console.error("[EVENTS] emergency_fund_disbursed failed:", (err as Error).message));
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
    if (emergencyFundEnabled()) try {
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
      // Pillar 4 / OW-73: the wallet can be restricted AFTER the hold check above and before this lookup (which only returns an ACTIVE wallet). Looking again, and
      // holding if it is restricted, keeps that payout visible and tied to its cycle (durable hold, one notification) instead of answering "wallet not found" with no record.
      // A wallet that does not exist is still "not found". Skipped when the money has already moved, exactly like the first check.
      if (!moneyAlreadyMoved) {
        const again = await evaluatePayoutHold({ groupId, groupName: group.name, cycle: currentCycle, recipientUserId });
        if (again.held) return { ok: false, httpStatus: 423, error: PAYOUT_HELD_MESSAGE, held: true };
      }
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
    payoutLedgerWatch = { transactionId, poolAccountId: poolAccount.id, recipientAccountId: recipientAccount.id };

    const rankingDecision = resume ? null : await findOriginatingRankingDecision(groupId, { recipientUserId, currentCycle });
    if (!resume) {
    let txInsert;
    try {
      txInsert = await insertIdempotentTransaction({
        id: transactionId,
        reference,
        transaction_type: "payout", ...groupOrigin(),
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
          // Stage 2: the activation-order decision that fixed this slot (present only when decision snapshots are on and one exists). If the slot was
          // later swapped by promotion-on-default (not yet snapshotted, register D-S2-02) this still points at the ORIGINAL order.
          ...(rankingDecision ? { ranking_decision_id: rankingDecision.id, ranking_decision_scope: "activation_order", ranking_decision_recorded_position: rankingDecision.recorded_position, ranking_decision_slot_matches: rankingDecision.slot_matches } : {}),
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
    // G-22 / D-MF-11: the money has moved. Every record of it is written and CHECKED (the client returns a database error instead of throwing it).
    // Each write sets absolute values, so repeating it on the resume path leaves the same state. If any write did not land, the group is NOT advanced:
    // the cycle stays where it is, which is what lets decidePayoutResume pick this same transaction up again (it reads the ledger and pays nobody twice).
    const stamp = new Date().toISOString();
    const bookkeeping = await Promise.all([
      runChecked(() => supabase.from("transactions").update({ status: "success", updated_at: stamp }).eq("id", transactionId)),
      runChecked(() => supabase.from("group_members").update({ payout_collected: true, payout_collected_at: stamp, payout_amount: payoutAmount }).eq("id", recipientMember.id)),
      runChecked(() => supabase.from("groups").update({ total_payouts_completed: resume ? payoutsCompletedAfterResume : (group.total_payouts_completed ?? 0) + 1 }).eq("id", groupId)),
      cycleRow
        ? runChecked(() => supabase.from("group_cycles").update({ status: "completed", updated_at: stamp }).eq("id", cycleRow.id))
        : Promise.resolve<CheckedWrite>({ ok: true, attempts: 0 }),
    ]);
    const failedWrite = bookkeeping.find(w => !w.ok);
    if (failedWrite) {
      reportBookkeepingFailure({ operation: "payout.completed_but_not_recorded", moneyMoved: true, next: "retry_next_run", entityType: "transactions", entityId: transactionId, transactionId, detail: failedWrite.error ?? "write failed" });
      return { ok: false, httpStatus: 202, error: "The payout reached the ledger; its records are being completed automatically. Nothing will be paid twice." };
    }

    const totalCyclesPlanned = group.total_cycles_planned ?? group.current_member_count ?? currentCycle;
    const nextCycle = currentCycle + 1;
    const rotation = await getRotationInfo(groupId);

    if (nextCycle > rotationEndCycle(rotation, totalCyclesPlanned)) {
      // The last scheduled cycle has been paid. That alone does not make the
      // rotation complete: finalizeRotationIfComplete checks that every turn is
      // actually recorded as paid before the group is marked completed.
      await finalizeRotationIfComplete(groupId, initiatedBy ?? null);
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
      Promise.resolve() /* Receiving a payout is neutral (founder principle 2; D-S3-02). No behavioural signal (Stage 3 / Phase 3). */,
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

    // Once money may have started to move, an error does not say whether it did. The immutable ledger decides (lib/moneyOutcome.ts):
    //   posted  -> the payout DID happen (the failure was in the bookkeeping after it, or in the answer): it is NOT a failed payout, so no
    //              payout_failed event; the transaction stays pending and the next run resumes the bookkeeping from the ledger (decidePayoutResume).
    //   unknown -> the answer was lost and nothing is visible yet: no payout_failed event either; flagged for reconciliation, nothing is repeated.
    //   failed  -> a confirmed failure: reported exactly as before.
    if (payoutLedgerWatch) {
      const watch = payoutLedgerWatch;
      const verdict = await decideMoneyOutcome(watch.transactionId, [
        { accountId: watch.poolAccountId, entryType: "debit" }, { accountId: watch.recipientAccountId, entryType: "credit" },
      ], err);
      if (verdict.kind === "succeeded") {
        reportBookkeepingFailure({ operation: "payout.completed_but_not_recorded", moneyMoved: true, next: "retry_next_run", entityType: "transactions", entityId: watch.transactionId, transactionId: watch.transactionId, detail: message });
        return { ok: false, httpStatus: 202, error: "The payout reached the ledger; its records are being completed automatically. Nothing will be paid twice." };
      }
      if (verdict.kind === "unknown") {
        await flagLedgerStateUnknown({ transactionId: watch.transactionId, operationType: "payout", product: "group_savings", amount: payoutAmountForFailureReport ?? 0, accountId: watch.poolAccountId, reason: `payout_ledger_state_unknown: ${verdict.reason}` });
        reportBookkeepingFailure({ operation: "payout.outcome_unknown", moneyMoved: "unknown", next: "needs_reconciliation", entityType: "transactions", entityId: watch.transactionId, transactionId: watch.transactionId, detail: verdict.reason });
        return { ok: false, httpStatus: 202, error: "The payout is being confirmed. Nothing will be paid twice." };
      }
    }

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
/** An AUTOMATIC payout (the scheduler is the actor): the attempt is recorded before the money step (required) and the outcome after, with the group cycle as the trigger. */
async function auditedGroupPayout(params: ExecuteGroupPayoutParams, trigger: { type: string; ref: string }): Promise<ExecuteGroupPayoutResult> {
  return auditSystemMovement({
    kind: "group_payout", trigger, subjectUserId: params.recipientUserId, entityType: "group", entityId: params.groupId, idempotencyKey: params.idempotencyKey,
    run: () => executeGroupPayout(params),
    outcomeOf: r => r.ok ? { outcome: "succeeded", reason: r.idempotentReplay ? "already_paid" : "completed", transactionId: r.transactionId } : { outcome: "rejected", reason: r.error.slice(0, 120) },
  });
}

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
    .select("id, user_id, status, payout_collected, total_contributions_made, total_contributions_missed, consecutive_on_time, joined_at")
    .eq("group_id", groupId)
    .in("user_id", candidateUserIds);

  const activeUnpaid = (members ?? []).filter(m => m.status === "active" && !m.payout_collected);
  if (activeUnpaid.length === 0) return null;
  const drawSeed = payoutDrawSeed(groupId, (await getRotationInfo(groupId)).rotationNumber);

  const [trustRes, behaviorRes] = await Promise.all([
    supabase.from("trust_engine").select("user_id, chiuba_trust_score, inputs_snapshot").in("user_id", activeUnpaid.map(m => m.user_id)),
    supabase.from("group_behavior_metrics").select("user_id, group_behavior_score").in("user_id", activeUnpaid.map(m => m.user_id)).eq("window_type", "lifetime"),
  ]);
  const trustScoreByUser    = new Map((trustRes.data    ?? []).map(r => [r.user_id, r.chiuba_trust_score    ?? 0]));
  const enforcedBands1 = isTrustThreeStateEnforced() ? rankingBandsForSet(new Map(activeUnpaid.map(m => [m.user_id, (trustRes.data ?? []).find(r => r.user_id === m.user_id)]))) : null;   // Stage 3B T3: all-or-none skip
  const behaviorScoreByUser = new Map((behaviorRes.data ?? []).map(r => [r.user_id, r.group_behavior_score ?? 0]));

  // enforceRules("early_payout") is the one eligibility check — Trust Band ≥
  // Trusted, no active violation, group health ≥ floor, clean history in
  // this group, minimum history satisfied. Run per-candidate, sequentially
  // (candidate counts per group are small — active members, not all users).
  // Ranked via the one shared engine (payoutRanking.ts) — no local
  // weighting/tuple logic duplicated here.
  // Stage 3B: with the ranking switch ON (default OFF) "completed contribution history" comes from the shared resolver (one batch read); consecutive_on_time has no evidence analogue and stays legacy.
  const effCounters = await effectiveCountersFor("ranking", { groupId }, new Map(activeUnpaid.map(m => [memberKey(groupId, m.user_id), { made: m.total_contributions_made ?? 0, missed: m.total_contributions_missed ?? 0 }])));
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
        completedContributionHistory: effCounters?.get(memberKey(groupId, member.user_id))?.made ?? member.total_contributions_made ?? 0,
        trustBand: enforcedBands1 ? (enforcedBands1.get(member.user_id) ?? null) : scoreToBand(trustScoreByUser.get(member.user_id) ?? 0),
        // The same reproducible seeded draw activation uses (lib/payoutDraw.ts),
        // not joined_at: joining early earns no promotion advantage either.
        drawKey: drawKey(drawSeed, member.user_id),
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

  // The two schedule rows must both change or neither. A row's payout_position
  // travels with the PERSON (the candidate keeps their original position on the
  // cycle they now hold), so each member's own payout_position already agrees
  // with the row they hold and is deliberately not rewritten. Each write is
  // conditional on what we read, so a slot that changed under us is detected
  // instead of overwritten. If the second fails, the first is undone and the error
  // is thrown, so the payout job pays nobody this run and retries, rather than
  // paying against a half-swapped schedule (previously neither write was checked).

  type Step = { apply: () => PromiseLike<{ data: unknown; error: { message: string } | null }>; undo: () => PromiseLike<unknown> };
  const steps: Step[] = [
    {
      apply: () => supabase.from("group_cycles").update({ payout_recipient_user_id: candidate.userId, payout_position: candidate.payoutPosition, updated_at: now })
        .eq("id", currentCycleRowId).eq("payout_recipient_user_id", defaultingUserId).select("id"),
      undo: () => supabase.from("group_cycles").update({ payout_recipient_user_id: defaultingUserId, payout_position: currentCyclePosition, updated_at: now }).eq("id", currentCycleRowId),
    },
    {
      apply: () => supabase.from("group_cycles").update({ payout_recipient_user_id: defaultingUserId, payout_position: currentCyclePosition, updated_at: now })
        .eq("id", candidate.cycleRowId).eq("payout_recipient_user_id", candidate.userId).select("id"),
      undo: () => supabase.from("group_cycles").update({ payout_recipient_user_id: candidate.userId, payout_position: candidate.payoutPosition, updated_at: now }).eq("id", candidate.cycleRowId),
    },
  ];

  const applied: Step[] = [];
  for (const step of steps) {
    const { data, error } = await step.apply();
    const changed = Array.isArray(data) ? data.length : 0;
    if (error || changed === 0) {
      for (const done of applied.reverse()) {
        try { await done.undo(); } catch (undoErr) { console.error("[PAYOUT_ENGINE] could not undo part of a failed slot swap:", (undoErr as Error).message); }
      }
      throw new Error(error ? `Slot swap failed and was undone: ${error.message}` : "Slot swap failed and was undone: the schedule changed while it was being swapped");
    }
    applied.push(step);
  }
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
    .select("id, user_id, status, payout_collected, total_contributions_made, total_contributions_missed, consecutive_on_time")
    .eq("group_id", groupId)
    .in("user_id", paidUserIds);

  const activeUnpaidPayers = (members ?? []).filter(m => m.status === "active" && !m.payout_collected);
  if (activeUnpaidPayers.length === 0) return null;

  const [trustRes, behaviorRes] = await Promise.all([
    supabase.from("trust_engine").select("user_id, chiuba_trust_score, inputs_snapshot").in("user_id", activeUnpaidPayers.map(m => m.user_id)),
    supabase.from("group_behavior_metrics").select("user_id, group_behavior_score").in("user_id", activeUnpaidPayers.map(m => m.user_id)).eq("window_type", "lifetime"),
  ]);
  const trustScoreByUser    = new Map((trustRes.data    ?? []).map(r => [r.user_id, r.chiuba_trust_score    ?? 0]));
  const enforcedBands2 = isTrustThreeStateEnforced() ? rankingBandsForSet(new Map(activeUnpaidPayers.map(m => [m.user_id, (trustRes.data ?? []).find(r => r.user_id === m.user_id)]))) : null;   // Stage 3B T3: all-or-none skip
  const behaviorScoreByUser = new Map((behaviorRes.data ?? []).map(r => [r.user_id, r.group_behavior_score ?? 0]));
  const paidAtByUser = new Map(paidRequests.map((r: { user_id: string; paid_at: string }) => [r.user_id, r.paid_at]));

  // Ranked via the one shared engine (payoutRanking.ts) — same criteria
  // shape rankEarlyPayoutCandidates uses, just "earliest payment request"
  // instead of "earliest joined" as the final tie-break.
  const effPayers = await effectiveCountersFor("ranking", { groupId }, new Map(activeUnpaidPayers.map(m => [memberKey(groupId, m.user_id), { made: m.total_contributions_made ?? 0, missed: m.total_contributions_missed ?? 0 }])));
  const ranked = rankByCriteria(activeUnpaidPayers.map(member => {
    const paidAt = paidAtByUser.get(member.user_id) as string | undefined;
    return {
      entity: member,
      criteria: payoutRankCriteria({
        groupBehaviorScore: behaviorScoreByUser.get(member.user_id) ?? 0,
        contributionConsistency: member.consecutive_on_time ?? 0,
        completedContributionHistory: effPayers?.get(memberKey(groupId, member.user_id))?.made ?? member.total_contributions_made ?? 0,
        trustBand: enforcedBands2 ? (enforcedBands2.get(member.user_id) ?? null) : scoreToBand(trustScoreByUser.get(member.user_id) ?? 0),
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
// ── Rotation completion ──────────────────────────────────────────────────────
// Completes a rotation ONLY when every turn is shown to have been paid
// (lib/rotationCompletion.ts); reaching the last cycle number is not enough.
// Safe to call repeatedly: it does nothing unless the group is active and on the
// last cycle of its rotation, and only one caller can move it to completed.
// If the evidence is incomplete the group stays active, nothing is credited, and
// the payout job retries this check on its next run.
export async function finalizeRotationIfComplete(
  groupId: string,
  initiatedBy: string | null,
): Promise<{ status: "completed" | "not_complete" | "not_applicable"; problems?: string[] }> {
  const { data: group } = await supabase
    .from("groups")
    .select("id, name, status, current_cycle, current_member_count, total_cycles_planned, cycle_started_at, migration_checkpoint_id")
    .eq("id", groupId)
    .maybeSingle();
  if (!group || group.status !== "active") return { status: "not_applicable" };

  const totalCyclesPlanned = group.total_cycles_planned ?? group.current_member_count ?? 0;
  const rotation = await getRotationInfo(groupId);
  const endCycle = rotationEndCycle(rotation, totalCyclesPlanned);
  if (totalCyclesPlanned < 1 || (group.current_cycle ?? 1) < endCycle) return { status: "not_applicable" };

  const loaded = await loadRotationVerdict(group, rotation);
  if ("error" in loaded) {
    console.error(`[ROTATION] group ${groupId}: could not read the completion evidence (${loaded.error}); not completing, will retry`);
    return { status: "not_complete", problems: [`Could not read the completion evidence: ${loaded.error}`] };
  }
  const verdict = loaded.verdict;

  if (!verdict.complete) {
    console.error(`[ROTATION] group ${groupId} (${group.name}) reached its last cycle but is NOT complete, left active for review: ${verdict.problems.join("; ")}`);
    return { status: "not_complete", problems: verdict.problems };
  }

  // Participants first (idempotent), then the group: if this stops half-way the
  // next run finds the participants already completed and finishes the group.
  const { data: participants } = await supabase
    .from("group_members").select("id, user_id, total_contributions_missed").eq("group_id", groupId).in("status", ["active", "completed"]);
  await supabase.from("group_members").update({ status: "completed" }).eq("group_id", groupId).eq("status", "active");

  // Claim the completion: only one caller moves active -> completed, so credit,
  // events and milestones are issued exactly once.
  const { data: claimed } = await supabase.from("groups").update({ status: "completed" }).eq("id", groupId).eq("status", "active").select("id");
  if (!claimed || claimed.length === 0) return { status: "completed" };

  const migratedInitial = isMigratedInitialRotation({ migration_checkpoint_id: group.migration_checkpoint_id, rotation_number: rotation.rotationNumber });
  try {
    await recordCompletedRotation({
      groupId, rotation, plannedCycles: totalCyclesPlanned, startedAt: group.cycle_started_at ?? null,
      evidence: verdict.evidence, creditEligible: !migratedInitial,
      participants: (participants ?? []).map(p => p.user_id),
    });
  } catch (err) {
    console.error("[ROTATION] could not write the rotation history record:", (err as Error).message);
  }

  // A migrated group's initial rotation is partly pre-Chiuba history that cannot
  // be verified, so it earns no completion milestone or "first circle" event.
  // (Its membership status still becomes completed; the trust boundary keeps it
  // out of scoring.) Every other rotation is credited as before.
  if (migratedInitial) return { status: "completed" };

  const members = participants ?? [];
  const group_name = group.name;
  for (const m of members) {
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
      payload: { groupId, groupName: group_name, totalCycles: totalCyclesPlanned },
      initiatedBy: initiatedBy ?? undefined,
      source: "groups",
    });

    if (isFirstCircleCompletion) {
      await emitEvent({
        eventType: "first_savings_cycle_completed",
        aggregateId: m.user_id,
        aggregateType: "user",
        payload: { groupId, groupName: group_name },
        initiatedBy: initiatedBy ?? undefined,
        source: "groups",
      }).catch(err => console.error("[EVENTS] first_savings_cycle_completed failed:", (err as Error).message));
    }

    await awardMilestone({ userId: m.user_id, groupId, milestoneType: "group_completed", groupName: group_name });
    if ((m.total_contributions_missed ?? 0) === 0) {
      await awardMilestone({ userId: m.user_id, groupId, milestoneType: "perfect_record", groupName: group_name });
    }
  }

  return { status: "completed" };
}

export async function runAutomaticGroupPayouts(opts: { groupIds?: string[] } = {}): Promise<{ success: boolean; errors: string[]; executed: number }> {
  const errors: string[] = [];
  let executed = 0;
  const now = new Date();

  // Every active group, regardless of payout_order_type — activation
  // already generates a real schedule unconditionally (rankPayoutOrder +
  // generateCycleSchedule), so a pre-existing group still labeled 'manual'
  // has just as real a schedule as one labeled 'automatic'. Manual order no
  // longer changes execution behavior at all (Payout System item 3).
  const activeGroups = await readAll<{ id: string; name: string; current_cycle: number | null; migration_checkpoint_id: string | null; total_cycles_planned: number | null; current_member_count: number | null }>((from, to) => {
    let q = supabase.from("groups").select("id, name, current_cycle, migration_checkpoint_id, total_cycles_planned, current_member_count").eq("status", "active").order("id").range(from, to);
    if (opts.groupIds) q = q.in("id", opts.groupIds);
    return q;
  });

  for (const group of activeGroups ?? []) {
    try {
      const currentCycle = group.current_cycle ?? 1;

      const { data: cycleRow } = await supabase
        .from("group_cycles")
        .select("id, status, grace_ends_at, payout_recipient_user_id, payout_position")
        .eq("group_id", group.id)
        .eq("cycle_number", currentCycle)
        .maybeSingle();

      if (!cycleRow?.payout_recipient_user_id) continue; // no schedule row yet for this cycle — nothing to pay out

      // The last cycle of the rotation has been paid and recorded, but the group is
      // still active: only the completion check is outstanding (it found the
      // evidence incomplete, or stopped part-way). Re-run just that check. Nothing
      // is paid and nothing is re-announced.
      if (cycleRow.status === "completed") {
        const rotationNow = await getRotationInfo(group.id);
        const planned = group.total_cycles_planned ?? group.current_member_count ?? 0;
        if (planned > 0 && currentCycle >= rotationEndCycle(rotationNow, planned)) {
          await finalizeRotationIfComplete(group.id, null);
          continue;
        }
      }
      if (isWithinGracePeriod(cycleRow.grace_ends_at, now)) continue; // not this cycle's turn yet

      const { data: recipientMember } = await supabase
        .from("group_members")
        .select("payout_collected, total_contributions_missed, total_contributions_made")
        .eq("group_id", group.id)
        .eq("user_id", cycleRow.payout_recipient_user_id)
        .maybeSingle();

      if (recipientMember?.payout_collected) {
        // Collected, yet the group is STILL on this cycle: the payout went through but the bookkeeping that advances
        // the cycle did not finish. Hand it back to executeGroupPayout, which completes it exactly once (and does
        // nothing unless this cycle's payout transaction actually exists, so it can never pay anyone again).
        const stuckKey = `group-payout-${group.id}-cycle-${currentCycle}`;
        if (await findIdempotentReplay(stuckKey)) {
          const finished = await auditedGroupPayout({ groupId: group.id, recipientUserId: cycleRow.payout_recipient_user_id, idempotencyKey: stuckKey, initiatedBy: null }, { type: "payout_resume", ref: `${group.id}:cycle-${currentCycle}` });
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
      // A migrated group's initial rotation follows the order its members
      // agreed before Chiuba; neither promotion path may reshuffle it
      // (lib/migrationTrustBoundary.ts). Ordinary groups are unaffected.
      const canPromote = promotionAllowed({
        migration_checkpoint_id: group.migration_checkpoint_id,
        rotation_number: group.migration_checkpoint_id ? (await getRotationInfo(group.id)).rotationNumber : 1,
      });
      const paidCandidate = canPromote ? await rankPaidEarlyAccessCandidates(group.id, currentCycle) : null;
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
      if (canPromote
          && effectiveRecipientUserId === cycleRow.payout_recipient_user_id
          && await promotionApplies(group.id, cycleRow.payout_recipient_user_id, recipientMember)) {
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
      const result = await auditedGroupPayout({
        groupId: group.id,
        recipientUserId: effectiveRecipientUserId,
        idempotencyKey: `group-payout-${group.id}-cycle-${currentCycle}`,
        initiatedBy: null,
        promotionContext: promotionReason
          ? { originalScheduledUserId, reason: promotionReason }
          : undefined,
      }, { type: "group_cycle", ref: `${group.id}:cycle-${currentCycle}` });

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

// Stage 3B Part A: "does the scheduled recipient have a current missed contribution?" Legacy = lifetime missed counter > 0. With its own switch (default OFF) the shared resolver decides instead
// (a recovered or exempt miss is history, not a current miss; unknown promotes nobody). Observation (own switch, default OFF) only logs a difference. A failure here falls back to legacy.
async function promotionApplies(groupId: string, userId: string, member: { total_contributions_missed?: number | null; total_contributions_made?: number | null } | null | undefined): Promise<boolean> {
  const legacy = (member?.total_contributions_missed ?? 0) > 0;
  const promotionActive = await consumerActive("promotion");   // Stage 3B Task 7
  if (!(promotionActive || isResolverObserving())) return legacy;
  try {
    const resolved = await assessMemberObligations({ userId, groupId, counters: { made: member?.total_contributions_made ?? 0, missed: member?.total_contributions_missed ?? 0 } });
    const obs = observe("promotion", legacy ? "yes" : "no", resolved);
    if (obs.differs) console.info(JSON.stringify({ evt: "obligation_resolver_difference", userId, groupId, ...obs, reason: resolved.reason }));
    if (!promotionActive) return legacy;
    const d = decideFromResolved("promotion", resolved, { legacyAdverse: legacy }).decision;
    return d === "yes" ? true : d === "no" ? false : legacy;   // Unknown keeps the legacy outcome
  } catch { return legacy; }
}
