import { v4 as uuidv4 } from "uuid";
import { recoverInterruptedUtilityPayments } from "./interruptedUtilityRecovery";
import { recordAudit } from "./audit";
import { supabase } from "./supabase";
import { creditAccount, chargePlatformFee } from "./ledger";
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

async function mergeMetadata(transactionId: string, patch: Record<string, unknown>, extra: Record<string, unknown> = {}): Promise<void> {
  const { data } = await supabase.from("transactions").select("metadata").eq("id", transactionId).maybeSingle();
  const merged = { ...((data?.metadata as Record<string, unknown> | null) ?? {}), ...patch };
  await supabase.from("transactions").update({ metadata: merged, updated_at: nowIso(), ...extra }).eq("id", transactionId);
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
  | { result: "busy" | "already_resolved" | "not_applicable"; detail?: string };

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
    await finishSuccess(tx, by, p.providerReference ?? null);
    return { result: "completed" };
  }
  await reverseFailed(tx, by);
  return { result: "reversed" };
}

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
    transaction_type: "fee", status: "pending", total_amount: feeAmount, currency: "NGN", initiated_by: tx.initiated_by,
    idempotency_key: `outward-fee-${tx.id}`, metadata: { originalTransactionId: tx.id, feeRuleId: feeRuleId ?? null, reason: "withdrawal_fee" },
  });
  if (ins.isReplay) feeTxId = ins.transaction.transactionId;
  if (!(await ledgerEntryExists(feeTxId))) {
    await chargePlatformFee({ payerAccountId: accountId, operatingAccountId: operating.id, transactionId: feeTxId, amount: feeAmount, description: `Transfer fee for ${narration}` });
  }
  await supabase.from("transactions").update({ status: "success", updated_at: nowIso() }).eq("id", feeTxId).eq("status", "pending");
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
    catch (feeErr) { console.error("[OUTWARD] fee charge failed after a confirmed withdrawal", { transactionId: tx.id, feeAmount, error: (feeErr as Error).message }); }
  }

  const { data: flipped } = await supabase
    .from("transactions")
    .update({ status: "success", updated_at: nowIso(), metadata: { ...meta, providerOutcome: "resolved_success", providerOutcomeResolvedAt: nowIso(), providerOutcomeResolvedBy: by.source, providerOutcomeResolvedByAdmin: by.actorId } })
    .eq("id", tx.id).eq("status", "pending").select("id");
  if (!flipped || flipped.length === 0) return; // someone else finished it: do not repeat the side effects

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

  // One reversal per original transaction, ever: the key is deterministic, and the ledger is checked before posting.
  let reversalId = uuidv4();
  const ins = await insertIdempotentTransaction({
    id: reversalId, reference: `REV-${Date.now()}-${Math.random().toString(36).substring(2, 8).toUpperCase()}`,
    transaction_type: "reversal", status: "pending", total_amount: amount, currency: "NGN", initiated_by: tx.initiated_by,
    idempotency_key: `outward-reversal-${tx.id}`, metadata: { originalTransactionId: tx.id, reason: "provider_failure_confirmed", resolvedBy: by.source },
  });
  if (ins.isReplay) reversalId = ins.transaction.transactionId;
  if (!(await ledgerEntryExists(reversalId))) {
    await creditAccount({
      accountId, transactionId: reversalId, amount, description: `Reversal: ${meta.narration ?? meta.description ?? tx.reference ?? type}`,
      referenceId: tx.id, referenceType: "reversal", metadata: { originalTransactionId: tx.id, reason: "provider_failure_confirmed" },
    });
  }
  await supabase.from("transactions").update({ status: "success", updated_at: nowIso() }).eq("id", reversalId).eq("status", "pending");

  await ensurePaymentReference(tx, "failed", null);

  const { data: flipped } = await supabase
    .from("transactions")
    .update({ status: "reversed", updated_at: nowIso(), metadata: { ...meta, providerOutcome: "resolved_failed", providerOutcomeResolvedAt: nowIso(), providerOutcomeResolvedBy: by.source, providerOutcomeResolvedByAdmin: by.actorId, reversalTransactionId: reversalId } })
    .eq("id", tx.id).eq("status", "pending").select("id");
  if (!flipped || flipped.length === 0) return;

  if (typeof meta.reserveId === "string") await releaseSettlementReserve(meta.reserveId, "provider_transfer_failed");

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
  if (meta.providerOutcomeEscalatedAt) return false;
  const since = new Date(String(meta.providerOutcomeUnknownSince ?? "")).getTime();
  if (!Number.isFinite(since) || Date.now() - since < ESCALATION_AFTER_MS) return false;

  await mergeMetadata(tx.id, { providerOutcomeEscalatedAt: nowIso(), providerOutcomeLastCheck: detail });
  await recordOutcome({
    transactionId: tx.id, operationType: tx.transaction_type as OperationType, product: "daily_utilities", status: "pending_review", amount: tx.total_amount,
    happyPath: false, frictionType: "manual_review", requiresManualReview: true, manualReviewReason: "provider_outcome_unverified",
  });
  ingestSystemEvent({
    event_type: "outward_payment_unverified_escalated", source_layer: 5, source_table: "transactions", entity_type: "transaction", entity_id: tx.id,
    severity: "high", metadata: { operationType: tx.transaction_type, amount: tx.total_amount, detail },
  }).catch(err => console.error("[SYSTEM_INTELLIGENCE] outward_payment_unverified_escalated failed:", (err as Error).message));
  await writeAuditLog({ action: "outward_payment_unverified_escalated", entityId: tx.id, entityType: "transaction", metadata: { detail, amount: tx.total_amount } });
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
      escalatedAt: m.providerOutcomeEscalatedAt ?? null, lastCheck: m.providerOutcomeLastCheck ?? null,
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
