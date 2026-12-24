import path from "node:path";
import os from "node:os";
import { execFileSync } from "node:child_process";
import { testDb } from "./targetDb";

// Day 90: shared fixture for the live (disposable-database) suites that assert the INTENDED security model of the frozen-debit authorisation function: after the W7 request migration the function is reachable by nobody but its owner (the gated
// frozen_debit_request_decide function calls it). The A3 identity migration (20261126130000) and the W7 migration (20261126140000) are installed here when absent and removed afterwards, in the reverse order, only if this helper installed them.
// Nothing here creates a holder, a role, an administrator, a permitted use or an authorisation.
const PROPOSED = path.resolve(__dirname, "../../../supabase/proposed");
export const A3_UP = path.join(PROPOSED, "20261126130000_frozen_debit_authority_identity.sql");
export const A3_DOWN = path.join(PROPOSED, "20261126130000_frozen_debit_authority_identity.down.sql");
export const W7_UP = path.join(PROPOSED, "20261126140000_frozen_debit_requests.sql");
export const W7_DOWN = path.join(PROPOSED, "20261126140000_frozen_debit_requests.down.sql");
export const AUTHORISE_SIG = "public.authorise_restricted_account_debit(uuid,uuid,numeric,uuid,uuid,text,text,integer)";

type Sql = (q: string) => string;
type File = (f: string) => unknown;
const has = (sql: Sql, fn: string) => Number(sql(`select count(*) from pg_proc where proname='${fn}' and pronamespace='public'::regnamespace`)) >= 1;

/** installs A3 then W7 where absent; returns the function that removes what was installed, W7 first. */
export function ensureA3AndW7(sql: Sql, psqlFile: File): () => void {
  let a3 = false, w7 = false;
  if (!has(sql, "frozen_debit_holders")) { psqlFile(A3_UP); a3 = true; }
  if (!has(sql, "frozen_debit_request_create")) { psqlFile(W7_UP); w7 = true; }
  return () => { if (w7) psqlFile(W7_DOWN); if (a3) psqlFile(A3_DOWN); };
}

/** the privileges of the authorisation function for the three API roles and PUBLIC, as "anon,authenticated,service_role,public" t/f flags */
export const authoriseAcl = (sql: Sql): string => sql(`select concat_ws(',', has_function_privilege('anon','${AUTHORISE_SIG}','EXECUTE'), has_function_privilege('authenticated','${AUTHORISE_SIG}','EXECUTE'), has_function_privilege('service_role','${AUTHORISE_SIG}','EXECUTE'), has_function_privilege('public','${AUTHORISE_SIG}','EXECUTE'))`);

/** runs one SQL file against the disposable test database only */
export const psqlFileOnTestDb = (f: string): string => execFileSync(path.join(os.homedir(), "chiuba-tools", "pgsql", "bin", "psql.exe"), ["-h", "127.0.0.1", "-p", "5432", "-U", "postgres", "-d", testDb(), "-q", "-v", "ON_ERROR_STOP=1", "-f", f], { encoding: "utf8" });
