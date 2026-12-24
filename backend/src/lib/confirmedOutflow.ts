// Founder decisions (11 December 2026): a payment that REMAINS `reversed` (Day-100 policy) but whose verified provider confirmation proves the funds actually left must COUNT toward the daily outflow limit and the new-device outflow cap, against the DATE THE MONEY ACTUALLY LEFT.
// It stays reversed and flagged for a person: nothing here changes a status, posts a ledger movement, debits anyone or touches an idempotency key. READ-ONLY counting helpers.
//
// THE EVIDENCE (metadata.successAfterReversal, written by lib/outwardPayments.ts; nothing else counts). Two writers, one meaning, "a VERIFIED PROVIDER success arrived for a payment whose reversal credit was already posted":
//   * flagSuccessOnReversedPayment: the payment was already `reversed`; written by the verified webhook (source "webhook"); includes transactionStatus "reversed", confirmedAt and confirmedAtSource.
//   * holdSuccessAfterReversal: the payment was still `pending`; written when a success verdict arrived from the poller (provider status check, source "poller") or the verified webhook (source "webhook") or an operator's evidence ruling (source "ops"). It stays pending (and is counted as pending) until a later definite verdict closes it as reversed.
// Only a flag whose source is "webhook" or "poller" (a verdict that came from the provider itself) counts. An "ops" flag, a flag with no or an unknown source, or any malformed flag is AMBIGUOUS and never counts. A held payment that later becomes reversed therefore keeps counting (it is a different status, so never counted twice).
// WHEN THE MONEY LEFT: confirmedAt (a validated provider timestamp if one was supplied, otherwise the moment the verified confirmation was received and durably recorded), else detectedAt (the same moment, written by both writers). Never a customer-supplied value; the payment's own creation time is preserved and not used.
// A candidate time is valid only if it parses, is not more than 5 minutes in the future, and is not before the payment was created; an invalid confirmedAt falls back to detectedAt; if neither is valid the flag is ambiguous and does not count.
// RETURN: lib/outwardPayments.ts recordConfirmedOutflowReturned() adds a SEPARATE metadata.outflowReturned record; the original evidence is never edited. A payment with outflowReturned stops counting. (No route or operator can call it yet: see docs.)
import { supabase } from "./supabase";

export const OUTFLOW_COUNTED_STATUSES = ["pending", "processing", "success"] as const;
/** Sources that mean the PROVIDER said success (not a person). */
export const VERIFIED_PROVIDER_SOURCES = ["webhook", "poller"] as const;
/**
 * HOW THE READ IS BOUNDED (W29): by when the payment was LAST WRITTEN, not by when it was created. A payment created months ago can be confirmed today, so its creation date proves nothing about when the money left. The flag is written by a compare-and-set that sets updated_at to the moment of
 * confirmation, and every later write (updateTransactionMetadata moves updated_at strictly forward) can only increase it, so updated_at >= detectedAt always holds for application-written rows. A row whose money left inside a window therefore has updated_at >= window start - margin. The margin covers a
 * provider timestamp that is allowed to be up to 5 minutes ahead of the receipt time. The prefilter is a SUPERSET; the exact rule (confirmedAt else detectedAt, validated) is applied in code. Mirrored by the SQL. A writer who back-dates updated_at (a column service_role may write) could hide an outflow: the same class as editing the flag.
 */
export const CONFIRMED_OUTFLOW_UPDATED_AT_MARGIN_MS = 10 * 60_000;
const FUTURE_SKEW_MS = 5 * 60_000;

type Meta = Record<string, unknown>;
const asMeta = (m: unknown): Meta => (m && typeof m === "object" && !Array.isArray(m) ? (m as Meta) : {});
type Row = { status?: string | null; metadata?: unknown; created_at?: string | null };

/** True only for a reversed payment carrying the verified-provider-success flag and no return record. */
export function isConfirmedReversedOutflow(row: Row): boolean {
  if (row.status !== "reversed") return false;
  const meta = asMeta(row.metadata);
  if ("outflowReturned" in meta) return false;
  const flag = asMeta(meta.successAfterReversal);
  return (VERIFIED_PROVIDER_SOURCES as readonly string[]).includes(String(flag.source ?? ""));
}

/** A time is valid if it parses, is not in the future (beyond a small skew) and is not before the payment was created. Returns epoch ms or null. */
export function validConfirmationTime(value: unknown, createdAt: string | null | undefined, now: number = Date.now()): number | null {
  if (typeof value !== "string" || !value) return null;
  const t = Date.parse(value);
  if (Number.isNaN(t) || t > now + FUTURE_SKEW_MS) return null;
  const created = createdAt ? Date.parse(createdAt) : NaN;
  if (!Number.isNaN(created) && t < created) return null;
  return t;
}

/** The moment the money is treated as having left: confirmedAt, else detectedAt; null if neither is valid (the flag is then ambiguous and does not count). */
export function confirmedOutflowTime(row: Row, now: number = Date.now()): number | null {
  const flag = asMeta(asMeta(row.metadata).successAfterReversal);
  return validConfirmationTime(flag.confirmedAt, row.created_at, now) ?? validConfirmationTime(flag.detectedAt, row.created_at, now);
}

/** Chooses what to RECORD at confirmation time: a provider timestamp only if it is valid, otherwise the moment of receipt. Never takes anything from a customer. */
export function chooseConfirmedAt(p: { providerTimestamp?: string | null; receivedAt: string; paymentCreatedAt?: string | null; now?: number }): { confirmedAt: string; confirmedAtSource: "provider" | "received" } {
  const t = validConfirmationTime(p.providerTimestamp ?? null, p.paymentCreatedAt, p.now);
  return t === null ? { confirmedAt: p.receivedAt, confirmedAtSource: "received" } : { confirmedAt: new Date(t).toISOString(), confirmedAtSource: "provider" };
}

/** Amount of the customer's confirmed-but-reversed outflows of the given types whose money left at or after `sinceIso`. Throws on a read error (never reads as zero). */
export async function sumConfirmedReversedOutflow(userId: string, types: readonly string[], sinceIso: string, now: number = Date.now()): Promise<number> {
  const prefilter = new Date(Date.parse(sinceIso) - CONFIRMED_OUTFLOW_UPDATED_AT_MARGIN_MS).toISOString();
  const { data, error } = await supabase
    .from("transactions")
    .select("total_amount, metadata, status, created_at, updated_at")
    .eq("initiated_by", userId)
    .eq("status", "reversed")
    .in("transaction_type", [...types])
    .gte("updated_at", prefilter);
  if (error) throw new Error(`confirmed outflow lookup failed: ${error.message}`);
  const since = Date.parse(sinceIso);
  return (data ?? []).filter(isConfirmedReversedOutflow).reduce((sum, t) => {
    const at = confirmedOutflowTime(t, now);
    return at !== null && at >= since ? sum + Number(t.total_amount ?? 0) : sum;
  }, 0);
}

/** The next updated_at for a compare-and-set: never equal to the previous value (two writers in the same millisecond must not both win), never earlier than now. Same rule as updateTransactionMetadata. */
export function nextUpdatedAt(previous: string | null | undefined, now: number = Date.now()): string {
  const prev = previous ? Date.parse(previous) : NaN;
  return new Date(Math.max(now, Number.isFinite(prev) ? prev + 1 : 0)).toISOString();
}
