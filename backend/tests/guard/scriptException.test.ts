import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { evaluateScriptException, loadExceptions, type ScriptException } from "./scriptException";
import { evaluateTestTarget, loadTargetConfig } from "./testTargetGuard";

const DEV = "pjvspgmciblnmmulkena";
const BACKEND = path.join(__dirname, "..", "..");
const SCRIPT = path.join(BACKEND, "scripts", "stage3b_trust_recompute_chiuba_dev.ts");
const base = { SUPABASE_URL: `https://${DEV}.supabase.co`, ALLOW_LIVE_TESTS: "1", VFD_MOCK_MODE: "true", NODE_ENV: "development", APP_ENV: "development" };
const entry: ScriptException = { script: "scripts/stage3b_trust_recompute_chiuba_dev.ts", projectRef: DEV, purpose: "x", creates_fixtures: false, allowedWriteTables: ["trust_engine"], dryRunApproved: true, applyApproved: false, approvedBy: "x", approvedOn: "x" };

describe("the exact-script exception does not weaken the existing guard", () => {
  it("the shared development project is STILL refused by the unchanged guard and still on the denied list", () => {
    expect(loadTargetConfig().deniedProjectRefs).toContain(DEV); expect(loadTargetConfig().approvedProjectRefs).toEqual([]);
    expect(evaluateTestTarget(base, loadTargetConfig())).toMatchObject({ allowed: false, kind: "refused" });
  });
  it("assertScriptTarget.ts and testTargetGuard.ts contain no reference to the exception mechanism", () => {
    for (const f of ["assertScriptTarget.ts", "testTargetGuard.ts"]) expect(fs.readFileSync(path.join(__dirname, f), "utf8")).not.toMatch(/scriptException|approved-script-exceptions/);
  });
  it("the real registry holds exactly one exception, for the exact script and project, non-fixture, apply NOT approved", () => {
    const e = loadExceptions(); expect(e).toHaveLength(1); expect(e[0]).toMatchObject({ script: entry.script, projectRef: DEV, creates_fixtures: false, allowedWriteTables: ["trust_engine"], dryRunApproved: true, applyApproved: false });
  });
});

describe("evaluateScriptException", () => {
  it("allows the dry run for the exact script on the exact project", () => expect(evaluateScriptException(SCRIPT, base, false, [entry])).toMatchObject({ allowed: true, mode: "dry_run" }));
  it("REFUSES apply while applyApproved is false", () => { const v = evaluateScriptException(SCRIPT, base, true, [entry]); expect(v.allowed).toBe(false); expect(v.reason).toMatch(/NOT approved/); });
  it("allows apply only when the entry itself says so", () => expect(evaluateScriptException(SCRIPT, base, true, [{ ...entry, applyApproved: true }])).toMatchObject({ allowed: true, mode: "apply" }));
  it("REFUSES any other script, including a copy under another name", () => { for (const s of ["scripts/other.ts", "scripts/stage3b_trust_recompute_chiuba_dev_copy.ts", "tests/stage3b_trust_recompute_chiuba_dev.ts"]) expect(evaluateScriptException(path.join(BACKEND, s), base, false, [entry]).allowed, s).toBe(false); });
  it("REFUSES another project, a missing ALLOW_LIVE_TESTS, VFD not in mock mode, production, a mismatched key, and a fixture-creating entry", () => {
    expect(evaluateScriptException(SCRIPT, { ...base, SUPABASE_URL: "https://abcdefghij0123456789.supabase.co" }, false, [entry]).allowed).toBe(false);
    expect(evaluateScriptException(SCRIPT, { ...base, ALLOW_LIVE_TESTS: undefined }, false, [entry]).allowed).toBe(false);
    expect(evaluateScriptException(SCRIPT, { ...base, VFD_MOCK_MODE: "false" }, false, [entry]).allowed).toBe(false);
    expect(evaluateScriptException(SCRIPT, { ...base, APP_ENV: "production" }, false, [entry]).allowed).toBe(false);
    const k = `x.${Buffer.from(JSON.stringify({ ref: "zzzzzzzzzzzzzzzzzzzz" })).toString("base64url")}.y`;
    expect(evaluateScriptException(SCRIPT, { ...base, SUPABASE_SERVICE_ROLE_KEY: k }, false, [entry]).allowed).toBe(false);
    expect(evaluateScriptException(SCRIPT, base, false, [{ ...entry, creates_fixtures: true }]).allowed).toBe(false);
  });
});

describe("the exempted script is bound to what its exception says", () => {
  const src = fs.readFileSync(SCRIPT, "utf8");
  it("uses the exception verifier, never imports the guard, performs no insert/delete, and captures events instead of emitting them", () => {
    expect(src).toContain("assertScriptException(__filename"); expect(src).not.toMatch(/assertScriptTarget|testTargetGuard/);
    expect(src).not.toMatch(/supabase\s*\.from\([^)]*\)\s*\.(insert|delete)\(/);   /* database chains only: a Map.delete is not a database write */ expect(src).toMatch(/\(events as any\)\.emitEvent\s*=/);
  });
});
