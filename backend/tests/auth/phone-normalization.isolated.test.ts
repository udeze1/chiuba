import { describe, it, expect } from "vitest";
import { normalizeNigerianMobile, toE164 } from "../../src/lib/phone";

// The app sends +234...; the database convention is 0.... Both must be accepted, only real Nigerian mobiles must pass, and one number must have one identity.
describe("Nigerian mobile normalisation", () => {
  it("accepts local, +234 and 234 forms and returns the same canonical local number", () => {
    for (const v of ["08012345678", "+2348012345678", "2348012345678", " 08012345678 "]) expect(normalizeNigerianMobile(v), v).toBe("08012345678");
    expect(normalizeNigerianMobile("07012345678")).toBe("07012345678");
    expect(normalizeNigerianMobile("+2349012345678")).toBe("09012345678");
  });
  it("still rejects everything that is not a Nigerian mobile number", () => {
    for (const v of ["", "0801234567", "080123456789", "06012345678", "+2346012345678", "+14155550123", "+233201234567", "0801 234 5678", "0801-234-5678", "abc", "+234", "234", "+2340801234567", null, undefined, 8012345678, {}]) expect(normalizeNigerianMobile(v as unknown), String(v)).toBeNull();
  });
  it("E.164 form for Supabase / the SMS hook", () => { expect(toE164("08012345678")).toBe("+2348012345678"); });
});
