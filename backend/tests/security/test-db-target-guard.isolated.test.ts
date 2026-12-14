import { describe, it, expect, vi, afterEach } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { assertSafeTestDb, testDb, testDbIf } from "../helpers/targetDb";

// ISOLATED: no database. Guards the rule that no test may choose its own PostgreSQL database: every test resolves it through helpers/targetDb.ts, which REFUSES twopin_rehearsal, postgres and production-like names and
// accepts only disposable databases. Background: docs/evidence/money_movement_closure/twopin_rehearsal_incident_2026-11-16.md.
const TESTS = path.join(__dirname, "..");
const walk = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
const files = walk(TESTS).filter((f) => f.endsWith(".ts") && !f.endsWith(`${path.sep}targetDb.ts`) && !f.endsWith("test-db-target-guard.isolated.test.ts"));

describe("the resolver", () => {
  afterEach(() => vi.unstubAllEnvs());
  it("REFUSES twopin_rehearsal, postgres, rehearsal, template databases and production-like names, whatever supplies them", () => {
    for (const bad of ["twopin_rehearsal", "postgres", "rehearsal", "template1", "prod_db", "chiuba_production", "pjvspgmciblnmmulkena", "supabase_db", "TWOPIN_REHEARSAL"]) expect(() => assertSafeTestDb(bad, "test"), bad).toThrow(/REFUSED/);
    expect(() => assertSafeTestDb(undefined, "test")).toThrow(/REFUSED/);
    expect(() => assertSafeTestDb("some_other_db", "test")).toThrow(/not on the disposable allowlist/);
  });
  it("accepts only the disposable allowlist", () => { for (const ok of ["opfund_verify_u", "opfund_verify_g", "evid_test", "evid_matrix", "opctl_verify"]) expect(assertSafeTestDb(ok, "test")).toBe(ok); });
  it("a test whose built-in default is twopin_rehearsal is REFUSED unless TEST_DB_NAME names a disposable database; an env override to a protected name is refused too", () => {
    vi.stubEnv("TEST_DB_NAME", ""); delete process.env.TEST_DB_NAME; delete process.env.TEST_POLICY_DB;
    expect(() => testDb("twopin_rehearsal")).toThrow(/REFUSED/);
    vi.stubEnv("TEST_DB_NAME", "opfund_verify_u"); expect(testDb("twopin_rehearsal")).toBe("opfund_verify_u");
    vi.stubEnv("TEST_DB_NAME", "twopin_rehearsal"); expect(() => testDb("evid_test")).toThrow(/REFUSED/);
    vi.stubEnv("TEST_DB_NAME", "opfund_verify_u"); vi.stubEnv("TEST_POLICY_DB", "twopin_rehearsal"); expect(testDb()).toBe("opfund_verify_u");   // TEST_DB_NAME wins
  });
  it("testDbIf does not resolve (so cannot refuse) while a self-skipping test file is skipped, and resolves fully when enabled", () => {
    delete process.env.TEST_DB_NAME; delete process.env.TEST_POLICY_DB;
    expect(testDbIf(false, "twopin_rehearsal")).toBe("(not enabled)");
    expect(() => testDbIf(true, "twopin_rehearsal")).toThrow(/REFUSED/);
  });
});

describe("no test file chooses its own database", () => {
  it("no test, helper or script under backend/tests hard-codes a database name for psql: every `-d` argument comes from testDb()/testDbIf() or a value derived from them", () => {
    const offenders: string[] = [];
    for (const f of files) {
      const src = fs.readFileSync(f, "utf8");
      for (const m of src.matchAll(/"-d",\s*([^,\]]+)/g)) if (!/^(testDb\(|testDbIf\(|db\(\)|DB\b)/.test(m[1].trim())) offenders.push(`${path.relative(TESTS, f)}: "-d", ${m[1].trim().slice(0, 60)}`);
    }
    expect(offenders).toEqual([]);
  });
  it("no test names a literal database inside SQL text (for example `datname = 'evid_test'`): the name must come from testDb()", () => {
    const offenders: string[] = [];
    for (const f of files) for (const m of fs.readFileSync(f, "utf8").matchAll(/datname\s*=\s*'([a-z_0-9]+)'/g)) offenders.push(`${path.relative(TESTS, f)}: datname = '${m[1]}'`);
    expect(offenders).toEqual([]);
  });
  it("the string twopin_rehearsal appears in a test file only as the (refused) argument of testDb()/testDbIf(), never as a usable value", () => {
    const offenders: string[] = [];
    for (const f of files) {
      const stripped = fs.readFileSync(f, "utf8").replace(/testDb(If)?\([^)]*"twopin_rehearsal"\)/g, "").split("\n").filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).join("\n");
      if (/["'`]twopin_rehearsal["'`]/.test(stripped)) offenders.push(path.relative(TESTS, f));
    }
    expect(offenders).toEqual([]);
  });
  it("the module-level database constants in self-skipping tests are lazy (testDbIf), so a skipped file never throws at import", () => {
    for (const rel of ["security/function-permission-matrix.live.test.ts", "security/ledger-movement-key.live.test.ts", "security/transaction-status-guard.live.test.ts", "decisionSnapshots/decision-snapshots.live.test.ts"]) {
      const src = fs.readFileSync(path.join(TESTS, rel), "utf8");
      expect(src, rel).toMatch(/testDbIf\(LOCAL,/);
      expect(src, rel).not.toMatch(/^const (BASE|DB)\b[^\n]*\btestDb\(/m);
    }
  });
});
