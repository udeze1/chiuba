import { describe, it, expect, vi } from "vitest";
import {
  evaluateIsolation, developerToolsAllowed, enforceEnvironmentIsolation, supabaseProjectRef, environmentSummary,
  DEVELOPER_SUPABASE_REFS, RESERVED_FUTURE_PRODUCTION_SUPABASE_REFS, type EnvSource,
} from "../../src/lib/environmentIsolation";

// FD-13: the default Developer Edition target is now the DevTest project (index 1). Chiuba-dev (index 0) is reserved for production and is covered by its own tests below.
const DEV_URL = `https://${DEVELOPER_SUPABASE_REFS[1]}.supabase.co`;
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
    expect(supabaseProjectRef(DEV_URL)).toBe(DEVELOPER_SUPABASE_REFS[1]);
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

// ---- Chiuba DevTest (iacvderjztnbexywauie): registered as a DEVELOPER database only (B1, 2026-12-24) ----
describe("Chiuba DevTest project ref", () => {
  const DEVTEST = "iacvderjztnbexywauie";
  const CHIUBA_DEV = "pjvspgmciblnmmulkena";
  const DEVTEST_URL = `https://${DEVTEST}.supabase.co`;
  const CHIUBA_DEV_URL = `https://${CHIUBA_DEV}.supabase.co`;
  const staging = (over: EnvSource = {}): EnvSource => ({ APP_ENV: "staging", NODE_ENV: "development", SUPABASE_URL: DEVTEST_URL, VFD_MOCK_MODE: "true", ...over });

  it("registers exactly the two developer projects and keeps Chiuba-dev first", () => {
    expect([...DEVELOPER_SUPABASE_REFS]).toEqual([CHIUBA_DEV, DEVTEST]);
  });
  it("development mode with mock OTP and mocked providers may use DevTest, with no errors and no warnings", () => {
    const e = developer({ SUPABASE_URL: DEVTEST_URL, SMS_MOCK_MODE: "true", EMAIL_MOCK_MODE: "true", PUSH_MOCK_MODE: "true" });
    expect(evaluateIsolation(e)).toEqual({ errors: [], warnings: [] });
    expect(supabaseProjectRef(DEVTEST_URL)).toBe(DEVTEST);
    expect(environmentSummary(e)).toMatchObject({ databaseProject: DEVTEST, databaseIsDeveloperProject: true, paymentProvider: "mock", developerTools: false });
  });
  it("development mode still cannot reach a live payment endpoint when pointed at DevTest", () => {
    expect(errs(developer({ SUPABASE_URL: DEVTEST_URL, VFD_MOCK_MODE: "false", VFD_BASE_URL: "https://api-apps.vfdbank.systems" })).join(" ")).toMatch(/never be able to initiate a real payment/);
  });
  it("production is refused for DevTest (and still refused for Chiuba-dev), with or without APP_ENV", () => {
    expect(errs(production({ SUPABASE_URL: DEVTEST_URL })).join(" ")).toMatch(/registered developer database/);
    expect(errs(production({ SUPABASE_URL: CHIUBA_DEV_URL })).join(" ")).toMatch(/registered developer database/);
    expect(errs({ NODE_ENV: "production", SUPABASE_URL: DEVTEST_URL, VFD_MOCK_MODE: "false" } as EnvSource).join(" ")).toMatch(/registered developer database/);
  });
  it("production with the DevTest URL stays refused even with developer tools or mock switches off", () => {
    const e = production({ SUPABASE_URL: DEVTEST_URL });
    expect(errs(e).length).toBeGreaterThan(0);
    expect(errs({ ...e, DEV_TOOLS_ENABLED: "true" }).join(" ")).toMatch(/DEV_TOOLS_ENABLED/);
  });
  it("staging behaves exactly as before: no database rule, never any developer tools", () => {
    expect(errs(staging())).toEqual([]);
    expect(errs(staging({ SUPABASE_URL: CHIUBA_DEV_URL }))).toEqual([]);
    expect(errs(staging({ DEV_TOOLS_ENABLED: "true" })).join(" ")).toMatch(/DEV_TOOLS_ENABLED/);
    expect(developerToolsAllowed(staging({ DEV_TOOLS_ENABLED: "true" }))).toBe(false);
  });
  it("an unlisted look-alike project is still refused in development", () => {
    expect(errs(developer({ SUPABASE_URL: `https://${DEVTEST.slice(0, 19)}x.supabase.co` })).join(" ")).toMatch(/not a registered developer database/);
    expect(errs(developer({ SUPABASE_URL: `https://${DEVTEST}.supabase.co.evil.example` })).join(" ")).toMatch(/not a registered developer database/);
  });
  it("the boot guard exits 1 for production+DevTest and stays quiet for development+DevTest", () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const exit = vi.fn(() => { throw new Error("exit"); }) as unknown as (code: number) => never;
    expect(() => enforceEnvironmentIsolation(production({ SUPABASE_URL: DEVTEST_URL }), exit)).toThrow("exit");
    expect(exit).toHaveBeenCalledWith(1);
    err.mockRestore();
    const exit2 = vi.fn() as unknown as (code: number) => never;
    enforceEnvironmentIsolation(developer({ SUPABASE_URL: DEVTEST_URL }), exit2);
    expect(exit2).not.toHaveBeenCalled();
  });
});

// ---- FD-13: Chiuba-dev (reserved for production) must not be booted by a development-mode process by accident ----
describe("FD-13 reserved project guard (development mode against Chiuba-dev)", () => {
  const RESERVED = "pjvspgmciblnmmulkena";
  const DEVTEST = "iacvderjztnbexywauie";
  const RESERVED_URL = `https://${RESERVED}.supabase.co`;
  const DEVTEST_URL = `https://${DEVTEST}.supabase.co`;
  const staging = (over: EnvSource = {}): EnvSource => ({ APP_ENV: "staging", NODE_ENV: "development", SUPABASE_URL: RESERVED_URL, VFD_MOCK_MODE: "true", ...over });

  it("the reserved list holds exactly Chiuba-dev and DevTest is not in it", () => {
    expect([...RESERVED_FUTURE_PRODUCTION_SUPABASE_REFS]).toEqual([RESERVED]);
    expect(RESERVED_FUTURE_PRODUCTION_SUPABASE_REFS).not.toContain(DEVTEST);
  });
  it("correct operation: development + DevTest + mock OTP boots with no errors, no warnings and no acknowledgement", () => {
    expect(evaluateIsolation(developer({ SUPABASE_URL: DEVTEST_URL, OTP_MOCK_MODE: "true" }))).toEqual({ errors: [], warnings: [] });
  });
  it("incorrect targeting: development + Chiuba-dev is refused by default, and the message points at DevTest", () => {
    const e = errs(developer({ SUPABASE_URL: RESERVED_URL })).join(" ");
    expect(e).toMatch(/reserved to become the production database/);
    expect(e).toMatch(/ACK_RESERVED_PROJECT/);
  });
  it("a wrong, empty or look-alike acknowledgement does not unlock it", () => {
    for (const ack of ["", "true", "1", DEVTEST, RESERVED.slice(0, 19), RESERVED + "x", "pjvspgmciblnmmulkena "]) {
      const e = errs(developer({ SUPABASE_URL: RESERVED_URL, ACK_RESERVED_PROJECT: ack }));
      if (ack === "pjvspgmciblnmmulkena ") expect(e).toEqual([]);   // surrounding whitespace is trimmed; the ref itself is exact
      else expect(e.join(" ")).toMatch(/reserved to become the production database/);
    }
  });
  it("the exact acknowledgement allows a deliberate one-off run, with a warning that test data goes into the reserved project", () => {
    const r = evaluateIsolation(developer({ SUPABASE_URL: RESERVED_URL, ACK_RESERVED_PROJECT: RESERVED }));
    expect(r.errors).toEqual([]);
    expect(r.warnings.join(" ")).toMatch(/reserved for production/);
  });
  it("developer tools are refused against the reserved project even when acknowledged, and stay allowed on DevTest", () => {
    const refused = developer({ SUPABASE_URL: RESERVED_URL, ACK_RESERVED_PROJECT: RESERVED, DEV_TOOLS_ENABLED: "true" });
    expect(errs(refused).join(" ")).toMatch(/never allowed against the reserved project/);
    expect(developerToolsAllowed(refused)).toBe(false);
    expect(developerToolsAllowed(developer({ SUPABASE_URL: DEVTEST_URL, DEV_TOOLS_ENABLED: "true" }))).toBe(true);
  });
  it("the acknowledgement has no effect anywhere else: production still refuses Chiuba-dev and DevTest, acknowledged or not", () => {
    for (const url of [RESERVED_URL, DEVTEST_URL]) {
      expect(errs(production({ SUPABASE_URL: url, ACK_RESERVED_PROJECT: RESERVED })).join(" ")).toMatch(/registered developer database/);
      expect(errs({ NODE_ENV: "production", SUPABASE_URL: url, VFD_MOCK_MODE: "false", ACK_RESERVED_PROJECT: RESERVED } as EnvSource).join(" ")).toMatch(/registered developer database/);
    }
  });
  it("staging and sandbox are unchanged: no reserved-project rule, no developer tools, with or without the acknowledgement", () => {
    expect(errs(staging())).toEqual([]);
    expect(errs(staging({ ACK_RESERVED_PROJECT: RESERVED }))).toEqual([]);
    expect(errs({ ...staging(), APP_ENV: "sandbox" })).toEqual([]);
    expect(errs(staging({ DEV_TOOLS_ENABLED: "true" })).join(" ")).toMatch(/DEV_TOOLS_ENABLED/);
  });
  it("the boot guard exits 1 for development + Chiuba-dev without acknowledgement, and not for DevTest", () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const exit = vi.fn(() => { throw new Error("exit"); }) as unknown as (code: number) => never;
    expect(() => enforceEnvironmentIsolation(developer({ SUPABASE_URL: RESERVED_URL }), exit)).toThrow("exit");
    expect(exit).toHaveBeenCalledWith(1);
    expect(err.mock.calls.flat().join(" ")).toMatch(/reserved to become the production database/);
    err.mockRestore();
    const exit2 = vi.fn() as unknown as (code: number) => never;
    enforceEnvironmentIsolation(developer({ SUPABASE_URL: DEVTEST_URL }), exit2);
    expect(exit2).not.toHaveBeenCalled();
  });
});
