import crypto from "node:crypto";
import { isLoginPinShape, isTransactionPinShape } from "./pinPolicy";

// ── Account PIN verifier ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
// One PIN per customer, checked by the server so it works on any phone. Construction (all standard primitives, nothing invented):
//     key      = HMAC-SHA256( server pepper , PIN )            the pepper is a secret that is NOT in the database
//     verifier = scrypt( key , random 16-byte salt , N, r, p ) stored as  scrypt$N$r$p$salt$hash   (base64), the parameters travel with the record
// Why both: the salt makes every record unique; the pepper means a stolen database alone cannot be used to guess PINs offline; scrypt makes each guess cost real time and
// memory. The PIN has only 10,000 possibilities, so the decisive protection is the ONLINE limit (lockout in attemptGuard, only reachable with an OTP-proven, device-bound
// session) and keeping the pepper in the backend secret manager. If the database AND the pepper were both stolen, a 4-digit PIN could be recovered instantly: that residual
// risk is stated, not hidden.
//
// Pepper rotation: peppers are versioned (PIN_PEPPER_V1, PIN_PEPPER_V2, ... and PIN_PEPPER_CURRENT). A record remembers the version it was made with; a correct PIN entered
// against an older version is silently re-hashed with the current one. To rotate: add the new version, point CURRENT at it, keep the old version until every active customer has
// signed in once (or until their next PIN reset), then remove it. A removed pepper means those PINs can no longer be verified and the customers use the normal PIN reset.
export type Peppers = { current: number; secrets: Map<number, Buffer> };
export type VerifyResult = { ok: boolean; needsRehash: boolean };

export type PinDomain = "login" | "transaction";
const PIN_FORMAT = /^\d{4}$/;
/** Legacy name, kept for callers that mean "a 4-digit PIN". New code uses the validators in pinPolicy.ts. */
export const isValidPinFormat = (pin: unknown): pin is string => typeof pin === "string" && PIN_FORMAT.test(pin);
const shapeFor = (domain: PinDomain) => (domain === "transaction" ? isTransactionPinShape : isLoginPinShape);

function decodeSecret(raw: string): Buffer | null {
  const v = raw.trim();
  const buf = /^[0-9a-fA-F]{64,}$/.test(v) ? Buffer.from(v, "hex") : Buffer.from(v, "base64");
  return buf.length >= 32 ? buf : null;                                   // at least 256 bits
}

/** Peppers from the environment (the backend secret manager injects these). Returns null if none is usable: PIN features then FAIL CLOSED. */
export function loadPeppers(env: Record<string, string | undefined> = process.env): Peppers | null {
  const secrets = new Map<number, Buffer>();
  for (const [k, v] of Object.entries(env)) {
    const m = /^PIN_PEPPER_V(\d{1,3})$/.exec(k);
    if (!m || !v) continue;
    const secret = decodeSecret(v);
    if (secret) secrets.set(Number(m[1]), secret);
  }
  const current = Number(env.PIN_PEPPER_CURRENT);
  if (!Number.isInteger(current) || current < 1 || !secrets.has(current)) return null;
  return { current, secrets };
}

/** Why the peppers are unusable, for the boot gate (never prints a secret). */
export function pepperProblem(env: Record<string, string | undefined> = process.env): string | null {
  const present = Object.keys(env).filter(k => /^PIN_PEPPER_V\d{1,3}$/.test(k) && env[k]);
  if (present.length === 0) return "no PIN_PEPPER_V<n> secret is set";
  const current = Number(env.PIN_PEPPER_CURRENT);
  if (!Number.isInteger(current) || current < 1) return "PIN_PEPPER_CURRENT is not set to a version number";
  if (!env[`PIN_PEPPER_V${current}`]) return `PIN_PEPPER_CURRENT=${current} but PIN_PEPPER_V${current} is not set`;
  return loadPeppers(env) ? null : "the current pepper must be at least 32 random bytes (64 hex characters or base64)";
}

const scryptParams = () => {
  const log2 = Math.min(18, Math.max(14, Number(process.env.PIN_SCRYPT_LOG2N) || 16));   // default N = 2^16 (about 64 MB, 0.4 s on the development PC); tune on production hardware
  return { N: 2 ** log2, r: 8, p: 1 };
};
const MAXMEM = 256 * 1024 * 1024;

const derive = (key: Buffer, salt: Buffer, N: number, r: number, p: number): Promise<Buffer> =>
  new Promise((resolve, reject) => crypto.scrypt(key, salt, 32, { N, r, p, maxmem: MAXMEM }, (e, k) => (e ? reject(e) : resolve(k))));
// Login keeps the original construction (existing verifiers stay valid); the Transaction PIN is hashed in a different domain so equal digits never give related hashes.
const pepperKey = (pin: string, pepper: Buffer, domain: PinDomain = "login"): Buffer => crypto.createHmac("sha256", pepper).update(domain === "transaction" ? "chiuba-transaction-pin-v1:" + pin : pin, "utf8").digest();

export async function hashPin(pin: string, peppers: Peppers, domain: PinDomain = "login"): Promise<{ verifier: string; pepperVersion: number }> {
  if (!shapeFor(domain)(pin)) throw new Error(domain === "transaction" ? "Transaction PIN must be 4 digits" : "Login PIN must be 4 or 6 digits");
  const { N, r, p } = scryptParams();
  const salt = crypto.randomBytes(16);
  const hash = await derive(pepperKey(pin, peppers.secrets.get(peppers.current)!, domain), salt, N, r, p);
  return { verifier: `scrypt$${N}$${r}$${p}$${salt.toString("base64")}$${hash.toString("base64")}`, pepperVersion: peppers.current };
}

/** Constant-time check. Never throws on bad input; a malformed record, an unknown pepper version or a wrong PIN all simply return ok:false. */
export async function verifyPin(pin: string, verifier: string, pepperVersion: number, peppers: Peppers, domain: PinDomain = "login"): Promise<VerifyResult> {
  const fail = { ok: false, needsRehash: false };
  if (!shapeFor(domain)(pin)) return fail;
  const parts = verifier.split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") return fail;
  const N = Number(parts[1]), r = Number(parts[2]), p = Number(parts[3]);
  if (!Number.isInteger(N) || N < 2 ** 12 || N > 2 ** 20 || (N & (N - 1)) !== 0 || r !== 8 || p !== 1) return fail;
  const pepper = peppers.secrets.get(pepperVersion);
  if (!pepper) return fail;
  let salt: Buffer, expected: Buffer;
  try { salt = Buffer.from(parts[4], "base64"); expected = Buffer.from(parts[5], "base64"); } catch { return fail; }
  if (salt.length !== 16 || expected.length !== 32) return fail;
  const actual = await derive(pepperKey(pin, pepper, domain), salt, N, r, p);
  if (!crypto.timingSafeEqual(actual, expected)) return fail;
  return { ok: true, needsRehash: pepperVersion !== peppers.current || N !== scryptParams().N };
}

/** Spends the same time as a real check, so an unenrolled account is not distinguishable by speed. */
export async function dummyVerify(pin: string, peppers: Peppers, domain: PinDomain = "login"): Promise<void> {
  const { N, r, p } = scryptParams();
  await derive(pepperKey(shapeFor(domain)(pin) ? pin : "0000", peppers.secrets.get(peppers.current)!, domain), Buffer.alloc(16, 1), N, r, p);
}
