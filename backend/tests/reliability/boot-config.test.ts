import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// What the server refuses to boot with, and what it only warns about, in production. The real validateEnv() and
// runProductionReadinessGate() run in-process with process.exit intercepted, so each refusal is observed without starting a server.
// Nothing here connects to anything, and no real secret is used (every value is a placeholder made up for the test).

import { validateEnv } from "../../src/lib/env";
import { runProductionReadinessGate } from "../../src/lib/productionReadinessGate";

const HEX64 = "a".repeat(64);
const ALL_IDS = [
  "separate-prod-supabase-project", "service-role-key-rotated", "schema-regenerated", "supabase-auth-sms-provider-enabled",
  "rls-reverified-on-prod-project", "vfd-credentials-tested-live", "database-backups-verified", "uptime-monitor-configured", "rollback-tag-created",
];

class Exit extends Error { constructor(public code: number | undefined) { super(`exit ${code}`); } }
let printed: string[];

/** A complete, valid production environment made of placeholders; each test overrides one thing. */
function productionEnv(over: Record<string, string | undefined> = {}) {
  const env: Record<string, string | undefined> = {
    NODE_ENV: "production", APP_ENV: "production",
    SUPABASE_URL: "https://abcdefghijklmnopqrst.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "placeholder-not-a-key",
    VFD_MOCK_MODE: "false", VFD_BASE_URL: "https://vfd.example.test", VFD_CLIENT_ID: "placeholder", VFD_CLIENT_SECRET: "placeholder", VFD_WEBHOOK_SECRET: "placeholder",
    SUPPORT_CONTENT_ENCRYPTION_KEY: HEX64, STATEMENT_ENCRYPTION_KEY: HEX64,
    OTP_MOCK_MODE: undefined, SMS_MOCK_MODE: undefined, EMAIL_MOCK_MODE: undefined, AI_MOCK_MODE: undefined, TRUST_PROXY: undefined, RATE_LIMIT_DEV_BYPASS: undefined,
    PRODUCTION_READINESS_ATTESTED: ALL_IDS.join(","), DEV_TOOLS_ENABLED: undefined,
    ...over,
  };
  for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v as string);
  for (const [k, v] of Object.entries(env)) if (v === undefined) delete process.env[k];
}

beforeEach(() => {
  printed = [];
  vi.spyOn(process, "exit").mockImplementation(((code?: number) => { throw new Exit(code); }) as never);
  for (const m of ["error", "warn", "log"] as const) vi.spyOn(console, m).mockImplementation((...a: unknown[]) => { printed.push(a.join(" ")); });
});
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

const refusal = (fn: () => void) => { try { fn(); } catch (e) { if (e instanceof Exit) return { code: e.code, out: printed.join("\n") }; throw e; } return null; };

describe("validateEnv in production", () => {
  it("a complete, valid environment boots", () => {
    productionEnv();
    expect(refusal(validateEnv)).toBeNull();
    expect(printed.join("\n")).not.toMatch(/STATEMENT_ENCRYPTION_KEY/);
  });

  it("TRUST_PROXY=true is refused (any caller could choose the IP the rate limiter sees)", () => {
    productionEnv({ TRUST_PROXY: "true" });
    const r = refusal(validateEnv);
    expect(r?.code).toBe(1);
    expect(r?.out).toMatch(/TRUST_PROXY/);
  });

  it.each(["1", "2", "loopback", "10.0.0.0/8"])("TRUST_PROXY=%s is accepted", (v) => {
    productionEnv({ TRUST_PROXY: v });
    expect(refusal(validateEnv)).toBeNull();
  });

  it("a malformed TRUST_PROXY is refused in development too (a typo must not silently disable the setting)", () => {
    productionEnv({ NODE_ENV: "development", APP_ENV: "development", TRUST_PROXY: "banana", VFD_MOCK_MODE: "true" });
    expect(refusal(validateEnv)?.code).toBe(1);
  });

  it("VFD_MOCK_MODE must stay explicitly false in production (existing protection, unchanged)", () => {
    productionEnv({ VFD_MOCK_MODE: "true" });
    expect(refusal(validateEnv)?.code).toBe(1);
  });
});

describe("production readiness gate", () => {
  it("a malformed SUPPORT_CONTENT_ENCRYPTION_KEY is refused at boot, not at the first support ticket (the value is never printed)", () => {
    productionEnv({ SUPPORT_CONTENT_ENCRYPTION_KEY: "too-short" });
    const r = refusal(runProductionReadinessGate);
    expect(r?.code).toBe(1);
    expect(r?.out).toMatch(/SUPPORT_CONTENT_ENCRYPTION_KEY/);
    expect(r?.out).not.toContain("too-short");
  });

  it("a malformed STATEMENT_ENCRYPTION_KEY is refused; a missing one only warns; a correct one is silent", () => {
    productionEnv({ STATEMENT_ENCRYPTION_KEY: "z".repeat(64) });
    expect(refusal(runProductionReadinessGate)?.out).toMatch(/STATEMENT_ENCRYPTION_KEY/);
    printed = [];
    productionEnv({ STATEMENT_ENCRYPTION_KEY: undefined });
    expect(refusal(runProductionReadinessGate)).toBeNull();
    expect(printed.join("\n")).toMatch(/STATEMENT_ENCRYPTION_KEY is not set/);
    printed = [];
    productionEnv();
    expect(refusal(runProductionReadinessGate)).toBeNull();
    expect(printed.join("\n")).not.toMatch(/STATEMENT_ENCRYPTION_KEY is not set/);
  });

  it("the key checks do not apply outside production", () => {
    productionEnv({ NODE_ENV: "development", APP_ENV: "development", STATEMENT_ENCRYPTION_KEY: "short", SUPPORT_CONTENT_ENCRYPTION_KEY: "short" });
    expect(refusal(runProductionReadinessGate)).toBeNull();
  });

  it("passes with every attested item, and lists them in the boot log", () => {
    productionEnv();
    expect(refusal(runProductionReadinessGate)).toBeNull();
    const out = printed.join("\n");
    expect(out).toMatch(/database-backups-verified/);
    expect(out).toMatch(/uptime-monitor-configured/);
  });

  it("refuses when backups or the uptime monitor have not been attested, naming exactly what is missing", () => {
    productionEnv({ PRODUCTION_READINESS_ATTESTED: ALL_IDS.filter(i => i !== "database-backups-verified" && i !== "uptime-monitor-configured").join(",") });
    const r = refusal(runProductionReadinessGate);
    expect(r?.code).toBe(1);
    expect(r?.out).toMatch(/\[ \] database-backups-verified/);
    expect(r?.out).toMatch(/\[ \] uptime-monitor-configured/);
    expect(r?.out).not.toMatch(/\[ \] rollback-tag-created/);
  });

  it("refuses the old seven-item list: an environment attested before these two items existed must re-attest", () => {
    productionEnv({ PRODUCTION_READINESS_ATTESTED: ALL_IDS.slice(0, 6).concat("rollback-tag-created").join(",") });
    expect(refusal(runProductionReadinessGate)?.code).toBe(1);
  });

  it("still refuses the shared development database (existing protection, unchanged)", () => {
    productionEnv({ SUPABASE_URL: "https://pjvspgmciblnmmulkena.supabase.co" });
    expect(refusal(runProductionReadinessGate)?.out).toMatch(/known development project/);
  });

  it("does nothing outside production", () => {
    productionEnv({ NODE_ENV: "development", PRODUCTION_READINESS_ATTESTED: "" });
    expect(refusal(runProductionReadinessGate)).toBeNull();
    expect(printed).toEqual([]);
  });
});
