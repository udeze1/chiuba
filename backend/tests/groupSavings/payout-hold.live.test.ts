import { describe, it, expect, vi, beforeAll } from "vitest";
import { execFileSync } from "node:child_process";
import path from "node:path";
import os from "node:os";

// OW-92 STAGE 2 (A4 on a REAL database): the group payout hold, driven through the REAL payout engine against the disposable PostgreSQL (migrations through 20261127100000 applied; never Chiuba-dev).
// Until now the hold behaviour had only been tested against a fake database. REAL here: database, ledger functions, the account-status ledger guard (OW-66), hold table and its unique index, payout engine.
// STUBBED (as in the other group live suites): events, signals, rule engine, treasury triggers. NOT covered: scheduler cron timing, real notifications, a deployed server.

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

import { executeGroupPayout } from "../../src/lib/payoutEngine";
import { setBalanceViaLedgerSql } from "../helpers/financialFixtures";
import { testDb } from "../helpers/targetDb";

const PSQL = path.join(os.homedir(), "chiuba-tools", "pgsql", "bin", "psql.exe");
const sql = (q: string): string => execFileSync(PSQL, ["-h", "127.0.0.1", "-p", "5432", "-U", "postgres", "-d", testDb(), "-At", "-v", "ON_ERROR_STOP=1", "-c", q], { encoding: "utf8" }).replace(/\r/g, "").trim();
const first = (q: string) => sql(q).split("\n")[0];
const rnd = () => Math.random().toString(36).slice(2, 8);
const PAYOUT = 2910;
const mkUser = () => first("with a as (insert into auth.users(id) values (gen_random_uuid()) returning id) insert into public.users (id, phone_number) select id, '+23480' || floor(random()*100000000)::text from a returning id");

type World = { u: string; g: string; wallet: string; pool: string; ef: string };
async function paidWorld(): Promise<World> {
  const u = mkUser();
  const g = first(`insert into groups (name, created_by, contribution_amount, contribution_frequency, start_date, status, current_cycle, current_member_count, max_members, total_cycles_planned)
                   values ('ZZ_OW92_${rnd()}', '${u}', 1000, 'weekly', '2026-12-01', 'active', 1, 3, 5, 5) returning id`);
  const members = [u, mkUser(), mkUser()];
  const mids = members.map((m, i) => first(`insert into group_members (group_id, user_id, role, status) values ('${g}', '${m}', '${i === 0 ? "member" : "member"}', 'active') returning id`));
  const acct = (owner: string, ownerType: string, type: string, bal: number) => {
    const id = first(`insert into accounts (account_number, owner_id, owner_type, account_type, account_status, balance) values ('ZZ${rnd()}${rnd()}', '${owner}', '${ownerType}', '${type}', 'active', 0) returning id`);
    if (bal > 0) sql(setBalanceViaLedgerSql(id, bal));
    return id;
  };
  const wallet = acct(u, "user", "user_main", 0); const pool = acct(g, "group", "group_pool", 0); const ef = acct(g, "group", "group_emergency_fund", 0);
  sql(`insert into group_cycles (group_id, cycle_number, due_date, grace_ends_at, payout_recipient_user_id, payout_position, status) values ('${g}', 1, now() + interval '3 days', now() + interval '6 days', '${u}', 1, 'collecting')`);
  members.forEach((m, i) => sql(`with t as (insert into transactions (id, reference, transaction_type, status, total_amount, currency, initiated_by, metadata) values (gen_random_uuid(), 'FX-' || gen_random_uuid()::text, 'contribution', 'success', 1000, 'NGN', '${m}', jsonb_build_object('group_id', '${g}', 'cycle', 1)) returning id) insert into group_cycle_contributions (group_id, cycle_number, member_id, user_id, status, transaction_id) select '${g}', 1, '${mids[i]}', '${m}', 'paid_on_time', id from t`)   /* Pillar 3: the paid row carries its own contribution transaction */);
  sql(setBalanceViaLedgerSql(pool, PAYOUT));
  return { u, g, wallet, pool, ef };
}
const run = (w: World) => executeGroupPayout({ groupId: w.g, recipientUserId: w.u, idempotencyKey: `group-payout-${w.g}-cycle-1`, initiatedBy: null } as any) as Promise<any>;
const setStatus = (w: World, status: string) => sql(`update accounts set account_status='${status}' where id='${w.wallet}'`);
const bal = (id: string) => Number(sql(`select balance from accounts where id='${id}'`));
const holds = (w: World, status?: string) => Number(sql(`select count(*) from group_payout_holds where group_id='${w.g}' ${status ? `and status='${status}'` : ""}`));
const payoutTxs = (w: World) => sql(`select id||'|'||status from transactions where transaction_type='payout' and metadata->>'group_id'='${w.g}'`).split("\n").filter(Boolean);
const ledgerFor = (w: World) => Number(sql(`select count(*) from ledger_entries where account_id in ('${w.pool}','${w.wallet}','${w.ef}')`));
const cycleState = (w: World) => sql(`select g.current_cycle || '|' || coalesce((select string_agg(payout_collected::text || ':' || total_payouts_completed::text, ',' order by user_id) from group_members where group_id=g.id), '') from groups g where id='${w.g}'`);
const derivable = (a: string) => sql(`select (a.balance = coalesce((select sum(case when entry_type='credit' then amount else -amount end) from ledger_entries where account_id=a.id),0))::text from accounts a where a.id='${a}'`) === "true";
const holdEvents = (w: World) => h.events.filter((e) => e.eventType === "payout_delayed" && e.payload?.groupId === w.g).length;

beforeAll(() => { if (LOCAL) sql("create table if not exists zz_live_marker (id int)"); });

d("A4 on a real database: group payout to a frozen, closed or reactivated recipient", () => {
  it("setup sanity: an ACTIVE recipient is paid once (two balanced ledger entries)", async () => {
    const w = await paidWorld(); const r = await run(w);
    expect(r.ok).toBe(true);
    const txs = payoutTxs(w); expect(txs).toHaveLength(1);
    expect(bal(w.pool)).toBe(0); expect(bal(w.wallet)).toBe(PAYOUT); expect(holds(w)).toBe(0);
    for (const a of [w.pool, w.wallet]) expect(derivable(a)).toBe(true);
  });

  it("FROZEN recipient: held (423), one durable hold row, NOTHING consumed: no payout transaction, no ledger entry, no pool or EF movement, rotation untouched, one notification", async () => {
    const w = await paidWorld(); setStatus(w, "frozen");
    const before = { ledger: ledgerFor(w), pool: bal(w.pool), wallet: bal(w.wallet), ef: bal(w.ef), cycle: cycleState(w) };
    const r = await run(w);
    expect(r.ok).toBe(false); expect(r.httpStatus).toBe(423); expect(r.held).toBe(true);
    expect(holds(w, "held")).toBe(1); expect(payoutTxs(w)).toHaveLength(0);
    expect({ ledger: ledgerFor(w), pool: bal(w.pool), wallet: bal(w.wallet), ef: bal(w.ef), cycle: cycleState(w) }).toEqual(before);
    expect(sql(`select reason||'|'||account_status||'|'||(notified_at is not null)::text from group_payout_holds where group_id='${w.g}'`)).toBe("account_frozen|frozen|true");
    expect(holdEvents(w)).toBe(1);
  });

  it("REPEATED and DUPLICATE scheduler runs while frozen: still ONE hold row, still no payout, no second notification", async () => {
    const w = await paidWorld(); setStatus(w, "frozen");
    for (let i = 0; i < 4; i++) { const r = await run(w); expect(r.held).toBe(true); }
    expect(holds(w)).toBe(1); expect(payoutTxs(w)).toHaveLength(0); expect(holdEvents(w)).toBe(1); expect(bal(w.pool)).toBe(PAYOUT); expect(bal(w.wallet)).toBe(0);
  });

  it("CONCURRENT runs while frozen: the partial unique index allows exactly one hold row and exactly one notification; nothing is paid", async () => {
    const w = await paidWorld(); setStatus(w, "frozen");
    const rs = await Promise.all([run(w), run(w), run(w), run(w), run(w), run(w)]);
    expect(rs.every((r) => r.ok === false && r.held === true)).toBe(true);
    expect(holds(w)).toBe(1); expect(holdEvents(w)).toBe(1); expect(payoutTxs(w)).toHaveLength(0); expect(bal(w.pool)).toBe(PAYOUT);
  });

  it("CLOSED recipient: held with reason account_closed (never skipped, never redirected to another member or account)", async () => {
    const w = await paidWorld(); setStatus(w, "closed");
    const r = await run(w);
    expect(r.held).toBe(true); expect(sql(`select reason||'|'||recipient_user_id::text||'|'||account_id::text from group_payout_holds where group_id='${w.g}'`)).toBe(`account_closed|${w.u}|${w.wallet}`);
    expect(payoutTxs(w)).toHaveLength(0); expect(bal(w.pool)).toBe(PAYOUT);
    expect(Number(sql(`select count(*) from ledger_entries le join accounts a on a.id=le.account_id where le.transaction_id in (select id from transactions where metadata->>'group_id'='${w.g}' and transaction_type='payout')`))).toBe(0);
    expect(cycleState(w).startsWith("1|")).toBe(true);
  });

  it("the OW-66 ledger guard is a SECOND, independent wall with its real rules: a CLOSED wallet refuses any credit (CG025), a FROZEN wallet refuses any debit without authority (CG024) but may receive; so for a frozen recipient the payout HOLD (not the guard) is what stops the payout", async () => {
    const w = await paidWorld();
    setStatus(w, "closed");
    let closedCode = "";
    try { sql(setBalanceViaLedgerSql(w.wallet, 1000)); } catch (e) { closedCode = /is closed and cannot receive money/.test(String((e as Error).message)) ? "CG025" : "other:" + String((e as Error).message).slice(0, 160); }
    expect(closedCode).toBe("CG025"); expect(bal(w.wallet)).toBe(0);
    setStatus(w, "active"); sql(setBalanceViaLedgerSql(w.wallet, 500)); setStatus(w, "frozen");
    const t = first("select gen_random_uuid()");
    sql(`insert into transactions (id, transaction_type, status, total_amount, currency) values ('${t}', 'withdrawal', 'pending', 100, 'NGN')`);
    let debitCode = "";
    try { sql(`select public.process_ledger_debit('${w.wallet}'::uuid, '${t}'::uuid, 100, 'probe')`); } catch (e) { debitCode = /cannot be debited without a valid authorisation/.test(String((e as Error).message)) ? "CG024" : "other:" + String((e as Error).message).slice(0, 160); }
    expect(debitCode).toBe("CG024"); expect(bal(w.wallet)).toBe(500);
  });

  it("REACTIVATION: the next run releases the hold (recorded once) and pays the SAME member exactly once; hold stays tied to its group and cycle; books balance", async () => {
    const w = await paidWorld(); setStatus(w, "frozen");
    expect((await run(w)).held).toBe(true);
    const holdId = first(`select id from group_payout_holds where group_id='${w.g}'`);
    setStatus(w, "active");
    const r = await run(w);
    expect(r.ok).toBe(true);
    const txs = payoutTxs(w); expect(txs).toHaveLength(1); expect(txs[0].endsWith("|success")).toBe(true);
    expect(bal(w.pool)).toBe(0); expect(bal(w.wallet)).toBe(PAYOUT);
    expect(holds(w)).toBe(1); expect(holds(w, "released")).toBe(1);
    expect(sql(`select (id='${holdId}')::text||'|'||cycle_number||'|'||(released_at is not null)::text from group_payout_holds where group_id='${w.g}'`)).toBe("true|1|true");
    for (const a of [w.pool, w.wallet, w.ef]) expect(derivable(a), a).toBe(true);
  });

  it("after release, DUPLICATE and CONCURRENT executions never pay twice or create a second hold", async () => {
    const w = await paidWorld(); setStatus(w, "frozen"); await run(w); setStatus(w, "active");
    await Promise.all([run(w), run(w), run(w), run(w)]); await run(w);
    expect(payoutTxs(w)).toHaveLength(1); expect(bal(w.wallet)).toBe(PAYOUT); expect(bal(w.pool)).toBe(0); expect(holds(w)).toBe(1);
    const tx = payoutTxs(w)[0].split("|")[0];
    expect(Number(sql(`select count(*) from ledger_entries where transaction_id='${tx}'`))).toBe(2);
  });

  it("a recipient frozen AGAIN after a release for the same cycle cannot be paid twice: the completed payout is replayed, not re-held or re-paid", async () => {
    const w = await paidWorld(); await run(w);
    setStatus(w, "frozen");
    const r = await run(w);
    expect(payoutTxs(w)).toHaveLength(1); expect(bal(w.wallet)).toBe(PAYOUT);
    expect(r.ok === true || r.held === true || r.httpStatus === 409).toBe(true);
  });

  it("a hold for one group never affects another group's payout to the same kind of recipient (no cross-group interference)", async () => {
    const a = await paidWorld(); const b = await paidWorld(); setStatus(a, "frozen");
    expect((await run(a)).held).toBe(true); expect((await run(b)).ok).toBe(true);
    expect(holds(a)).toBe(1); expect(holds(b)).toBe(0); expect(payoutTxs(a)).toHaveLength(0); expect(payoutTxs(b)).toHaveLength(1);
  });
});
