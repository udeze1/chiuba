// ── Canonical phone numbers ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
// Founder decision (Onboarding Stage): Chiuba stores ONE canonical form, E.164 with the plus sign: +2348012345678. Nigerian local input (08012345678) and the
// bare international form (2348012345678) are accepted on the way in and converted here, in this one place. Every route that reads, writes, compares or rate-limits
// a customer phone number uses this module; nothing else may build a phone string by hand.
//
// This module answers ONE question: "is this a well-formed Nigerian mobile number, and what is its canonical form?". It says nothing about who holds the number
// (that is proven by an OTP sent to it) or who the person is (BVN/NIN/liveness): three separate concerns.
//
// Validation uses libphonenumber-js (Google's maintained numbering metadata, "max" build, which carries per-type patterns), not a hand-written prefix list: Nigerian
// ranges change, and the library follows them. Only MOBILE numbers pass. Input must be digits with an optional leading plus: spaces, brackets and letters are refused
// rather than guessed at.
import { parsePhoneNumberFromString } from "libphonenumber-js/max";

/** Canonical E.164 (+234XXXXXXXXXX) for a valid Nigerian mobile number, else null. Never throws. */
export function normalizeNigerianMobile(input: unknown): string | null {
  if (typeof input !== "string") return null;
  const s = input.trim();
  if (!/^\+?\d{8,15}$/.test(s)) return null;
  if (s.startsWith("+") && !s.startsWith("+234")) return null;                        // another country code
  const p = parsePhoneNumberFromString(s, "NG");
  if (!p || p.countryCallingCode !== "234" || !p.isValid() || p.getType() !== "MOBILE") return null;
  return p.number;                                                                      // E.164 with plus
}

/** The form Supabase Auth stores and Termii expects: digits only, no plus (2348012345678). */
export function toBareInternational(e164: string): string { return e164.replace(/^\+/, ""); }
/** National form with the trunk prefix (08012345678), for display only. */
export function toLocalDisplay(e164: string): string { return `0${e164.replace(/^\+234/, "")}`; }
/** Every stored shape a record for this number might still have. Used ONLY for lookups while legacy rows exist (never for writes). */
export function legacyPhoneForms(e164: string): string[] { return [e164, toBareInternational(e164), toLocalDisplay(e164)]; }
