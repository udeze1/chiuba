import { describe, it, expect, beforeAll, afterAll } from "vitest";
import fs from "node:fs";
import express from "express";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { supabase } from "../../src/lib/supabase";
import frozenDebitRouter from "../../src/routes/adminFrozenDebit";
import { __setPermittedUseForTests } from "../../src/lib/frozenDebitAuthority";
import { randomUUID } from "node:crypto";
import { execFileSync, execFile } from "node:child_process";
import { promisify } from "node:util";
import os from "node:os";
import path from "node:path";
import { setBalanceViaLedgerSql } from "../helpers/financialFixtures";
import { testDb } from "../helpers/targetDb";

// A1-A3 / W7 (Day 82) tests appended to a COPY of the Day 75 v2 suite harness. Original header: OW-92 W0-A (Day 73): the CORRECTED atomic posting functions, migration 20261125100000 (v2), proved on a real DISPOSABLE PostgreSQL (opfund_verify_v) by ACTUAL ledger entries and balances. Never Chiuba-dev. No provider is called.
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


// ───────────────────────── A1-A3 / W7 (Day 82): the frozen-debit request workflow, database functions AND the real routes ─────────────────────────
// Helpers above (mkUser, fund, rand, sql, code, sqlAsync, codeOf, bal) are the Day 75 v2 suite's. The REAL router (src/routes/adminFrozenDebit.ts) is mounted behind a stand-in for the administrator guard that reads the administrator and role from the database (as requireAdmin does).
// The two migrations (20261126130000 identity, 20261126140000 requests) are installed here when absent and removed afterwards only if this file installed them. EVERY administrator and role is a throw-away fixture on the DISPOSABLE database, deactivated at the end of each test: nobody real exists in any of this.
const UP1 = path.resolve(__dirname, "../../../supabase/proposed/20261126130000_frozen_debit_authority_identity.sql"); const DOWN1 = path.resolve(__dirname, "../../../supabase/proposed/20261126130000_frozen_debit_authority_identity.down.sql");
const UP2 = path.resolve(__dirname, "../../../supabase/proposed/20261126140000_frozen_debit_requests.sql"); const DOWN2 = path.resolve(__dirname, "../../../supabase/proposed/20261126140000_frozen_debit_requests.down.sql");
const psqlFile = (f: string) => execFileSync(PSQL, ["-h", "127.0.0.1", "-p", "5432", "-U", "postgres", "-d", testDb(), "-q", "-v", "ON_ERROR_STOP=1", "-f", f], { encoding: "utf8" });
const has = (fn: string) => Number(sql(`select count(*) from pg_proc where proname='${fn}' and pronamespace='public'::regnamespace`)) === 1;
let inst1 = false, inst2 = false; let server: Server; let base = "";
const ORG = () => sql("select org_id from admin_roles limit 1");
const createdAdmins: string[] = [];
function mkRole(perms: Record<string, unknown>): string { const id = randomUUID(); sql(`insert into admin_roles (id, org_id, name, permissions) values ('${id}','${ORG()}','zz_w7_${rand()}','${JSON.stringify(perms)}'::jsonb)`); return id; }
function mkAdmin(roleId: string, active = true): string { const u = mkUser("w7adm"); const id = sql(`insert into admin_users (org_id, user_id, role_id, is_active) values ('${ORG()}','${u.user}','${roleId}',${active}) returning id`).split(/\r?\n/)[0]; createdAdmins.push(id); return u.user; }
const HOLDER = { authorise_frozen_debit: true };
const deactivate = (...users: string[]) => sql(`update admin_users set is_active=false where user_id in (${users.map((u) => `'${u}'`).join(",")})`);
const holderCount = () => Number(sql("select count(distinct user_id) from public.frozen_debit_holders()"));
function frozenCase(amount = 300) {
  const u = mkUser("w7c"); fund(u.acct, amount); const tx = randomUUID();
  sql(`insert into transactions (id, reference, transaction_type, status, total_amount, currency, initiated_by) values ('${tx}', 'W7-${rand()}', 'withdrawal', 'pending', ${amount}, 'NGN', '${u.user}')`);
  sql(`update accounts set account_status='frozen' where id='${u.acct}'`);
  return { u, tx, amount };
}
const call = async (method: string, url: string, user: string | null, body?: Record<string, unknown>) => {
  const r = await fetch(`${base}/admin/frozen-debit${url}`, { method, headers: { "content-type": "application/json", ...(user ? { "x-user": user } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: (await r.json().catch(() => ({}))) as Record<string, any> };   // eslint-disable-line @typescript-eslint/no-explicit-any
};
const PURPOSE = "zz_w7_test";
const REQ = (c: { u: U; tx: string }, extra: Record<string, unknown> = {}) => ({ transactionId: c.tx, accountId: c.u.acct, purpose: PURPOSE, destinationAccountId: OP(), amount: 200, reason: "court order ref 2026/114", evidenceReference: `EVID-${rand()}`, validMinutes: 30, ...extra });
const row = (id: string, col: string) => sql(`select ${col} from frozen_debit_requests where id='${id}'`);
const auditTypes = (id: string) => sql(`select string_agg(action_type, ',' order by created_at, id) from admin_actions where target_entity_type='frozen_debit_request' and target_entity_id='${id}'`);
const twoHolders = () => { const role = mkRole(HOLDER); const a = mkAdmin(role); const b = mkAdmin(role); return { role, a, b }; };
const toggleTrigger = (table: string, trig: string, on: boolean) => sql(`alter table ${table} ${on ? "enable" : "disable"} trigger ${trig}`);

d("A1-A3 / W7: the request workflow", () => {
  beforeAll(async () => {
    if (!has("frozen_debit_holders") && !process.env.W7_SKIP_INSTALL) { psqlFile(UP1); inst1 = true; }
    if (!has("frozen_debit_request_create") && !process.env.W7_SKIP_INSTALL) { psqlFile(UP2); inst2 = true; }
    sql("update admin_users set is_active=false where is_active and role_id in (select id from admin_roles where name like 'zz_a3_%' or name like 'zz_w7_%')");
    sql("notify pgrst, 'reload schema'");      // PostgREST caches the schema: wait until the new functions are visible through it
    for (let i = 0; i < 40; i++) { const { error } = await (supabase as any).rpc("frozen_debit_request_sync", { p_request_id: randomUUID(), p_actor: randomUUID() }); if (!error || (error as { code?: string }).code !== "PGRST202") break; await new Promise((r) => setTimeout(r, 500)); }   // eslint-disable-line @typescript-eslint/no-explicit-any
    const app = express(); app.use(express.json());
    app.use(async (req: any, res: any, next: any) => {   // stand-in for requireAdmin: the administrator and the role come from the database
      const u = req.headers["x-user"]; if (!u) { res.status(401).json({ error: "Authentication required" }); return; }
      const { data } = await supabase.from("admin_users").select("user_id, is_active, admin_roles(name, permissions)").eq("user_id", u as string).eq("is_active", true).maybeSingle();
      if (!data) { res.status(403).json({ error: "Not an active administrator" }); return; }
      const role = (data as any).admin_roles; req.userId = u; req.adminRole = { name: role.name, permissions: role.permissions ?? {} }; next();
    });
    app.use("/admin/frozen-debit", frozenDebitRouter);
    await new Promise<void>((r) => { server = app.listen(0, r); }); base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  }, 120_000);
  afterAll(async () => {
    if (server) await new Promise((r) => server.close(r));
    delete process.env.FROZEN_DEBIT_ENABLED_TRANSACTION_TYPES; __setPermittedUseForTests([]);
    for (const id of createdAdmins) { try { sql(`update admin_users set is_active=false where id='${id}'`); } catch { /* fixture cleanup only */ } }
    if (inst2) { for (const [tb, tg] of [["frozen_debit_requests", "trg_frozen_debit_requests_guard"], ["frozen_debit_permitted_uses", "trg_frozen_debit_permitted_uses_guard"]]) { try { sql(`alter table ${tb} disable trigger ${tg}; delete from ${tb}; alter table ${tb} enable trigger ${tg}`); } catch { /* disposable cleanup only */ } } psqlFile(DOWN2); }
    if (inst1) psqlFile(DOWN1);
  });

  it("0 PRECONDITION: the new functions and table exist, the functions are service_role-only, the table is readable only by service_role, and no administrator fixture holds the key", () => {
    for (const f of ["frozen_debit_request_create(uuid,uuid,uuid,numeric,text,text,text,uuid,integer,uuid)", "frozen_debit_request_decide(uuid,uuid,text,text)", "frozen_debit_request_cancel(uuid,uuid)", "frozen_debit_request_sync(uuid,uuid)"])
      expect(sql(`select concat_ws(',', has_function_privilege('anon','public.${f}','EXECUTE'), has_function_privilege('authenticated','public.${f}','EXECUTE'), has_function_privilege('service_role','public.${f}','EXECUTE'))`)).toBe("f,f,t");
    expect(sql("select concat_ws(',', has_table_privilege('anon','public.frozen_debit_requests','SELECT'), has_table_privilege('authenticated','public.frozen_debit_requests','SELECT'), has_table_privilege('service_role','public.frozen_debit_requests','SELECT'), has_table_privilege('service_role','public.frozen_debit_requests','INSERT'), has_table_privilege('service_role','public.frozen_debit_requests','UPDATE'))")).toBe("f,f,t,f,f");
    expect(holderCount()).toBe(0);
  });

  it("A5 DATABASE BOUNDARY (Day 89, F-W7-1): with NO permitted use in the database the request cannot be created (route 409, database CG057), a service-role caller cannot create an authorisation directly (42501) or add a permitted use (42501), no authorisation exists, and the frozen debit is refused", async () => {
    expect(sql("select count(*) from frozen_debit_permitted_uses")).toBe("0");
    const { a, b } = twoHolders(); const c = frozenCase(300);
    const r = await call("POST", "/requests", a, REQ(c)); expect(r.status).toBe(409); expect(r.body.code).toBe("purpose_not_permitted");
    expect(code(`select public.frozen_debit_request_create('${a}'::uuid,'${c.tx}'::uuid,'${c.u.acct}'::uuid,200,'court order ref 2026/114','EVID-GATE','${PURPOSE}','${OP()}'::uuid,30)`)).toBe("CG057");
    expect(code(`set role service_role; select public.authorise_restricted_account_debit('${c.tx}'::uuid,'${c.u.acct}'::uuid,200,'${randomUUID()}'::uuid,'${randomUUID()}'::uuid,'court order ref 2026/114','EVID-GATE',30)`)).toBe("42501");
    const AUTH = "public.authorise_restricted_account_debit(uuid,uuid,numeric,uuid,uuid,text,text,integer)";
    expect(sql(`select has_function_privilege('service_role','${AUTH}','EXECUTE')::text||has_function_privilege('anon','${AUTH}','EXECUTE')::text||has_function_privilege('authenticated','${AUTH}','EXECUTE')::text`)).toBe("falsefalsefalse");
    expect(code(`set role service_role; insert into public.frozen_debit_permitted_uses (purpose, description, approval_reference, requires_transaction_owner_match, requires_original_transaction, allowed_destination_account_types) values ('zz_sneak','a sneaky permitted use','NOPE-0001',false,false,array['user_main'])`)).toBe("42501");
    expect(sql(`select count(*) from account_restriction_overrides where transaction_id='${c.tx}'`)).toBe("0"); expect(sql(`select count(*) from frozen_debit_requests where requester_id='${a}'`)).toBe("0");
    expect(code(`select 1 from public.process_ledger_debit('${c.u.acct}'::uuid, '${c.tx}'::uuid, 200, 'no authority')`)).toBe("CG024"); expect(bal(c.u.acct)).toBe(300); deactivate(a, b);
  });

  it("FIXTURE (disposable database only): the database OWNER enables three test purposes, the only way a permitted use can ever exist; there is no function or route for it", () => {
    sql(`insert into public.frozen_debit_permitted_uses (purpose, description, approval_reference, requires_transaction_owner_match, requires_original_transaction, allowed_destination_account_types) values
      ('zz_w7_test','test purpose for the W7 suite only','TEST-FIXTURE-0001',true,false,array['chiuba_operating']),
      ('zz_w7_orig','test purpose that needs an original transaction','TEST-FIXTURE-0002',true,true,array['chiuba_operating']),
      ('zz_w7_revoke','test purpose that is revoked during a test','TEST-FIXTURE-0003',true,false,array['chiuba_operating'])`);
    expect(sql("select count(*) from frozen_debit_permitted_uses")).toBe("3");
    expect(code("delete from public.frozen_debit_permitted_uses where purpose='zz_w7_test'")).toBe("CG056"); expect(code("update public.frozen_debit_permitted_uses set description='changed to something else' where purpose='zz_w7_test'")).toBe("CG056"); expect(["CG056", "0A000"]).toContain(code("truncate public.frozen_debit_permitted_uses"));   // 0A000: the foreign key from the requests refuses a truncate first; the trigger is the second wall
  });

  it("PERMISSION: no session, a non-administrator, a wildcard role, an unrelated role and an inactive holder are all refused at the route and nothing is created", async () => {
    const holderRole = mkRole(HOLDER); const h = mkAdmin(holderRole); const wildcard = mkAdmin(mkRole({ "*": true })); const other = mkAdmin(mkRole({ reverse_transactions: true, finance_reconciliation: true })); const inactive = mkAdmin(holderRole, false);
    const c = frozenCase(); const before = sql("select count(*) from frozen_debit_requests");
    expect((await call("POST", "/requests", null, REQ(c))).status).toBe(401);
    expect((await call("POST", "/requests", randomUUID(), REQ(c))).status).toBe(403);
    const w = await call("POST", "/requests", wildcard, REQ(c)); expect(w.status).toBe(403); expect(w.body.code).toBe("missing_permission");
    expect((await call("POST", "/requests", other, REQ(c))).body.code).toBe("missing_permission");
    expect((await call("GET", "/requests", wildcard)).status).toBe(403); expect((await call("POST", `/requests/${randomUUID()}/approve`, other, { note: "note here" })).status).toBe(403);
    expect((await call("POST", "/requests", inactive, REQ(c))).status).toBe(403);
    expect(sql("select count(*) from frozen_debit_requests")).toBe(before); deactivate(h);
  });

  it("FAIL CLOSED: with fewer than two active holders a holder's request is refused 503 (unavailable) and nothing is recorded", async () => {
    const role = mkRole(HOLDER); const a = mkAdmin(role); const c = frozenCase(); expect(holderCount()).toBe(1);
    const r = await call("POST", "/requests", a, REQ(c)); expect(r.body, JSON.stringify(r.body)).toMatchObject({ code: "unavailable_fewer_than_two_holders" }); expect(r.status).toBe(503);
    expect(sql(`select count(*) from frozen_debit_requests where transaction_id='${c.tx}'`)).toBe("0"); deactivate(a);
  });

  it("HAPPY PATH + IDENTITY: the requester is the session (a client-supplied requester is ignored); a different holder approves; the single-use authorisation records the ACTUAL pair; the audit trail names each actor", async () => {
    const { a, b } = twoHolders(); const c = frozenCase();
    const made = await call("POST", "/requests", a, REQ(c, { requesterId: b, requester_id: b, approverId: b })); expect(made.status).toBe(201); const id = made.body.id as string;
    expect(row(id, "requester_id")).toBe(a); expect(row(id, "status")).toBe("requested");
    const self = await call("POST", `/requests/${id}/approve`, a, { note: "approving my own", approverId: b }); expect(self.status).toBe(422);   // the body approverId is ignored; the session is the approver
    expect(row(id, "status")).toBe("requested");
    const ok = await call("POST", `/requests/${id}/approve`, b, { note: "verified the court order" }); expect(ok.status).toBe(200); expect(ok.body.status).toBe("authorised");
    expect(sql(`select o.requester_id||'|'||o.approver_id||'|'||o.max_amount from frozen_debit_requests r join account_restriction_overrides o on o.id=r.override_id where r.id='${id}'`)).toBe(`${a}|${b}|200`);
    const detail = await call("GET", `/requests/${id}`, b); expect(detail.status).toBe(200);
    expect(detail.body.audit.map((x: any) => x.action_type)).toEqual(["frozen_debit_requested", "frozen_debit_authorised"]);   // eslint-disable-line @typescript-eslint/no-explicit-any
    expect(detail.body.audit.map((x: any) => x.actor_id)).toEqual([a, b]);                                                     // eslint-disable-line @typescript-eslint/no-explicit-any
    expect((await call("POST", `/requests/${id}/approve`, b, { note: "again please" })).status).toBe(409);                      // already decided
    deactivate(a, b);
  });

  it("DECISIONS: reject is final and audited; only the requester can cancel; a decided request cannot be decided again", async () => {
    const { a, b } = twoHolders(); const c1 = frozenCase(); const c2 = frozenCase();
    const r1 = (await call("POST", "/requests", a, REQ(c1))).body.id as string; const rej = await call("POST", `/requests/${r1}/reject`, b, { note: "evidence insufficient" });
    expect(rej.status).toBe(200); expect(rej.body.status).toBe("rejected"); expect(auditTypes(r1)).toBe("frozen_debit_requested,frozen_debit_rejected");
    expect((await call("POST", `/requests/${r1}/approve`, b, { note: "changed my mind" })).status).toBe(409);
    const r2 = (await call("POST", "/requests", a, REQ(c2))).body.id as string;
    expect((await call("POST", `/requests/${r2}/cancel`, b)).status).toBe(403);                                                  // another holder cannot cancel
    const can = await call("POST", `/requests/${r2}/cancel`, a); expect(can.body.status).toBe("cancelled"); expect(auditTypes(r2)).toBe("frozen_debit_requested,frozen_debit_cancelled");
    expect((await call("POST", `/requests/${r2}/approve`, b, { note: "too late now" })).status).toBe(409);
    expect(code(`update frozen_debit_requests set status='authorised' where id='${r1}'`)).toBe("CG056");                          // illegal transition
    expect(code(`delete from frozen_debit_requests where id='${r1}'`)).toBe("CG056"); deactivate(a, b);
  });

  it("BINDING AT REQUEST TIME: an amount above the transaction, an active account, a transaction that is not pending, bad input and a duplicate active request are refused", async () => {
    const { a, b } = twoHolders(); const c = frozenCase(300);
    expect((await call("POST", "/requests", a, REQ(c, { amount: 301 }))).status).toBe(422);
    expect((await call("POST", "/requests", a, REQ(c, { amount: 0 }))).status).toBe(400); expect((await call("POST", "/requests", a, REQ(c, { reason: "short" }))).status).toBe(400); expect((await call("POST", "/requests", a, REQ(c, { validMinutes: 5000 }))).status).toBe(400);
    const active = frozenCase(); sql(`update accounts set account_status='active' where id='${active.u.acct}'`); expect((await call("POST", "/requests", a, REQ(active))).status).toBe(422);
    const done = frozenCase(); sql(`update transactions set status='failed' where id='${done.tx}'`); expect((await call("POST", "/requests", a, REQ(done))).status).toBe(422);
    expect((await call("POST", "/requests", a, REQ(c))).status).toBe(201); expect((await call("POST", "/requests", b, REQ(c))).status).toBe(409);   // duplicate active request
    deactivate(a, b);
  });

  it("EXPIRY: a request that outlives its window expires on the next decision/read with one audit row; an authorisation that outlives its window expires unused, is recorded once, and the debit is refused", async () => {
    const { a, b } = twoHolders(); const c1 = frozenCase(); const r1 = (await call("POST", "/requests", a, REQ(c1))).body.id as string;
    toggleTrigger("frozen_debit_requests", "trg_frozen_debit_requests_guard", false); sql(`update frozen_debit_requests set request_expires_at = now() - interval '1 minute' where id='${r1}'`); toggleTrigger("frozen_debit_requests", "trg_frozen_debit_requests_guard", true);
    const late = await call("POST", `/requests/${r1}/approve`, b, { note: "approving late" }); expect(late.body.status).toBe("expired"); expect(auditTypes(r1)).toBe("frozen_debit_requested,frozen_debit_expired");
    expect((await call("POST", `/requests/${r1}/approve`, b, { note: "second try" })).status).toBe(409);
    const c2 = frozenCase(); const r2 = (await call("POST", "/requests", a, REQ(c2))).body.id as string; await call("POST", `/requests/${r2}/approve`, b, { note: "approved for now" });
    toggleTrigger("account_restriction_overrides", "trg_account_restriction_overrides_immutable", false); sql(`update account_restriction_overrides set expires_at = now() - interval '1 minute' where id=(select override_id from frozen_debit_requests where id='${r2}')`); toggleTrigger("account_restriction_overrides", "trg_account_restriction_overrides_immutable", true);
    expect(code(`select 1 from public.process_ledger_debit('${c2.u.acct}'::uuid, '${c2.tx}'::uuid, 200, 'late')`)).toBe("CG024");
    await call("POST", `/requests/${r2}/sync`, a); await call("POST", `/requests/${r2}/sync`, b); expect(row(r2, "status")).toBe("expired"); expect(auditTypes(r2)).toBe("frozen_debit_requested,frozen_debit_authorised,frozen_debit_expired");   // recorded exactly once
    deactivate(a, b);
  });

  it("CONSUMPTION IS OFF BY DEFAULT: with no enabled transaction type the consume route refuses (409 consumption_not_enabled), moves no money and leaves the authorisation unused", async () => {
    delete process.env.FROZEN_DEBIT_ENABLED_TRANSACTION_TYPES; __setPermittedUseForTests([]);
    const { a, b } = twoHolders(); const c = frozenCase(300); const id = (await call("POST", "/requests", a, REQ(c))).body.id as string; await call("POST", `/requests/${id}/approve`, b, { note: "approved by second holder" });
    const r = await call("POST", `/requests/${id}/consume`, a); expect(r.status).toBe(409); expect(r.body.code).toBe("consumption_not_enabled");
    expect(bal(c.u.acct)).toBe(300); expect(row(id, "status")).toBe("authorised");
    process.env.FROZEN_DEBIT_ENABLED_TRANSACTION_TYPES = "withdrawal";   // A5: the deployment setting ALONE cannot enable it: the reviewed permitted-use constant is empty
    const r2 = await call("POST", `/requests/${id}/consume`, a); expect(r2.status).toBe(409); expect(r2.body.code).toBe("consumption_not_enabled"); expect(bal(c.u.acct)).toBe(300); delete process.env.FROZEN_DEBIT_ENABLED_TRANSACTION_TYPES; deactivate(a, b);
  });

  it("CONSUMPTION (test-enabled for withdrawals in this test only): the requester consumes once, exactly the bound amount; the other holder cannot; a second consume and a lost-answer retry report already consumed; the audit shows requested, authorised, consumed once", async () => {
    process.env.FROZEN_DEBIT_ENABLED_TRANSACTION_TYPES = "withdrawal"; __setPermittedUseForTests(["withdrawal"]);   // A5: the reviewed constant is empty; this test-only setter stands in for a future reviewed code change
    const { a, b } = twoHolders(); const c = frozenCase(300); const id = (await call("POST", "/requests", a, REQ(c))).body.id as string; await call("POST", `/requests/${id}/approve`, b, { note: "approved by second holder" });
    expect((await call("POST", `/requests/${id}/consume`, b)).status).toBe(403);                                         // only the requester consumes
    const done = await call("POST", `/requests/${id}/consume`, a); expect(done.status).toBe(200); expect(done.body.status).toBe("consumed"); expect(done.body.consumedEntryId).toBeTruthy();
    expect(bal(c.u.acct)).toBe(100);                                                                                       // 300 - the bound 200
    expect(row(id, "consumed_entry_id")).toBe(done.body.consumedEntryId);
    const again = await call("POST", `/requests/${id}/consume`, a); expect(again.status).toBe(409); expect(again.body.code).toBe("already_consumed"); expect(bal(c.u.acct)).toBe(100);
    await call("POST", `/requests/${id}/sync`, a); await call("POST", `/requests/${id}/sync`, b); expect(auditTypes(id)).toBe("frozen_debit_requested,frozen_debit_authorised,frozen_debit_consumed");
    expect(code(`select 1 from public.process_ledger_debit('${c.u.acct}'::uuid, '${c.tx}'::uuid, 50, 'a third debit')`)).toBe("CG024");   // the ledger refuses reuse too
    delete process.env.FROZEN_DEBIT_ENABLED_TRANSACTION_TYPES; __setPermittedUseForTests([]); deactivate(a, b);
  });

  it("CONCURRENT CONSUMPTION: two consume requests at the same moment: exactly one debits; the other is refused; the balance drops once and one consumed audit row exists", async () => {
    process.env.FROZEN_DEBIT_ENABLED_TRANSACTION_TYPES = "withdrawal"; __setPermittedUseForTests(["withdrawal"]);   // A5: the reviewed constant is empty; this test-only setter stands in for a future reviewed code change
    const { a, b } = twoHolders(); const c = frozenCase(300); const id = (await call("POST", "/requests", a, REQ(c))).body.id as string; await call("POST", `/requests/${id}/approve`, b, { note: "approved by second holder" });
    const [x, y] = await Promise.all([call("POST", `/requests/${id}/consume`, a), call("POST", `/requests/${id}/consume`, a)]);
    expect([x.status, y.status].sort()).toEqual([200, 409]); expect(bal(c.u.acct)).toBe(100);
    await call("POST", `/requests/${id}/sync`, a); expect(sql(`select count(*) from admin_actions where target_entity_id='${id}' and action_type='frozen_debit_consumed'`)).toBe("1");
    delete process.env.FROZEN_DEBIT_ENABLED_TRANSACTION_TYPES; __setPermittedUseForTests([]); deactivate(a, b);
  });

  it("LOST ANSWER: the ledger debit happened but the route never answered (simulated by debiting directly): the next consume or read reconciles to consumed with ONE audit row, never a second debit", async () => {
    process.env.FROZEN_DEBIT_ENABLED_TRANSACTION_TYPES = "withdrawal"; __setPermittedUseForTests(["withdrawal"]);   // A5: the reviewed constant is empty; this test-only setter stands in for a future reviewed code change
    const { a, b } = twoHolders(); const c = frozenCase(300); const id = (await call("POST", "/requests", a, REQ(c))).body.id as string; await call("POST", `/requests/${id}/approve`, b, { note: "approved by second holder" });
    expect(code(`select 1 from public.process_ledger_debit('${c.u.acct}'::uuid, '${c.tx}'::uuid, 200, 'debit whose answer was lost')`)).toBe("OK");
    const r = await call("POST", `/requests/${id}/consume`, a); expect(r.status).toBe(409); expect(r.body.code).toBe("already_consumed"); expect(bal(c.u.acct)).toBe(100);
    for (let i = 0; i < 3; i++) await call("POST", `/requests/${id}/sync`, b);
    expect(sql(`select count(*) from admin_actions where target_entity_id='${id}' and action_type='frozen_debit_consumed'`)).toBe("1");
    delete process.env.FROZEN_DEBIT_ENABLED_TRANSACTION_TYPES; __setPermittedUseForTests([]); deactivate(a, b);
  });

  it("LEDGER BINDING: a debit of another transaction, above the amount, or on a credit does not consume the authorisation, and the correct debit still works afterwards", async () => {
    const { a, b } = twoHolders(); const c = frozenCase(300); const id = (await call("POST", "/requests", a, REQ(c))).body.id as string; await call("POST", `/requests/${id}/approve`, b, { note: "approved by second holder" });
    const other = randomUUID(); sql(`insert into transactions (id, reference, transaction_type, status, total_amount, currency, initiated_by) values ('${other}', 'W7-${rand()}', 'withdrawal', 'pending', 50, 'NGN', '${c.u.user}')`);
    expect(code(`select 1 from public.process_ledger_debit('${c.u.acct}'::uuid, '${other}'::uuid, 50, 'wrong transaction')`)).toBe("CG024");
    expect(code(`select 1 from public.process_ledger_debit('${c.u.acct}'::uuid, '${c.tx}'::uuid, 201, 'above the limit')`)).toBe("CG024");
    expect(sql(`select consumed_at is null from account_restriction_overrides where id=(select override_id from frozen_debit_requests where id='${id}')`)).toBe("t"); expect(row(id, "status")).toBe("authorised");
    expect(code(`select 1 from public.process_ledger_debit('${c.u.acct}'::uuid, '${c.tx}'::uuid, 200, 'the bound debit')`)).toBe("OK"); deactivate(a, b);
  });

  it("A HOLDER REMOVED after the request: the approval fails closed (503) and no authorisation is created", async () => {
    const { a, b } = twoHolders(); const c = frozenCase(); const id = (await call("POST", "/requests", a, REQ(c))).body.id as string;
    deactivate(b); expect(holderCount()).toBe(1);
    const r = await call("POST", `/requests/${id}/approve`, a, { note: "only holder left" }); expect([503, 403, 422]).toContain(r.status); expect(r.status).toBe(503);
    expect(row(id, "status")).toBe("requested"); expect(sql(`select count(*) from account_restriction_overrides where transaction_id='${c.tx}'`)).toBe("0"); deactivate(a);
  });

  it("DATABASE DIRECT CALLS keep the same rules: approver = requester 22023, a non-holder CG055, an unknown request 22023; routes never accept a body requester (source scan)", () => {
    const { a, b } = twoHolders(); const c = frozenCase(); const id = sql(`select public.frozen_debit_request_create('${a}'::uuid,'${c.tx}'::uuid,'${c.u.acct}'::uuid,200,'court order ref 2026/114','EVID-DB','${PURPOSE}','${OP()}'::uuid,30)`);
    expect(code(`select public.frozen_debit_request_decide('${id}'::uuid,'${a}'::uuid,'approve','my own request')`)).toBe("22023");
    expect(code(`select public.frozen_debit_request_decide('${id}'::uuid,'${randomUUID()}'::uuid,'approve','a stranger decides')`)).toBe("CG055");
    expect(code(`select public.frozen_debit_request_decide('${randomUUID()}'::uuid,'${b}'::uuid,'approve','unknown request')`)).toBe("22023");
    expect(code(`select public.frozen_debit_request_create('${randomUUID()}'::uuid,'${c.tx}'::uuid,'${c.u.acct}'::uuid,200,'court order ref 2026/114','EVID-DB','${PURPOSE}','${OP()}'::uuid,30)`)).toBe("CG055");
    const src = fs.readFileSync(path.resolve(__dirname, "../../src/routes/adminFrozenDebit.ts"), "utf8").split(/\r?\n/).filter((l) => !l.trim().startsWith("//")).join("\n");
    expect(src).not.toMatch(/body\??\.(requesterId|requester_id|approverId|approver_id|requestedBy)|b\.(requesterId|approverId)/); expect(src).toMatch(/requesterFromSession\(req\)/); expect(src).toMatch(/holdsFrozenDebitAuthority\(req\.adminRole\)/);
    deactivate(a, b);
  });

  it("BINDING (Day 89, F-W7-2): owner, transaction ownership, original transaction and destination are validated at request time; every binding column is immutable, also after approval", async () => {
    const { a, b } = twoHolders(); const c = frozenCase(300); const other = mkUser("w7o");
    const foreign = randomUUID(); sql(`insert into transactions (id, reference, transaction_type, status, total_amount, currency, initiated_by) values ('${foreign}', 'W7-${rand()}', 'withdrawal', 'pending', 300, 'NGN', '${other.user}')`);
    expect((await call("POST", "/requests", a, REQ(c, { transactionId: foreign }))).status).toBe(422);                       // the transaction belongs to someone else than the account owner
    expect((await call("POST", "/requests", a, REQ(c, { purpose: "zz_w7_orig" }))).status).toBe(422);                         // an original transaction is required by this purpose
    expect((await call("POST", "/requests", a, REQ(c, { purpose: "zz_w7_orig", originalTransactionId: randomUUID() }))).status).toBe(422);
    expect((await call("POST", "/requests", a, REQ(c, { purpose: "zz_w7_orig", originalTransactionId: foreign }))).status).toBe(422);   // the original belongs to someone else
    expect((await call("POST", "/requests", a, REQ(c, { destinationAccountId: c.u.acct }))).status).toBe(422);               // destination = the restricted account
    expect((await call("POST", "/requests", a, REQ(c, { destinationAccountId: SUSP() }))).status).toBe(422);                  // a type this purpose does not allow
    const inactiveDest = frozenCase(); expect((await call("POST", "/requests", a, REQ(c, { destinationAccountId: inactiveDest.u.acct }))).status).toBe(422);
    expect((await call("POST", "/requests", a, REQ(c, { destinationAccountId: "not-a-uuid" }))).status).toBe(400); expect((await call("POST", "/requests", a, REQ(c, { purpose: "BAD PURPOSE" }))).status).toBe(400);
    const orig = mkOriginal(c.u.user, "deposit", "success", 300); const ok = await call("POST", "/requests", a, REQ(c, { purpose: "zz_w7_orig", originalTransactionId: orig })); expect(ok.status, JSON.stringify(ok.body)).toBe(201); const id = ok.body.id as string;
    expect(row(id, "account_owner_id")).toBe(c.u.user); expect(row(id, "destination_account_id")).toBe(OP()); expect(row(id, "purpose")).toBe("zz_w7_orig"); expect(row(id, "original_transaction_id")).toBe(orig);
    const immut = (set: string) => code(`update frozen_debit_requests set ${set} where id='${id}'`);
    for (const set of [`destination_account_id='${SUSP()}'`, "purpose='zz_w7_test'", `account_owner_id='${randomUUID()}'`, "original_transaction_id=null", "max_amount=1", `account_id='${SUSP()}'`, `transaction_id='${foreign}'`, "reason='rewritten reason text'", "evidence_reference='REWRITTEN'", "valid_minutes=1", `requester_id='${b}'`]) expect(immut(set), set).toBe("CG056");
    expect((await call("POST", `/requests/${id}/approve`, b, { note: "approved with binding" })).status).toBe(200);
    for (const set of [`destination_account_id='${SUSP()}'`, "purpose='zz_w7_test'", "max_amount=1", `approver_id='${a}'`, "decision_note='rewritten note'"]) expect(immut(set), set).toBe("CG056");
    expect(sql(`select (select max_amount from account_restriction_overrides where id=r.override_id)||'|'||r.account_owner_id||'|'||r.destination_account_id||'|'||r.purpose from frozen_debit_requests r where r.id='${id}'`)).toBe(`200|${c.u.user}|${OP()}|zz_w7_orig`);
    deactivate(a, b);
  });

  it("PERMITTED USE REVOKED after the request: the approval is refused (409 purpose_not_permitted), no authorisation is created, and a new request for it is refused; a revocation can happen once and never be undone", async () => {
    const { a, b } = twoHolders(); const c = frozenCase(300); const id = (await call("POST", "/requests", a, REQ(c, { purpose: "zz_w7_revoke" }))).body.id as string; expect(id).toBeTruthy();
    expect(code("update public.frozen_debit_permitted_uses set revoked_at=now() where purpose='zz_w7_revoke'")).toBe("OK");
    expect(code("update public.frozen_debit_permitted_uses set revoked_at=null where purpose='zz_w7_revoke'")).toBe("CG056"); expect(code("update public.frozen_debit_permitted_uses set revoked_at=now() where purpose='zz_w7_revoke'")).toBe("CG056");
    const r = await call("POST", `/requests/${id}/approve`, b, { note: "approving after revocation" }); expect(r.status).toBe(409); expect(r.body.code).toBe("purpose_not_permitted");
    expect(row(id, "status")).toBe("requested"); expect(sql(`select count(*) from account_restriction_overrides where transaction_id='${c.tx}'`)).toBe("0");
    const c2 = frozenCase(); expect((await call("POST", "/requests", a, REQ(c2, { purpose: "zz_w7_revoke" }))).body.code).toBe("purpose_not_permitted"); deactivate(a, b);
  });

  it("FAILURE ATOMICITY: if the audit write of an approval fails, the whole approval rolls back (no authorisation, request still requested) and the retry then succeeds", async () => {
    const { a, b } = twoHolders(); const c = frozenCase(300); const id = (await call("POST", "/requests", a, REQ(c))).body.id as string; const n = `zz_inject_${rand()}`;
    sql(`create function public.${n}() returns trigger language plpgsql as $f$ begin if new.action_type='frozen_debit_authorised' then raise exception 'injected failure (${n})' using errcode = 'P0001'; end if; return new; end $f$; create trigger ${n} before insert on public.admin_actions for each row execute function public.${n}();`);
    try {
      const r = await call("POST", `/requests/${id}/approve`, b, { note: "approval that will fail" }); expect(r.status).toBe(500);
      expect(row(id, "status")).toBe("requested"); expect(sql(`select count(*) from account_restriction_overrides where transaction_id='${c.tx}'`)).toBe("0"); expect(auditTypes(id)).toBe("frozen_debit_requested");
    } finally { sql(`drop trigger if exists ${n} on public.admin_actions; drop function if exists public.${n}();`); }
    expect((await call("POST", `/requests/${id}/approve`, b, { note: "approval retried" })).status).toBe(200); expect(row(id, "status")).toBe("authorised"); deactivate(a, b);
  });

  it("GET IS READ-ONLY (Day 89): reading a list or a detail never writes a row or an audit event, shows the real state as effectiveStatus, and only the explicit POST /sync records it, once, never debiting", async () => {
    const { a, b } = twoHolders(); const c1 = frozenCase(300); const c2 = frozenCase(300);
    const exp = (await call("POST", "/requests", a, REQ(c1))).body.id as string; await call("POST", `/requests/${exp}/approve`, b, { note: "approved to expire" });
    toggleTrigger("account_restriction_overrides", "trg_account_restriction_overrides_immutable", false); sql(`update account_restriction_overrides set expires_at = now() - interval '1 minute' where id=(select override_id from frozen_debit_requests where id='${exp}')`); toggleTrigger("account_restriction_overrides", "trg_account_restriction_overrides_immutable", true);
    const con = (await call("POST", "/requests", a, REQ(c2))).body.id as string; await call("POST", `/requests/${con}/approve`, b, { note: "approved to be used" });
    expect(code(`select 1 from public.process_ledger_debit('${c2.u.acct}'::uuid, '${c2.tx}'::uuid, 200, 'debit made outside the route')`)).toBe("OK");
    const snap = () => sql(`select (select count(*) from admin_actions where target_entity_type='frozen_debit_request')||'|'||(select md5(string_agg(id::text||status||coalesce(consumed_at::text,''), ',' order by id)) from frozen_debit_requests)||'|'||(select count(*) from ledger_entries)`);
    const before = snap();
    const list = await call("GET", "/requests", a); expect(list.status).toBe(200); const d1 = await call("GET", `/requests/${exp}`, a); const d2 = await call("GET", `/requests/${con}`, b);
    expect(snap()).toBe(before);                                                                                            // nothing written, nothing audited, no ledger entry
    expect(d1.body.request.status).toBe("authorised"); expect(d1.body.request.effectiveStatus).toBe("expired"); expect(d2.body.request.status).toBe("authorised"); expect(d2.body.request.effectiveStatus).toBe("consumed");
    expect(list.body.requests.find((x: any) => x.id === con).effectiveStatus).toBe("consumed");                              // eslint-disable-line @typescript-eslint/no-explicit-any
    expect((await call("POST", `/requests/${exp}/sync`, a)).body.status).toBe("expired"); expect((await call("POST", `/requests/${con}/sync`, b)).body.status).toBe("consumed");
    await call("POST", `/requests/${exp}/sync`, a); await call("POST", `/requests/${con}/sync`, a);                         // idempotent
    expect(auditTypes(exp)).toBe("frozen_debit_requested,frozen_debit_authorised,frozen_debit_expired"); expect(auditTypes(con)).toBe("frozen_debit_requested,frozen_debit_authorised,frozen_debit_consumed");
    expect(bal(c1.u.acct)).toBe(300); expect(bal(c2.u.acct)).toBe(100);                                                      // sync moved no money
    const c3 = frozenCase(300); const live = (await call("POST", "/requests", a, REQ(c3))).body.id as string; await call("POST", `/requests/${live}/approve`, b, { note: "approved and unused" });
    expect((await call("POST", `/requests/${live}/sync`, a)).body.status).toBe("authorised"); expect(bal(c3.u.acct)).toBe(300); expect(sql(`select consumed_at is null from account_restriction_overrides where id=(select override_id from frozen_debit_requests where id='${live}')`)).toBe("t");   // sync never consumes
    deactivate(a, b);
  });

  it("ACTORS (Day 89): cancel and sync verify the acting person against the administrator records: a random id, an inactive holder, a non-holder administrator and another holder cancelling are all refused (CG055 / 403) and nothing changes", async () => {
    const { a, b } = twoHolders(); const inactiveHolder = mkAdmin(mkRole(HOLDER), false); const plain = mkAdmin(mkRole({ reverse_transactions: true })); const c = frozenCase(300); const id = (await call("POST", "/requests", a, REQ(c))).body.id as string;
    for (const who of [randomUUID(), inactiveHolder, plain]) { expect(code(`select public.frozen_debit_request_sync('${id}'::uuid,'${who}'::uuid)`)).toBe("CG055"); expect(code(`select public.frozen_debit_request_cancel('${id}'::uuid,'${who}'::uuid)`)).toBe("CG055"); }
    expect(code(`select public.frozen_debit_request_cancel('${id}'::uuid,'${b}'::uuid)`)).toBe("CG055");                       // an active holder who is not the requester
    expect((await call("POST", `/requests/${id}/sync`, plain)).status).toBe(403); expect((await call("POST", `/requests/${id}/cancel`, plain)).status).toBe(403);
    expect((await call("POST", `/requests/${id}/sync`, null)).status).toBe(401);
    expect(row(id, "status")).toBe("requested"); expect(auditTypes(id)).toBe("frozen_debit_requested");
    expect((await call("POST", `/requests/${id}/cancel`, a)).body.status).toBe("cancelled"); expect(auditTypes(id)).toBe("frozen_debit_requested,frozen_debit_cancelled"); deactivate(a, b);
  });

  it("APPEND-ONLY AND LEAST PRIVILEGE (Day 89): truncate, delete and rewrite of requests and permitted uses are refused; API roles cannot read or write them (anon/authenticated nothing; service_role SELECT only); audit rows cannot be changed", async () => {
    const { a, b } = twoHolders(); const c = frozenCase(300); const id = (await call("POST", "/requests", a, REQ(c))).body.id as string;
    expect(code("truncate public.frozen_debit_requests")).toBe("CG056"); expect(code(`delete from public.frozen_debit_requests where id='${id}'`)).toBe("CG056"); expect(["CG056", "0A000"]).toContain(code("truncate public.frozen_debit_permitted_uses"));   // 0A000: the foreign key from the requests refuses a truncate first; the trigger is the second wall
    expect(sql(`select count(*) from frozen_debit_requests where id='${id}'`)).toBe("1");
    for (const role of ["anon", "authenticated"]) for (const tb of ["frozen_debit_requests", "frozen_debit_permitted_uses"]) expect(code(`set role ${role}; select count(*) from public.${tb}`), `${role} ${tb}`).toBe("42501");
    for (const tb of ["frozen_debit_requests", "frozen_debit_permitted_uses"]) { expect(code(`set role service_role; select count(*) from public.${tb}`)).toBe("OK"); expect(code(`set role service_role; delete from public.${tb}`)).toBe("42501"); expect(code(`set role service_role; update public.${tb} set purpose=purpose`)).toBe("42501"); expect(code(`set role service_role; truncate public.${tb}`)).toBe("42501"); }
    expect(code(`set role service_role; insert into public.frozen_debit_requests (org_id, transaction_id, account_id, account_owner_id, destination_account_id, purpose, max_amount, requester_id, reason, evidence_reference, valid_minutes, request_expires_at) values ('${ORG()}','${c.tx}','${c.u.acct}','${c.u.user}','${OP()}','${PURPOSE}',1,'${a}','reason of enough length','EVID',1,now())`)).toBe("42501");
    expect(code(`update admin_actions set reason='rewritten' where target_entity_id='${id}'`)).not.toBe("OK"); expect(code(`delete from admin_actions where target_entity_id='${id}'`)).not.toBe("OK"); expect(code("truncate public.admin_actions")).not.toBe("OK");
    for (const f of ["guard_frozen_debit_request_rows()", "guard_frozen_debit_permitted_use_rows()", "_frozen_debit_audit(uuid,text,public.frozen_debit_requests,text,text)", "_frozen_debit_require_holder(uuid,text)", "_frozen_debit_require_active_holder(uuid,text)", "_frozen_debit_permitted_use(text)"])
      expect(sql(`select has_function_privilege('anon','public.${f}','EXECUTE')::text||has_function_privilege('authenticated','public.${f}','EXECUTE')::text||has_function_privilege('service_role','public.${f}','EXECUTE')::text`), f).toBe("falsefalsefalse");
    expect(sql("select string_agg(p.proname||':'||coalesce(p.proconfig::text,''), ',' order by p.proname) from pg_proc p where p.pronamespace='public'::regnamespace and p.proname like '%frozen_debit%' and p.prosecdef")).toContain("search_path=pg_catalog, public, pg_temp");
    deactivate(a, b);
  });
});
