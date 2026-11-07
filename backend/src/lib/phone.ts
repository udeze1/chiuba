// ── THE phone-number contract (backend side) ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
// Chiuba stores ONE canonical form, E.164 with the plus sign: +2348031234567 (founder decision). A customer may type or paste their own number as
//     08031234567 | 8031234567 | 2348031234567 | +2348031234567        (spaces, hyphens, dots and brackets are ignored)
// and all four resolve to that one string. Nothing is ever cut short or repaired: a repeated country code, extra or missing digits, another country's code, letters or stray
// symbols are rejected. The app applies the SAME structural rules before it sends anything (src/lib/phoneCanonical.ts); tests/auth/phone-contract.isolated.test.ts runs both over
// the same inputs so they cannot drift apart. Every route that reads, writes, compares or rate-limits a customer phone number uses this module; nothing else builds a phone by hand.
//
// Two layers, deliberately separate:
//   1. structure (this file's parse step): ten national digits after +234, first digit 7, 8 or 9;
//   2. numbering (libphonenumber-js "max" metadata, Google's maintained dataset): is it an assigned Nigerian MOBILE range? This is the authoritative check. Its ranges were compared
//      with public numbering tables on 2026-11-07 (docs/launch/ONBOARDING_STAGE_LEDGER.md): e.g. 0819 is only partly assigned (08190/08191), 0900 and 0917-0919 are not assigned,
//      0700 and 0800 are personal/toll-free numbers, not mobile. Rules are NOT hand-edited here; if the dataset lags a new NCC allocation, update the library, never patch around it.
// Format validity says nothing about who holds the number (that is the OTP) or who the person is (that is BVN/NIN/liveness).
import { parsePhoneNumberFromString } from "libphonenumber-js/max";

export type PhoneRejection = "empty" | "characters" | "foreign_country" | "wrong_length" | "not_mobile_range" | "not_assigned_range";
export type PhoneResult = { ok: true; e164: string } | { ok: false; reason: PhoneRejection };

const FORMATTING = /[\s\-.()]/g;

/** Structure only (identical algorithm to the app's parsePhone). Returns the 10 national digits, or the reason it cannot be a Nigerian mobile number. */
function structure(input: unknown): { ok: true; national: string } | { ok: false; reason: Exclude<PhoneRejection, "not_assigned_range"> } {
  if (typeof input !== "string") return { ok: false, reason: "empty" };
  const compact = input.trim().replace(FORMATTING, "");
  if (compact === "") return { ok: false, reason: "empty" };
  if (!/^\+?\d+$/.test(compact)) return { ok: false, reason: "characters" };
  let national: string;
  if (compact.startsWith("+")) {
    if (!compact.startsWith("+234")) return { ok: false, reason: "foreign_country" };
    national = compact.slice(4);
  } else if (compact.startsWith("234") && compact.length > 10) {
    national = compact.slice(3);
  } else if (compact.startsWith("0")) {
    national = compact.slice(1);
  } else {
    national = compact;
  }
  if (national.length !== 10) return { ok: false, reason: "wrong_length" };
  if (!/^[789]/.test(national)) return { ok: false, reason: "not_mobile_range" };
  return { ok: true, national };
}

/** Full check: structure, then numbering data. Never throws. */
export function parseNigerianMobile(input: unknown): PhoneResult {
  const s = structure(input);
  if (!s.ok) return s;
  const e164 = `+234${s.national}`;
  const p = parsePhoneNumberFromString(e164);
  if (!p || p.countryCallingCode !== "234" || !p.isValid() || p.getType() !== "MOBILE") return { ok: false, reason: "not_assigned_range" };
  return { ok: true, e164: p.number };
}

/** Canonical E.164 (+234XXXXXXXXXX) for a valid Nigerian mobile number, else null. */
export function normalizeNigerianMobile(input: unknown): string | null {
  const r = parseNigerianMobile(input);
  return r.ok ? r.e164 : null;
}

/** Structure-only canonical form (no numbering data). Exists so the app's parser can be compared with the backend's on the same inputs. */
export function structuralCanonical(input: unknown): string | null {
  const s = structure(input);
  return s.ok ? `+234${s.national}` : null;
}

/** Plain-language reason for an API error message. */
export function phoneRejectionMessage(reason: PhoneRejection): string {
  switch (reason) {
    case "empty": return "Enter your phone number.";
    case "characters": return "Use digits only. Spaces and dashes are fine.";
    case "foreign_country": return "Chiuba currently works with Nigerian numbers (+234).";
    case "wrong_length": return "That doesn't look complete. A Nigerian mobile number has 10 digits after +234 (for example 0803 123 4567).";
    case "not_mobile_range": return "That isn't a Nigerian mobile number. It should start with 07, 08 or 09.";
    case "not_assigned_range": return "We couldn't recognise that as a Nigerian mobile number. Please check it and try again.";
  }
}

/** The form Supabase Auth stores and Termii expects: digits only, no plus (2348031234567). */
export function toBareInternational(e164: string): string { return e164.replace(/^\+/, ""); }
/** National form with the trunk prefix (08031234567), for display only. */
export function toLocalDisplay(e164: string): string { return `0${e164.replace(/^\+234/, "")}`; }
/** Every stored shape a record for this number might still have. Used ONLY for lookups while legacy rows exist (never for writes). */
export function legacyPhoneForms(e164: string): string[] { return [e164, toBareInternational(e164), toLocalDisplay(e164)]; }
