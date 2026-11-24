import { randomUUID } from "node:crypto";
import { execFileSync, execFile } from "node:child_process";
import { promisify } from "node:util";
import os from "node:os";
import path from "node:path";
import { setBalanceViaLedgerSql } from "./financialFixtures";
import { testDb } from "./targetDb";

// W0 (Day 73) shared helpers for the new DISPOSABLE-database suites (OW-58 evidence, OW-66 frozen/closed guard): psql only, no PostgREST, no hosted project.
// Every call goes through testDb(), which refuses anything that is not on the disposable allowlist (opfund_verify_<x>, evid_test, evid_matrix, opctl_verify).
const PSQL = path.join(os.homedir(), "chiuba-tools", "pgsql", "bin", "psql.exe");
const ARGS = (q: string) => ["-h", "127.0.0.1", "-p", "5432", "-U", "postgres", "-d", testDb(), "-At", "-v", "ON_ERROR_STOP=1", "-v", "VERBOSITY=verbose", "-c", q];
export const sql = (q: string): string => execFileSync(PSQL, ARGS(q), { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).replace(/\r/g, "").trim();
/** stderr of a failing statement ("" when it succeeded) */
export const sqlFails = (q: string): string => { try { sql(q); return ""; } catch (e) { return String((e as { stderr?: unknown }).stderr ?? e).replace(/\r/g, ""); } };
/** SQLSTATE of a failing statement, "OK" when it succeeded, "ERR" when the error carried no state */
export const code = (q: string): string => { const e = sqlFails(q); if (!e) return "OK"; const m = /ERROR:\s+([0-9A-Z]{5}):/.exec(e); return m ? m[1] : "ERR"; };
const pexec = promisify(execFile);
export const sqlAsync = async (q: string): Promise<{ out: string; err: string }> => { try { const r = await pexec(PSQL, ARGS(q), { encoding: "utf8" }); return { out: r.stdout.replace(/\r/g, "").trim(), err: "" }; } catch (e) { return { out: "", err: String((e as { stderr?: unknown }).stderr ?? e).replace(/\r/g, "") }; } };
export const codeOf = (err: string): string => { if (!err) return "OK"; const m = /ERROR:\s+([0-9A-Z]{5}):/.exec(err); return m ? m[1] : "ERR"; };

export const OP = () => sql("select id from accounts where account_type='chiuba_operating' limit 1");
export const SUSP = () => sql("select id from accounts where account_type='suspense' limit 1");
export const bal = (a: string) => Number(sql(`select balance from accounts where id='${a}'`));
export const rand = () => randomUUID().replace(/-/g, "").slice(0, 8);

export type U = { user: string; acct: string };
/** an UNMARKED fixture customer made by SQL only (auth row + the real create_user_onboarding function) */
export function mkUser(label: string): U {
  const id = randomUUID(); const n = rand(); const phone = `+234803${String(Math.floor(Math.random() * 9_000_000) + 1_000_000)}`;
  sql(`insert into auth.users (id, email, phone, email_confirmed_at, created_at, updated_at) values ('${id}', 'zz-w0-${label}-${n}@chiuba.test', '${phone}', now(), now(), now())`);
  sql(`select create_user_onboarding('${id}', '${phone}', 'zz-w0-${label}-${n}@chiuba.test', 'ZZ_TEST_FIXTURE (w0 ${label})', '${String(Math.floor(Math.random() * 9e9) + 1e9)}', 'ZW0-${n.toUpperCase()}')`);
  return { user: id, acct: sql(`select id from accounts where owner_id='${id}' and account_type='user_main' limit 1`) };
}
export const fund = (a: string, amount: number) => sql(setBalanceViaLedgerSql(a, amount));
/** a transaction row (any type and status) initiated by `user`; extra columns may be given as a SQL fragment pair */
export function mkTx(user: string | null, type = "withdrawal", status = "pending", amount = 1000, extra: { key?: string; metadata?: string } = {}): string {
  const id = randomUUID();
  sql(`insert into transactions (id, reference, transaction_type, status, total_amount, currency, initiated_by, idempotency_key, metadata) values ('${id}', 'W0-${rand()}', '${type}', '${status}', ${amount}, 'NGN', ${user ? `'${user}'` : "NULL"}, ${extra.key ? `'${extra.key}'` : "NULL"}, '${extra.metadata ?? "{}"}'::jsonb)`);
  return id;
}
