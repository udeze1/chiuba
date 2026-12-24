import { describe, it, expect, afterAll } from "vitest";
import { randomUUID } from "node:crypto";
import { sql, sqlFails, code, mkUser, mkTx, fund, bal, OP, rand } from "../helpers/w0Sql";
import { A3_UP, A3_DOWN, W7_UP, W7_DOWN, authoriseAcl, psqlFileOnTestDb as psqlFile } from "../helpers/frozenDebitW7";

// Day 90: ROLLBACK SAFETY of the W7 request migration (and of the A3 identity migration it depends on), on the DISPOSABLE database only. Proves both directions:
//   up -> the A5 gate and the A3 function permissions; the down migrations refuse while a request or a permitted use exists and never erase either; after a safe rollback the authorisation function is STILL unreachable by every API role (the Day 89 down re-granted service_role: fixed),
//   nothing can create an authorisation, a frozen debit is still refused, and the migrations can be installed again. Every fixture (administrators, permitted use, request) is a throw-away disposable row; no Chiuba-dev object is touched.
const LOCAL = /^http:\/\/127\.0\.0\.1/.test(process.env.SUPABASE_URL ?? "");
const d = describe.skipIf(!LOCAL);
const has = (fn: string) => Number(sql(`select count(*) from pg_proc where proname='${fn}' and pronamespace='public'::regnamespace`)) >= 1;
const tableExists = (t: string) => sql(`select to_regclass('public.${t}') is not null`) === "t";
const HOLDER = JSON.stringify({ authorise_frozen_debit: true });
const admins: string[] = [];
const ACL = () => authoriseAcl(sql);
const bodyMd5 = () => sql("select md5(prosrc) from pg_proc where proname='authorise_restricted_account_debit'");
const guardsOff = (tb: string, trg: string) => sql(`alter table ${tb} disable trigger ${trg}; delete from ${tb}; alter table ${tb} enable trigger ${trg}`);

d("W7 rollback safety (disposable database): up, refusals, safe rollback, fail-closed afterwards, reinstall", () => {
  afterAll(() => {
    for (const id of admins) { try { sql(`update admin_users set is_active=false where id='${id}'`); } catch { /* fixture cleanup only */ } }
    try { if (tableExists("frozen_debit_requests")) { guardsOff("frozen_debit_requests", "trg_frozen_debit_requests_guard"); guardsOff("frozen_debit_permitted_uses", "trg_frozen_debit_permitted_uses_guard"); psqlFile(W7_DOWN); } } catch { /* disposable cleanup */ }
    try { if (has("frozen_debit_holders")) psqlFile(A3_DOWN); } catch { /* disposable cleanup */ }
  });

  it("0 START: neither migration is installed", () => { expect(has("frozen_debit_holders")).toBe(false); expect(has("frozen_debit_request_create")).toBe(false); expect(tableExists("frozen_debit_permitted_uses")).toBe(false); });

  let aclAfterA3 = "", aclAfterW7 = "";
  it("UP: A3 installs (service_role may still call the function: the interim window that W7 closes), then W7 installs and closes it; the permitted-use table is empty", () => {
    psqlFile(A3_UP); aclAfterA3 = ACL(); psqlFile(W7_UP); aclAfterW7 = ACL();
    console.log(`ACL(anon,authenticated,service_role,public) after A3 up: ${aclAfterA3}; after W7 up: ${aclAfterW7}`);
    expect(aclAfterA3).toBe("f,f,t,f"); expect(aclAfterW7).toBe("f,f,f,f");
    expect(sql("select count(*) from frozen_debit_permitted_uses")).toBe("0");
    expect(code(`set role service_role; select public.authorise_restricted_account_debit('${randomUUID()}'::uuid,'${randomUUID()}'::uuid,100,'${randomUUID()}'::uuid,'${randomUUID()}'::uuid,'court order ref 2026/114','EV',30)`)).toBe("42501");
  });

  let h1 = "", h2 = "", u = { user: "", acct: "" }, tx = "";
  it("A5 GATE with throw-away holders: no permitted use means the request is refused CG057; an owner-created permitted use then lets a request exist", () => {
    const org = sql("select org_id from admin_roles limit 1"); const role = randomUUID(); sql(`insert into admin_roles (id, org_id, name, permissions) values ('${role}','${org}','zz_w7rb_${rand()}','${HOLDER}'::jsonb)`);
    for (const slot of [0, 1]) { const m = mkUser("w7rb"); const id = sql(`insert into admin_users (org_id, user_id, role_id, is_active) values ('${org}','${m.user}','${role}',true) returning id`).split(/\r?\n/)[0]; admins.push(id); if (slot === 0) h1 = m.user; else h2 = m.user; }
    u = mkUser("w7rbc"); fund(u.acct, 300); tx = mkTx(u.user, "withdrawal", "pending", 300); sql(`update accounts set account_status='frozen' where id='${u.acct}'`);
    const create = () => `select public.frozen_debit_request_create('${h1}'::uuid,'${tx}'::uuid,'${u.acct}'::uuid,200,'court order ref 2026/114','EVID-RB','zz_rb_use','${OP()}'::uuid,30)`;
    expect(code(create())).toBe("CG057");
    sql("insert into public.frozen_debit_permitted_uses (purpose, description, approval_reference, requires_transaction_owner_match, requires_original_transaction, allowed_destination_account_types) values ('zz_rb_use','rollback-safety test purpose only','TEST-FIXTURE-RB1',true,false,array['chiuba_operating'])");
    expect(code(create())).toBe("OK"); expect(sql("select count(*) from frozen_debit_requests")).toBe("1");
  });

  it("ROLLBACK REFUSED while a request and a permitted use exist: both down files refuse (CG056), nothing is dropped, nothing is erased, and the function permission is unchanged", () => {
    const before = { acl: ACL(), body: bodyMd5(), req: sql("select count(*) from frozen_debit_requests"), pu: sql("select count(*) from frozen_debit_permitted_uses"), fns: sql("select count(*) from pg_proc where proname like 'frozen_debit_request%'") };
    for (const f of [W7_DOWN, A3_DOWN]) expect(sqlFails(`\\i ${f.replace(/\\/g, "/")}`)).toMatch(/CG056/);
    expect(ACL()).toBe(before.acl); expect(bodyMd5()).toBe(before.body); expect(sql("select count(*) from frozen_debit_requests")).toBe(before.req); expect(sql("select count(*) from frozen_debit_permitted_uses")).toBe(before.pu); expect(sql("select count(*) from pg_proc where proname like 'frozen_debit_request%'")).toBe(before.fns);
    // and nothing can silently erase or rewrite them
    expect(code("delete from frozen_debit_requests")).toBe("CG056"); expect(code("truncate frozen_debit_requests")).toBe("CG056"); expect(code("delete from frozen_debit_permitted_uses")).toBe("CG056"); expect(code("update frozen_debit_permitted_uses set description='rewritten into something else'")).toBe("CG056");
    expect(["CG056", "0A000"]).toContain(code("truncate frozen_debit_permitted_uses"));   // (a raw DROP TABLE by the database owner is DDL, outside any row/truncate guard: the migration down file is what refuses, and owner access is the founder-controlled boundary)
    // with only a permitted use (no request) W7 down still refuses; A3 down refuses while W7 is installed even when empty
    guardsOff("frozen_debit_requests", "trg_frozen_debit_requests_guard"); expect(sqlFails(`\\i ${W7_DOWN.replace(/\\/g, "/")}`)).toMatch(/CG056/); expect(sql("select count(*) from frozen_debit_permitted_uses")).toBe("1");
    guardsOff("frozen_debit_permitted_uses", "trg_frozen_debit_permitted_uses_guard");
    expect(sqlFails(`\\i ${A3_DOWN.replace(/\\/g, "/")}`)).toMatch(/CG056/); expect(has("frozen_debit_holders")).toBe(true);   // roll back W7 first
  });

  let aclAfterW7Down = "", aclAfterA3Down = "";
  it("SAFE ROLLBACK (no request, no permitted use): W7 down then A3 down succeed; after EACH the authorisation function is still unreachable by every API role (never re-granted), its body is the OW-66 body again, and nothing of W7 remains", () => {
    psqlFile(W7_DOWN); aclAfterW7Down = ACL(); expect(has("frozen_debit_request_create")).toBe(false); expect(tableExists("frozen_debit_requests")).toBe(false); expect(tableExists("frozen_debit_permitted_uses")).toBe(false); expect(has("frozen_debit_holders")).toBe(true);
    psqlFile(A3_DOWN); aclAfterA3Down = ACL();
    console.log(`ACL after W7 down: ${aclAfterW7Down}; after A3 down: ${aclAfterA3Down}; authorise body md5: ${bodyMd5()}`);
    expect(aclAfterW7Down).toBe("f,f,f,f"); expect(aclAfterA3Down).toBe("f,f,f,f");
    expect(has("frozen_debit_holders")).toBe(false); expect(bodyMd5()).toBe("f349f2ce3fce126e16c65ecdc429da5f");
  });

  it("FAIL CLOSED AFTER ROLLBACK: a service-role caller cannot authorise (42501), no authorisation exists for the fixture, the frozen wallet still refuses every debit (CG024) and its balance is untouched", () => {
    for (const role of ["service_role", "authenticated", "anon"]) expect(code(`set role ${role}; select public.authorise_restricted_account_debit('${tx}'::uuid,'${u.acct}'::uuid,200,'${randomUUID()}'::uuid,'${randomUUID()}'::uuid,'court order ref 2026/114','EV',30)`), role).toBe("42501");
    expect(sql(`select count(*) from account_restriction_overrides where transaction_id='${tx}'`)).toBe("0");
    expect(code(`select 1 from public.process_ledger_debit('${u.acct}'::uuid, '${tx}'::uuid, 200, 'no authority after rollback')`)).toBe("CG024"); expect(bal(u.acct)).toBe(300);
  });

  it("REINSTALL after rollback: A3 then W7 install again, the self-check passes, the gate is closed again (CG057) and the function is unreachable; then both are removed again, safely", () => {
    psqlFile(A3_UP); psqlFile(W7_UP); expect(ACL()).toBe("f,f,f,f"); expect(sql("select count(*) from frozen_debit_permitted_uses")).toBe("0");
    expect(code(`select public.frozen_debit_request_create('${h2}'::uuid,'${tx}'::uuid,'${u.acct}'::uuid,200,'court order ref 2026/114','EVID-RB2','zz_rb_use','${OP()}'::uuid,30)`)).toBe("CG057");
    psqlFile(W7_DOWN); psqlFile(A3_DOWN); expect(ACL()).toBe("f,f,f,f"); expect(has("frozen_debit_request_create")).toBe(false); expect(has("frozen_debit_holders")).toBe(false);
  });
});
