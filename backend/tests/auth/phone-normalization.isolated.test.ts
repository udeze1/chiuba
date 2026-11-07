import { describe, it, expect } from "vitest";
import { normalizeNigerianMobile, toBareInternational, toLocalDisplay, legacyPhoneForms } from "../../src/lib/phone";

// Canonical form is E.164 with the plus. Local and bare spellings are accepted; only real Nigerian MOBILE numbers (per libphonenumber's maintained metadata) pass.
describe("canonical Nigerian mobile numbers", () => {
  it("every accepted spelling becomes the same E.164 string", () => {
    for (const v of ["08012345678", "+2348012345678", "2348012345678", " 08012345678 "]) expect(normalizeNigerianMobile(v), v).toBe("+2348012345678");
    expect(normalizeNigerianMobile("07012345678")).toBe("+2347012345678");
    expect(normalizeNigerianMobile("09012345678")).toBe("+2349012345678");
    expect(normalizeNigerianMobile("08112345678")).toBe("+2348112345678");
  });
  it("rejects everything that is not a Nigerian mobile number", () => {
    for (const v of ["", "0801234567", "080123456789", "06012345678", "+2346012345678", "+14155550123", "+233201234567", "0801 234 5678", "0801-234-5678", "(0801)2345678", "abc", "+234", "234", "+2340801234567", "+23417000000", null, undefined, 8012345678, {}]) expect(normalizeNigerianMobile(v as unknown), String(v)).toBeNull();
  });
  it("helpers: bare digits for Supabase/Termii, local for display, legacy shapes for tolerant lookups", () => {
    expect(toBareInternational("+2348012345678")).toBe("2348012345678");
    expect(toLocalDisplay("+2348012345678")).toBe("08012345678");
    expect(new Set(legacyPhoneForms("+2348012345678"))).toEqual(new Set(["+2348012345678", "2348012345678", "08012345678"]));
  });
  it("is idempotent", () => { const c = normalizeNigerianMobile("08012345678")!; expect(normalizeNigerianMobile(c)).toBe(c); });
});
