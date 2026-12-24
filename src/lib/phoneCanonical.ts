// ── THE phone-number contract (app side) ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────
// One rule for every screen: whatever a customer types or pastes for THEIR OWN number resolves to exactly one canonical string, E.164 with the plus: +2348031234567.
// The sign-up screen shows "+234" next to the box; that is a label, never something we blindly prepend. Accepted spellings (spaces, hyphens, dots and brackets are ignored):
//     08031234567     local, with the trunk 0
//     8031234567      national, no 0
//     2348031234567   international without the plus
//     +2348031234567  international
// Nothing is ever cut short or repaired: a repeated country code (+234234803...), extra or missing digits, another country's code, letters or stray symbols are REJECTED so the
// customer can see and fix them, instead of being silently turned into a different number.
//
// This file checks STRUCTURE only (10 national digits, a mobile-range first digit). Whether the number is a real, assigned Nigerian mobile number is decided by the backend with
// libphonenumber's numbering data (backend/src/lib/phone.ts), which is authoritative; the two are kept in lock-step by tests/auth/phone-contract.isolated.test.ts, which runs both
// over the same inputs. Format validity is NOT proof of ownership (that is the OTP) and NOT identity (that is BVN/NIN).
//
// Related but separate: src/lib/phoneNumber.ts normalises airtime/data RECIPIENT numbers to the local 0XXXXXXXXXX form the provider needs; it is for other people's numbers.

export type PhoneParse =
  | { ok: true; e164: string; national: string }
  | { ok: false; reason: "empty" | "characters" | "foreign_country" | "wrong_length" | "not_mobile_range" };

const FORMATTING = /[\s\-.()]/g;

/** Resolve typed/pasted input to the canonical number, or say precisely why it cannot be. Pure; never throws; never truncates. */
export function parsePhone(input: unknown): PhoneParse {
  if (typeof input !== "string") return { ok: false, reason: "empty" };
  const compact = input.trim().replace(FORMATTING, "");
  if (compact === "") return { ok: false, reason: "empty" };
  if (!/^\+?\d+$/.test(compact)) return { ok: false, reason: "characters" };

  let national: string;
  if (compact.startsWith("+")) {
    if (!compact.startsWith("+234")) return { ok: false, reason: "foreign_country" };
    national = compact.slice(4);                                   // +234 + 10 digits; anything else is wrong_length below (no trunk 0 after the country code)
  } else if (compact.startsWith("234") && compact.length > 10) {
    national = compact.slice(3);                                   // 234 + 10 digits (a 10-digit national number never starts with 234: mobile numbers start 7, 8 or 9)
  } else if (compact.startsWith("0")) {
    national = compact.slice(1);                                   // trunk 0 + 10 digits
  } else {
    national = compact;                                            // 10 digits as typed after the displayed +234
  }
  if (national.length !== 10) return { ok: false, reason: "wrong_length" };
  if (!/^[789]/.test(national)) return { ok: false, reason: "not_mobile_range" };
  return { ok: true, e164: `+234${national}`, national };
}

/** The canonical number, or null. */
export function toCanonicalPhone(input: unknown): string | null {
  const r = parsePhone(input);
  return r.ok ? r.e164 : null;
}

/** Plain-language reason for the customer. */
export function phoneProblem(r: PhoneParse): string | null {
  if (r.ok) return null;
  switch (r.reason) {
    case "empty": return null;                                      // nothing typed yet: no message
    case "characters": return "Use digits only. Spaces and dashes are fine.";
    case "foreign_country": return "Chiuba currently works with Nigerian numbers (+234).";
    case "wrong_length": return "That doesn't look complete. A Nigerian mobile number has 10 digits after +234 (for example 0803 123 4567).";
    case "not_mobile_range": return "That isn't a Nigerian mobile number. It should start with 07, 08 or 09.";
  }
}

/**
 * Legacy helper kept under its old name: the canonical spelling of a number the app ALREADY holds (a route parameter, a saved session). Returns the input unchanged when it
 * cannot be resolved, so a stored value is never destroyed; callers that need certainty use toCanonicalPhone().
 */
export function canonicalPhone(phone: string): string {
  return toCanonicalPhone(phone) ?? phone;
}

/** Digits of the international form (2348031234567), used as part of the derived account password and the synthetic email. Falls back to the plain digits for an unrecognised value. */
export function internationalDigits(phone: string): string {
  const c = toCanonicalPhone(phone);
  if (c) return c.slice(1);
  // unrecognised value: the old derivation, unchanged, so nothing already stored changes meaning
  const digits = phone.replace(/\D/g, "");
  return digits.startsWith("234") ? digits : `234${digits.replace(/^0+/, "")}`;
}
