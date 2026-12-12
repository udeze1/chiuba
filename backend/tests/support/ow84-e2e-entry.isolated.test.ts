import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";

// ISOLATED (Day 66, OW-84 controlled end-to-end test; nothing hosted is contacted). Proves two things about backend/scripts/ow84-isolated-e2e-server.ts, the process that gate C would start:
//   1. STATIC: everything it imports (transitively) never reaches src/index.ts, the scheduler or crash reporting, and no file in that closure calls the startup hooks (ensureTreasuryAccounts only from
//      treasury.ts's own runtime paths, never at import), registers a cron job or timer, installs a process hook or listens (apart from the entry file's own single listen on 127.0.0.1).
//   2. REFUSAL: started in a child process with an unsafe or incomplete environment it exits with status 1, names every problem, and never prints that it is listening. The cases: no approval flag;
//      production; APP_ENV not development; real OTP; real provider; MFA not enforced; wrong project. A fully safe environment is NOT started here (that would listen and reach a database).
// Does NOT prove what the mounted routes write when used: those are the intended, separately approved effects of the test.

const BACKEND = path.resolve(__dirname, "../..");
const SRC = path.join(BACKEND, "src");
const ENTRY = path.join(BACKEND, "scripts", "ow84-isolated-e2e-server.ts");

function resolveImport(from: string, spec: string): string | null {
  if (!spec.startsWith(".")) return null;
  const base = path.resolve(path.dirname(from), spec);
  for (const c of [base + ".ts", path.join(base, "index.ts")]) if (fs.existsSync(c)) return c;
  return null;
}
function closure(entry: string): Map<string, string> {
  const seen = new Map<string, string>(); const todo = [entry];
  while (todo.length) {
    const f = todo.pop()!; if (seen.has(f)) continue;
    const text = fs.readFileSync(f, "utf8"); seen.set(f, text);
    for (const m of text.matchAll(/(?:from\s+|import\s*\(\s*|require\s*\(\s*|import\s+)["']([^"']+)["']/g)) { const r = resolveImport(f, m[1]); if (r) todo.push(r); }
  }
  return seen;
}
const strip = (t: string) => t.replace(/\/\/.*$/gm, "");

describe("OW-84 isolated end-to-end process: import closure", () => {
  const files = closure(ENTRY);
  const rel = (f: string) => path.relative(BACKEND, f).replace(/\\/g, "/");
  const names = [...files.keys()].map(rel);

  it("is large enough to be real and never reaches index.ts, the scheduler or crash reporting", () => {
    expect(names.length).toBeGreaterThan(100);
    for (const banned of ["src/index.ts", "src/lib/scheduler.ts", "src/lib/crashReporting.ts"]) expect(names).not.toContain(banned);
  });

  it("no file in the closure starts anything: no startup hook call, cron, process hook or timer; ensureTreasuryAccounts is called only inside treasury.ts functions", () => {
    const bad = [/recordStartup\s*\(/, /startScheduler\s*\(/, /assertTestOriginClosedInProduction\s*\(/, /cron\.schedule\s*\(/, /process\.on\s*\(/, /setInterval\s*\(/];
    const hits: string[] = [];
    for (const [f, text] of files) {
      const t = strip(text);
      for (const re of bad) if (re.test(t)) hits.push(rel(f) + " " + re);
      if (/\.listen\s*\(/.test(t) && f !== ENTRY) hits.push(rel(f) + " listen");
      if (/ensureTreasuryAccounts\s*\(/.test(t) && !f.endsWith(path.join("src", "lib", "treasury.ts"))) hits.push(rel(f) + " ensureTreasuryAccounts");
    }
    expect(hits).toEqual([]);
    // inside treasury.ts the call exists only in function bodies (the definition and the runtime paths of recordLiquidityEvent and the snapshot job), not at module level
    const treasury = strip(files.get(path.join(SRC, "lib", "treasury.ts")) ?? "");
    const lines = treasury.split("\n").filter((l) => /ensureTreasuryAccounts\s*\(/.test(l));
    expect(lines.length).toBeGreaterThan(0);
    for (const l of lines) expect(l.startsWith("ensureTreasuryAccounts(")).toBe(false);   // never a module-level statement
  });

  it("the entry file mounts exactly the intended routers and nothing else", () => {
    const text = strip(fs.readFileSync(ENTRY, "utf8"));
    const mounts = [...text.matchAll(/app\.use\(\s*"(\/[^"]*)"/g)].map((m) => m[1]).sort();
    expect(mounts).toEqual(["/admin", "/admin-mfa", "/auth", "/auth", "/auth/pin", "/auth/tx-auth", "/auth/tx-pin", "/support", "/utilities", "/wallet"].sort());
    expect(text).toMatch(/installAdminGuards\(app\)/);
    expect(text).not.toMatch(/app\.use\("\/(webhooks|scheduler|dev|notifications|referrals|groups)/);
    expect(text).toMatch(/listen\(port, "127\.0\.0\.1"/);
  });
});

describe("OW-84 isolated end-to-end process: it refuses an unsafe environment", () => {
  const SAFE: Record<string, string> = { OW84_E2E_APPROVED: "gate-c", NODE_ENV: "development", APP_ENV: "development", OTP_MOCK_MODE: "true", VFD_MOCK_MODE: "true", ADMIN_REQUIRE_MFA: "true", SUPABASE_URL: "https://pjvspgmciblnmmulkena.supabase.co" };
  function run(overrides: Record<string, string | undefined>) {
    const env: NodeJS.ProcessEnv = { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, TEMP: process.env.TEMP, ...SAFE, SUPABASE_SERVICE_ROLE_KEY: "x", DOTENV_CONFIG_PATH: path.join(BACKEND, "tests", "no-such.env") };
    for (const [k, v] of Object.entries(overrides)) { if (v === undefined) delete env[k]; else env[k] = v; }
    return spawnSync(process.execPath, [path.join(BACKEND, "node_modules", "ts-node", "dist", "bin.js"), "--transpile-only", ENTRY], { cwd: BACKEND, env, encoding: "utf8", timeout: 60000 });
  }
  const cases: Array<[string, Record<string, string | undefined>, RegExp]> = [
    ["no approval flag", { OW84_E2E_APPROVED: undefined }, /OW84_E2E_APPROVED=gate-c is not set/],
    ["production", { NODE_ENV: "production" }, /NODE_ENV is production/],
    ["APP_ENV not development", { APP_ENV: "staging" }, /APP_ENV must be development/],
    ["real OTP", { OTP_MOCK_MODE: "false" }, /OTP_MOCK_MODE must be true/],
    ["real provider", { VFD_MOCK_MODE: "false" }, /VFD_MOCK_MODE must not be false/],
    ["MFA not enforced", { ADMIN_REQUIRE_MFA: "false" }, /ADMIN_REQUIRE_MFA must be true/],
    ["wrong project", { SUPABASE_URL: "https://someotherproject.supabase.co" }, /not the expected project/],
  ];
  for (const [label, o, re] of cases) {
    it(`refuses: ${label}`, () => {
      const r = run(o);
      expect(r.status).toBe(1);
      expect(r.stderr).toMatch(/REFUSING TO START/);
      expect(r.stderr).toMatch(re);
      expect(r.stdout).not.toMatch(/listening/);
    }, 70000);
  }
});
