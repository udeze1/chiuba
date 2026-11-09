import crypto from "node:crypto";
import { supabase } from "./supabase";

// ── Escalating lockout for password / PIN checks (Onboarding Stage F5) ──────────────────────────────────────────────────────────────────────────────────
// The account password is derived from the customer's 4-digit PIN (10,000 possibilities per phone number), so the ONLY thing between a guesser and the right PIN is how
// many wrong tries are allowed. Per-IP limits do not cover this (an attacker rotates IPs), so failures are counted per ACCOUNT, in the shared database counters
// (survives restarts, shared by every instance). Only FAILURES count; a success clears the count.
//
//   tier 1: 5 wrong tries in 15 minutes  -> locked until that window ends
//   tier 2: 15 wrong tries in 24 hours   -> locked until that window ends
//
// The key is the identity the caller SUBMITTED (a canonical phone or an email, or a user id), not whether it exists, so the answer is the same for a real and an
// invented account (no account enumeration). Known cost: someone who knows a phone number can make that account's password sign-in unavailable for up to 15 minutes
// (24 hours after sustained abuse). Today no part of the app signs in with the password (the app unlocks with the PIN on the phone); the lock exists to stop PIN guessing.
export type LockState = { locked: boolean; retryAfterSeconds: number };
const TIERS = [{ name: "15m", windowMs: 15 * 60_000, max: 5 }, { name: "24h", windowMs: 24 * 3600_000, max: 15 }] as const;
const bucket = (name: string, key: string) => `pwd-${name}:${crypto.createHash("sha256").update(key).digest("hex").slice(0, 32)}`;
// RATE_LIMIT_STORE=database forces the shared database counters even under a test runner (used by the live lockout tests); production never sets it because the database is already its default.
const useMemory = () => process.env.RATE_LIMIT_STORE === "database" ? false : (process.env.NODE_ENV === "test" || !!process.env.VITEST || process.env.RATE_LIMIT_STORE === "memory");

const mem = new Map<string, { hits: number; endsAt: number }>();
export function __resetAttemptGuardMemory(): void { mem.clear(); }

async function peek(b: string): Promise<{ hits: number; endsAt: number } | null> {
  if (useMemory()) { const m = mem.get(b); return m && m.endsAt > Date.now() ? m : null; }
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data, error } = await (supabase as any).rpc("rate_limit_peek", { p_bucket: b });
    if (error) throw new Error(error.message);
    const row = Array.isArray(data) ? data[0] : data;
    return row ? { hits: Number(row.total_hits), endsAt: new Date(row.reset_at).getTime() } : null;
  } catch (err) { console.error(`[ATTEMPT_GUARD] counter unavailable (${(err as Error).message}); lock state falls back to this process`); const m = mem.get(b); return m && m.endsAt > Date.now() ? m : null; }
}
async function hit(b: string, windowMs: number): Promise<void> {
  const now = Date.now(); const m = mem.get(b);
  mem.set(b, m && m.endsAt > now ? { hits: m.hits + 1, endsAt: m.endsAt } : { hits: 1, endsAt: now + windowMs });   // always mirrored in memory: the fallback if the database blips
  if (useMemory()) return;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await (supabase as any).rpc("rate_limit_hit", { p_bucket: b, p_window_ms: windowMs }).then(() => undefined, () => undefined);
}

/** Is this account currently locked? Does not count anything. */
export async function checkLock(key: string): Promise<LockState> {
  let retry = 0;
  for (const t of TIERS) {
    const row = await peek(bucket(t.name, key));
    if (row && row.hits >= t.max) retry = Math.max(retry, Math.ceil((row.endsAt - Date.now()) / 1000));
  }
  return { locked: retry > 0, retryAfterSeconds: Math.max(retry, 0) };
}
/**
 * Take ONE attempt's allowance BEFORE judging a PIN, atomically (migration 20261109140000). The old order (check the lock, judge, then count the failure) let a burst of simultaneous guesses all pass
 * the "not locked yet" check. Here the attempt is counted in both tiers in one database step under a per-key lock; if a tier has already used its allowance the attempt is refused and NOT counted again
 * (no inflation into the 24-hour tier). `lockedNow` = this attempt used the last allowance, so it is judged and everything after it is refused. A correct PIN must call recordSuccess() to clear the count.
 * If the database function is unavailable the same logic runs on this process's counters (single instance only) and the error is logged, never skipped.
 */
export async function reserveAttempt(key: string): Promise<{ allowed: boolean; lock: LockState; lockedNow: boolean }> {
  const b1 = bucket(TIERS[0].name, key), b2 = bucket(TIERS[1].name, key);
  if (!useMemory()) {
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data, error } = await (supabase as any).rpc("attempt_guard_reserve", { p_bucket1: b1, p_window1_ms: TIERS[0].windowMs, p_max1: TIERS[0].max, p_bucket2: b2, p_window2_ms: TIERS[1].windowMs, p_max2: TIERS[1].max });
      if (error) throw new Error(error.message);
      const d = data as { allowed: boolean; locked_now: boolean; retry_seconds: number };
      // mirror the counts locally too, so the fallback below (database unreachable) is never more lenient than the last known state
      if (d.allowed) { await hitMirror(b1, TIERS[0].windowMs); await hitMirror(b2, TIERS[1].windowMs); }
      return { allowed: d.allowed, lock: { locked: !d.allowed || d.locked_now, retryAfterSeconds: Number(d.retry_seconds) || 0 }, lockedNow: d.allowed && d.locked_now };
    } catch (err) { console.error(`[ATTEMPT_GUARD] atomic reserve unavailable (${(err as Error).message}); using this process's counters`); }
  }
  // in-process reserve (JavaScript is single-threaded between awaits, so this block is atomic within one process)
  const now = Date.now(); const rows = [b1, b2].map((b, i) => ({ b, t: TIERS[i], m: mem.get(b) && mem.get(b)!.endsAt > now ? mem.get(b)! : null }));
  const full = rows.filter(r => r.m && r.m.hits >= r.t.max);
  if (full.length) return { allowed: false, lock: { locked: true, retryAfterSeconds: Math.max(1, ...full.map(r => Math.ceil((r.m!.endsAt - now) / 1000))) }, lockedNow: false };
  for (const r of rows) mem.set(r.b, r.m ? { hits: r.m.hits + 1, endsAt: r.m.endsAt } : { hits: 1, endsAt: now + r.t.windowMs });
  const after = rows.map(r => ({ r, m: mem.get(r.b)! })).filter(x => x.m.hits >= x.r.t.max);
  const retry = after.length ? Math.max(...after.map(x => Math.ceil((x.m.endsAt - now) / 1000))) : 0;
  return { allowed: true, lock: { locked: retry > 0, retryAfterSeconds: retry }, lockedNow: retry > 0 };
}
function hitMirror(b: string, windowMs: number): void {
  const now = Date.now(); const m = mem.get(b);
  mem.set(b, m && m.endsAt > now ? { hits: m.hits + 1, endsAt: m.endsAt } : { hits: 1, endsAt: now + windowMs });
}

/** A wrong password / PIN (or a refusal that proved the password right but the device wrong: that is still a PIN oracle, so it counts). */
export async function recordFailure(key: string): Promise<void> { for (const t of TIERS) await hit(bucket(t.name, key), t.windowMs); }
/** A correct password on an acceptable device clears the count. */
export async function recordSuccess(key: string): Promise<void> {
  for (const t of TIERS) {
    const b = bucket(t.name, key); mem.delete(b);
    if (!useMemory()) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      await (supabase as any).rpc("rate_limit_reset", { p_bucket: b }).then(() => undefined, () => undefined);
    }
  }
}
export const lockedMessage = (s: LockState) => { const m = Math.max(1, Math.ceil(s.retryAfterSeconds / 60)); return `Too many incorrect attempts. Please try again in about ${m >= 120 ? `${Math.ceil(m / 60)} hours` : `${m} minute${m === 1 ? "" : "s"}`}.`; };

/**
 * A plain allowance (n actions per window) for requests that are not "failures", such as asking for a code to be sent. Counts every call, shared and persistent like the lockout.
 * Returns whether this call is within the allowance and, if not, how long until the window ends.
 */
export async function consumeAllowance(key: string, windowMs: number, max: number): Promise<{ allowed: boolean; retryAfterSeconds: number }> {
  const b = `allow-${windowMs}:${crypto.createHash("sha256").update(key).digest("hex").slice(0, 32)}`;
  await hit(b, windowMs);
  const row = await peek(b);
  if (!row || row.hits <= max) return { allowed: true, retryAfterSeconds: 0 };
  return { allowed: false, retryAfterSeconds: Math.max(1, Math.ceil((row.endsAt - Date.now()) / 1000)) };
}
