import { supabase } from "./supabase";
import { writeAuditLog } from "./compliance";
import { recordOutcome, type OperationType } from "./outcomes";
import { emitEvent } from "./events";
import { reportBookkeepingFailure } from "./bookkeeping";
import { randomUUID } from "node:crypto";

// FG-25: utility payments held for review before Wave 7 stay "pending" for ever, with nothing debited. This closes ONE of them, and only with evidence that no money moved and no provider was
// called. History is kept: the row is marked failed with who, when and why. Nothing is credited, because nothing was taken.
//
// FG-25 INTERIM SCOPE (founder-APPROVED 10 December 2026): (1) the customer is told, with the EXISTING event `utility_failed` (canonical MM-27, "Nothing left your wallet"); (2) an ATTEMPTED audit record is written BEFORE
// the claim and a COMPLETED record AFTER it; (3) a failure after the claim is surfaced as a WARNING, never as a false "failed" answer; (4) cancelled holds whose notice never reached the event log can be listed and re-sent.
//
// KNOWN LIMITATIONS (stated, not hidden):
//  * NOT ATOMIC. The evidence check, the claim, the completed audit record and the notice are separate steps. The attempted-then-completed pattern leaves a durable trace if a later step fails, but it is not a transaction. A true
//    atomic version (check, claim and audit in one database function) needs a migration and is NOT part of this change.
//  * The evidence check (ledger entries, provider attempts) happens before the conditional claim, and the claim does not re-check them: a small time-of-check gap. No release route or job processes held utility rows, so a concurrent debit is not expected.
//  * DUPLICATE-NOTICE RACE. emitEvent's duplicate guard (same transaction id and event type) is a read-then-insert, not a database unique constraint, so two simultaneous re-send calls could both insert an event and the customer could receive two
//    notices. The cancellation itself has exactly one winner, so only the re-send route has this exposure. Whether a unique index exists on events is NOT verified.
const UTILITY_TYPES = ["airtime", "data", "bill"];
/** These "held" rows are NOT never-debited holds: money did or may have moved. They belong to stranded-transaction recovery. */
const MONEY_MAY_HAVE_MOVED = ["debit_state_unknown", "reversal_failed_after_provider_failure"];
export const CANCELLATION_BASIS = "held_never_debited";
export const CANCELLATION_NOTICE_EVENT = "utility_failed";

export type CancellationResult = {
  /** true when the customer notice was recorded in the event log (the notification platform delivers it; delivery itself is NOT confirmed here). */
  customerNotified: boolean;
  /** Anything that went wrong AFTER the cancellation was committed. The cancellation stands; each warning needs follow-up. */
  warnings: string[];
};

async function billerNameFor(transactionId: string, meta: Record<string, unknown>): Promise<string> {
  try {
    const { data } = await supabase.from("events").select("payload").eq("transaction_id", transactionId).eq("event_type", "utility_manual_review_required").limit(1).maybeSingle();
    const named = (data?.payload as { biller_name?: unknown } | null)?.biller_name;
    if (typeof named === "string" && named.trim()) return named;
  } catch { /* fall through to the metadata and the neutral wording */ }
  for (const k of ["biller_name", "billerLabel", "network", "billType"]) if (typeof meta[k] === "string" && (meta[k] as string).trim()) return meta[k] as string;
  return "your biller";
}

/** Emits the customer notice for a cancelled hold. Idempotent per transaction (emitEvent returns the existing row). Never throws. */
async function emitCancellationNotice(tx: { id: string; transaction_type: unknown; total_amount: unknown; initiated_by: unknown; metadata: unknown }, adminId: string): Promise<boolean> {
  try {
    if (typeof tx.initiated_by !== "string" || !tx.initiated_by) return false;
    const event = await emitEvent({
      eventType: CANCELLATION_NOTICE_EVENT, aggregateId: tx.initiated_by, aggregateType: "user",
      payload: { transactionId: tx.id, utilityType: String(tx.transaction_type), biller_name: await billerNameFor(tx.id, (tx.metadata ?? {}) as Record<string, unknown>), reason: CANCELLATION_BASIS, cancelled: true },
      amount: Number(tx.total_amount), transactionId: tx.id, initiatedBy: adminId, source: "admin",
    });
    return !!event?.id;
  } catch (err) {
    console.error("[HELD UTILITY] customer notice could not be recorded:", err instanceof Error ? err.message : err);
    return false;
  }
}

export async function cancelHeldUtilityPayment(transactionId: string, adminId: string, reason: string): Promise<CancellationResult> {
  const { data: tx, error } = await supabase.from("transactions").select("id, status, transaction_type, total_amount, initiated_by, metadata").eq("id", transactionId).maybeSingle();
  if (error) throw new Error("The payment could not be read. Nothing was changed.");
  const meta = (tx?.metadata ?? {}) as Record<string, unknown>;
  if (!tx || !UTILITY_TYPES.includes(String(tx.transaction_type)) || tx.status !== "pending" || meta.requiresManualReview !== true) throw new Error("This is not a held utility payment. Nothing was changed.");
  if (MONEY_MAY_HAVE_MOVED.includes(String(meta.manualReviewReason))) throw new Error("Money may have moved for this payment, so it cannot be cancelled here. Nothing was changed.");
  for (const table of ["ledger_entries", "transaction_attempts"] as const) {
    const evidence = await supabase.from(table).select("id").eq("transaction_id", transactionId).limit(1);
    if (evidence.error) throw new Error("Whether money moved could not be checked. Nothing was changed.");
    if (evidence.data?.length) throw new Error(table === "ledger_entries" ? "This payment has ledger entries, so money moved. Nothing was changed." : "A provider was contacted for this payment. Nothing was changed.");
  }

  // ATTEMPTED record, BEFORE the claim. If it cannot be written nothing is cancelled: no state change without a trace.
  const attemptRef = randomUUID();
  try {
    await writeAuditLog({ action: "utility_hold_cancellation_attempted", userId: adminId, entityId: transactionId, entityType: "transaction", metadata: { reason, attemptRef, customerId: tx.initiated_by ?? null } });
  } catch (err) {
    console.error("[HELD UTILITY] attempt could not be recorded:", err instanceof Error ? err.message : err);
    throw new Error("The cancellation could not be recorded, so nothing was changed. Please try again.");
  }

  const claim = await supabase.from("transactions")
    .update({ status: "failed", updated_at: new Date().toISOString(), metadata: { ...meta, requiresManualReview: false, cancelledBy: adminId, cancellationReason: reason, cancelledAt: new Date().toISOString(), cancellationBasis: CANCELLATION_BASIS } })
    .eq("id", transactionId).eq("status", "pending").eq("metadata->>requiresManualReview", "true").select("id");
  if (claim.error || !claim.data?.length) {
    // The attempt stays on record (it is evidence of what was tried). A best-effort note says it did not take effect.
    await writeAuditLog({ action: "utility_hold_cancellation_not_applied", userId: adminId, entityId: transactionId, entityType: "transaction", metadata: { attemptRef, why: claim.error ? "claim_error" : "already_resolved" } }).catch(() => undefined);
    throw new Error(claim.error ? "The cancellation could not be saved. Nothing was changed." : "This payment was already resolved. Nothing was changed.");
  }

  // From here the cancellation is COMMITTED. A failure below is a WARNING, never a false failure.
  const warnings: string[] = [];
  try {
    await writeAuditLog({ action: "utility_hold_cancelled", userId: adminId, entityId: transactionId, entityType: "transaction", metadata: { reason, attemptRef, customerId: tx.initiated_by ?? null } });
  } catch (err) {
    warnings.push("completion_audit_failed");
    reportBookkeepingFailure({ operation: "utility_hold_cancellation.completed_audit", moneyMoved: false, next: "needs_reconciliation", detail: `cancelled by ${adminId} (attempt ${attemptRef}); completed audit record failed: ${err instanceof Error ? err.message : String(err)}`, entityType: "transactions", entityId: transactionId, transactionId });
  }
  try {
    await recordOutcome({ transactionId, operationType: tx.transaction_type as OperationType, product: "daily_utilities", status: "failed", amount: Number(tx.total_amount), happyPath: false, frictionType: "manual_review", requiresManualReview: false, manualReviewReason: reason, resolvedBy: adminId, failureReason: "manual_review_rejected" });
  } catch (err) {
    warnings.push("outcome_record_failed");
    reportBookkeepingFailure({ operation: "utility_hold_cancellation.outcome", moneyMoved: false, next: "needs_reconciliation", detail: err instanceof Error ? err.message : String(err), entityType: "transactions", entityId: transactionId, transactionId });
  }
  const customerNotified = await emitCancellationNotice(tx, adminId);
  if (!customerNotified) warnings.push("customer_not_notified");
  return { customerNotified, warnings };
}

/** Re-sends the customer notice for an ALREADY cancelled hold (idempotent: an existing notice is not duplicated, subject to the race documented above). */
export async function resendCancellationNotice(transactionId: string, adminId: string): Promise<{ customerNotified: boolean; alreadyNotified: boolean }> {
  const { data: tx, error } = await supabase.from("transactions").select("id, status, transaction_type, total_amount, initiated_by, metadata").eq("id", transactionId).maybeSingle();
  if (error) throw new Error("The payment could not be read. Nothing was sent.");
  const meta = (tx?.metadata ?? {}) as Record<string, unknown>;
  if (!tx || !UTILITY_TYPES.includes(String(tx.transaction_type)) || tx.status !== "failed" || meta.cancellationBasis !== CANCELLATION_BASIS) throw new Error("This is not a cancelled held utility payment. Nothing was sent.");
  const existing = await supabase.from("events").select("id").eq("transaction_id", transactionId).eq("event_type", CANCELLATION_NOTICE_EVENT).limit(1);
  if (existing.error) throw new Error("Whether the customer was already told could not be checked. Nothing was sent.");
  const alreadyNotified = (existing.data?.length ?? 0) > 0;
  const customerNotified = await emitCancellationNotice(tx, adminId);
  if (!customerNotified) throw new Error("The notice could not be recorded. Please try again.");
  await writeAuditLog({ action: "utility_hold_cancellation_notice_resent", userId: adminId, entityId: transactionId, entityType: "transaction", metadata: { alreadyNotified } }).catch(() => undefined);
  return { customerNotified, alreadyNotified };
}

/** RECONCILIATION (read only): cancelled never-debited holds that have no customer notice in the event log. */
export async function listCancelledHoldsWithoutNotice(limit = 200): Promise<{ transactionId: string; cancelledAt: string | null; amount: number }[]> {
  const cancelled = await supabase.from("transactions").select("id, total_amount, metadata").in("transaction_type", UTILITY_TYPES).eq("status", "failed").contains("metadata", { cancellationBasis: CANCELLATION_BASIS }).order("updated_at", { ascending: false }).limit(limit);
  if (cancelled.error) throw new Error("The cancelled holds could not be read.");
  const rows = (cancelled.data ?? []) as { id: string; total_amount: unknown; metadata: Record<string, unknown> | null }[];
  if (rows.length === 0) return [];
  const notices = await supabase.from("events").select("transaction_id").eq("event_type", CANCELLATION_NOTICE_EVENT).in("transaction_id", rows.map(r => r.id));
  if (notices.error) throw new Error("The customer notices could not be read.");
  const notified = new Set(((notices.data ?? []) as { transaction_id: string }[]).map(n => n.transaction_id));
  return rows.filter(r => !notified.has(r.id)).map(r => ({ transactionId: r.id, cancelledAt: typeof r.metadata?.cancelledAt === "string" ? r.metadata.cancelledAt : null, amount: Number(r.total_amount) }));
}
