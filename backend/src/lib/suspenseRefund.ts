import { supabase } from "./supabase";
import { updateTransactionMetadata, classifyProviderResult, type ProviderOutcome } from "./outwardPayments";
import { ProviderNotSentError } from "./payments/PaymentProvider";
import { postSuspenseRefundOut, atomicKeys, AtomicPostingError } from "./atomicPosting";
import { adminOrigin } from "./transactionOrigin";
import type { PaymentProvider } from "./payments/PaymentProvider";

// R-01 (Day 106): the CORRECTED suspense refund lifecycle. It replaces the HEAD handler, which (1) asked the payment provider to send money BEFORE any record existed and (2) inserted the refund row as `success` BEFORE the
// ledger debit. Design: docs/evidence/.../OW92_SUSPENSE_REFUND_PROVIDER_BOUNDARY_DESIGN.md. PRINCIPLE: the ledger moves only after the provider outcome is CONFIRMED, and `success` exists only together with that ledger movement
// (post_suspense_refund_out does both in one database transaction). An external payment is never made without a durable, idempotent intent that was committed first.
//
// STATES (one `refund` transaction row per suspense item, idempotency key `suspense-refund-<suspense transaction id>`; the provider reference is deterministic and stored BEFORE the send):
//   REQUESTED     row `pending`, metadata.providerOutcome = "not_sent", attempt n, providerRequestReference "SUSREF-<item>-<n>"   (nothing has left the building)
//   CLAIMED       providerOutcome = "submitting" (set by ONE exclusive compare-and-set claim per attempt, BEFORE the provider call)   (only the claim winner may call the provider)
//   PROVIDER OK   providerOutcome = "confirmed_success"   (money left; ledger still untouched)
//   PROVIDER FAIL providerOutcome = "confirmed_failure"; row `failed`   (nothing left; a retry is a NEW attempt with a new provider reference)
//   AMBIGUOUS     providerOutcome = "unknown" (timeout, network error, pending/contradictory answer; also a crash while "submitting")   (NEVER resent; only a provider status answer or an operator can resolve it)
//   LEDGER POSTED row `success` with its two-sided ledger effect from post_suspense_refund_out (debit of the suspense account), only after PROVIDER OK
// ACCOUNTING (read from the live function, not invented): the refund DEBITS the suspense account by the amount; the credit side is the external bank (outside the ledger), mirrored afterwards by the treasury
// `withdrawal_processed` event, exactly as for a customer withdrawal. No other counter-leg is posted.
// What this module never does: mark success because a request was sent; resend after an ambiguous outcome; post the ledger before a confirmed success; post it twice (the database function is keyed and idempotent).

export type RefundInput = {
  suspenseTransactionId: string; suspenseAccountId: string; amount: number; adminId: string; reason: string;
  bankCode: string; bankAccountNumber: string;
};

export type RefundResult =
  | { kind: "posted"; transactionId: string; replay: boolean }
  | { kind: "in_progress"; transactionId: string; state: string }                                  // another request holds the attempt, or a send is under way: nothing is done now
  | { kind: "awaiting_provider_outcome"; transactionId: string; state: string }                    // ambiguous: held, never resent; resolve by status check or operator
  | { kind: "provider_failed"; transactionId: string; message: string }                           // confirmed failure: nothing left, nothing posted; a retry is a new attempt
  | { kind: "posting_incomplete"; transactionId: string; code: string | null }                    // provider CONFIRMED but the ledger posting has not completed: retry completes it exactly once
  | { kind: "refused"; httpStatus: number; code: string; message: string };

export type RefundRow = { id: string; status: string; total_amount: number; initiated_by: string | null; metadata: Record<string, unknown> | null };

/** Everything the lifecycle touches outside the provider, so the same logic runs against a real database and against a scripted store in tests. */
export interface RefundStore {
  findByKey(key: string): Promise<RefundRow | null>;
  insertIntent(row: { key: string; reference: string; amount: number; adminId: string; metadata: Record<string, unknown> }): Promise<{ row: RefundRow; created: boolean }>;
  /** compare-and-set metadata write; ifAbsent makes it an exclusive claim; false when it did not write */
  patch(id: string, patch: Record<string, unknown>, opts?: { onlyStatus?: string; ifAbsent?: string[] }): Promise<boolean>;
  setStatus(id: string, from: string, to: string): Promise<boolean>;
  hasLedger(id: string): Promise<boolean>;
}

export type RefundDeps = {
  provider: Pick<PaymentProvider, "nameEnquiry" | "transfer" | "checkStatus">;
  store: RefundStore;
  /** the one place the provider is called (default: recordedProviderCall below: ONE call, recorded under this refund's own attempt number, never retried) */
  callProvider?: (transactionId: string, attemptNumber: number, call: () => Promise<any>) => Promise<ProviderOutcome<any>>;   // eslint-disable-line @typescript-eslint/no-explicit-any
  /** the database posting function (default: post_suspense_refund_out through the typed client) */
  post?: typeof postSuspenseRefundOut;
  now?: () => Date;
};

const nowIso = (d: RefundDeps) => (d.now ? d.now() : new Date()).toISOString();
const meta = (r: RefundRow) => (r.metadata ?? {}) as Record<string, unknown>;
const attemptOf = (r: RefundRow) => Number(meta(r).attempt ?? 1) || 1;
const providerRefFor = (suspenseId: string, attempt: number) => `SUSREF-${suspenseId}-${attempt}`;

/**
 * ONE provider call with a durable attempt record written BEFORE the call (fail closed: no record, no call). The shared outward helper (callProviderWithAttempts) always numbers its attempts from 1 per
 * transaction, and transaction_attempts is UNIQUE(transaction_id, attempt_number), so a second refund attempt on the same refund row would be refused as "not sent" (safe, but it makes a retry after a
 * confirmed failure impossible). The refund therefore records its attempt under its OWN attempt number. Never retries; an ambiguous result is "unknown", never a failure.
 */
export async function recordedProviderCall(transactionId: string, attemptNumber: number, call: () => Promise<any>): Promise<ProviderOutcome<any>> {   // eslint-disable-line @typescript-eslint/no-explicit-any
  let attemptId: string | null = null;
  try {
    const r = await supabase.from("transaction_attempts").insert({ transaction_id: transactionId, attempt_number: attemptNumber, status: "initiated" }).select("id").single();
    attemptId = (r.data as { id: string } | null)?.id ?? null;
  } catch { attemptId = null; }
  if (!attemptId) return { kind: "failed", message: "The transfer was not sent because its attempt could not be recorded." };
  const mark = async (status: string, extra: { metadata?: Record<string, unknown>; error_message?: string } = {}) => { try { await supabase.from("transaction_attempts").update({ status, metadata: extra.metadata ?? null, error_message: extra.error_message ?? null }).eq("id", attemptId!); } catch { /* the outcome is also in the refund row metadata */ } };
  try {
    await mark("validated");
    const answer = await call(); const verdict = classifyProviderResult(answer);
    await mark(verdict.kind === "success" ? "completed" : verdict.kind === "failed" ? "failed" : "unknown", { metadata: { response: answer } });
    return verdict;
  } catch (err) {
    const neverSent = err instanceof ProviderNotSentError;
    await mark(neverSent ? "failed" : "unknown", { error_message: err instanceof Error ? err.message.slice(0, 300) : "provider error" });
    return neverSent ? { kind: "failed", message: (err as Error).message } : { kind: "unknown", reason: err instanceof Error ? err.message : "provider_error", providerReference: null };
  }
}

export function supabaseRefundStore(): RefundStore {
  const cols = "id, status, total_amount, initiated_by, metadata";
  return {
    async findByKey(key) { const { data, error } = await supabase.from("transactions").select(cols).eq("idempotency_key", key).maybeSingle(); if (error) throw new Error(`refund lookup failed: ${error.message}`); return (data as RefundRow | null) ?? null; },
    async insertIntent(p) {
      const { data, error } = await supabase.from("transactions").insert({
        reference: p.reference, transaction_type: "refund", status: "pending", total_amount: p.amount, currency: "NGN", initiated_by: p.adminId, idempotency_key: p.key, metadata: p.metadata, ...adminOrigin(p.adminId),
      }).select(cols).single();
      if (!error && data) return { row: data as RefundRow, created: true };
      if ((error as { code?: string } | null)?.code === "23505") { const ex = await this.findByKey(p.key); if (ex) return { row: ex, created: false }; }
      throw new Error(`refund intent could not be recorded: ${error?.message ?? "unknown"}`);
    },
    async patch(id, patch, opts = {}) { return (await updateTransactionMetadata(id, patch, opts)).updated; },
    async setStatus(id, from, to) { const { data, error } = await supabase.from("transactions").update({ status: to, updated_at: new Date().toISOString() }).eq("id", id).eq("status", from).select("id"); if (error) throw new Error(`refund status update failed: ${error.message}`); return (data ?? []).length === 1; },
    async hasLedger(id) { const { data } = await supabase.from("ledger_entries").select("id").eq("transaction_id", id).limit(1); return (data ?? []).length > 0; },
  };
}

async function postLedger(d: RefundDeps, input: RefundInput, row: RefundRow): Promise<RefundResult> {
  const post = d.post ?? postSuspenseRefundOut;
  try {
    const r = await post({
      suspenseAccountId: input.suspenseAccountId, userId: input.adminId, amount: input.amount, key: atomicKeys.suspenseRefund(input.suspenseTransactionId),
      description: `Suspense refunded out: ${input.reason}`, metadata: { refundedFromSuspense: input.suspenseTransactionId, reason: input.reason }, reference: undefined,
    });
    return { kind: "posted", transactionId: r.transactionId, replay: r.outcome === "replay" };
  } catch (err) {
    // The provider outcome is confirmed and recorded; only the ledger step is unfinished. NOT a success: it is reported, and the same call completes it exactly once (the key is idempotent).
    console.error("[SUSPENSE_REFUND] provider confirmed but the ledger posting did not complete:", { transactionId: row.id, error: (err as Error).message });
    return { kind: "posting_incomplete", transactionId: row.id, code: err instanceof AtomicPostingError ? err.atomicCode ?? null : null };
  }
}

/** Starts a refund or safely continues the one that already exists for this suspense item. Idempotent; safe under concurrent callers. */
export async function executeSuspenseRefund(d: RefundDeps, input: RefundInput): Promise<RefundResult> {
  if (!input.bankCode || !input.bankAccountNumber) return { kind: "refused", httpStatus: 400, code: "bank_details_required", message: "Bank details are required: a refund out of suspense is an external payment. Use resolve to credit a Chiuba customer instead." };
  if (!Number.isInteger(input.amount) || input.amount <= 0) return { kind: "refused", httpStatus: 400, code: "invalid_amount", message: "The refund amount must be a positive whole number of naira." };
  const key = atomicKeys.suspenseRefund(input.suspenseTransactionId);
  let row = await d.store.findByKey(key);
  if (row && (row.total_amount !== input.amount || row.initiated_by !== input.adminId)) return { kind: "refused", httpStatus: 409, code: "refund_conflict", message: "A refund for this suspense item already exists with different details." };
  if (!row) {
    const created = await d.store.insertIntent({
      key, reference: `SUSREF-${input.suspenseTransactionId}`, amount: input.amount, adminId: input.adminId,
      metadata: { refundedFromSuspense: input.suspenseTransactionId, refundedBy: input.adminId, reason: input.reason, providerOutcome: "not_sent", attempt: 1, providerRequestReference: providerRefFor(input.suspenseTransactionId, 1), intentAt: nowIso(d), bankCode: input.bankCode },
    });
    row = created.row;
  }
  return drive(d, input, row);
}

async function drive(d: RefundDeps, input: RefundInput, row: RefundRow): Promise<RefundResult> {
  const m = meta(row); const outcome = String(m.providerOutcome ?? "not_sent");
  if (row.status === "success") return (await d.store.hasLedger(row.id)) ? { kind: "posted", transactionId: row.id, replay: true } : { kind: "refused", httpStatus: 409, code: "success_without_ledger", message: "This refund is marked successful but has no ledger entry. It is reported, not repaired." };
  if (row.status === "failed") {
    // confirmed failure earlier: a retry is a NEW attempt with a new provider reference (one winner)
    const n = attemptOf(row) + 1;
    // the claim token and the new attempt fields are ONE atomic compare-and-set write: of any number of concurrent callers exactly one reopens
    const reopened = await d.store.patch(row.id, { providerOutcome: "not_sent", attempt: n, providerRequestReference: providerRefFor(input.suspenseTransactionId, n), [`reopenedAttempt${n}`]: nowIso(d) }, { onlyStatus: "failed", ifAbsent: [`reopenedAttempt${n}`] });
    if (!reopened) return { kind: "in_progress", transactionId: row.id, state: "reopening" };
    if (!(await d.store.setStatus(row.id, "failed", "pending"))) return { kind: "in_progress", transactionId: row.id, state: "reopening" };
    const fresh = await d.store.findByKey(atomicKeys.suspenseRefund(input.suspenseTransactionId));
    return fresh ? drive(d, input, fresh) : { kind: "refused", httpStatus: 500, code: "refund_vanished", message: "The refund record could not be re-read." };
  }
  if (row.status !== "pending") return { kind: "refused", httpStatus: 409, code: "refund_state", message: `The refund is ${row.status} and cannot be continued.` };
  switch (outcome) {
    case "confirmed_success": return postLedger(d, input, row);
    case "confirmed_failure": await d.store.setStatus(row.id, "pending", "failed"); return { kind: "provider_failed", transactionId: row.id, message: String(m.providerFailure ?? "The provider confirmed the transfer did not go through.") };
    case "submitting": case "submitted": case "unknown": return { kind: "awaiting_provider_outcome", transactionId: row.id, state: outcome };
    default: return submit(d, input, row);
  }
}

async function submit(d: RefundDeps, input: RefundInput, row: RefundRow): Promise<RefundResult> {
  const n = attemptOf(row); const providerRef = String(meta(row).providerRequestReference ?? providerRefFor(input.suspenseTransactionId, n));
  // a read only: nothing is sent, nothing changes if it fails
  const enquiry = await d.provider.nameEnquiry(input.bankAccountNumber, input.bankCode).catch(() => ({ success: false } as const));
  if (!enquiry.success) return { kind: "refused", httpStatus: 422, code: "name_enquiry_failed", message: "The destination account could not be verified, so nothing was sent." };
  // ONE exclusive claim per attempt BEFORE the provider can be called: only the winner may send
  const won = await d.store.patch(row.id, { providerOutcome: "submitting", [`submittedAttempt${n}`]: nowIso(d) }, { onlyStatus: "pending", ifAbsent: [`submittedAttempt${n}`] });
  if (!won) return { kind: "in_progress", transactionId: row.id, state: "claimed_elsewhere" };
  const call = d.callProvider ?? recordedProviderCall;
  const out = await call(row.id, n, () => d.provider.transfer({ reference: providerRef, amount: input.amount, destinationAccountNumber: input.bankAccountNumber, destinationBankCode: input.bankCode, narration: `Suspense refund: ${input.reason}` }));
  if (out.kind === "success") {
    await d.store.patch(row.id, { providerOutcome: "confirmed_success", providerReference: (out.result as { providerReference?: string }).providerReference ?? null, confirmedAt: nowIso(d) });
    return postLedger(d, input, row);
  }
  if (out.kind === "failed") {
    await d.store.patch(row.id, { providerOutcome: "confirmed_failure", providerFailure: out.message, failedAt: nowIso(d) });
    await d.store.setStatus(row.id, "pending", "failed");
    return { kind: "provider_failed", transactionId: row.id, message: out.message };
  }
  await d.store.patch(row.id, { providerOutcome: "unknown", unknownReason: out.reason, unknownAt: nowIso(d) });
  return { kind: "awaiting_provider_outcome", transactionId: row.id, state: "unknown" };
}

/** Resolves an ambiguous refund ONLY from a definite provider answer (status check); anything else leaves it held. Never sends money. */
export async function resolveSuspenseRefund(d: RefundDeps, input0: RefundInput): Promise<RefundResult> {
  const row = await d.store.findByKey(atomicKeys.suspenseRefund(input0.suspenseTransactionId));
  if (!row) return { kind: "refused", httpStatus: 404, code: "no_refund", message: "No refund exists for this suspense item." };
  // the posting key is bound to the administrator who started the refund: completing it posts under that same initiator
  const input: RefundInput = { ...input0, adminId: row.initiated_by ?? input0.adminId, amount: Number(row.total_amount) };
  const outcome = String(meta(row).providerOutcome ?? "not_sent");
  // A status check NEVER sends money and never starts a new attempt (only executeSuspenseRefund does).
  if (row.status === "success") return (await d.store.hasLedger(row.id)) ? { kind: "posted", transactionId: row.id, replay: true } : { kind: "refused", httpStatus: 409, code: "success_without_ledger", message: "This refund is marked successful but has no ledger entry. It is reported, not repaired." };
  if (row.status === "failed") {
    // LATE SUCCESS: we recorded a confirmed failure, but the provider now says the money did move. Never auto-post (the intent was closed as failed) and never resend: flag it for a person.
    const lateRef = String(meta(row).providerReference ?? meta(row).providerRequestReference ?? "");
    let late; try { late = await d.provider.checkStatus(lateRef); } catch { late = null; }
    if (late && classifyProviderResult(late as never).kind === "success") { await d.store.patch(row.id, { lateSuccessAfterFailure: true, lateSuccessDetectedAt: nowIso(d), requiresOperator: true }); return { kind: "awaiting_provider_outcome", transactionId: row.id, state: "late_success_after_failure" }; }
    return { kind: "provider_failed", transactionId: row.id, message: String(meta(row).providerFailure ?? "The provider confirmed the transfer did not go through.") };
  }
  if (row.status !== "pending") return { kind: "refused", httpStatus: 409, code: "refund_state", message: `The refund is ${row.status} and cannot be continued.` };
  if (outcome === "confirmed_success") return postLedger(d, input, row);
  if (!["submitting", "submitted", "unknown"].includes(outcome)) return { kind: "refused", httpStatus: 409, code: "nothing_to_resolve", message: "No provider call is outstanding for this refund." };
  const ref = String(meta(row).providerReference ?? meta(row).providerRequestReference ?? "");
  let answer;
  try { answer = await d.provider.checkStatus(ref); } catch { return { kind: "awaiting_provider_outcome", transactionId: row.id, state: outcome }; }
  const verdict = classifyProviderResult(answer as never);
  if (verdict.kind === "unknown") return { kind: "awaiting_provider_outcome", transactionId: row.id, state: outcome };
  if (verdict.kind === "success") { await d.store.patch(row.id, { providerOutcome: "confirmed_success", providerReference: (answer as { providerReference?: string }).providerReference ?? null, confirmedAt: nowIso(d), resolvedBy: "status_check" }); return postLedger(d, input, row); }
  await d.store.patch(row.id, { providerOutcome: "confirmed_failure", providerFailure: verdict.message, failedAt: nowIso(d), resolvedBy: "status_check" });
  await d.store.setStatus(row.id, "pending", "failed");
  return { kind: "provider_failed", transactionId: row.id, message: verdict.message };
}
