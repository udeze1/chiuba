import type { Request, Response, NextFunction } from "express";
import { recordAudit, AuditUnavailableError, type AuditOutcome } from "../lib/audit";
import { currentContext } from "../lib/requestContext";
import { supabase } from "../lib/supabase";
import { logger } from "../lib/logger";
import { randomUUID } from "node:crypto";
import { runInBackground } from "../lib/backgroundTask";
import { triggerLeadChecks } from "../lib/fraud";

// ── Audit every customer-initiated money request: the attempt BEFORE it runs, the honest outcome AFTER ────────────────────────────────────────────────
// Chained first on each money route (transfer, withdraw, deposit, airtime, data, bill, scheduled airtime, group contribution, Emergency Fund repayment), right after the session is known.
//   1. BEFORE the handler: write a "payment_attempted" audit record (actor, customer, kind, amount, masked payee, idempotency key, payment-authorisation id, request/correlation id). It is REQUIRED:
//      if it cannot be written the request is refused with 503 and the handler never runs, so no payment can happen without its audit trail.
//   2. AFTER the response: write a "payment_outcome" record that says what actually happened, classified from the answer the customer was given (classifyPaymentOutcome), with the transaction id when
//      the answer carries one. It cannot block (the response is already sent): if it cannot be written the failure is logged and kept in evidence_capture_failures, and the attempt record
//      still stands, so an attempt with no outcome is itself a visible gap. An attempt is never rewritten into a success: the outcome is a separate record.
// It never reads or stores a PIN, OTP, token or signature (the request body is reduced to an allow-list of non-secret fields) and it never changes what the handler answers.
export type MoneyKind = "transfer" | "withdraw" | "deposit" | "airtime" | "data" | "bill" | "airtime_schedule" | "group_contribution" | "emergency_fund_repayment";

const BODY_FIELDS = ["amount", "idempotencyKey", "recipientAccountNumber", "bankCode", "bankAccountNumber", "phone", "network", "planCode", "billType", "customerId", "groupId", "scheduledFor"] as const;

export function classifyPaymentOutcome(statusCode: number, body: unknown): { outcome: AuditOutcome; reason: string } {
  const b = (body && typeof body === "object" ? body : {}) as { success?: unknown; status?: unknown; requiresManualReview?: unknown; requiresRetry?: unknown; code?: unknown; error?: unknown; reason?: unknown };
  const code = typeof b.code === "string" ? b.code : null;
  if (statusCode >= 500) return { outcome: "unknown", reason: code ?? "server_error_after_attempt" };                          // the money may or may not have moved: reconciliation decides
  if (statusCode >= 400) return { outcome: "rejected", reason: code ?? (typeof b.error === "string" ? b.error.slice(0, 120) : `http_${statusCode}`) };   // refused before processing
  if (b.requiresManualReview) return { outcome: "pending", reason: "held_for_manual_review" };
  if (b.status === "reversed") return { outcome: "reversed", reason: "money_returned" };
  if (b.status === "failed" || b.success === false || b.requiresRetry) return { outcome: "failed", reason: code ?? "processing_failed" };
  if (b.status === "processing") return { outcome: "unknown", reason: "provider_outcome_unknown" };                              // debited, the provider has not answered
  if (b.status === "pending") return { outcome: "pending", reason: "awaiting_settlement" };
  return { outcome: "succeeded", reason: "completed" };
}

function auditableBody(req: Request): Record<string, unknown> {
  const body = (req.body ?? {}) as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const k of BODY_FIELDS) if (body[k] !== undefined) out[k] = body[k];
  if (!out.groupId && typeof req.params?.groupId === "string") out.groupId = req.params.groupId;
  return out;
}

export function auditMoneyMovement(kind: MoneyKind) {
  return async function auditGate(req: Request, res: Response, next: NextFunction): Promise<void> {
    const userId = (req as Request & { userId?: string }).userId ?? null;
    const authorisationId = req.header("X-Transaction-Authorisation") ?? null;
    const request = auditableBody(req);
    const attemptRef = randomUUID();                       // pairs this attempt with its outcome record, whatever the request id looks like
    try {
      await recordAudit({ action: "payment_attempted", outcome: "attempted", subjectUserId: userId, entityType: "payment_request", metadata: { kind, request, authorisation_id: authorisationId, attempt_ref: attemptRef } }, { required: true });
    } catch (e) {
      if (e instanceof AuditUnavailableError) { res.status(503).json({ error: "This isn't available right now. Please try again shortly.", code: "AUDIT_UNAVAILABLE" }); return; }
      throw e;
    }
    // remember what the customer is told, without altering it
    let answered: unknown; const json = res.json.bind(res);
    res.json = ((b: unknown) => { answered = b; return json(b); }) as Response["json"];
    const ctx = currentContext();
    res.once("finish", () => {
      runInBackground("payment_outcome_audit", async () => {
        try {
          let { outcome, reason } = classifyPaymentOutcome(res.statusCode, answered);
          const a = (answered && typeof answered === "object" ? answered : {}) as { transactionId?: unknown; reference?: unknown; idempotentReplay?: unknown };
          let transactionId = typeof a.transactionId === "string" ? a.transactionId : null;
          // The transaction record is the source of truth for what happened to the money; the HTTP answer is only a fallback. A request answered 4xx/5xx may still have created a transaction that
          // was reversed or failed after the debit, and "rejected before processing" would then be a false description of it.
          const key = typeof request.idempotencyKey === "string" ? request.idempotencyKey : null;
          let tx: { id: string; status: string; created_at: string } | null = null;
          if (userId && key) { const { data } = await supabase.from("transactions").select("id, status, created_at").eq("idempotency_key", userId + ":" + key).maybeSingle(); tx = (data as { id: string; status: string; created_at: string } | null) ?? null; }
          if (!tx && !transactionId && typeof a.reference === "string") { const { data } = await supabase.from("transactions").select("id, status, created_at").eq("reference", a.reference).maybeSingle(); tx = (data as { id: string; status: string; created_at: string } | null) ?? null; }
          // A 4xx answer is a refusal BEFORE processing (validation, rules, authorisation, funds): the key may merely match an OLD transaction (e.g. the gate refusing a replay), so it is never linked or
          // relabelled. A 2xx or a 5xx may involve a transaction created by this request (a debit then a provider failure answers 5xx), so the transaction record decides.
          if (tx && res.statusCode >= 400 && res.statusCode < 500) tx = null;
          if (tx) {
            transactionId = tx.id;
            const fromTx: Record<string, { outcome: AuditOutcome; reason: string }> = { success: { outcome: "succeeded", reason: "completed" }, failed: { outcome: "failed", reason: "processing_failed" }, reversed: { outcome: "reversed", reason: "money_returned" }, pending: { outcome: outcome === "unknown" ? "unknown" : "pending", reason: outcome === "unknown" ? reason : "awaiting_settlement" } };
            if (fromTx[tx.status]) ({ outcome, reason } = fromTx[tx.status]);
          }
          await recordAudit({ action: "payment_outcome", outcome, reason, subjectUserId: userId, transactionId, entityType: "payment_request", metadata: { kind, http_status: res.statusCode, idempotent_replay: a.idempotentReplay === true, reference: typeof a.reference === "string" ? a.reference : undefined, attempt_request_id: ctx.requestId, attempt_ref: attemptRef } });
          if (userId && outcome !== "rejected") triggerLeadChecks(userId);     // investigation leads only (no scoring, no AML, no holds): see lib/fraud.ts
        } catch (e) { logger.error("[AUDIT FAILURE] payment outcome could not be recorded", { kind, requestId: ctx.requestId ?? null, error: (e as Error).message }); }
      });
    });
    next();
  };
}
