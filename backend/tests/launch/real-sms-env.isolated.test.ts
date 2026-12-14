import { describe, it, expect } from "vitest";
import { missingForRealSms } from "../../src/lib/env";

// F6: real SMS is also how OTP codes are delivered, so switching it on demands the whole chain. Mock mode (the default) demands nothing.
describe("real-SMS environment gate", () => {
  it("mock mode (unset or true) requires nothing", () => { expect(missingForRealSms({})).toEqual([]); expect(missingForRealSms({ SMS_MOCK_MODE: "true" })).toEqual([]); });
  it("real mode names every missing piece", () => {
    const m = missingForRealSms({ SMS_MOCK_MODE: "false" }).join(" | ");
    for (const k of ["TERMII_API_KEY", "TERMII_SENDER_ID", "SUPABASE_SEND_SMS_HOOK_SECRET", "SMS_OTP_EXPIRY_MINUTES"]) expect(m).toContain(k);
  });
  it("real mode with everything set is accepted; a bad expiry is not", () => {
    const ok = { SMS_MOCK_MODE: "false", TERMII_API_KEY: "k", TERMII_SENDER_ID: "S", SUPABASE_SEND_SMS_HOOK_SECRET: "v1,whsec_x", SMS_OTP_EXPIRY_MINUTES: "10" };
    expect(missingForRealSms(ok)).toEqual([]);
    for (const bad of ["", "0", "-5", "abc"]) expect(missingForRealSms({ ...ok, SMS_OTP_EXPIRY_MINUTES: bad }).join()).toContain("SMS_OTP_EXPIRY_MINUTES");
  });
});
