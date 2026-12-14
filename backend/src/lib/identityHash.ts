// Stage 3 (Batch 5, D-S3-01): keyed, versioned hashing of BVN / NIN, DORMANT until a production key exists and activation is approved.
//   version 1  = the legacy unkeyed SHA-256 of the number (what every existing row holds). Permanent: matched forever while any version-1 row exists.
//   version 2+ = HMAC-SHA-256(key_vN, "<TYPE>:" + digits), hex, 64 characters (same column shape).
// Nothing in this module generates, stores, prints or logs a key. Keys are read from the process environment only (the production secret store injects them):
//   IDENTITY_HASH_ACTIVE_VERSION=2          which version new hashes use (absent = key-less: only the legacy hash exists and the system behaves exactly as before)
//   IDENTITY_HASH_PEPPER_V2=<hex or base64 of at least 32 random bytes>      one variable per version, so old versions stay available for matching during rotation
//   IDENTITY_HASH_KCV_V2=<16 hex characters>        the key check value recorded in the register; when present, a key that does not reproduce it is refused (prevents a wrong key orphaning every claim)
import crypto from "node:crypto";

export type IdentityType = "BVN" | "NIN";
const MIN_KEY_BYTES = 32;
const VERSION_VARS = /^IDENTITY_HASH_PEPPER_V(\d{1,3})$/;

export type KeyVersion = { version: number; key: Buffer };
export type Keyring = { active: KeyVersion | null; versions: Map<number, KeyVersion>; problems: string[] };

/** Digits only, exactly 11. Returns null for anything else (the caller treats null as an invalid number). */
export function normaliseIdentifier(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const d = value.replace(/[\s-]/g, "");
  return /^\d{11}$/.test(d) ? d : null;
}

/** The legacy hash EXACTLY as the application has always computed it: SHA-256 of the presented string, no type prefix, no key. */
export function legacyIdentityHash(value: string): string { return crypto.createHash("sha256").update(value).digest("hex"); }

export function keyedIdentityHash(key: Buffer, type: IdentityType, digits: string): string { return crypto.createHmac("sha256", key).update(`${type}:${digits}`).digest("hex"); }

/** First 16 hex characters of HMAC(key, "chiuba-key-check-vN"). A recovered key is correct only if it reproduces the value recorded in the register; nobody reads the key to verify it. */
export function keyCheckValue(key: Buffer, version: number): string { return crypto.createHmac("sha256", key).update(`chiuba-key-check-v${version}`).digest("hex").slice(0, 16); }

function decodeKey(raw: string): Buffer | null {
  const s = raw.trim();
  if (/^[0-9a-fA-F]+$/.test(s) && s.length % 2 === 0) { const b = Buffer.from(s, "hex"); if (b.length >= MIN_KEY_BYTES) return b; }
  try { const b = Buffer.from(s, "base64"); if (b.length >= MIN_KEY_BYTES && /^[A-Za-z0-9+/=_-]+$/.test(s)) return b; } catch { /* not base64 */ }
  return null;
}

/** Reads the key ring from an environment object. Problems are described WITHOUT any key material. */
export function loadKeyring(env: Record<string, string | undefined> = process.env): Keyring {
  const versions = new Map<number, KeyVersion>(); const problems: string[] = [];
  for (const [name, raw] of Object.entries(env)) {
    const m = VERSION_VARS.exec(name); if (!m || !raw) continue;
    const version = Number(m[1]);
    if (version < 2) { problems.push(`${name}: versions below 2 are reserved for the legacy hash`); continue; }
    const key = decodeKey(raw);
    if (!key) { problems.push(`${name}: not a hex or base64 value of at least ${MIN_KEY_BYTES} bytes`); continue; }
    const expected = env[`IDENTITY_HASH_KCV_V${version}`];
    if (expected && keyCheckValue(key, version) !== expected.trim().toLowerCase()) { problems.push(`${name}: the key does not reproduce its recorded key check value`); continue; }
    versions.set(version, { version, key });
  }
  const wanted = env.IDENTITY_HASH_ACTIVE_VERSION;
  let active: KeyVersion | null = null;
  if (wanted !== undefined && wanted !== "") {
    const v = Number(wanted);
    if (!Number.isInteger(v) || v < 2) problems.push("IDENTITY_HASH_ACTIVE_VERSION must be an integer of 2 or more");
    else if (!versions.has(v)) problems.push(`IDENTITY_HASH_ACTIVE_VERSION=${v} but no valid key is configured for that version`);
    else active = versions.get(v)!;
  }
  return { active, versions, problems };
}

/** For the production start-up check (prepared, NOT wired into boot until the production secret store exists and activation is approved). */
export function identityHashingReadiness(env: Record<string, string | undefined> = process.env): { ready: boolean; keyed: boolean; problems: string[] } {
  const k = loadKeyring(env);
  const problems = [...k.problems];
  if (!k.active && !problems.length) problems.push("no active keyed version is configured (IDENTITY_HASH_ACTIVE_VERSION and IDENTITY_HASH_PEPPER_V<N>)");
  return { ready: problems.length === 0, keyed: !!k.active, problems };
}
export function assertIdentityHashingReadyForProduction(env: Record<string, string | undefined> = process.env): void {
  const r = identityHashingReadiness(env); if (!r.ready) throw new Error(`Identity hashing is not ready for production: ${r.problems.join("; ")}`);
}

/**
 * Production boot check (Batch 5). PURE: reads only the environment object it is given, performs no database or network call and no write, and never includes key material in a message.
 *  - any environment: a configured but INVALID key ring (bad key, wrong key check value, bad active version) is fatal: a misconfigured key must never start and silently serve a different hash;
 *  - production: a keyed ring must be ACTIVE and valid, the key check value of the active version must be set (so a mistyped key is detected), and IDENTITY_HASH_REQUIRE_KEYED must be "true" (no downgrade path).
 * Outside production an absent key is allowed (legacy unkeyed hashing, today everywhere). Returns null when the configuration is acceptable.
 */
export function identityHashBootIssue(env: Record<string, string | undefined>, production: boolean): { fatal: true; problems: string[] } | null {
  const ring = loadKeyring(env); const problems = [...ring.problems];
  if (production) {
    if (!ring.active && !problems.length) problems.push("no active keyed version is configured (IDENTITY_HASH_ACTIVE_VERSION and IDENTITY_HASH_PEPPER_V<N>)");
    if (ring.active && !(env[`IDENTITY_HASH_KCV_V${ring.active.version}`] ?? "").trim()) problems.push(`IDENTITY_HASH_KCV_V${ring.active.version} (key check value) is required in production`);
    if (env.IDENTITY_HASH_REQUIRE_KEYED !== "true") problems.push("IDENTITY_HASH_REQUIRE_KEYED must be \"true\" in production");
  }
  return problems.length ? { fatal: true, problems } : null;
}

let cached: Keyring | null = null;
/** The process-wide key ring (read once). Tests call resetKeyringForTests. */
export function getKeyring(): Keyring { return (cached ??= loadKeyring()); }
export function resetKeyringForTests(): void { cached = null; }

/** Thrown when keyed hashing is configured wrongly, or required but absent. The caller must REFUSE the request: silently falling back to the legacy hash would let a keyed claim be bypassed (an unsafe downgrade). Never contains key material. */
export class IdentityHashConfigError extends Error { constructor(public readonly problems: string[]) { super(`identity hashing is not configured safely: ${problems.join("; ")}`); this.name = "IdentityHashConfigError"; } }

export type IdentityHashes = { legacy: string; current: { hash: string; version: number } | null };
/** The hashes of a presented number: always the legacy one; the current keyed one only when a key is active. */
export function identityHashes(type: IdentityType, value: string, ring: Keyring = getKeyring(), env: Record<string, string | undefined> = process.env): IdentityHashes {
  // No downgrade: a misconfigured key ring, or a deployment that REQUIRES keyed hashing (IDENTITY_HASH_REQUIRE_KEYED=true, set when the production key is provisioned) without an active key, refuses instead of using the legacy hash.
  if (ring.problems.length) throw new IdentityHashConfigError(ring.problems);
  if (env.IDENTITY_HASH_REQUIRE_KEYED === "true" && !ring.active) throw new IdentityHashConfigError(["keyed hashing is required but no active key is configured"]);
  const legacy = legacyIdentityHash(value);
  const digits = normaliseIdentifier(value);
  if (!ring.active || !digits) return { legacy, current: null };
  return { legacy, current: { hash: keyedIdentityHash(ring.active.key, type, digits), version: ring.active.version } };
}

/** Every hash a stored value could legitimately equal for this number: the legacy hash and one keyed hash per configured version (permanent legacy path + rotation). */
export function candidateIdentityHashes(type: IdentityType, value: string, ring: Keyring = getKeyring()): string[] {
  if (ring.problems.length) throw new IdentityHashConfigError(ring.problems);
  const out = [legacyIdentityHash(value)]; const digits = normaliseIdentifier(value);
  if (digits) for (const kv of ring.versions.values()) out.push(keyedIdentityHash(kv.key, type, digits));
  return out;
}
