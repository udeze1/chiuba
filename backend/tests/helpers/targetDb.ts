// THE ONE PLACE a live test learns which PostgreSQL database it may write to (local disposable databases only).
//
// WHY: tests used to hard-code `twopin_rehearsal` (a rehearsal copy that must never be written by an ad-hoc run) or an older evidence database. A run pointed at a disposable database through the application stack
// silently wrote its fixture rows into the wrong database through these literals (2026-11-16 incident, docs/evidence/money_movement_closure/twopin_rehearsal_incident_2026-11-16.md).
//
// RULES (enforced here and by tests/security/test-db-target-guard.isolated.test.ts, which fails if any test file hard-codes a database name instead of calling testDb()):
//  * the database is TEST_DB_NAME (or the older TEST_POLICY_DB); a test's historical default is accepted ONLY if it is on the allowlist;
//  * `twopin_rehearsal`, `postgres`, `rehearsal` and anything that looks like a hosted or production project are REFUSED, whatever the source;
//  * only names on the disposable allowlist are accepted: opfund_verify_<x>, evid_test, evid_matrix, opctl_verify.
// A refusal throws with the exact reason; it is never silently replaced by another database.
const PROTECTED = /^(twopin_rehearsal|postgres|rehearsal|template0|template1)$|prod|supabase|pjvspgmciblnmmulkena/i;
const ALLOWED = /^(opfund_verify_[a-z0-9]+|evid_test|evid_matrix|opctl_verify)$/;

export function assertSafeTestDb(name: string | undefined, source: string): string {
  if (!name) throw new Error(`test database REFUSED: no database name (${source}). Set TEST_DB_NAME to a disposable database.`);
  if (PROTECTED.test(name)) throw new Error(`test database REFUSED: "${name}" (${source}) is protected (twopin_rehearsal, postgres, or a production-like name). Set TEST_DB_NAME to a disposable database such as opfund_verify_<x>.`);
  if (!ALLOWED.test(name)) throw new Error(`test database REFUSED: "${name}" (${source}) is not on the disposable allowlist (opfund_verify_<x>, evid_test, evid_matrix, opctl_verify).`);
  return name;
}

/** For module-level constants of a test that skips itself unless `enabled`: no resolution (so no refusal) while the file is skipped; the full checks run the moment it is enabled. */
export function testDbIf(enabled: boolean, fallback?: string): string { return enabled ? testDb(fallback) : "(not enabled)"; }

let announced = false;
/** The database this test run may use. `fallback` is the test's historical default; it is used only when no override is set AND it passes the checks above. */
export function testDb(fallback?: string): string {
  const fromEnv = process.env.TEST_DB_NAME ?? process.env.TEST_POLICY_DB;
  const name = assertSafeTestDb(fromEnv ?? fallback, fromEnv ? (process.env.TEST_DB_NAME ? "TEST_DB_NAME" : "TEST_POLICY_DB") : "the test's built-in default");
  if (!announced) { announced = true; console.log(`[test target database] ${name} (${fromEnv ? "from the environment" : "built-in default"}; local PostgreSQL 127.0.0.1)`); }
  return name;
}
