import { describe, it, expect, vi, beforeAll } from "vitest";
import { execFileSync } from "node:child_process";
import path from "node:path";
import os from "node:os";

// PILLAR 4 / OW-73: the recipient's wallet changes state at the moments the existing payout-hold suite does not reach, driven through the REAL payout engine
// against a DISPOSABLE PostgreSQL (never Chiuba-dev). Payouts are INTERNAL ledger movements (group pool to the member's wallet): there is no provider request, so the evidence of
// "paid" is the ledger, never a provider answer. The accepted launch policy is preserved: a frozen or closed recipient is HELD, never skipped, never redirected.
// Covered here: (1) frozen AFTER a payout was queued but before money moved, (2) frozen between the hold check and the wallet lookup (the race), (3) frozen AFTER the money moved
// (bookkeeping must still finish, nothing re-held or re-paid), (4) a held payout stays visible and is paid once after the restriction ends.
const URL_ = process.env.SUPABASE_URL ?? "";
const LOCAL = /^http:\/\/127\.0\.0\.1/.test(URL_) && process.env.TWOPIN_LIVE === "1";
const d = describe.skipIf(!LOCAL);

const h = vi.hoisted(() => ({ events: [] as { eventType: string; payload: any }[] }));
vi.mock("../../src/lib/events", () => ({ emitEvent: async (e: any) => { h.events.push(e); return { id: "evt" }; } }));
vi.mock("../../src/lib/signals", () => ({ emitSignal: async () => undefined, RULES: new Proxy({}, { get: (_t, k) => String(k) }) }));
vi.mock("../../src/lib/rules", async () => ({ ...(await vi.importActual<any>("../../src/lib/rules")), enforceRules: async () => ({ allowed: true }) }));
vi.mock("../../src/lib/treasury", () => ({ triggerLiquidityEvent: () => undefined }));
vi.mock("../../src/lib/groupHealth", () => ({ triggerGroupHealth: async () => undefined, getGroupComposition: async () => ({}) }));
vi.mock("../../src/lib/groupBehavior", () => ({ triggerGroupBehavior: async () => undefined }));
vi.mock("../../src/lib/groupMembership", () => ({ removeDefaultingMember: async () => undefined }));
vi.mock("../../src/lib/referrals", () => ({ creditReferralRewardIfEligible: async () => undefined }));
vi.mock("../../src/lib/trust", () => ({ triggerTrust: async () => undefined, scoreToBand: () => "known" }));
vi.mock("../../src/lib/backgroundTask", () => ({ runInBackground: () => undefined }));

import * as hold from "../../src/lib/payoutHold";
import { executeGroupPayout } from "../../src/lib/payoutEngine";
import { setBalanceViaLedgerSql } from "../helpers/financialFixtures";
import { testDb } from "../helpers/targetDb";

const PSQL = path.join(os.homedir(), "chiuba-tools", "pgsql", "bin", "psql.exe");
const sql = (q: string): string => execFileSync(PSQL, ["-h", "127.0.0.1", "-p", "5432", "-U", "postgres", "-d", testDb(), "-At", "-v", "ON_ERROR_STOP=1", "-c", q], { encoding: "utf8" }).replace(/\r/g, "").trim();
const first = (q: string) => sql(q).split("\n")[0];
const rnd = () => Math.random().toString(36).slice(2, 8);
const PAYOUT = 2910;
const mkUser = () => first("with a as (insert into auth.users(id) values (gen_random_uuid()) returning id) insert into public.users (id, phone_number) select id, '+23480' || floor(random()*100000000)::text from a returning id");

type World = { u: string; g: string; wallet: string; pool: string; ef: string; mids: string[]; members: string[] };
async function paidWorld(poolBalance = PAYOUT): Promise<World> {
  const u = mkUser();
  const g = first(`insert into groups (name, created_by, contribution_amount, contribution_frequency, start_date, status, current_cycle, current_member_count, max_members, total_cycles_planned)
                   values ('ZZ_P4_${rnd()}', '${u}', 1000, 'weekly', '2026-12-01', 'active', 1, 3, 5, 5) returning id`);
  const members = [u, mkUser(), mkUser()];
  const mids = members.map(m => first(`insert into group_members (group_id, user_id, role, status) values ('${g}', '${m}', 'member', 'active') returning id`));
  const acct = (owner: string, ownerType: string, type: string, bal: number) => {
    const id = first(`insert into accounts (account_number, owner_id, owner_type, account_type, account_status, balance) values ('ZZ${rnd()}${rnd()}', '${owner}', '${ownerType}', '${type}', 'active', 0) returning id`);
    if (bal > 0) sql(setBalanceViaLedgerSql(id, bal));
    return id;
  };
  const wallet = acct(u, "user", "user_main", 0); const pool = acct(g, "group", "group_pool", 0); const ef = acct(g, "group", "group_emergency_fund", 0);
  sql(`insert into group_cycles (group_id, cycle_number, due_date, grace_ends_at, payout_recipient_user_id, payout_position, status) values ('${g}', 1, now() + interval '3 days', now() + interval '6 days', '${u}', 1, 'collecting')`);
  members.forEach((m, i) => {
    const tx = first(`insert into transactions (id, reference, transaction_type, status, total_amount, currency, initiated_by, metadata) values (gen_random_uuid(), 'FX-' || gen_random_uuid()::text, 'contribution', 'success', 1000, 'NGN', '${m}', jsonb_build_object('group_id', '${g}', 'cycle', 1)) returning id`);
    sql(`insert into group_cycle_contributions (group_id, cycle_number, member_id, user_id, status, transaction_id) values ('${g}', 1, '${mids[i]}', '${m}', 'paid_on_time', '${tx}')`);
  });
  sql(setBalanceViaLedgerSql(pool, poolBalance));
  return { u, g, wallet, pool, ef, mids, members };
}
const key = (w: World) => `group-payout-${w.g}-cycle-1`;
const run = (w: World) => executeGroupPayout({ groupId: w.g, recipientUserId: w.u, idempotencyKey: key(w), initiatedBy: null } as any) as Promise<any>;
const setStatus = (w: World, status: string) => sql(`update accounts set account_status='${status}' where id='${w.wallet}'`);
const bal = (id: string) => Number(sql(`select balance from accounts where id='${id}'`));
const holds = (w: World, status?: string) => Number(sql(`select count(*) from group_payout_holds where group_id='${w.g}' ${status ? `and status='${status}'` : ""}`));
const payoutTxs = (w: World) => sql(`select id||'|'||status from transactions where transaction_type='payout' and metadata->>'group_id'='${w.g}'`).split("\n").filter(Boolean);
const ledgerRows = (w: World) => Number(sql(`select count(*) from ledger_entries where account_id in ('${w.pool}','${w.wallet}','${w.ef}') and created_at > now() - interval '1 hour'`));
const holdEvents = (w: World) => h.events.filter(e => e.eventType === "payout_delayed" && e.payload?.groupId === w.g).length;
const derivable = (a: string) => sql(`select (a.balance = coalesce((select sum(case when entry_type='credit' then amount else -amount end) from ledger_entries where account_id=a.id),0))::text from accounts a where a.id='${a}'`) === "true";

beforeAll(() => { if (LOCAL) sql("create table if not exists zz_live_marker (id int)"); });

d("Pillar 4 / OW-73: recipient restriction at every moment of a payout", () => {
  it("T1 FROZEN AFTER A PAYOUT WAS QUEUED (pending transaction, no money moved): the next attempt is HELD, the pending payout stays visible and unpaid, then it is paid ONCE after the restriction ends", async () => {
    const w = await paidWorld();
    // the queued state: the payout transaction exists and is pending, nothing has moved
    sql(`insert into transactions (id, reference, transaction_type, status, total_amount, currency, idempotency_key, initiated_by, metadata)
         values (gen_random_uuid(), 'PAY-P4-' || gen_random_uuid()::text, 'payout', 'pending', ${PAYOUT}, 'NGN', '${key(w)}', null, jsonb_build_object('group_id','${w.g}','recipient_user_id','${w.u}','recipient_account_id','${w.wallet}','pool_account_id','${w.pool}','triggered_by','system'))`);
    sql(`update transactions set updated_at = now() - interval '1 hour' where idempotency_key='${key(w)}'`);   // past the resume lease
    setStatus(w, "frozen");
    const r = await run(w);
    expect(r.ok).toBe(false); expect(r.httpStatus).toBe(423); expect(r.held).toBe(true);
    expect(holds(w, "held")).toBe(1); expect(holdEvents(w)).toBe(1);
    const txs = payoutTxs(w); expect(txs).toHaveLength(1); expect(txs[0].endsWith("|pending")).toBe(true);   // still visible, still pending, not failed, not paid
    expect(bal(w.pool)).toBe(PAYOUT); expect(bal(w.wallet)).toBe(0);
    setStatus(w, "active");
    // OBSERVED (not changed here): a held attempt still refreshes the resume lease (decidePayoutResume runs before the hold check), so an attempt made within 5 minutes of the last held one is answered 409 "may still be running". The scheduler's next run after the lease resumes it; the test models that run.
    const early = await run(w); expect(early.httpStatus).toBe(409); expect(payoutTxs(w)[0].endsWith("|pending")).toBe(true);
    sql(`update transactions set updated_at = now() - interval '1 hour' where idempotency_key='${key(w)}'`);
    const r2 = await run(w);
    expect(r2.ok, JSON.stringify(r2)).toBe(true);
    expect(payoutTxs(w)).toHaveLength(1); expect(payoutTxs(w)[0].endsWith("|success")).toBe(true);   // the SAME transaction completed, no second payout
    expect(bal(w.pool)).toBe(0); expect(bal(w.wallet)).toBe(PAYOUT); expect(holds(w, "released")).toBe(1);
    for (const a of [w.pool, w.wallet]) expect(derivable(a)).toBe(true);
    const r3 = await run(w); expect(bal(w.wallet)).toBe(PAYOUT); expect(payoutTxs(w)).toHaveLength(1);   // a replay pays nobody twice
    void r3;
  });

  it("T2 FROZEN BETWEEN THE HOLD CHECK AND THE WALLET LOOKUP (the race): the payout is HELD with a durable hold and a notification, NOT answered as 'Recipient wallet not found'; nothing is paid", async () => {
    const w = await paidWorld();
    const real = hold.evaluatePayoutHold;
    const spy = vi.spyOn(hold, "evaluatePayoutHold").mockImplementationOnce(async () => { setStatus(w, "frozen"); return { held: false }; });   // the first look sees an active wallet; it is frozen right after
    const r = await run(w);
    spy.mockRestore(); void real;
    expect(r.ok).toBe(false);
    expect(r.httpStatus, `answer was ${JSON.stringify(r)}`).toBe(423); expect(r.held).toBe(true);
    expect(holds(w, "held")).toBe(1); expect(holdEvents(w)).toBe(1);
    expect(payoutTxs(w)).toHaveLength(0); expect(bal(w.pool)).toBe(PAYOUT); expect(bal(w.wallet)).toBe(0);
    setStatus(w, "active");
    const r2 = await run(w);
    expect(r2.ok).toBe(true); expect(payoutTxs(w)).toHaveLength(1); expect(bal(w.wallet)).toBe(PAYOUT); expect(holds(w, "released")).toBe(1);
  });

  it("T3 FROZEN AFTER THE MONEY MOVED (ledger posted, status still pending): the unfinished bookkeeping completes, the payout is NOT re-held and NOT paid again", async () => {
    const w = await paidWorld();
    const r = await run(w); expect(r.ok).toBe(true);
    const [txId] = payoutTxs(w)[0].split("|");
    // simulate the interruption after the movement: status back to pending, wallet frozen afterwards
    sql(`alter table transactions disable trigger user`);
    try { sql(`update transactions set status='pending', updated_at = now() - interval '1 hour' where id='${txId}'`); } finally { sql(`alter table transactions enable trigger user`); }
    setStatus(w, "frozen");
    const before = { pool: bal(w.pool), wallet: bal(w.wallet), rows: ledgerRows(w) };
    const r2 = await run(w);
    expect(r2.held, JSON.stringify(r2)).not.toBe(true);
    expect({ pool: bal(w.pool), wallet: bal(w.wallet), rows: ledgerRows(w) }).toEqual(before);   // no second movement
    expect(payoutTxs(w)).toHaveLength(1); expect(holds(w)).toBe(0);
  });

  it("T4 A held payout is never skipped or redirected: while frozen, every attempt answers held, the rotation does not advance, no other member is paid, and the wallet of another member is untouched", async () => {
    const w = await paidWorld();
    setStatus(w, "frozen");
    for (let i = 0; i < 3; i++) { const r = await run(w); expect(r.httpStatus).toBe(423); }
    expect(holds(w)).toBe(1); expect(holdEvents(w)).toBe(1);
    expect(sql(`select current_cycle from groups where id='${w.g}'`)).toBe("1");
    expect(sql(`select count(*) from transactions where transaction_type='payout' and metadata->>'group_id'='${w.g}'`)).toBe("0");
    expect(sql(`select coalesce(sum(a.balance),0) from accounts a where a.owner_id in ('${w.members[1]}','${w.members[2]}') and a.owner_type='user'`)).toBe("0");
  });
});
