import { describe, it, expect, vi } from "vitest";
import { createRequire } from "node:module";
import { hidesErrorDetail, isProductionEnvironment } from "../../src/lib/productionEnvironment";

// Evidence class: LOCAL. Proves the staging preflight rules and that a deployed staging hides error text and stack traces. Placeholder values only; no secret, no network.
const { evaluate } = createRequire(import.meta.url)("../../scripts/staging-preflight.js") as { evaluate: (e: Record<string, string>) => { block: string[]; decide: string[]; ok: string[] } };
const GOOD: Record<string, string> = {
  NODE_ENV: "development", APP_ENV: "staging", SCHEDULER_ENABLED: "false", TRUST_PROXY: "1", OTP_MOCK_MODE: "false",
  SMS_MOCK_MODE: "true", AUTH_EMAIL_MOCK_MODE: "true", EMAIL_MOCK_MODE: "true", PUSH_MOCK_MODE: "true", VFD_MOCK_MODE: "true",
  SUPABASE_URL: "https://pjvspgmciblnmmulkena.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "placeholder", SUPABASE_PUBLISHABLE_KEY: "placeholder",
  STATEMENT_ENCRYPTION_KEY: "a".repeat(64), SUPPORT_CONTENT_ENCRYPTION_KEY: "b".repeat(64), CORS_ALLOWED_ORIGINS: "https://ops.example",
  ADMIN_REQUIRE_MFA: "true", KYC_TIER_GATE_ENFORCED: "true", RECOVERY_CONTACT_REQUIRED: "true", ADMIN_APPROVAL_THRESHOLD_NGN: "100000",
};
describe("staging preflight", () => {
  it("accepts the recommended configuration (hook secrets may still be empty)", () => { const r = evaluate(GOOD); expect(r.block).toEqual([]); });
  it.each([
    ["NODE_ENV", "production"], ["APP_ENV", "production"], ["APP_ENV", "development"], ["SCHEDULER_ENABLED", "true"], ["TRUST_PROXY", ""], ["OTP_MOCK_MODE", "true"],
    ["SMS_MOCK_MODE", "false"], ["AUTH_EMAIL_MOCK_MODE", "false"], ["EMAIL_MOCK_MODE", "false"], ["PUSH_MOCK_MODE", "false"], ["VFD_MOCK_MODE", "false"],
    ["WHATSAPP_MOCK_MODE", "false"], ["SANCTIONS_MOCK_MODE", "false"], ["RATE_LIMIT_DEV_BYPASS", "true"], ["DEV_TOOLS_ENABLED", "true"], ["RECOVERY_EMAIL_CHANNEL_TEST", "true"],
    ["TERMII_API_KEY", "x"], ["VFD_CLIENT_SECRET", "x"], ["ANTHROPIC_API_KEY", "x"], ["SUPABASE_URL", "https://other.supabase.co"], ["STATEMENT_ENCRYPTION_KEY", "short"], ["SUPPORT_CONTENT_ENCRYPTION_KEY", ""],
  ])("blocks %s=%s", (k, v) => { const r = evaluate({ ...GOOD, [k]: v }); expect(r.block.length, k).toBeGreaterThan(0); });
  it("raises an open DECISION (not a pass) when the production-only controls are not switched on", () => {
    const e = { ...GOOD }; delete e.ADMIN_REQUIRE_MFA; delete e.KYC_TIER_GATE_ENFORCED; delete e.RECOVERY_CONTACT_REQUIRED; delete e.ADMIN_APPROVAL_THRESHOLD_NGN;
    const r = evaluate(e); expect(r.block).toEqual([]); expect(r.decide.filter(x => /ADMIN_REQUIRE_MFA|KYC_TIER_GATE_ENFORCED|RECOVERY_CONTACT_REQUIRED|ADMIN_APPROVAL_THRESHOLD_NGN/.test(x))).toHaveLength(4);
  });
  it("never prints a value", () => { const r = evaluate({ ...GOOD, TERMII_API_KEY: "SECRET-VALUE-123" }); expect(JSON.stringify(r)).not.toContain("SECRET-VALUE-123"); });
});
describe("error detail on a deployed staging", () => {
  it("hides detail for staging, sandbox and production; a developer machine is unchanged", () => {
    expect(hidesErrorDetail({ APP_ENV: "staging", NODE_ENV: "development" })).toBe(true); expect(hidesErrorDetail({ APP_ENV: "sandbox" })).toBe(true); expect(hidesErrorDetail({ NODE_ENV: "production" })).toBe(true);
    expect(hidesErrorDetail({ APP_ENV: "development", NODE_ENV: "development" })).toBe(false); expect(hidesErrorDetail({})).toBe(false);
    expect(isProductionEnvironment({ APP_ENV: "staging", NODE_ENV: "development" })).toBe(false);   // staging is still NOT production
  });
  it("the real error handler answers a generic 500 with no message and no stack under APP_ENV=staging", async () => {
    vi.resetModules(); const old = { ...process.env }; process.env.APP_ENV = "staging"; process.env.NODE_ENV = "development";
    try {
      const { globalErrorHandler } = await import("../../src/middleware/errorHandler"); let out: any; let code = 0;
      const res: any = { headersSent: false, status(c: number) { code = c; return this; }, json(b: unknown) { out = b; return this; } };
      globalErrorHandler(new Error("relation \"secret_table\" does not exist"), { requestId: "r1", method: "GET", path: "/x", headers: {} } as never, res, () => undefined);
      expect(code).toBe(500); expect(JSON.stringify(out)).not.toContain("secret_table"); expect(out.stack).toBeUndefined(); expect(out.error).toBe("Internal server error");
    } finally { process.env = old; vi.resetModules(); }
  });
});
