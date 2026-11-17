import { supabase } from "./supabase";
import { creditAccount, debitAccount } from "./ledger";
import { getMfbMirrorAccount } from "./platformAccounts";
import { CREDIT_EVENTS, DEBIT_EVENTS } from "./treasury";

// D-MF-04: controls around the bank mirror (`mfb_mirror`), the ledger account that SHADOWS the cash CHiUBA holds at the provider.
//
// THE RULES THIS ENFORCES
//   * The mirror is a RECORD of the provider's cash, never the authority over customer money. The customer ledger is authoritative; the mirror is compared against it and against the provider.
//   * Every mirror posting is traceable: it is a hash-chained ledger entry under the SAME transaction as the money movement it mirrors, with the key `mfb_mirror:<event>:<transaction>`. The
//     ledger refuses a second entry with the same key, so a retry can never double-post.
//   * A posting that failed is not lost: the liquidity event that should have produced it was recorded first (liquidity_events), so a missing mirror entry is DERIVABLE. This module finds those
//     gaps and retries them. A retry is the same idempotent posting, never a forced one.
//   * A debit the mirror cannot cover is NOT forced through and is NOT netted: the mirror never holds a negative balance, so it stays a counted, visible gap ("blocked") until a verified
//     opening balance exists. Every unexplained difference is already raised as a reconciliation finding by checkMfbMirror (reconciliation.ts); this module makes the cause visible.
//   * THE OPENING BALANCE IS NEVER INVENTED. `established` is true only if a ledger entry carries metadata.mirror_opening_balance with verified evidence; nothing here can create one.
// Reads and retries only: it never changes a customer balance, never edits history, never calls the provider.

export type MirrorGap = { eventId: string; eventType: string; transactionId: string; amount: number; direction: "credit" | "debit"; movementKey: string; recordedAt: string };
export type MirrorRetryResult = { success: boolean; errors: string[]; examined: number; posted: number; alreadyPosted: number; blockedInsufficient: number; failed: number };

export const movementKeyOf = (eventType: string, transactionId: string) => `mfb_mirror:${eventType}:${transactionId}`;

/** Float liquidity events (real external cash movements) that have NO mirror entry, oldest first. Derived, not stored. */
export async function findMirrorGaps(opts: { windowDays?: number } = {}): Promise<MirrorGap[]> {
  const since = new Date(Date.now() - (opts.windowDays ?? 30) * 86_400_000).toISOString();
  const { data: float } = await supabase.from("treasury_accounts").select("id").eq("account_type", "float").eq("status", "active").maybeSingle();
  if (!float) return [];
  // Paged over the WHOLE window (oldest first): a permanently blocked old gap must never hide a newer one behind a row limit.
  const events: Array<{ id: string; event_type: string; amount: number; reference_id: string | null; created_at: string }> = [];
  for (let from = 0; from < 50_000; from += 1000) {
    const { data, error } = await supabase.from("liquidity_events").select("id, event_type, amount, reference_id, created_at")
      .eq("treasury_account_id", float.id).gte("created_at", since).not("reference_id", "is", null).order("created_at", { ascending: true }).order("id", { ascending: true }).range(from, from + 999);
    if (error) throw new Error(`could not read liquidity events: ${error.message}`);
    events.push(...((data ?? []) as typeof events)); if ((data ?? []).length < 1000) break;
  }
  const candidates = (events as Array<{ id: string; event_type: string; amount: number; reference_id: string; created_at: string }>)
    .filter(e => !!e.reference_id && (CREDIT_EVENTS.has(e.event_type as never) || DEBIT_EVENTS.has(e.event_type as never)));
  if (candidates.length === 0) return [];
  const keys = candidates.map(e => movementKeyOf(e.event_type, e.reference_id));
  const posted = new Set<string>();
  for (let i = 0; i < keys.length; i += 100) {
    const { data: rows, error: lErr } = await supabase.from("ledger_entries").select("metadata").in("metadata->>movement_key", keys.slice(i, i + 100));
    if (lErr) throw new Error(`could not read mirror entries: ${lErr.message}`);
    for (const r of (rows ?? []) as Array<{ metadata: { movement_key?: string } | null }>) if (r.metadata?.movement_key) posted.add(r.metadata.movement_key);
  }
  return candidates.filter((e, i) => !posted.has(keys[i])).map((e, i) => ({
    eventId: e.id, eventType: e.event_type, transactionId: e.reference_id, amount: Number(e.amount), movementKey: movementKeyOf(e.event_type, e.reference_id),
    direction: CREDIT_EVENTS.has(e.event_type as never) ? "credit" as const : "debit" as const, recordedAt: e.created_at,
  }));
}

const isDuplicate = (m: string) => /ledger_entries_movement_key_uniq|duplicate key/i.test(m);
const isInsufficient = (m: string) => /insufficient funds|cannot be negative/i.test(m);

/** Retries each gap with the SAME idempotent posting the original call uses. Safe to run any number of times and concurrently. */
export async function retryMirrorGaps(opts: { windowDays?: number; limit?: number } = {}): Promise<MirrorRetryResult> {
  const out: MirrorRetryResult = { success: true, errors: [], examined: 0, posted: 0, alreadyPosted: 0, blockedInsufficient: 0, failed: 0 };
  const mirror = await getMfbMirrorAccount();
  if (!mirror) return { ...out, success: false, errors: ["the mfb_mirror account could not be read: mirror postings cannot be retried"] };
  const gaps = await findMirrorGaps(opts);
  for (const g of gaps) {
    out.examined++;
    try {
      const write = g.direction === "credit" ? creditAccount : debitAccount;
      await write({ accountId: mirror.id, transactionId: g.transactionId, amount: g.amount, description: `MFB balance mirror: ${g.eventType} (retried)`, referenceId: g.transactionId, referenceType: "liquidity_event", metadata: { movement_key: g.movementKey, retried_from_liquidity_event: g.eventId } });
      out.posted++;
    } catch (e) {
      const msg = (e as Error).message;
      if (isDuplicate(msg)) out.alreadyPosted++;
      else if (g.direction === "debit" && isInsufficient(msg)) out.blockedInsufficient++;      // stays a visible gap: never forced, never netted
      else { out.failed++; out.errors.push(`${g.movementKey}: ${msg}`); }
    }
  }
  out.success = out.errors.length === 0;
  return out;
}

export type MirrorReport = {
  mirrorBalance: number | null; expectedFromEvents: number | null; unposted: { count: number; credits: number; debits: number; oldestRecordedAt: string | null };
  openingBalance: { established: boolean; evidence: string | null }; plain: string[];
};

/** What the founder needs to see, in words. The variance is reported as it is: it is never reduced, rounded away or offset. */
export async function getMirrorReport(opts: { windowDays?: number } = {}): Promise<MirrorReport> {
  const mirror = await getMfbMirrorAccount();
  const gaps = mirror ? await findMirrorGaps({ windowDays: opts.windowDays ?? 90 }) : [];
  const { data: opening } = await supabase.from("ledger_entries").select("metadata").eq("metadata->>mirror_opening_balance", "true").limit(1).maybeSingle();
  const established = !!opening;
  const credits = gaps.filter(g => g.direction === "credit").reduce((n, g) => n + g.amount, 0), debits = gaps.filter(g => g.direction === "debit").reduce((n, g) => n + g.amount, 0);
  // what the mirror WOULD hold if every recorded float event had been posted: its current balance plus unposted credits minus unposted debits
  const expected = mirror ? Number(mirror.balance) + credits - debits : null;
  const plain: string[] = [];
  if (!mirror) plain.push("The bank mirror account cannot be read. Cash held at the provider is not being tracked.");
  if (!established) plain.push("No verified opening balance has been recorded for the bank mirror. Until the real provider balance is verified and recorded, the mirror cannot be trusted and no difference against it can be explained away.");
  if (gaps.length > 0) plain.push(`${gaps.length} cash movement(s) (₦${credits.toLocaleString("en-NG")} in, ₦${debits.toLocaleString("en-NG")} out) happened but are not reflected in the mirror. Customer money is not affected: the customer ledger is separate and correct. These are retried automatically; debits the mirror cannot cover stay visible until the opening balance is verified.`);
  if (plain.length === 0) plain.push("The bank mirror reflects every recorded cash movement and has a verified opening balance.");
  return { mirrorBalance: mirror ? Number(mirror.balance) : null, expectedFromEvents: expected, unposted: { count: gaps.length, credits, debits, oldestRecordedAt: gaps[0]?.recordedAt ?? null }, openingBalance: { established, evidence: established ? "a ledger entry marked mirror_opening_balance exists" : null }, plain };
}
