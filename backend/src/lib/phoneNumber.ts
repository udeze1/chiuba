// Nigerian mobile numbers for airtime/data. The wallet stores recipients in
// the local 11-digit form (08012345678) — it is what recent-numbers dedupes on
// and what the provider is called with — so every accepted spelling
// (+234…, 234…, spaces, dashes) is normalised to that one form, and anything
// that is not a real mobile number is refused before any money moves.
//
// Mobile prefixes are 070x, 080x, 081x, 090x, 091x (MTN/Airtel/Glo/9mobile).
const LOCAL_MOBILE = /^0[789][01]\d{8}$/;

export function normalizeNigerianMobile(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  let digits = raw.replace(/[\s\-().]/g, "");
  if (digits.startsWith("+")) digits = digits.slice(1);
  if (!/^\d+$/.test(digits)) return null;
  if (digits.startsWith("234") && digits.length === 13) digits = `0${digits.slice(3)}`;
  return LOCAL_MOBILE.test(digits) ? digits : null;
}
