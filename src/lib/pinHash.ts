import { pbkdf2Async } from "@noble/hashes/pbkdf2";
import { sha256 } from "@noble/hashes/sha2";
import { bytesToHex, hexToBytes, utf8ToBytes } from "@noble/hashes/utils";

// ── How the 4-digit PIN is kept on the phone ────────────────────────────────────────────────────────────────────────────────────────────────────────────
// The PIN is a LOCAL gate: it never leaves the phone and the server never sees it or anything derived from it. It is stored as a salted PBKDF2-HMAC-SHA256 record (a standard,
// audited construction from @noble/hashes, already part of this app's dependency tree through @noble/curves) inside the platform secure store (iOS Keychain / Android
// Keystore, this-device-only, excluded from backups; see session.ts). Honest limits: a 4-digit PIN has only 10,000 possibilities, so NO hash can resist someone who can
// read the secure store AND run guesses offline; the protection is that the record is not readable without breaking the platform's secure storage, that every wrong try on
// the phone is counted and delayed (pinLockout.ts), and that the PIN unlocks nothing on the server by itself (money needs the session AND this phone's device key).
// What this change adds over the old bare SHA-256: a random salt per PIN (no shared lookup table, same PIN gives different records), a work factor that is stored with the
// record and can be raised later, constant-time comparison, and a transparent upgrade of the old format at the next correct PIN entry.
//
// Record format:  pbkdf2-sha256$<iterations>$<salt hex>$<hash hex>      (the old format is just 64 hex characters of SHA-256(pin) and is still accepted, then replaced)
export const PIN_KDF_ITERATIONS = 20_000;
const PREFIX = "pbkdf2-sha256";
const SALT_BYTES = 16, HASH_BYTES = 32;
const HEX = /^[0-9a-f]+$/;

export type RandomBytes = (n: number) => Uint8Array;

const derive = (pin: string, salt: Uint8Array, iterations: number): Promise<Uint8Array> =>
  pbkdf2Async(sha256, utf8ToBytes(pin), salt, { c: iterations, dkLen: HASH_BYTES });

/** Constant-time equality of two byte strings of the same length. */
function equalBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

/** A fresh salted record for this PIN. */
export async function createPinRecord(pin: string, rand: RandomBytes, iterations: number = PIN_KDF_ITERATIONS): Promise<string> {
  const salt = rand(SALT_BYTES);
  const hash = await derive(pin, salt, iterations);
  return `${PREFIX}$${iterations}$${bytesToHex(salt)}$${bytesToHex(hash)}`;
}

export type PinCheck = { ok: boolean; /** set when the PIN was right and the stored record should be replaced with this stronger one */ upgradedRecord?: string };

/**
 * Check a PIN against a stored record. Accepts the current format and the legacy bare SHA-256. A malformed or unknown record never matches. When the PIN is right and the
 * record is legacy or uses fewer iterations than today's setting, `upgradedRecord` carries the replacement to save.
 */
export async function checkPinRecord(pin: string, record: string | null, rand: RandomBytes, iterations: number = PIN_KDF_ITERATIONS): Promise<PinCheck> {
  if (!record || typeof pin !== "string") return { ok: false };
  if (HEX.test(record) && record.length === 64) {                                   // legacy: SHA-256(pin) as hex
    const ok = equalBytes(sha256(utf8ToBytes(pin)), hexToBytes(record));
    return ok ? { ok: true, upgradedRecord: await createPinRecord(pin, rand, iterations) } : { ok: false };
  }
  const parts = record.split("$");
  if (parts.length !== 4 || parts[0] !== PREFIX) return { ok: false };
  const stored = Number(parts[1]);
  if (!Number.isInteger(stored) || stored < 1 || stored > 10_000_000) return { ok: false };
  if (!HEX.test(parts[2]) || parts[2].length !== SALT_BYTES * 2 || !HEX.test(parts[3]) || parts[3].length !== HASH_BYTES * 2) return { ok: false };
  const ok = equalBytes(await derive(pin, hexToBytes(parts[2]), stored), hexToBytes(parts[3]));
  if (!ok) return { ok: false };
  return stored < iterations ? { ok: true, upgradedRecord: await createPinRecord(pin, rand, iterations) } : { ok: true };
}

/** Is this a stored record this module can ever verify? (Used to avoid treating junk as "a PIN exists".) */
export const isPinRecord = (record: string | null): boolean => !!record && ((HEX.test(record) && record.length === 64) || (record.split("$").length === 4 && record.startsWith(`${PREFIX}$`)));

/** Does the PIN stored on this phone belong to this account? A PIN with no recorded owner, or another account's, is never inherited. */
export const pinOwnerMatches = (owner: string | null, userId: string): boolean => owner !== null && owner === userId;
