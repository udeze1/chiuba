import crypto from "node:crypto";
import { supabase } from "./supabase";
import { loadPeppers } from "./pinVerifier";
import { loginPinWindows } from "./pinPolicy";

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

export type GuardVerdict = "ok" | "conflict" | "no_guard";
/**
 * Is this candidate Transaction PIN equal to, or contained in, the Login PIN proven in THIS session?
 * "no_guard" = the session has no (or an expired) record, so the comparison cannot be made: the caller must refuse and ask for the normal Login PIN sign-in check (never skip the comparison).
 */
export async function checkTransactionPinAgainstLoginPin(sessionId: string | null, userId: string, candidate: string): Promise<GuardVerdict> {
  if (!sessionId) return "no_guard";
  const { data, error } = await supabase.from("auth_session_proofs").select("login_pin_guard").eq("session_id", sessionId).eq("user_id", userId).maybeSingle();
  if (error) return "no_guard";                                              // includes the column not existing yet: fail closed
  const g = (data as { login_pin_guard?: Guard | null } | null)?.login_pin_guard;
  if (!g || !Array.isArray(g.h) || Date.now() - new Date(g.at).getTime() > TTL_MS) return "no_guard";
  const peppers = loadPeppers(); const secret = peppers?.secrets.get(g.v);
  if (!secret) return "no_guard";
  const probe = mac(secret, sessionId, userId, candidate);
  return g.h.some(x => x.length === probe.length && crypto.timingSafeEqual(Buffer.from(x), Buffer.from(probe))) ? "conflict" : "ok";
}

export async function clearLoginPinGuard(sessionId: string | null, userId: string): Promise<void> {
  if (!sessionId) return;
  await supabase.from("auth_session_proofs").update({ login_pin_guard: null }).eq("session_id", sessionId).eq("user_id", userId);
}
