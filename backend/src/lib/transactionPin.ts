import { supabase } from "./supabase";
import { hashPin, verifyPin, dummyVerify, loadPeppers } from "./pinVerifier";
import { isTransactionPinShape, loginPinWindows } from "./pinPolicy";
import { checkLock, recordFailure, recordSuccess, reserveAttempt, type LockState } from "./attemptGuard";

// ── The Transaction PIN: a 4-digit credential that is completely separate from the Login PIN ─────────────────────────────────────────────────────────────
// Own table (account_transaction_pins), own verifier hashed in its own domain, own pin_version, own lockout counters (key "txpin:<user>", shared across sessions and devices exactly like the
// Login PIN's but never mixed with it). It is never copied from, derived from or compared with the Login PIN here; the only comparison is the one at creation, made from the Login PIN the
// customer just typed (see routes/transactionPin.ts). A locked Transaction PIN does not lock login, and a locked Login PIN does not lock this.
const lockKey = (userId: string) => `txpin:${userId}`;
const MISSING_TABLE = ["42P01", "PGRST205"];                // the transaction-authorisation migration (20261109110000) has not been applied to this database
export class TransactionPinUnavailableError extends Error { constructor() { super("TRANSACTION_AUTH_MIGRATION_REQUIRED"); this.name = "TransactionPinUnavailableError"; } }

export type TransactionPinRecord = { verifier: string; pepper_version: number; pin_version: number };

export async function getTransactionPinRecord(userId: string): Promise<TransactionPinRecord | null> {
  const { data, error } = await supabase.from("account_transaction_pins").select("verifier, pepper_version, pin_version").eq("user_id", userId).maybeSingle();
  if (error && MISSING_TABLE.includes((error as { code?: string }).code ?? "")) throw new TransactionPinUnavailableError();
  if (error) throw new Error(error.message);
  return (data as TransactionPinRecord | null) ?? null;
}

export const currentTransactionLock = (userId: string): Promise<LockState> => checkLock(lockKey(userId));

export type TxCheckOutcome =
  | { kind: "ok"; record: TransactionPinRecord }
  | { kind: "locked"; lock: LockState }
  | { kind: "wrong"; lock: LockState; justLocked: boolean }
  | { kind: "not_enrolled" }
  | { kind: "unavailable" };

/** Verify a Transaction PIN with its own lockout. Counts only failures; a correct PIN clears the count. */
export async function checkTransactionPin(userId: string, pin: string): Promise<TxCheckOutcome> {
  const peppers = loadPeppers();
  if (!peppers) return { kind: "unavailable" };
  let rec: TransactionPinRecord | null;
  try { rec = await getTransactionPinRecord(userId); } catch (e) { if (e instanceof TransactionPinUnavailableError) return { kind: "unavailable" }; throw e; }
  if (!rec) { await dummyVerify(pin, peppers, "transaction"); return { kind: "not_enrolled" }; }
  // The allowance is taken BEFORE the PIN is judged and atomically (attempt_guard_reserve): simultaneous guesses cannot all slip past a "not locked yet" check.
  const rsv = await reserveAttempt(lockKey(userId));
  if (!rsv.allowed) return { kind: "locked", lock: rsv.lock };
  if (!isTransactionPinShape(pin)) { await dummyVerify("0000", peppers, "transaction"); return { kind: "wrong", lock: rsv.lock, justLocked: rsv.lockedNow }; }
  const res = await verifyPin(pin, rec.verifier, rec.pepper_version, peppers, "transaction");
  if (!res.ok) return { kind: "wrong", lock: rsv.lock, justLocked: rsv.lockedNow };
  await recordSuccess(lockKey(userId));
  if (res.needsRehash) {
    const fresh = await hashPin(pin, peppers, "transaction");
    await supabase.from("account_transaction_pins").update({ verifier: fresh.verifier, pepper_version: fresh.pepperVersion, updated_at: new Date().toISOString() }).eq("user_id", userId).eq("pin_version", rec.pin_version);
  }
  return { kind: "ok", record: rec };
}

/** Create the Transaction PIN for an account that has none. Returns the version, or null if one already exists (never overwrites). */
export async function createTransactionPin(userId: string, pin: string): Promise<number | null> {
  const peppers = loadPeppers(); if (!peppers) throw new Error("PIN secret not configured");
  const { verifier, pepperVersion } = await hashPin(pin, peppers, "transaction");
  const { error } = await supabase.from("account_transaction_pins").insert({ user_id: userId, verifier, pepper_version: pepperVersion, pin_version: 1 });
  if (error) {
    const code = (error as { code?: string }).code ?? "";
    if (code === "23505") return null;
    if (MISSING_TABLE.includes(code)) throw new TransactionPinUnavailableError();
    throw new Error(error.message);
  }
  return 1;
}

/** Change or reset the Transaction PIN: new verifier, version + 1 (optimistic check). Clears this credential's lockout. Never touches the Login PIN. */
export async function replaceTransactionPin(userId: string, newPin: string, currentVersion: number): Promise<number> {
  const peppers = loadPeppers(); if (!peppers) throw new Error("PIN secret not configured");
  const { verifier, pepperVersion } = await hashPin(newPin, peppers, "transaction");
  const next = currentVersion + 1;
  const { data, error } = await supabase.from("account_transaction_pins").update({ verifier, pepper_version: pepperVersion, pin_version: next, updated_at: new Date().toISOString() })
    .eq("user_id", userId).eq("pin_version", currentVersion).select("pin_version");
  if (error) throw new Error(error.message);
  if (!data || data.length !== 1) throw new Error("Transaction PIN changed concurrently; try again");
  await recordSuccess(lockKey(userId));
  return next;
}

export type LoginPinOverlap = { kind: "ok" } | { kind: "overlap"; lock: LockState } | { kind: "locked"; lock: LockState };
/**
 * Reverse direction of "the Transaction PIN may not be part of the Login PIN": a NEW Login PIN (change, upgrade, reset) must not contain this customer's existing Transaction PIN.
 * Checks each contiguous 4-digit portion of the new Login PIN against the stored Transaction PIN verifier (at most three one-way checks). Because this is a yes/no question about the Transaction
 * PIN, it must not be a free guessing oracle: while the Transaction PIN is locked it is not answered, and every "yes" counts as a wrong Transaction PIN attempt against the same lockout.
 */
export async function checkNewLoginPinAgainstTransactionPin(userId: string, newLoginPin: string): Promise<LoginPinOverlap> {
  const peppers = loadPeppers(); if (!peppers) return { kind: "ok" };
  let rec: TransactionPinRecord | null;
  try { rec = await getTransactionPinRecord(userId); } catch { return { kind: "ok" }; }
  if (!rec) return { kind: "ok" };
  const lock = await checkLock(lockKey(userId)); if (lock.locked) return { kind: "locked", lock };
  for (const w of loginPinWindows(newLoginPin)) {
    if (isTransactionPinShape(w) && (await verifyPin(w, rec.verifier, rec.pepper_version, peppers, "transaction")).ok) {
      await recordFailure(lockKey(userId)); return { kind: "overlap", lock: await checkLock(lockKey(userId)) };
    }
  }
  return { kind: "ok" };
}
