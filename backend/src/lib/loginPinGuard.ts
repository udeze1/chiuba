import crypto from "node:crypto";
import { supabase } from "./supabase";
import { loadPeppers } from "./pinVerifier";
import { loginPinWindows } from "./pinPolicy";
import { ingestSystemEvent } from "./systemIntelligence";

// ── Keeping the Transaction PIN different from the Login PIN WITHOUT asking for the Login PIN again ─────────────────────────────────────────────────────
// Founder decision (2026-11-09, final): the first Transaction PIN is created during an authenticated session with no extra Login PIN prompt. The rule "the Transaction PIN may not equal or be
// contained in the Login PIN" still has to hold, and the stored Login PIN is a slow one-way hash that cannot be searched. So at the moment the Login PIN is typed and checked for THIS session
// (sign-in, enrol, set, change, upgrade, reset: the only moments the server legitimately holds it), the server also stores, on that session's proof row only:
//     keyed hashes (HMAC-SHA256 with the server-side PIN pepper, salted with the session id and customer id) of every contiguous 4-digit portion of the Login PIN
//     (the three windows of a 6-digit PIN; the whole PIN for a legacy 4-digit one).
// They are useless without the pepper (which is never in the database), are bound to one session, expire after 30 minutes, and are deleted when the Transaction PIN is created or when the
// Login PIN changes. Nothing here can reveal the Login PIN to someone who has only the database, and the Login PIN's own verifier is untouched.
const TTL_MS = 30 * 60_000;
export type Guard = { v: number; at: string; h: string[] };

const mac = (secret: Buffer, sessionId: string, userId: string, portion: string): string =>
  crypto.createHmac("sha256", secret).update(`txpin-guard:${sessionId}:${userId}:${portion}`).digest("base64url");

/** Value to store on the session proof row for this Login PIN; null if the PIN secret is not configured. */
export function buildLoginPinGuard(sessionId: string, userId: string, loginPin: string): Guard | null {
  const peppers = loadPeppers(); if (!peppers) return null;
  const secret = peppers.secrets.get(peppers.current)!;
  return { v: peppers.current, at: new Date().toISOString(), h: loginPinWindows(loginPin).map(w => mac(secret, sessionId, userId, w)) };
}

export type GuardVerdict = "ok" | "conflict" | "no_guard" | "lookup_failed" | "key_missing";
/**
 * Is this candidate Transaction PIN equal to, or contained in, the Login PIN proven in THIS session?
 * "no_guard" = the session has no (or an expired) record, so the comparison cannot be made: the caller must refuse and ask for the normal Login PIN sign-in check (never skip the comparison).
 * "lookup_failed" = the record could not be read (database error, including a missing column); "key_missing" = the server-side PIN secret for that record is not available. Both are INFRASTRUCTURE failures:
 * the caller must refuse and report them (reportOverlapCheckFailure); asking for the Login PIN again would not fix them (FG-39, 9 December 2026).
 */
export async function checkTransactionPinAgainstLoginPin(sessionId: string | null, userId: string, candidate: string, opts: { ignoreExpiry?: boolean } = {}): Promise<GuardVerdict> {
  if (!sessionId) return "no_guard";
  const { data, error } = await supabase.from("auth_session_proofs").select("login_pin_guard").eq("session_id", sessionId).eq("user_id", userId).maybeSingle();
  if (error) return "lookup_failed";                                         // includes the column not existing yet: fail closed
  const g = (data as { login_pin_guard?: Guard | null } | null)?.login_pin_guard;
  if (!g || !Array.isArray(g.h) || (!opts.ignoreExpiry && Date.now() - new Date(g.at).getTime() > TTL_MS)) return "no_guard";   // expiry limits CREATING a PIN; detecting a conflict may use an older record of this session
  const peppers = loadPeppers(); const secret = peppers?.secrets.get(g.v);
  if (!secret) return "key_missing";
  const probe = mac(secret, sessionId, userId, candidate);
  return g.h.some(x => x.length === probe.length && crypto.timingSafeEqual(Buffer.from(x), Buffer.from(probe))) ? "conflict" : "ok";
}

type OverlapFailureKind = "lookup_failed" | "key_missing";
// FG-39 (founder-approved batch A, 9 December 2026). The 5-minute window is started ONLY by an event that was actually recorded: a failed insert used to start it too, so a recording that failed (for example during a
// database outage) also silenced the next attempt even after the database recovered. At most ONE insert per kind is in flight at a time, so a burst of refusals cannot send a burst of duplicate inserts. A failed insert
// leaves the window unstarted: the next refusal tries again (at most one attempt at a time). State and counters are in this process only (a restart starts empty).
const lastRecorded = new Map<OverlapFailureKind, number>();
const insertInFlight = new Set<OverlapFailureKind>();
const zeroCounts = (): Record<OverlapFailureKind, number> => ({ lookup_failed: 0, key_missing: 0 });
const counters = { refused: zeroCounts(), recorded: zeroCounts(), unrecorded: zeroCounts(), throttled: zeroCounts(), skippedInFlight: zeroCounts() };
/** Read-only, in-process counts since this process started, per kind. Contains no customer data. Not exposed by any route: /health is public and deliberately minimal, and the admin ops routes are a frozen layer (wiring is a separate decision). */
export function getOverlapCheckCounters(): { refused: Record<OverlapFailureKind, number>; recorded: Record<OverlapFailureKind, number>; unrecorded: Record<OverlapFailureKind, number>; throttled: Record<OverlapFailureKind, number>; skippedInFlight: Record<OverlapFailureKind, number> } {
  return { refused: { ...counters.refused }, recorded: { ...counters.recorded }, unrecorded: { ...counters.unrecorded }, throttled: { ...counters.throttled }, skippedInFlight: { ...counters.skippedInFlight } };
}
/** Records an infrastructure failure of the overlap check as an open high-severity system event (the ops System Health list), at most once per 5 minutes per kind once one has been recorded. It never contains a PIN. A push alert to staff needs a new notification event (frozen registry): not built. */
export function reportOverlapCheckFailure(kind: OverlapFailureKind, userId: string, now: number = Date.now()): void {
  counters.refused[kind]++;
  console.error(`[TX_PIN_OVERLAP_CHECK] ${kind}: the payment was refused`);
  if (lastRecorded.has(kind) && now - lastRecorded.get(kind)! < 5 * 60_000) { counters.throttled[kind]++; return; }
  if (insertInFlight.has(kind)) { counters.skippedInFlight[kind]++; return; }
  insertInFlight.add(kind);
  ingestSystemEvent({ event_type: "tx_pin_overlap_check_unavailable", source_layer: 18, entity_type: "user", entity_id: userId, severity: "high", metadata: { reason: kind } })
    .then(() => { lastRecorded.set(kind, now); counters.recorded[kind]++; })
    .catch(e => { counters.unrecorded[kind]++; console.error("[TX_PIN_OVERLAP_CHECK] could not record the system event:", (e as Error).message, `(refusals not recorded in this process: ${counters.unrecorded[kind]})`); })
    .finally(() => { insertInFlight.delete(kind); });
}

export async function clearLoginPinGuard(sessionId: string | null, userId: string): Promise<void> {
  if (!sessionId) return;
  await supabase.from("auth_session_proofs").update({ login_pin_guard: null }).eq("session_id", sessionId).eq("user_id", userId);
}
