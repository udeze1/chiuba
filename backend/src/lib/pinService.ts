import { supabase } from "./supabase";
import { decodeSupabaseSessionId } from "./deviceTracking";
import { getBoundDevice } from "./deviceBinding";
import { hashPin, verifyPin, loadPeppers, dummyVerify, type Peppers } from "./pinVerifier";
import { isLoginPinShape } from "./pinPolicy";
import { buildLoginPinGuard } from "./loginPinGuard";
import { invalidateLostNumberRequests } from "./lostNumberInvalidation";
import { checkLock, recordFailure, recordSuccess, reserveAttempt, type LockState } from "./attemptGuard";

// Server-side account PIN: records, per-session proofs, and the attempt limits. Routes and middleware use this; nothing else touches account_pins / auth_session_proofs.
// The attempt counter is keyed by the ACCOUNT (not the session, device or IP), lives in the shared database counters, and is cleared only by a correct PIN: signing in again
// with a new phone code does NOT reset it.
export const OTP_FRESH_MS = 10 * 60_000;            // a phone code counts as "fresh" for sensitive steps (PIN reset, change of number) for 10 minutes
const lockKey = (userId: string) => `pin:${userId}`;

export type PinRecord = { verifier: string; pepper_version: number; pin_version: number; pin_length: number };
const UNDEFINED_COLUMN = "42703";                       // Postgres: the pin_length migration (20261109100000) has not been applied to this database
export class PinLengthMigrationRequiredError extends Error { constructor() { super("PIN_LENGTH_MIGRATION_REQUIRED"); this.name = "PinLengthMigrationRequiredError"; } }

export const peppersOrNull = (): Peppers | null => loadPeppers();

export async function getPinRecord(userId: string): Promise<PinRecord | null> {
  const first = await supabase.from("account_pins").select("verifier, pepper_version, pin_version, pin_length").eq("user_id", userId).maybeSingle();
  if (first.error && (first.error as { code?: string }).code === UNDEFINED_COLUMN) {
    // before the pin_length migration every Login PIN is a 4-digit legacy PIN
    const legacy = await supabase.from("account_pins").select("verifier, pepper_version, pin_version").eq("user_id", userId).maybeSingle();
    return legacy.data ? ({ ...(legacy.data as Omit<PinRecord, "pin_length">), pin_length: 4 }) : null;
  }
  return (first.data as PinRecord | null) ?? null;
}

export const sessionIdOf = (authorization: string | undefined): string | null => {
  const token = authorization?.replace("Bearer ", "");
  return token ? decodeSupabaseSessionId(token) : null;
};

type Proof = { session_id: string; user_id: string; otp_verified_at: string | null; pin_verified_at: string | null; pin_version: number | null; device_id: string | null; created_at: string };
export async function getProof(sessionId: string): Promise<Proof | null> {
  const { data } = await supabase.from("auth_session_proofs").select("session_id, user_id, otp_verified_at, pin_verified_at, pin_version, device_id, created_at").eq("session_id", sessionId).maybeSingle();
  return (data as Proof | null) ?? null;
}

// A session that began with a password is marked, so it can never claim an account's first device. For a brand-new customer the account row does not exist when the code is accepted and this table
// requires it, so the phone-code record is written when /auth/verify-identity creates the account (FG-33, 9 December 2026). Absence of a record is therefore NOT proof of safe onboarding.
const NO_SUCH_ACCOUNT = "23503";
export async function recordPasswordSession(userId: string, sessionId: string | null): Promise<void> {
  if (!sessionId) return;                                      // a token with no session id is refused at binding anyway (see below)
  const { error } = await supabase.from("auth_session_proofs").insert({ session_id: sessionId, user_id: userId, otp_verified_at: null, pin_verified_at: null, pin_version: null, device_id: null, updated_at: new Date().toISOString() });
  const code = (error as { code?: string } | null)?.code;
  if (error && code !== NO_SUCH_ACCOUNT && code !== "23505") throw new Error(error.message);      // no account row: there is nothing a device could be bound to
}
/** True when this customer's session is on record WITHOUT a phone code. A lookup failure throws, so the caller refuses. */
export async function sessionRecordedWithoutPhoneCode(userId: string, sessionId: string | null): Promise<boolean> {
  if (!sessionId) return true;
  const { data, error } = await supabase.from("auth_session_proofs").select("otp_verified_at").eq("session_id", sessionId).eq("user_id", userId).maybeSingle();
  if (error) throw new Error(error.message);
  return !!data && !(data as { otp_verified_at: string | null }).otp_verified_at;
}

/** True only when this customer's session is on record WITH an accepted phone code (no time limit: used for an unfinished account). No record, or a password record, is false. A lookup failure throws, so the caller refuses. */
export async function sessionHasPhoneCodeRecord(userId: string, sessionId: string | null): Promise<boolean> {
  if (!sessionId) return false;
  const { data, error } = await supabase.from("auth_session_proofs").select("otp_verified_at").eq("session_id", sessionId).eq("user_id", userId).maybeSingle();
  if (error) throw new Error(error.message);
  return !!(data as { otp_verified_at: string | null } | null)?.otp_verified_at;
}

/** The phone code was just accepted for this session. */
export async function recordOtpProof(sessionId: string | null, userId: string): Promise<void> {
  if (!sessionId) return;
  const now = new Date().toISOString();
  await supabase.from("auth_session_proofs").upsert({ session_id: sessionId, user_id: userId, otp_verified_at: now, pin_verified_at: null, pin_version: null, device_id: null, updated_at: now }, { onConflict: "session_id" });
}

/** The PIN was verified (or set) on the server for THIS session, for this PIN version and the device bound right now (null before the first device is bound). */
export async function markPinVerified(sessionId: string | null, userId: string, pinVersion: number, loginPin?: string): Promise<void> {
  if (!sessionId) return;
  await invalidateLostNumberRequests(userId);                 // covers a PIN set or reset, where nothing was "checked"
  const bound = await getBoundDevice(userId);
  const now = new Date().toISOString();
  const row = { session_id: sessionId, user_id: userId, pin_verified_at: now, pin_version: pinVersion, device_id: bound?.device_id ?? null, updated_at: now };
  // When the caller has just checked (or set) the Login PIN it passes it here ONLY so a session-bound, keyed fingerprint of its 4-digit portions is stored (see loginPinGuard.ts); the PIN itself is never stored.
  const guard = loginPin ? buildLoginPinGuard(sessionId, userId, loginPin) : null;
  if (guard) {
    const { error } = await supabase.from("auth_session_proofs").upsert({ ...row, login_pin_guard: guard }, { onConflict: "session_id" });
    if (!error) return;
    if ((error as { code?: string }).code !== "42703" && !/login_pin_guard/.test(error.message)) throw new Error(error.message);   // the guard column (migration 20261109130000) is not there yet: continue without it
  }
  await supabase.from("auth_session_proofs").upsert(row, { onConflict: "session_id" });
}

/** After the first device is bound for a brand-new customer, the session's verification follows it to that device. */
export async function attachDeviceToProof(sessionId: string | null, userId: string, deviceId: string): Promise<void> {
  if (!sessionId) return;
  await supabase.from("auth_session_proofs").update({ device_id: deviceId, updated_at: new Date().toISOString() }).eq("session_id", sessionId).eq("user_id", userId).is("device_id", null);
}

/** A PIN change or reset ends the verification of every OTHER session of this customer (they must enter the new PIN). */
export async function invalidateOtherSessions(userId: string, keepSessionId: string | null): Promise<void> {
  let q = supabase.from("auth_session_proofs").update({ pin_verified_at: null, pin_version: null, updated_at: new Date().toISOString() }).eq("user_id", userId);   // (a changed Login PIN also makes other sessions' stored portions stale: they expire in 30 minutes and are refused after a version change)
  if (keepSessionId) q = q.neq("session_id", keepSessionId);
  await q;
}

export type SessionPinState = { enrolled: boolean; pinVersion: number | null; pinLength: number | null; verifiedThisSession: boolean; otpFresh: boolean };
/** Everything the server knows about this customer's PIN in this session. A proof counts only if the PIN version and the bound device are still the same. */
export async function sessionPinState(userId: string, sessionId: string | null): Promise<SessionPinState> {
  const rec = await getPinRecord(userId);
  const proof = sessionId ? await getProof(sessionId) : null;
  const mine = !!proof && proof.user_id === userId;
  const otpFresh = mine && !!proof!.otp_verified_at && Date.now() - new Date(proof!.otp_verified_at!).getTime() <= OTP_FRESH_MS;
  if (!rec) return { enrolled: false, pinVersion: null, pinLength: null, verifiedThisSession: false, otpFresh };
  let verified = false;
  if (mine && proof!.pin_verified_at && proof!.pin_version === rec.pin_version) {
    const bound = await getBoundDevice(userId);
    verified = (proof!.device_id ?? null) === (bound?.device_id ?? null);
  }
  return { enrolled: true, pinVersion: rec.pin_version, pinLength: rec.pin_length, verifiedThisSession: verified, otpFresh };
}

export async function currentLock(userId: string): Promise<LockState> { return checkLock(lockKey(userId)); }

export type CheckOutcome =
  | { kind: "ok"; record: PinRecord }
  | { kind: "locked"; lock: LockState }
  | { kind: "wrong"; lock: LockState; justLocked: boolean }
  | { kind: "not_enrolled" }
  | { kind: "unavailable" };

/** Verify a PIN against the account's verifier with the shared lockout. Counts only failures; a correct PIN clears the count. Re-hashes silently when the pepper or cost changed. */
export async function checkAccountPin(userId: string, pin: string): Promise<CheckOutcome> {
  const peppers = peppersOrNull();
  if (!peppers) return { kind: "unavailable" };
  const rec = await getPinRecord(userId);
  if (!rec) { const lock = await currentLock(userId); if (lock.locked) return { kind: "locked", lock }; await dummyVerify(pin, peppers); return { kind: "not_enrolled" }; }
  // The allowance is taken BEFORE the PIN is judged and atomically (attempt_guard_reserve): simultaneous guesses cannot all slip past a "not locked yet" check.
  const rsv = await reserveAttempt(lockKey(userId));
  if (!rsv.allowed) return { kind: "locked", lock: rsv.lock };
  if (!isLoginPinShape(pin) || pin.length !== rec.pin_length) { await dummyVerify("0000", peppers); return { kind: "wrong", lock: rsv.lock, justLocked: rsv.lockedNow }; }
  const res = await verifyPin(pin, rec.verifier, rec.pepper_version, peppers);
  if (!res.ok) return { kind: "wrong", lock: rsv.lock, justLocked: rsv.lockedNow };
  await recordSuccess(lockKey(userId));
  await invalidateLostNumberRequests(userId);
  if (res.needsRehash) {
    const fresh = await hashPin(pin, peppers);
    await supabase.from("account_pins").update({ verifier: fresh.verifier, pepper_version: fresh.pepperVersion, updated_at: new Date().toISOString() }).eq("user_id", userId).eq("pin_version", rec.pin_version);
  }
  return { kind: "ok", record: rec };
}

/**
 * The same PIN check, with its attempts counted on the GIVEN keys instead of the account's normal PIN lock (G1, founder-approved 9 December 2026). Used for a phone that is trying to REPLACE the bound
 * phone: its wrong guesses must never lock the owner's own phone out, so they are charged to a per-claimant-phone key and a per-account ceiling key (the ceiling stops a free new device key from
 * giving unlimited guesses). Every key uses the existing reserve-then-judge allowance (5 wrong in 15 minutes, 15 in 24 hours): no new mechanism and no new numbers. The first key that is exhausted
 * refuses; a correct PIN clears every key it was charged to, and (like any correct PIN) cancels pending lost-number requests. The account's normal lock is neither read nor changed.
 */
export async function checkAccountPinScoped(userId: string, pin: string, keys: string[]): Promise<CheckOutcome> {
  const peppers = peppersOrNull();
  if (!peppers || keys.length === 0) return { kind: "unavailable" };
  const rec = await getPinRecord(userId);
  if (!rec) return { kind: "not_enrolled" };
  let lock: LockState = { locked: false, retryAfterSeconds: 0 }; let lockedNow = false;
  for (const key of keys) {
    const rsv = await reserveAttempt(key);
    if (!rsv.allowed) return { kind: "locked", lock: rsv.lock };
    if (rsv.lock.retryAfterSeconds > lock.retryAfterSeconds) lock = rsv.lock;
    lockedNow = lockedNow || rsv.lockedNow;
  }
  if (!isLoginPinShape(pin) || pin.length !== rec.pin_length) { await dummyVerify("0000", peppers); return { kind: "wrong", lock, justLocked: lockedNow }; }
  const res = await verifyPin(pin, rec.verifier, rec.pepper_version, peppers);
  if (!res.ok) return { kind: "wrong", lock, justLocked: lockedNow };
  for (const key of keys) await recordSuccess(key);
  await invalidateLostNumberRequests(userId);
  return { kind: "ok", record: rec };
}

/** Create the verifier for an account that has none. Returns the new PIN version, or null if one already exists (never overwrites). */
export async function createAccountPin(userId: string, pin: string): Promise<number | null> {
  const peppers = peppersOrNull(); if (!peppers) throw new Error("PIN secret not configured");
  const { verifier, pepperVersion } = await hashPin(pin, peppers);
  let { error } = await supabase.from("account_pins").insert({ user_id: userId, verifier, pepper_version: pepperVersion, pin_version: 1, pin_length: pin.length });
  if (error && (error as { code?: string }).code === UNDEFINED_COLUMN) {
    if (pin.length !== 4) throw new PinLengthMigrationRequiredError();           // a 6-digit PIN cannot be recorded without the migration: refuse rather than store it wrongly
    ({ error } = await supabase.from("account_pins").insert({ user_id: userId, verifier, pepper_version: pepperVersion, pin_version: 1 }));
  }
  if (error) { if ((error as { code?: string }).code === "23505") return null; throw new Error(error.message); }
  return 1;
}

/** Replace the PIN (change or reset): new verifier, version + 1. Returns the new version. */
export async function replaceAccountPin(userId: string, newPin: string, currentVersion: number | null): Promise<number> {
  const peppers = peppersOrNull(); if (!peppers) throw new Error("PIN secret not configured");
  const { verifier, pepperVersion } = await hashPin(newPin, peppers);
  if (currentVersion === null) { const v = await createAccountPin(userId, newPin); if (v !== null) return v; const again = await getPinRecord(userId); currentVersion = again?.pin_version ?? 1; }
  const next = currentVersion + 1;
  const base = { verifier, pepper_version: pepperVersion, pin_version: next, updated_at: new Date().toISOString() };
  let { data, error } = await supabase.from("account_pins").update({ ...base, pin_length: newPin.length }).eq("user_id", userId).eq("pin_version", currentVersion).select("pin_version");
  if (error && (error as { code?: string }).code === UNDEFINED_COLUMN) {
    if (newPin.length !== 4) throw new PinLengthMigrationRequiredError();
    ({ data, error } = await supabase.from("account_pins").update(base).eq("user_id", userId).eq("pin_version", currentVersion).select("pin_version"));
  }
  if (error) throw new Error(error.message);
  if (!data || data.length !== 1) throw new Error("PIN changed concurrently; try again");        // optimistic version check: two simultaneous changes cannot both win
  await recordSuccess(lockKey(userId));                  // a deliberate, authorised PIN change starts the counter fresh
  return next;
}
