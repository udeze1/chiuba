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
const useMemory = () => process.env.NODE_ENV === "test" || !!process.env.VITEST || process.env.RATE_LIMIT_STORE === "memory";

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
