import { describe, it, expect } from "vitest";
import { missingForRealSms } from "../../src/lib/env";

// F6: real SMS is also how OTP codes are delivered, so switching it on demands the whole chain. Mock mode (the default) demands nothing.
describe("real-SMS environment gate", () => {
  it("mock mode (unset or true) requires nothing", () => { expect(missingForRealSms({})).toEqual([]); expect(missingForRealSms({ SMS_MOCK_MODE: "true" })).toEqual([]); });
  it("real mode names every missing piece", () => {
    const m = missingForRealSms({ SMS_MOCK_MODE: "false" }).join(" | ");
    for (const k of ["TERMII_API_KEY", "TERMII_BASE_URL", "TERMII_SENDER_ID", "SUPABASE_SEND_SMS_HOOK_SECRET", "SMS_OTP_EXPIRY_MINUTES"]) expect(m).toContain(k);
  });
  it("real mode with everything set is accepted; a bad expiry is not", () => {
    const ok = { SMS_MOCK_MODE: "false", TERMII_API_KEY: "k", TERMII_BASE_URL: "https://termii.example", TERMII_SENDER_ID: "CHiUBA", SUPABASE_SEND_SMS_HOOK_SECRET: "v1,whsec_x", SMS_OTP_EXPIRY_MINUTES: "10" };
    expect(missingForRealSms(ok)).toEqual([]);
    for (const bad of ["", "0", "-5", "abc"]) expect(missingForRealSms({ ...ok, SMS_OTP_EXPIRY_MINUTES: bad }).join()).toContain("SMS_OTP_EXPIRY_MINUTES");
  });
});

// The Termii base URL is account-specific and unpublished: there is NO default, so a guessed host can never receive the API key.
import { termiiBaseUrl } from "../../src/lib/notificationProviders";
describe("Termii base URL has no default", () => {
  it("throws when unset or empty and never falls back to a guessed host", () => { for (const v of [undefined, "", "   "]) expect(() => termiiBaseUrl({ TERMII_BASE_URL: v } as never)).toThrow(/no default/); });
  it("accepts an https host (trailing slash trimmed) and loopback http for local fake servers; refuses anything else", () => {
    expect(termiiBaseUrl({ TERMII_BASE_URL: "https://api.example.com/" } as never)).toBe("https://api.example.com");
    expect(termiiBaseUrl({ TERMII_BASE_URL: "http://127.0.0.1:4010" } as never)).toBe("http://127.0.0.1:4010");
    for (const bad of ["http://api.example.com", "https://api.example.com/v1", "ftp://x", "api.example.com", "https://"]) expect(() => termiiBaseUrl({ TERMII_BASE_URL: bad } as never), bad).toThrow();
  });
});
