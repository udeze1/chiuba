import { describe, it, expect } from "vitest";
import { spawnSync } from "child_process";
import path from "path";
import os from "os";

// The real server entry point, started as a real process with forbidden
// configurations. It must exit with a failure BEFORE binding a port or touching
// a database, and say why. Nothing here connects to anything: the guard runs
// before the Supabase client is even created.

const backendDir = path.join(__dirname, "../..");
const DEV_URL = "https://pjvspgmciblnmmulkena.supabase.co";
const OTHER_URL = "https://abcdefghijklmnopqrst.supabase.co";

function boot(env: Record<string, string>) {
  const r = spawnSync(process.execPath, ["-r", "ts-node/register/transpile-only", "src/index.ts"], {
    cwd: backendDir, timeout: 90_000, encoding: "utf8",
    env: {
      // A clean slate: only what each case sets, so the developer's own .env cannot leak in.
      PATH: process.env.PATH ?? "", SystemRoot: process.env.SystemRoot ?? "",
      SUPABASE_SERVICE_ROLE_KEY: "not-a-real-key", PORT: "3398", SCHEDULER_ENABLED: "false",
      DOTENV_CONFIG_QUIET: "true",
      // dotenv/config reads backend/.env and fills in anything unset; point it at a file that does not
      // exist so the developer's own settings (for example OTP_MOCK_MODE=true) cannot leak into a case.
      DOTENV_CONFIG_PATH: path.join(os.tmpdir(), "chiuba-no-such-env-file"),
      ...env,
    },
  });
  return { code: r.status, out: `${r.stdout ?? ""}${r.stderr ?? ""}` };
}

const PROD_REQUIRED = { VFD_BASE_URL: "https://x.example", VFD_CLIENT_ID: "x", VFD_CLIENT_SECRET: "x", VFD_WEBHOOK_SECRET: "x", SUPPORT_CONTENT_ENCRYPTION_KEY: "x", VFD_MOCK_MODE: "false", KYC_PROVIDER_HISTORY: "durable",   // later start-up requirements; these tests are about OTHER refusals. The identity key below is a synthetic test value.
  IDENTITY_HASH_ACTIVE_VERSION: "2", IDENTITY_HASH_PEPPER_V2: "ab".repeat(32), IDENTITY_HASH_KCV_V2: "b86a9136b52d58d1", IDENTITY_HASH_REQUIRE_KEYED: "true",
  CHIUBA_ORG_ID: "11111111-2222-4333-8444-555555555555" };   // R-01 (Day 107): a production boot now requires the organisation uuid; these tests are about OTHER refusals, so the fixture supplies a valid one

describe("the real server refuses to start with a configuration that mixes environments", () => {
  it("Developer Edition pointed at a database that is not a registered developer project", () => {
    const r = boot({ APP_ENV: "development", NODE_ENV: "development", SUPABASE_URL: OTHER_URL, VFD_MOCK_MODE: "true" });
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/Refusing to start/);
    expect(r.out).toMatch(/not a registered developer database/);
  }, 120_000);

  it("Developer Edition with a live payment endpoint", () => {
    const r = boot({ APP_ENV: "development", NODE_ENV: "development", SUPABASE_URL: DEV_URL, VFD_MOCK_MODE: "false", VFD_BASE_URL: "https://api-apps.vfdbank.systems", KYC_PROVIDER_HISTORY: "durable" });
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/never be able to initiate a real payment/);
  }, 120_000);

  it("Production pointed at the developer database", () => {
    const r = boot({ APP_ENV: "production", NODE_ENV: "production", SUPABASE_URL: DEV_URL, ...PROD_REQUIRED });
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/developer database/);
  }, 120_000);

  it("Production with developer tools switched on", () => {
    const r = boot({ APP_ENV: "production", NODE_ENV: "production", SUPABASE_URL: OTHER_URL, DEV_TOOLS_ENABLED: "true", ...PROD_REQUIRED });
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/DEV_TOOLS_ENABLED/);
  }, 120_000);

  it("developer tools without APP_ENV=development", () => {
    const r = boot({ NODE_ENV: "development", SUPABASE_URL: DEV_URL, DEV_TOOLS_ENABLED: "true" });
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/only allowed when APP_ENV=development/);
  }, 120_000);
});
