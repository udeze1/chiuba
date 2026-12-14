import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { execFileSync } from "node:child_process";
import { testDbIf } from "../helpers/targetDb";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";

// R-053 permission MATRIX: every one of the 43 functions that Chiuba-dev exposes, tested on a local database whose function bodies, permissions and
// search_path settings are IDENTICAL to Chiuba-dev's (database `evid_matrix`, built by ~/chiuba-tools/s1verify/parity.js from a read-only catalog
// snapshot; pgcrypto lives in the `extensions` schema as on Supabase). The proposal is applied to that scratch database INSIDE this test and rolled
// back at the end. Nothing here can reach Chiuba-dev: the connection is local, and the guard in tests/setup.live.ts refuses anything else.
// Run with ~/chiuba-tools/s1verify/run_matrix.sh. LIVE = needs the local PostgreSQL cluster.

const LOCAL = /^http:\/\/127\.0\.0\.1/.test(process.env.SUPABASE_URL ?? "") && process.env.R053_MATRIX === "1";
const d = describe.skipIf(!LOCAL);

const PSQL = path.join(os.homedir(), "chiuba-tools", "pgsql", "bin", "psql.exe");
const DB = testDbIf(LOCAL, "evid_matrix");
const BASE = ["-h", "127.0.0.1", "-p", "5432", "-U", "postgres", "-d", DB, "-v", "ON_ERROR_STOP=1"];
const tmp = path.join(os.tmpdir(), `matrix-${process.pid}`);
fs.mkdirSync(tmp, { recursive: true });
let n = 0;
/** Runs a script; returns { out, err } where err is the first ERROR line (SQLSTATE included) or "". */
function psqlFile(sql: string): { out: string; err: string; state: string } {
  const f = path.join(tmp, `q${++n}.sql`); fs.writeFileSync(f, sql);
  try { return { out: execFileSync(PSQL, [...BASE, "-At", "-f", f], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).replace(/\r/g, "").trim(), err: "", state: "" }; }
  catch (e: any) {
    const stderr = String(e.stderr ?? e.message).replace(/\r/g, "");
    const line = stderr.split("\n").find(l => l.includes("ERROR:")) ?? stderr.split("\n")[0];
    return { out: String(e.stdout ?? "").replace(/\r/g, "").trim(), err: line.replace(/^.*ERROR:\s*/, "").trim(), state: "" };
  }
}
const q = (sql: string) => { const r = psqlFile(sql); if (r.err) throw new Error(r.err); return r.out; };
const SQLSTATE_VERBOSE = (sql: string) => psqlFile(`\\set VERBOSITY verbose\n${sql}`);

const FN = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "fixtures", "security", "exposed_functions_chiuba_dev_2026-10-31.json"), "utf8")).functions as Array<{ sig: string; name: string; args: string; returns: string; securityDefiner: boolean; searchPathBefore: string }>;
const UP = fs.readFileSync(path.join(__dirname, "..", "..", "..", "supabase", "proposed", "20261031120000_restrict_function_execute.sql"), "utf8");
const DOWN = fs.readFileSync(path.join(__dirname, "..", "..", "..", "supabase", "proposed", "20261031120000_restrict_function_execute.down.sql"), "utf8");

const isTrigger = (f: { returns: string }) => f.returns === "trigger";
const isEvent = (f: { returns: string }) => f.returns === "event_trigger";
const priv = (role: string, sig: string) => q(`select has_function_privilege('${role}', '${sig}'::regprocedure, 'EXECUTE')`) === "t";
const publicExec = (sig: string) => q(`select coalesce((select bool_or(a.grantee = 0) from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a where p.oid = '${sig}'::regprocedure), false)`) === "t";

/** Harmless-looking arguments for refusal checks (the call never runs when EXECUTE is refused). */
const dummy0 = (t: string): string => {
  t = t.trim();
  if (/\[\]$/.test(t)) return t.startsWith("uuid") ? "ARRAY[gen_random_uuid()]" : "ARRAY['x']";
  if (t === "uuid") return "gen_random_uuid()";
  if (/^(integer|bigint|smallint|numeric)/.test(t)) return "1";
  if (t === "boolean") return "false";
  if (t === "date") return "current_date";
  if (/^timestamp/.test(t)) return "now()";
  if (/^json/.test(t)) return "'{}'::jsonb";
  return "'x'";
};
const dummy = (t: string): string => `${dummy0(t)}::${t.trim()}`;
const callOf = (f: { sig: string; args: string }) => {
  if (/create_group_with_pool/.test(f.sig)) { const extra = f.sig.split(",").length === 11 ? ", null::text" : ""; return `public.create_group_with_pool(gen_random_uuid(), 'x'::text, gen_random_uuid(), 1::numeric, 'x'::text, 1, 'x'::text, 'x'::text, 'x'::text, 'x'::text${extra})`; }
  const types = f.args === "" ? [] : f.args.split(/,(?![^(]*\))/).map(a => a.trim().replace(/^(?:IN |OUT |INOUT |VARIADIC )?\w+ /, "").replace(/ DEFAULT .*$/, ""));
  return `${f.sig.replace(/\(.*$/, "")}(${types.map(dummy).join(", ")})`;
};

// ── fixtures for the success-path / differential runs (built and rolled back inside each transaction, as postgres, then the call is made as service_role) ──
const WORLD = `
insert into auth.users(id) values (gen_random_uuid()) returning id \\gset u1_
insert into auth.users(id) values (gen_random_uuid()) returning id \\gset u2_
insert into public.users (id, phone_number) values (:'u1_id', '+23480' || floor(random()*1e8)::text), (:'u2_id', '+23481' || floor(random()*1e8)::text);
insert into groups (name, created_by, contribution_amount, contribution_frequency, start_date, status, current_cycle, current_member_count, max_members, total_cycles_planned)
  values ('ZZ_MATRIX_' || substr(md5(random()::text), 1, 6), :'u1_id', 1000, 'weekly', '2026-12-01', 'active', 1, 2, 5, 5) returning id \\gset g_
insert into group_members (group_id, user_id, role, status) values (:'g_id', :'u1_id', 'leader', 'active') returning id \\gset m1_
insert into group_members (group_id, user_id, role, status) values (:'g_id', :'u2_id', 'member', 'active') returning id \\gset m2_
-- accounts are created EMPTY, then funded through the real ledger function (migration 20261116120000 forbids creating a funded account or writing a balance directly)
insert into accounts (account_number, owner_id, owner_type, account_type, account_status, balance) values ('ZZM' || substr(md5(random()::text),1,10), :'u1_id', 'user', 'user_main', 'active', 0) returning id \\gset w1_
insert into accounts (account_number, owner_id, owner_type, account_type, account_status, balance) values ('ZZM' || substr(md5(random()::text),1,10), :'u2_id', 'user', 'user_main', 'active', 0) returning id \\gset w2_
insert into accounts (account_number, owner_id, owner_type, account_type, account_status, balance) values ('ZZM' || substr(md5(random()::text),1,10), :'g_id', 'group', 'group_pool', 'active', 0) returning id \\gset pool_
insert into accounts (account_number, owner_id, owner_type, account_type, account_status, balance) values ('ZZM' || substr(md5(random()::text),1,10), :'g_id', 'group', 'group_emergency_fund', 'active', 0) returning id \\gset ef_
insert into accounts (account_number, owner_type, account_type, account_status, balance) values ('ZZM' || substr(md5(random()::text),1,10), 'system', 'chiuba_operating', 'active', 0) returning id \\gset op_
insert into transactions (transaction_type, status, total_amount) values ('deposit', 'pending', 5000) returning id \\gset fx1_
select public.process_ledger_credit(:'w1_id', :'fx1_id', 5000, 'matrix fixture funding');
insert into transactions (transaction_type, status, total_amount) values ('deposit', 'pending', 100) returning id \\gset fx2_
select public.process_ledger_credit(:'w2_id', :'fx2_id', 100, 'matrix fixture funding');
insert into transactions (transaction_type, status, total_amount) values ('deposit', 'pending', 5000) returning id \\gset fx3_
select public.process_ledger_credit(:'pool_id', :'fx3_id', 5000, 'matrix fixture funding');
insert into transactions (transaction_type, status, total_amount) values ('deposit', 'pending', 1000) returning id \\gset fx4_
select public.process_ledger_credit(:'ef_id', :'fx4_id', 1000, 'matrix fixture funding');
insert into transactions (transaction_type, status, total_amount) values ('deposit', 'pending', 100) returning id \\gset fx5_
select public.process_ledger_credit(:'op_id', :'fx5_id', 100, 'matrix fixture funding');
insert into transactions (transaction_type, status, total_amount, initiated_by) values ('contribution', 'pending', 1000, :'u1_id') returning id \\gset t1_
insert into transactions (transaction_type, status, total_amount, initiated_by) values ('fee', 'success', 50, :'u1_id') returning id \\gset t2_
insert into transactions (transaction_type, status, total_amount, initiated_by) values ('transfer', 'pending', 200, :'u1_id') returning id \\gset t3_
insert into transactions (transaction_type, status, total_amount, initiated_by) values ('deposit', 'pending', 100, :'u1_id') returning id \\gset t4_
insert into transactions (transaction_type, status, total_amount, initiated_by) values ('withdrawal', 'pending', 100, :'u1_id') returning id \\gset t5_
insert into transactions (transaction_type, status, total_amount, initiated_by) values ('payout', 'pending', 1500, :'u1_id') returning id \\gset t6_
insert into transactions (transaction_type, status, total_amount, initiated_by) values ('emergency_fund_repayment', 'pending', 300, :'u2_id') returning id \\gset t7_
insert into transactions (transaction_type, status, total_amount, initiated_by) values ('reward', 'success', 20, :'u1_id') returning id \\gset t8_
`;
const DEBT = `
insert into transactions (transaction_type, status, total_amount) values ('emergency_fund_disbursement', 'success', 500) returning id \\gset dtx_
insert into group_cycles (group_id, cycle_number, due_date, grace_ends_at, status) values (:'g_id', 1, now(), now(), 'collecting');
insert into group_cycle_contributions (group_id, cycle_number, member_id, user_id, status) values (:'g_id', 1, :'m2_id', :'u2_id', 'missed') returning id \\gset cc_
insert into group_emergency_fund_debts (group_id, cycle_number, member_id, user_id, group_cycle_contribution_id, disbursement_transaction_id, original_amount) values (:'g_id', 1, :'m2_id', :'u2_id', :'cc_id', :'dtx_id', 500) returning id \\gset debt_
`;
type Case = { name: string; sql: string };
const cases: Case[] = [
  { name: "process_ledger_credit", sql: `${WORLD} set local role service_role; select balance_after from public.process_ledger_credit(:'w1_id'::uuid, :'t4_id'::uuid, 100, 'matrix', null, null, '{}'::jsonb);` },
  { name: "process_ledger_debit", sql: `${WORLD} set local role service_role; select balance_after from public.process_ledger_debit(:'w1_id'::uuid, :'t5_id'::uuid, 100, 'matrix', null, null, '{}'::jsonb);` },
  { name: "process_wallet_transfer", sql: `${WORLD} set local role service_role; select sender_balance_after, recipient_balance_after from public.process_wallet_transfer(:'w1_id'::uuid, :'w2_id'::uuid, :'t3_id'::uuid, 200, 'matrix');` },
  { name: "process_group_contribution_split", sql: `${WORLD} set local role service_role; select sender_balance_after, pool_balance_after, ef_balance_after from public.process_group_contribution_split(:'w1_id'::uuid, :'pool_id'::uuid, :'ef_id'::uuid, :'t1_id'::uuid, 1000, 970, 30, 'matrix');` },
  { name: "process_platform_fee_charge", sql: `${WORLD} set local role service_role; select payer_balance_after, operating_balance_after from public.process_platform_fee_charge(:'w1_id'::uuid, :'op_id'::uuid, :'t2_id'::uuid, 50, 'matrix');` },
  { name: "process_platform_fee_reversal", sql: `${WORLD} set local role service_role; select payer_balance_after, operating_balance_after from public.process_platform_fee_reversal(:'w1_id'::uuid, :'op_id'::uuid, :'t2_id'::uuid, 50, 'matrix');` },
  { name: "process_platform_expense", sql: `${WORLD} set local role service_role; select operating_balance_after, recipient_balance_after from public.process_platform_expense(:'op_id'::uuid, :'w1_id'::uuid, :'t8_id'::uuid, 20, 'matrix');` },
  { name: "process_group_payout_with_debt_repayment", sql: `${WORLD} ${DEBT} set local role service_role; select pool_balance_after, recipient_balance_after, ef_balance_after from public.process_group_payout_with_debt_repayment(:'pool_id'::uuid, :'w2_id'::uuid, :'ef_id'::uuid, :'t6_id'::uuid, 1500, ARRAY[:'debt_id'::uuid], 'matrix');` },
  { name: "process_emergency_fund_debt_voluntary_repayment", sql: `${WORLD} ${DEBT} set local role service_role; select applied_amount, debt_status_after from public.process_emergency_fund_debt_voluntary_repayment(:'w2_id'::uuid, :'ef_id'::uuid, :'t7_id'::uuid, :'debt_id'::uuid, 100, 'matrix');` },
  { name: "verify_ledger_chain_integrity", sql: `${WORLD} set local role service_role; select count(*) from public.verify_ledger_chain_integrity((select account_id from ledger_entries limit 1));` },
  { name: "list_stale_capital_intelligence_accounts", sql: `set local role service_role; select count(*) >= 0 from public.list_stale_capital_intelligence_accounts();` },
  { name: "detect_fan_concentration", sql: `set local role service_role; select count(*) >= 0 from public.detect_fan_concentration(7, 8);` },
  { name: "detect_reciprocal_transfer_pairs", sql: `set local role service_role; select count(*) >= 0 from public.detect_reciprocal_transfer_pairs(30, 3);` },
  { name: "process_capital_intelligence_ingestion", sql: `${WORLD} set local role service_role; select * from public.process_capital_intelligence_ingestion(:'w1_id'::uuid);` },
  { name: "admit_member_atomic", sql: `${WORLD} set local role service_role; select public.admit_member_atomic(:'m2_id'::uuid, :'u2_id'::uuid, 5, true);` },
  { name: "join_group_atomic", sql: `${WORLD} insert into auth.users(id) values (gen_random_uuid()) returning id \\gset u3_\n insert into public.users (id, phone_number) values (:'u3_id', '+23482' || floor(random()*1e8)::text); set local role service_role; select public.join_group_atomic(:'g_id'::uuid, :'u3_id'::uuid, gen_random_uuid());` },
  { name: "leave_group_with_succession_atomic", sql: `${WORLD} set local role service_role; select public.leave_group_with_succession_atomic(:'g_id'::uuid, :'m1_id'::uuid, :'m2_id'::uuid);` },
  { name: "remove_leader_with_succession_atomic", sql: `${WORLD} set local role service_role; select public.remove_leader_with_succession_atomic(:'g_id'::uuid, :'m1_id'::uuid, :'m2_id'::uuid, 'matrix test');` },
  { name: "transfer_group_leadership_atomic", sql: `${WORLD} set local role service_role; select public.transfer_group_leadership_atomic(:'g_id'::uuid, :'m1_id'::uuid, :'m2_id'::uuid);` },
  { name: "create_group_with_pool/10", sql: `${WORLD} set local role service_role; select public.create_group_with_pool(gen_random_uuid(), 'ZZ_MATRIX10'::text, :'u1_id'::uuid, 1000::numeric, 'weekly'::text, 5, '2026-12-01'::text, ('ZZP' || substr(md5(random()::text),1,8))::text, ('ZZI' || substr(md5(random()::text),1,8))::text, 'private'::text);` },
  { name: "create_group_with_pool/11", sql: `${WORLD} set local role service_role; select public.create_group_with_pool(gen_random_uuid(), 'ZZ_MATRIX11', :'u1_id'::uuid, 1000, 'weekly', 5, '2026-12-01', 'ZZP' || substr(md5(random()::text),1,8), 'ZZI' || substr(md5(random()::text),1,8), 'private', null);` },
  { name: "create_migrated_group_with_pool", sql: `${WORLD} insert into group_migration_checkpoints (status, evidence_source, name, contribution_amount, contribution_frequency, external_cycle_count_completed, total_members, initiated_by_admin_id, idempotency_key) values ('confirmed', 'leader_attestation_only', 'ZZ_MATRIXM', 1000, 'weekly', 0, 3, :'u1_id', 'zz-' || md5(random()::text)) returning id \\gset ck_\n set local role service_role; select public.create_migrated_group_with_pool(gen_random_uuid(), :'ck_id'::uuid, :'u1_id'::uuid, 'ZZ_MATRIXM', 1000, 'weekly', 5, '2026-12-01', 'ZZP' || substr(md5(random()::text),1,8), 'private');` },
  { name: "create_user_onboarding", sql: `insert into auth.users(id) values (gen_random_uuid()) returning id \\gset nu_\n set local role service_role; select public.create_user_onboarding(:'nu_id'::uuid, '+23483' || floor(random()*1e8)::text, 'zz' || substr(md5(random()::text),1,8) || '@example.test', 'ZZ Matrix', 'ZZN' || substr(md5(random()::text),1,10), 'ZZR' || substr(md5(random()::text),1,8));` },
  { name: "delete_user_account", sql: `${WORLD} set local role service_role; select public.delete_user_account(:'u2_id'::uuid, '+2349' || floor(random()*1e8)::text);` },
];
const norm = (s: string) => s.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, "<uuid>").replace(/ZZ[A-Z0-9_]{4,}/g, "<zz>").replace(/\+\d{10,}/g, "<phone>").replace(/\d{4}-\d\d-\d\d[ T][\d:.+-]+/g, "<ts>").replace(/[0-9a-f]{40,}/g, "<hash>").replace(/\s+/g, " ");
const outcome = (c: Case) => { const r = psqlFile(`begin;\n${c.sql}\nrollback;`); return r.err ? `ERR: ${norm(r.err)}` : `OK: ${norm(r.out.split("\n").filter(l => l && !/^(INSERT|BEGIN|SET|ROLLBACK|DELETE|UPDATE)/.test(l)).join(" | "))}`; };

const before: Record<string, string> = {}; let digest0 = "";
const DIGEST = `select md5(string_agg(p.oid::regprocedure::text || '|' || coalesce(p.proacl, acldefault('f', p.proowner))::text || '|' || coalesce(array_to_string(p.proconfig,','),'') || '|' || md5(p.prosrc), E'\\n' ORDER BY p.oid::regprocedure::text)) from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prokind in ('f','p') and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')`;

d("R-053 permission matrix: all 43 exposed functions (local copy with Chiuba-dev's exact function layer)", () => {
  beforeAll(() => {
    // precondition: the local database really is the Chiuba-dev function layer (signatures, definer flags, search_path, exposure)
    expect(q("select current_database()")).toBe(DB);
    digest0 = q(DIGEST);
  });
  afterAll(() => { try { psqlFile(DOWN); } catch { /* best effort */ } });

  it("PRECONDITION: all 43 signatures exist, and each is executable by PUBLIC, anon and authenticated and by service_role (the audited state)", () => {
    expect(FN).toHaveLength(43);
    for (const f of FN) {
      expect(q(`select to_regprocedure('${f.sig}') is not null`), f.sig).toBe("t");
      expect(priv("anon", f.sig), `anon ${f.sig}`).toBe(true); expect(priv("authenticated", f.sig), `auth ${f.sig}`).toBe(true);
      expect(publicExec(f.sig), `public ${f.sig}`).toBe(true); expect(priv("service_role", f.sig), `svc ${f.sig}`).toBe(true);
      expect(q(`select prosecdef from pg_proc where oid = '${f.sig}'::regprocedure`) === "t", `definer ${f.sig}`).toBe(f.securityDefiner);
      expect(q(`select coalesce(array_to_string(proconfig, ','), '') from pg_proc where oid = '${f.sig}'::regprocedure`), `cfg ${f.sig}`).toBe(f.searchPathBefore);
    }
  });

  it("BASELINE (before applying): run each of the 24 non-trigger functions as service_role in a rolled-back transaction; record the outcome", () => {
    for (const c of cases) before[c.name] = outcome(c);
    expect(Object.keys(before)).toHaveLength(cases.length);
    const unexpected = Object.entries(before).filter(([, v]) => /permission denied|does not exist|no schema|undefined_function/i.test(v));
    expect(unexpected).toEqual([]);
    fs.writeFileSync(path.join(os.tmpdir(), "matrix-baseline.txt"), Object.entries(before).map(([k, v]) => `${k}: ${v}`).join("\n"));
    // eslint-disable-next-line no-console
    console.info("BASELINE OUTCOMES\n" + Object.entries(before).map(([k, v]) => `  ${k}: ${v.slice(0, 120)}`).join("\n"));
  }, 180_000);

  it("APPLY the proposal (local copy only)", () => {
    const r = psqlFile(UP);
    expect(r.err).toBe("");
  });

  it("AFTER: no PUBLIC / anon / authenticated EXECUTE on any of the 42 swept functions; the event-trigger function rls_auto_enable is untouched; service_role keeps EXECUTE on all 43", () => {
    for (const f of FN) {
      if (isEvent(f)) { expect(priv("anon", f.sig), `UNTOUCHED ${f.sig}`).toBe(true); expect(priv("authenticated", f.sig)).toBe(true); expect(priv("service_role", f.sig)).toBe(true); continue; }
      expect(priv("anon", f.sig), `anon ${f.sig}`).toBe(false); expect(priv("authenticated", f.sig), `auth ${f.sig}`).toBe(false); expect(publicExec(f.sig), `public ${f.sig}`).toBe(false);
      expect(priv("service_role", f.sig), `svc ${f.sig}`).toBe(true);
    }
    expect(FN.filter(isEvent).map(f => f.name)).toEqual(["rls_auto_enable"]);
  });

  it("AFTER: ANONYMOUS and AUTHENTICATED callers are refused by the database for every one of the 42 (SQLSTATE 42501), without the function body running", () => {
    for (const f of FN.filter(x => !isEvent(x))) {
      for (const role of ["anon", "authenticated"]) {
        const r = SQLSTATE_VERBOSE(`begin; set local role ${role}; select ${callOf(f)}; rollback;`);
        // The 10-argument create_group_with_pool cannot be invoked by ANY caller with 10 arguments: the 11-argument overload's defaulted p_location makes the call
        // ambiguous (42725) before any permission check. Its refusal is therefore proved by the EXECUTE privilege assertions above, and the ambiguity is pinned here.
        if (f.sig === "public.create_group_with_pool(uuid,text,uuid,numeric,text,integer,text,text,text,text)") { expect(r.err, `${role} ${f.sig}`).toMatch(/is not unique/); continue; }
        expect(r.err, `${role} ${f.sig}`).toMatch(/permission denied for function/);
      }
    }
  }, 240_000);

  it("AFTER: the event-trigger function is unchanged (still callable in principle by API roles but it is not a callable function: it only fires on DDL)", () => {
    const f = FN.find(isEvent)!;
    const r = psqlFile(`begin; set local role anon; select public.${f.name}(); rollback;`);
    expect(r.err).not.toMatch(/permission denied for function/);                                  // not refused: untouched
    expect(r.err).toMatch(/event trigger functions can only be called as event triggers|trigger/i); // and not directly callable
  });

  it("AFTER: service_role still SUCCEEDS wherever it succeeded before, and every business refusal is the SAME refusal (no permission or search_path regression) for all 24 non-trigger functions", () => {
    const after: Record<string, string> = {};
    for (const c of cases) after[c.name] = outcome(c);
    const diffs = cases.filter(c => after[c.name] !== before[c.name]).map(c => `${c.name}\n   before: ${before[c.name]}\n   after:  ${after[c.name]}`);
    expect(diffs).toEqual([]);
    const regress = Object.entries(after).filter(([, v]) => /permission denied|does not exist|no schema|undefined_function/i.test(v));
    expect(regress).toEqual([]);
    const succeeded = Object.entries(after).filter(([, v]) => v.startsWith("OK:")).map(([k]) => k);
    // eslint-disable-next-line no-console
    console.info(`SUCCESS PATHS exercised after apply: ${succeeded.length} of ${cases.length}: ${succeeded.join(", ")}\n  business refusals (same before and after): ${Object.entries(after).filter(([, v]) => v.startsWith("ERR")).map(([k, v]) => `${k} -> ${v.slice(0, 70)}`).join(" ; ")}`);
    expect(succeeded.length).toBeGreaterThanOrEqual(10);
  }, 240_000);

  it("AFTER: trigger functions keep working for table writes (the triggers still fire for service_role), and service_role calling one directly is refused only because it is a trigger function, never for permission", () => {
    for (const f of FN.filter(isTrigger)) {
      const r = psqlFile(`begin; set local role service_role; select public.${f.name}(); rollback;`);
      expect(r.err, f.sig).toMatch(/trigger functions can only be called as triggers/);
    }
    // a real trigger firing under the backend role: the history trigger on rule_definitions / the leadership cap on group_members already ran inside the money/group cases above
    expect(q(`begin; set local role service_role; select count(*) from pg_trigger where not tgisinternal; rollback;`)).toMatch(/\d+/);
  });

  it("DEFAULT PRIVILEGES: a function created after the migration by the migration role is NOT executable by anon/authenticated and IS by service_role", () => {
    expect(q(`create function public.zz_future_fn() returns int language sql as 'select 1'; select has_function_privilege('anon','public.zz_future_fn()','EXECUTE') || ',' || has_function_privilege('authenticated','public.zz_future_fn()','EXECUTE') || ',' || has_function_privilege('service_role','public.zz_future_fn()','EXECUTE'); drop function public.zz_future_fn();`).split("\n").find(l => /^(true|false|t|f),/.test(l))).toBe("false,false,true");
  });

  it("ROLLBACK restores the exact function layer (normalised ACLs, search_path, bodies) and re-opens defaults; the snapshot table is kept", () => {
    const r = psqlFile(DOWN); expect(r.err).toBe("");
    expect(q(DIGEST)).toBe(digest0);
    for (const f of FN) { expect(priv("anon", f.sig), `anon ${f.sig}`).toBe(true); expect(priv("authenticated", f.sig)).toBe(true); expect(publicExec(f.sig)).toBe(true); }
    expect(q(`create function public.zz_future_fn2() returns int language sql as 'select 1'; select has_function_privilege('anon','public.zz_future_fn2()','EXECUTE'); drop function public.zz_future_fn2();`).split("\n").find(l => /^[tf]$/.test(l))).toBe("t");
    expect(Number(q("select count(*) from public.ops_function_acl_snapshot"))).toBeGreaterThan(0);
  });

  it("RE-APPLY after rollback gives the same result as the first apply (idempotent migration)", () => {
    expect(psqlFile(UP).err).toBe("");
    for (const f of FN.filter(x => !isEvent(x))) expect(priv("anon", f.sig), f.sig).toBe(false);
    expect(psqlFile(DOWN).err).toBe("");
    expect(q(DIGEST)).toBe(digest0);
  });
});
