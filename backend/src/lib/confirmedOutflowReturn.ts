// RETURN OF A CONFIRMED OUTFLOW (founder decisions, 11 December 2026; permission approved in principle, W29). A payment that stayed `reversed` but carries a verified provider-success flag COUNTS toward the daily and new-device caps (lib/confirmedOutflow.ts).
// It stops counting ONLY through this two-person process. Raising a customer's remaining limit is the effect, so:
//   * a DEDICATED permission, EXPLICIT: a wildcard role does not satisfy it, and no role holds it by default (it is deliberately not in the role catalog; the founder grants it by name);
//   * TWO DIFFERENT PEOPLE: one REQUESTS (reason, evidence reference), a different one APPROVES. Nobody can approve and execute their own request (checked by staff identity, not by role);
//   * AUDIT FIRST: the intent is persisted before the write (Tier A); if it cannot be persisted nothing is written; the outcome is recorded after;
//   * IDEMPOTENT: repeating a request or an approval is recognised and changes nothing; a second approver, or a request after a return, is refused;
//   * EVIDENCE PRESERVED: the original successAfterReversal record is never touched; the request and the return are separate, append-only records; the payment stays reversed;
//   * NOTHING MOVES: no status change, no ledger movement, no debit or credit, no provider call.
// NO ROUTE CALLS THIS. It is inaccessible to customers and to ordinary operators until the whole control path is verified on a real database and the founder separately authorises an operational route (see docs/CONFIRMED_OUTFLOW_RETURN_OPERATION_DESIGN.md).
import { supabase } from "./supabase";
import { hasExplicitPermission } from "./security";
import { auditIntentFirst, auditCompletion } from "./auditReliable";
import { isConfirmedReversedOutflow, nextUpdatedAt } from "./confirmedOutflow";
import { isOutwardPaymentType } from "./outwardPayments";
import { ingestSystemEvent } from "./systemIntelligence";
import { writeAuditLog } from "./compliance";

export const CONFIRMED_OUTFLOW_RETURN_PERMISSIONS = { reconcile: "reconcile_confirmed_outflow" } as const;
type Role = { permissions: Record<string, boolean> } | null | undefined;
export type ReturnStepResult = { ok: true; replay: boolean } | { ok: false; status: number; error: string; code: string };
const fail = (status: number, code: string, error: string): ReturnStepResult => ({ ok: false, status, code, error });
const MIN_TEXT = 8;
const clean = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const nowIso = () => new Date().toISOString();

type Loaded = { id: string; status: string; transaction_type: string; total_amount: number; metadata: Record<string, unknown>; updated_at: string };
async function load(transactionId: string): Promise<Loaded | null> {
  const { data, error } = await supabase.from("transactions").select("id, status, transaction_type, total_amount, metadata, updated_at").eq("id", transactionId).maybeSingle();
  if (error) throw new Error(`Could not read ${transactionId}: ${error.message}`);
  if (!data) return null;
  return { ...(data as Omit<Loaded, "metadata">), metadata: ((data as { metadata?: unknown }).metadata ?? {}) as Record<string, unknown> };
}
const eligible = (tx: Loaded) => isOutwardPaymentType(tx.transaction_type) && isConfirmedReversedOutflow({ status: tx.status, metadata: tx.metadata });

/** Step 1: a person holding the permission records WHY and WITH WHAT EVIDENCE the funds came back. Does not change what counts. */
export async function requestConfirmedOutflowReturn(p: { role: Role; actorId: string; transactionId: string; reason: string; evidenceReference: string }): Promise<ReturnStepResult> {
  if (!hasExplicitPermission(p.role, CONFIRMED_OUTFLOW_RETURN_PERMISSIONS.reconcile)) return fail(403, "PERMISSION", `Missing permission: ${CONFIRMED_OUTFLOW_RETURN_PERMISSIONS.reconcile} (a wildcard role does not satisfy it; it must be granted by name)`);
  const reason = clean(p.reason), evidence = clean(p.evidenceReference);
  if (!p.actorId || reason.length < MIN_TEXT || evidence.length < MIN_TEXT) return fail(400, "EVIDENCE_REQUIRED", `A reason and an evidence reference (each at least ${MIN_TEXT} characters) are required`);
  const tx = await load(p.transactionId);
  if (!tx) return fail(404, "NOT_FOUND", "Payment not found");
  if (tx.metadata.outflowReturned) return fail(409, "ALREADY_RETURNED", "This outflow is already recorded as returned");
  if (!eligible(tx)) return fail(409, "NOT_CONFIRMED_OUTFLOW", "This payment is not a provider-confirmed outflow on a reversed payment");
  const existing = tx.metadata.outflowReturnRequest as { requestedBy?: string } | undefined;
  if (existing) return existing.requestedBy === p.actorId ? { ok: true, replay: true } : fail(409, "ALREADY_REQUESTED", "A return request already exists for this payment; it needs a different person's approval");
  const key = `confirmed-outflow-return:request:${tx.id}`;
  const audit = { key, actorId: p.actorId, actionType: "request_confirmed_outflow_return", targetEntityType: "transaction", targetEntityId: tx.id, reason, metadata: { evidenceReference: evidence } };
  const intent = await auditIntentFirst(audit); if (!intent.ok) return fail(503, "AUDIT_UNAVAILABLE", "The action was refused because it could not be recorded in the audit trail");
  const at = nowIso();
  const { data: won, error } = await supabase.from("transactions").update({ metadata: { ...tx.metadata, outflowReturnRequest: { requestedBy: p.actorId, requestedAt: at, reason, evidenceReference: evidence } }, updated_at: nextUpdatedAt(tx.updated_at) }).eq("id", tx.id).eq("status", "reversed").eq("updated_at", tx.updated_at).select("id");
  if (error || !won || won.length !== 1) { await auditCompletion(audit, "failed", { error: error?.message ?? "changed" }); return error ? fail(500, "WRITE_FAILED", "The request could not be recorded") : fail(409, "CHANGED", "This payment changed while you were working. Please reload it."); }
  await auditCompletion(audit, "completed"); return { ok: true, replay: false };
}

/** Step 2: a DIFFERENT person holding the permission approves. Only this step writes the return record. */
export async function approveConfirmedOutflowReturn(p: { role: Role; actorId: string; transactionId: string; approvalNote: string }): Promise<ReturnStepResult> {
  if (!hasExplicitPermission(p.role, CONFIRMED_OUTFLOW_RETURN_PERMISSIONS.reconcile)) return fail(403, "PERMISSION", `Missing permission: ${CONFIRMED_OUTFLOW_RETURN_PERMISSIONS.reconcile} (a wildcard role does not satisfy it; it must be granted by name)`);
  const note = clean(p.approvalNote);
  if (!p.actorId || note.length < MIN_TEXT) return fail(400, "EVIDENCE_REQUIRED", `An approval note of at least ${MIN_TEXT} characters is required`);
  const tx = await load(p.transactionId);
  if (!tx) return fail(404, "NOT_FOUND", "Payment not found");
  const done = tx.metadata.outflowReturned as { by?: string } | undefined;
  if (done) return done.by === p.actorId ? { ok: true, replay: true } : fail(409, "ALREADY_RETURNED", "This outflow is already recorded as returned");
  if (!eligible(tx)) return fail(409, "NOT_CONFIRMED_OUTFLOW", "This payment is not a provider-confirmed outflow on a reversed payment");
  const request = tx.metadata.outflowReturnRequest as { requestedBy?: string; requestedAt?: string; reason?: string; evidenceReference?: string } | undefined;
  if (!request || !request.requestedBy) return fail(409, "NO_REQUEST", "There is no return request to approve");
  if (request.requestedBy === p.actorId) return fail(403, "SELF_APPROVAL", "You cannot approve a return you requested yourself");
  const key = `confirmed-outflow-return:approve:${tx.id}`;
  const audit = { key, actorId: p.actorId, actionType: "approve_confirmed_outflow_return", targetEntityType: "transaction", targetEntityId: tx.id, reason: note, beforeState: { counted: true }, afterState: { counted: false }, metadata: { requestedBy: request.requestedBy, evidenceReference: request.evidenceReference ?? null } };
  const intent = await auditIntentFirst(audit); if (!intent.ok) return fail(503, "AUDIT_UNAVAILABLE", "The action was refused because it could not be recorded in the audit trail");
  const at = nowIso();
  const record = { at, by: p.actorId, requestedBy: request.requestedBy, requestedAt: request.requestedAt ?? null, reason: request.reason ?? "", approvalNote: note, evidenceReference: request.evidenceReference ?? null };
  const { data: won, error } = await supabase.from("transactions").update({ metadata: { ...tx.metadata, outflowReturned: record }, updated_at: nextUpdatedAt(tx.updated_at) }).eq("id", tx.id).eq("status", "reversed").eq("updated_at", tx.updated_at).select("id");
  if (error || !won || won.length !== 1) { await auditCompletion(audit, "failed", { error: error?.message ?? "changed" }); return error ? fail(500, "WRITE_FAILED", "The return could not be recorded") : fail(409, "CHANGED", "This payment changed while you were working. Please reload it."); }
  await auditCompletion(audit, "completed");
  ingestSystemEvent({ event_type: "outward_payment_confirmed_outflow_returned", source_layer: 5, source_table: "transactions", entity_type: "transaction", entity_id: tx.id, severity: "medium", metadata: { operationType: tx.transaction_type, amount: Number(tx.total_amount) } })
    .catch(err => console.error("[SYSTEM_INTELLIGENCE] outward_payment_confirmed_outflow_returned failed:", (err as Error).message));
  await writeAuditLog({ action: "outward_payment_confirmed_outflow_returned", userId: p.actorId, entityId: tx.id, entityType: "transaction", metadata: { amount: Number(tx.total_amount), requestedBy: request.requestedBy, reason: record.reason, evidenceReference: record.evidenceReference, originalConfirmation: tx.metadata.successAfterReversal ?? null } });
  return { ok: true, replay: false };
}
