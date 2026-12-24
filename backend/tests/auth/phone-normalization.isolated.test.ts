import { describe, it, expect } from "vitest";
import { normalizeNigerianMobile, toBareInternational, toLocalDisplay, legacyPhoneForms, parseNigerianMobile, phoneRejectionMessage } from "../../src/lib/phone";

// Backend half of the phone contract (the app half and the parity run are in phone-contract.isolated.test.ts).
describe("canonical Nigerian mobile numbers (backend)", () => {
  it("every supported spelling becomes the same E.164 string", () => {
    for (const v of ["08031234567", "8031234567", "2348031234567", "+2348031234567", " 0803 123 4567 ", "0803-123-4567", "(0803) 123.4567", "+234 803 123 4567"]) expect(normalizeNigerianMobile(v), v).toBe("+2348031234567");
    expect(normalizeNigerianMobile("07012345678")).toBe("+2347012345678");
    expect(normalizeNigerianMobile("09012345678")).toBe("+2349012345678");
    expect(normalizeNigerianMobile("08112345678")).toBe("+2348112345678");
  });
  it("rejects what is not a Nigerian mobile number, and says why", () => {
    const cases: [unknown, string][] = [
      ["", "empty"], [null, "empty"], [undefined, "empty"], [8031234567, "empty"], [{}, "empty"],
      ["abc", "characters"], ["0803x1234567", "characters"], ["+2348031234567x", "characters"], ["08031234567;", "characters"],
      ["+14155550123", "foreign_country"], ["+233201234567", "foreign_country"], ["+44 7700 900123", "foreign_country"],
      ["0803123456", "wrong_length"], ["080312345678", "wrong_length"], ["+234234803123456", "wrong_length"], ["234234803123456", "wrong_length"], ["+2340803123456", "not_mobile_range"], ["+234", "wrong_length"], ["234", "wrong_length"], ["0", "wrong_length"],
      ["06031234567", "not_mobile_range"], ["+2346031234567", "not_mobile_range"],
      ["0900 000 0000", "not_assigned_range"], ["0800 123 4567", "not_assigned_range"], ["0700 123 4567", "not_assigned_range"], ["0917 123 4567", "not_assigned_range"],
    ];
    for (const [v, reason] of cases) { const r = parseNigerianMobile(v); expect(r.ok, String(v)).toBe(false); if (!r.ok) { expect(r.reason, String(v)).toBe(reason); expect(phoneRejectionMessage(r.reason).length).toBeGreaterThan(5); } }
  });
  it("helpers: bare digits for Supabase/Termii, local for display, legacy shapes for tolerant lookups", () => {
    expect(toBareInternational("+2348031234567")).toBe("2348031234567");
    expect(toLocalDisplay("+2348031234567")).toBe("08031234567");
    expect(new Set(legacyPhoneForms("+2348031234567"))).toEqual(new Set(["+2348031234567", "2348031234567", "08031234567"]));
  });
  it("is idempotent", () => { const c = normalizeNigerianMobile("08031234567")!; expect(normalizeNigerianMobile(c)).toBe(c); });
});
