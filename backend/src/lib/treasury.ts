import os from "node:os";
import { supabase } from "./supabase";
import { writeAuditLog } from "./compliance";
import { creditAccount, debitAccount } from "./ledger";
import { getMfbMirrorAccount } from "./platformAccounts";
import { ingestSystemEvent } from "./systemIntelligence";
import { alertOpsAdmins } from "./opsAlerts";
import { reportBookkeepingFailure } from "./bookkeeping";

// ── Layer 12 — Treasury & Liquidity Engine ────────────────────────────────────
//
// All 8 Layer 12 tables used:
//   treasury_accounts          — CHiUBA's internal float/reserve/settlement positions
//   liquidity_events           — every event that changes treasury position
//   settlement_reserves        — amounts currently locked (withdrawal pending, payout queued, regulatory)
//   settlement_forecasts       — expected incoming settlements (deposits in transit from VFD)
//   liquidity_health_snapshots — point-in-time health picture (total float, ratio, status)
//   treasury_snapshots         — org-level position snapshots over time
//   liquidity_metrics          — daily aggregated metrics (stress level, ratios)
//   liquidity_intelligence     — generated insights about liquidity drivers

const ORG_ID = process.env.CHIUBA_ORG_ID ?? "chiuba-main";

const STRESS = {
  healthy:  1.5,
  moderate: 1.0,
  stressed: 0.5,
} as const;

// ── Treasury account bootstrap ─────────────────────────────────────────────────
// Ensures the float/reserve/settlement treasury accounts exist. Idempotent.

export async function ensureTreasuryAccounts(): Promise<void> {
  const types = ["float", "reserve", "settlement"] as const;
  for (const accountType of types) {
    const { data: existing } = await supabase
      .from("treasury_accounts")
      .select("id")
      .eq("account_type", accountType)
      .maybeSingle();

    if (!existing) {
      const { error } = await supabase.from("treasury_accounts").insert({
        account_type: accountType,
        balance:      0,
        currency:     "NGN",
        status:       "active",
        provider:     "vfd",
        metadata:     { description: `CHiUBA internal ${accountType} account`, org_id: ORG_ID },
      });
      if (error) console.error(`[TREASURY] Failed to create ${accountType} account:`, error.message);
    }
  }
}

// ── Liquidity event recording ─────────────────────────────────────────────────
// Writes to liquidity_events and updates the treasury_accounts balance.

export type LiquidityEventType =
  | "deposit_received"
  | "withdrawal_processed"
  | "utility_payment_processed"
  | "payout_disbursed"
  | "reversal_credit"
  | "reserve_funded"
  | "reserve_released"
  | "settlement_received"
  | "settlement_sent"
  | "reconciliation_adjust";

// Real external cash movement — credits/debits the target treasury_accounts row.
// deposit_received/withdrawal_processed/utility_payment_processed/reversal_credit
// move the "float" account; reserve_funded/reserve_released move "reserve";
// settlement_received/settlement_sent move "settlement" (see accountType below).
export const CREDIT_EVENTS: ReadonlySet<LiquidityEventType> = new Set([
  "deposit_received", "reversal_credit", "reserve_funded", "settlement_received",
]);
export const DEBIT_EVENTS: ReadonlySet<LiquidityEventType> = new Set([
  "withdrawal_processed", "utility_payment_processed", "reserve_released", "settlement_sent",
]);
// Recorded for audit/observability only — no external cash actually moved, so
// treasury_accounts.balance is left untouched.
//
// payout_disbursed: a group payout is a pool-account → member-wallet
// reallocation, both already inside the accounts CHiUBA custodies — nothing
// left the business. Debiting float for it (as the code did before this
// pass) double-counted the outflow once totalFloat was fixed to include
// group_pool/group_emergency_fund balances (see computePosition()).
//
// reconciliation_adjust: sign is inherently ambiguous (a manual correction
// can go either direction) and this function's signature has no separate
// direction parameter — treating it as neutral avoids guessing a default
// that could be wrong half the time. Not currently called anywhere.
const NEUTRAL_EVENTS: ReadonlySet<LiquidityEventType> = new Set(["payout_disbursed", "reconciliation_adjust"]);

// Adds delta to a treasury_accounts balance without losing a concurrent update. The old code read the balance, added in
// memory and wrote the sum back, so two simultaneous events could both start from the same balance and one would be
// lost. This is a compare-and-set: the write only lands if the balance is still what was read; otherwise it re-reads and
// tries again. (A database-side increment would need a migration; this needs none.) Exported for tests.
export const TREASURY_DELTA_MAX_ATTEMPTS = 25;
export async function applyTreasuryDelta(accountId: string, delta: number): Promise<number> {
  for (let attempt = 1; attempt <= TREASURY_DELTA_MAX_ATTEMPTS; attempt++) {
    const { data: row, error: readError } = await supabase.from("treasury_accounts").select("balance").eq("id", accountId).maybeSingle();
    if (readError || !row) throw new Error(`treasury balance read failed for ${accountId}: ${readError?.message ?? "account not found"}`);
    const next = row.balance + delta;
    const { data: updated, error: writeError } = await supabase
      .from("treasury_accounts")
      .update({ balance: next })
      .eq("id", accountId)
      .eq("balance", row.balance)
      .select("id");
    if (writeError) throw new Error(`treasury balance write failed for ${accountId}: ${writeError.message}`);
    if (updated && updated.length > 0) return next;
    // someone else changed the balance between our read and write: read again
    await new Promise(r => setTimeout(r, Math.floor(Math.random() * 10 * attempt)));
  }
  throw new Error(`treasury balance for ${accountId} kept changing; ${TREASURY_DELTA_MAX_ATTEMPTS} attempts exhausted`);
}

export async function recordLiquidityEvent(params: {
  eventType:      LiquidityEventType;
  amount:         number;
  referenceId?:   string;
  referenceType?: string;
}): Promise<void> {
  const { eventType, amount, referenceId, referenceType } = params;

  const accountType =
    eventType === "reserve_funded" || eventType === "reserve_released"   ? "reserve"
    : eventType === "settlement_received" || eventType === "settlement_sent" ? "settlement"
    : "float";

  const { data: account } = await supabase
    .from("treasury_accounts")
    .select("id, balance")
    .eq("account_type", accountType)
    .eq("status", "active")
    .maybeSingle();

  if (!account) {
    console.error("[TREASURY] No active treasury account for type:", accountType);
    await ensureTreasuryAccounts();
    return;
  }

  // OW-70 counter ownership (Stage 3): the event and the counter move in ONE database transaction through apply_treasury_event, which is
  // the single authoritative counter writer: it moves the counter itself while the phase-2 trigger is absent and leaves it to the trigger
  // once phase 2 is installed, so an event can never be counted twice nor be left without its counter movement. The compare-and-set
  // below (applyTreasuryDelta) remains ONLY for a database that does not carry that function (the pre-OW-90 state), where phase 2 cannot exist.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const atomic = await (supabase as any).rpc("apply_treasury_event", { p_event_type: eventType, p_amount: amount, p_reference_id: referenceId ?? null, p_reference_type: referenceType ?? "transaction", p_reverses_event_id: null });
  const functionMissing = !!atomic.error && (atomic.error.code === "PGRST202" || atomic.error.code === "42883" || /could not find the function|does not exist/i.test(atomic.error.message ?? ""));
  if (atomic.error && !functionMissing) {
    console.error("[TREASURY] apply_treasury_event failed:", atomic.error.message);
    return;
  }

  if (functionMissing) {
    const { error: eventError } = await supabase.from("liquidity_events").insert({
      treasury_account_id: account.id,
      event_type:          eventType,
      amount,
      reference_id:        referenceId  ?? null,
      reference_type:      referenceType ?? "transaction",
      status:              "recorded",
    });

    if (eventError) {
      console.error("[TREASURY] liquidity_events insert failed:", eventError.message);
      return;
    }
  }

  if (NEUTRAL_EVENTS.has(eventType)) return; // recorded above for audit; no real cash moved

  const isCredit = CREDIT_EVENTS.has(eventType);
  const isDebit  = DEBIT_EVENTS.has(eventType);
  if (!isCredit && !isDebit) return; // unclassified — shouldn't happen, but never guess a direction

  if (functionMissing) await applyTreasuryDelta(account.id, isCredit ? amount : -amount);

  // mfb_mirror — CHiUBA's internal, ledger-backed (hash-chained, immutable)
  // mirror of the real external balance at VFD, for reconciliation only (see
  // docs/archive/ACCOUNT_ARCHITECTURE_AUDIT.md). Only real external cash
  // movement should move it — exactly the same events that move the "float"
  // treasury_accounts row above, so scoped to accountType === "float" only
  // (reserve/settlement are separate, still-unfunded internal concepts, not
  // real external cash). Best-effort: a failure here must never break the
  // real money movement or the treasury_accounts write above, which have
  // already succeeded by this point.
  if (accountType === "float") {
    try {
      // ledger_entries.transaction_id is a real foreign key into
      // transactions — every real triggerLiquidityEvent() call site passes
      // the actual money movement's own transaction id as referenceId
      // (confirmed: webhooks.ts, wallet.ts, utilities.ts, admin.ts all do),
      // so that's what the mirror entry must be posted against — a freshly
      // generated uuid here would violate the FK, since no transactions row
      // exists for it. No referenceId means no real transaction to
      // attribute the mirror movement to, so it's skipped rather than
      // guessed.
      const mirror = referenceId ? await getMfbMirrorAccount() : null;
      if (mirror) {
        const write = isCredit ? creditAccount : debitAccount;
        await write({
          accountId: mirror.id,
          transactionId: referenceId!,
          amount,
          description: `MFB balance mirror: ${eventType}`,
          referenceId: referenceId,
          referenceType: referenceType ?? "liquidity_event",
          // At most one mirror entry per (event type, money transaction): a repeated event (the 2026-08-05 double mirror credit) is refused by the
          // ledger_entries_movement_key_uniq index instead of silently inflating the mirror.
          metadata: { movement_key: `mfb_mirror:${eventType}:${referenceId}` },
        });
      }
    } catch (mirrorErr) {
      if (/ledger_entries_movement_key_uniq|duplicate key/i.test((mirrorErr as Error).message)) {
        console.error("[TREASURY] mfb_mirror: this exact movement is already mirrored; not posted twice", { eventType, referenceId });
        return;
      }
      console.error("[TREASURY] mfb_mirror update failed:", (mirrorErr as Error).message, { eventType, amount });
      // OW-90: a swallowed mirror failure left the shadow balance silently behind the counter. Without the outbox there is no row to hold it, so it is at least reported as a durable high-severity system event.
      reportBookkeepingFailure({ operation: "treasury.mirror_post_failed_legacy", moneyMoved: "unknown", next: "needs_reconciliation", detail: `${eventType} ${amount}: ${(mirrorErr as Error).message}`, entityType: "transactions", entityId: referenceId, transactionId: referenceId });
    }
  }
}

// OW-90 (Stage 4, 2026-11-27): treasury events are ATOMIC with the guarded status transition and processed by a CLAIMED, FENCED worker protocol.
// With migrations 20261119100000 and 20261127100000 present (probed, cached 60 s): (0) a database trigger writes the intent in the SAME transaction as the transition of the transaction to success (covered families), so a committed
// success always has a durable intent; (1) the application may still request the event at once: it inserts the same intent key (a conflict returns the existing row) and CLAIMS it; (2) apply_treasury_event inserts the event AND moves the
// counter in ONE database transaction and is idempotent; (3) the mfb_mirror entry is posted (idempotent through the ledger movement-key index); an under-funded mirror BLOCKS the intent (event and counter stay applied once, nothing is faked,
// the intent stays visible and is retried when the mirror can cover it); (4) only then the claim holder completes the intent, and only with its fencing token. Any failure leaves the intent open and classified; the recovery function
// (processTreasuryEventOutbox) or an operator re-drives it, so each step lands exactly once in effect. WITHOUT the migrations the previous behaviour is unchanged: recordLiquidityEvent, best-effort, now reported as a bookkeeping failure.
export type LiquidityEventParams = Parameters<typeof recordLiquidityEvent>[0] & { reversesEventId?: string | null };
export const OUTBOX_MAX_ATTEMPTS = 10;
const OUTBOX_LEASE_SECONDS = 120;
const OUTBOX_BLOCKED_RETRY_SECONDS = 300;
const OUTBOX_WORKER = `${os.hostname()}:${process.pid}`;
let outboxProbe: { ok: boolean; at: number } | null = null;
export function resetOutboxProbe(): void { outboxProbe = null; }
export async function treasuryOutboxAvailable(): Promise<boolean> {
  if (outboxProbe && Date.now() - outboxProbe.at < 60_000) return outboxProbe.ok;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const db = supabase as any;
  const table = await db.from("treasury_event_outbox").select("id").limit(1);
  // the worker protocol (20261127100000) must be present as well: without it the application keeps the earlier behaviour
  const protocol = table.error ? { error: table.error } : await db.rpc("treasury_outbox_health");
  outboxProbe = { ok: !table.error && !protocol.error, at: Date.now() };
  return outboxProbe.ok;
}

type OutboxRow = { id: string; event_type: string; amount: number; reference_id: string | null; reference_type: string; reverses_event_id: string | null; status: string; attempts: number };
type ClaimedRow = { id: string; event_type: string; amount: number; reference_id: string | null; reference_type: string; reverses_event_id: string | null; attempts: number; claim_token: string; mirror_state: string };
const OUTBOX_COLUMNS = "id, event_type, amount, reference_id, reference_type, reverses_event_id, status, attempts";
type MirrorResult = "posted" | "not_applicable" | "insufficient_liquidity";

async function postMirror(eventType: string, amount: number, referenceId: string, referenceType: string): Promise<MirrorResult> {
  const isCredit = CREDIT_EVENTS.has(eventType as LiquidityEventType); const isDebit = DEBIT_EVENTS.has(eventType as LiquidityEventType);
  if (!(isCredit || isDebit) || NEUTRAL_EVENTS.has(eventType as LiquidityEventType)) return "not_applicable";
  if (eventType === "reserve_funded" || eventType === "reserve_released" || eventType === "settlement_received" || eventType === "settlement_sent") return "not_applicable";   // only float events mirror the external balance
  const mirror = await getMfbMirrorAccount(); if (!mirror) return "not_applicable";
  const write = isCredit ? creditAccount : debitAccount;
  try {
    await write({ accountId: mirror.id, transactionId: referenceId, amount, description: `MFB balance mirror: ${eventType}`, referenceId, referenceType, metadata: { movement_key: `mfb_mirror:${eventType}:${referenceId}` } });
    return "posted";
  } catch (e) {
    const message = (e as Error).message ?? "";
    if (/ledger_entries_movement_key_uniq|duplicate key/i.test(message)) return "posted";   // already mirrored: done
    if (/insufficient funds/i.test(message)) return "insufficient_liquidity";                // the mirror cannot cover this debit: a condition to surface, never a reason to lose the intent
    throw e;
  }
}

/** Runs the steps for a CLAIMED intent. Completion, blocking and failure are accepted by the database only with this claim's fencing token. */
async function processClaimed(row: ClaimedRow): Promise<"done" | "blocked" | "stale"> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const db = supabase as any;
  try {
    const applyOnce = () => db.rpc("apply_treasury_event", { p_event_type: row.event_type, p_amount: row.amount, p_reference_id: row.reference_id, p_reference_type: row.reference_type, p_reverses_event_id: row.reverses_event_id });
    let { data, error } = await applyOnce();
    // The earlier writer lazily created a missing float, reserve or settlement account (and dropped that first event). Preserved: create it once, then retry the same idempotent apply; only a second refusal is permanent.
    if (error && error.code === "22023" && /no active treasury account/i.test(error.message ?? "")) { await ensureTreasuryAccounts(); ({ data, error } = await applyOnce()); }
    if (error) { const err = new Error(`apply_treasury_event: ${error.message}`) as Error & { code?: string }; err.code = error.code; throw err; }
    const eventId = ((Array.isArray(data) ? data[0] : data)?.event_id as string | undefined) ?? null;
    const mirror: MirrorResult = row.reference_id ? await postMirror(row.event_type, Number(row.amount), row.reference_id, row.reference_type) : "not_applicable";
    if (mirror === "insufficient_liquidity") {
      const blocked = await db.rpc("block_treasury_intent", { p_id: row.id, p_token: row.claim_token, p_class: "insufficient_liquidity", p_error: "the mfb_mirror account cannot cover this debit: the treasury event and counter are applied; the mirror entry waits for liquidity", p_retry_after_seconds: OUTBOX_BLOCKED_RETRY_SECONDS, p_event_id: eventId });
      if (blocked.error) throw new Error(`block_treasury_intent: ${blocked.error.message}`);
      return blocked.data === true ? "blocked" : "stale";
    }
    const done = await db.rpc("complete_treasury_intent", { p_id: row.id, p_token: row.claim_token, p_event_id: eventId, p_mirror_state: mirror });
    if (done.error) throw new Error(`complete_treasury_intent: ${done.error.message}`);
    return done.data === true ? "done" : "stale";   // false = another worker owns the intent now (our lease expired): nothing of ours is recorded
  } catch (e) {
    const code = (e as { code?: string }).code;
    // 22023 = the database refused the request itself (no active treasury account, invalid amount): permanent. Everything else (network, lock timeout, injected fault, mirror ledger error) is transient and retried with back-off.
    await db.rpc("fail_treasury_intent", { p_id: row.id, p_token: row.claim_token, p_class: code === "22023" ? "permanent" : "transient", p_error: (e as Error).message }).then(() => undefined, () => undefined);   // best effort: the lease expiring is the backstop
    throw e;
  }
}

export async function recordLiquidityEventDurable(params: LiquidityEventParams): Promise<{ mode: "outbox" | "legacy" }> {
  if (!params.referenceId || !(await treasuryOutboxAvailable())) { await recordLiquidityEvent(params); return { mode: "legacy" }; }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const db = supabase as any;
  const ins = await db.from("treasury_event_outbox").insert({ event_type: params.eventType, amount: params.amount, reference_id: params.referenceId, reference_type: params.referenceType ?? "transaction", reverses_event_id: params.reversesEventId ?? null }).select(OUTBOX_COLUMNS).single();
  let row = ins.data as OutboxRow | null;
  if (ins.error) {
    if (ins.error.code !== "23505") throw new Error(`treasury intent could not be recorded: ${ins.error.message}`);
    const ex = await db.from("treasury_event_outbox").select(OUTBOX_COLUMNS).eq("event_type", params.eventType).eq("reference_id", params.referenceId).single();   // the trigger (or another caller) already created it
    row = ex.data as OutboxRow | null;
  }
  if (!row) throw new Error("treasury intent missing after insert");
  if (row.status === "done") return { mode: "outbox" };
  const claim = await db.rpc("claim_treasury_intent", { p_event_type: params.eventType, p_reference_id: params.referenceId, p_worker: OUTBOX_WORKER, p_lease_seconds: OUTBOX_LEASE_SECONDS });
  if (claim.error) throw new Error(`claim_treasury_intent: ${claim.error.message}`);
  const claimed = (Array.isArray(claim.data) ? claim.data[0] : claim.data) as ClaimedRow | undefined;
  if (!claimed) return { mode: "outbox" };   // another worker holds it, or it waits for its back-off: it stays durable and the recovery function or that worker finishes it
  await processClaimed(claimed);
  return { mode: "outbox" };
}

/** Claims and re-drives open intents (pending, blocked whose back-off ended, claimed with an expired lease) and reports blocked, failed and expired intents and ledger-success transactions with neither an event nor an intent.
 * It can be run by the scheduler or directly by an operator: nothing depends on the scheduler for an intent to stay durable and visible. */
export async function processTreasuryEventOutbox(opts: { limit?: number; minAgeMs?: number; gapDays?: number } = {}): Promise<{ available: boolean; processed: number; failedNow: number; stuckFailed: number; blocked: number; expiredClaims: number; gaps: number; errors: string[] }> {
  const out = { available: false, processed: 0, failedNow: 0, stuckFailed: 0, blocked: 0, expiredClaims: 0, gaps: 0, errors: [] as string[] };
  if (!(await treasuryOutboxAvailable())) return out;
  out.available = true;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const db = supabase as any;
  const claim = await db.rpc("claim_treasury_intents", { p_worker: OUTBOX_WORKER, p_limit: opts.limit ?? 100, p_lease_seconds: OUTBOX_LEASE_SECONDS, p_min_age_seconds: Math.floor((opts.minAgeMs ?? 30_000) / 1000) });
  if (claim.error) { out.errors.push(`outbox claim failed: ${claim.error.message}`); return out; }
  for (const row of (claim.data ?? []) as ClaimedRow[]) {
    try { const r = await processClaimed(row); if (r === "done") out.processed++; } catch (e) { out.failedNow++; out.errors.push(`intent ${row.event_type} ${row.reference_id}: ${(e as Error).message}`); }
  }
  const health = await db.rpc("treasury_outbox_health");
  if (health.error) out.errors.push(`outbox health failed: ${health.error.message}`);
  else for (const h of (health.data ?? []) as Array<{ status: string; n: number | string; expired_claims: number | string }>) {
    if (h.status === "failed") out.stuckFailed += Number(h.n);
    if (h.status === "blocked") out.blocked += Number(h.n);
    out.expiredClaims += Number(h.expired_claims);
  }
  if (out.stuckFailed > 0) out.errors.push(`${out.stuckFailed} treasury event intent(s) failed and need a person (inspect with treasury_outbox_stuck(), then reset_failed_treasury_intent with a reason)`);
  if (out.blocked > 0) out.errors.push(`${out.blocked} treasury event intent(s) are blocked because the mirror cannot cover them (insufficient liquidity): the treasury event and counter are applied, the mirror entry is retried when the mirror can cover it`);
  if (out.expiredClaims > 0) out.errors.push(`${out.expiredClaims} treasury event intent(s) hold an expired claim and will be re-claimed`);
  const since = new Date(Date.now() - (opts.gapDays ?? 30) * 86_400_000).toISOString();
  const gaps = await db.rpc("treasury_event_gaps", { p_since: since });
  // OW-97: the read-only extension covers the suspense credit and the admin reversal. Where it is not installed the original five-flow detector is unchanged.
  const more = await db.rpc("treasury_event_gaps_extended", { p_since: since });
  const moreMissing = !!more.error && (more.error.code === "PGRST202" || more.error.code === "42883" || /could not find the function|does not exist/i.test(more.error.message ?? ""));
  if (more.error && !moreMissing) out.errors.push(`extended gap check failed: ${more.error.message}`);
  if (gaps.error) out.errors.push(`gap check failed: ${gaps.error.message}`);
  else {
    const rows = [...((gaps.data ?? []) as Array<{ transaction_id: string; expected_event_type: string; amount: number; created_at: string }>), ...((more.error ? [] : more.data ?? []) as Array<{ transaction_id: string; expected_event_type: string; amount: number; created_at: string }>)].sort((x, y) => Date.parse(y.created_at) - Date.parse(x.created_at)); out.gaps = rows.length;   // newest first
    // ACTIONABLE: the exact transactions (first 10), the event each is missing and its amount. Recovery is deliberately NOT automatic: an event is immutable, so it must carry the amount the original writer would have used.
    if (out.gaps > 0) out.errors.push(`${out.gaps} recent transaction(s) moved money in the ledger but have NO treasury event and no intent: ${rows.slice(0, 10).map(r => `${r.transaction_id} (${r.expected_event_type}, ${r.amount})`).join("; ")}${out.gaps > 10 ? "; ..." : ""}`);
  }
  return out;
}

/** The float event this transaction produced, but only when a reversal may legally point at it (same amount; file 8 refuses anything else). Null otherwise: an unlinked reversal is valid. */
export async function findReversibleFloatEvent(transactionId: string, amount: number): Promise<string | null> {
  const { data } = await supabase.from("liquidity_events").select("id, amount").eq("reference_id", transactionId).in("event_type", ["withdrawal_processed", "utility_payment_processed"]).order("created_at").limit(1).maybeSingle();
  return data && Number(data.amount) === Number(amount) ? (data.id as string) : null;
}

export function triggerLiquidityEvent(params: LiquidityEventParams): void {
  recordLiquidityEventDurable(params).catch(err =>
    console.error("[TREASURY] Liquidity event failed (a durable intent remains for recovery when the outbox exists):", (err as Error).message)
  );
}

// ── Settlement reserves ────────────────────────────────────────────────────────
// Tracks amounts currently locked and unavailable for disbursement.
// Deducted from available_funds in every snapshot.
//
// Lock a reserve when: withdrawal is initiated, payout is queued.
// Release a reserve when: the operation completes (success or reversal).

export async function lockSettlementReserve(params: {
  purpose:    string;
  amount:     number;
  expiresAt?: string; // ISO — when the lock auto-expires (e.g. +2h for withdrawals)
}): Promise<string | null> {
  const { data, error } = await supabase
    .from("settlement_reserves")
    .insert({
      purpose:    params.purpose,
      amount:     params.amount,
      currency:   "NGN",
      locked:     true,
      expires_at: params.expiresAt ?? null,
    })
    .select("id")
    .single();

  if (error) {
    console.error("[TREASURY] lockSettlementReserve failed:", error.message);
    return null;
  }
  return data.id;
}

// OW-82 (approved Day 14): a release is IMMUTABLE evidence. The update only applies to a reserve that is still locked, so a second release (a retry, a recovery path, a later failure branch)
// can never overwrite the original reason or time. Returns true only when THIS call released the reserve; false when it was already released or does not exist (left exactly as it was, not an error:
// every caller already treats a release as best-effort, so nothing throws). Locked totals and treasury events are untouched either way.
export async function releaseSettlementReserve(reserveId: string, releaseReason: string): Promise<boolean> {
  const { data, error } = await supabase
    .from("settlement_reserves")
    .update({ locked: false, released_at: new Date().toISOString(), release_reason: releaseReason })
    .eq("id", reserveId)
    .eq("locked", true)
    .select("id");

  if (error) { console.error("[TREASURY] releaseSettlementReserve failed:", error.message); return false; }
  if (!data || data.length === 0) { console.warn("[TREASURY] releaseSettlementReserve: reserve already released or not found; original release evidence left unchanged", { reserveId }); return false; }
  return true;
}

// Returns total amount currently locked in active, non-expired reserves.
async function getLockedReservesTotal(): Promise<number> {
  const now = new Date().toISOString();

  const { data } = await supabase
    .from("settlement_reserves")
    .select("amount")
    .eq("locked", true)
    .or(`expires_at.is.null,expires_at.gt.${now}`);

  return (data ?? []).reduce((s, r) => s + (r.amount ?? 0), 0);
}

// ── Settlement forecasts ───────────────────────────────────────────────────────
// Tracks expected incoming settlements (deposits in transit from VFD).
// Contributes to pending_inflows in every snapshot.
//
// Create when: a deposit is initiated with VFD.
// Fulfill when: VFD confirms the funds have settled.

export async function createSettlementForecast(params: {
  source:          string;  // "vfd", "bank_transfer"
  expectedAmount:  number;
  expectedTime:    string;  // ISO — when VFD expects to settle
  transactionId?:  string;  // the deposit transaction this forecast belongs to
}): Promise<string | null> {
  const { data, error } = await supabase
    .from("settlement_forecasts")
    .insert({
      source:          params.source,
      expected_amount: params.expectedAmount,
      currency:        "NGN",
      expected_time:   params.expectedTime,
      status:          "pending",
      transaction_id:  params.transactionId ?? null,
    })
    .select("id")
    .single();

  if (error) {
    console.error("[TREASURY] createSettlementForecast failed:", error.message);
    return null;
  }
  return data.id;
}

export async function fulfillSettlementForecast(forecastId: string): Promise<void> {
  const { error } = await supabase
    .from("settlement_forecasts")
    .update({
      status:               "received",
      actual_received_time: new Date().toISOString(),
    })
    .eq("id", forecastId);

  if (error) console.error("[TREASURY] fulfillSettlementForecast failed:", error.message);
}

export async function markForecastDelayed(forecastId: string): Promise<void> {
  const { error } = await supabase
    .from("settlement_forecasts")
    .update({ status: "delayed" })
    .eq("id", forecastId);

  if (error) console.error("[TREASURY] markForecastDelayed failed:", error.message);
}

export async function markForecastFailed(forecastId: string): Promise<void> {
  const { error } = await supabase
    .from("settlement_forecasts")
    .update({ status: "failed" })
    .eq("id", forecastId);

  if (error) console.error("[TREASURY] markForecastFailed failed:", error.message);
}

// ── By-transaction forecast resolution ─────────────────────────────────────────
// wallet.ts's synchronous /wallet/deposit flow holds the forecast id in a local
// variable and resolves it inline. webhooks.ts's async confirmation path (a
// deposit left pending by a crash/timeout, later resolved by a provider
// webhook) has no such variable — it only has the transaction id. Found live:
// without this, those forecasts stayed status='pending' forever, permanently
// invisible to generateIntelligence()'s settlement_delay driver.
export async function fulfillSettlementForecastByTransaction(transactionId: string): Promise<void> {
  const { error } = await supabase
    .from("settlement_forecasts")
    .update({ status: "received", actual_received_time: new Date().toISOString() })
    .eq("transaction_id", transactionId)
    .eq("status", "pending");

  if (error) console.error("[TREASURY] fulfillSettlementForecastByTransaction failed:", error.message);
}

export async function markForecastFailedByTransaction(transactionId: string): Promise<void> {
  const { error } = await supabase
    .from("settlement_forecasts")
    .update({ status: "failed" })
    .eq("transaction_id", transactionId)
    .eq("status", "pending");

  if (error) console.error("[TREASURY] markForecastFailedByTransaction failed:", error.message);
}

// Returns total amount in pending settlement forecasts (expected but not yet received).
async function getPendingForecastsTotal(): Promise<number> {
  const { data } = await supabase
    .from("settlement_forecasts")
    .select("expected_amount")
    .eq("status", "pending");

  return (data ?? []).reduce((s, f) => s + (f.expected_amount ?? 0), 0);
}

// Returns delayed forecasts for intelligence generation.
async function getDelayedForecasts(): Promise<{ expected_amount: number | null; expected_time: string | null; source: string | null }[]> {
  const { data } = await supabase
    .from("settlement_forecasts")
    .select("expected_amount, expected_time, source")
    .eq("status", "delayed");
  return data ?? [];
}

// ── Position computation (pure — no writes) ────────────────────────────────────

type TreasuryPosition = {
  totalFloat:         number;
  lockedReserves:     number;
  availableFunds:     number;  // totalFloat − lockedReserves — feeds liquidityRatio (unchanged formula)
  availableLiquidity: number;  // totalFloat − lockedReserves − pendingOutflows — the stricter, "truly free" figure
  pendingInflows:     number;  // pending deposits + pending settlement forecasts
  pendingOutflows:    number;  // pending withdrawals + pending payouts
  liquidityRatio:     number;
  healthStatus:       "healthy" | "moderate" | "stressed" | "critical";
};

// The account types that make up "money CHiUBA owes someone" — user wallets,
// group pools, group emergency funds, and suspense (real customer-originated
// money awaiting owner resolution). Deliberately an explicit inclusion list,
// not an exclusion list: chiuba_operating (CHiUBA's own P&L/retained-earnings
// position — see process_operating_debit's own header comment,
// 20260912_platform_accounts_chiuba_operating_mfb_mirror.sql) and mfb_mirror
// (a pure observational shadow of money already counted via the accounts
// above — see reconciliation.ts's checkMfbMirror) are real account rows but
// not independent economic float, so a new account_type added later defaults
// to EXCLUDED until someone deliberately decides it belongs here, rather
// than silently inflating totalFloat the way an exclusion list would.
//
// Production Ledger Remediation (2026-08-20): this was previously
// `.eq("account_status", "active")` with no account_type filter at all —
// summed literally every active account, including chiuba_operating and
// mfb_mirror, roughly doubling totalFloat/availableFunds/liquidityRatio.
// Confirmed zero automated decisions depended on the inflated value (no
// caller outside this file reads totalFloat/availableFunds directly; the
// only consumers are the hourly snapshot job and read-only admin/analytics
// endpoints), so this fix carries no behavioral regression risk beyond
// "the number changes to the correct one."
export const CUSTOMER_FLOAT_ACCOUNT_TYPES = ["user_main", "group_pool", "group_emergency_fund", "suspense"] as const;

// A second, more severe bug found live while writing this fix's own
// regression test (not by code review — the account-type filter above is
// correct in isolation, but a fresh test account inserted moments earlier
// consistently failed to move totalFloat at all). A bare, unpaginated
// PostgREST select caps at 1000 rows by default. The live accounts table
// has 5,768 active customer-float accounts today — meaning computePosition()
// has been silently summing an arbitrary ~17% subset of them the whole
// time it existed, undercounting totalFloat/availableFunds/
// availableLiquidity/liquidityRatio by roughly 83%, not merely inflating
// them the way the chiuba_operating/mfb_mirror double-count did. Same root
// cause, same fix pattern already established elsewhere in this codebase
// (reconciliation.ts's getTestUserIds() and checkEmergencyFundDebt() both
// paginate for exactly this reason) — applied here for the same reason.
async function getCustomerFloatAccountBalances(): Promise<number[]> {
  const balances: number[] = [];
  const PAGE_SIZE = 1000;
  for (let offset = 0; ; offset += PAGE_SIZE) {
    const { data, error } = await supabase
      .from("accounts")
      .select("balance")
      .eq("account_status", "active")
      .in("account_type", CUSTOMER_FLOAT_ACCOUNT_TYPES)
      // A STABLE order is required for offset paging: without it PostgreSQL may skip or repeat rows across page boundaries, which silently mis-states total float
      // (found 2026-11-11 through ledger-remediation-e2e, whose float delta changed on every run).
      .order("id", { ascending: true })
      .range(offset, offset + PAGE_SIZE - 1);
    if (error) {
      console.error("[TREASURY] computePosition: failed to fetch a page of custodied accounts:", error.message);
      break;
    }
    for (const row of data ?? []) balances.push(row.balance ?? 0);
    if (!data || data.length < PAGE_SIZE) break;
  }
  return balances;
}

// Sums total_amount of every pending transaction of the given types, reading
// all pages. An un-paged select stops at 1,000 rows, which would understate
// pending outflows (and so overstate available liquidity) once more than 1,000
// are pending, the same cap that once hid 83% of customer float above.
async function sumPendingAmount(types: string[]): Promise<number> {
  let total = 0;
  for (let offset = 0; ; offset += 1000) {
    const { data, error } = await supabase
      .from("transactions")
      .select("total_amount")
      .eq("status", "pending")
      .in("transaction_type", types)
      .order("created_at", { ascending: true })
      .order("id", { ascending: true })
      .range(offset, offset + 999);
    if (error) throw new Error(`Treasury: failed to read pending transactions: ${error.message}`);
    total += (data ?? []).reduce((s, t) => s + (t.total_amount ?? 0), 0);
    if (!data || data.length < 1000) return total;
  }
}

export async function computePosition(): Promise<TreasuryPosition> {
  const [
    customerFloatBalances,
    lockedReservesTotal,
    pendingForecastsTotal,
    pendingDepositTxs,
    pendingOutflowTxs,
  ] = await Promise.all([
    // total_float = every naira CHiUBA currently owes someone: user wallets,
    // group pools, group emergency funds, and suspense.
    getCustomerFloatAccountBalances(),
    getLockedReservesTotal(),
    getPendingForecastsTotal(),
    sumPendingAmount(["deposit"]),
    sumPendingAmount(["withdrawal", "payout", "airtime", "data", "bill"]),
  ]);

  const totalFloat      = customerFloatBalances.reduce((s, b) => s + b, 0);
  const availableFunds  = Math.max(0, totalFloat - lockedReservesTotal);

  const txPendingInflows   = pendingDepositTxs;
  const pendingInflows     = txPendingInflows + pendingForecastsTotal;
  const pendingOutflows    = pendingOutflowTxs;

  const liquidityRatio =
    pendingOutflows > 0
      ? Math.round((availableFunds / pendingOutflows) * 100) / 100
      : 99.0;

  let healthStatus: TreasuryPosition["healthStatus"] =
    liquidityRatio >= STRESS.healthy  ? "healthy"  :
    liquidityRatio >= STRESS.moderate ? "moderate" :
    liquidityRatio >= STRESS.stressed ? "stressed" : "critical";

  // available_liquidity = availableFunds − pendingOutflows: what's truly free
  // right now, after both locked reserves AND everything already queued to
  // leave. Derived purely from numbers already computed above — no new
  // balance fetch, nothing else is the source of truth for it. Kept
  // unfloored here so a real shortfall (pending outflows exceeding what's
  // available before reserves) can force healthStatus to "critical" even in
  // the rare case liquidityRatio's own math wouldn't have caught it —
  // reported/persisted value below is floored at 0, matching the existing
  // availableFunds display convention.
  const rawAvailableLiquidity = availableFunds - pendingOutflows;
  if (rawAvailableLiquidity < 0) healthStatus = "critical";
  const availableLiquidity = Math.max(0, rawAvailableLiquidity);

  return { totalFloat, lockedReserves: lockedReservesTotal, availableFunds, availableLiquidity, pendingInflows, pendingOutflows, liquidityRatio, healthStatus };
}

// ── Snapshot — writes to health_snapshots + treasury_snapshots ────────────────

export async function snapshotTreasury(): Promise<TreasuryPosition> {
  const pos = await computePosition();

  await Promise.all([
    supabase.from("liquidity_health_snapshots").insert({
      total_float:         pos.totalFloat,
      total_reserves:      pos.lockedReserves,
      pending_inflows:     pos.pendingInflows,
      pending_outflows:    pos.pendingOutflows,
      liquidity_ratio:     pos.liquidityRatio,
      status:              pos.healthStatus,
      available_liquidity: pos.availableLiquidity,
    }),
    supabase.from("treasury_snapshots").insert({
      org_id:              ORG_ID,
      available_funds:     pos.availableFunds,
      reserved_funds:      pos.lockedReserves,
      pending_withdrawals: pos.pendingOutflows,
      liquidity_ratio:     pos.liquidityRatio,
      available_liquidity: pos.availableLiquidity,
    }),
  ]);

  if (pos.healthStatus === "critical" || pos.healthStatus === "stressed") {
    console.error(
      `[TREASURY] ${pos.healthStatus.toUpperCase()}: ratio=${pos.liquidityRatio} ` +
      `float=₦${pos.totalFloat} locked=₦${pos.lockedReserves} pending_out=₦${pos.pendingOutflows}`
    );

    // Pre-AI critical-gap Task 1 — before this, a stressed/critical liquidity
    // state reached only the console.error above, with no
    // ingestSystemEvent() call at all (a strictly worse gap than
    // reconciliation.ts's equivalent branch, which at least had that half).
    // Both pieces added together: the System Intelligence ingest (matching
    // reconciliation's own pattern) and the real human alert fan-out to
    // every active admin, through the same notification infrastructure —
    // see opsAlerts.ts's own header comment. Neither blocks the snapshot
    // computation itself on a failure.
    ingestSystemEvent({
      event_type:   "treasury_liquidity_stress",
      source_layer: 12,
      source_table: "liquidity_health_snapshots",
      entity_type:  "treasury_position",
      severity:     pos.healthStatus === "critical" ? "critical" : "high",
      metadata:     { healthStatus: pos.healthStatus, liquidityRatio: pos.liquidityRatio, totalFloat: pos.totalFloat, lockedReserves: pos.lockedReserves, pendingOutflows: pos.pendingOutflows },
    }).catch(err => console.error("[SYSTEM_INTELLIGENCE] treasury_liquidity_stress failed:", (err as Error).message));

    if (pos.healthStatus === "critical") {
      alertOpsAdmins("treasury_liquidity_critical", { healthStatus: pos.healthStatus, liquidityRatio: pos.liquidityRatio, totalFloat: pos.totalFloat })
        .catch(err => console.error("[OPS_ALERTS] treasury_liquidity_critical failed:", (err as Error).message));
    }
  }

  return pos;
}

// ── Daily metrics aggregation ──────────────────────────────────────────────────

async function computeDailyMetrics(pos: TreasuryPosition): Promise<void> {
  const dateBucket = new Date().toISOString().slice(0, 10);

  const stressLevel = pos.healthStatus;

  const { error } = await supabase.from("liquidity_metrics").upsert({
    org_id:              ORG_ID,
    date_bucket:         dateBucket,
    available_float:     pos.availableFunds,
    reserved_float:      pos.lockedReserves,
    pending_withdrawals: pos.pendingOutflows,
    liquidity_ratio:     pos.liquidityRatio,
    stress_level:        stressLevel,
    available_liquidity: pos.availableLiquidity,
  }, { onConflict: "org_id,date_bucket" });

  if (error) console.error("[TREASURY] liquidity_metrics upsert failed:", error.message);
}

// ── Liquidity intelligence ─────────────────────────────────────────────────────
// Reads settlement_forecasts and settlement_reserves alongside the position
// to generate insights. Writes to liquidity_intelligence.

async function generateIntelligence(pos: TreasuryPosition): Promise<void> {
  const delayed = await getDelayedForecasts();
  const insights: Array<{ driver_type: string; insight: string; confidence_score: number }> = [];

  if (pos.pendingOutflows > pos.totalFloat * 0.3) {
    insights.push({
      driver_type:      "payout_demand",
      insight:          `Pending outflows ₦${pos.pendingOutflows.toLocaleString()} = ` +
                        `${Math.round((pos.pendingOutflows / pos.totalFloat) * 100)}% of float. Monitor queue.`,
      confidence_score: 0.9,
    });
  }

  if (pos.lockedReserves > pos.totalFloat * 0.2) {
    insights.push({
      driver_type:      "reserve_pressure",
      insight:          `₦${pos.lockedReserves.toLocaleString()} locked in settlement reserves ` +
                        `(${Math.round((pos.lockedReserves / pos.totalFloat) * 100)}% of float). ` +
                        `High reserve concentration may restrict available funds.`,
      confidence_score: 0.85,
    });
  }

  if (pos.pendingInflows > 0) {
    insights.push({
      driver_type:      "deposit_volume",
      insight:          `₦${pos.pendingInflows.toLocaleString()} in pending inflows (deposits + forecasts) expected to clear soon.`,
      confidence_score: 0.75,
    });
  }

  if (delayed.length > 0) {
    const delayedTotal = delayed.reduce((s, f) => s + (f.expected_amount ?? 0), 0);
    insights.push({
      driver_type:      "settlement_delay",
      insight:          `${delayed.length} settlement forecast(s) overdue — ₦${delayedTotal.toLocaleString()} expected but not yet received. Investigate with VFD.`,
      confidence_score: 0.95,
    });
  }

  if (pos.healthStatus === "stressed" || pos.healthStatus === "critical") {
    const shortfall = pos.availableFunds - pos.pendingOutflows < 0;
    insights.push({
      driver_type:      "liquidity_warning",
      insight:          `Ratio ${pos.liquidityRatio.toFixed(2)} — ${pos.healthStatus.toUpperCase()}. ` +
                        `Available: ₦${pos.availableFunds.toLocaleString()}, Available Liquidity (after pending outflows): ₦${pos.availableLiquidity.toLocaleString()}. ` +
                        (shortfall
                          ? `Pending outflows exceed available funds — a real shortfall, not just a low ratio. `
                          : ``) +
                        `Consider pausing non-critical outflows.`,
      confidence_score: 0.95,
    });
  }

  if (pos.healthStatus === "healthy" && pos.liquidityRatio > 5) {
    insights.push({
      driver_type:      "surplus_detected",
      insight:          `Float surplus (ratio ${pos.liquidityRatio.toFixed(1)}×). Consider increasing regulatory reserve allocation.`,
      confidence_score: 0.8,
    });
  }

  if (insights.length === 0) {
    insights.push({
      driver_type:      "normal_operations",
      insight:          `Liquidity is ${pos.healthStatus} (ratio ${pos.liquidityRatio.toFixed(2)}). No action required.`,
      confidence_score: 0.85,
    });
  }

  for (const item of insights) {
    await supabase.from("liquidity_intelligence").insert({
      org_id:           ORG_ID,
      driver_type:      item.driver_type,
      insight:          item.insight,
      confidence_score: item.confidence_score,
    });
  }
}

// ── Full run: snapshot + metrics + intelligence ────────────────────────────────
// Position computed once and shared — no double-snapshot.

export async function runTreasurySnapshot(): Promise<TreasuryPosition> {
  await ensureTreasuryAccounts();

  const pos = await snapshotTreasury();      // computes position, writes health + treasury snapshots
  await computeDailyMetrics(pos);            // writes liquidity_metrics (upsert by date)
  await generateIntelligence(pos);           // writes liquidity_intelligence

  await writeAuditLog({
    action:     "treasury_snapshot_taken",
    entityType: "treasury",
    metadata: {
      org_id:          ORG_ID,
      liquidity_ratio: pos.liquidityRatio,
      health_status:   pos.healthStatus,
      total_float:         pos.totalFloat,
      available_funds:     pos.availableFunds,
      available_liquidity: pos.availableLiquidity,
      locked_reserves:     pos.lockedReserves,
      pending_inflows:     pos.pendingInflows,
      pending_outflows:    pos.pendingOutflows,
    },
  });

  return pos;
}

// ── Query helpers (used by admin dashboard / Layer 16) ────────────────────────

export async function getCurrentHealth() {
  const { data } = await supabase
    .from("liquidity_health_snapshots")
    .select("*")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  return data ?? null;
}

export async function getRecentMetrics(days = 30) {
  const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const { data } = await supabase
    .from("liquidity_metrics")
    .select("*")
    .eq("org_id", ORG_ID)
    .gte("date_bucket", since)
    .order("date_bucket", { ascending: false });
  return data ?? [];
}

export async function getRecentLiquidityEvents(limit = 50) {
  const { data } = await supabase
    .from("liquidity_events")
    .select("id, event_type, amount, reference_id, reference_type, status, created_at, treasury_accounts(account_type)")
    .order("created_at", { ascending: false })
    .limit(limit);
  return data ?? [];
}

export async function getRecentIntelligence(limit = 20) {
  const { data } = await supabase
    .from("liquidity_intelligence")
    .select("*")
    .eq("org_id", ORG_ID)
    .order("created_at", { ascending: false })
    .limit(limit);
  return data ?? [];
}

export async function getTreasuryAccounts() {
  const { data } = await supabase
    .from("treasury_accounts")
    .select("id, account_type, balance, currency, status, metadata")
    .eq("status", "active")
    .order("account_type");
  return data ?? [];
}

export async function getActiveReserves() {
  const now = new Date().toISOString();
  const { data } = await supabase
    .from("settlement_reserves")
    .select("id, purpose, amount, currency, locked, expires_at, created_at")
    .eq("locked", true)
    .or(`expires_at.is.null,expires_at.gt.${now}`)
    .order("created_at", { ascending: false });
  return data ?? [];
}

export async function getPendingForecasts() {
  const { data } = await supabase
    .from("settlement_forecasts")
    .select("id, source, expected_amount, currency, expected_time, status, created_at")
    .in("status", ["pending", "delayed"])
    .order("expected_time", { ascending: true });
  return data ?? [];
}
