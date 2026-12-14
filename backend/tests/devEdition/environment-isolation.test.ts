import { describe, it, expect, vi } from "vitest";
import {
  evaluateIsolation, developerToolsAllowed, enforceEnvironmentIsolation, supabaseProjectRef, environmentSummary,
  DEVELOPER_SUPABASE_REFS, type EnvSource,
} from "../../src/lib/environmentIsolation";

const DEV_URL = `https://${DEVELOPER_SUPABASE_REFS[0]}.supabase.co`;
const OTHER_URL = "https://abcdefghijklmnopqrst.supabase.co";   // a project that is not registered as a developer database

const developer = (over: EnvSource = {}): EnvSource => ({
  APP_ENV: "development", NODE_ENV: "development", SUPABASE_URL: DEV_URL, VFD_MOCK_MODE: "true", OTP_MOCK_MODE: "true", ...over,
});
const production = (over: EnvSource = {}): EnvSource => ({
  APP_ENV: "production", NODE_ENV: "production", SUPABASE_URL: OTHER_URL, VFD_MOCK_MODE: "false", ...over,
});
const errs = (e: EnvSource) => evaluateIsolation(e).errors;

describe("project refs", () => {
  it("reads the ref from a Supabase URL, and nothing from anything else", () => {
    expect(supabaseProjectRef(DEV_URL)).toBe(DEVELOPER_SUPABASE_REFS[0]);
    expect(supabaseProjectRef("https://example.com")).toBeNull();
    expect(supabaseProjectRef("not a url")).toBeNull();
    expect(supabaseProjectRef(undefined)).toBeNull();
  });
});

describe("Developer Edition (APP_ENV=development)", () => {
  it("the correct developer configuration passes with no errors", () => {
    expect(errs(developer())).toEqual([]);
  });
  it("a registered developer project and a local database are allowed", () => {
    expect(errs(developer({ SUPABASE_URL: DEV_URL }))).toEqual([]);
    expect(errs(developer({ SUPABASE_URL: "http://127.0.0.1:54321" }))).toEqual([]);
    expect(errs(developer({ SUPABASE_URL: "http://localhost:54321" }))).toEqual([]);
  });
  it("is refused when pointed at a database that is not a registered developer project (for example production)", () => {
    expect(errs(developer({ SUPABASE_URL: OTHER_URL })).join(" ")).toMatch(/not a registered developer database/);
    expect(errs(developer({ SUPABASE_URL: "https://example.com" })).join(" ")).toMatch(/not a registered developer database/);
    expect(errs(developer({ SUPABASE_URL: "" })).length).toBeGreaterThan(0);
  });
  it("can never use a live payment endpoint: mock mode, or the provider's sandbox host only", () => {
    expect(errs(developer({ VFD_MOCK_MODE: "true" }))).toEqual([]);
    expect(errs(developer({ VFD_MOCK_MODE: undefined }))).toEqual([]);   // unset means mock
    expect(errs(developer({ VFD_MOCK_MODE: "false", VFD_BASE_URL: "https://api-devapps.vfdbank.systems" }))).toEqual([]);
    expect(errs(developer({ VFD_MOCK_MODE: "false", VFD_BASE_URL: "https://api-apps.vfdbank.systems" })).join(" ")).toMatch(/never be able to initiate a real payment/);
    expect(errs(developer({ VFD_MOCK_MODE: "false", VFD_BASE_URL: undefined })).length).toBeGreaterThan(0);
    expect(errs(developer({ VFD_MOCK_MODE: "false", VFD_BASE_URL: "https://api-devapps.vfdbank.systems.evil.example" })).length).toBeGreaterThan(0);
  });
  it("warns, but does not block, when real SMS, email or push would be sent", () => {
    const r = evaluateIsolation(developer({ SMS_MOCK_MODE: "false", PUSH_MOCK_MODE: "false" }));
    expect(r.errors).toEqual([]);
    expect(r.warnings.length).toBe(2);
  });
});

describe("Production", () => {
  it("a correctly separate production configuration passes", () => {
    expect(errs(production())).toEqual([]);
  });
  it("is refused when it points at a developer database", () => {
    expect(errs(production({ SUPABASE_URL: DEV_URL })).join(" ")).toMatch(/developer database/);
  });
  it("is refused when it points at a local database", () => {
    expect(errs(production({ SUPABASE_URL: "http://127.0.0.1:54321" })).join(" ")).toMatch(/local database/);
  });
  it("is refused with developer-only switches on", () => {
    expect(errs(production({ DEV_TOOLS_ENABLED: "true" })).join(" ")).toMatch(/DEV_TOOLS_ENABLED/);
    expect(errs(production({ RATE_LIMIT_DEV_BYPASS: "true" })).join(" ")).toMatch(/RATE_LIMIT_DEV_BYPASS/);
    expect(errs(production({ OTP_MOCK_MODE: "true" })).join(" ")).toMatch(/OTP_MOCK_MODE/);
    expect(errs(production({ VFD_MOCK_MODE: "true" })).join(" ")).toMatch(/VFD_MOCK_MODE/);
  });
  it("NODE_ENV=production is treated as production even if APP_ENV was left out, so the rules cannot be skipped", () => {
    const e = { NODE_ENV: "production", SUPABASE_URL: DEV_URL, VFD_MOCK_MODE: "false" } as EnvSource;
    expect(errs(e).join(" ")).toMatch(/developer database/);
  });
});

describe("developer tools", () => {
  it("exist only in a correctly isolated Developer Edition that switched them on", () => {
    expect(developerToolsAllowed(developer({ DEV_TOOLS_ENABLED: "true" }))).toBe(true);
    expect(developerToolsAllowed(developer())).toBe(false);                                            // not switched on
    expect(developerToolsAllowed(developer({ DEV_TOOLS_ENABLED: "false" }))).toBe(false);
    expect(developerToolsAllowed(developer({ DEV_TOOLS_ENABLED: "true", SUPABASE_URL: OTHER_URL }))).toBe(false);   // wrong database
    expect(developerToolsAllowed(developer({ DEV_TOOLS_ENABLED: "true", VFD_MOCK_MODE: "false", VFD_BASE_URL: "https://live.example" }))).toBe(false);   // could move real money
  });
  it("are refused in production, staging, sandbox, and when APP_ENV is missing", () => {
    for (const appEnv of ["production", "staging", "sandbox"]) {
      const e = { ...developer({ DEV_TOOLS_ENABLED: "true" }), APP_ENV: appEnv };
      expect(developerToolsAllowed(e)).toBe(false);
      expect(errs(e).join(" ")).toMatch(/DEV_TOOLS_ENABLED/);
    }
    const noEnv = developer({ DEV_TOOLS_ENABLED: "true", APP_ENV: undefined });
    expect(developerToolsAllowed(noEnv)).toBe(false);
    expect(errs(noEnv).join(" ")).toMatch(/DEV_TOOLS_ENABLED/);
    expect(developerToolsAllowed(developer({ DEV_TOOLS_ENABLED: "true", NODE_ENV: "production" }))).toBe(false);
  });
});

describe("enforceEnvironmentIsolation", () => {
  it("exits with code 1 and says why when the configuration mixes environments, and stays quiet when it does not", () => {
    const exit = vi.fn(() => { throw new Error("exit"); }) as unknown as (code: number) => never;
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(() => enforceEnvironmentIsolation(production({ SUPABASE_URL: DEV_URL }), exit)).toThrow("exit");
    expect(exit).toHaveBeenCalledWith(1);
    expect(err.mock.calls.flat().join(" ")).toMatch(/Refusing to start/);
    err.mockClear();
    const exit2 = vi.fn() as unknown as (code: number) => never;
    enforceEnvironmentIsolation(developer(), exit2);
    expect(exit2).not.toHaveBeenCalled();
    err.mockRestore();
  });
});

describe("environmentSummary", () => {
  it("describes the edition without leaking secrets", () => {
    const s = environmentSummary(developer({ DEV_TOOLS_ENABLED: "true", SUPABASE_SERVICE_ROLE_KEY: "secret-value" }));
    expect(s).toMatchObject({ edition: "developer", databaseIsDeveloperProject: true, paymentProvider: "mock", developerTools: true });
    expect(JSON.stringify(s)).not.toContain("secret-value");
  });
});
