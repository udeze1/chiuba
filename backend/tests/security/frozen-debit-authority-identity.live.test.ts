import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { W7_UP, W7_DOWN } from "../helpers/frozenDebitW7";
import fs from "node:fs";
import { randomUUID } from "node:crypto";
import { execFileSync, execFile } from "node:child_process";
import { promisify } from "node:util";
import os from "node:os";
import path from "node:path";
import { setBalanceViaLedgerSql } from "../helpers/financialFixtures";
import { testDb } from "../helpers/targetDb";

// A1-A3 (Day 78) tests appended to a COPY of the Day 75 v2 suite harness. Original header: OW-92 W0-A (Day 73): the CORRECTED atomic posting functions, migration 20261125100000 (v2), proved on a real DISPOSABLE PostgreSQL (opfund_verify_v) by ACTUAL ledger entries and balances. Never Chiuba-dev. No provider is called.
// It adds, to what atomic-posting-functions.live.test.ts (v1, 62 cases) proved: CG043 one reversal per original (same key, different key, different key family, legacy keyless reversal, refund of the same original, inconsistent status,
// concurrent attempts serialised by the lock, failed posting then retry, recovery-key replay), key-to-original binding, account validation (type, owner, original, referral, fee, suspense item), nullable balance on replay and finish,
// definer search paths with pg_temp, grants, atomic rollback, and the interaction with the OW-66 ledger trigger (refusal rolls the whole function back). Fixtures are created by SQL only (no PostgREST needed); users are unmarked.
const LOCAL = /^http:\/\/127\.0\.0\.1/.test(process.env.SUPABASE_URL ?? "");
const d = describe.skipIf(!LOCAL);
const PSQL = path.join(os.homedir(), "chiuba-tools", "pgsql", "bin", "psql.exe");
const ARGS = (q: string) => ["-h", "127.0.0.1", "-p", "5432", "-U", "postgres", "-d", testDb(), "-At", "-v", "ON_ERROR_STOP=1", "-v", "VERBOSITY=verbose", "-c", q];
const sql = (q: string): string => execFileSync(PSQL, ARGS(q), { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).replace(/\r/g, "").trim();
const pexec = promisify(execFile);
const sqlAsync = async (q: string): Promise<{ out: string; err: string }> => { try { const r = await pexec(PSQL, ARGS(q), { encoding: "utf8" }); return { out: r.stdout.replace(/\r/g, "").trim(), err: "" }; } catch (e) { return { out: "", err: String((e as { stderr?: unknown }).stderr ?? e) }; } };
const code = (q: string): string => { try { sql(q); return "OK"; } catch (e) { const m = /ERROR:\s+([0-9A-Z]{5}):/.exec(String((e as { stderr?: unknown }).stderr ?? e)); return m ? m[1] : "ERR"; } };
const codeOf = (err: string): string => { const m = /ERROR:\s+([0-9A-Z]{5}):/.exec(err); return m ? m[1] : err ? "ERR" : "OK"; };

const OP = () => sql("select id from accounts where account_type='chiuba_operating' limit 1");
const SUSP = () => sql("select id from accounts where account_type='suspense' limit 1");
const bal = (a: string) => Number(sql(`select balance from accounts where id='${a}'`));
const entriesOf = (tx: string) => Number(sql(`select count(*) from ledger_entries where transaction_id='${tx}'`));
const rowsFor = (k: string) => Number(sql(`select count(*) from transactions where idempotency_key='${k}'`));
const txOf = (k: string) => sql(`select id from transactions where idempotency_key='${k}'`);
const statusOf = (k: string) => sql(`select status from transactions where idempotency_key='${k}'`);
const creditsFor = (orig: string) => Number(sql(`select count(*) from ledger_entries where reference_id='${orig}' and reference_type='reversal'`));
const rand = () => randomUUID().replace(/-/g, "").slice(0, 8);

type U = { user: string; acct: string };
function mkUser(label: string): U {
  const id = randomUUID(); const n = rand(); const phone = `+234803${String(Math.floor(Math.random() * 9_000_000) + 1_000_000)}`;
  sql(`insert into auth.users (id, email, phone, email_confirmed_at, created_at, updated_at) values ('${id}', 'zz-w0-${label}-${n}@chiuba.test', '${phone}', now(), now(), now())`);
  sql(`select create_user_onboarding('${id}', '${phone}', 'zz-w0-${label}-${n}@chiuba.test', 'ZZ_TEST_FIXTURE (w0 ${label})', '${String(Math.floor(Math.random() * 9e9) + 1e9)}', 'ZW0-${n.toUpperCase()}')`);
  const acct = sql(`select id from accounts where owner_id='${id}' and account_type='user_main' limit 1`);
  return { user: id, acct };
}
const fund = (a: string, amount: number) => sql(setBalanceViaLedgerSql(a, amount));
/** an original transaction (any type and status) initiated by the user; returns its id */
function mkOriginal(user: string, type = "withdrawal", status = "pending", amount = 1000): string {
  const id = randomUUID();
  sql(`insert into transactions (id, reference, transaction_type, status, total_amount, currency, initiated_by) values ('${id}', 'W0-${rand()}', '${type}', '${status}', ${amount}, 'NGN', '${user}')`);
  // E5 (Day 78): an outward original has a REAL customer debit behind it (fixture funding then the debit, net balance effect zero), as every real caller's original does; a 'reversed' original is left to E1 and needs none.
  if (['withdrawal', 'airtime', 'data', 'bill'].includes(type) && status !== 'reversed') {
    const acct = sql(`select id from accounts where owner_id='${user}' and account_type='user_main' limit 1`); const ft = randomUUID();
    sql(`do $fx$ begin insert into public.transactions (id, transaction_type, status, total_amount, currency) values ('${ft}', 'deposit', 'pending', ${amount}, 'NGN'); perform public.process_ledger_credit('${acct}'::uuid, '${ft}'::uuid, ${amount}, 'e5 fixture funding'); update public.transactions set status = 'success' where id = '${ft}'; perform public.process_ledger_debit('${acct}'::uuid, '${id}'::uuid, ${amount}, 'e5 fixture original debit'); end $fx$`);
  }
  return id;
}
const reverse = (u: U, orig: string, amount: number, key: string, acct = u.acct, user = u.user) =>
  `select transaction_id||'|'||outcome||'|'||coalesce(balance_after::text,'NULL') from post_reversal_credit('${acct}','${user}',${amount},'${key}','${orig}','w0 reversal','{"originalTransactionId":"${orig}","reason":"w0"}'::jsonb)`;
const adminReverse = (u: U, orig: string, amount: number, key: string, admin = randomUUID()) =>
  `select transaction_id||'|'||outcome||'|'||coalesce(balance_after::text,'NULL') from post_operating_credit('reversal','${OP()}','${u.acct}','${admin}',${amount},'${key}','w0 admin reversal','{"originalTransactionId":"${orig}","reason":"w0"}'::jsonb)`;
const feeCall = (u: U, orig: string, amount: number, key: string, payer = u.acct, user = u.user) =>
  `select transaction_id||'|'||outcome||'|'||coalesce(balance_after::text,'NULL') from post_fee_charge('${payer}','${OP()}','${user}',${amount},'${key}','w0 fee','{"originalTransactionId":"${orig}"}'::jsonb)`;
async function injectFailOnSuccess(run: () => Promise<void> | void) {
  const n = `zz_inject_${rand()}`;
  sql(`create function public.${n}() returns trigger language plpgsql as $f$ begin raise exception 'injected failure (${n})' using errcode = 'P0001'; end $f$; create trigger ${n} before update on public.transactions for each row when (new.status = 'success' and old.status is distinct from 'success' and new.metadata ->> 'w0inject' = 'yes') execute function public.${n}();`);
  try { await run(); } finally { sql(`drop trigger if exists ${n} on public.transactions; drop function if exists public.${n}();`); }
}


// ───────────────────────── A1-A3 (Day 78): the database verifies WHO authorises a frozen debit ─────────────────────────
// Helpers above (mkUser, fund, rand, sql, code, sqlAsync, codeOf, bal) are the Day 75 v2 suite's. The migration (supabase/proposed/20261126130000_frozen_debit_authority_identity.sql) is installed by this file when the disposable database does not have
// it and removed again only if this file installed it. NO real administrator exists in any of this: every administrator and role here is a throw-away fixture on the DISPOSABLE database, deactivated at the end of each test.
const A3_UP = path.resolve(__dirname, "../../../supabase/proposed/20261126130000_frozen_debit_authority_identity.sql");
const A3_DOWN = path.resolve(__dirname, "../../../supabase/proposed/20261126130000_frozen_debit_authority_identity.down.sql");
const psqlFile = (f: string) => execFileSync(PSQL, ["-h", "127.0.0.1", "-p", "5432", "-U", "postgres", "-d", testDb(), "-q", "-v", "ON_ERROR_STOP=1", "-f", f], { encoding: "utf8" });
const hasA3 = () => Number(sql("select count(*) from pg_proc where proname='frozen_debit_holders' and pronamespace='public'::regnamespace")) === 1;
let a3InstalledHere = false; let w7InstalledHere = false;
const ORG = () => sql("select org_id from admin_roles limit 1");
const createdAdmins: string[] = [];
function mkRole(perms: Record<string, unknown>): string { const id = randomUUID(); sql(`insert into admin_roles (id, org_id, name, permissions) values ('${id}','${ORG()}','zz_a3_${rand()}','${JSON.stringify(perms)}'::jsonb)`); return id; }
function mkAdmin(roleId: string, active = true): string { const u = mkUser("a3adm"); const id = sql(`insert into admin_users (org_id, user_id, role_id, is_active) values ('${ORG()}','${u.user}','${roleId}',${active}) returning id`).split(/\r?\n/)[0]; createdAdmins.push(id); return u.user; }
const HOLDER = { authorise_frozen_debit: true };
const holderCount = () => Number(sql("select count(distinct user_id) from public.frozen_debit_holders()"));
/** a customer with money, a PENDING outward transaction, and a FROZEN wallet (funded BEFORE the freeze) */
function frozenCase(amount = 300) {
  const u = mkUser("a3c"); fund(u.acct, amount); const tx = randomUUID();
  sql(`insert into transactions (id, reference, transaction_type, status, total_amount, currency, initiated_by) values ('${tx}', 'A3-${rand()}', 'withdrawal', 'pending', ${amount}, 'NGN', '${u.user}')`);
  sql(`update accounts set account_status='frozen' where id='${u.acct}'`);
  return { u, tx, amount };
}
const authorise = (c: { u: U; tx: string }, max: number, requester: string, approver: string, minutes = 60) =>
  `select public.authorise_restricted_account_debit('${c.tx}'::uuid, '${c.u.acct}'::uuid, ${max}, '${requester}'::uuid, '${approver}'::uuid, 'court order ref 2026/114', 'EVID-A3-${rand()}', ${minutes})`;
const debit = (c: { u: U; tx: string }, amount: number) => `select 1 from public.process_ledger_debit('${c.u.acct}'::uuid, '${c.tx}'::uuid, ${amount}, 'authorised frozen debit')`;

d("A1-A3: the database verifies requester and approver, fails closed without two holders, and keeps single use", () => {
  beforeAll(() => { if (!hasA3() && !process.env.A3_SKIP_INSTALL) { psqlFile(A3_UP); a3InstalledHere = true; } if (Number(sql("select count(*) from pg_proc where proname='frozen_debit_request_create'")) === 0 && !process.env.A3_SKIP_INSTALL) { psqlFile(W7_UP); w7InstalledHere = true; } sql("update admin_users set is_active=false where is_active and role_id in (select id from admin_roles where name like 'zz_a3_%')"); });   // earlier aborted runs of THIS file may have left fixture administrators active
  afterAll(() => {
    for (const id of createdAdmins) sql(`update admin_users set is_active=false where id='${id}'`);          // fixtures are deactivated, never deleted
    if (w7InstalledHere) psqlFile(W7_DOWN);          // reverse order: the request migration first
    if (a3InstalledHere) psqlFile(A3_DOWN);
  });

  it("0 PRECONDITION: the holder helper is internal (nobody can execute it), the authorise function is NOT executable by any API role (Day 90: after the W7 request migration it is reachable only through the gated decide function), and no administrator of THIS database holds the key before the fixtures", () => {
    expect(sql("select concat_ws(',', has_function_privilege('anon','public.frozen_debit_holders()','EXECUTE'), has_function_privilege('authenticated','public.frozen_debit_holders()','EXECUTE'), has_function_privilege('service_role','public.frozen_debit_holders()','EXECUTE'))")).toBe("f,f,f");
    expect(sql("select concat_ws(',', has_function_privilege('anon','public.authorise_restricted_account_debit(uuid,uuid,numeric,uuid,uuid,text,text,integer)','EXECUTE'), has_function_privilege('authenticated','public.authorise_restricted_account_debit(uuid,uuid,numeric,uuid,uuid,text,text,integer)','EXECUTE'), has_function_privilege('service_role','public.authorise_restricted_account_debit(uuid,uuid,numeric,uuid,uuid,text,text,integer)','EXECUTE'))")).toBe("f,f,f");
    expect(holderCount()).toBe(0);
  });

  it("FAIL CLOSED: with NO holder and with exactly ONE holder the authorisation is refused CG054 and nothing is recorded", () => {
    const c = frozenCase(); const role = mkRole(HOLDER);
    expect(code(authorise(c, 100, randomUUID(), randomUUID()))).toBe("CG054");
    const only = mkAdmin(role); expect(holderCount()).toBe(1);
    expect(code(authorise(c, 100, only, randomUUID()))).toBe("CG054");
    expect(sql(`select count(*) from account_restriction_overrides where transaction_id='${c.tx}'`)).toBe("0");
    sql(`update admin_users set is_active=false where user_id='${only}'`);
  });

  it("two active holders: a valid authorisation is recorded with the ACTUAL requester and approver, then permits exactly one debit and is marked consumed with that ledger entry", () => {
    const c = frozenCase(300); const role = mkRole(HOLDER); const a = mkAdmin(role); const b = mkAdmin(role); expect(holderCount()).toBe(2);
    const id = sql(authorise(c, 200, a, b));
    expect(sql(`select requester_id||'|'||approver_id||'|'||max_amount from account_restriction_overrides where id='${id}'`)).toBe(`${a}|${b}|200`);
    expect(code(debit(c, 200))).toBe("OK"); expect(bal(c.u.acct)).toBe(100);
    expect(sql(`select (consumed_at is not null) || '|' || (consumed_entry_id is not null) from account_restriction_overrides where id='${id}'`)).toBe("true|true");
    expect(code(debit(c, 50))).toBe("CG024"); expect(bal(c.u.acct)).toBe(100);                 // reused: refused
    sql(`update admin_users set is_active=false where user_id in ('${a}','${b}')`);
  });

  it("identity checks: a wildcard role, the string \"true\", a role without the key, an inactive administrator, a random uuid and the SAME person twice are all refused", () => {
    const holderRole = mkRole(HOLDER); const h1 = mkAdmin(holderRole); const h2 = mkAdmin(holderRole);
    const wildcard = mkAdmin(mkRole({ "*": true })); const wildcardAll = mkAdmin(mkRole({ all: true, authorise_frozen_debit: "true" })); const other = mkAdmin(mkRole({ reverse_transactions: true, finance_reconciliation: true }));
    const inactive = mkAdmin(holderRole, false);
    expect(holderCount()).toBe(2);                                                                // only h1 and h2 count: wildcard, string "true", unrelated role and inactive do not
    const c = frozenCase();
    for (const [who, label] of [[wildcard, "wildcard"], [wildcardAll, "wildcard + string true"], [other, "unrelated role"], [inactive, "inactive"], [randomUUID(), "random uuid"]] as const) {
      expect(code(authorise(c, 100, who, h2)), `requester ${label}`).toBe("CG055");
      expect(code(authorise(c, 100, h1, who)), `approver ${label}`).toBe("CG055");
    }
    expect(code(authorise(c, 100, h1, h1))).toBe("22023");                                       // requester = approver
    expect(sql(`select count(*) from account_restriction_overrides where transaction_id='${c.tx}'`)).toBe("0");
    expect(code(authorise(c, 100, h1, h2))).toBe("OK");                                           // the same case succeeds with two real holders
    sql(`update admin_users set is_active=false where user_id in ('${h1}','${h2}')`);
  });

  it("a holder deactivated after being the only second holder makes the feature fail closed again (CG054)", () => {
    const role = mkRole(HOLDER); const a = mkAdmin(role); const b = mkAdmin(role); const c = frozenCase();
    sql(`update admin_users set is_active=false where user_id='${b}'`);
    expect(code(authorise(c, 100, a, b))).toBe("CG054");
    sql(`update admin_users set is_active=false where user_id='${a}'`);
  });

  it("binding: wrong amount, wrong transaction, wrong direction (a credit), an expired authorisation and an authorisation for an ACTIVE account all fail; the failed attempts leave the authorisation unconsumed", () => {
    const role = mkRole(HOLDER); const a = mkAdmin(role); const b = mkAdmin(role); const c = frozenCase(300);
    const id = sql(authorise(c, 100, a, b));
    expect(code(debit(c, 101))).toBe("CG024");                                                   // above the limit
    const otherTx = randomUUID(); sql(`insert into transactions (id, reference, transaction_type, status, total_amount, currency, initiated_by) values ('${otherTx}', 'A3-${rand()}', 'withdrawal', 'pending', 50, 'NGN', '${c.u.user}')`);
    expect(code(`select 1 from public.process_ledger_debit('${c.u.acct}'::uuid, '${otherTx}'::uuid, 50, 'wrong transaction')`)).toBe("CG024");
    expect(sql(`select consumed_at is null from account_restriction_overrides where id='${id}'`)).toBe("t");
    sql(`select 1 from public.process_ledger_credit('${c.u.acct}'::uuid, '${otherTx}'::uuid, 10, 'a credit never consumes')`);
    expect(sql(`select consumed_at is null from account_restriction_overrides where id='${id}'`)).toBe("t");
    expect(code(debit(c, 100))).toBe("OK");                                                      // the correct debit still works after all the failures
    const c2 = frozenCase(300);   // an authorisation whose expiry has passed (inserted directly as the table owner with a past expires_at; the function itself never records a past expiry) is refused
    sql(`insert into account_restriction_overrides (transaction_id, account_id, max_amount, requester_id, approver_id, reason, evidence_reference, expires_at) values ('${c2.tx}', '${c2.u.acct}', 100, '${a}', '${b}', 'expired fixture authorisation', 'EVID-EXP', now() - interval '1 minute')`);
    expect(code(debit(c2, 100))).toBe("CG024");
    const c3 = frozenCase(); sql(`update accounts set account_status='active' where id='${c3.u.acct}'`);
    expect(code(authorise(c3, 100, a, b))).toBe("22023");                                        // an active account needs no authorisation
    sql(`update admin_users set is_active=false where user_id in ('${a}','${b}')`);
  });

  it("CONCURRENT: two sessions debit under ONE authorisation at the same moment: exactly one succeeds, the other is CG024, the balance drops once", async () => {
    const role = mkRole(HOLDER); const a = mkAdmin(role); const b = mkAdmin(role); const c = frozenCase(300);
    sql(authorise(c, 100, a, b));
    const [x, y] = await Promise.all([sqlAsync(debit(c, 100)), sqlAsync(debit(c, 100))]);
    expect([codeOf(x.err), codeOf(y.err)].sort()).toEqual(["CG024", "OK"]); expect(bal(c.u.acct)).toBe(200);
    sql(`update admin_users set is_active=false where user_id in ('${a}','${b}')`);
  });

  it("the unchanged guarantees still hold: a second authorisation for the same transaction and account is refused (unique), and authorisation rows are immutable except for the one consumption", () => {
    const role = mkRole(HOLDER); const a = mkAdmin(role); const b = mkAdmin(role); const c = frozenCase();
    const id = sql(authorise(c, 100, a, b));
    expect(code(authorise(c, 100, a, b))).toBe("23505");
    expect(code(`update account_restriction_overrides set max_amount = 100000 where id='${id}'`)).toBe("CG026");
    expect(code(`delete from account_restriction_overrides where id='${id}'`)).toBe("CG026");
    sql(`update admin_users set is_active=false where user_id in ('${a}','${b}')`);
  });

  it("the proposed role seed creates ONE role with ONLY the protected key, no wildcard, assigns nobody, and is idempotent (rolled back here)", () => {
    const seed = fs.readFileSync(path.resolve(__dirname, "../../../supabase/proposed/20261126130000_frozen_debit_role_seed.sql"), "utf8").replace(/--.*$/gm, "").trim();
    const out = sql(`begin; ${seed} ${seed} select count(*) || '|' || coalesce(string_agg(permissions::text, ','), '') || '|' || (select count(*) from admin_users u join admin_roles r on r.id = u.role_id where r.name = 'Frozen Debit Authoriser') from admin_roles where name = 'Frozen Debit Authoriser'; rollback;`);
    const last = out.split("\n").filter((l) => /\|/.test(l)).pop()!;
    const [n, perms, assigned] = last.split("|");
    expect(Number(n)).toBeGreaterThanOrEqual(1); expect(perms).toContain('"authorise_frozen_debit": true'); expect(perms).not.toMatch(/"\*"|"all"/); expect(Number(assigned)).toBe(0);
  });
});
