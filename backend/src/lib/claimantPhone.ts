import crypto from "node:crypto";

// The id of a phone that is NOT (yet) a bound device, derived from the fingerprint of the key in its signed device proof (it is not a devices row and is not a signed-in device). Extracted
// UNCHANGED from routes/lostNumber.ts (founder-approved O2, 9 December 2026): the formula, and therefore every id the lost-number journey has produced, is exactly as before. The id is stable for
// one key, so a recovery case that names it can only be completed by a phone that proves possession of that key.
export function claimantPhoneId(fingerprint: string): string {
  const h = crypto.createHash("sha256").update(`chiuba-lostnumber-device:${fingerprint}`).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
}
