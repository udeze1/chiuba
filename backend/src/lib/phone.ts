// Nigerian mobile numbers arrive in three shapes: local (08012345678), international with plus (+2348012345678) and international without (2348012345678).
// The app sends the plus form; the database convention (profiles.phone_number) is local. This is the single place both are accepted, so a valid number is never
// rejected for its format and the same number can never be counted twice (rate limits) because it was typed differently.
// Validation is NOT loosened: after conversion the number must still be a Nigerian mobile (07/08/09 + 9 digits).
const LOCAL = /^0[7-9]\d{9}$/;

/** Returns the canonical local form (0XXXXXXXXXX), or null if this is not a valid Nigerian mobile number. */
export function normalizeNigerianMobile(input: unknown): string | null {
  if (typeof input !== "string") return null;
  const s = input.trim();
  if (!/^\+?\d+$/.test(s)) return null;                                  // digits only, optional leading plus: no spaces, letters or separators
  let local: string;
  if (s.startsWith("+234") || s.startsWith("234")) local = `0${s.replace(/^\+?234/, "")}`;
  else if (s.startsWith("+")) return null;                               // any other country code
  else local = s;
  return LOCAL.test(local) ? local : null;
}

/** E.164 with plus (+2348012345678), the form Supabase Auth and the SMS hook expect. */
export function toE164(local: string): string { return `+234${local.replace(/^0/, "")}`; }
