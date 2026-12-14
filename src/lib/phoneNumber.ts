// Nigerian mobile numbers for the Airtime/Data recipient field. Mirrors the
// server's rule (backend/src/lib/phoneNumber.ts): every accepted spelling
// (+234…, 234…, spaces, dashes, brackets) becomes the local 11-digit form
// (08012345678); anything else is not a mobile number. The server re-checks —
// this is only so the customer finds out before the payment sheet opens.
const LOCAL_MOBILE = /^0[789][01]\d{8}$/;

export function normalizeNigerianMobile(raw: string | null | undefined): string | null {
  if (typeof raw !== "string") return null;
  let digits = raw.replace(/[\s\-().]/g, "");
  if (digits.startsWith("+")) digits = digits.slice(1);
  if (!/^\d+$/.test(digits)) return null;
  if (digits.startsWith("234") && digits.length === 13) digits = `0${digits.slice(3)}`;
  return LOCAL_MOBILE.test(digits) ? digits : null;
}

// What the field holds while typing: digits plus an optional leading "+" —
// pasted "0803 123 4567" or "(0803)-123-4567" arrive clean.
export function cleanPhoneInput(text: string): string {
  const plus = text.trim().startsWith("+") ? "+" : "";
  return plus + text.replace(/\D/g, "");
}

export const INVALID_PHONE_MESSAGE = "Enter a valid 11-digit Nigerian mobile number, like 08012345678.";
