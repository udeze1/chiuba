import { supabase } from "./supabase";
import { invalidateLostNumberRequests } from "./lostNumberInvalidation";
import { hashPin, verifyPin, dummyVerify, loadPeppers } from "./pinVerifier";
import { isTransactionPinShape } from "./pinPolicy";
import { checkLock, recordSuccess, reserveAttempt, type LockState } from "./attemptGuard";

// ── The Transaction PIN: a 4-digit credential that is completely separate from the Login PIN ─────────────────────────────────────────────────────────────
// Own table (account_transaction_pins), own verifier hashed in its own domain, own pin_version, own lockout counters (key "txpin:<user>", shared across sessions and devices exactly like the
// Login PIN's but never mixed with it). It is never copied from or derived from the Login PIN, and nothing on a Login PIN route consults it (FG-39).
// The two are compared only where the caller has just typed one of them: at creation or change (routes/transactionPin.ts) and at payment confirmation (routes/transactionAuth.ts).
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
  await invalidateLostNumberRequests(userId);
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
