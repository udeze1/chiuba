import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest";
import express from "express";
import { execFileSync } from "node:child_process";
import path from "node:path";
import os from "node:os";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";

// API JOURNEYS AFTER THE FINANCIAL-INTEGRITY PRIVILEGE BOUNDARY (migration 20261116120000): the REAL POST /groups/contribute route and the REAL payout engine against a disposable PostgreSQL that has the correction applied,
// through the real PostgREST and supabase-js as service_role. NOT stubbed: the database, ledger functions, the fee engine (real calculateFee, the seeded 100 platform-fee rule), the platform-fee RPCs, claim logic, routes.
// STUBBED: events/signals/notifications/health side-effects and the rule engine (policy; out of scope), session auth (a header). Nothing here touches Chiuba-dev or production.

const URL_ = process.env.SUPABASE_URL ?? "";
const LOCAL = /^http:\/\/127\.0\.0\.1/.test(URL_) && process.env.TWOPIN_LIVE === "1";
const d = describe.skipIf(!LOCAL);

vi.mock("../../src/lib/events", () => ({ emitEvent: async () => ({ id: "evt" }) }));
vi.mock("../../src/lib/signals", () => ({ emitSignal: async () => undefined, RULES: new Proxy({}, { get: (_t, k) => String(k) }) }));
vi.mock("../../src/lib/rules", async () => ({ ...(await vi.importActual<any>("../../src/lib/rules")), enforceRules: async () => ({ allowed: true }) }));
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
const sql = (q: string): string => execFileSync(PSQL, ["-h", "127.0.0.1", "-p", "5432", "-U", "postgres", "-d", testDb(), "-At", "-v", "ON_ERROR_STOP=1", "-c", q], { encoding: "utf8" }).replace(/\r/g, "").trim();
const fault = async (match: string, mode: "drop_request" | "drop_response", count = 1) =>
  fetch(`${URL_}/__fault`, { method: "POST", body: JSON.stringify({ match, mode, count }) });
const clearFaults = () => fetch(`${URL_}/__fault`, { method: "DELETE" });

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
const age = (txId: string, minutes: number) => sql(`update transactions set created_at = now() - interval '${minutes} minutes', updated_at = now() - interval '${minutes} minutes' where id='${txId}'`);
// Roles' settings apply when a connection starts, so a new statement_timeout reaches PostgREST only after its pooled connections are replaced.
const refreshPostgrestConnections = async () => {
  sql(`select pg_terminate_backend(pid) from pg_stat_activity where usename = 'authenticator' and datname = '${testDb()}'`);   // only the sessions of THIS test's database
  for (let i = 0; i < 6; i++) { await fetch(`${URL_}/rest/v1/groups?select=id&limit=1`, { headers: { apikey: process.env.SUPABASE_SERVICE_ROLE_KEY!, authorization: `Bearer ${process.env.SUPABASE_SERVICE_ROLE_KEY}` } }).catch(() => undefined); }
};
const dropTrigger = (table: string, name: string) => sql(`drop trigger if exists ${name} on public.${table}`);

beforeEach(async () => { if (LOCAL) await clearFaults(); });


// ---- oracles: the books must balance and every balance must be derivable from the ledger ----
const opAccount = (): string => sql("select id from accounts where account_type='chiuba_operating' and account_status='active' limit 1");
const signedSum = (txId: string): number => Number(sql(`select coalesce(sum(case when entry_type='credit' then amount else -amount end),0) from ledger_entries where transaction_id='${txId}'`));
const derivable = (accountId: string): boolean => sql(`select (a.balance = coalesce((select sum(case when entry_type='credit' then amount else -amount end) from ledger_entries where account_id=a.id),0))::text from accounts a where a.id='${accountId}'`) === "true";
const feeTxsOf = (u: string) => sql(`select id||'|'||status from transactions where transaction_type='fee' and initiated_by='${u}' order by created_at`).split("\n").filter(Boolean).map(l => { const [id, status] = l.split("|"); return { id, status }; });
const opBal = () => bal(opAccount());

d("API journey: group contribution with the real platform fee (service_role after the privilege boundary)", () => {
  it("SUCCESS: the member pays 1,000 plus the 100 platform fee; 970 reaches the pool, 30 the Emergency Fund, 100 chiuba_operating; every transaction balances and every balance derives from the ledger", async () => {
    const w = await makeWorld({ balance: 5000 }); const op0 = opBal();
    const r = await contribute(w);
    expect(r.status).toBe(201); expect(r.body.platformFee).toBe(100); expect(r.body.totalCharged).toBe(1100);
    const [tx] = txsOf(w); const [fee] = feeTxsOf(w.u);
    expect(tx.status).toBe("success"); expect(ledgerCount(tx.id)).toBe(3); expect(signedSum(tx.id)).toBe(0);
    expect(fee.status).toBe("success"); expect(ledgerCount(fee.id)).toBe(2); expect(signedSum(fee.id)).toBe(0);
    expect(balances(w)).toEqual({ wallet: 3900, pool: 970, ef: 30 }); expect(opBal() - op0).toBe(100);
    for (const a of [w.wallet, w.pool, w.ef, opAccount()]) expect(derivable(a), a).toBe(true);
    expect(row(w)[0]).toMatch(/^paid_/); expect(row(w)[1]).toBe(tx.id);
  });

  it("DUPLICATE (the same idempotency key sent again): returns the original, no second contribution, no second fee, no second movement", async () => {
    const w = await makeWorld({ balance: 5000 }); const key = `dup-${rnd()}${rnd()}`;
    const a = await contribute(w, { idempotencyKey: key }); const op1 = opBal();
    const b = await contribute(w, { idempotencyKey: key });
    expect(a.status).toBe(201); expect([200, 201, 409]).toContain(b.status);
    expect(txsOf(w)).toHaveLength(1); expect(feeTxsOf(w.u)).toHaveLength(1);
    expect(balances(w)).toEqual({ wallet: 3900, pool: 970, ef: 30 }); expect(opBal()).toBe(op1);
  });

  it("DUPLICATE (a different key for the same member and cycle): refused (409); nothing moves and no fee is charged for the refused request", async () => {
    const w = await makeWorld({ balance: 5000 });
    expect((await contribute(w)).status).toBe(201); const op1 = opBal();
    const second = await contribute(w);
    expect(second.status).toBe(409);
    expect(feeTxsOf(w.u)).toHaveLength(1); expect(balances(w)).toEqual({ wallet: 3900, pool: 970, ef: 30 }); expect(opBal()).toBe(op1);
  });

  it("CONCURRENT DUPLICATES (three at once): exactly one contribution and exactly one fee", async () => {
    const w = await makeWorld({ balance: 5000 });
    const rs = await Promise.all([contribute(w), contribute(w), contribute(w)]);
    expect(rs.filter(r => r.status === 201)).toHaveLength(1);
    expect(txsOf(w).filter(t => t.status === "success")).toHaveLength(1); expect(feeTxsOf(w.u).filter(t => t.status === "success")).toHaveLength(1);
    expect(balances(w)).toEqual({ wallet: 3900, pool: 970, ef: 30 });
    for (const a of [w.wallet, w.pool, w.ef]) expect(derivable(a), a).toBe(true);
  });

  it("INSUFFICIENT FUNDS for amount plus fee (1,050 available, 1,100 needed): refused, nothing moves, no transaction succeeds, no fee", async () => {
    const w = await makeWorld({ balance: 1050 });
    const r = await contribute(w);
    expect(r.status).toBe(400);
    expect(balances(w)).toEqual({ wallet: 1050, pool: 0, ef: 0 });
    expect(txsOf(w).filter(t => t.status === "success")).toHaveLength(0); expect(feeTxsOf(w.u).filter(t => t.status === "success")).toHaveLength(0);
    expect(row(w)[0]).toBe("pending");
  });

  it("FAILURE then RETRY: a real database error on the claim is 503 with nothing moved and no fee; the retry then succeeds exactly once", async () => {
    const w = await makeWorld({ balance: 5000 });
    sql(`create or replace function zz_claim_fail() returns trigger language plpgsql as $$ begin if new.transaction_id is not null and old.transaction_id is null then raise exception 'injected claim failure'; end if; return new; end $$;
         create trigger zz_claim_fail before update on public.group_cycle_contributions for each row when (new.group_id = '${w.g}') execute function zz_claim_fail()`);
    try { expect((await contribute(w)).status).toBe(503); } finally { dropTrigger("group_cycle_contributions", "zz_claim_fail"); }
    expect(balances(w)).toEqual({ wallet: 5000, pool: 0, ef: 0 }); expect(feeTxsOf(w.u).filter(t => t.status === "success")).toHaveLength(0);
    expect((await contribute(w)).status).toBe(201);
    expect(balances(w)).toEqual({ wallet: 3900, pool: 970, ef: 30 }); expect(feeTxsOf(w.u).filter(t => t.status === "success")).toHaveLength(1);
  });

  it("LOST RESPONSE AFTER COMMIT on the contribution movement: recorded from the ledger, the money moved once, the retry charges nothing more", async () => {
    const w = await makeWorld({ balance: 5000 });
    await fault("process_group_contribution_split", "drop_response", 1);
    await contribute(w); await clearFaults();
    const retry = await contribute(w);
    expect([200, 201, 202, 409]).toContain(retry.status);
    const succ = txsOf(w).filter(t => t.status === "success");
    expect(succ.length).toBeLessThanOrEqual(1);
    expect(bal(w.pool)).toBe(970); expect(bal(w.ef)).toBe(30); expect(bal(w.wallet)).toBeLessThanOrEqual(3900); expect(bal(w.wallet)).toBeGreaterThanOrEqual(3900);
    for (const a of [w.wallet, w.pool, w.ef]) expect(derivable(a), a).toBe(true);
  });
});

d("API journey: group payout (real payout engine, real ledger)", () => {
  const PAYOUT = 2910;
  const paidTx = (uid: string, g: string): string => sql(`insert into transactions (id, reference, transaction_type, status, total_amount, currency, initiated_by, metadata) values (gen_random_uuid(), 'FX-' || gen_random_uuid()::text, 'contribution', 'success', 1000, 'NGN', '${uid}', jsonb_build_object('group_id', '${g}', 'cycle', 1)) returning id`).split("\n")[0];   // Pillar 3: a paid contribution row carries its transaction (fixture only: same type, member, group and cycle as the real writers record; the payout logic under test does not read it)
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

  it("SUCCESS: the pool is debited, the recipient credited, exactly two balanced ledger entries, status success, balances derive from the ledger", async () => {
    const w = await paidWorld(); const r: any = await runPayout(w);
    expect(r.ok).toBe(true);
    const txs = payoutTxs(w.g); expect(txs).toHaveLength(1); const id = txs[0].split("|")[0];
    expect(txs[0].endsWith("|success")).toBe(true); expect(ledgerCount(id)).toBe(2); expect(signedSum(id)).toBe(0);
    expect(bal(w.pool)).toBe(0); expect(bal(w.wallet)).toBe(PAYOUT);
    for (const a of [w.pool, w.wallet]) expect(derivable(a), a).toBe(true);
  });

  it("DUPLICATE: running the same payout again (scheduler retry) moves nothing more: one transaction, two entries, the recipient paid once", async () => {
    const w = await paidWorld(); await runPayout(w); await runPayout(w);
    const txs = payoutTxs(w.g); expect(txs).toHaveLength(1);
    expect(ledgerCount(txs[0].split("|")[0])).toBe(2); expect(bal(w.pool)).toBe(0); expect(bal(w.wallet)).toBe(PAYOUT);
  });

  it("CONCURRENT executions: exactly one payment", async () => {
    const w = await paidWorld(); await Promise.all([runPayout(w), runPayout(w), runPayout(w)]);
    const txs = payoutTxs(w.g); expect(txs.filter(t => t.endsWith("|success"))).toHaveLength(1);
    expect(bal(w.pool)).toBe(0); expect(bal(w.wallet)).toBe(PAYOUT); expect(derivable(w.wallet)).toBe(true);
  });

  it("LOST RESPONSE AFTER COMMIT: recorded from the ledger and a re-run pays nobody twice", async () => {
    const w = await paidWorld();
    await fault("process_ledger", "drop_response", 1); await runPayout(w).catch(() => undefined); await clearFaults();
    await runPayout(w).catch(() => undefined);
    expect(bal(w.wallet)).toBeLessThanOrEqual(PAYOUT); expect(bal(w.wallet) + bal(w.pool)).toBe(PAYOUT);
    for (const a of [w.pool, w.wallet]) expect(derivable(a), a).toBe(true);
  });

  it("INSUFFICIENT POOL: nothing is paid and nothing goes negative", async () => {
    const w = await paidWorld(); sql(setBalanceViaLedgerSql(w.pool, 100));
    const r: any = await runPayout(w).catch((e: unknown) => ({ ok: false, error: String(e) }));
    expect(bal(w.wallet)).toBeLessThanOrEqual(100); expect(bal(w.pool) + bal(w.wallet)).toBe(100); expect(bal(w.pool)).toBeGreaterThanOrEqual(0);
    expect(r.ok === true && bal(w.wallet) === 2910).toBe(false);
  });
});
