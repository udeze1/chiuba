import { v4 as uuidv4 } from "uuid";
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

type Tx = {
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

export type ResolutionRun = { success: boolean; errors: string[]; checked: number; completed: number; reversed: number; escalated: number };

export async function runOutwardPaymentResolution(): Promise<ResolutionRun> {
  const run: ResolutionRun = { success: true, errors: [], checked: 0, completed: 0, reversed: 0, escalated: 0 };
  const { data, error } = await supabase
    .from("transactions")
    .select("id, status, transaction_type, total_amount, initiated_by, reference, metadata, updated_at")
    .eq("status", "pending")
    .in("transaction_type", [...OUTWARD_TYPES])
    .contains("metadata", { providerOutcome: "unknown" })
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
      }
    } catch (err) {
      run.errors.push(`${tx.id}: ${(err as Error).message}`);
    }
  }
  run.success = run.errors.length === 0;
  return run;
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

export async function listUnresolvedOutwardPayments(limit = 100) {
  const { data, error } = await supabase
    .from("transactions")
    .select("id, transaction_type, total_amount, reference, initiated_by, created_at, updated_at, metadata")
    .eq("status", "pending")
    .in("transaction_type", [...OUTWARD_TYPES])
    .contains("metadata", { providerOutcome: "unknown" })
    .order("created_at", { ascending: true })
    .limit(limit);
  if (error) throw new Error(error.message);
  return (data ?? []).map(t => {
    const m = (t.metadata ?? {}) as Record<string, unknown>;
    return {
      id: t.id, type: t.transaction_type, amount: t.total_amount, reference: t.reference, userId: t.initiated_by, createdAt: t.created_at,
      unknownSince: m.providerOutcomeUnknownSince ?? null, reason: m.providerOutcomeReason ?? null, providerReference: m.providerReference ?? null,
      escalatedAt: m.providerOutcomeEscalatedAt ?? null, lastCheck: m.providerOutcomeLastCheck ?? null,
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
