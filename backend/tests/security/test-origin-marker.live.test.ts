import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import os from "node:os";
import path from "node:path";
import { createClient } from "@supabase/supabase-js";
import { supabase } from "../../src/lib/supabase";
import express from "express";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { createTestUser } from "../helpers/testUser";
import moneyIntegrityRouter from "../../src/routes/adminMoneyIntegrity";
import { testDb } from "../helpers/targetDb";

// The system-controlled test-origin marker, against the LOCAL disposable database only (the migration `supabase/proposed/20261113110000_test_origin_marker.sql` is applied there; it is NOT applied to Chiuba-dev).
// Design and the decisions it leaves to the founder: docs/evidence/money_movement_closure/test_origin_marker_design_2026-11-12.md.
// Rules under test: the marker is explicit, system-controlled and immutable; it cannot make a real account or a historical transaction into test data; it propagates to transactions and is reachable from the
// ledger and audit records; reporting can exclude and distinguish it; a database whose policy is CLOSED (production) refuses marking and refuses test-origin instructions; historical rows are never reclassified.

const LOCAL = /^http:\/\/127\.0\.0\.1/.test(process.env.SUPABASE_URL ?? "") && process.env.TWOPIN_LIVE === "1";
const d = describe.skipIf(!LOCAL);
const PSQL = path.join(os.homedir(), "chiuba-tools", "pgsql", "bin", "psql.exe");
const psql = (sqlText: string): { out: string; err: string } => {
  try { return { out: execFileSync(PSQL, ["-h", "127.0.0.1", "-p", "5432", "-U", "postgres", "-d", testDb("twopin_rehearsal"), "-At", "-c", sqlText], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).replace(/\r/g, "").trim(), err: "" }; }
  catch (e) { const x = e as { stdout?: string; stderr?: string; message: string }; return { out: String(x.stdout ?? "").replace(/\r/g, "").trim(), err: String(x.stderr ?? x.message).replace(/\r/g, "") }; }
};
const q = (sqlText: string) => { const r = psql(sqlText); if (r.err) throw new Error(r.err); return r.out; };
const rpc = (fn: string, args?: Record<string, unknown>) => (supabase as unknown as { rpc: (f: string, a?: Record<string, unknown>) => Promise<{ data: unknown; error: { message: string; code?: string } | null }> }).rpc(fn, args);

async function unmarkedUser(label: string, realLookingName = false) {
  const prior = process.env.TEST_ORIGIN_MARKING; process.env.TEST_ORIGIN_MARKING = "0";   // this file decides itself when a fixture is marked
  try {
    const u = await createTestUser(`marker-${label}`);
    if (realLookingName) await supabase.from("profiles").update({ full_name: `Real Looking Person ${randomUUID().slice(0, 6)}` }).eq("user_id", u.userId);   // not matched by the old name filter
    return u;
  } finally { if (prior === undefined) delete process.env.TEST_ORIGIN_MARKING; else process.env.TEST_ORIGIN_MARKING = prior; }
}
const flag = (userId: string) => q(`select is_test_origin from profiles where user_id='${userId}'`) === "t";
const txFlag = (id: string) => q(`select is_test_origin from transactions where id='${id}'`) === "t";
const newTx = async (userId: string, extra: Record<string, unknown> = {}) => {
  const id = randomUUID();
  const { error } = await supabase.from("transactions").insert({ id, transaction_type: "deposit", status: "pending", total_amount: 100, currency: "NGN", initiated_by: userId, reference: `MARK-${id.slice(0, 8)}`, metadata: {}, ...extra });
  return { id, error };
};
const growth = async () => ((await rpc("ops_growth", { p_from: new Date(Date.now() - 86_400_000).toISOString(), p_to: new Date(Date.now() + 60_000).toISOString(), p_prev_from: new Date(Date.now() - 2 * 86_400_000).toISOString() })).data as { newUsers: number } | null);

d("test-origin marker (local disposable database)", () => {
  let server: Server; let base = "";
  beforeAll(async () => {
    expect(q("select allow_test_origin from test_origin_policy")).toBe("t");   // this database is non-production: the policy was opened by an administrator (audited)
    const app = express(); app.use(express.json());
    app.use((req, _res, next) => { (req as unknown as { adminRole: unknown }).adminRole = req.headers["x-no-permission"] ? { name: "viewer", permissions: {} } : { name: "ops", permissions: { view_money_integrity: true } }; next(); });
    app.use("/admin/money-integrity", moneyIntegrityRouter);
    await new Promise<void>((r) => { server = app.listen(0, "127.0.0.1", () => r()); }); base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(async () => { await new Promise<void>((r) => (server ? server.close(() => r()) : r())); });   // this database is non-production: the policy was opened by an administrator (audited)

  it("a NEW account always starts as a real account, whatever the caller supplies; marking is a separate audited act", async () => {
    const u = await unmarkedUser("start");
    expect(flag(u.userId)).toBe(false);
    // a caller that tries to create a profile already marked is ignored: the column is forced to false on insert (checked inside a block that is always rolled back)
    const r = psql(`do $$ declare id uuid := gen_random_uuid(); v boolean; begin
        insert into auth.users (id) values (id);
        insert into public.users (id, phone_number) values (id, '+23460' || floor(random()*1e8)::text);
        insert into public.profiles (user_id, full_name, is_test_origin) values (id, 'Try Marked Insert', true);
        select is_test_origin into v from public.profiles where user_id = id;
        raise exception 'RESULT: marked-on-insert=%', v; end $$;`);
    expect(r.err).toMatch(/RESULT: marked-on-insert=f/);
  });

  it("mark_account_test_origin marks an account with NO money history, writes an audit record (reason, system actor), is idempotent, and refuses a missing reason or an unknown account", async () => {
    const u = await unmarkedUser("mark");
    const r = await rpc("mark_account_test_origin", { p_user_id: u.userId, p_reason: "unit fixture" });
    expect(r.error).toBeNull(); expect(r.data).toBe(true); expect(flag(u.userId)).toBe(true);
    const audit = q(`select count(*) from audit_logs where action='test_origin_marked' and entity_id='${u.userId}' and actor_type='system' and outcome='succeeded' and reason='unit fixture'`);
    expect(Number(audit)).toBe(1);
    expect((await rpc("mark_account_test_origin", { p_user_id: u.userId, p_reason: "again" })).data).toBe(false);          // already marked: nothing to do
    expect(Number(q(`select count(*) from audit_logs where action='test_origin_marked' and entity_id='${u.userId}'`))).toBe(1); // no second record
    const other = await unmarkedUser("mark-b");
    expect((await rpc("mark_account_test_origin", { p_user_id: other.userId, p_reason: "  " })).error?.message).toMatch(/reason is required/);
    expect(flag(other.userId)).toBe(false);
    expect((await rpc("mark_account_test_origin", { p_user_id: randomUUID(), p_reason: "ghost" })).error?.message).toMatch(/no such account/);
  });

  it("IMMUTABLE: nobody, including service_role, can change the marker by UPDATE (either direction) on profiles or transactions; other columns still update normally", async () => {
    const u = await unmarkedUser("immutable");
    await rpc("mark_account_test_origin", { p_user_id: u.userId, p_reason: "immutability fixture" });
    const tx = await newTx(u.userId); expect(tx.error).toBeNull(); expect(txFlag(tx.id)).toBe(true);
    const unflag = await supabase.from("profiles").update({ is_test_origin: false } as never).eq("user_id", u.userId);
    expect(unflag.error?.message).toMatch(/system-controlled/); expect(flag(u.userId)).toBe(true);
    const txUnflag = await supabase.from("transactions").update({ is_test_origin: false } as never).eq("id", tx.id);
    expect(txUnflag.error?.message).toMatch(/system-controlled|permission denied/); expect(txFlag(tx.id)).toBe(true);
    const real = await unmarkedUser("immutable-real");
    const flagUp = await supabase.from("profiles").update({ is_test_origin: true } as never).eq("user_id", real.userId);
    expect(flagUp.error?.message).toMatch(/system-controlled/); expect(flag(real.userId)).toBe(false);
    const realTx = await newTx(real.userId); expect(txFlag(realTx.id)).toBe(false);
    const txUp = await supabase.from("transactions").update({ is_test_origin: true } as never).eq("id", realTx.id);
    expect(txUp.error?.message).toMatch(/system-controlled|permission denied/); expect(txFlag(realTx.id)).toBe(false);
    expect((await supabase.from("profiles").update({ occupation: "trader" }).eq("user_id", u.userId)).error).toBeNull();      // ordinary updates are untouched
    expect((await supabase.from("transactions").update({ status: "failed" }).eq("id", tx.id)).error).toBeNull();
    // there is no way for an API caller to raise the guard's switch: set_config is not an exposed function
    expect((await rpc("set_config", { setting_name: "chiuba.test_origin_marking", new_value: "on", is_local: false })).error).not.toBeNull();
  });

  it("API roles cannot mark an account, read the policy or call the helpers: anon and a signed-in customer are refused", async () => {
    const u = await unmarkedUser("roles");
    const anon = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_ANON_KEY!, { auth: { persistSession: false, autoRefreshToken: false } });
    for (const [fn, args] of [["mark_account_test_origin", { p_user_id: u.userId, p_reason: "anon attempt" }], ["test_origin_summary", {}], ["test_origin_allowed", {}]] as const) {
      const r = await anon.rpc(fn, args as never); expect(r.error, `anon ${fn}`).not.toBeNull();
    }
    const signed = await anon.auth.signInWithPassword({ email: u.email, password: "TestPass123!" });
    expect(signed.error).toBeNull();
    const me = await anon.rpc("mark_account_test_origin", { p_user_id: u.userId, p_reason: "customer attempt" }); expect(me.error).not.toBeNull();
    expect(flag(u.userId)).toBe(false);
    expect((await supabase.from("test_origin_policy" as never).select("*")).error).not.toBeNull();                          // the policy table is not readable by the API at all
    expect((await anon.from("test_origin_policy" as never).select("*")).error).not.toBeNull();
  });

  it("an account or transaction with MONEY HISTORY can never be turned into test data, and historical records are never silently reclassified", async () => {
    const u = await unmarkedUser("history");
    const tx = await newTx(u.userId); expect(tx.error).toBeNull(); expect(txFlag(tx.id)).toBe(false);
    const refused = await rpc("mark_account_test_origin", { p_user_id: u.userId, p_reason: "try to relabel a real history" });
    expect(refused.error?.message).toMatch(/already has money history/); expect(flag(u.userId)).toBe(false); expect(txFlag(tx.id)).toBe(false);
    // legacy test data created before the marker existed stays exactly as it was: named ZZ_TEST, NOT marked
    const legacy = Number(q("select count(*) from profiles where full_name ilike 'ZZ_TEST%' and not is_test_origin and created_at < now() - interval '1 hour'"));
    expect(legacy).toBeGreaterThan(1000);
    expect(Number(q("select count(*) from transactions where is_test_origin and created_at < now() - interval '1 hour'"))).toBe(0);
  });

  it("a transaction takes its marker from its initiator and ignores the caller: it propagates to its ledger entries and audit records, which stay unaltered", async () => {
    const u = await unmarkedUser("propagate");
    await rpc("mark_account_test_origin", { p_user_id: u.userId, p_reason: "propagation fixture" });
    const forgedFalse = await newTx(u.userId, { is_test_origin: false });                      // caller says "real": ignored
    expect(txFlag(forgedFalse.id)).toBe(true);
    const real = await unmarkedUser("propagate-real");
    const forgedTrue = await newTx(real.userId, { is_test_origin: true });                      // caller says "test": ignored
    expect(txFlag(forgedTrue.id)).toBe(false);
    // a system transaction with no initiator is never marked
    const noInit = randomUUID();
    const sysInsert = await supabase.from("transactions").insert({ id: noInit, transaction_type: "deposit", status: "pending", total_amount: 1, currency: "NGN", initiated_by: null, reference: `SYS-${noInit.slice(0, 8)}`, metadata: {} });
    expect(sysInsert.error).toBeNull(); expect(txFlag(noInit)).toBe(false);
    // ledger and audit records are reached by joining through the transaction (neither table is altered)
    const acct = q(`select id from accounts where owner_id='${u.userId}' and account_type='user_main' limit 1`);
    const credited = await (supabase as unknown as { rpc: (f: string, a: Record<string, unknown>) => Promise<{ error: { message: string } | null }> }).rpc("process_ledger_credit", { p_account_id: acct, p_transaction_id: forgedFalse.id, p_amount: 100, p_description: "marker propagation fixture", p_reference_type: "deposit" });
    expect(credited.error).toBeNull();
    expect(Number(q(`select count(*) from ledger_entries e join transactions t on t.id=e.transaction_id where t.id='${forgedFalse.id}' and t.is_test_origin`))).toBe(1);
    const summary = (await rpc("test_origin_summary")).data as Record<string, number | boolean>;
    expect(summary.marked_accounts).toBeGreaterThanOrEqual(1); expect(summary.marked_transactions).toBeGreaterThanOrEqual(1); expect(summary.marked_ledger_entries).toBeGreaterThanOrEqual(1);
    expect(summary.legacy_name_prefix_accounts_not_marked).toBeGreaterThan(1000);          // the historical test users are visibly NOT marked, and still counted by name
    expect(summary.policy_allows_test_origin).toBe(true);
    expect(q("select count(*) from information_schema.columns where table_name in ('ledger_entries','audit_logs') and column_name='is_test_origin'")).toBe("0");   // the protected tables are untouched
  });

  it("REPORTING: a marked account is excluded from the business metric even when its name looks real; an identical unmarked account is counted", async () => {
    const a = await unmarkedUser("report-a", true); const b = await unmarkedUser("report-b", true);
    const before = (await growth())!.newUsers;
    await rpc("mark_account_test_origin", { p_user_id: a.userId, p_reason: "reporting fixture" });
    const after = (await growth())!.newUsers;
    expect(after).toBe(before - 1);                                                         // only the marked one left the count
    expect(flag(b.userId)).toBe(false);
  });

  it("PRODUCTION MODE (policy closed): marking is refused, a marked account's instructions are refused, nothing is created, and the policy row cannot be removed", async () => {
    const u = await unmarkedUser("closed-a"); const m = await unmarkedUser("closed-b");
    await rpc("mark_account_test_origin", { p_user_id: m.userId, p_reason: "closed-policy fixture" });
    const countTx = () => Number(q(`select count(*) from transactions where initiated_by='${m.userId}'`));
    const before = countTx();
    // the administrator closes the policy inside a transaction that is always rolled back, so the shared database is never left closed
    const r = psql(`do $$ declare r text := ''; begin
        update test_origin_policy set allow_test_origin=false, note='simulated production';
        begin perform mark_account_test_origin('${u.userId}', 'must be refused'); r := r || 'mark ALLOWED(BAD); '; exception when others then r := r || 'mark refused; '; end;
        begin insert into transactions (id, transaction_type, status, total_amount, currency, initiated_by, reference, metadata) values (gen_random_uuid(), 'deposit', 'pending', 5, 'NGN', '${m.userId}', 'CLOSED-' || substr(md5(random()::text),1,8), '{}');
              r := r || 'instruction ACCEPTED(BAD); '; exception when others then r := r || 'instruction refused; '; end;
        begin insert into transactions (id, transaction_type, status, total_amount, currency, initiated_by, reference, metadata) values (gen_random_uuid(), 'deposit', 'pending', 5, 'NGN', '${u.userId}', 'REAL-' || substr(md5(random()::text),1,8), '{}');
              r := r || 'real account still works; '; exception when others then r := r || 'real account BLOCKED(BAD); '; end;
        begin delete from test_origin_policy; r := r || 'policy delete ALLOWED(BAD); '; exception when others then r := r || 'policy delete refused; '; end;
        begin truncate test_origin_policy; r := r || 'policy truncate ALLOWED(BAD); '; exception when others then r := r || 'policy truncate refused; '; end;
        raise exception 'RESULT: %', r; end $$;`);
    expect(r.err).toMatch(/RESULT: mark refused; instruction refused; real account still works; policy delete refused; policy truncate refused;/);
    expect(q("select allow_test_origin from test_origin_policy")).toBe("t");                  // rolled back: the local database is open again
    expect(countTx()).toBe(before); expect(flag(u.userId)).toBe(false);
  });

  it("OPERATORS can see the split: the read-only route reports marked data next to the legacy name-prefix data, and is permission-gated", async () => {
    const ok = await fetch(`${base}/admin/money-integrity/test-origin`); const body = await ok.json() as { installed: boolean; summary: Record<string, number | boolean> };
    expect(ok.status).toBe(200); expect(body.installed).toBe(true);
    expect(body.summary.marked_accounts).toBeGreaterThanOrEqual(1); expect(body.summary.legacy_name_prefix_accounts_not_marked).toBeGreaterThan(1000); expect(body.summary.policy_allows_test_origin).toBe(true);
    expect((await fetch(`${base}/admin/money-integrity/test-origin`, { headers: { "x-no-permission": "1" } })).status).toBe(403);
  });

  it("every change of the policy is audited, and the policy is closed by default in a fresh installation (default deny)", async () => {
    expect(Number(q("select count(*) from audit_logs where action='test_origin_policy_changed' and after_state->>'allow_test_origin'='true'"))).toBeGreaterThanOrEqual(1);
    expect(q("select column_default from information_schema.columns where table_name='test_origin_policy' and column_name='allow_test_origin'")).toBe("false");
    // the API roles hold no privilege at all on the policy table
    expect(q("select count(*) from information_schema.role_table_grants where table_name='test_origin_policy' and grantee in ('anon','authenticated','service_role','PUBLIC')")).toBe("0");
    expect(q("select relrowsecurity from pg_class where oid='public.test_origin_policy'::regclass")).toBe("t");
  });

  it("BACKWARD COMPATIBLE: the metric functions return what they returned before for every pre-existing record, and the migration did not touch any historical row", async () => {
    // all rows older than this test run are unmarked, so the OR-ed filter is identical to the old name-prefix filter for them
    expect(Number(q("select count(*) from profiles where is_test_origin and created_at < now() - interval '1 hour'"))).toBe(0);
    expect(Number(q("select count(*) from pg_proc where pronamespace='public'::regnamespace and prosrc ~ '(?<![A-Za-z0-9_.])full_name ILIKE ''ZZ_TEST%''(?! OR is_test_origin)' and proname <> 'test_origin_summary'"))).toBe(0);
    expect(Number(q("select count(*) from pg_proc where pronamespace='public'::regnamespace and prosrc like '%(full_name ILIKE ''ZZ_TEST%'' OR is_test_origin)%'"))).toBe(11);
  });
});
