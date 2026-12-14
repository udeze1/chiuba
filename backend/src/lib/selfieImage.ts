// Validation of the liveness selfie before any provider sees it. The app sends a JPEG it prepared itself (src/lib/imagePrep.ts), as base64 text in JSON. This accepts only
// that: strict base64, a real JPEG (start and end markers), a sane size. It never logs or stores the image, and it never decides whether the person is live (that is the
// provider's job; today a MOCK).
export const SELFIE_MIN_BYTES = 1024;                     // anything smaller cannot be a face photo
export const SELFIE_MAX_BYTES = 2_250_000;                // decoded; the app targets <= 1.5 MB, the route body limit is 3 MB of JSON

export type SelfieCheck = { ok: true; bytes: number } | { ok: false; reason: "missing" | "not_base64" | "too_small" | "too_large" | "not_jpeg" | "truncated"; message: string };

const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;
const UNREADABLE = "We couldn't read that photo. Please take it again.";

export function checkSelfieBase64(input: unknown): SelfieCheck {
  if (typeof input !== "string" || input.length === 0) return { ok: false, reason: "missing", message: "A photo is required." };
  if (input.length > Math.ceil((SELFIE_MAX_BYTES * 4) / 3) + 4) return { ok: false, reason: "too_large", message: "That photo is too large. Please take it again." };
  if (input.length % 4 !== 0 || !BASE64.test(input)) return { ok: false, reason: "not_base64", message: UNREADABLE };
  const buf = Buffer.from(input, "base64");
  if (buf.length < SELFIE_MIN_BYTES) return { ok: false, reason: "too_small", message: UNREADABLE };
  if (buf.length > SELFIE_MAX_BYTES) return { ok: false, reason: "too_large", message: "That photo is too large. Please take it again." };
  if (!(buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff)) return { ok: false, reason: "not_jpeg", message: UNREADABLE };
  let endOk = false;                                       // JPEG end-of-image marker, allowing a few bytes of trailing padding
  for (let i = buf.length - 2; i >= Math.max(0, buf.length - 64); i--) if (buf[i] === 0xff && buf[i + 1] === 0xd9) { endOk = true; break; }
  if (!endOk) return { ok: false, reason: "truncated", message: UNREADABLE };
  return { ok: true, bytes: buf.length };
}
