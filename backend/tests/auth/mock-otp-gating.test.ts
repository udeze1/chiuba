import { describe, it, expect, vi, beforeAll, afterAll, afterEach } from "vitest";
import express from "express";
import fs from "fs";
import path from "path";
import type { Server } from "http";
import type { AddressInfo } from "net";
import { supabase } from "../../src/lib/supabase";
import { otpProvider } from "../../src/lib/otpProvider";
import { isMockOtpEnabled, otpModeConfigError, MOCK_OTP_CODE } from "../../src/lib/otpMode";
import { validateEnv } from "../../src/lib/env";
import authRouter from "../../src/routes/auth";
import { parseNigerianMobile } from "../../src/lib/phone";

// The mock OTP (000000), the `mockOtp` hint in /request-otp's response and
// registration auto-confirmation are development-only. This suite proves, at
// the pure-function level, at boot, and over HTTP against the real auth router,
// that they work ONLY with OTP_MOCK_MODE=true + APP_ENV=development (and never
// under NODE_ENV=production), and that every other configuration — sandbox,
// staging, production, missing, mistyped, conflicting, or the old
// "VFD_MOCK_MODE=true" / "NODE_ENV!=production" triggers — rejects 000000.
// otpProvider is stubbed in the rejection cases so no real SMS is ever sent.

type Env = Record<string, string | undefined>;
const DEV: Env = { OTP_MOCK_MODE: "true", APP_ENV: "development", NODE_ENV: "development" };

describe("isMockOtpEnabled — pure gate", () => {
  it("is on only for the explicit development configuration", () => {
    expect(isMockOtpEnabled(DEV as NodeJS.ProcessEnv)).toBe(true);
    expect(isMockOtpEnabled({ ...DEV, NODE_ENV: "test" } as NodeJS.ProcessEnv)).toBe(true); // test runner: still needs both explicit flags
    expect(isMockOtpEnabled({ ...DEV, NODE_ENV: undefined } as unknown as NodeJS.ProcessEnv)).toBe(true); // NODE_ENV alone is not what enables it
  });

  it.each<[string, Env]>([
    ["sandbox", { ...DEV, APP_ENV: "sandbox" }],
    ["staging", { ...DEV, APP_ENV: "staging" }],
    ["production APP_ENV", { ...DEV, APP_ENV: "production" }],
    ["APP_ENV missing", { OTP_MOCK_MODE: "true", NODE_ENV: "development" }],
    ["APP_ENV empty", { ...DEV, APP_ENV: "" }],
    ["APP_ENV wrong case", { ...DEV, APP_ENV: "Development" }],
    ["APP_ENV padded", { ...DEV, APP_ENV: " development" }],
    ["APP_ENV typo", { ...DEV, APP_ENV: "developement" }],
    ["OTP_MOCK_MODE missing", { APP_ENV: "development", NODE_ENV: "development" }],
    ["OTP_MOCK_MODE false", { ...DEV, OTP_MOCK_MODE: "false" }],
    ["OTP_MOCK_MODE TRUE", { ...DEV, OTP_MOCK_MODE: "TRUE" }],
    ["OTP_MOCK_MODE 1", { ...DEV, OTP_MOCK_MODE: "1" }],
    ["OTP_MOCK_MODE yes", { ...DEV, OTP_MOCK_MODE: "yes" }],
    ["OTP_MOCK_MODE empty", { ...DEV, OTP_MOCK_MODE: "" }],
    ["NODE_ENV=production with dev flags", { ...DEV, NODE_ENV: "production" }],
    ["completely empty environment", {}],
    ["OLD trigger: VFD_MOCK_MODE=true alone", { VFD_MOCK_MODE: "true", NODE_ENV: "development" }],
    ["OLD trigger: NODE_ENV=staging", { NODE_ENV: "staging" }],
    ["OLD trigger: NODE_ENV unset", { VFD_MOCK_MODE: "true" }],
    ["OLD trigger: VFD_MOCK_MODE=true on sandbox", { VFD_MOCK_MODE: "true", APP_ENV: "sandbox", NODE_ENV: "development" }],
  ])("is OFF: %s", (_label, env) => {
    expect(isMockOtpEnabled(env as NodeJS.ProcessEnv)).toBe(false);
  });
});

describe("Boot-time refusal of misconfigured OTP environments (validateEnv)", () => {
  const base: Env = {
    SUPABASE_URL: "https://example.supabase.co",
    SUPABASE_SERVICE_ROLE_KEY: "service-role-key",
    VFD_BASE_URL: "x", VFD_CLIENT_ID: "x", VFD_CLIENT_SECRET: "x", VFD_WEBHOOK_SECRET: "x",
    VFD_MOCK_MODE: "false",
  };

  function bootWith(overrides: Env): { exited: boolean; message: string } {
    const keys = ["OTP_MOCK_MODE", "APP_ENV", "NODE_ENV", ...Object.keys(base)];
    for (const k of keys) vi.stubEnv(k, undefined as unknown as string);
    for (const [k, v] of Object.entries({ ...base, ...overrides })) if (v !== undefined) vi.stubEnv(k, v);
    let message = "";
    const errorSpy = vi.spyOn(console, "error").mockImplementation((...a: unknown[]) => { message += a.join(" ") + "\n"; });
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const exitSpy = vi.spyOn(process, "exit").mockImplementation(((code?: number) => { throw new Error(`EXIT:${code}`); }) as never);
    try {
      validateEnv();
      return { exited: false, message };
    } catch (e) {
      if (!String((e as Error).message).startsWith("EXIT:")) throw e;
      return { exited: true, message };
    } finally {
      errorSpy.mockRestore(); exitSpy.mockRestore(); vi.restoreAllMocks(); vi.unstubAllEnvs();
    }
  }

  it.each<[string, Env]>([
    ["mock OTP on with APP_ENV=sandbox", { OTP_MOCK_MODE: "true", APP_ENV: "sandbox", NODE_ENV: "development" }],
    ["mock OTP on with APP_ENV=staging", { OTP_MOCK_MODE: "true", APP_ENV: "staging", NODE_ENV: "development" }],
    ["mock OTP on with APP_ENV=production", { OTP_MOCK_MODE: "true", APP_ENV: "production", NODE_ENV: "development" }],
    ["mock OTP on with APP_ENV missing", { OTP_MOCK_MODE: "true", NODE_ENV: "development" }],
    ["mock OTP on under NODE_ENV=production", { OTP_MOCK_MODE: "true", APP_ENV: "development", NODE_ENV: "production" }],
    ["OTP_MOCK_MODE is not exactly true/false", { OTP_MOCK_MODE: "TRUE", APP_ENV: "development", NODE_ENV: "development" }],
    ["APP_ENV is not a recognised value", { APP_ENV: "prod", NODE_ENV: "development" }],
    ["NODE_ENV=production conflicts with APP_ENV=development", { APP_ENV: "development", NODE_ENV: "production" }],
    ["NODE_ENV=production conflicts with APP_ENV=sandbox", { APP_ENV: "sandbox", NODE_ENV: "production" }],
  ])("refuses to boot: %s", (_label, env) => {
    const result = bootWith(env);
    expect(result.exited).toBe(true);
    expect(result.message).toMatch(/OTP_MOCK_MODE|APP_ENV/);
  });

  it.each<[string, Env]>([
    ["development with the explicit opt-in", { OTP_MOCK_MODE: "true", APP_ENV: "development", NODE_ENV: "development" }],
    ["development without the opt-in", { APP_ENV: "development", NODE_ENV: "development" }],
    ["sandbox with the bypass explicitly off", { OTP_MOCK_MODE: "false", APP_ENV: "sandbox", NODE_ENV: "development" }],
    ["sandbox with no OTP variables at all", { APP_ENV: "sandbox", NODE_ENV: "development" }],
    ["production, correctly configured", { APP_ENV: "production", NODE_ENV: "production" }],
    ["production with APP_ENV unset (gate stays OFF)", { NODE_ENV: "production" }],
  ])("boots: %s", (_label, env) => {
    expect(bootWith(env).exited).toBe(false);
  });
});

describe("Real auth router — 000000 over HTTP", () => {
  let server: Server;
  let base = "";
  const createdAuthUsers: string[] = [];
  let phoneCounter = 0;

  beforeAll(async () => {
    const app = express();
    app.use(express.json());
    app.use("/auth", authRouter);
    await new Promise<void>(resolve => { server = app.listen(0, () => resolve()); });
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(async () => {
    await new Promise<void>(resolve => server.close(() => resolve()));
    // Brand-new signups only (no users/accounts rows exist) — nothing ledger-bearing, safe to delete.
    for (const id of createdAuthUsers) await supabase.auth.admin.deleteUser(id);
  });
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

  function uniquePhone(): string {
    // 0803 is an assigned Nigerian mobile range, so the number passes the current phone contract (src/lib/phone.ts); the old 07<random> form is rejected as not_assigned_range.
    return `0803${String(Date.now()).slice(-4)}${String(phoneCounter++).padStart(3, "0")}`;
  }
  function setEnv(env: Env) {
    for (const k of ["OTP_MOCK_MODE", "APP_ENV", "NODE_ENV", "VFD_MOCK_MODE"]) vi.stubEnv(k, undefined as unknown as string);
    for (const [k, v] of Object.entries(env)) if (v !== undefined) vi.stubEnv(k, v);
  }
  function stubProvider() {
    return {
      send: vi.spyOn(otpProvider, "sendPhoneOtp").mockResolvedValue({ success: true }),
      verify: vi.spyOn(otpProvider, "verifyPhoneOtp").mockResolvedValue({ success: false, error: "Invalid or expired code" }),
      sendEmail: vi.spyOn(otpProvider, "sendEmailOtp").mockResolvedValue({ success: true }),
      verifyEmail: vi.spyOn(otpProvider, "verifyEmailOtp").mockResolvedValue({ success: false, error: "Invalid or expired code" }),
    };
  }
  async function post(p: string, body: unknown) {
    const res = await fetch(`${base}${p}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    return { status: res.status, body: await res.json() as Record<string, unknown> };
  }

  it("development (explicit opt-in): the mock OTP works and the real provider is never touched", async () => {
    setEnv(DEV);
    const p = stubProvider();
    const phone = uniquePhone();

    const sent = await post("/auth/request-otp", { phone });
    expect(sent.status).toBe(200);
    expect(sent.body.mockOtp).toBe(MOCK_OTP_CODE);
    expect(p.send).not.toHaveBeenCalled();

    const verified = await post("/auth/verify-otp", { phone, otp: MOCK_OTP_CODE });
    expect(verified.status).toBe(200);
    expect(verified.body.token).toBeTruthy();
    expect(p.verify).not.toHaveBeenCalled();
    createdAuthUsers.push(verified.body.userId as string);
  });

  it.each<[string, Env]>([
    ["sandbox", { ...DEV, APP_ENV: "sandbox" }],
    ["staging", { ...DEV, APP_ENV: "staging" }],
    ["production (APP_ENV)", { ...DEV, APP_ENV: "production" }],
    ["production (NODE_ENV) even with every dev flag set", { ...DEV, NODE_ENV: "production" }],
    ["APP_ENV missing", { OTP_MOCK_MODE: "true", NODE_ENV: "development" }],
    ["OTP_MOCK_MODE missing", { APP_ENV: "development", NODE_ENV: "development" }],
    ["OTP_MOCK_MODE mistyped", { ...DEV, OTP_MOCK_MODE: "TRUE" }],
    ["APP_ENV mistyped", { ...DEV, APP_ENV: "Development" }],
    ["OLD trigger: VFD_MOCK_MODE=true alone", { VFD_MOCK_MODE: "true", NODE_ENV: "development" }],
    ["OLD trigger: NODE_ENV=staging", { NODE_ENV: "staging" }],
    ["empty environment", {}],
  ])("%s: 000000 is REJECTED, no mock hint leaks, and the real provider is used", async (_label, env) => {
    setEnv(env);
    const p = stubProvider();
    const phone = uniquePhone();

    const sent = await post("/auth/request-otp", { phone });
    expect(sent.body.mockOtp).toBeUndefined();
    expect(JSON.stringify(sent.body)).not.toContain(MOCK_OTP_CODE);
    expect(p.send).toHaveBeenCalledTimes(1);

    const verified = await post("/auth/verify-otp", { phone, otp: MOCK_OTP_CODE });
    expect(verified.status).toBe(400);
    expect(verified.body.token).toBeUndefined();
    expect(p.verify).toHaveBeenCalledTimes(1);          // went to the REAL verification path
    // The route canonicalises the number (src/lib/phone.ts) before it reaches the provider: +234 form, not the raw input.
    expect(p.verify).toHaveBeenCalledWith(parseNigerianMobile(phone).ok ? (parseNigerianMobile(phone) as { e164: string }).e164 : phone, MOCK_OTP_CODE);
  });

  it("the email OTP follows the same gate (accepted only in explicit development)", async () => {
    setEnv({ ...DEV, APP_ENV: "sandbox" });
    const p = stubProvider();
    const sent = await post("/auth/request-email-otp", { email: "someone@example.com" });
    expect(sent.body.mockOtp).toBeUndefined();
    const verified = await post("/auth/verify-email-otp", { email: "someone@example.com", otp: MOCK_OTP_CODE });
    expect(verified.status).toBe(400);
    expect(p.verifyEmail).toHaveBeenCalledTimes(1);

    setEnv(DEV);
    const devSent = await post("/auth/request-email-otp", { email: "someone@example.com" });
    expect(devSent.body.mockOtp).toBe(MOCK_OTP_CODE);
  });
});

describe("Static guards", () => {
  const srcRoot = path.join(__dirname, "../../src");
  function walk(dir: string): string[] {
    return fs.readdirSync(dir, { withFileTypes: true }).flatMap(e =>
      e.isDirectory() ? walk(path.join(dir, e.name)) : e.name.endsWith(".ts") ? [path.join(dir, e.name)] : []);
  }

  it('the literal "000000" never appears in executable code outside otpMode.ts', () => {
    const offenders: string[] = [];
    for (const file of walk(srcRoot)) {
      if (file.endsWith(`${path.sep}otpMode.ts`)) continue;
      fs.readFileSync(file, "utf8").split(/\r?\n/).forEach((line, i) => {
        const code = line.replace(/\/\/.*$/, "");
        if (/["'`]000000["'`]/.test(code)) offenders.push(`${path.relative(srcRoot, file)}:${i + 1}`);
      });
    }
    expect(offenders).toEqual([]);
  });

  it("auth.ts no longer derives OTP bypass from NODE_ENV or VFD_MOCK_MODE", () => {
    const auth = fs.readFileSync(path.join(srcRoot, "routes/auth.ts"), "utf8");
    expect(auth).toContain("isMockOtpEnabled");
    expect(auth).not.toMatch(/function isMockMode/);
    const code = auth.split(/\r?\n/).map(l => l.replace(/\/\/.*$/, "")).join("\n");
    expect(code).not.toMatch(/NODE_ENV\s*!==\s*"production"/);
    // The only remaining mention is the identity-verification response label (providerMode: "live" | "mock"), which is informational and gives no OTP bypass. Remove that one expression, then NO other use of VFD_MOCK_MODE is allowed.
    const withoutLabel = code.replace(/providerMode:\s*process\.env\.VFD_MOCK_MODE\s*===\s*"false"\s*\?\s*"live"\s*:\s*"mock"/, "");
    expect(withoutLabel).not.toMatch(/VFD_MOCK_MODE/);
    // Registration's auto-confirmation uses the same strict gate.
    // POST /auth/register was RETIRED (onboarding stage F2), so there is no registration path whose auto-confirmation could skip the OTP gate. The same risk is now guarded by asserting the route
    // does not exist; the only phone_confirm left sits after a verified OTP (tests/auth/onboarding-routes.isolated.test.ts pins the retirement).
    expect(code).not.toMatch(/router\.post\(\s*"\/register"/);
    // Customer accounts are now created ONLY in verify-otp, with confirmed phone/email flags, and only AFTER the OTP was verified (real provider, or the explicit dev mock). Pin that ordering.
    const verifyAt = code.indexOf("isMockOtpEnabled() && otp === MOCK_OTP_CODE");   // the OTP check of the verify-otp handler (the strict mock gate, else the real provider)
    const createAt = code.indexOf("auth.admin.createUser({\n        phone: e164Phone");
    expect(verifyAt).toBeGreaterThan(-1); expect(createAt).toBeGreaterThan(verifyAt);
    expect(code).not.toMatch(/email_confirm:\s*isMockOtpEnabled\(\)/);
  });

  it("otpModeConfigError agrees with the pure gate: any config it calls valid-and-mocked is the explicit dev one", () => {
    expect(otpModeConfigError(DEV as NodeJS.ProcessEnv)).toBeNull();
    expect(otpModeConfigError({ ...DEV, APP_ENV: "sandbox" } as unknown as NodeJS.ProcessEnv)).toMatch(/APP_ENV=development/);
  });
});
