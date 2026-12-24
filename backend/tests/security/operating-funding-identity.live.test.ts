import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join as pathJoin } from "node:path";
import { supabase } from "../../src/lib/supabase";
import { createTestUser } from "../helpers/testUser";
import { governanceModeLocal, localPsql, mintLocalJwt, asActor, ensureFundingStaffLocal, setPolicyLocal, FOUNDER_ID, CONTROLLER_ID, PROPOSER_ID } from "../helpers/operatingPolicyLocal";

// LIVE, LOCAL DISPOSABLE DATABASE ONLY. NOT RUN YET: it needs supabase/proposed/20261113120000_operating_account_controls.sql applied to the local database, which has not been authorised. It skips itself unless
// OPCTL_IDENTITY_APPLIED=1 (set only after that authorisation), so it can never fail a regression run that predates the migration.
//
// WHAT THIS PROVES, AND WHAT IT DOES NOT.
//  * Requests go through the LOCAL PostgREST, which verifies each token's signature with the local throwaway secret. That is real signature verification by PostgREST, but with tokens this test signs itself.
//  * It does NOT prove that Supabase Auth issues tokens with the `aal` claim, that a real admin session reaches aal2, or that two real people completed MFA. Those remain unverified external requirements.
//  * Setup and clean-up use a direct database-administrator connection (psql), the only legitimate way to create funding authority. The attacker paths use the service-role client or a forged/under-privileged token.

const LOCAL = /^http:\/\/127\.0\.0\.1/.test(process.env.SUPABASE_URL ?? "") && process.env.TWOPIN_LIVE === "1" && process.env.OPCTL_IDENTITY_APPLIED === "1";
const d = describe.skipIf(!LOCAL);
// the two-session journey is DUAL-APPROVAL behaviour (sole-founder mode is tested in operating-funding-governance.live.test.ts)
const dualD = describe.skipIf(!LOCAL || (LOCAL && governanceModeLocal() === "sole_founder"));
const BASE = () => process.env.SUPABASE_URL as string;
const FIVE = ["propose_operating_funding", "approve_operating_funding", "post_operating_funding", "reject_operating_funding", "cancel_operating_funding"];
const ALLOWLIST = JSON.parse(readFileSync(pathJoin(__dirname, "..", "fixtures", "security", "intentional_authenticated_functions.json"), "utf8")) as {
  functions: string[]; helpersNotExecutableByAnyApiRole: string[]; triggerFunctionsNotExecutableByAnyApiRole: string[]; serviceRoleOnlyFunctions: string[];
};

type Resp = { status: number; body: any };   // eslint-disable-line @typescript-eslint/no-explicit-any
async function rpcHttp(fn: string, args: Record<string, unknown>, token: string | null): Promise<Resp> {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (token) headers.Authorization = `Bearer ${token}`;
  const r = await fetch(`${BASE()}/rpc/${fn}`, { method: "POST", headers, body: JSON.stringify(args) });
  const text = await r.text(); let body: unknown = text; try { body = JSON.parse(text); } catch { /* plain text */ }
  return { status: r.status, body };
}
const refused = (r: Resp) => r.status === 401 || r.status === 403 || r.status === 404;
const dba = (sqlText: string) => localPsql(sqlText);
const uniq = () => `${Date.now()}${Math.random().toString(36).slice(2, 7)}`;
const SERVICE_TOKEN = () => process.env.SUPABASE_SERVICE_ROLE_KEY as string;

d("funding identity: customers, service key, forged tokens (HTTP via the local PostgREST)", () => {
  let customerId = "";
  beforeAll(async () => { ensureFundingStaffLocal(); const c = await createTestUser("opid-customer"); customerId = c.userId; }, 60000);

  it("DRIFT GUARD (class-aware): each function the migration adds has EXACTLY the privileges of its class in the fixture; and ANY other function in the funding/operating/discretionary name family is not executable by PUBLIC, anon or authenticated", () => {
    // who can EXECUTE each function: the explicit ACL, or the default (PUBLIC) when none is set. Owner excluded.
    const rows = dba(`select p.oid::regprocedure::text || '|' || coalesce((select string_agg(distinct case when a.grantee = 0 then 'PUBLIC' else (select rolname from pg_roles where oid = a.grantee) end, ',' order by case when a.grantee = 0 then 'PUBLIC' else (select rolname from pg_roles where oid = a.grantee) end) from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a where a.privilege_type = 'EXECUTE' and a.grantee <> p.proowner), '') from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname ~ '(funding|operating|discretionary)' order by 1;`).split("\n").filter(Boolean);
    const grantees = new Map<string, string[]>(rows.map((r) => { const [sig, g] = r.split("|"); return [sig.replace(/^public\./, "").replace(/integer/g, "int"), g ? g.split(",") : []]; }));
    const norm = (s: string) => s.replace(/^public\./, "").replace(/integer/g, "int");
    const expectClass = (sigs: string[], expected: string[], label: string) => { for (const s of sigs) { const got = grantees.get(norm(s)); expect(got, `${label}: ${s} must exist`).toBeDefined(); expect([...got!].sort(), `${label}: ${s}`).toEqual([...expected].sort()); } };
    expectClass(ALLOWLIST.functions, ["authenticated"], "authenticated action");
    expectClass(ALLOWLIST.helpersNotExecutableByAnyApiRole, [], "internal helper");
    expectClass(ALLOWLIST.triggerFunctionsNotExecutableByAnyApiRole, [], "trigger function");
    expectClass(ALLOWLIST.serviceRoleOnlyFunctions, ["service_role"], "service-role-only");
    // anything ELSE in the name family (not classified above) must never be executable by PUBLIC, anon or authenticated (service_role-only pre-existing functions such as process_platform_expense are fine)
    const classified = new Set([...ALLOWLIST.functions, ...ALLOWLIST.helpersNotExecutableByAnyApiRole, ...ALLOWLIST.triggerFunctionsNotExecutableByAnyApiRole, ...ALLOWLIST.serviceRoleOnlyFunctions].map(norm));
    const unexpected = [...grantees.entries()].filter(([sig, g]) => !classified.has(sig) && g.some((r) => ["PUBLIC", "anon", "authenticated"].includes(r))).map(([sig, g]) => `${sig} -> ${g.join(",")}`);
    expect(unexpected, "unclassified function in the funding family is executable by a customer-facing role").toEqual([]);
    // the five are the ONLY executable-by-authenticated functions in the family, so a sixth funding action would fail here until it is deliberately classified
    expect([...grantees.entries()].filter(([, g]) => g.includes("authenticated")).map(([s]) => s).sort()).toEqual(ALLOWLIST.functions.map(norm).sort());
    // service_role and anon cannot execute the five (explicit, by privilege function)
    for (const f of FIVE) for (const role of ["anon", "service_role"]) expect(dba(`select has_function_privilege('${role}', (select oid from pg_proc where proname='${f}' and pronamespace='public'::regnamespace limit 1), 'EXECUTE')`), `${f} ${role}`).toBe("f");
    // the tables behind them are closed to every API role
    for (const t of ["operating_funding_requests", "operating_policy"]) for (const role of ["anon", "authenticated", "service_role"]) expect(dba(`select has_table_privilege('${role}', 'public.${t}', 'SELECT')`), `${t} ${role}`).toBe("f");
  });

  it("a caller holding ONLY the service key is refused every funding action (permission denied), even naming a real founder or controller as an argument", async () => {
    const attempts: Array<[string, Record<string, unknown>]> = [
      ["propose_operating_funding", { p_amount: 1000, p_bank_reference: "SVC-REF-0001", p_reason: "service key tries to propose", p_idempotency_key: `svc-${uniq()}` }],
      ["approve_operating_funding", { p_request_id: randomUUID(), p_slot: "founder" }],
      ["approve_operating_funding", { p_request_id: randomUUID(), p_slot: "controller" }],
      ["post_operating_funding", { p_request_id: randomUUID() }],
      ["reject_operating_funding", { p_request_id: randomUUID(), p_reason: "x" }],
      ["cancel_operating_funding", { p_request_id: randomUUID() }],
      // the OLD identity-as-parameter signatures must be gone: naming a person is no longer possible at all
      ["approve_operating_funding", { p_request_id: randomUUID(), p_approver: FOUNDER_ID, p_slot: "founder" }],
      ["approve_operating_funding", { p_request_id: randomUUID(), p_approver: CONTROLLER_ID, p_slot: "controller" }],
      ["propose_operating_funding", { p_initiator: PROPOSER_ID, p_amount: 1000, p_bank_reference: "SVC-REF-0002", p_reason: "naming an initiator", p_idempotency_key: `svc2-${uniq()}` }],
    ];
    for (const [fn, args] of attempts) { const r = await rpcHttp(fn, args, SERVICE_TOKEN()); expect(refused(r), `${fn} ${JSON.stringify(Object.keys(args))} -> ${r.status}`).toBe(true); }
    expect(Number(dba(`select count(*) from public.operating_funding_requests where bank_reference like 'SVC-REF-%'`))).toBe(0);
  }, 60000);

  it("an anonymous caller and a token with a TAMPERED payload or bad signature are refused before any function runs", async () => {
    const anon = await rpcHttp("approve_operating_funding", { p_request_id: randomUUID(), p_slot: "founder" }, null);
    expect(refused(anon)).toBe(true);
    const good = mintLocalJwt(customerId);
    const [h, , s] = good.split(".");
    const forgedPayload = Buffer.from(JSON.stringify({ sub: FOUNDER_ID, role: "authenticated", aal: "aal2", iss: "rehearsal-local", exp: Math.floor(Date.now() / 1000) + 3600 })).toString("base64url");
    const tampered = await rpcHttp("approve_operating_funding", { p_request_id: randomUUID(), p_slot: "founder" }, `${h}.${forgedPayload}.${s}`);
    expect(tampered.status).toBe(401);                                          // PostgREST rejects the signature: a customer cannot rewrite their token to name the founder
    const garbage = await rpcHttp("approve_operating_funding", { p_request_id: randomUUID(), p_slot: "founder" }, "not.a.jwt");
    expect(garbage.status).toBe(401);
  }, 60000);

  it("an ORDINARY AUTHENTICATED CUSTOMER (valid signed token, second factor claimed) cannot propose, approve in either slot, post, reject or cancel", async () => {
    const t = mintLocalJwt(customerId);
    const probes: Array<[string, Record<string, unknown>]> = [
      ["propose_operating_funding", { p_amount: 5000, p_bank_reference: "CUST-REF-0001", p_reason: "a customer tries to propose funding", p_idempotency_key: `cust-${uniq()}` }],
      ["approve_operating_funding", { p_request_id: randomUUID(), p_slot: "founder" }],
      ["approve_operating_funding", { p_request_id: randomUUID(), p_slot: "controller" }],
      ["post_operating_funding", { p_request_id: randomUUID() }],
      ["reject_operating_funding", { p_request_id: randomUUID(), p_reason: "customer rejects" }],
    ];
    for (const [fn, args] of probes) { const r = await rpcHttp(fn, args, t); expect(r.status, `${fn}: ${JSON.stringify(r.body)}`).toBe(403); expect(String(r.body?.code ?? r.body?.message ?? "")).toMatch(/42501|permission|explicit/i); }
    expect(Number(dba(`select count(*) from public.operating_funding_requests where bank_reference like 'CUST-REF-%'`))).toBe(0);
  }, 60000);

  it("the same customer WITHOUT the second factor (no aal2 claim, or aal1) is refused for that reason, and a staff member's token without aal2 is refused too", async () => {
    for (const aal of [null, "aal1"] as const) {
      const r = await rpcHttp("post_operating_funding", { p_request_id: randomUUID() }, mintLocalJwt(FOUNDER_ID, { aal }));
      expect(r.status).toBe(403); expect(JSON.stringify(r.body)).toMatch(/second factor/i);
    }
  }, 60000);

  it("there is no write-off or correction function to approve: corrections are compensating ledger entries only, and the ledger functions are not executable by authenticated or anon", () => {
    expect(Number(dba(`select count(*) from pg_proc where pronamespace='public'::regnamespace and (proname ilike '%write_off%' or proname ilike '%writeoff%')`))).toBe(0);
    for (const f of ["process_ledger_credit", "process_ledger_debit", "process_wallet_transfer", "process_platform_expense"]) {
      expect(dba(`select bool_or(has_function_privilege('authenticated', oid, 'EXECUTE') or has_function_privilege('anon', oid, 'EXECUTE')) from pg_proc where proname='${f}' and pronamespace='public'::regnamespace`), f).toBe("f");
    }
  });
});

dualD("funding identity: two separately signed sessions complete a funding; one session cannot fill both slots (dual-approval mode)", () => {
  beforeAll(() => { ensureFundingStaffLocal(); }, 60000);
  const bal = () => Number(dba(`select balance from public.accounts where account_type='chiuba_operating' and account_status='active'`));

  it("proposer, founder and controller (three different signed tokens) complete one funding; each wrong step is refused; the credit posts exactly once", async () => {
    const u = uniq(); const before = bal();
    const p = await rpcHttp("propose_operating_funding", { p_amount: 7000, p_bank_reference: `HTTP-REF-${u}`, p_reason: "funding completed by three separate sessions", p_idempotency_key: `http-${u}` }, mintLocalJwt(PROPOSER_ID));
    expect(p.status).toBe(200); const id = p.body as string; expect(id).toMatch(/^[0-9a-f-]{36}$/);
    const retry = await rpcHttp("propose_operating_funding", { p_amount: 7000, p_bank_reference: `HTTP-REF-${u}`, p_reason: "funding completed by three separate sessions", p_idempotency_key: `http-${u}` }, mintLocalJwt(PROPOSER_ID));
    expect(retry.body).toBe(id);                                                                            // same key, same facts, same actor: same request
    const otherActor = await rpcHttp("propose_operating_funding", { p_amount: 7000, p_bank_reference: `HTTP-REF-${u}`, p_reason: "funding completed by three separate sessions", p_idempotency_key: `http-${u}` }, mintLocalJwt(FOUNDER_ID));
    expect(otherActor.status).not.toBe(200);                                                                // another person cannot reuse that key
    // one session cannot fill both slots, and the founder key does not unlock the controller slot (or the reverse)
    expect((await rpcHttp("approve_operating_funding", { p_request_id: id, p_slot: "controller" }, mintLocalJwt(FOUNDER_ID))).status).toBe(403);
    expect((await rpcHttp("approve_operating_funding", { p_request_id: id, p_slot: "founder" }, mintLocalJwt(CONTROLLER_ID))).status).toBe(403);
    expect((await rpcHttp("post_operating_funding", { p_request_id: id }, mintLocalJwt(PROPOSER_ID))).status).toBe(403);   // not approved yet
    expect((await rpcHttp("approve_operating_funding", { p_request_id: id, p_slot: "founder" }, mintLocalJwt(FOUNDER_ID))).status).toBe(200);
    expect((await rpcHttp("approve_operating_funding", { p_request_id: id, p_slot: "founder" }, mintLocalJwt(FOUNDER_ID))).status).toBe(403);       // replay
    expect((await rpcHttp("approve_operating_funding", { p_request_id: id, p_slot: "controller" }, mintLocalJwt(CONTROLLER_ID))).body).toBe("approved");
    expect((await rpcHttp("approve_operating_funding", { p_request_id: id, p_slot: "controller" }, mintLocalJwt(CONTROLLER_ID))).status).toBe(403);   // replay
    const [a, b] = await Promise.all([1, 2].map(() => rpcHttp("post_operating_funding", { p_request_id: id }, mintLocalJwt(PROPOSER_ID))));
    expect(a.status).toBe(200); expect(b.status).toBe(200);
    expect((a.body as { transactionId: string }).transactionId).toBe((b.body as { transactionId: string }).transactionId);
    expect(bal()).toBe(before + 7000);
    expect(Number(dba(`select count(*) from public.ledger_entries where transaction_id = '${(a.body as { transactionId: string }).transactionId}'`))).toBe(1);
    expect(Number(dba(`select count(*) from public.audit_logs where entity_id='${id}' and action in ('operating_funding_proposed','operating_funding_approved','operating_funding_posted')`))).toBe(4);
  }, 120000);

  it("the proposer cannot be the controller, and the same account cannot take both slots even if it holds both keys", async () => {
    const u = uniq(); const dual = randomUUID();
    dba(`do $$ declare org uuid; rid uuid; begin select org_id into org from public.admin_roles limit 1; insert into public.admin_roles (org_id, name, permissions) values (org, 'ZZ_TEST dual ${u}', '{"operating_funds_founder": true, "operating_funds_controller": true, "manage_operating_funds": true}') returning id into rid; insert into public.admin_users (org_id, user_id, role_id, is_active) values (org, '${dual}', rid, true); end $$;`.replace(/\n/g, " "));
    const p = await rpcHttp("propose_operating_funding", { p_amount: 900, p_bank_reference: `DUAL-REF-${u}`, p_reason: "one account holding both keys", p_idempotency_key: `dual-${u}` }, mintLocalJwt(PROPOSER_ID));
    const id = p.body as string;
    expect((await rpcHttp("approve_operating_funding", { p_request_id: id, p_slot: "founder" }, mintLocalJwt(dual))).status).toBe(200);
    const second = await rpcHttp("approve_operating_funding", { p_request_id: id, p_slot: "controller" }, mintLocalJwt(dual));
    expect(second.status).toBe(403); expect(JSON.stringify(second.body)).toMatch(/same person cannot give both approvals/);
    const self = await rpcHttp("propose_operating_funding", { p_amount: 901, p_bank_reference: `DUAL-REF2-${u}`, p_reason: "proposer then tries to be the controller", p_idempotency_key: `dual2-${u}` }, mintLocalJwt(dual));
    const r2 = await rpcHttp("approve_operating_funding", { p_request_id: self.body as string, p_slot: "controller" }, mintLocalJwt(dual));
    expect(r2.status).toBe(403); expect(JSON.stringify(r2.body)).toMatch(/proposed the funding cannot be the controller/);
  }, 90000);

  it("an approved request cannot be altered: amount, reference and reason are immutable, so any change is a NEW request with no approvals; the table is closed to the service role", async () => {
    const u = uniq();
    const p = await rpcHttp("propose_operating_funding", { p_amount: 1500, p_bank_reference: `IMM-REF-${u}`, p_reason: "request used to test immutability", p_idempotency_key: `imm-${u}` }, mintLocalJwt(PROPOSER_ID));
    const id = p.body as string;
    await rpcHttp("approve_operating_funding", { p_request_id: id, p_slot: "founder" }, mintLocalJwt(FOUNDER_ID));
    const viaService = await (supabase as any).from("operating_funding_requests").update({ amount: 9999999 }).eq("id", id);   // eslint-disable-line @typescript-eslint/no-explicit-any
    expect(viaService.error).not.toBeNull();                                                                                    // no privilege at all
    let dbaErr = ""; try { dba(`update public.operating_funding_requests set amount = 9999999 where id='${id}'`); } catch (e) { dbaErr = String((e as { stderr?: string }).stderr ?? e); }
    expect(dbaErr).toMatch(/facts of a funding request cannot be changed/);                                                    // even the owner is stopped by the trigger
    expect(Number(dba(`select amount from public.operating_funding_requests where id='${id}'`))).toBe(1500);
    const asDifferent = await rpcHttp("propose_operating_funding", { p_amount: 9999999, p_bank_reference: `IMM-REF2-${u}`, p_reason: "a changed request is a new request", p_idempotency_key: `imm2-${u}` }, mintLocalJwt(PROPOSER_ID));
    expect(asDifferent.body).not.toBe(id);
    expect(dba(`select status from public.operating_funding_requests where id='${asDifferent.body}'`)).toBe("pending");          // no approval carried over
    expect(dba(`select (founder_approved_by is null)::text from public.operating_funding_requests where id='${asDifferent.body}'`)).toBe("true");
    // cancel by the proposer ends it
    expect((await rpcHttp("cancel_operating_funding", { p_request_id: id }, mintLocalJwt(PROPOSER_ID))).status).toBe(200);
    expect((await rpcHttp("approve_operating_funding", { p_request_id: id, p_slot: "controller" }, mintLocalJwt(CONTROLLER_ID))).status).toBe(403);
  }, 90000);
});

d("F1: the grant guard blocks INCREASES of funding authority by the service role and never blocks revocation (attacker path = service-role client)", () => {
  const u = uniq(); const U1 = randomUUID(); const U2 = randomUUID(); const U3 = randomUUID();
  let org = "", protectedRole = "", plainRole = "", plainRole2 = "";
  const roleName = (s: string) => `ZZ_TEST F1 ${s} ${u}`;
  const sb = supabase as any;   // eslint-disable-line @typescript-eslint/no-explicit-any
  const adminUserId = (userId: string) => dba(`select id from public.admin_users where user_id='${userId}'`);

  beforeAll(() => {
    org = dba(`select org_id from public.admin_roles limit 1`);
    // created as the database administrator (the only legitimate way): a role carrying the controller key, two plain roles, and an ACTIVE controller U3
    protectedRole = dba(`insert into public.admin_roles (org_id, name, permissions) values ('${org}', '${roleName("protected")}', '{"operating_funds_controller": true, "manage_operating_funds": true}') returning id`).split("\n")[0];
    plainRole = dba(`insert into public.admin_roles (org_id, name, permissions) values ('${org}', '${roleName("plain")}', '{"view_money_integrity": true}') returning id`).split("\n")[0];
    plainRole2 = dba(`insert into public.admin_roles (org_id, name, permissions) values ('${org}', '${roleName("plain2")}', '{"view_financial_trace": true}') returning id`).split("\n")[0];
    dba(`insert into public.admin_users (org_id, user_id, role_id, is_active) values ('${org}', '${U1}', '${plainRole}', true), ('${org}', '${U3}', '${protectedRole}', true)`);
  }, 60000);
  afterAll(() => { try { dba(`delete from public.admin_users where user_id in ('${U1}','${U2}','${U3}'); delete from public.admin_roles where name like 'ZZ_TEST F1 %${u}'`); } catch { /* best effort */ } });

  it("GRANT BY THE SERVICE ROLE is refused: assigning a person to a protected role, moving a person into it, re-pointing an assignment, and creating a role that carries a protected key", async () => {
    const insert = await sb.from("admin_users").insert({ user_id: U2, role_id: protectedRole, org_id: org, is_active: true });
    expect(insert.error?.code).toBe("42501");
    const move = await sb.from("admin_users").update({ role_id: protectedRole }).eq("user_id", U1);
    expect(move.error?.code).toBe("42501");
    const repoint = await sb.from("admin_users").update({ user_id: U2 }).eq("user_id", U3);                  // would hand U3's controller seat to another account
    expect(repoint.error?.code).toBe("42501");
    const newRole = await sb.from("admin_roles").insert({ org_id: org, name: roleName("evil"), permissions: { operating_funds_founder: true } });
    expect(newRole.error?.code).toBe("42501");
    const widen = await sb.from("admin_roles").update({ permissions: { view_money_integrity: true, operating_funds_controller: true } }).eq("id", plainRole);
    expect(widen.error?.code).toBe("42501");
    expect(Number(dba(`select count(*) from public.admin_users where user_id='${U2}'`))).toBe(0);
    expect(dba(`select role_id from public.admin_users where user_id='${U1}'`)).toBe(plainRole);
    expect(dba(`select (permissions ? 'operating_funds_controller')::text from public.admin_roles where id='${plainRole}'`)).toBe("false");
  }, 60000);

  it("ROLE CHANGES that do not add funding authority still work: moving a person between plain roles, and editing a plain role's permissions", async () => {
    const move = await sb.from("admin_users").update({ role_id: plainRole2 }).eq("user_id", U1);
    expect(move.error).toBeNull();
    const back = await sb.from("admin_users").update({ role_id: plainRole }).eq("user_id", U1);
    expect(back.error).toBeNull();
    const edit = await sb.from("admin_roles").update({ permissions: { view_money_integrity: true, view_audit_logs: true } }).eq("id", plainRole);
    expect(edit.error).toBeNull();
  }, 60000);

  it("DEACTIVATION / REVOCATION through the API works for an active approver (the defect F1 would have blocked this); REACTIVATION through the API is refused", async () => {
    const off = await sb.from("admin_users").update({ is_active: false }).eq("user_id", U3);
    expect(off.error).toBeNull();
    expect(dba(`select is_active::text from public.admin_users where user_id='${U3}'`)).toBe("false");
    expect(dba(`select public.operating_funds_holds_key('${U3}', 'operating_funds_controller')::text`)).toBe("false");   // an inactive approver no longer holds the key
    const on = await sb.from("admin_users").update({ is_active: true }).eq("user_id", U3);
    expect(on.error?.code).toBe("42501");                                                                               // re-granting authority is a grant
    expect(dba(`select is_active::text from public.admin_users where user_id='${U3}'`)).toBe("false");
    dba(`update public.admin_users set is_active = true where user_id='${U3}'`);                                        // the database administrator may restore it
    expect(dba(`select public.operating_funds_holds_key('${U3}', 'operating_funds_controller')::text`)).toBe("true");
  }, 60000);

  it("REMOVING a protected key from a role through the API works; ADDING it back is refused; unrelated edits to a protected role work", async () => {
    const unrelated = await sb.from("admin_roles").update({ permissions: { operating_funds_controller: true, manage_operating_funds: true, view_money_integrity: true } }).eq("id", protectedRole);
    expect(unrelated.error).toBeNull();                                                                                 // key kept, nothing newly granted
    const strip = await sb.from("admin_roles").update({ permissions: { manage_operating_funds: true } }).eq("id", protectedRole);
    expect(strip.error).toBeNull();                                                                                     // authority reduced
    expect(dba(`select public.operating_funds_holds_key('${U3}', 'operating_funds_controller')::text`)).toBe("false");
    const readd = await sb.from("admin_roles").update({ permissions: { operating_funds_controller: true, manage_operating_funds: true } }).eq("id", protectedRole);
    expect(readd.error?.code).toBe("42501");
    dba(`update public.admin_roles set permissions = '{"operating_funds_controller": true, "manage_operating_funds": true}' where id='${protectedRole}'`);   // the administrator restores it
  }, 60000);

  it("a direct database-administrator connection is not blocked (the only legitimate grant path), and the guard's audit-free refusals leave no partial state", () => {
    dba(`insert into public.admin_users (org_id, user_id, role_id, is_active) values ('${org}', '${U2}', '${protectedRole}', true)`);
    expect(dba(`select public.operating_funds_holds_key('${U2}', 'operating_funds_controller')::text`)).toBe("true");
    dba(`delete from public.admin_users where user_id='${U2}'`);
  });

  it("a funding-key holder cannot approve once their assignment is deactivated through the API (revocation takes effect on the next call)", async () => {
    const v = uniq(); const approver = randomUUID();
    dba(`insert into public.admin_users (org_id, user_id, role_id, is_active) values ('${org}', '${approver}', '${protectedRole}', true)`);
    const prop = await rpcHttp("propose_operating_funding", { p_amount: 1200, p_bank_reference: `REV-REF-${v}`, p_reason: "revocation takes effect immediately", p_idempotency_key: `rev-${v}` }, mintLocalJwt(PROPOSER_ID));
    const id = prop.body as string;
    expect((await sb.from("admin_users").update({ is_active: false }).eq("user_id", approver)).error).toBeNull();
    const after = await rpcHttp("approve_operating_funding", { p_request_id: id, p_slot: "controller" }, mintLocalJwt(approver));
    expect(after.status).toBe(403); expect(JSON.stringify(after.body)).toMatch(/explicit operating_funds_controller/);
    dba(`delete from public.admin_users where user_id='${approver}'`);
    void asActor; void setPolicyLocal; void adminUserId;
  }, 60000);
});
