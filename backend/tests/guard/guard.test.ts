import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { evaluateTestTarget, assertSafeTestTarget, projectRefOfKey, loadTargetConfig, UnsafeTestTargetError, type TargetConfig } from "./testTargetGuard";

// The hard guard on where tests may run, the manifest that sorts every test into isolated or live, and the wiring that
// makes `npm test` unable to reach a real project. Pure: no database.

const DEV = "pjvspgmciblnmmulkena";
const TEST = "abcdefghij0123456789";   // a hypothetical approved, dedicated test project
const PROD = "zzzzzzzzzzzzzzzzzzzz";
const config: TargetConfig = { approvedProjectRefs: [TEST], deniedProjectRefs: [DEV, PROD] };
const jwt = (ref: string) => `x.${Buffer.from(JSON.stringify({ ref, role: "service_role" })).toString("base64url")}.y`;
const env = (o: Record<string, string | undefined>) => o;

describe("evaluateTestTarget", () => {
  it.each([
    ["http://127.0.0.1:9"], ["http://localhost:54321"], ["http://[::1]:54321"], ["http://0.0.0.0:1"], ["http://supabase.invalid"], ["http://host.docker.internal:54321"],
  ])("a local or dead address (%s) is always allowed: nothing leaves the machine", (url) => {
    expect(evaluateTestTarget(env({ SUPABASE_URL: url }), config)).toMatchObject({ allowed: true, kind: "local" });
  });

  it("the shared development project is REFUSED, even with ALLOW_LIVE_TESTS=1", () => {
    const v = evaluateTestTarget(env({ SUPABASE_URL: `https://${DEV}.supabase.co`, ALLOW_LIVE_TESTS: "1" }), config);
    expect(v).toMatchObject({ allowed: false, kind: "refused" });
    expect(v.reason).toMatch(/DENIED list/);
  });

  it("a denied project stays refused even if someone also lists it as approved (denied wins)", () => {
    const both: TargetConfig = { approvedProjectRefs: [DEV], deniedProjectRefs: [DEV] };
    expect(evaluateTestTarget(env({ SUPABASE_URL: `https://${DEV}.supabase.co`, ALLOW_LIVE_TESTS: "1" }), both).allowed).toBe(false);
  });

  it("a project that is not on the approved list is REFUSED (an unknown project is not assumed safe)", () => {
    const v = evaluateTestTarget(env({ SUPABASE_URL: "https://qqqqqqqqqqqqqqqqqqqq.supabase.co", ALLOW_LIVE_TESTS: "1" }), config);
    expect(v.allowed).toBe(false);
    expect(v.reason).toMatch(/not on the approved test-project list/);
  });

  it("an approved test project still needs the explicit ALLOW_LIVE_TESTS=1", () => {
    expect(evaluateTestTarget(env({ SUPABASE_URL: `https://${TEST}.supabase.co` }), config)).toMatchObject({ allowed: false });
    expect(evaluateTestTarget(env({ SUPABASE_URL: `https://${TEST}.supabase.co`, ALLOW_LIVE_TESTS: "true" }), config).allowed).toBe(false);
    expect(evaluateTestTarget(env({ SUPABASE_URL: `https://${TEST}.supabase.co`, ALLOW_LIVE_TESTS: "1" }), config)).toMatchObject({ allowed: true, kind: "approved_test_project" });
  });

  it("production is refused outright, whatever the address", () => {
    for (const e of [{ NODE_ENV: "production" }, { APP_ENV: "production" }]) {
      expect(evaluateTestTarget(env({ ...e, SUPABASE_URL: "http://127.0.0.1:9" }), config).allowed).toBe(false);
      expect(evaluateTestTarget(env({ ...e, SUPABASE_URL: `https://${TEST}.supabase.co`, ALLOW_LIVE_TESTS: "1" }), config).allowed).toBe(false);
    }
  });

  it("a missing, malformed or unrecognised address is refused", () => {
    expect(evaluateTestTarget(env({}), config).allowed).toBe(false);
    expect(evaluateTestTarget(env({ SUPABASE_URL: "not a url" }), config).allowed).toBe(false);
    expect(evaluateTestTarget(env({ SUPABASE_URL: "https://db.example.com" }), config).allowed).toBe(false);
    expect(evaluateTestTarget(env({ SUPABASE_URL: `https://${TEST}.supabase.co.evil.com`, ALLOW_LIVE_TESTS: "1" }), config).allowed).toBe(false);
  });

  it("a key issued for a DIFFERENT project than the address is refused (a test URL with a production key)", () => {
    const base = { SUPABASE_URL: `https://${TEST}.supabase.co`, ALLOW_LIVE_TESTS: "1" };
    const v = evaluateTestTarget(env({ ...base, SUPABASE_SERVICE_ROLE_KEY: jwt(PROD) }), config);
    expect(v.allowed).toBe(false);
    expect(v.reason).toMatch(/belongs to project/);
    expect(evaluateTestTarget(env({ ...base, SUPABASE_ANON_KEY: jwt(PROD) }), config).allowed).toBe(false);
    expect(evaluateTestTarget(env({ ...base, SUPABASE_SERVICE_ROLE_KEY: jwt(TEST) }), config).allowed).toBe(true);
  });

  it("reads the ref out of a key, and returns null for anything that is not a readable JWT", () => {
    expect(projectRefOfKey(jwt("abc"))).toBe("abc");
    expect(projectRefOfKey("sb_secret_xxx")).toBeNull();
    expect(projectRefOfKey(undefined)).toBeNull();
    expect(projectRefOfKey("a.b.c")).toBeNull();
  });
});

describe("assertSafeTestTarget", () => {
  it("throws a clear, actionable message when refused, and returns the verdict when allowed", () => {
    expect(() => assertSafeTestTarget(env({ SUPABASE_URL: `https://${DEV}.supabase.co`, ALLOW_LIVE_TESTS: "1" }), config)).toThrow(UnsafeTestTargetError);
    expect(() => assertSafeTestTarget(env({ SUPABASE_URL: `https://${DEV}.supabase.co` }), config)).toThrow(/REFUSING TO RUN.*approved-test-targets\.json/s);
    expect(assertSafeTestTarget(env({ SUPABASE_URL: "http://127.0.0.1:9" }), config).kind).toBe("local");
  });
});

describe("the committed configuration", () => {
  const real = loadTargetConfig();

  it("no hosted project is approved yet, and the shared development project is denied", () => {
    expect(real.approvedProjectRefs).toEqual([]);
    expect(real.deniedProjectRefs).toContain(DEV);
  });

  it("with the committed configuration the shared development project is refused", () => {
    expect(evaluateTestTarget(env({ SUPABASE_URL: `https://${DEV}.supabase.co`, ALLOW_LIVE_TESTS: "1" }), real).allowed).toBe(false);
  });

  it("the project the repository is linked to is on the denied list (so a live run cannot be pointed at it by accident)", () => {
    const linked = path.join(__dirname, "..", "..", "..", "supabase", ".temp", "project-ref");
    if (fs.existsSync(linked)) expect(real.deniedProjectRefs).toContain(fs.readFileSync(linked, "utf8").trim());
  });

  it("the project named in backend/.env is not approved for tests unless it is a dedicated test project", () => {
    const envFile = path.join(__dirname, "..", "..", ".env");
    if (!fs.existsSync(envFile)) return;
    const m = fs.readFileSync(envFile, "utf8").match(/^SUPABASE_URL=https:\/\/([a-z0-9]{20})\.supabase\.co/m);
    if (m) expect(real.approvedProjectRefs).not.toContain(m[1]);
  });
});

describe("the isolated suite cannot reach a real project", () => {
  it("setup.isolated.ts forces a dead local address and placeholder keys, and does not load .env", () => {
    const setup = fs.readFileSync(path.join(__dirname, "..", "setup.isolated.ts"), "utf8");
    expect(setup).toMatch(/SUPABASE_URL = "http:\/\/127\.0\.0\.1:9"/);
    expect(setup).not.toMatch(/^\s*import\s+["']dotenv|require\(["']dotenv/m);
    expect(process.env.SUPABASE_URL).toBe("http://127.0.0.1:9");        // and it is in force for this very run
    expect(process.env.SUPABASE_SERVICE_ROLE_KEY).toBe("isolated-suite-placeholder-key");
  });

  it("the default vitest config is the isolated one; the live config is separate and runs the guard first", () => {
    const def = fs.readFileSync(path.join(__dirname, "..", "..", "vitest.config.ts"), "utf8");
    const live = fs.readFileSync(path.join(__dirname, "..", "..", "vitest.live.config.ts"), "utf8");
    expect(def).toMatch(/setup\.isolated\.ts/); expect(def).toMatch(/manifest\.isolated/);
    expect(live).toMatch(/setup\.live\.ts/); expect(live).toMatch(/manifest\.live/);
    const setupLive = fs.readFileSync(path.join(__dirname, "..", "setup.live.ts"), "utf8");
    expect(setupLive.indexOf("assertSafeTestTarget(process.env)")).toBeGreaterThan(-1);
    const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "..", "package.json"), "utf8"));
    expect(pkg.scripts.test).toBe("vitest run");
    expect(pkg.scripts["test:live"]).toMatch(/vitest\.live\.config\.ts/);
  });

  it("every fixture-creating script runs the guard as its FIRST import", () => {
    const dir = path.join(__dirname, "..", "..", "scripts");
    const creators = fs.readdirSync(dir).filter(f => f.endsWith(".ts") && /^verify_|^integration-test|^phase7_|^phase8_|^smoke_test/.test(f))
      .filter(f => /ZZ_TEST|createTestUser|auth\.admin\.createUser|createUser\(/.test(fs.readFileSync(path.join(dir, f), "utf8")));
    expect(creators.length).toBeGreaterThan(20);
    for (const f of creators) expect(fs.readFileSync(path.join(dir, f), "utf8").startsWith('import "../tests/guard/assertScriptTarget";'), f).toBe(true);
  });
});

describe("the isolation manifest", () => {
  const root = path.join(__dirname, "..", "..");
  const manifest = JSON.parse(fs.readFileSync(path.join(root, "tests", "isolation-manifest.json"), "utf8")) as { isolated: string[]; live: string[] };
  const walk = (d: string, out: string[] = []): string[] => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p, out); else if (e.name.endsWith(".test.ts")) out.push(path.relative(root, p).split(path.sep).join("/"));
    }
    return out;
  };

  it("every test file is classified exactly once (a new test must be added to isolated or live)", () => {
    const all = walk(path.join(root, "tests")).sort();
    const listed = [...manifest.isolated, ...manifest.live].sort();
    expect(listed).toEqual(all);
    expect(manifest.isolated.filter(f => manifest.live.includes(f))).toEqual([]);
  });

  it("no isolated test uses the live-fixture helpers or opens a real client", () => {
    for (const f of manifest.isolated.filter(x => !x.startsWith("tests/guard/"))) {
      const src = fs.readFileSync(path.join(root, f), "utf8");
      expect(src, f).not.toMatch(/createTestUser|helpers\/testUser|helpers\/adminApp/);
    }
  });
});
