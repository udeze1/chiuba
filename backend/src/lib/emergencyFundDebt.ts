import { v4 as uuidv4 } from "uuid";
import { supabase } from "./supabase";
import { reportBookkeepingFailure } from "./bookkeeping";
import { emitEvent } from "./events";
import { triggerTrust } from "./trust";
import { getUserAccount, getGroupEmergencyFundAccount } from "./groupAccounts";
import { processVoluntaryDebtRepayment, type VoluntaryDebtRepaymentResult } from "./ledger";
import { decideMoneyOutcome, flagLedgerStateUnknown, closeAsFailedUnlessMoved } from "./moneyOutcome";
import { insertIdempotentTransaction, findIdempotentReplay } from "./idempotency";
import { recordOutcome } from "./outcomes";
import { loadBackedDisbursements, keepProvenDebts, provenDisbursements } from "./efDisbursementEvidence";
import { EMERGENCY_FUND_DEBT_CONFIG } from "../config/groupSavingsConfig";

import { customerOrigin } from "./transactionOrigin";
// ── Emergency Fund Debt Attribution & Recovery ────────────────────────────────
// Centralizes everything specific to group_emergency_fund_debts /
// group_emergency_fund_debt_repayments. group_cycles/group_cycle_contributions
// remain the source of truth for who missed what; the existing Emergency Fund
// shortfall-cover code in payoutEngine.ts (frozen, untouched) remains the
// only place real EF money moves to cover a shortfall. This file only
// attributes that already-real disbursement to the specific member(s) who
// caused it, tracks what they owe as a non-money obligation record, and
// recovers it (voluntarily or via payout deduction).

export type ReconcileDebtsResult = { created: number; debtorUserIds: string[] };

// The debt-creation entry point — called from executeGroupPayout() right
// after the existing (unmodified) EF top-up block, on EVERY payout attempt
// for a cycle, not just the run where the top-up happened to fire. Derived
// from durable transaction state (does a real emergency_fund_disbursement
// transaction already exist for this cycle) rather than an in-memory flag,
// so a crash between the top-up committing and this function running is
// self-healing on the very next retry — see the Emergency Fund Debt
// Attribution & Recovery plan for the full reasoning.
export async function reconcileEmergencyFundDebtsForCycle(params: {
  groupId: string;
  groupName: string;
  cycleNumber: number;
  contributionAmount: number;
}): Promise<ReconcileDebtsResult> {
  const { groupId, groupName, cycleNumber, contributionAmount } = params;

  // Approved 2026-10-27 (Proposal B2): only a disbursement that is successful AND proven by the ledger can create a debt. The old query took every
  // emergency_fund_disbursement row for the cycle whatever its status (failed, pending, or success with no ledger movement), used
  // the first one as the debt's disbursement_transaction_id and summed all their amounts.
  let disbursements;
  try {
    disbursements = await loadBackedDisbursements(groupId, cycleNumber);
  } catch (err) {
    console.error("[EMERGENCY_FUND_DEBT] disbursement evidence unreadable, no debt created this attempt:", (err as Error).message);
    return { created: 0, debtorUserIds: [] };
  }

  if (disbursements.length === 0) {
    return { created: 0, debtorUserIds: [] }; // no EF usage this cycle — no debt, per the locked model
  }

  const disbursementTransactionId = disbursements[0].id;
  const sumToppedUp = disbursements.reduce((sum, d) => sum + (d.total_amount ?? 0), 0);

  const { data: missedRows } = await supabase
    .from("group_cycle_contributions")
    .select("id, member_id, user_id")
    .eq("group_id", groupId)
    .eq("cycle_number", cycleNumber)
    .eq("status", "missed");

  if (!missedRows || missedRows.length === 0) return { created: 0, debtorUserIds: [] };

  // The pool account is a running balance across the group's whole lifetime,
  // not cycle-scoped, so the real top-up amount can differ slightly from
  // this cycle's exact missed-contribution total — captured verbatim below,
  // never silently absorbed into either figure (locked model decision).
  const sumExpectedDebt = missedRows.length * contributionAmount;
  const varianceAmount = sumExpectedDebt - sumToppedUp;

  const debtorUserIds: string[] = [];
  let created = 0;

  for (const row of missedRows) {
    // Bug B fix (Emergency Fund reliability pass, 2026-10-03): this used to
    // be INSERT-only, so a second real disbursement for the same cycle
    // recomputed the correct sumToppedUp/reconciliation_note above, then
    // silently discarded it the moment the INSERT hit the real unique
    // constraint on group_cycle_contribution_id -- the existing debt row
    // was never updated, so ledger reality could outrun debt-record reality.
    // Upsert on that same real constraint instead: the EF-side totals
    // (disbursement_transaction_id, original_amount, reconciliation_note)
    // always get refreshed to the current truth, while repayment-progress
    // columns (status, repaid_amount, remaining_amount, repaid_at) are
    // deliberately NOT included in this payload, so Postgres leaves them
    // untouched on conflict -- a member's voluntary/payout-deduction
    // repayment progress can never be reset by a later EF-side reconcile.
    //
    // Pre-check below is for notification/trust-trigger timing only (fire
    // once, on genuine first creation) -- it does not gate the upsert
    // itself, which is unconditionally safe and correct under concurrency
    // regardless of this check's outcome. A narrow race here could in
    // theory double-fire the GS-44 notification/triggerTrust call if two
    // reconcile passes for the same still-new row land at nearly the same
    // instant; it cannot cause incorrect financial state either way.
    const { data: existingBefore } = await supabase
      .from("group_emergency_fund_debts")
      .select("id")
      .eq("group_cycle_contribution_id", row.id)
      .maybeSingle();
    const wasAlreadyTracked = !!existingBefore;

    const { data: upserted, error } = await supabase
      .from("group_emergency_fund_debts")
      .upsert({
        group_id: groupId,
        cycle_number: cycleNumber,
        member_id: row.member_id,
        user_id: row.user_id,
        group_cycle_contribution_id: row.id,
        disbursement_transaction_id: disbursementTransactionId,
        original_amount: contributionAmount,
        reconciliation_note: {
          efDisbursementTransactionIds: disbursements.map(d => d.id),
          sumToppedUp,
          sumExpectedDebt,
          varianceAmount,
        },
      }, { onConflict: "group_cycle_contribution_id" })
      .select("id")
      .single();
    const inserted = wasAlreadyTracked ? null : upserted;

    if (error) {
      console.error("[EMERGENCY_FUND_DEBT] failed to upsert debt row:", error.message);
      continue;
    }
    if (!inserted) continue;

    created++;
    debtorUserIds.push(row.user_id);

    // Immediate Trust recalculation — a debt event shouldn't sit stale until
    // the nightly batch, same reasoning groupCycles.ts already applies to
    // missed-contribution detection.
    triggerTrust(row.user_id).catch(err => {
      console.error("[EMERGENCY_FUND_DEBT] triggerTrust failed:", (err as Error).message);
    });

    // GS-44 — debtor informed.
    emitEvent({
      eventType: "emergency_fund_debt_created",
      aggregateId: row.user_id,
      aggregateType: "user",
      payload: { groupId, groupName, cycle: cycleNumber },
      amount: contributionAmount,
      source: "emergencyFundDebt",
    }).catch(err => console.error("[EMERGENCY_FUND_DEBT] GS-44 emit failed:", (err as Error).message));
  }

  // GS-45 — leader informed once per cycle (batched count), not once per
  // defaulting member. Emitted with aggregateType "group" (the leader isn't
  // the aggregate itself), same recipient-resolution convention already
  // established for emergency_fund_credited/disbursed — the real recipient
  // is pulled from payload.leaderUserId in notificationEventMapping.ts.
  if (created > 0) {
    const { data: leader } = await supabase
      .from("group_members")
      .select("user_id")
      .eq("group_id", groupId)
      .eq("role", "leader")
      .eq("status", "active")
      .maybeSingle();

    if (leader?.user_id) {
      emitEvent({
        eventType: "emergency_fund_covered_default",
        aggregateId: groupId,
        aggregateType: "group",
        payload: { leaderUserId: leader.user_id, groupName, cycle: cycleNumber, count: created },
        amount: created * contributionAmount,
        source: "emergencyFundDebt",
      }).catch(err => console.error("[EMERGENCY_FUND_DEBT] GS-45 emit failed:", (err as Error).message));
    }
  }

  return { created, debtorUserIds };
}

export type OutstandingDebtSummary = { hasOutstanding: boolean; totalOutstanding: number; debtCount: number };

// Shared by rules.ts's three eligibility checks (group_create, group_join,
// group_lead_transfer) — any debt not yet fully repaid, in ANY group.
export async function getOutstandingDebtSummary(userId: string): Promise<OutstandingDebtSummary> {
  const { data } = await supabase
    .from("group_emergency_fund_debts")
    .select("remaining_amount, disbursement_transaction_id, group_id")
    .eq("user_id", userId)
    .neq("status", "repaid");

  // Approved 2026-10-27 (Proposal B2): a debt whose disbursement is not proven does not block a member. If the evidence cannot be read, behave as before
  // (count the debt) rather than quietly letting an obligation lapse.
  let rows = data ?? [];
  try { rows = await keepProvenDebts(rows); } catch (err) { console.error("[EMERGENCY_FUND_DEBT] evidence unreadable, counting all debts:", (err as Error).message); }
  const totalOutstanding = rows.reduce((sum, r) => sum + (r.remaining_amount ?? 0), 0);
  return { hasOutstanding: rows.length > 0, totalOutstanding, debtCount: rows.length };
}

export type OutstandingGroupDebt = { id: string; remainingAmount: number; cycleNumber: number };

// FIFO-ordered (oldest cycle first) — used by payoutEngine.ts to build the
// debt_ids array for the payout-with-debt-repayment RPC. Scoped to ONE
// group's debt only — Emergency Fund debt belongs to the group that
// covered it, so a payout in Group A only ever repays Group A's debt.
export async function getOutstandingDebtsForMemberInGroup(userId: string, groupId: string): Promise<OutstandingGroupDebt[]> {
  const { data } = await supabase
    .from("group_emergency_fund_debts")
    .select("id, remaining_amount, cycle_number, disbursement_transaction_id, group_id")
    .eq("user_id", userId)
    .eq("group_id", groupId)
    .neq("status", "repaid")
    .order("cycle_number", { ascending: true })
    .order("created_at", { ascending: true });

  // Approved 2026-10-27 (Proposal B2): only proven debts are deducted from a payout (the database refuses repayment of an unproven one, which would abort
  // the whole payout). If the evidence cannot be read, deduct nothing this time: the payout must not fail and the debt remains.
  let rows = data ?? [];
  try { rows = await keepProvenDebts(rows); } catch (err) { console.error("[EMERGENCY_FUND_DEBT] evidence unreadable, no debt deducted from this payout:", (err as Error).message); rows = []; }
  return rows.map(d => ({ id: d.id, remainingAmount: d.remaining_amount, cycleNumber: d.cycle_number }));
}

export type VoluntaryRepayResult =
  | {
      ok: true;
      idempotentReplay?: true;
      transactionId: string;
      reference: string | null;
      appliedAmount?: number;
      remainingAmount?: number;
      status?: "partially_repaid" | "repaid";
    }
  | { ok: false; httpStatus: number; error: string };

// Member-initiated only — never triggered automatically by money entering a
// wallet (locked rule: never surprise-drain a user's balance).
export async function voluntarilyRepayDebt(params: {
  userId: string;
  debtId: string;
  amount: number;
  idempotencyKey?: string;
}): Promise<VoluntaryRepayResult> {
  const { userId, debtId, amount, idempotencyKey } = params;

  try {
    const replay = await findIdempotentReplay(idempotencyKey);
    if (replay) {
      // Real defect found on re-audit (2026-08-05): unconditionally reported
      // ok:true regardless of the replayed row's real status — a member
      // retrying after their first attempt genuinely failed (row is
      // inserted 'pending' below, only flips to 'success' once the RPC
      // completes) would be told their debt was repaid when it wasn't.
      if (replay.status !== "success") {
        return { ok: false, httpStatus: 409, error: `A previous repayment attempt is still ${replay.status} — please try again` };
      }
      return { ok: true, idempotentReplay: true, transactionId: replay.transactionId, reference: replay.reference };
    }

    const { data: debt } = await supabase
      .from("group_emergency_fund_debts")
      .select("id, group_id, user_id, status, remaining_amount, disbursement_transaction_id, groups(name)")
      .eq("id", debtId)
      .maybeSingle() as { data: { id: string; group_id: string; user_id: string; status: string; remaining_amount: number; disbursement_transaction_id: string; groups: { name: string } | null } | null };

    if (!debt) return { ok: false, httpStatus: 404, error: "Debt not found" };
    if (debt.user_id !== userId) return { ok: false, httpStatus: 403, error: "This debt does not belong to you" };
    if (debt.status === "repaid" || debt.remaining_amount <= 0) {
      return { ok: false, httpStatus: 400, error: "This debt has already been fully repaid" };
    }
    if (!amount || typeof amount !== "number" || amount <= 0) {
      return { ok: false, httpStatus: 400, error: "A valid amount is required" };
    }
    // Approved 2026-10-27 (Proposal B2): a debt can be repaid only while its Emergency Fund disbursement is proven by the ledger.
    let proven: Set<string>;
    try { proven = await provenDisbursements([debt]); } catch { return { ok: false, httpStatus: 503, error: "We could not verify this debt right now. Please try again shortly." }; }
    if (!proven.has(`${debt.disbursement_transaction_id}|${debt.group_id}`)) {
      return { ok: false, httpStatus: 409, error: "This debt cannot be repaid because the Emergency Fund payment it relates to could not be verified. Please contact support." };
    }

    const memberAccount = await getUserAccount(userId);
    if (!memberAccount) return { ok: false, httpStatus: 404, error: "Your active wallet not found" };

    const efAccount = await getGroupEmergencyFundAccount(debt.group_id);
    if (!efAccount) return { ok: false, httpStatus: 404, error: "Emergency fund account not found for this group" };

    const transactionId = uuidv4();
    const reference = `EFR-${Date.now()}-${Math.random().toString(36).substring(2, 8).toUpperCase()}`;

    let txInsert;
    try {
      txInsert = await insertIdempotentTransaction({
        id: transactionId,
        reference,
        transaction_type: "emergency_fund_repayment", ...customerOrigin(userId),
        status: "pending",
        total_amount: amount,
        currency: "NGN",
        initiated_by: userId,
        idempotency_key: idempotencyKey ?? null,
        metadata: { debt_id: debtId, group_id: debt.group_id },
      });
    } catch {
      return { ok: false, httpStatus: 500, error: "Failed to create transaction record" };
    }
    if (txInsert.isReplay) {
      if (txInsert.transaction.status !== "success") {
        return { ok: false, httpStatus: 409, error: `A previous repayment attempt is still ${txInsert.transaction.status} — please try again` };
      }
      return { ok: true, idempotentReplay: true, transactionId: txInsert.transaction.transactionId, reference: txInsert.transaction.reference };
    }

    let rpcResult: VoluntaryDebtRepaymentResult;
    try {
      rpcResult = await processVoluntaryDebtRepayment({
        memberAccountId: memberAccount.id,
        efAccountId: efAccount.id,
        transactionId,
        debtId,
        amount,
        description: "Emergency Fund debt repayment",
      });
    } catch (err) {
      // The ledger decides what a thrown call meant, never the error (lib/moneyOutcome.ts). The debt row is updated in the SAME database
      // transaction as the ledger entries, so a posted ledger means the debt was reduced too.
      const verdict = await decideMoneyOutcome(transactionId, [{ accountId: memberAccount.id, entryType: "debit" }, { accountId: efAccount.id, entryType: "credit" }], err);
      if (verdict.kind === "succeeded") {
        console.error("[EMERGENCY_FUND_DEBT] repayment call errored but the ledger shows it posted; continuing as completed", { transactionId });
        const [debit, credit] = verdict.entries;
        const { data: debtNow } = await supabase.from("group_emergency_fund_debts").select("remaining_amount, status").eq("id", debtId).maybeSingle();
        rpcResult = {
          memberBalanceBefore: Number(debit.balance_before), memberBalanceAfter: Number(debit.balance_after),
          efBalanceBefore: Number(credit.balance_before), efBalanceAfter: Number(credit.balance_after),
          appliedAmount: Number(debit.balance_before) - Number(debit.balance_after),
          debtRemainingAfter: Number(debtNow?.remaining_amount ?? 0),
          debtStatusAfter: debtNow?.status === "repaid" ? "repaid" : "partially_repaid",
        };
      } else if (verdict.kind === "unknown") {
        await flagLedgerStateUnknown({ transactionId, operationType: "emergency_fund_repayment", product: "group_savings", amount, accountId: memberAccount.id, reason: `emergency_fund_repayment_ledger_state_unknown: ${verdict.reason}` });
        reportBookkeepingFailure({ operation: "ef_repayment.outcome_unknown", moneyMoved: "unknown", next: "needs_reconciliation", entityType: "transactions", entityId: transactionId, transactionId, detail: verdict.reason });
        return { ok: false, httpStatus: 202, error: "Your repayment is being checked. Please do not try again. Check your group for the result." };
      } else {
        const closed = await closeAsFailedUnlessMoved(transactionId);     // atomic: refuses if a delayed statement moved the money after the verdict
        if (closed.kind === "moved") {
          await flagLedgerStateUnknown({ transactionId, operationType: "emergency_fund_repayment", product: "group_savings", amount, accountId: memberAccount.id, reason: "emergency_fund_repayment_moved_after_failure_verdict" });
          reportBookkeepingFailure({ operation: "ef_repayment.moved_after_failure_verdict", moneyMoved: true, next: "needs_reconciliation", entityType: "transactions", entityId: transactionId, transactionId, detail: "the ledger shows the money moved after a failure verdict" });
          return { ok: false, httpStatus: 202, error: "Your repayment is being checked. Please do not try again. Check your group for the result." };
        }
        return { ok: false, httpStatus: 400, error: err instanceof Error ? err.message : "Repayment failed" };
      }
    }

    await supabase.from("transactions").update({ status: "success", updated_at: new Date().toISOString() }).eq("id", transactionId);

    recordOutcome({
      transactionId, operationType: "emergency_fund_repayment", product: "group_savings",
      status: "success", amount: rpcResult.appliedAmount,
      happyPath: true, recoveryType: "self_recovered",
      metadata: { debtId, repaymentType: "voluntary" },
    }).catch(err => console.error("[EMERGENCY_FUND_DEBT] recordOutcome failed:", (err as Error).message));

    // GS-47 — only on full settlement, not every partial repayment.
    if (rpcResult.debtStatusAfter === "repaid") {
      emitEvent({
        eventType: "emergency_fund_debt_repaid",
        aggregateId: userId,
        aggregateType: "user",
        payload: { groupId: debt.group_id, groupName: debt.groups?.name ?? "your group" },
        amount: rpcResult.appliedAmount,
        transactionId,
        source: "emergencyFundDebt",
      }).catch(err => console.error("[EMERGENCY_FUND_DEBT] GS-47 emit failed:", (err as Error).message));
    }

    return {
      ok: true,
      transactionId,
      reference,
      appliedAmount: rpcResult.appliedAmount,
      remainingAmount: rpcResult.debtRemainingAfter,
      status: rpcResult.debtStatusAfter,
    };
  } catch (err: unknown) {
    return { ok: false, httpStatus: 500, error: err instanceof Error ? err.message : "Repayment failed" };
  }
}

// Group Health's Emergency-Fund-usage signal — deliberately re-derived from
// CURRENTLY non-repaid debt only (unlike Trust's permanent penalty), so it
// lifts once a debt is actually repaid: a live snapshot of the group's
// present safety-net exposure, not the member's personal history.
export async function computeGroupEfUsagePenalty(groupId: string, activeMemberCount: number): Promise<number> {
  if (activeMemberCount <= 0) return 0;

  const { data } = await supabase
    .from("group_emergency_fund_debts")
    .select("user_id, disbursement_transaction_id, group_id")
    .eq("group_id", groupId)
    .neq("status", "repaid");

  // Approved 2026-10-27 (Proposal B2): an unproven debt is not a safety-net exposure of the group.
  let rows = data ?? [];
  try { rows = await keepProvenDebts(rows); } catch (err) { console.error("[EMERGENCY_FUND_DEBT] evidence unreadable, counting all debts:", (err as Error).message); }
  const distinctDebtors = new Set(rows.map(d => d.user_id)).size;
  const ratio = distinctDebtors / activeMemberCount;
  return Math.min(EMERGENCY_FUND_DEBT_CONFIG.GROUP_HEALTH_PENALTY_CAP, ratio);
}

// GS-46 — weekly reminder job (scheduler.ts), not daily, to avoid nagging a
// debtor every single day. Batched per user across every outstanding debt
// they have (possibly across more than one group).
export async function runEmergencyFundDebtReminders(): Promise<{ success: boolean; errors: string[] }> {
  const errors: string[] = [];
  const cooldownCutoff = new Date(Date.now() - EMERGENCY_FUND_DEBT_CONFIG.RISK_REMINDER_COOLDOWN_DAYS * 24 * 3600 * 1000).toISOString();

  const { data: debts } = await supabase
    .from("group_emergency_fund_debts")
    .select("id, user_id, remaining_amount, last_reminder_sent_at, disbursement_transaction_id, group_id")
    .neq("status", "repaid")
    .or(`last_reminder_sent_at.is.null,last_reminder_sent_at.lt.${cooldownCutoff}`);

  // Approved 2026-10-27 (Proposal B2): never ask a member to repay a debt that is not proven. If the evidence cannot be read, send no reminders this run.
  let remindable = debts ?? [];
  try { remindable = await keepProvenDebts(remindable); } catch (err) { errors.push(`evidence unreadable, no reminders sent: ${(err as Error).message}`); remindable = []; }

  const byUser = new Map<string, { debtIds: string[]; total: number }>();
  for (const d of remindable) {
    const entry = byUser.get(d.user_id) ?? { debtIds: [], total: 0 };
    entry.debtIds.push(d.id);
    entry.total += d.remaining_amount ?? 0;
    byUser.set(d.user_id, entry);
  }

  for (const [userId, { debtIds, total }] of byUser) {
    try {
      await emitEvent({
        eventType: "emergency_fund_debt_outstanding_reminder",
        aggregateId: userId,
        aggregateType: "user",
        payload: {},
        amount: total,
        source: "emergencyFundDebt",
      });
      await supabase
        .from("group_emergency_fund_debts")
        .update({ last_reminder_sent_at: new Date().toISOString() })
        .in("id", debtIds);
    } catch (err) {
      errors.push(`${userId}: ${(err as Error).message}`);
    }
  }

  return { success: errors.length === 0, errors };
}
