// LR-057 / OW-83 (approved Day 14): the STRICT idempotency-key rule for routes where a retry must be recognised.
//
// WHY: resolveIdempotencyKey() (idempotency.ts) quietly turns a missing, empty or non-string key into a random server key. A random key can never match a retry, so a client that sends a bad key gets NO duplicate
// protection and is never told. That helper stays UNCHANGED (the deferred Emergency Fund repayment route still uses it). Routes under the strict rule call this instead and answer HTTP 400 for a bad key.
//
// RULES: the key must be a string of 1 to 128 characters drawn only from letters, digits and . _ : - (the mobile app's own format, `idem-<ms>-<8>-<8>`, is inside this set). It is REJECTED, never repaired:
//   no trimming, no case change, no replacement, no key derived from the request (two identical payments can be two legitimate payments). The accepted key is returned BYTE-FOR-BYTE; the only thing added is the same
//   `<userId>:` storage namespace resolveIdempotencyKey applies, so one user's key can never collide with another's. The device signature and the per-payment hash cover the key exactly as sent.
export const IDEMPOTENCY_KEY_MAX_LENGTH = 128;
export const IDEMPOTENCY_KEY_PATTERN = /^[A-Za-z0-9._:-]{1,128}$/;
export const IDEMPOTENCY_KEY_INVALID = "IDEMPOTENCY_KEY_INVALID";

export type StrictKeyResult = { ok: true; key: string } | { ok: false; reason: "missing" | "not_a_string" | "empty" | "blank" | "too_long" | "invalid_characters" };

export function validateIdempotencyKey(clientKey: unknown): StrictKeyResult {
  if (clientKey === undefined || clientKey === null) return { ok: false, reason: "missing" };
  if (typeof clientKey !== "string") return { ok: false, reason: "not_a_string" };
  if (clientKey.length === 0) return { ok: false, reason: "empty" };
  if (clientKey.trim().length === 0) return { ok: false, reason: "blank" };
  if (clientKey.length > IDEMPOTENCY_KEY_MAX_LENGTH) return { ok: false, reason: "too_long" };
  if (!IDEMPOTENCY_KEY_PATTERN.test(clientKey)) return { ok: false, reason: "invalid_characters" };
  return { ok: true, key: clientKey };
}

/** The storage key (`<userId>:<key>`) for a valid client key, or null when the client key is invalid. Never generates a replacement. */
export function strictIdempotencyStorageKey(clientKey: unknown, userId: string): string | null {
  const v = validateIdempotencyKey(clientKey);
  return v.ok ? `${userId}:${v.key}` : null;
}

export const IDEMPOTENCY_KEY_ERROR_BODY = {
  error: "A valid idempotency key is required (1 to 128 letters, digits, dots, underscores, colons or hyphens). The request was not processed.",
  code: IDEMPOTENCY_KEY_INVALID,
} as const;

/** Type guard form of validateIdempotencyKey, for call sites that need the key narrowed to a string. */
export function isValidIdempotencyKey(clientKey: unknown): clientKey is string {
  return validateIdempotencyKey(clientKey).ok;
}
