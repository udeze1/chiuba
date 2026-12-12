import { v4 as uuidv4 } from "uuid";
import { recoverInterruptedUtilityPayments } from "./interruptedUtilityRecovery";
import { recordAudit } from "./audit";
import { supabase } from "./supabase";
import { chargePlatformFee } from "./ledger";
import { atomicKeys, postReversalCreditResilient, isDatabaseRefusal, AtomicPostingError } from "./atomicPosting";
import { getChiubaOperatingAccount } from "./platformAccounts";
import { emitEvent } from "./events";
import { emitSignal, RULES } from "./signals";
import { recordOutcome, type OperationType } from "./outcomes";
import { paymentProvider } from "./payments";
import { ProviderNotSentError } from "./payments/PaymentProvider";
import { callProviderWithAttempts, type ProviderCallResult } from "./transactionAttempts";
import { insertIdempotentTransaction } from "./idempotency";
import { triggerLiquidityEvent, releaseSettlementReserve } from "./treasury";
import { ingestSystemEvent } from "./systemIntelligence";
import { writeAuditLog } from "./compliance";
import { chooseConfirmedAt, nextUpdatedAt } from "./confirmedOutflow";

import { systemOrigin } from "./transactionOrigin";
// ── Outward payments whose provider outcome is not known (D2) ────────────────────
//
// A withdrawal, airtime, data or bill payment debits the customer FIRST and then asks the provider to pay. The
// provider's answer is one of three things, and they must never be confused:
//
//   success   the provider paid                 -> finish exactly once (fee, events, reserve released)
//   failed    the provider definitely did not   -> reverse exactly once (compensating credit)
//   unknown   a timeout, a network or 5xx error, an unparseable answer, or an explicit "pending"
//             -> the provider MAY have paid. Do NOT refund, do NOT resend. Leave the transaction pending
//                (the debit stands) until an authoritative answer arrives (a status check or a verified
//                webhook), then finish or reverse exactly once.
//
// Treating "unknown" as "failed" pays the customer twice (once at the bank, once by the refund). Retrying an
// ambiguous send can pay the bank twice. Neither is allowed here.
//
// "Exactly once" rests on three things: (1) one claim at a time per transaction (a compare-and-set on updated_at,
// the same lease pattern as the inbound-credit claim), (2) deterministic idempotency keys on every row this module
// creates (the reversal, the fee), and (3) a check of the ledger before any money is posted.

export const OUTWARD_TYPES = ["withdrawal", "airtime", "data", "bill"] as const;
export type OutwardType = (typeof OUTWARD_TYPES)[number];
export const isOutwardPaymentType = (t: string | null | undefined): t is OutwardType => (OUTWARD_TYPES as readonly string[]).includes(t ?? "");

/** How long a resolver holds a transaction before another may take over (a dead resolver must not block it forever). */
export const RESOLUTION_LEASE_MS = 60_000;
/** Unresolved this long: raise it for human attention (polling continues; nothing is ever auto-reversed). */
export const ESCALATION_AFTER_MS = 30 * 60 * 1000;

// ── Recovery horizon (2026-11-12) ───────────────────────────────────────────────────────────────────────────────────────────────────────────────
// The lifetime of a financial obligation is NOT the same thing as how long the system keeps asking the provider about it.
//   * AUTOMATED CHECKS are bounded: each unresolved payment is rechecked on a back-off schedule (2 min, 4 min ... capped at 24 h). After AUTOMATED_CHECK_HORIZON_MS of silence from the provider
//     it becomes DORMANT: the poller stops asking, so old unresolvable rows can neither flood the provider nor push NEWER payments out of the per-run batch.
//   * OBLIGATION VISIBILITY is unbounded: a dormant payment is still pending, still debited, still listed (as "awaiting human evidence"), still counted by the Command Center, still found by search,
//     and a verified webhook or an operator can still settle it at any age. Nothing here refunds, completes or re-sends anything.
export const AUTOMATED_CHECK_MIN_BACKOFF_MS = 2 * 60 * 1000;
export const AUTOMATED_CHECK_MAX_BACKOFF_MS = 24 * 60 * 60 * 1000;
export const AUTOMATED_CHECK_HORIZON_MS = 30 * 24 * 60 * 60 * 1000;
export const DORMANT_NEXT_CHECK = "9999-12-31T00:00:00.000Z";   // sorts after every real time, so one filter (next check due) also excludes dormant rows

type ProviderLike = ProviderCallResult & { providerReference?: string | null; reference?: string | null; status?: string };

export type ProviderOutcome<T extends ProviderLike> =
  | { kind: "success"; result: T }
  | { kind: "failed"; message: string; result?: T }
  | { kind: "unknown"; reason: string; providerReference: string | null };

/** Classifies a provider answer. Anything that is not clearly "paid" or clearly "did not pay" is unknown. */
export function classifyProviderResult<T extends ProviderLike>(r: T): ProviderOutcome<T> {
  const status = r.status;
  if (r.success === true && (status === undefined || status === "success")) return { kind: "success", result: r };
  if (r.success === false && (status === undefined || status === "failed")) return { kind: "failed", message: r.message ?? "Provider declined the payment", result: r };
  // pending, or a contradiction (success:true with a failed/pending status, or success:false with a success status)
  return { kind: "unknown", reason: `provider_${status ?? "ambiguous"}`, providerReference: r.providerReference ?? null };
}

/**
 * The one place an outward provider call is made. Never retries an ambiguous failure (see transactionAttempts.ts).
 * A thrown error counts as a definite failure ONLY if it says the request was never sent (ProviderNotSentError);
 * every other error means the provider may have acted.
 */
export async function callOutwardProvider<T extends ProviderLike>(transactionId: string, call: () => Promise<T>): Promise<ProviderOutcome<T>> {
  try {
    return classifyProviderResult(await callProviderWithAttempts(transactionId, call));
  } catch (err) {
    if (err instanceof ProviderNotSentError) return { kind: "failed", message: err.message };
    return { kind: "unknown", reason: err instanceof Error ? err.message : "provider_error", providerReference: null };
  }
}

export type Tx = {
  id: string;
  status: string;
  transaction_type: string;
  total_amount: number;
  initiated_by: string | null;
  reference: string | null;
  metadata: Record<string, unknown> | null;
  updated_at?: string;
};

async function loadTx(transactionId: string): Promise<Tx | null> {
  const { data } = await supabase
    .from("transactions")
    .select("id, status, transaction_type, total_amount, initiated_by, reference, metadata, updated_at")
    .eq("id", transactionId)
    .maybeSingle();
  return (data as Tx | null) ?? null;
}

const nowIso = () => new Date().toISOString();

/**
 * F-OW-4 (Day 101): metadata is a jsonb document that several writers (the resolver, the poller, escalation, the webhook flag, the operator path) update. A plain read-then-write let one writer overwrite another's key
 * (a flag, a provider outcome, a lease). Every write here is now a COMPARE-AND-SET on updated_at (the same pattern as claimForResolution): read the row, merge the patch into the CURRENT metadata, and write only if updated_at is
 * still what was read (and, when asked, the status is still the expected one); on a lost race read again and re-merge, so no key written by another writer is ever dropped. updated_at always moves strictly forward, so a
 * same-millisecond write cannot slip past the compare. No schema change, no function: the same table, the same columns.
 * Returns whether THIS call wrote (false when the row is gone or its status is no longer the expected one).
 */
export async function updateTransactionMetadata(
  transactionId: string, patch: Record<string, unknown>,
  opts: { onlyStatus?: string; extra?: Record<string, unknown>; attempts?: number; ifAbsent?: string[] } = {},
): Promise<{ updated: boolean }> {
  const attempts = Math.max(1, opts.attempts ?? 12);
  for (let i = 0; i < attempts; i++) {
    const { data, error } = await supabase.from("transactions").select("status, metadata, updated_at").eq("id", transactionId).maybeSingle();
    if (error) throw new Error(`Could not read ${transactionId} to update its metadata: ${error.message}`);
    if (!data) return { updated: false };
    if (opts.onlyStatus && data.status !== opts.onlyStatus) return { updated: false };
    // EXCLUSIVE CLAIM (Day 104, DR-TL4): when ifAbsent is given, the write happens only if every named key is still absent (or null) in the FRESHLY read document; combined with the compare-and-set on updated_at, exactly one of any number of
    // concurrent callers can write, so "claim, then act" is safe (used before emitting a customer-facing event: deduplication must happen before the event exists, because notification deduplication keys on the event id).
    if (opts.ifAbsent && opts.ifAbsent.some((k) => ((data.metadata as Record<string, unknown> | null) ?? {})[k] != null)) return { updated: false };
    const previous = data.updated_at ? Date.parse(String(data.updated_at)) : 0;
    const next = new Date(Math.max(Date.now(), Number.isFinite(previous) ? previous + 1 : 0)).toISOString();
    let q = supabase.from("transactions")
      .update({ metadata: { ...((data.metadata as Record<string, unknown> | null) ?? {}), ...patch }, updated_at: next, ...(opts.extra ?? {}) })
      .eq("id", transactionId).eq("updated_at", data.updated_at as string);
    if (opts.onlyStatus) q = q.eq("status", opts.onlyStatus);
    const { data: won, error: writeError } = await q.select("id");
    if (writeError) throw new Error(`Could not update the metadata of ${transactionId}: ${writeError.message}`);
    if (won && won.length === 1) return { updated: true };
    // lost a race to another writer: read the new state and merge again
  }
  throw new Error(`Could not update the metadata of ${transactionId}: too many concurrent writers`);
}

/** Best-effort metadata merge (the earlier behaviour: a failure is logged, never thrown into a money path), now safe against concurrent writers. */
async function mergeMetadata(transactionId: string, patch: Record<string, unknown>, extra: Record<string, unknown> = {}): Promise<void> {
  try { await updateTransactionMetadata(transactionId, patch, { extra }); }
  catch (err) { console.error("[OUTWARD] metadata update failed:", { transactionId, error: (err as Error).message }); }
}

// ── 1. Record an unknown outcome ─────────────────────────────────────────────────

export async function markOutwardPaymentUnknown(p: {
  transactionId: string;
  userId: string;
  operationType: OperationType;
  amount: number;
  reason: string;
  providerReference?: string | null;
  /** Whatever resolution will need later: reserveId, feeAmount, feeRuleId, narration, billerLabel, accountId... */
  extraMetadata?: Record<string, unknown>;
}): Promise<void> {
  const { transactionId, userId, operationType, amount, reason, providerReference } = p;
  console.error("[OUTWARD] provider outcome UNKNOWN — keeping the debit, not refunding, not retrying", { transactionId, operationType, amount, reason });

  await mergeMetadata(transactionId, {
    ...(p.extraMetadata ?? {}),
    providerOutcome: "unknown",
    providerOutcomeUnknownSince: nowIso(),
    providerOutcomeReason: reason.slice(0, 300),
    ...(providerReference ? { providerReference } : {}),
  });

  if (providerReference) {
    // Gives a verified webhook something to match, and the resolver the provider's own id.
    const { data: existing } = await supabase.from("payment_references").select("id").eq("transaction_id", transactionId).limit(1).maybeSingle();
    if (!existing) {
      await supabase.from("payment_references").insert({
        transaction_id: transactionId, provider: paymentProvider.name, provider_reference: providerReference,
        status: "pending", response_payload: { reason },
      });
    }
  }

  await recordOutcome({ transactionId, operationType, product: "daily_utilities", status: "pending", amount, happyPath: false, frictionType: "extended_recovery", metadata: { reason } });
  ingestSystemEvent({
    event_type: "outward_payment_outcome_unknown", source_layer: 5, source_table: "transactions", entity_type: "transaction",
    entity_id: transactionId, severity: "medium", metadata: { operationType, amount, reason, userId },
  }).catch(err => console.error("[SYSTEM_INTELLIGENCE] outward_payment_outcome_unknown failed:", (err as Error).message));
}

// ── 2. Claim ──────────────────────────────────────────────────────────────────────

type ClaimResult = "claimed" | "busy" | "resolved";

/**
 * Atomic compare-and-set: of any number of overlapping resolvers (the poller, a webhook, an operator) exactly one
 * matches. The compare is on updated_at (WHERE status = 'pending' AND updated_at = the value just read), and the same
 * update stamps metadata.resolutionClaimedAt, which is the lease: while it is fresh (RESOLUTION_LEASE_MS) nobody else
 * may take over, and once it is stale another resolver may (a crashed resolver must not block the payment forever).
 * Marking an outcome unknown does not take the lease, so a verified webhook can resolve a payment immediately.
 */
export async function claimForResolution(transactionId: string): Promise<ClaimResult> {
  const { data: row, error } = await supabase.from("transactions").select("status, updated_at, metadata").eq("id", transactionId).maybeSingle();
  if (error) throw new Error(`Could not read ${transactionId} to claim it: ${error.message}`);
  if (!row || row.status !== "pending") return "resolved";
  const meta = (row.metadata ?? {}) as Record<string, unknown>;
  const claimedAt = meta.resolutionClaimedAt ? new Date(String(meta.resolutionClaimedAt)).getTime() : 0;
  if (claimedAt && Date.now() - claimedAt < RESOLUTION_LEASE_MS) return "busy";

  const now = nowIso();
  const { data: won, error: casError } = await supabase
    .from("transactions")
    .update({ updated_at: now, metadata: { ...meta, resolutionClaimedAt: now } })
    .eq("id", transactionId)
    .eq("status", "pending")
    .eq("updated_at", row.updated_at as string)
    .select("id");
  if (casError) throw new Error(`Could not claim ${transactionId}: ${casError.message}`);
  return won && won.length === 1 ? "claimed" : "busy";
}

// ── 3. Resolve (exactly once) ─────────────────────────────────────────────────────

export type ResolveSource = "poller" | "webhook" | "ops";
export type ResolveResult =
  | { result: "completed" | "reversed" }
  | { result: "busy" | "already_resolved" | "not_applicable"; detail?: string }
  // F-OW-1: the provider says SUCCESS but a reversal credit was already posted for this payment. Nothing is completed, nothing more is credited or debited: it waits for a person.
  | { result: "held_for_review"; detail: string };

async function accountIdFor(tx: Tx): Promise<string> {
  const fromMeta = (tx.metadata ?? {}).account_id;
  if (typeof fromMeta === "string" && fromMeta) return fromMeta;
  const { data } = await supabase.from("accounts").select("id").eq("owner_id", tx.initiated_by).eq("owner_type", "user").eq("account_type", "user_main").maybeSingle();
  if (!data) throw new Error(`No wallet found for transaction ${tx.id}`);
  return data.id as string;
}

const ledgerEntryExists = async (transactionId: string): Promise<boolean> => {
  const { data } = await supabase.from("ledger_entries").select("id").eq("transaction_id", transactionId).limit(1).maybeSingle();
  return !!data;
};

export async function resolveOutwardPayment(p: ResolveParams): Promise<ResolveResult> {
  const res = await resolveOutwardPaymentInner(p);
  if (res.result === "completed" || res.result === "reversed") {
    // the retry that settled an unknown outcome: who settled it (scheduler, staff, webhook), from what verdict, and what the money did
    await recordAudit({ action: "outward_payment_resolved", outcome: res.result === "completed" ? "succeeded" : "reversed", reason: `${p.source}:${p.verdict}`, subjectUserId: null, transactionId: p.transactionId, entityType: "transaction", entityId: p.transactionId, actorId: p.actorId ?? undefined, metadata: { source: p.source, verdict: p.verdict, retry: true, confirmed: true } }).catch(() => false);
  }
  return res;
}

type ResolveParams = {
  transactionId: string;
  verdict: "success" | "failed";
  source: ResolveSource;
  providerReference?: string | null;
  actorId?: string | null;
};

async function resolveOutwardPaymentInner(p: {
  transactionId: string;
  verdict: "success" | "failed";
  source: ResolveSource;
  providerReference?: string | null;
  actorId?: string | null;
}): Promise<ResolveResult> {
  const tx = await loadTx(p.transactionId);
  if (!tx || !isOutwardPaymentType(tx.transaction_type)) return { result: "not_applicable", detail: "not an outward payment" };
  if (tx.status !== "pending") return { result: "already_resolved" };
  // Only a payment we KNOW was debited and left in doubt. A withdrawal held for manual review has no debit at all.
  if ((tx.metadata ?? {}).providerOutcome !== "unknown") return { result: "not_applicable", detail: "no unresolved provider outcome" };

  const claim = await claimForResolution(tx.id);
  if (claim === "resolved") return { result: "already_resolved" };
  if (claim === "busy") return { result: "busy" };

  const by = { source: p.source, actorId: p.actorId ?? null };
  if (p.verdict === "success") {
    // F-OW-1: a success verdict must never complete a payment whose reversal credit is already posted (the customer would be refunded AND the payment reported successful). Checked after the claim, before any side effect.
    if (await reversalCreditPosted(tx.id)) return holdSuccessAfterReversal(tx, by, p.providerReference ?? null);
    await finishSuccess(tx, by, p.providerReference ?? null);
    return { result: "completed" };
  }
  await reverseFailed(tx, by);
  return { result: "reversed" };
}

/** True when a reversal CREDIT is already posted against this payment (the ledger is the truth, not the status). A read error is thrown: the resolver then does nothing and the payment stays pending. */
async function reversalCreditPosted(transactionId: string): Promise<boolean> {
  const { data, error } = await supabase.from("ledger_entries").select("id").eq("reference_id", transactionId).eq("reference_type", "reversal").eq("entry_type", "credit").limit(1).maybeSingle();
  if (error) throw new Error(`Could not check the ledger for an existing reversal of ${transactionId}: ${error.message}`);
  return !!data;
}

/**
 * F-OW-1: success reported after the reversal credit was posted. The payment stays PENDING with its provider outcome unknown (existing states only), is flagged for manual review (the same outcome/escalation conventions as maybeEscalate)
 * and nothing else happens: no completion, no fee, no reserve release, no second credit, no automatic recovery of the refund, no retry. Recorded once; repeats only report it. A later definite "failed" verdict still closes the payment as reversed without a second credit.
 */
async function holdSuccessAfterReversal(tx: Tx, by: { source: ResolveSource; actorId: string | null }, providerReference: string | null): Promise<ResolveResult> {
  const meta = (tx.metadata ?? {}) as Record<string, unknown>;
  const detail = "the provider reported success after the customer was already refunded: needs a person to decide";
  if (meta.successAfterReversal) return { result: "held_for_review", detail };
  await mergeMetadata(tx.id, { successAfterReversal: { detectedAt: nowIso(), source: by.source, providerReference, note: detail } });
  await recordOutcome({
    transactionId: tx.id, operationType: tx.transaction_type as OperationType, product: "daily_utilities", status: "pending_review", amount: tx.total_amount,
    happyPath: false, frictionType: "manual_review", requiresManualReview: true, manualReviewReason: "success_after_reversal",
  });
  ingestSystemEvent({
    event_type: "outward_payment_success_after_reversal", source_layer: 5, source_table: "transactions", entity_type: "transaction", entity_id: tx.id,
    severity: "high", metadata: { operationType: tx.transaction_type, amount: tx.total_amount, source: by.source },
  }).catch(err => console.error("[SYSTEM_INTELLIGENCE] outward_payment_success_after_reversal failed:", (err as Error).message));
  await writeAuditLog({ action: "outward_payment_success_after_reversal", entityId: tx.id, entityType: "transaction", metadata: { source: by.source, amount: tx.total_amount, providerReference } });
  return { result: "held_for_review", detail };
}

/**
 * F-TL-1 (Day 100): a verified provider SUCCESS for an outward payment that is ALREADY `reversed` (the customer was refunded and the provider says it paid). The reversed state is preserved and nothing moves: no credit, no debit, no fee, no
 * provider call, no retry, no recovery from the customer (founder policy, Day 100). The contradiction is flagged for a person with the SAME review conventions as holdSuccessAfterReversal (metadata `successAfterReversal`, one `pending_review` outcome
 * with reason `success_after_reversal`, one system event, one audit row). Exactly once under repeated and concurrent callbacks: the flag is written by a compare-and-set on updated_at (the same pattern as claimForResolution); only the winner records
 * the outcome, event and audit. Returns whether THIS call recorded it.
 */
export async function flagSuccessOnReversedPayment(p: { transactionId: string; providerReference?: string | null; source?: ResolveSource; providerTimestamp?: string | null }): Promise<{ flagged: boolean }> {
  const { data: row, error } = await supabase.from("transactions").select("id, status, transaction_type, total_amount, metadata, updated_at, created_at").eq("id", p.transactionId).maybeSingle();
  if (error) throw new Error(`Could not read ${p.transactionId} to flag a late provider success: ${error.message}`);
  if (!row || row.status !== "reversed" || !isOutwardPaymentType(row.transaction_type)) return { flagged: false };
  const meta = (row.metadata ?? {}) as Record<string, unknown>;
  if (meta.successAfterReversal) return { flagged: false };
  const source = p.source ?? "webhook";
  const detail = "the provider reported success after the customer was already refunded: needs a person to decide";
  // WHEN THE MONEY LEFT (founder decision, 11 December 2026): a valid provider timestamp if one is supplied by the verified event (none is extracted today: the webhook event type carries no timestamp field), otherwise the moment this verified confirmation is received and recorded. Never a customer value.
  const receivedAt = nowIso(); const when = chooseConfirmedAt({ providerTimestamp: p.providerTimestamp ?? null, receivedAt, paymentCreatedAt: (row as { created_at?: string | null }).created_at ?? null });
  const { data: won, error: casError } = await supabase.from("transactions")
    .update({ metadata: { ...meta, successAfterReversal: { detectedAt: receivedAt, confirmedAt: when.confirmedAt, confirmedAtSource: when.confirmedAtSource, source, providerReference: p.providerReference ?? null, note: detail, transactionStatus: "reversed" } }, updated_at: nextUpdatedAt(row.updated_at as string | null, Date.parse(receivedAt)) })
    .eq("id", p.transactionId).eq("status", "reversed").eq("updated_at", row.updated_at as string).select("id");
  if (casError) throw new Error(`Could not flag ${p.transactionId}: ${casError.message}`);
  if (!won || won.length !== 1) return { flagged: false };   // another delivery recorded it first
  await recordOutcome({
    transactionId: p.transactionId, operationType: row.transaction_type as OperationType, product: "daily_utilities", status: "pending_review", amount: Number(row.total_amount),
    happyPath: false, frictionType: "manual_review", requiresManualReview: true, manualReviewReason: "success_after_reversal",
  });
  ingestSystemEvent({
    event_type: "outward_payment_success_after_reversal", source_layer: 5, source_table: "transactions", entity_type: "transaction", entity_id: p.transactionId,
    severity: "high", metadata: { operationType: row.transaction_type, amount: Number(row.total_amount), source, transactionStatus: "reversed" },
  }).catch(err => console.error("[SYSTEM_INTELLIGENCE] outward_payment_success_after_reversal failed:", (err as Error).message));
  await writeAuditLog({ action: "outward_payment_success_after_reversal", entityId: p.transactionId, entityType: "transaction", metadata: { source, amount: Number(row.total_amount), providerReference: p.providerReference ?? null, transactionStatus: "reversed" } });
  return { flagged: true };
}

// RETURN OF A CONFIRMED OUTFLOW: the single-step function that lived here was REMOVED (W29): one person could request and execute it. It is now the two-person, permission-gated, audit-first process in lib/confirmedOutflowReturn.ts (no route calls it).

async function ensurePaymentReference(tx: Tx, status: "success" | "failed", providerReference: string | null): Promise<void> {
  const { data: existing } = await supabase.from("payment_references").select("id").eq("transaction_id", tx.id).limit(1).maybeSingle();
  if (existing) {
    await supabase.from("payment_references").update({ status }).eq("id", existing.id);
  } else if (providerReference ?? (tx.metadata ?? {}).providerReference) {
    await supabase.from("payment_references").insert({
      transaction_id: tx.id, provider: paymentProvider.name,
      provider_reference: providerReference ?? (tx.metadata as Record<string, unknown>).providerReference, status, response_payload: { resolvedAfterUnknown: true },
    });
  }
}

async function chargeFeeOnce(tx: Tx, accountId: string, feeAmount: number, feeRuleId: unknown, narration: string): Promise<void> {
  const operating = await getChiubaOperatingAccount();
  if (!operating) throw new Error("chiuba_operating account not found");
  let feeTxId = uuidv4();
  const ins = await insertIdempotentTransaction({
    id: feeTxId, reference: `FEE-${Date.now()}-${Math.random().toString(36).substring(2, 8).toUpperCase()}`,
    transaction_type: "fee", ...systemOrigin(), status: "pending", total_amount: feeAmount, currency: "NGN", initiated_by: tx.initiated_by,
    idempotency_key: `outward-fee-${tx.id}`, metadata: { originalTransactionId: tx.id, feeRuleId: feeRuleId ?? null, reason: "withdrawal_fee" },
  });
  if (ins.isReplay) feeTxId = ins.transaction.transactionId;
  if (!(await ledgerEntryExists(feeTxId))) {
    await chargePlatformFee({ payerAccountId: accountId, operatingAccountId: operating.id, transactionId: feeTxId, amount: feeAmount, description: `Transfer fee for ${narration}` });
  }
  await supabase.from("transactions").update({ status: "success", updated_at: nowIso() }).eq("id", feeTxId).eq("status", "pending");
}

/**
 * F-OW-3 (Day 101): the provider confirmed a withdrawal but its fee could not be collected (a database error, or the customer's wallet no longer covers the fee). The payment STAYS successful (a confirmed payment is never undone for a fee) and
 * nothing is deducted twice (the fee row is keyed `outward-fee-<payment>` and the ledger is checked first). What changed: the miss is now a durable, visible record instead of a console line: `metadata.feeCollection` on the payment
 * (status "failed", amount, first failure, attempts, last error) plus, once, a system event and an audit row. Whether and how to collect an uncollected fee later is a founder decision (see retryUncollectedOutwardFees, OFF by default).
 */
async function recordFeeNotCollected(tx: Tx, feeAmount: number, feeErr: unknown): Promise<void> {
  const message = feeErr instanceof Error ? feeErr.message : String(feeErr);
  console.error("[OUTWARD] fee charge failed after a confirmed withdrawal", { transactionId: tx.id, feeAmount, error: message });
  try {
    const { data } = await supabase.from("transactions").select("metadata").eq("id", tx.id).maybeSingle();
    const current = ((data?.metadata ?? {}) as Record<string, unknown>).feeCollection as Record<string, unknown> | undefined;
    const attempts = Number(current?.attempts ?? 0) + 1;
    await updateTransactionMetadata(tx.id, { feeCollection: { status: "failed", reconciliationStatus: "open", expectedFee: feeAmount, amount: feeAmount, relatedTransactionId: tx.id, firstFailedAt: current?.firstFailedAt ?? nowIso(), lastFailedAt: nowIso(), attempts, lastError: message.slice(0, 300) } });
    if (!current) {
      ingestSystemEvent({
        event_type: "outward_fee_not_collected", source_layer: 5, source_table: "transactions", entity_type: "transaction", entity_id: tx.id,
        severity: "medium", metadata: { operationType: tx.transaction_type, amount: tx.total_amount, feeAmount },
      }).catch(err => console.error("[SYSTEM_INTELLIGENCE] outward_fee_not_collected failed:", (err as Error).message));
      await writeAuditLog({ action: "outward_fee_not_collected", entityId: tx.id, entityType: "transaction", metadata: { feeAmount, reason: message.slice(0, 200), paymentStatus: "success" } });
    }
  } catch (recordErr) { console.error("[OUTWARD] could not record the uncollected fee either:", { transactionId: tx.id, error: (recordErr as Error).message }); }
}

/**
 * DR-OW3 Stage C (Day 104): an uncollected fee is an OPERATIONAL FEE EXCEPTION, not a receivable and not a ledger event. The record lives in the payment's metadata (feeCollection: expected fee, attempts, failure reason, related payment, reconciliation status,
 * and, if decided, the write-off). Nothing here ever creates a ledger entry, a transaction, a suspense balance or a customer debit, and an uncollected fee is never recognised as collected revenue.
 */
export type UncollectedFee = { transactionId: string; userId: string | null; reference: string | null; paymentAmount: number; expectedFee: number; status: string; reconciliationStatus: string; attempts: number; reason: string | null; firstFailedAt: string | null; ageDays: number; writeOff: Record<string, unknown> | null };

/** Read-only reconciliation list of fee exceptions (open and written off), oldest first, with totals. Reads only. */
export async function listUncollectedOutwardFees(p: { status?: "open" | "written_off" | "all"; limit?: number; offset?: number } = {}): Promise<{ items: UncollectedFee[]; totals: { openCount: number; openAmount: number; writtenOffCount: number; writtenOffAmount: number } }> {
  const read = async (st: string) => {
    const { data, error } = await supabase.from("transactions").select("id, initiated_by, reference, total_amount, metadata, created_at")
      .eq("status", "success").eq("transaction_type", "withdrawal").contains("metadata", { feeCollection: { status: st } }).order("created_at", { ascending: true }).limit(2000);
    if (error) throw new Error(`Could not list fee exceptions: ${error.message}`);
    return data ?? [];
  };
  const rows = [...(await read("failed")), ...(await read("written_off"))];
  const all = rows.map((t) => {
    const m = (t.metadata ?? {}) as Record<string, any>; const fc = (m.feeCollection ?? {}) as Record<string, any>;
    return { transactionId: t.id as string, userId: (t.initiated_by as string | null) ?? null, reference: (t.reference as string | null) ?? null, paymentAmount: Number(t.total_amount), expectedFee: Number(fc.expectedFee ?? fc.amount ?? 0), status: String(fc.status ?? ""), reconciliationStatus: String(fc.reconciliationStatus ?? (fc.status === "written_off" ? "written_off" : "open")), attempts: Number(fc.attempts ?? 0), reason: (fc.lastError as string | undefined) ?? null, firstFailedAt: (fc.firstFailedAt as string | undefined) ?? null, ageDays: Math.floor((Date.now() - new Date(String(fc.firstFailedAt ?? t.created_at)).getTime()) / 86_400_000), writeOff: (m.feeWriteOff as Record<string, unknown> | undefined) ?? null } as UncollectedFee;
  }).filter((x) => x.status === "failed" || x.status === "written_off");
  const open = all.filter((x) => x.status === "failed"), done = all.filter((x) => x.status === "written_off");
  const pick = p.status === "written_off" ? done : p.status === "all" ? all : open;
  const off = Math.max(0, p.offset ?? 0); const lim = Math.min(200, Math.max(1, p.limit ?? 100));
  return { items: pick.slice(off, off + lim), totals: { openCount: open.length, openAmount: open.reduce((n, x) => n + x.expectedFee, 0), writtenOffCount: done.length, writtenOffAmount: done.reduce((n, x) => n + x.expectedFee, 0) } };
}

export type WriteOffResult = { result: "written_off" | "already_written_off" | "not_applicable" | "refused"; detail?: string };

/**
 * An authorised human decision to write off ONE fee exception (the caller must already have checked the finance permission; the route does). It changes the operational status only: no ledger call, no transaction, no balance, no suspense, no customer
 * debit or credit. Every write-off needs a reason (10+ characters), whatever the amount (there is no threshold and no automatic write-off). The audit record is REQUIRED: the write-off is claimed exclusively (compare-and-set, only one of any concurrent
 * callers wins), the audit row is then written, and if the audit trail is unavailable the claim is undone and the error is raised (nothing is written off without its audit record).
 */
export async function writeOffUncollectedFee(p: { transactionId: string; actorId: string; reason: string }): Promise<WriteOffResult> {
  const reason = (p.reason ?? "").trim();
  if (reason.length < 10) return { result: "refused", detail: "a reason of at least 10 characters is required" };
  const tx = await loadTx(p.transactionId);
  if (!tx || tx.transaction_type !== "withdrawal" || tx.status !== "success") return { result: "not_applicable", detail: "not a successful withdrawal" };
  const meta = (tx.metadata ?? {}) as Record<string, any>; const fc = (meta.feeCollection ?? {}) as Record<string, any>;
  if (fc.status === "written_off") return { result: "already_written_off" };
  if (fc.status !== "failed") return { result: "not_applicable", detail: "this payment has no uncollected fee" };
  const amount = Number(fc.expectedFee ?? fc.amount ?? 0);
  const at = nowIso();
  const claim = await updateTransactionMetadata(tx.id, { feeCollection: { ...fc, status: "written_off", reconciliationStatus: "written_off" }, feeWriteOff: { amount, reason, approvedBy: p.actorId, approvedAt: at, paymentId: tx.id } }, { onlyStatus: "success", ifAbsent: ["feeWriteOff"] });
  if (!claim.updated) return { result: "already_written_off" };
  try {
    await recordAudit({ action: "outward_fee_written_off", actorId: p.actorId, entityType: "transaction", entityId: tx.id, subjectUserId: tx.initiated_by, reason, outcome: "succeeded", transactionId: tx.id, metadata: { amount, expectedFee: amount, paymentAmount: tx.total_amount, previousStatus: "failed", movesMoney: false, ledgerEntryCreated: false, attempts: Number(fc.attempts ?? 0), lastError: fc.lastError ?? null } }, { required: true });
  } catch (err) {
    await updateTransactionMetadata(tx.id, { feeCollection: { ...fc }, feeWriteOff: null }, { onlyStatus: "success" }).catch(() => undefined);   // undo: nothing is written off without its audit record
    throw err;
  }
  return { result: "written_off" };
}

export const FEE_RETRY_MAX_ATTEMPTS = 5;

/** One retry at a time per payment: a compare-and-set on updated_at stamps feeCollection.retryClaimedAt (a lease of RESOLUTION_LEASE_MS). The database refuses a second movement on the same fee transaction as well; this keeps two pollers from even trying. */
async function claimFeeRetry(transactionId: string): Promise<boolean> {
  const { data, error } = await supabase.from("transactions").select("metadata, updated_at").eq("id", transactionId).maybeSingle();
  if (error || !data) return false;
  const meta = (data.metadata ?? {}) as Record<string, any>; const fc = (meta.feeCollection ?? {}) as Record<string, unknown>;
  const claimedAt = fc.retryClaimedAt ? new Date(String(fc.retryClaimedAt)).getTime() : 0;
  if (claimedAt && Date.now() - claimedAt < RESOLUTION_LEASE_MS) return false;
  const previous = data.updated_at ? Date.parse(String(data.updated_at)) : 0;
  const { data: won, error: casError } = await supabase.from("transactions")
    .update({ metadata: { ...meta, feeCollection: { ...fc, retryClaimedAt: nowIso() } }, updated_at: new Date(Math.max(Date.now(), previous + 1)).toISOString() })
    .eq("id", transactionId).eq("updated_at", data.updated_at as string).select("id");
  return !casError && !!won && won.length === 1;
}

/**
 * F-OW-3: collecting an uncollected fee LATER debits the customer's wallet without a new customer action, so it is a founder decision and is OFF unless OUTWARD_FEE_RETRY_ENABLED=true. When on, each payment with a recorded miss is
 * retried through the SAME keyed path (never twice: the key and the ledger check), at most FEE_RETRY_MAX_ATTEMPTS times; a collected fee is recorded as such, an exhausted one is marked for review once. A wallet that cannot cover the fee
 * simply fails again (the ledger never goes negative for a customer). Never reverses, never touches the payment's status.
 */
export async function retryUncollectedOutwardFees(): Promise<{ checked: number; collected: number; exhausted: number }> {
  const out = { checked: 0, collected: 0, exhausted: 0 };
  if (process.env.OUTWARD_FEE_RETRY_ENABLED !== "true") return out;
  const { data, error } = await supabase.from("transactions").select("id, status, transaction_type, total_amount, initiated_by, reference, metadata, updated_at")
    .eq("status", "success").eq("transaction_type", "withdrawal").contains("metadata", { feeCollection: { status: "failed" } }).order("created_at", { ascending: true }).limit(50);
  if (error) throw new Error(`Could not list uncollected fees: ${error.message}`);
  for (const row of (data ?? []) as Tx[]) {
    const meta = (row.metadata ?? {}) as Record<string, any>;
    const fc = (meta.feeCollection ?? {}) as Record<string, unknown>;
    if (Number(fc.attempts ?? 0) >= FEE_RETRY_MAX_ATTEMPTS) continue;
    if (!(await claimFeeRetry(row.id))) continue;
    out.checked += 1;
    try {
      await chargeFeeOnce(row, await accountIdFor(row), Number(meta.feeAmount ?? fc.amount ?? 0), meta.feeRuleId, String(meta.narration ?? "withdrawal"));
      await updateTransactionMetadata(row.id, { feeCollection: { ...fc, status: "collected", collectedAt: nowIso() } });
      out.collected += 1;
    } catch (err) {
      const attempts = Number(fc.attempts ?? 0) + 1;
      await updateTransactionMetadata(row.id, { feeCollection: { ...fc, status: "failed", attempts, lastFailedAt: nowIso(), lastError: (err as Error).message.slice(0, 300) } });
      if (attempts >= FEE_RETRY_MAX_ATTEMPTS) {
        out.exhausted += 1;
        ingestSystemEvent({ event_type: "outward_fee_uncollectable", source_layer: 5, source_table: "transactions", entity_type: "transaction", entity_id: row.id, severity: "medium", metadata: { feeAmount: fc.amount, attempts } })
          .catch(e => console.error("[SYSTEM_INTELLIGENCE] outward_fee_uncollectable failed:", (e as Error).message));
        await writeAuditLog({ action: "outward_fee_uncollectable", entityId: row.id, entityType: "transaction", metadata: { feeAmount: fc.amount, attempts } });
      }
    }
  }
  return out;
}

async function finishSuccess(tx: Tx, by: { source: ResolveSource; actorId: string | null }, providerReference: string | null): Promise<void> {
  const meta = (tx.metadata ?? {}) as Record<string, any>;
  const accountId = await accountIdFor(tx);
  const amount = tx.total_amount;
  const type = tx.transaction_type as OutwardType;

  await ensurePaymentReference(tx, "success", providerReference);

  // The fee is posted BEFORE the status flips, so a crash in between is finished by the next resolver (the fee is
  // keyed, so it can never be charged twice). A fee that cannot be collected must not undo a payment that happened.
  const feeAmount = Number(meta.feeAmount ?? 0);
  if (type === "withdrawal" && feeAmount > 0) {
    try { await chargeFeeOnce(tx, accountId, feeAmount, meta.feeRuleId, String(meta.narration ?? "withdrawal")); }
    catch (feeErr) { await recordFeeNotCollected(tx, feeAmount, feeErr); }   // F-OW-3: the payment stays successful; the miss is RECORDED, never only logged
  }

  const { updated: flipped } = await updateTransactionMetadata(tx.id, { providerOutcome: "resolved_success", providerOutcomeResolvedAt: nowIso(), providerOutcomeResolvedBy: by.source, providerOutcomeResolvedByAdmin: by.actorId }, { onlyStatus: "pending", extra: { status: "success" } });
  if (!flipped) return; // someone else finished it: do not repeat the side effects

  if (typeof meta.reserveId === "string") await releaseSettlementReserve(meta.reserveId, "withdrawal_completed");
  const { data: acct } = await supabase.from("accounts").select("balance").eq("id", accountId).maybeSingle();
  const balanceAfter = Number(acct?.balance ?? 0);

  if (type === "withdrawal") {
    const ev = await emitEvent({
      eventType: "withdrawal_completed", aggregateId: tx.initiated_by!, aggregateType: "user",
      payload: { transactionId: tx.id, amount, feeAmount, bankCode: meta.bank_code, bankAccountNumber: meta.bank_account_number, balanceAfter, resolvedAfterDelay: true },
      amount, transactionId: tx.id, initiatedBy: tx.initiated_by!, source: "wallet",
    });
    await Promise.all([
      recordOutcome({ transactionId: tx.id, eventId: ev.id, operationType: "withdrawal", product: "daily_utilities", status: "success", amount, resolvedBy: by.actorId }),
      emitSignal({ userId: tx.initiated_by!, eventId: ev.id, eventType: "withdrawal_completed", ruleId: RULES.WITHDRAWAL_SUCCESS, signalCore: "engagement", rawSignal: 0.2, signalDirection: "positive", intentClass: "good_intent", productType: "daily_utilities", transactionId: tx.id }),
    ]);
    triggerLiquidityEvent({ eventType: "withdrawal_processed", amount, referenceId: tx.id, referenceType: "transaction" });
    return;
  }

  const ev = await emitEvent({
    eventType: "utility_confirmed", aggregateId: tx.initiated_by!, aggregateType: "user",
    payload: {
      transactionId: tx.id, amount, reference: tx.reference, utilityType: type, balanceAfter, resolvedAfterDelay: true,
      phone: meta.phone, network: meta.network, planCode: meta.planCode, planName: meta.planName,
      billType: meta.billType, customerId: meta.customerId, customerName: meta.customerName ?? null,
    },
    amount, transactionId: tx.id, initiatedBy: tx.initiated_by!, source: "utilities",
  });
  const rule = type === "airtime" ? RULES.AIRTIME_PURCHASE : type === "data" ? RULES.DATA_PURCHASE : RULES.BILL_PAYMENT;
  await Promise.all([
    recordOutcome({ transactionId: tx.id, eventId: ev.id, operationType: type, product: "daily_utilities", status: "success", amount, resolvedBy: by.actorId }),
    emitSignal({ userId: tx.initiated_by!, eventId: ev.id, eventType: "utility_confirmed", ruleId: rule, signalCore: type === "bill" ? "stability" : "engagement", rawSignal: type === "bill" ? 0.4 : 0.2, signalDirection: "positive", intentClass: "good_intent", productType: "daily_utilities", transactionId: tx.id }),
  ]);
  triggerLiquidityEvent({ eventType: "utility_payment_processed", amount, referenceId: tx.id, referenceType: "transaction" });
  if (typeof meta.scheduled_payment_id === "string") {
    await supabase.from("scheduled_payments").update({ status: "executed", executed_at: nowIso() }).eq("id", meta.scheduled_payment_id);
  }
}

async function reverseFailed(tx: Tx, by: { source: ResolveSource; actorId: string | null }): Promise<void> {
  const meta = (tx.metadata ?? {}) as Record<string, any>;
  const accountId = await accountIdFor(tx);
  const amount = tx.total_amount;
  const type = tx.transaction_type as OutwardType;

  // Day 81: the reversal row and the compensating credit are ONE database transaction (post_reversal_credit), exactly like every other reversal writer. The database validates the original (an outward payment that is not
  // successful, with a real customer debit on the credited account), that the account is this customer's wallet, takes the original-row lock and refuses (CG043) a reversal already posted through ANY other key family. The key stays
  // outward-reversal-<original> (the one this resolver always used), so a half-done row left by the earlier version (a pending reversal row with or without its credit) is resumed or finished once, never repeated.
  // A lost answer is retried with the SAME key. Any other database answer is definitive: it is recorded on the original for review and the payment is left pending and unknown (never retried blindly, never marked reversed).
  let reversalId: string | null = null; let creditedElsewhere = false;
  try {
    const reversal = await postReversalCreditResilient({
      accountId, originalId: tx.id, userId: tx.initiated_by!, amount, key: atomicKeys.outwardReversal(tx.id),
      description: `Reversal: ${meta.narration ?? meta.description ?? tx.reference ?? type}`,
      metadata: { originalTransactionId: tx.id, reason: "provider_failure_confirmed", resolvedBy: by.source },
    });
    if (reversal.kind === "already_reversed") creditedElsewhere = true; else reversalId = reversal.transactionId;
  } catch (err) {
    if (isDatabaseRefusal(err)) {
      const code = err instanceof AtomicPostingError ? err.atomicCode : null;
      await mergeMetadata(tx.id, { reversalRefused: { code, message: err instanceof Error ? err.message.slice(0, 300) : "refused", at: nowIso(), by: by.source } });
    }
    throw err;
  }

  await ensurePaymentReference(tx, "failed", null);

  let flipped = false;
  try {
    ({ updated: flipped } = await updateTransactionMetadata(tx.id, { providerOutcome: "resolved_failed", providerOutcomeResolvedAt: nowIso(), providerOutcomeResolvedBy: by.source, providerOutcomeResolvedByAdmin: by.actorId, ...(reversalId ? { reversalTransactionId: reversalId } : { reversalAlreadyPostedElsewhere: true }) }, { onlyStatus: "pending", extra: { status: "reversed" } }));
  } catch (flipError) { throw new Error(`Could not close ${tx.id} after its reversal: ${(flipError as Error).message}`); }   // the credit stands (one row, one posting); a retry resumes here
  if (!flipped) return;

  if (typeof meta.reserveId === "string") await releaseSettlementReserve(meta.reserveId, "provider_transfer_failed");

  if (creditedElsewhere) return;   // that path emitted its own events
  if (type === "withdrawal") {
    const ev = await emitEvent({
      eventType: "withdrawal_reversed", aggregateId: tx.initiated_by!, aggregateType: "user",
      payload: { transactionId: tx.id, reversalId, amount, reason: "provider_failure_confirmed" }, amount, transactionId: tx.id, source: "wallet",
    });
    // Stage 3 / Phase 3: A confirmed provider failure (reason provider_failure_confirmed). Not member behaviour (settled decision 2), so no behavioural signal is emitted here; the event and outcome are still recorded.
    await recordOutcome({ transactionId: tx.id, eventId: ev.id, operationType: "withdrawal", product: "daily_utilities", status: "reversed", amount, happyPath: false, frictionType: "reversal", resolvedBy: by.actorId });
  } else {
    await emitEvent({
      eventType: "utility_reversed", aggregateId: tx.initiated_by!, aggregateType: "user",
      payload: { biller_name: String(meta.billerLabel ?? type) }, amount, transactionId: tx.id, initiatedBy: tx.initiated_by!, source: "utilities",
    }).catch(err => console.error("[EVENTS] utility_reversed failed:", (err as Error).message));
    await recordOutcome({ transactionId: tx.id, operationType: type, product: "daily_utilities", status: "reversed", amount, happyPath: false, frictionType: "reversal", resolvedBy: by.actorId });
    if (typeof meta.scheduled_payment_id === "string") {
      await supabase.from("scheduled_payments").update({ status: "failed", failure_reason: "Provider confirmed the payment failed; your wallet was refunded", executed_at: nowIso() }).eq("id", meta.scheduled_payment_id);
    }
  }
}

// ── 4. Verify with the provider, then resolve (used by the poller and by operators) ──────────

export type VerifiedResolution =
  | ResolveResult
  | { result: "still_unknown"; detail: string };

/** Asks the provider (the only authority), and acts only on a definite answer. Anything else leaves the payment as it is. */
export async function verifyAndResolve(tx: Tx, source: ResolveSource, actorId?: string | null): Promise<VerifiedResolution> {
  const meta = (tx.metadata ?? {}) as Record<string, unknown>;
  const ref = String(meta.providerReference ?? tx.reference ?? "");
  let answer;
  try {
    answer = await paymentProvider.checkStatus(ref);
  } catch (err) {
    return { result: "still_unknown", detail: `status check failed: ${err instanceof Error ? err.message : "error"}` };
  }
  const verdict = classifyProviderResult(answer as ProviderLike);
  if (verdict.kind === "unknown") return { result: "still_unknown", detail: `provider says ${answer.status}` };
  return resolveOutwardPayment({
    transactionId: tx.id, verdict: verdict.kind === "success" ? "success" : "failed", source, actorId,
    providerReference: answer.providerReference || null,
  });
}

// ── 5. The scheduled resolver ─────────────────────────────────────────────────────

export type ResolutionRun = { success: boolean; errors: string[]; checked: number; completed: number; reversed: number; escalated: number; wentDormant?: number };

/** What to write after an unanswered check: the next time it is due, or DORMANT once the horizon has passed. Pure, so it is tested directly. */
export function nextAutomatedCheck(meta: Record<string, unknown>, now: Date): { providerOutcomeChecks: number; providerOutcomeNextCheckAt: string; providerOutcomeAutomatedChecks: "active" | "dormant"; dormant: boolean } {
  const checks = Number(meta.providerOutcomeChecks ?? 0) + 1;
  const since = new Date(String(meta.providerOutcomeUnknownSince ?? "")).getTime();
  const age = Number.isFinite(since) ? now.getTime() - since : 0;
  if (age >= AUTOMATED_CHECK_HORIZON_MS) return { providerOutcomeChecks: checks, providerOutcomeNextCheckAt: DORMANT_NEXT_CHECK, providerOutcomeAutomatedChecks: "dormant", dormant: true };
  const backoff = Math.min(AUTOMATED_CHECK_MAX_BACKOFF_MS, AUTOMATED_CHECK_MIN_BACKOFF_MS * 2 ** Math.min(checks - 1, 20));
  return { providerOutcomeChecks: checks, providerOutcomeNextCheckAt: new Date(now.getTime() + backoff).toISOString(), providerOutcomeAutomatedChecks: "active", dormant: false };
}

export async function runOutwardPaymentResolution(): Promise<ResolutionRun> {
  const run: ResolutionRun = { success: true, errors: [], checked: 0, completed: 0, reversed: 0, escalated: 0, wentDormant: 0 };
  // F-C1: first give a debited purchase whose process died before its provider result was recorded an honest state (see lib/interruptedUtilityRecovery.ts), so the loop below settles it.
  const interrupted = await recoverInterruptedUtilityPayments();
  run.errors.push(...interrupted.errors);
  try { await retryUncollectedOutwardFees(); } catch (e) { run.errors.push(`fee retry: ${(e as Error).message}`); }   // OFF unless OUTWARD_FEE_RETRY_ENABLED=true (founder decision)
  const now = new Date();
  // ONLY rows that are DUE. A row with no schedule yet is due; a row checked recently is pushed into the future; a dormant row is parked at DORMANT_NEXT_CHECK. This is what stops a pile of old
  // unanswered rows from filling the 200-row batch every run (the same shape as the R-3 and recovery-starvation defects) and from being polled every two minutes for ever.
  const { data, error } = await supabase
    .from("transactions")
    .select("id, status, transaction_type, total_amount, initiated_by, reference, metadata, updated_at")
    .eq("status", "pending")
    .in("transaction_type", [...OUTWARD_TYPES])
    .contains("metadata", { providerOutcome: "unknown" })
    .or(`metadata->>providerOutcomeNextCheckAt.is.null,metadata->>providerOutcomeNextCheckAt.lte.${now.toISOString()}`)
    .order("created_at", { ascending: true })
    .limit(200);
  if (error) return { ...run, success: false, errors: [error.message] };

  for (const tx of (data ?? []) as Tx[]) {
    run.checked += 1;
    try {
      const out = await verifyAndResolve(tx, "poller");
      if (out.result === "completed") run.completed += 1;
      else if (out.result === "reversed") run.reversed += 1;
      else if (out.result === "held_for_review") { await scheduleNextCheck(tx, out.detail, now); }   // F-OW-1: flagged for a person; back off like any unanswered check
      else if (out.result === "still_unknown") {
        if (await maybeEscalate(tx, out.detail)) run.escalated += 1;
        if (await scheduleNextCheck(tx, out.detail, now)) run.wentDormant = (run.wentDormant ?? 0) + 1;
      }
    } catch (err) {
      run.errors.push(`${tx.id}: ${(err as Error).message}`);
      await scheduleNextCheck(tx, `check failed: ${(err as Error).message}`.slice(0, 200), now).catch(() => false);   // a row that keeps failing must not hold a batch slot every run
    }
  }
  run.success = run.errors.length === 0;
  return run;
}

/** Writes the back-off (or dormancy) after an unanswered check. Returns true when the payment just went dormant. Changes no money and no status. */
async function scheduleNextCheck(tx: Tx, detail: string, now: Date): Promise<boolean> {
  const { data } = await supabase.from("transactions").select("status, metadata").eq("id", tx.id).maybeSingle();
  if (!data || data.status !== "pending") return false;
  const meta = (data.metadata ?? {}) as Record<string, unknown>;
  const next = nextAutomatedCheck(meta, now);
  const wasDormant = meta.providerOutcomeAutomatedChecks === "dormant";
  await mergeMetadata(tx.id, { providerOutcomeChecks: next.providerOutcomeChecks, providerOutcomeNextCheckAt: next.providerOutcomeNextCheckAt, providerOutcomeAutomatedChecks: next.providerOutcomeAutomatedChecks, providerOutcomeLastCheck: detail.slice(0, 200), ...(next.dormant && !wasDormant ? { providerOutcomeDormantSince: now.toISOString() } : {}) });
  if (next.dormant && !wasDormant) {
    // the ONE moment automated recovery gives up asking is itself recorded: this is a handover to people, not an ending.
    await writeAuditLog({ action: "outward_payment_automated_checks_dormant", entityId: tx.id, entityType: "transaction", metadata: { amount: tx.total_amount, checks: next.providerOutcomeChecks, detail: detail.slice(0, 200), stillPendingAndDebited: true } });
    ingestSystemEvent({ event_type: "outward_payment_dormant_awaiting_evidence", source_layer: 5, source_table: "transactions", entity_type: "transaction", entity_id: tx.id, severity: "high", metadata: { operationType: tx.transaction_type, amount: tx.total_amount } })
      .catch(err => console.error("[SYSTEM_INTELLIGENCE] outward_payment_dormant_awaiting_evidence failed:", (err as Error).message));
    return true;
  }
  return false;
}

/** Past ESCALATION_AFTER_MS still unverified: tell operations, once. Never reverses, never retries the payment. */
async function maybeEscalate(tx: Tx, detail: string): Promise<boolean> {
  const meta = (tx.metadata ?? {}) as Record<string, unknown>;
  if (meta.providerOutcomeEscalatedAt) { if (!meta.customerDelayNotifiedAt) await notifyCustomerOfDelay(tx); return false; }   // already escalated: only a delay message whose event could not be recorded is retried (it self-guards: exclusive claim, eligibility)
  const since = new Date(String(meta.providerOutcomeUnknownSince ?? "")).getTime();
  if (!Number.isFinite(since) || Date.now() - since < ESCALATION_AFTER_MS) return false;

  // Day 104: the escalation is an EXCLUSIVE claim (two pollers could both pass the read above). Only the caller that wins the write records the outcome, the event and the audit row, and may notify the customer.
  const claim = await updateTransactionMetadata(tx.id, { providerOutcomeEscalatedAt: nowIso(), providerOutcomeLastCheck: detail }, { onlyStatus: "pending", ifAbsent: ["providerOutcomeEscalatedAt"] });
  if (!claim.updated) return false;
  await recordOutcome({
    transactionId: tx.id, operationType: tx.transaction_type as OperationType, product: "daily_utilities", status: "pending_review", amount: tx.total_amount,
    happyPath: false, frictionType: "manual_review", requiresManualReview: true, manualReviewReason: "provider_outcome_unverified",
  });
  ingestSystemEvent({
    event_type: "outward_payment_unverified_escalated", source_layer: 5, source_table: "transactions", entity_type: "transaction", entity_id: tx.id,
    severity: "high", metadata: { operationType: tx.transaction_type, amount: tx.total_amount, detail },
  }).catch(err => console.error("[SYSTEM_INTELLIGENCE] outward_payment_unverified_escalated failed:", (err as Error).message));
  await writeAuditLog({ action: "outward_payment_unverified_escalated", entityId: tx.id, entityType: "transaction", metadata: { detail, amount: tx.total_amount } });
  await notifyCustomerOfDelay(tx);
  return true;
}

/**
 * DR-TL4 (Day 104): at the 30-minute escalation an UNRESOLVED airtime, data or bill payment tells the customer, once, that it is taking a little longer (existing frozen template MM-13: "... we are on it, and your money is safe").
 * Withdrawals are NOT notified (MM-08 promises an update within the hour, which the poller cannot guarantee). The event is a dedicated, accurately named event type (outward_payment_delayed); it is never one of the "completed", "reversed" or "held for risk" names.
 * Safety rules, all enforced here: only a payment that is still pending with an unknown outcome; never when the refund credit is already posted or the success-after-reversal contradiction is flagged (the money is back or a person is deciding: "taking longer" would be false);
 * deduplicated BEFORE emission by an exclusive claim (customerDelayNotifiedAt); if the event could not be recorded the claim is released so the next poll can try again (nothing was sent), and a duplicate is never possible.
 */
async function notifyCustomerOfDelay(tx: Tx): Promise<boolean> {
  const type = tx.transaction_type;
  if (type !== "airtime" && type !== "data" && type !== "bill") return false;
  if (!tx.initiated_by) return false;
  if (await reversalCreditPosted(tx.id)) return false;
  const claim = await updateTransactionMetadata(tx.id, { customerDelayNotifiedAt: nowIso() }, { onlyStatus: "pending", ifAbsent: ["customerDelayNotifiedAt", "successAfterReversal"] });
  if (!claim.updated) return false;
  const meta = (tx.metadata ?? {}) as Record<string, unknown>;
  const label = String(meta.billerLabel ?? (type === "bill" ? "your biller" : `${meta.network ?? ""} ${type}`.trim()));
  let ev: { id: string | null };
  try {
    ev = await emitEvent({ eventType: "outward_payment_delayed", aggregateId: tx.initiated_by, aggregateType: "user", payload: { transactionId: tx.id, utilityType: type, biller_name: label, reason: "provider_outcome_unverified" }, amount: tx.total_amount, transactionId: tx.id, source: "utilities" });
  } catch (err) { ev = { id: null }; console.error("[OUTWARD] delay event failed:", (err as Error).message); }
  if (!ev.id) { await updateTransactionMetadata(tx.id, { customerDelayNotifiedAt: null }, { onlyStatus: "pending" }).catch(() => undefined); return false; }   // nothing was recorded or sent: release the claim
  return true;
}

// ── 6. Operations ────────────────────────────────────────────────────────────────

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Search term for the unresolved list: matches the CHiUBA reference or provider reference (partial, any age), a payment id, the customer (user id), or the customer's wallet account (account id or number).
 * Read-only. The term is cleaned here as well as in the route, because it is placed into a filter expression.
 */
async function unresolvedSearchFilter(raw: string): Promise<{ or: string } | { none: true }> {
  const term = raw.replace(/[,()%\*"'`;:]/g, " ").replace(/\s+/g, " ").trim().slice(0, 64);
  if (!term) return { or: "" };
  const parts = [`reference.ilike.%${term}%`, `metadata->>providerReference.ilike.%${term}%`];
  if (UUID_RE.test(term)) {
    parts.push(`id.eq.${term}`, `initiated_by.eq.${term}`);
    const { data: accts } = await supabase.from("accounts").select("owner_id").eq("id", term).limit(5);
    for (const a of accts ?? []) if (a.owner_id) parts.push(`initiated_by.eq.${a.owner_id}`);
  } else if (/^\d{6,14}$/.test(term)) {
    // an account number need not be unique across account types, so take every owner it names
    const { data: accts } = await supabase.from("accounts").select("owner_id").eq("account_number", term).limit(20);
    for (const a of new Set((accts ?? []).map(x => x.owner_id).filter(Boolean))) parts.push(`initiated_by.eq.${a}`);
  }
  return { or: parts.join(",") };
}

export async function listUnresolvedOutwardPayments(limit = 100, offset = 0, search = "") {
  // No age limit anywhere: an unresolved payment stays listed until a properly evidenced terminal resolution.
  const f = await unresolvedSearchFilter(search);
  if ("none" in f) return [];
  let query = supabase
    .from("transactions")
    .select("id, transaction_type, total_amount, reference, initiated_by, created_at, updated_at, metadata")
    .eq("status", "pending")
    .in("transaction_type", [...OUTWARD_TYPES])
    .contains("metadata", { providerOutcome: "unknown" })
    .order("created_at", { ascending: true })
    .order("id", { ascending: true })
    .range(offset, offset + limit - 1);
  if (f.or) query = query.or(f.or);
  const { data, error } = await query;
  if (error) throw new Error(error.message);
  return (data ?? []).map(t => {
    const m = (t.metadata ?? {}) as Record<string, unknown>;
    const unknownSince = (m.providerOutcomeUnknownSince as string | undefined) ?? null;
    const evidence = Array.isArray(m.operatorEvidence) ? (m.operatorEvidence as Array<Record<string, unknown>>) : [];
    return {
      id: t.id, type: t.transaction_type, amount: t.total_amount, reference: t.reference, userId: t.initiated_by, createdAt: t.created_at,
      unknownSince, ageDays: Math.floor((Date.now() - new Date(String(unknownSince ?? t.created_at)).getTime()) / 86_400_000), reason: m.providerOutcomeReason ?? null, providerReference: m.providerReference ?? null,
      escalatedAt: m.providerOutcomeEscalatedAt ?? null, lastCheck: m.providerOutcomeLastCheck ?? null, successAfterReversal: m.successAfterReversal ?? null,   // F-OW-1: the provider reported success after the customer was already refunded: shown to operators, decided by a person
      automatedChecks: m.providerOutcomeAutomatedChecks === "dormant" ? "dormant (awaiting human evidence)" : "active", checksMade: Number(m.providerOutcomeChecks ?? 0), nextCheckAt: m.providerOutcomeNextCheckAt === DORMANT_NEXT_CHECK ? null : (m.providerOutcomeNextCheckAt ?? null),
      operatorEvidence: evidence.map(e => ({ id: e.id, outcome: e.outcome, source: e.source, reference: e.reference, note: e.note, attachedBy: e.attachedBy, attachedAt: e.attachedAt })),
    };
  });
}

/**
 * The operations action. An operator cannot choose the outcome: the provider's own status decides it, so an
 * operator can neither complete a payment the provider says failed nor reverse one it says succeeded.
 * If the provider still has no definite answer, nothing happens. Safe to click twice (claim + keyed rows).
 */
export async function resolveOutwardPaymentByOperator(p: { transactionId: string; actorId: string; reason: string }): Promise<VerifiedResolution> {
  const tx = await loadTx(p.transactionId);
  if (!tx || !isOutwardPaymentType(tx.transaction_type)) return { result: "not_applicable", detail: "not an outward payment" };
  if (tx.status !== "pending") return { result: "already_resolved" };
  if ((tx.metadata ?? {}).providerOutcome !== "unknown") return { result: "not_applicable", detail: "no unresolved provider outcome" };
  const out = await verifyAndResolve(tx, "ops", p.actorId);
  await writeAuditLog({ action: "outward_payment_operator_resolution", userId: p.actorId, entityId: tx.id, entityType: "transaction", metadata: { result: out.result, reason: p.reason, amount: tx.total_amount } });
  return out;
}


// ── 7. Human-authorised resolution from verified evidence (2026-11-12) ───────────────────────────────────────────────────────────────────────────────
// When the provider can no longer answer a status query (an old payment, a purged record), a payment must not stay uncertain for ever, and it must never be settled on a guess. A PERSON attaches the
// evidence (a provider statement line, the provider's written confirmation, a bank statement); a DIFFERENT authorised person approves the resolution from it. Rules that cannot be bypassed here:
//   * the provider's own DEFINITE answer, if it can still give one, always decides; evidence that contradicts it refuses and changes nothing;
//   * attaching evidence changes no status and moves no money; resolving uses the same claim, the same keyed reversal and fee as every other path (so it can happen at most once);
//   * both acts write a REQUIRED audit record first: if the audit trail is unavailable, nothing happens;
//   * the attacher and the approver must be different people.
export const EVIDENCE_SOURCES = ["provider_statement", "provider_written_confirmation", "bank_statement"] as const;
export type EvidenceSource = (typeof EVIDENCE_SOURCES)[number];
export type OperatorEvidence = { id: string; outcome: "provider_paid" | "provider_not_paid"; source: EvidenceSource; reference: string; note: string; attachedBy: string; attachedAt: string };

export async function attachOperatorEvidence(p: { transactionId: string; actorId: string; outcome: "provider_paid" | "provider_not_paid"; source: string; reference: string; note: string }):
  Promise<{ ok: true; evidenceId: string } | { ok: false; reason: string }> {
  if (!(EVIDENCE_SOURCES as readonly string[]).includes(p.source)) return { ok: false, reason: `source must be one of: ${EVIDENCE_SOURCES.join(", ")}` };
  if (p.outcome !== "provider_paid" && p.outcome !== "provider_not_paid") return { ok: false, reason: "outcome must be provider_paid or provider_not_paid" };
  const reference = (p.reference ?? "").trim(), note = (p.note ?? "").trim();
  if (reference.length < 6) return { ok: false, reason: "an evidence reference (statement line, ticket or document id) of at least 6 characters is required" };
  if (note.length < 10) return { ok: false, reason: "a note explaining what the evidence shows (at least 10 characters) is required" };
  const tx = await loadTx(p.transactionId);
  if (!tx || !isOutwardPaymentType(tx.transaction_type)) return { ok: false, reason: "not an outward payment" };
  if (tx.status !== "pending") return { ok: false, reason: "this payment is already settled" };
  if ((tx.metadata ?? {}).providerOutcome !== "unknown") return { ok: false, reason: "this payment has no unresolved provider outcome" };

  const evidence: OperatorEvidence = { id: uuidv4(), outcome: p.outcome, source: p.source as EvidenceSource, reference: reference.slice(0, 200), note: note.slice(0, 1000), attachedBy: p.actorId, attachedAt: nowIso() };
  // the audit record comes FIRST and is REQUIRED: if it cannot be written, the evidence is not attached (throws AuditUnavailableError to the caller)
  await recordAudit({ action: "outward_payment_evidence_attached", outcome: "succeeded", reason: `${evidence.source}:${evidence.outcome}`, transactionId: tx.id, entityType: "transaction", entityId: tx.id, actorId: p.actorId, metadata: { evidenceId: evidence.id, outcome: evidence.outcome, source: evidence.source, reference: evidence.reference, note: evidence.note, amount: tx.total_amount } }, { required: true });
  for (let attempt = 0; attempt < 3; attempt++) {
    const { data: row } = await supabase.from("transactions").select("status, updated_at, metadata").eq("id", tx.id).maybeSingle();
    if (!row || row.status !== "pending") return { ok: false, reason: "this payment was settled while the evidence was being attached" };
    const meta = (row.metadata ?? {}) as Record<string, unknown>;
    const existing = Array.isArray(meta.operatorEvidence) ? (meta.operatorEvidence as OperatorEvidence[]) : [];
    const { data: won } = await supabase.from("transactions").update({ updated_at: nowIso(), metadata: { ...meta, operatorEvidence: [...existing, evidence] } }).eq("id", tx.id).eq("status", "pending").eq("updated_at", row.updated_at as string).select("id");
    if (won && won.length === 1) return { ok: true, evidenceId: evidence.id };
  }
  return { ok: false, reason: "the payment was being updated by something else; try again" };
}

export type EvidenceResolution = VerifiedResolution | { result: "refused"; detail: string };

export async function resolveWithOperatorEvidence(p: { transactionId: string; actorId: string; evidenceId: string; reason: string }): Promise<EvidenceResolution> {
  const reason = (p.reason ?? "").trim();
  if (reason.length < 10) return { result: "refused", detail: "a reason of at least 10 characters is required" };
  const tx = await loadTx(p.transactionId);
  if (!tx || !isOutwardPaymentType(tx.transaction_type)) return { result: "not_applicable", detail: "not an outward payment" };
  if (tx.status !== "pending") return { result: "already_resolved" };
  const meta = (tx.metadata ?? {}) as Record<string, unknown>;
  if (meta.providerOutcome !== "unknown") return { result: "not_applicable", detail: "no unresolved provider outcome" };
  const evidence = (Array.isArray(meta.operatorEvidence) ? (meta.operatorEvidence as OperatorEvidence[]) : []).find(e => e.id === p.evidenceId);
  if (!evidence) return { result: "refused", detail: "that evidence is not attached to this payment" };
  if (evidence.attachedBy === p.actorId) return { result: "refused", detail: "a second authorised person must approve: the person who attached the evidence cannot also resolve the payment" };

  // The provider decides if it still can. Ask it first; evidence never overrides a definite provider answer.
  let providerKind: "success" | "failed" | "unknown" = "unknown"; let providerRef: string | null = null; let providerDetail = "the provider gave no definite answer";
  try {
    const answer = await paymentProvider.checkStatus(String(meta.providerReference ?? tx.reference ?? ""));
    const verdict = classifyProviderResult(answer as ProviderLike);
    providerKind = verdict.kind; providerRef = answer.providerReference || null; providerDetail = `provider says ${answer.status}`;
  } catch (err) { providerDetail = `status check failed: ${err instanceof Error ? err.message : "error"}`; }

  const evidenceVerdict = evidence.outcome === "provider_paid" ? "success" : "failed";
  if (providerKind !== "unknown" && providerKind !== evidenceVerdict) {
    await recordAudit({ action: "outward_payment_evidence_contradicts_provider", outcome: "failed", reason: `provider:${providerKind} evidence:${evidenceVerdict}`, transactionId: tx.id, entityType: "transaction", entityId: tx.id, actorId: p.actorId, metadata: { evidenceId: evidence.id, providerDetail, amount: tx.total_amount } }, { required: true });
    return { result: "refused", detail: `the provider's own answer (${providerKind}) contradicts the attached evidence (${evidenceVerdict}). Nothing was changed. Escalate to the provider.` };
  }
  // a REQUIRED audit record of the decision, written BEFORE any money moves
  await recordAudit({ action: "outward_payment_resolved_with_evidence", outcome: "succeeded", reason: `${evidence.source}:${evidence.outcome}`, transactionId: tx.id, entityType: "transaction", entityId: tx.id, actorId: p.actorId, metadata: { evidenceId: evidence.id, evidenceReference: evidence.reference, evidenceSource: evidence.source, attachedBy: evidence.attachedBy, approvedBy: p.actorId, providerCheck: providerDetail, decision: evidenceVerdict, reason, amount: tx.total_amount } }, { required: true });
  const res = await resolveOutwardPayment({ transactionId: tx.id, verdict: evidenceVerdict, source: "ops", providerReference: providerRef ?? (evidence.outcome === "provider_paid" ? evidence.reference : null), actorId: p.actorId });
  return res;
}
