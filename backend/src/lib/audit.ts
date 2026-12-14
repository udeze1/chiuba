import { supabase } from "./supabase";
import { logger } from "./logger";
import { redactValue } from "./redact";
import { currentContext, type ActorType } from "./requestContext";

// ── The audit trail: who did what, to whom, when, from where, and what came of it ──────────────────────────────────────────────────────────────────────
// Distinct from the LEDGER (which proves money moved) and from the EVENT bus (which drives notifications and intelligence): this explains the actions, decisions and actors around those movements.
// One row per material action in audit_logs, which is append-only in the database (migration 20261110100000): rows cannot be edited or deleted, a correction is a NEW row.
//   * actor_type / actor_id   who acted: a customer, a staff member (authenticated), the system, a scheduled job, or the external provider
//   * user_id                 the customer the action is ABOUT (the subject); it may differ from the actor (a staff member acting on a customer)
//   * outcome                 attempted | succeeded | failed | rejected | reversed | pending | unknown (never interchangeable; see classifyPaymentOutcome)
//   * correlation_id / request_id   everything one request caused shares them (also stamped on events and provider-call records)
//   * transaction_id          the ledger transaction this concerns, when there is one, so a financial trace needs no guessing
// Secrets are never stored: every free-form field passes through redaction, identifiers such as account and phone numbers are reduced to their last four digits, and callers must not pass PINs,
// OTPs, tokens, keys or a full BVN/NIN at all.
export type AuditOutcome = "attempted" | "succeeded" | "failed" | "rejected" | "reversed" | "pending" | "unknown";

export type AuditInput = {
  action: string;
  outcome?: AuditOutcome;
  actorType?: ActorType;
  actorId?: string | null;
  /** the customer the action is about */
  subjectUserId?: string | null;
  entityType?: string | null;
  entityId?: string | null;
  transactionId?: string | null;
  reason?: string | null;
  before?: Record<string, unknown> | null;
  after?: Record<string, unknown> | null;
  metadata?: Record<string, unknown> | null;
  source?: string | null;
};

export class AuditUnavailableError extends Error { constructor(public action: string, cause?: string) { super(`audit record could not be written for ${action}${cause ? `: ${cause}` : ""}`); this.name = "AuditUnavailableError"; } }

const IDENTIFIER_KEY = /^(accountnumber|bankaccountnumber|recipientaccountnumber|destinationaccountnumber|phone|phonenumber|msisdn|customerid|meternumber|smartcardnumber)$/i;
const maskTail = (v: unknown): unknown => { const s = String(v ?? ""); return s.length > 4 ? `${"*".repeat(Math.min(s.length - 4, 8))}${s.slice(-4)}` : s; };

/** Redact credentials by key name and by pattern (redact.ts), then reduce account / phone style identifiers to their last four characters. Never throws, never mutates. */
export function redactForAudit(value: unknown, depth = 0): unknown {
  const base = depth === 0 ? redactValue(value) : value;
  if (base === null || typeof base !== "object") return base;
  if (Array.isArray(base)) return base.map(v => redactForAudit(v, depth + 1));
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(base as Record<string, unknown>)) out[k] = IDENTIFIER_KEY.test(k.replace(/[^A-Za-z]/g, "")) && (typeof v === "string" || typeof v === "number") ? maskTail(v) : redactForAudit(v, depth + 1);
  return out;
}

const UNDEFINED_COLUMN = "42703";

/**
 * Write one audit row.
 *  * required: true  the caller is about to do something that must not happen without its audit record (a payment): a failure THROWS AuditUnavailableError and the caller must stop.
 *  * required: false (default) a failure is logged loudly and a failure record is kept in evidence_capture_failures; the operation is not blocked. Returns whether the audit row was written.
 * Before migration 20261110100000 is applied the extra fields are folded into metadata, so nothing is lost and nothing breaks.
 */
export async function recordAudit(input: AuditInput, opts: { required?: boolean } = {}): Promise<boolean> {
  const ctx = currentContext();
  const actorType = input.actorType ?? ctx.actorType;
  const actorId = input.actorId === undefined ? ctx.actorId : input.actorId;
  const metadata = (redactForAudit({ ...(input.metadata ?? {}), ...(ctx.route ? { route: ctx.route } : {}), ...(ctx.jobName ? { job: ctx.jobName } : {}) }) as Record<string, unknown>);
  const row = {
    action: input.action,
    user_id: input.subjectUserId ?? null,
    entity_type: input.entityType ?? null,
    entity_id: input.entityId ?? null,
    metadata,
    created_at: new Date().toISOString(),
    actor_type: actorType,
    actor_id: actorId,
    outcome: input.outcome ?? null,
    correlation_id: ctx.correlationId ?? null,
    request_id: ctx.requestId ?? null,
    source: input.source ?? (actorType === "webhook" ? "webhook" : ctx.jobName ? "scheduler" : ctx.requestId ? "api" : "system"),
    transaction_id: input.transactionId ?? null,
    reason: input.reason ?? null,
    before_state: input.before ? redactForAudit(input.before) : null,
    after_state: input.after ? redactForAudit(input.after) : null,
  };
  let error: { message: string; code?: string } | null = null;
  try {
    ({ error } = await supabase.from("audit_logs").insert(row));
    if (error && (error.code === UNDEFINED_COLUMN || /column .* does not exist|schema cache/i.test(error.message))) {
      const { actor_type, actor_id, outcome, correlation_id, request_id, source, transaction_id, reason, before_state, after_state, ...legacy } = row;
      ({ error } = await supabase.from("audit_logs").insert({ ...legacy, metadata: { ...metadata, _audit: { actor_type, actor_id, outcome, correlation_id, request_id, source, transaction_id, reason, before_state, after_state } } }));
    }
  } catch (e) { error = { message: (e as Error).message }; }
  if (!error) return true;

  logger.error("[AUDIT FAILURE] audit record could not be written", { action: input.action, requestId: ctx.requestId ?? null, transactionId: input.transactionId ?? null, error: error.message, required: !!opts.required });
  if (opts.required) throw new AuditUnavailableError(input.action, error.message);
  await keepFailureRecord(input.action, row, error.message);
  return false;
}

/** The audit insert itself failed: keep a trace of THAT failure in the evidence_capture_failures ledger so the gap is itself visible (and logged either way).
 *  OW-94 option B: the ledger is SELECT-only for every API role by design, so it is written only through the restricted SECURITY DEFINER wrapper record_audit_write_failure
 *  (fixed source table audit_logs and operation INSERT, bounded sizes, attempted row must be an object carrying a string action). The generic evidence_record_failure is NOT
 *  granted to service_role. `row` is already redacted (recordAudit redacts metadata and states before building it), so nothing secret reaches the ledger.
 *  If the wrapper is not installed the call is refused and logged exactly as before: this never blocks or fails the caller. */
async function keepFailureRecord(action: string, row: Record<string, unknown>, message: string): Promise<void> {
  try {
    const { error } = await supabase.rpc("record_audit_write_failure", {
      p_pk: String(row.transaction_id ?? row.entity_id ?? action).slice(0, 120), p_message: message.slice(0, 500), p_attempted: row,
    });
    if (error) logger.error("[AUDIT FAILURE] failure record could not be kept either", { action, error: error.message });
  } catch (e) { logger.error("[AUDIT FAILURE] failure record could not be kept either", { action, error: (e as Error).message }); }
}
