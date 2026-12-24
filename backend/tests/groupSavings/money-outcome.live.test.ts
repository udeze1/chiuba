import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest";
import express from "express";
import { execFileSync } from "node:child_process";
import path from "node:path";
import os from "node:os";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";

// LIVE integration tests against REAL PostgreSQL (a disposable local copy of the Chiuba schema, functions, Stage 1 evidence and data) through
// the real PostgREST and the real supabase-js client, with a local fault-injecting proxy that can drop a request BEFORE it reaches the database
// or drop the answer AFTER the database committed. The guard (tests/setup.live.ts) refuses anything that is not a local address. Run with
// ~/chiuba-tools/s1live/run_live_s1.sh. Stubbed: side-effect services (events, notifications, scoring triggers) and the rule engine (policy,
// out of scope). NOT stubbed: the database, the ledger functions, PostgREST, the claim logic, the route, the reconciliation job.

const URL_ = process.env.SUPABASE_URL ?? "";
// 54341 = the Stage 1 stack (evid_test). 54399 = the disposable stack of opfund_verify_v (W0-B, Day 73): a fresh-schema database that carries the test-origin marker column the OW-58 facts guard needs, so the fixture adaptation can be proved with OW-58 installed.
const LOCAL = /^http:\/\/127\.0\.0\.1:(54341|54399)/.test(URL_);
const d = describe.skipIf(!LOCAL);

vi.mock("../../src/lib/events", () => ({ emitEvent: async () => ({ id: "evt" }) }));
vi.mock("../../src/lib/signals", () => ({ emitSignal: async () => undefined, RULES: new Proxy({}, { get: (_t, k) => String(k) }) }));
vi.mock("../../src/lib/rules", async () => ({ ...(await vi.importActual<any>("../../src/lib/rules")), enforceRules: async () => ({ allowed: true }) }));
vi.mock("../../src/lib/fees", () => ({ calculateFee: async () => ({ feeAmount: 0, ruleId: null }) }));
vi.mock("../../src/lib/treasury", () => ({ triggerLiquidityEvent: () => undefined }));
vi.mock("../../src/lib/groupHealth", () => ({ triggerGroupHealth: async () => undefined, getGroupComposition: async () => ({}) }));
vi.mock("../../src/lib/groupBehavior", () => ({ triggerGroupBehavior: async () => undefined }));
vi.mock("../../src/lib/groupMembership", () => ({ removeDefaultingMember: async () => undefined }));
vi.mock("../../src/lib/referrals", () => ({ creditReferralRewardIfEligible: async () => undefined }));
vi.mock("../../src/lib/trust", () => ({ triggerTrust: async () => undefined, scoreToBand: () => "known" }));
vi.mock("../../src/lib/backgroundTask", () => ({ runInBackground: () => undefined }));
vi.mock("../../src/lib/deviceBinding", () => ({ getNewDeviceRestriction: async () => null, getExternalOutflowSince: async () => 0, NEW_DEVICE_OUTFLOW_CAP: 0, NEW_DEVICE_WINDOW_HOURS: 0 }));
vi.mock("../../src/middleware/auth", () => ({ authMiddleware: (req: any, _res: any, next: any) => { req.userId = req.headers["x-user"]; next(); } }));
vi.mock("../../src/middleware/maintenanceGate", () => ({ blockDuringMaintenance: (_q: any, _s: any, n: any) => n() }));
vi.mock("../../src/middleware/requireBoundDevice", () => ({ requireBoundDevice: (_q: any, _s: any, n: any) => n() }));
vi.mock("../../src/middleware/requirePinVerified", () => ({ requirePinVerified: (_q: any, _s: any, n: any) => n() }));   // session PIN proof is its own tested layer (Two-PIN); this suite is about the money paths
vi.mock("../../src/middleware/requireDeviceSignature", () => ({ requireDeviceSignature: (_q: any, _s: any, n: any) => n() }));
vi.mock("../../src/middleware/groupInvitationGate", () => ({ blockIfInvitationsDisabled: (_q: any, _s: any, n: any) => n() }));
vi.mock("../../src/middleware/paidEarlyAccessGate", () => ({ blockIfPaidEarlyAccessDisabled: (_q: any, _s: any, n: any) => n() }));
vi.mock("../../src/middleware/rateLimiter", () => ({ earlyAccessLimiter: (_q: any, _s: any, n: any) => n() }));

import { postBackedDisbursement } from "../helpers/efBackedDisbursement";
import groupRoutes from "../../src/routes/groups";
import { supabase } from "../../src/lib/supabase";
import { reconcileUnresolvedGroupMoney } from "../../src/lib/groupMoneyReconciliation";
import { runMissedContributionDetection } from "../../src/lib/groupCycles";
import { executeGroupPayout } from "../../src/lib/payoutEngine";
import { setBalanceViaLedgerSql } from "../helpers/financialFixtures";
import { testDb } from "../helpers/targetDb";

const PSQL = path.join(os.homedir(), "chiuba-tools", "pgsql", "bin", "psql.exe");
const sql = (q: string): string => execFileSync(PSQL, ["-h", "127.0.0.1", "-p", "5432", "-U", "postgres", "-d", testDb("evid_test"), "-At", "-v", "ON_ERROR_STOP=1", "-c", q], { encoding: "utf8" }).replace(/\r/g, "").trim();
const paidTx = (uid: string, g: string): string => sql(`insert into transactions (id, reference, transaction_type, status, total_amount, currency, initiated_by, metadata) values (gen_random_uuid(), 'FX-' || gen_random_uuid()::text, 'contribution', 'success', 1000, 'NGN', '${uid}', jsonb_build_object('group_id', '${g}', 'cycle', 1)) returning id`).split("\n")[0];   // Pillar 3: a paid contribution row carries its transaction (fixture only: same type, member, group and cycle as the real writers record; the payout logic under test does not read it)
const fault = async (match: string, mode: "drop_request" | "drop_response", count = 1) =>
  fetch("http://127.0.0.1:54341/__fault", { method: "POST", body: JSON.stringify({ match, mode, count }) });
const clearFaults = () => fetch("http://127.0.0.1:54341/__fault", { method: "DELETE" });

let server: Server; let base: string;
beforeAll(async () => {
  if (!LOCAL) return;
  const app = express(); app.use(express.json()); app.use("/groups", groupRoutes);
  await new Promise<void>(r => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  sql("create table if not exists zz_live_marker (id int)");
});
afterAll(async () => { if (server) await new Promise(r => server.close(r)); await clearFaults().catch(() => undefined); });

type World = { u: string; g: string; m: string; wallet: string; pool: string; ef: string; cycleRow: string };
const rnd = () => Math.random().toString(36).slice(2, 8);
async function makeWorld(opts: { balance?: number } = {}): Promise<World> {
  const u = sql("with a as (insert into auth.users(id) values (gen_random_uuid()) returning id) insert into public.users (id, phone_number) select id, '+23480' || floor(random()*100000000)::text from a returning id").split("\n")[0];
  const g = sql(`insert into groups (name, created_by, contribution_amount, contribution_frequency, start_date, status, current_cycle, current_member_count, max_members, total_cycles_planned)
                 values ('ZZ_S1_${rnd()}', '${u}', 1000, 'weekly', '2026-12-01', 'active', 1, 5, 5, 5) returning id`).split("\n")[0];
  const m = sql(`insert into group_members (group_id, user_id, role, status) values ('${g}', '${u}', 'member', 'active') returning id`).split("\n")[0];
  // accounts are created EMPTY and any starting money is posted through the real ledger function (see helpers/financialFixtures.ts: the boundary of migration 20261116120000 forbids writing a balance directly)
  const acct = (owner: string, ownerType: string, type: string, bal: number) => {
    const id = sql(`insert into accounts (account_number, owner_id, owner_type, account_type, account_status, balance) values ('ZZ${rnd()}${rnd()}', '${owner}', '${ownerType}', '${type}', 'active', 0) returning id`).split("\n")[0];
    if (bal > 0) sql(setBalanceViaLedgerSql(id, bal));
    return id;
  };
  const wallet = acct(u, "user", "user_main", opts.balance ?? 5000);
  const pool = acct(g, "group", "group_pool", 0); const ef = acct(g, "group", "group_emergency_fund", 0);
  sql(`insert into group_cycles (group_id, cycle_number, due_date, grace_ends_at, payout_recipient_user_id, payout_position, status)
       values ('${g}', 1, now() + interval '3 days', now() + interval '6 days', '${u}', 1, 'collecting')`);
  const cycleRow = sql(`insert into group_cycle_contributions (group_id, cycle_number, member_id, user_id, status) values ('${g}', 1, '${m}', '${u}', 'pending') returning id`).split("\n")[0];
  return { u, g, m, wallet, pool, ef, cycleRow };
}
const contribute = async (w: World, body: Record<string, unknown> = {}) => {
  const res = await fetch(`${base}/groups/contribute`, { method: "POST", headers: { "content-type": "application/json", "x-user": w.u }, body: JSON.stringify({ groupId: w.g, amount: 1000, idempotencyKey: `live-${rnd()}${rnd()}`, ...body }) });
  return { status: res.status, body: await res.json() as any };
};
const bal = (id: string) => Number(sql(`select balance from accounts where id='${id}'`));
const balances = (w: World) => ({ wallet: bal(w.wallet), pool: bal(w.pool), ef: bal(w.ef) });
const txsOf = (w: World) => sql(`select id||'|'||status from transactions where transaction_type='contribution' and initiated_by='${w.u}' order by created_at`).split("\n").filter(Boolean).map(l => { const [id, status] = l.split("|"); return { id, status }; });
const ledgerCount = (txId: string) => Number(sql(`select count(*) from ledger_entries where transaction_id='${txId}'`));
const row = (w: World) => sql(`select status||'|'||coalesce(transaction_id::text,'') from group_cycle_contributions where id='${w.cycleRow}'`).split("|");
// OW-58 (W0-B, Day 73): created_at is an immutable transaction fact once the proposed facts guard is installed, so this TEST-ONLY helper ages a row the way the proposal's own maintenance path allows: the database OWNER (this psql connection;
// the application credential cannot) disables ONLY trg_transactions_facts_immutable, backdates, and re-enables it, inside ONE transaction (a DO block), so a failure leaves the guard enabled and no other session ever sees it disabled.
// Where the guard is not installed the block simply backdates. No privilege is widened and no production code path is involved.
const age = (txId: string, minutes: number) => sql(`do $age$ declare g boolean := exists (select 1 from pg_trigger where tgname = 'trg_transactions_facts_immutable' and tgrelid = 'public.transactions'::regclass);
  begin
    if g then alter table public.transactions disable trigger trg_transactions_facts_immutable; end if;
    update public.transactions set created_at = now() - interval '${minutes} minutes', updated_at = now() - interval '${minutes} minutes' where id = '${txId}';
    if g then alter table public.transactions enable trigger trg_transactions_facts_immutable; end if;
  end $age$;`);
// Roles' settings apply when a connection starts, so a new statement_timeout reaches PostgREST only after its pooled connections are replaced.
const refreshPostgrestConnections = async () => {
  sql(`select pg_terminate_backend(pid) from pg_stat_activity where usename = 'authenticator' and datname = '${testDb("evid_test")}'`);   // only the sessions of THIS test's database
  for (let i = 0; i < 6; i++) { await fetch(`${URL_}/rest/v1/groups?select=id&limit=1`, { headers: { apikey: process.env.SUPABASE_SERVICE_ROLE_KEY!, authorization: `Bearer ${process.env.SUPABASE_SERVICE_ROLE_KEY}` } }).catch(() => undefined); }
};
const dropTrigger = (table: string, name: string) => sql(`drop trigger if exists ${name} on public.${table}`);

beforeEach(async () => { if (LOCAL) await clearFaults(); });

d("contribution against real PostgreSQL", () => {
  it("SUCCESS: one debit and two credits, the cycle row claimed then paid, the transaction successful", async () => {
    const w = await makeWorld();
    const r = await contribute(w);
    expect(r.status).toBe(201);
    const [tx] = txsOf(w);
    expect(tx.status).toBe("success"); expect(ledgerCount(tx.id)).toBe(3);
    expect(balances(w)).toEqual({ wallet: 4000, pool: 970, ef: 30 });
    expect(row(w)[0]).toMatch(/^paid_/); expect(row(w)[1]).toBe(tx.id);
  });

  it("CONCURRENT DUPLICATE (two simultaneous requests): exactly one contribution is taken, the other is a genuine 409, and there is one set of ledger entries", async () => {
    const w = await makeWorld();
    const [a, b] = await Promise.all([contribute(w), contribute(w)]);
    expect([a.status, b.status].sort()).toEqual([201, 409]);
    const txs = txsOf(w);
    expect(txs.filter(t => t.status === "success")).toHaveLength(1);
    expect(sql(`select count(*) from ledger_entries where transaction_id in (${txs.map(t => `'${t.id}'`).join(",")})`)).toBe("3");
    expect(balances(w)).toEqual({ wallet: 4000, pool: 970, ef: 30 });
  });

  it("a REAL DATABASE ERROR on the claim (a trigger raises) is 503, never 'already contributed': the transaction is failed, nothing moved, and the retry succeeds", async () => {
    const w = await makeWorld();
    sql(`create or replace function zz_claim_fail() returns trigger language plpgsql as $$ begin if new.transaction_id is not null and old.transaction_id is null then raise exception 'injected claim failure'; end if; return new; end $$;
         create trigger zz_claim_fail before update on public.group_cycle_contributions for each row when (new.group_id = '${w.g}') execute function zz_claim_fail()`);
    try {
      const r = await contribute(w);
      expect(r.status).toBe(503); expect(r.body.code).toBe("CONTRIBUTION_TEMPORARILY_UNAVAILABLE"); expect(r.body.alreadyContributed).toBeUndefined();
    } finally { dropTrigger("group_cycle_contributions", "zz_claim_fail"); }
    const [tx] = txsOf(w);
    expect(tx.status).toBe("failed"); expect(ledgerCount(tx.id)).toBe(0); expect(balances(w)).toEqual({ wallet: 5000, pool: 0, ef: 0 });
    expect(row(w)).toEqual(["pending", ""]);
    expect((await contribute(w)).status).toBe(201);
    expect(balances(w)).toEqual({ wallet: 4000, pool: 970, ef: 30 });
  });

  it("a GENUINE statement timeout on the claim is also a 503 (the statement was cancelled and rolled back), not a duplicate", async () => {
    const w = await makeWorld();
    sql(`create or replace function zz_claim_slow() returns trigger language plpgsql as $$ begin perform pg_sleep(3); return new; end $$;
         create trigger zz_claim_slow before update on public.group_cycle_contributions for each row when (new.group_id = '${w.g}') execute function zz_claim_slow();
         alter role authenticator set statement_timeout = '900ms'`);
    await refreshPostgrestConnections();
    try { const r = await contribute(w); expect(r.status).toBe(503); expect(r.body.alreadyContributed).toBeUndefined(); }
    finally { sql("alter role authenticator reset statement_timeout"); dropTrigger("group_cycle_contributions", "zz_claim_slow"); await refreshPostgrestConnections(); }
    expect(balances(w)).toEqual({ wallet: 5000, pool: 0, ef: 0 }); expect(row(w)).toEqual(["pending", ""]);
    expect((await contribute(w)).status).toBe(201);
  });
});

d("ambiguous contribution outcomes against real PostgreSQL", () => {
  it("LOST RESPONSE AFTER COMMIT: the database committed and the answer never arrived; the route decides from the ledger, records success, and the money moved exactly once", async () => {
    const w = await makeWorld();
    await fault("process_group_contribution_split", "drop_response");
    const r = await contribute(w);
    expect(r.status).toBe(201);
    const [tx] = txsOf(w);
    expect(tx.status).toBe("success"); expect(ledgerCount(tx.id)).toBe(3); expect(balances(w)).toEqual({ wallet: 4000, pool: 970, ef: 30 });
    expect(row(w)[0]).toMatch(/^paid_/);
    expect((await contribute(w)).status).toBe(409);
  });

  it("TIMEOUT BEFORE THE DATABASE SAW IT (UNKNOWN): 202, the transaction stays pending, the claim holds against a retry, nothing moved; the reconciliation job later fails it and releases the claim; the member can then pay", async () => {
    const w = await makeWorld();
    await fault("process_group_contribution_split", "drop_request");
    const r = await contribute(w, { idempotencyKey: "live-unknown" });
    expect(r.status).toBe(202);
    const [tx] = txsOf(w);
    expect(tx.status).toBe("pending"); expect(ledgerCount(tx.id)).toBe(0); expect(row(w)[1]).toBe(tx.id);
    expect(sql(`select (metadata->>'requiresManualReview') from transactions where id='${tx.id}'`)).toBe("true");
    expect((await contribute(w)).status).toBe(409);                                    // protected while unresolved
    expect((await contribute(w, { idempotencyKey: "live-unknown" })).status).toBe(202);   // same key: the replay of a pending movement
    expect(balances(w)).toEqual({ wallet: 5000, pool: 0, ef: 0 });
    await reconcileUnresolvedGroupMoney();                                              // inside the lease: untouched
    expect(txsOf(w)[0].status).toBe("pending"); expect(row(w)[1]).toBe(tx.id);
    age(tx.id, 20);
    const rec = await reconcileUnresolvedGroupMoney();
    expect(rec.failed).toBeGreaterThanOrEqual(1);
    expect(txsOf(w)[0].status).toBe("failed"); expect(row(w)).toEqual(["pending", ""]);
    expect((await contribute(w)).status).toBe(201);
    expect(balances(w)).toEqual({ wallet: 4000, pool: 970, ef: 30 });
  });

  it("PROCESS INTERRUPTION AFTER THE MOVEMENT BUT BEFORE THE STATUS UPDATE: the ledger shows the money moved, so reconciliation records success once, marks the cycle row paid, and a second run changes nothing", async () => {
    const w = await makeWorld();
    const tx = sql(`insert into transactions (transaction_type, status, total_amount, initiated_by, metadata) values ('contribution', 'pending', 1000, '${w.u}',
        jsonb_build_object('group_id','${w.g}','member_id','${w.m}','cycle',1,'user_account_id','${w.wallet}','pool_account_id','${w.pool}','emergency_fund_account_id','${w.ef}')) returning id`).split("\n")[0];
    sql(`update group_cycle_contributions set transaction_id='${tx}' where id='${w.cycleRow}'`);
    const { error } = await (supabase as any).rpc("process_group_contribution_split", { p_sender_account_id: w.wallet, p_pool_account_id: w.pool, p_ef_account_id: w.ef, p_transaction_id: tx, p_total_amount: 1000, p_pool_amount: 970, p_ef_amount: 30, p_description: "live interruption test" });
    expect(error).toBeNull();                                                          // ...and the process "dies" here
    expect(sql(`select status from transactions where id='${tx}'`)).toBe("pending");
    age(tx, 20);
    const r1 = await reconcileUnresolvedGroupMoney();
    expect(r1.succeeded).toBeGreaterThanOrEqual(1);
    expect(sql(`select status from transactions where id='${tx}'`)).toBe("success");
    expect(row(w)[0]).toMatch(/^paid_/); expect(ledgerCount(tx)).toBe(3); expect(balances(w)).toEqual({ wallet: 4000, pool: 970, ef: 30 });
    const r2 = await reconcileUnresolvedGroupMoney();
    expect(r2.succeeded).toBe(0); expect(ledgerCount(tx)).toBe(3); expect(balances(w)).toEqual({ wallet: 4000, pool: 970, ef: 30 });
    expect(Number(sql(`select count(*) from operational_outcomes where transaction_id='${tx}' and status='success'`))).toBe(1);
  });

  it("INCONCLUSIVE: a transaction with only SOME of its ledger entries is neither succeeded nor failed: left pending, claim held, and the job reports it", async () => {
    const w = await makeWorld();
    const tx = sql(`insert into transactions (transaction_type, status, total_amount, initiated_by, metadata) values ('contribution', 'pending', 1000, '${w.u}',
        jsonb_build_object('group_id','${w.g}','member_id','${w.m}','cycle',1)) returning id`).split("\n")[0];
    sql(`update group_cycle_contributions set transaction_id='${tx}' where id='${w.cycleRow}'`);
    const { error } = await (supabase as any).rpc("process_ledger_debit", { p_account_id: w.wallet, p_transaction_id: tx, p_amount: 1000, p_description: "partial", p_reference_id: null, p_reference_type: null, p_metadata: {} });
    expect(error).toBeNull();                                                          // ONE entry exists, three were expected
    age(tx, 20);
    const rec = await reconcileUnresolvedGroupMoney();
    expect(rec.success).toBe(false); expect(rec.errors.join(" ")).toMatch(new RegExp(`${tx}.*NOT settled.*1 of 3`));
    expect(sql(`select status from transactions where id='${tx}'`)).toBe("pending"); expect(row(w)[1]).toBe(tx);
    expect((await contribute(w)).status).toBe(409);
  });
});

// ── business-state error handling against real PostgreSQL ────────────────────────────────────────────────────────────────────────────────────
const sysEvents = (entityId: string) => sql(`select metadata->>'operation' || '|' || (metadata->>'next') from system_events_aggregated where event_type='bookkeeping_write_failed' and (entity_id='${entityId}' or metadata->>'transactionId'='${entityId}') order by created_at`).split(/\n/).filter(Boolean);
const injectRaise = (table: string, name: string, condition: string, message = "injected failure") =>
  sql(`create or replace function ${name}() returns trigger language plpgsql as $$ begin raise exception '${message}'; end $$;
       create trigger ${name} before update on public.${table} for each row when (${condition}) execute function ${name}()`);

d("missed-contribution claims and paid-status writes against real PostgreSQL", () => {
  const pastGrace = (w: World) => sql(`update group_cycles set due_date = now() - interval '6 days', grace_ends_at = now() - interval '2 days' where group_id='${w.g}' and cycle_number=1`);
  const member = (w: World) => sql(`select consecutive_missed_cycles||'|'||total_contributions_missed from group_members where id='${w.m}'`);

  it("a REAL DATABASE ERROR on the missed claim is not mistaken for another worker: the row stays pending, nothing is counted, it is reported, and the next run records the miss once", async () => {
    const w = await makeWorld(); pastGrace(w);
    injectRaise("group_cycle_contributions", "zz_miss_fail", `new.status = 'missed' and new.group_id = '${w.g}'`);
    try { await runMissedContributionDetection({ groupIds: [w.g] }); } finally { dropTrigger("group_cycle_contributions", "zz_miss_fail"); }
    expect(row(w)[0]).toBe("pending"); expect(member(w)).toBe("0|0");
    await vi.waitFor(() => expect(sysEvents(w.cycleRow).some(e => e.startsWith("missed_detection.claim_missed|retry_next_run"))).toBe(true));
    await runMissedContributionDetection({ groupIds: [w.g] });
    expect(row(w)[0]).toBe("missed"); expect(member(w)).toBe("1|1");
  });

  it("TWO overlapping runs claim the row once (the loser is a genuine zero-row result): the miss is counted exactly once", async () => {
    const w = await makeWorld(); pastGrace(w);
    await Promise.all([runMissedContributionDetection({ groupIds: [w.g] }), runMissedContributionDetection({ groupIds: [w.g] })]);
    expect(row(w)[0]).toBe("missed"); expect(member(w)).toBe("1|1");
    expect(sysEvents(w.cycleRow).filter(e => e.startsWith("missed_detection.claim_missed"))).toHaveLength(0);
  });

  it("the cycle row's PAID write failing persistently: the member still gets 201, the money moved once, it is reported (retry next run), and the missed-contribution job later repairs the row as PAID, never missed", async () => {
    const w = await makeWorld();
    injectRaise("group_cycle_contributions", "zz_paid_fail", `new.status like 'paid_%' and new.group_id = '${w.g}'`);
    let txId = "";
    try { const r = await contribute(w); expect(r.status).toBe(201); txId = txsOf(w)[0].id; } finally { dropTrigger("group_cycle_contributions", "zz_paid_fail"); }
    expect(txsOf(w)[0].status).toBe("success"); expect(row(w)).toEqual(["pending", txId]); expect(balances(w)).toEqual({ wallet: 4000, pool: 970, ef: 30 });
    await vi.waitFor(() => expect(sysEvents(txId).some(e => e.startsWith("contribution.paid_bookkeeping|retry_next_run"))).toBe(true));
    pastGrace(w);
    await runMissedContributionDetection({ groupIds: [w.g] });
    expect(row(w)[0]).toMatch(/^paid_/); expect(member(w)).toBe("0|0");
    expect((await contribute(w)).status).toBe(409);
  });

  it("the TRANSACTION's success mark failing persistently: 201 to the member, reported as needs-reconciliation, and the reconciliation job later settles it from the ledger without moving anything", async () => {
    const w = await makeWorld();
    injectRaise("transactions", "zz_tx_fail", `new.status = 'success' and new.transaction_type = 'contribution' and new.initiated_by = '${w.u}'`);
    let txId = "";
    try { const r = await contribute(w); expect(r.status).toBe(201); txId = txsOf(w)[0].id; } finally { dropTrigger("transactions", "zz_tx_fail"); }
    expect(txsOf(w)[0].status).toBe("pending"); expect(ledgerCount(txId)).toBe(3);
    await vi.waitFor(() => expect(sysEvents(txId).some(e => e.startsWith("contribution.paid_bookkeeping|needs_reconciliation"))).toBe(true));
    age(txId, 20);
    const rec = await reconcileUnresolvedGroupMoney();
    expect(rec.succeeded).toBeGreaterThanOrEqual(1);
    expect(txsOf(w)[0].status).toBe("success"); expect(ledgerCount(txId)).toBe(3); expect(balances(w)).toEqual({ wallet: 4000, pool: 970, ef: 30 });
  });

  it("the reconciliation job leaves a historical backlog (older than its window) untouched and counts it", async () => {
    const w = await makeWorld();
    const tx = sql(`insert into transactions (transaction_type, status, total_amount, initiated_by, created_at, metadata) values ('contribution', 'pending', 1000, '${w.u}', now() - interval '40 days',
        jsonb_build_object('group_id','${w.g}','cycle',1)) returning id`).split("\n")[0];
    const rec = await reconcileUnresolvedGroupMoney();
    expect(rec.backlog).toBeGreaterThanOrEqual(1);
    expect(sql(`select status from transactions where id='${tx}'`)).toBe("pending");
  });
});

d("Emergency Fund coverage claim against real PostgreSQL", () => {
  async function payoutWorld() {
    const w = await makeWorld({ balance: 0 });
    // three members: u (the recipient, paid), a second paid member, a third who MISSED; the pool is short by one member's net contribution
    const mk = () => {
      const uid = sql("with a as (insert into auth.users(id) values (gen_random_uuid()) returning id) insert into public.users (id, phone_number) select id, '+23480' || floor(random()*100000000)::text from a returning id").split("\n")[0];
      const mid = sql(`insert into group_members (group_id, user_id, role, status) values ('${w.g}', '${uid}', 'member', 'active') returning id`).split("\n")[0];
      return { uid, mid };
    };
    const b = mk(), c = mk();
    sql(`update groups set current_member_count = 3 where id='${w.g}'`);
    sql(`update group_cycle_contributions set status='paid_on_time', transaction_id='${paidTx(w.u, w.g)}' where id='${w.cycleRow}'`);
    sql(`insert into group_cycle_contributions (group_id, cycle_number, member_id, user_id, status, transaction_id) values ('${w.g}', 1, '${b.mid}', '${b.uid}', 'paid_on_time', '${paidTx(b.uid, w.g)}')`);
    const missed = sql(`insert into group_cycle_contributions (group_id, cycle_number, member_id, user_id, status) values ('${w.g}', 1, '${c.mid}', '${c.uid}', 'missed') returning id`).split("\n")[0];
    sql(setBalanceViaLedgerSql(w.pool, 1940)); sql(setBalanceViaLedgerSql(w.ef, 500));
    return { w, missed };
  }
  const efTxs = (g: string) => sql(`select id||'|'||status from transactions where transaction_type='emergency_fund_disbursement' and metadata->>'group_id'='${g}'`).split("\n").filter(Boolean);
  const claimed = (id: string) => sql(`select ef_coverage_claimed_at is not null from group_cycle_contributions where id='${id}'`);
  const runPayout = (w: World) => executeGroupPayout({ groupId: w.g, recipientUserId: w.u, idempotencyKey: `group-payout-${w.g}-cycle-1`, initiatedBy: null } as any);

  it("a REAL DATABASE ERROR on the coverage claim stops the run (503): nothing is claimed, nothing is disbursed, it is reported, and the next run covers the obligation exactly once", async () => {
    const { w, missed } = await payoutWorld();
    injectRaise("group_cycle_contributions", "zz_ef_claim_fail", `new.ef_coverage_claimed_at is not null and old.ef_coverage_claimed_at is null and new.group_id = '${w.g}'`);
    let r: any;
    try { r = await runPayout(w); } finally { dropTrigger("group_cycle_contributions", "zz_ef_claim_fail"); }
    expect(r).toMatchObject({ ok: false, httpStatus: 503 });
    expect(claimed(missed)).toBe("f"); expect(efTxs(w.g)).toHaveLength(0); expect(bal(w.ef)).toBe(500);
    await vi.waitFor(() => expect(sysEvents(missed).some(e => e.startsWith("payout.ef_coverage_claim|retry_next_run"))).toBe(true));
    await runPayout(w);
    expect(efTxs(w.g)).toHaveLength(1); expect(efTxs(w.g)[0].endsWith("|success")).toBe(true); expect(claimed(missed)).toBe("t"); expect(bal(w.ef)).toBe(0);
    await runPayout(w);
    expect(efTxs(w.g)).toHaveLength(1);                                                // never covered twice
  });

  it("a LOST RESPONSE on the Emergency Fund transfer after commit: the cover stands, recorded from the ledger, the claim kept, nothing covered twice", async () => {
    const { w, missed } = await payoutWorld();
    await fault("process_wallet_transfer", "drop_response");
    await runPayout(w);
    const [ef] = efTxs(w.g);
    expect(ef.endsWith("|success")).toBe(true); expect(ledgerCount(ef.split("|")[0])).toBe(2); expect(bal(w.ef)).toBe(0); expect(claimed(missed)).toBe("t");
  });

  it("an UNKNOWN Emergency Fund transfer (request lost before the database): claims kept, nothing disbursed; reconciliation then releases exactly those claims and the next run covers once", async () => {
    const { w, missed } = await payoutWorld();
    await fault("process_wallet_transfer", "drop_request");
    const r: any = await runPayout(w);
    expect(r).toMatchObject({ ok: false, httpStatus: 503 });
    const [ef] = efTxs(w.g); const efId = ef.split("|")[0];
    expect(ef.endsWith("|pending")).toBe(true); expect(claimed(missed)).toBe("t"); expect(bal(w.ef)).toBe(500);
    await runPayout(w);
    expect(efTxs(w.g)).toHaveLength(1);                                                // blocked by the held claim
    age(efId, 20);
    expect((await reconcileUnresolvedGroupMoney()).failed).toBeGreaterThanOrEqual(1);
    expect(claimed(missed)).toBe("f");
    await runPayout(w);
    expect(efTxs(w.g).filter(t => t.endsWith("|success"))).toHaveLength(1); expect(bal(w.ef)).toBe(0);
  });
});

// ── Payout execution crash windows (pool -> recipient): money moved or not, recorded or not, retried or not ─────────────────────────────────
d("group payout against real PostgreSQL: crash windows", () => {
  const PAYOUT = 2910;      // three members at 970 net each
  async function paidWorld() {
    const w = await makeWorld({ balance: 0 });
    const mk = () => {
      const uid = sql("with a as (insert into auth.users(id) values (gen_random_uuid()) returning id) insert into public.users (id, phone_number) select id, '+23480' || floor(random()*100000000)::text from a returning id").split("\n")[0];
      const mid = sql(`insert into group_members (group_id, user_id, role, status) values ('${w.g}', '${uid}', 'member', 'active') returning id`).split("\n")[0];
      return { uid, mid };
    };
    const b = mk(), c = mk();
    sql(`update groups set current_member_count = 3 where id='${w.g}'`);
    sql(`update group_cycle_contributions set status='paid_on_time', transaction_id='${paidTx(w.u, w.g)}' where id='${w.cycleRow}'`);
    for (const m of [b, c]) sql(`insert into group_cycle_contributions (group_id, cycle_number, member_id, user_id, status, transaction_id) values ('${w.g}', 1, '${m.mid}', '${m.uid}', 'paid_on_time', '${paidTx(m.uid, w.g)}')`);
    sql(setBalanceViaLedgerSql(w.pool, PAYOUT));
    return w;
  }
  const payoutTxs = (g: string) => sql(`select id||'|'||status from transactions where transaction_type='payout' and metadata->>'group_id'='${g}'`).split("\n").filter(Boolean);
  const runPayout = (w: World) => executeGroupPayout({ groupId: w.g, recipientUserId: w.u, idempotencyKey: `group-payout-${w.g}-cycle-1`, initiatedBy: null } as any);

  it("SUCCESS: the pool pays the recipient once: two ledger entries, the transaction successful", async () => {
    const w = await paidWorld(); const r: any = await runPayout(w);
    expect(r.ok).toBe(true);
    const txs = payoutTxs(w.g); expect(txs).toHaveLength(1); expect(txs[0].endsWith("|success")).toBe(true); expect(ledgerCount(txs[0].split("|")[0])).toBe(2);
    expect(bal(w.pool)).toBe(0); expect(bal(w.wallet)).toBe(PAYOUT);
  });

  it("LOST RESPONSE AFTER COMMIT: the database moved the money and the answer never arrived; the payout is recorded from the ledger, moved once, and a re-run pays nobody twice", async () => {
    const w = await paidWorld(); await fault("process_wallet_transfer", "drop_response");
    await runPayout(w);
    const txs = payoutTxs(w.g); expect(txs).toHaveLength(1); expect(ledgerCount(txs[0].split("|")[0])).toBe(2);
    expect(bal(w.wallet)).toBe(PAYOUT); expect(bal(w.pool)).toBe(0);
    await clearFaults(); await runPayout(w);
    expect(payoutTxs(w.g)).toHaveLength(1); expect(bal(w.wallet)).toBe(PAYOUT); expect(ledgerCount(txs[0].split("|")[0])).toBe(2);
  });

  async function lostRequest() {
    const w = await paidWorld(); await fault("process_wallet_transfer", "drop_request");
    const r: any = await runPayout(w); await clearFaults();
    const [tx] = payoutTxs(w.g); return { w, r, id: tx.split("|")[0] };
  }

  it("TIMEOUT BEFORE THE DATABASE SAW IT: nothing moved, the payout is not reported as paid, it is held for manual review, and no retry (young or aged) can pay it twice or move anything", async () => {
    const { w, r, id } = await lostRequest();
    expect(r.ok).toBe(false); expect(r.httpStatus).toBe(202);                            // "being confirmed": not a failure, not a success
    expect(bal(w.wallet)).toBe(0); expect(bal(w.pool)).toBe(PAYOUT); expect(ledgerCount(id)).toBe(0);
    expect(sql(`select (metadata->>'requiresManualReview')::boolean from transactions where id='${id}'`)).toBe("t");   // held: the database guard (CG003) refuses any further automatic movement for it
    await runPayout(w); age(id, 20); await runPayout(w); await runPayout(w);              // scheduler retries, young and aged
    expect(bal(w.wallet)).toBe(0); expect(bal(w.pool)).toBe(PAYOUT); expect(ledgerCount(id)).toBe(0);   // nothing moved, nothing doubled: the safe side of the uncertainty
    expect(payoutTxs(w.g)).toHaveLength(1);
  });

  // G-23 (gap register): the safe hold above has no way out. The engine flags an unknown payout for manual review and says "needs reconciliation", but (a) the group-money reconciliation job covers
  // contributions and Emergency Fund movements only, not payouts, and (b) the admin manual-review tools exist for withdrawals only. So a payout whose request was lost before the database stays held
  // until someone edits the database. No money is lost or duplicated. The fix (frozen group-savings recovery code: let the job release the hold on an aged payout that the ledger proves did not move,
  // so the engine's own resume path retries the same transaction) needs founder approval; this test must then become a normal `it`.
  it("G-23: after the lease, an unknown payout that the ledger proves did not move is released and then paid exactly once, without direct database access", async () => {
    const { w, id } = await lostRequest();
    age(id, 20); await reconcileUnresolvedGroupMoney(); age(id, 20); await runPayout(w);
    expect(bal(w.wallet)).toBe(PAYOUT); expect(bal(w.pool)).toBe(0); expect(ledgerCount(id)).toBe(2);
  });

  async function crashedBeforeStatus() {
    const w = await paidWorld();
    injectRaise("transactions", "zz_payout_status_fail", `new.status = 'success' and new.transaction_type = 'payout' and new.metadata->>'group_id' = '${w.g}'`);
    try { await runPayout(w); } finally { dropTrigger("transactions", "zz_payout_status_fail"); }
    const [tx] = payoutTxs(w.g); return { w, id: tx.split("|")[0], status: tx.split("|")[1] };
  }

  it("PROCESS INTERRUPTION AFTER THE MOVEMENT BUT BEFORE THE STATUS UPDATE: the money moved exactly once, and no retry (young or aged) can pay again", async () => {
    const { w, id, status } = await crashedBeforeStatus();
    expect(status).toBe("pending");                                                      // the crash window: success never recorded ...
    expect(bal(w.wallet)).toBe(PAYOUT); expect(bal(w.pool)).toBe(0); expect(ledgerCount(id)).toBe(2);   // ... but the money moved, once
    await runPayout(w); age(id, 20); await runPayout(w); await runPayout(w);              // scheduler retries, young and aged: none may move anything
    expect(bal(w.wallet)).toBe(PAYOUT); expect(bal(w.pool)).toBe(0); expect(ledgerCount(id)).toBe(2); expect(payoutTxs(w.g)).toHaveLength(1);
  });

  // G-22 (gap register): a payout whose money moved but whose 'success' mark failed stays `pending` FOREVER. The failed mark does not stop the bookkeeping, so the group moves on to the next cycle; the payout
  // engine then refuses to resume an attempt whose cycle no longer matches (409 "still pending"), and the group-money reconciliation job does not cover `payout` transactions at all. No money is lost or
  // duplicated, but the customer-visible status never says paid. `it.fails` documents the defect without hiding it; the fix (frozen group-savings recovery code: count a payout's posted ledger entries as
  // success in groupMoneyReconciliation, never as a failure) needs founder approval, and this test must then become a normal `it`.
  it("G-22: after the crash window the payout is eventually recorded as successful from the ledger", async () => {
    const { w, id } = await crashedBeforeStatus();
    age(id, 20); await reconcileUnresolvedGroupMoney(); await runPayout(w);
    expect(sql(`select status from transactions where id='${id}'`)).toBe("success");
  });

  it("G-22 full recovery: after the crash window the group is NOT advanced; recovery from the ledger plus the resumed run records everything, advances once, and pays nobody twice (repeat recovery changes nothing)", async () => {
    const { w, id } = await crashedBeforeStatus();
    expect(sql(`select current_cycle from groups where id='${w.g}'`)).toBe("1");        // the cycle must not advance while the payout is unrecorded
    age(id, 20); await reconcileUnresolvedGroupMoney(); const again = await reconcileUnresolvedGroupMoney();
    expect(again.succeeded).toBe(0);                                                  // second recovery run: nothing left to settle
    expect(sql(`select status from transactions where id='${id}'`)).toBe("success");
    age(id, 20); const r: any = await runPayout(w); expect(r.ok).toBe(true);
    expect(bal(w.wallet)).toBe(PAYOUT); expect(bal(w.pool)).toBe(0); expect(ledgerCount(id)).toBe(2); expect(payoutTxs(w.g)).toHaveLength(1);
    expect(sql(`select payout_collected from group_members where group_id='${w.g}' and user_id='${w.u}'`)).toBe("t");
    expect(sql(`select current_cycle from groups where id='${w.g}'`)).toBe("2");
    age(id, 20); await runPayout(w); expect(bal(w.wallet)).toBe(PAYOUT); expect(ledgerCount(id)).toBe(2);
  });

  it("G-23 safety: recovery run twice on a held payout releases the hold once; nothing moves until the engine retries, then exactly one payment; an unheld pending payout with no ledger entry is never failed", async () => {
    const { w, id } = await lostRequest();
    age(id, 20); const first = await reconcileUnresolvedGroupMoney(); expect(first.released).toBe(1);
    age(id, 20); const second = await reconcileUnresolvedGroupMoney(); expect(second.released ?? 0).toBe(0);
    expect(sql(`select status from transactions where id='${id}'`)).toBe("pending"); expect(bal(w.wallet)).toBe(0); expect(ledgerCount(id)).toBe(0);   // recovery itself moves nothing and never fails a payout
    age(id, 20); await runPayout(w); age(id, 20); await runPayout(w);
    expect(bal(w.wallet)).toBe(PAYOUT); expect(bal(w.pool)).toBe(0); expect(ledgerCount(id)).toBe(2); expect(payoutTxs(w.g)).toHaveLength(1);
    const w2 = await paidWorld(); await fault("process_wallet_transfer", "drop_request"); await runPayout(w2); await clearFaults();
    const [t2] = payoutTxs(w2.g); const id2 = t2.split("|")[0];
    sql(`update transactions set metadata = metadata || '{"requiresManualReview": false}' where id='${id2}'`);
    age(id2, 20); await reconcileUnresolvedGroupMoney();
    expect(sql(`select status from transactions where id='${id2}'`)).toBe("pending");   // left to the resume path: a payout is owed, so it is never closed as failed
  });

  it("G-22 with a debt deduction (a variable number of ledger entries: pool debit, recipient credit, Emergency Fund credit): recovered from the ledger by amounts, paid once, debt repaid once", async () => {
    const w = await paidWorld();
    const disbId = await postBackedDisbursement({ groupId: w.g, amount: 500, efAccountId: w.ef, poolAccountId: w.pool });
    sql(`insert into group_emergency_fund_debts (group_id, cycle_number, member_id, user_id, group_cycle_contribution_id, disbursement_transaction_id, original_amount) values ('${w.g}', 1, '${w.m}', '${w.u}', '${w.cycleRow}', '${disbId}', 500)`);
    sql(setBalanceViaLedgerSql(w.pool, PAYOUT));       // same arrangement as paidWorld: the pool holds exactly the payout
    const efBefore = bal(w.ef); const walletBefore = bal(w.wallet);
    injectRaise("transactions", "zz_payout_status_fail", `new.status = 'success' and new.transaction_type = 'payout' and new.metadata->>'group_id' = '${w.g}'`);
    try { await runPayout(w); } finally { dropTrigger("transactions", "zz_payout_status_fail"); }
    const [tx] = payoutTxs(w.g); const id = tx.split("|")[0];
    expect(tx.endsWith("|pending")).toBe(true); expect(ledgerCount(id)).toBe(3);     // 3 entries, not 2: the count varies with debt
    expect(bal(w.wallet) - walletBefore).toBe(PAYOUT - 500); expect(bal(w.ef) - efBefore).toBe(500);
    age(id, 20); const r1 = await reconcileUnresolvedGroupMoney(); expect(r1.succeeded).toBeGreaterThanOrEqual(1); expect(r1.errors.filter(e => e.includes(id))).toEqual([]);   // other rows in the shared test database may be deliberately left partial by other tests
    expect(sql(`select status from transactions where id='${id}'`)).toBe("success");
    age(id, 20); await runPayout(w); age(id, 20); await runPayout(w);
    expect(bal(w.wallet) - walletBefore).toBe(PAYOUT - 500); expect(bal(w.ef) - efBefore).toBe(500); expect(ledgerCount(id)).toBe(3);
    expect(sql(`select status||'|'||repaid_amount from group_emergency_fund_debts where group_id='${w.g}'`)).toBe("repaid|500");
  });

  it("TWO EXECUTIONS AT THE SAME MOMENT (scheduler retry overlapping the first run): exactly one movement", async () => {
    const w = await paidWorld();
    await Promise.all([runPayout(w), runPayout(w)]);
    expect(bal(w.wallet)).toBe(PAYOUT); expect(bal(w.pool)).toBe(0);
    const ids = payoutTxs(w.g).map(t => t.split("|")[0]); expect(ids.reduce((n, id) => n + ledgerCount(id), 0)).toBe(2);
  });
});
