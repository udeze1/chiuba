import { describe, it, expect } from "vitest";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { probeRefusal } from "../../scripts/probe_vfd_ref";
import { VFD_DEV_HOST } from "../../src/lib/payments/vfdSandboxGuard";

// The VFD status-query probe (backend/scripts/probe_vfd_ref.ts) must refuse to run anywhere but the DEV sandbox, deliberately switched on, with a reference.
// Isolated: the pure guard is tested directly, and the real script is started as a child process with refusing environments only (it must exit 2 before any
// network call). No provider call is made, no credential is used or printed.
const ok = { VFD_MOCK_MODE: "false", VFD_SANDBOX_LIVE: "true", VFD_BASE_URL: `https://${VFD_DEV_HOST}`, VFD_CLIENT_ID: "x", VFD_CLIENT_SECRET: "y", NODE_ENV: "development" };

describe("probe_vfd_ref guard", () => {
  it("passes only with every condition and a reference", () => { expect(probeRefusal(ok, "REF-1")).toBeNull(); });
  it("refuses without a reference", () => { expect(probeRefusal(ok, undefined)).toMatch(/reference/); expect(probeRefusal(ok, "  ")).toMatch(/reference/); });
  it("refuses while mock mode is on or unset, or the explicit sandbox switch is off", () => {
    expect(probeRefusal({ ...ok, VFD_MOCK_MODE: "true" }, "R")).toMatch(/mock mode/);
    expect(probeRefusal({ ...ok, VFD_MOCK_MODE: undefined }, "R")).toMatch(/mock mode/);
    expect(probeRefusal({ ...ok, VFD_SANDBOX_LIVE: undefined }, "R")).toMatch(/VFD_SANDBOX_LIVE/);
    expect(probeRefusal({ ...ok, VFD_SANDBOX_LIVE: "yes" }, "R")).toMatch(/VFD_SANDBOX_LIVE/);
  });
  it("refuses in production", () => { expect(probeRefusal({ ...ok, NODE_ENV: "production" }, "R")).toMatch(/production/); });
  it("refuses any host but the exact DEV host: production-like, look-alike, substring, user-info, http, IP, missing", () => {
    for (const u of ["https://api-apps.vfdbank.systems", `https://${VFD_DEV_HOST}.evil.example`, `https://evil.example/${VFD_DEV_HOST}`, `https://user:pw@${VFD_DEV_HOST}`, `http://${VFD_DEV_HOST}`, "https://203.0.113.9", "not a url", ""]) {
      expect(probeRefusal({ ...ok, VFD_BASE_URL: u || undefined }, "R"), u).not.toBeNull();
    }
  });
  it("refuses without credentials", () => { expect(probeRefusal({ ...ok, VFD_CLIENT_ID: undefined }, "R")).toMatch(/credentials/); });

  it("the real script exits 2 with a refusal (no network call) when started in a refusing environment", () => {
    const script = path.join(__dirname, "..", "..", "scripts", "probe_vfd_ref.ts");
    const bin = path.join(__dirname, "..", "..", "node_modules", "ts-node", "dist", "bin.js");
    // a production-like host with otherwise valid switches: the guard must stop it; the credentials are throwaway text and never printed
    const r = spawnSync(process.execPath, [bin, "--transpile-only", script, "REF-NEVER-SENT"], {
      encoding: "utf8", timeout: 90_000,
      env: { PATH: process.env.PATH, DOTENV_CONFIG_QUIET: "true", VFD_MOCK_MODE: "false", VFD_SANDBOX_LIVE: "true", VFD_BASE_URL: "https://api-apps.vfdbank.systems", VFD_CLIENT_ID: "x", VFD_CLIENT_SECRET: "y", NODE_ENV: "development" },
    });
    expect(r.status).toBe(2);
    expect(r.stderr).toMatch(/refusing/);
    expect(r.stdout).toBe("");   // nothing printed: no provider answer (dotenv banner silenced)
  }, 120_000);
  it("the real script also exits 2 when mock mode is on", () => {
    const script = path.join(__dirname, "..", "..", "scripts", "probe_vfd_ref.ts");
    const bin = path.join(__dirname, "..", "..", "node_modules", "ts-node", "dist", "bin.js");
    const r = spawnSync(process.execPath, [bin, "--transpile-only", script, "REF-NEVER-SENT"], { encoding: "utf8", timeout: 90_000, env: { PATH: process.env.PATH, DOTENV_CONFIG_QUIET: "true", VFD_MOCK_MODE: "true" } });   // set explicitly so a local .env can never turn it into a real call
    expect(r.status).toBe(2);
    expect(r.stderr).toMatch(/mock mode/);
  }, 120_000);
});
