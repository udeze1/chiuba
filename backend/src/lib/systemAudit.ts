import { randomUUID } from "node:crypto";
import { supabase } from "./supabase";
import { recordAudit, type AuditOutcome } from "./audit";
import { currentContext } from "./requestContext";
import { redactText } from "./redact";

// ── Audit for money that moves WITHOUT a customer request ─────────────────────────────────────────────────────────────────────────────────────────────
// Scheduled airtime, automatic group payouts, provider callbacks and retried / recovered payments have no customer and no HTTP request, but they move customer money, so they get the same
// pair of records as a customer payment, attributed to what really acted (scheduler, webhook, provider, system: never a person):
//   system_payment_attempted   REQUIRED, written BEFORE the money step. If it cannot be written the step does not run (the job reports an error and the next tick retries); no money moves unrecorded.
//   system_payment_outcome     what actually happened, with the transaction id; written after, best-effort (a missing outcome is found by the missing-outcome check).
// Each record says WHAT initiated it (the actor), WHAT triggered it (trigger.type / trigger.ref: a schedule id, a group cycle, a provider reference), WHAT was attempted (kind, amount), whether it is
// a RETRY (attempt), and whether the result is CONFIRMED or UNCERTAIN (outcome succeeded / failed / reversed versus pending / unknown). The wrapper never changes what the money step returns or throws,
// and it does not move money itself, so idempotency and ledger integrity stay exactly as they were.
export type SystemMovementKind = "scheduled_airtime" | "group_payout" | "provider_callback" | "outward_payment_resolution" | "stranded_transaction_recovery" | "reconciliation_correction";
export type MovementResult = { outcome: AuditOutcome; reason: string; transactionId?: string | null };

export async function auditSystemMovement<T>(p: {
  kind: SystemMovementKind;
  trigger: { type: string; ref?: string | null };
  subjectUserId?: string | null;
  entityType?: string; entityId?: string | null;
  transactionId?: string | null;
  amount?: number | null;
  idempotencyKey?: string | null;
  attempt?: number;
  retry?: boolean;
  run: () => Promise<T>;
  outcomeOf: (result: T) => MovementResult;
}): Promise<T> {
  const ctx = currentContext();
  const base = { attempt_ref: randomUUID(), kind: p.kind, trigger: p.trigger, amount: p.amount ?? undefined, idempotency_key: p.idempotencyKey ?? undefined, attempt: p.attempt ?? 1, retry: p.retry ?? (p.attempt ?? 1) > 1, actor: ctx.actorType, job: ctx.jobName };
  await recordAudit({ action: "system_payment_attempted", outcome: "attempted", subjectUserId: p.subjectUserId ?? null, entityType: p.entityType ?? "system_payment", entityId: p.entityId ?? null, transactionId: p.transactionId ?? null, metadata: base }, { required: true });
  try {
    const result = await p.run();
    const r = p.outcomeOf(result);
    await recordAudit({ action: "system_payment_outcome", outcome: r.outcome, reason: r.reason, subjectUserId: p.subjectUserId ?? null, entityType: p.entityType ?? "system_payment", entityId: p.entityId ?? null, transactionId: r.transactionId ?? p.transactionId ?? null, metadata: { ...base, confirmed: r.outcome === "succeeded" || r.outcome === "failed" || r.outcome === "reversed" } });
    return result;
  } catch (err) {
    // the step threw: describe what the transaction record says (it may exist, debited, and have been reversed), else "unknown": never invent a success or a failure
    let r: MovementResult = { outcome: "unknown", reason: "step_threw", transactionId: p.transactionId ?? null };
    if (p.idempotencyKey) {
      const { data } = await supabase.from("transactions").select("id, status").eq("idempotency_key", p.idempotencyKey).maybeSingle();
      const tx = data as { id: string; status: string } | null;
      if (tx) r = { transactionId: tx.id, ...({ success: { outcome: "succeeded", reason: "completed" }, failed: { outcome: "failed", reason: "processing_failed" }, reversed: { outcome: "reversed", reason: "money_returned" } } as Record<string, { outcome: AuditOutcome; reason: string }>)[tx.status] ?? { outcome: "pending", reason: "awaiting_settlement" } };
    }
    await recordAudit({ action: "system_payment_outcome", outcome: r.outcome, reason: r.reason, subjectUserId: p.subjectUserId ?? null, entityType: p.entityType ?? "system_payment", entityId: p.entityId ?? null, transactionId: r.transactionId ?? null, metadata: { ...base, error: redactText(err instanceof Error ? err.message : String(err)).slice(0, 300), confirmed: r.outcome === "succeeded" || r.outcome === "failed" || r.outcome === "reversed" } });
    throw err;
  }
}
