import { describe, it, expect, vi, beforeAll } from "vitest";
import { execFileSync } from "node:child_process";
import path from "node:path";
import os from "node:os";

// PILLAR 5 / Stage 1: REPRODUCTION of FI-045, FI-046, FI-047 and FI-048 against a DISPOSABLE PostgreSQL (never Chiuba-dev), through the real payout engine, the real missed-contribution job and the real removal function.
// These tests DOCUMENT CURRENT BEHAVIOUR (several assertions pin the defect on purpose; the product decisions that would change them are in the founder decision packet). They change no application code.
// STUBBED, as in the other group live suites: events (captured), signals, treasury triggers, health/behaviour triggers, referrals, trust triggers, background tasks. enforceRules("early_payout") is controllable so that
// promotion eligibility (a trust-band rule that needs real trust data) can be isolated from the counter logic under test.
const URL_ = process.env.SUPABASE_URL ?? "";
const LOCAL = /^http:\/\/127\.0\.0\.1/.test(URL_) && process.env.TWOPIN_LIVE === "1";
const d = describe.skipIf(!LOCAL);

const h = vi.hoisted(() => ({ events: [] as { eventType: string; aggregateId?: string; payload: any }[], earlyAllowed: false }));
vi.mock("../../src/lib/events", () => ({ emitEvent: async (e: any) => { h.events.push(e); return { id: "evt" }; } }));
vi.mock("../../src/lib/signals", () => ({ emitSignal: async () => undefined, RULES: new Proxy({}, { get: (_t, k) => String(k) }) }));
vi.mock("../../src/lib/rules", async () => ({ ...(await vi.importActual<any>("../../src/lib/rules")), enforceRules: async (_u: string, action: string) => (action === "early_payout" ? { allowed: h.earlyAllowed, reason: "stub" } : { allowed: true }) }));
vi.mock("../../src/lib/treasury", () => ({ triggerLiquidityEvent: () => undefined }));
vi.mock("../../src/lib/groupHealth", () => ({ triggerGroupHealth: async () => undefined, getGroupComposition: async () => ({}) }));
vi.mock("../../src/lib/groupBehavior", () => ({ triggerGroupBehavior: async () => undefined }));
vi.mock("../../src/lib/referrals", () => ({ creditReferralRewardIfEligible: async () => undefined }));
vi.mock("../../src/lib/trust", () => ({ triggerTrust: async () => undefined, scoreToBand: () => "known" }));
vi.mock("../../src/lib/backgroundTask", () => ({ runInBackground: () => undefined }));
vi.mock("../../src/lib/predictions", () => ({ resolveLatestPredictionForEntity: async () => undefined }));
vi.mock("../../src/lib/decisionSnapshots", async () => ({ ...(await vi.importActual<any>("../../src/lib/decisionSnapshots")), decideSuccessor: async () => ({ successor: null, snapshotFailure: null }) }));

import { runAutomaticGroupPayouts } from "../../src/lib/payoutEngine";
import { runMissedContributionDetection } from "../../src/lib/groupCycles";
import { removeDefaultingMember } from "../../src/lib/groupMembership";
import { recordObligationExemption } from "../../src/lib/obligationExemptions";
import { setBalanceViaLedgerSql } from "../helpers/financialFixtures";
import { testDb } from "../helpers/targetDb";

const PSQL = path.join(os.homedir(), "chiuba-tools", "pgsql", "bin", "psql.exe");
const sql = (q: string): string => execFileSync(PSQL, ["-h", "127.0.0.1", "-p", "5432", "-U", "postgres", "-d", testDb(), "-At", "-v", "ON_ERROR_STOP=1", "-c", q], { encoding: "utf8" }).replace(/\r/g, "").trim();
const first = (q: string) => sql(q).split("\n")[0];
const rnd = () => Math.random().toString(36).slice(2, 8);
const mkUser = () => first("with a as (insert into auth.users(id) values (gen_random_uuid()) returning id) insert into public.users (id, phone_number) select id, '+23480' || floor(random()*100000000)::text from a returning id");
const PAYOUT = 2910;
// FI-048 reproduces the defect only on a database WITHOUT the proposed function remove_member_atomic; where it is installed the fixed behaviour is tested in member-removal-atomic.live.test.ts
const ATOMIC_REMOVAL = LOCAL && sql("select count(*) from pg_proc where proname='remove_member_atomic'") === "1";

type World = { g: string; users: string[]; mids: string[]; wallets: string[]; pool: string; ef: string };
/** An ACTIVE group of three members, positions 1 to 3 (cycle n pays member n), cycle 1 current with its grace period long past, every cycle-1 contribution paid, the pool funded for one payout. */
function world(): World {
  const users = [mkUser(), mkUser(), mkUser()];
  const g = first(`insert into groups (name, created_by, contribution_amount, contribution_frequency, start_date, status, current_cycle, current_member_count, max_members, total_cycles_planned, cycle_started_at)
                   values ('ZZ_P5_${rnd()}', '${users[0]}', 1000, 'weekly', '2026-11-01', 'active', 1, 3, 5, 3, now() - interval '10 days') returning id`);
  const mids = users.map((u, i) => first(`insert into group_members (group_id, user_id, role, status, payout_position) values ('${g}', '${u}', '${i === 0 ? "leader" : "member"}', 'active', ${i + 1}) returning id`));
  const acct = (owner: string, ownerType: string, type: string) => first(`insert into accounts (account_number, owner_id, owner_type, account_type, account_status, balance) values ('ZZ${rnd()}${rnd()}', '${owner}', '${ownerType}', '${type}', 'active', 0) returning id`);
  const wallets = users.map(u => acct(u, "user", "user_main")); const pool = acct(g, "group", "group_pool"); const ef = acct(g, "group", "group_emergency_fund");
  users.forEach((u, i) => sql(`insert into group_cycles (group_id, cycle_number, due_date, grace_ends_at, payout_recipient_user_id, payout_position, status) values ('${g}', ${i + 1}, now() - interval '${8 - i * 3} days', now() - interval '${5 - i * 3} days', '${u}', ${i + 1}, '${i === 0 ? "collecting" : "pending"}')`));
  users.forEach((u, i) => {
    const tx = first(`insert into transactions (id, reference, transaction_type, status, total_amount, currency, initiated_by, metadata) values (gen_random_uuid(), 'FX-' || gen_random_uuid()::text, 'contribution', 'success', 1000, 'NGN', '${u}', jsonb_build_object('group_id', '${g}', 'cycle', 1)) returning id`);
    sql(`insert into group_cycle_contributions (group_id, cycle_number, member_id, user_id, status, transaction_id, paid_at) values ('${g}', 1, '${mids[i]}', '${u}', 'paid_on_time', '${tx}', now() - interval '9 days')`);
  });
  sql(setBalanceViaLedgerSql(pool, PAYOUT));
  return { g, users, mids, wallets, pool, ef };
}
const bal = (id: string) => Number(sql(`select balance from accounts where id='${id}'`));
const payouts = (w: World) => sql(`select (metadata->>'recipient_user_id') || '|' || status from transactions where transaction_type='payout' and metadata->>'group_id'='${w.g}'`).split("\n").filter(Boolean);
const run = async (w: World) => runAutomaticGroupPayouts({ groupIds: [w.g] });
const evTo = (w: World, type: string) => h.events.filter(e => e.eventType === type && e.payload?.groupId === w.g).map(e => e.aggregateId);
const setMember = (w: World, i: number, set: string) => sql(`update group_members set ${set} where id='${w.mids[i]}'`);

beforeAll(() => { if (LOCAL) sql("create table if not exists zz_live_marker (id int)"); });

d("FI-045: the scheduled recipient was removed", () => {
  it("R1a CONTROL: a removed recipient WITH an eligible substitute: the substitute is paid and the removed member is not", async () => {
    const w = world(); h.earlyAllowed = true; setMember(w, 0, `status='removed', removed_at=now(), removal_reason='test', total_contributions_missed=2`);
    await run(w);
    const p = payouts(w); expect(p).toHaveLength(1);
    const paidTo = p[0].split("|")[0]; expect([w.users[1], w.users[2]]).toContain(paidTo);   // the ranking picks the better-ranked of the two later members
    expect(p[0].endsWith("|success")).toBe(true);
    expect(bal(w.wallets[0])).toBe(0); expect(bal(w.wallets[w.users.indexOf(paidTo)])).toBeGreaterThan(0);
  });

  it("R1b DEFECT: a removed recipient with NO eligible substitute (the normal case: the early-payout rule needs a Trusted band) stalls the rotation: nobody is paid, the cycle never advances, every run retries, and the delay notice goes to the REMOVED member, not to the group", async () => {
    const w = world(); h.earlyAllowed = false; setMember(w, 0, `status='removed', removed_at=now(), removal_reason='test', total_contributions_missed=2`);
    h.events.length = 0;
    const r1 = await run(w); const r2 = await run(w); void r1; void r2;
    expect(payouts(w)).toHaveLength(0);                                   // nobody was paid
    expect(sql(`select current_cycle from groups where id='${w.g}'`)).toBe("1");   // the cycle did not move
    expect(bal(w.pool)).toBe(PAYOUT);                                     // the money is still in the pool
    const delayedTo = evTo(w, "payout_delayed");
    expect(delayedTo.length, "a delay notice was emitted").toBeGreaterThan(0);
    expect(delayedTo.every(x => x === w.users[0]), "the notice goes to the removed member").toBe(true);
    expect(delayedTo.includes(w.users[1]) || delayedTo.includes(w.users[2]), "the remaining members are NOT told").toBe(false);
  });
});

d("FI-046: a recovered miss still counts against payout order", () => {
  it("R2 DEFECT: a member who missed once and RECOVERED loses their scheduled turn to a later member; a member with a clean record keeps it", async () => {
    const clean = world(); h.earlyAllowed = true;
    await run(clean); expect(payouts(clean)).toEqual([`${clean.users[0]}|success`]);          // control: a clean scheduled recipient is paid in their own turn

    const w = world(); h.earlyAllowed = true;
    // the member missed cycle 0 of a previous round and later paid: the row is 'recovered' and the miss is history, but the lifetime counter stays at 1
    setMember(w, 0, `total_contributions_missed=1, total_contributions_made=3, consecutive_missed_cycles=0`);
    sql(`insert into group_cycle_contributions (group_id, cycle_number, member_id, user_id, status, paid_at) values ('${w.g}', 0, '${w.mids[0]}', '${w.users[0]}', 'recovered', now() - interval '20 days')`);
    await run(w);
    const p = payouts(w);
    expect(p, "the recovered member was passed over").not.toContain(`${w.users[0]}|success`);
    expect(p).toHaveLength(1);                                                                  // someone else was paid in their turn
    expect(sql(`select count(*) from group_cycle_contributions where member_id='${w.mids[0]}' and status='missed'`)).toBe("0");   // there is no unrecovered miss
  });
});

d("FI-047: a miss that was not the member's fault", () => {
  const twoMissCycles = (w: World) => {
    // the member (index 1) pays nothing for cycles 1 and 2 although the platform could not take their payment: rows pending, grace past
    sql(`delete from group_cycle_contributions where member_id='${w.mids[1]}'`);
    sql(`insert into group_cycle_contributions (group_id, cycle_number, member_id, user_id, status) values ('${w.g}', 1, '${w.mids[1]}', '${w.users[1]}', 'pending')`);
  };
  const missCycle = async (w: World, cycle: number) => {
    sql(`update groups set current_cycle=${cycle} where id='${w.g}'`);
    sql(`update group_cycles set grace_ends_at = now() - interval '2 days', status='collecting' where group_id='${w.g}' and cycle_number=${cycle}`);
    if (cycle > 1) sql(`insert into group_cycle_contributions (group_id, cycle_number, member_id, user_id, status) values ('${w.g}', ${cycle}, '${w.mids[1]}', '${w.users[1]}', 'pending') on conflict do nothing`);
    await runMissedContributionDetection({ groupIds: [w.g] });
  };

  it("R3a DEFECT: with the shipped defaults an exemption recorded for the first miss changes NOTHING: the second consecutive miss removes the member; no application code records an exemption and the job has no maintenance or freeze check", async () => {
    delete process.env.OBLIGATION_RESOLVER_REMOVAL;
    const w = world(); twoMissCycles(w);
    await missCycle(w, 1);
    const ob1 = first(`select id from group_cycle_contributions where member_id='${w.mids[1]}' and cycle_number=1`);
    expect(sql(`select status from group_cycle_contributions where id='${ob1}'`)).toBe("missed");
    const ex = await recordObligationExemption({ obligationId: ob1, cause: "platform_failure", note: "the platform refused the payment (test)", recordedBy: w.users[0] });
    expect(ex.ok, JSON.stringify(ex)).toBe(true);
    await missCycle(w, 2);
    expect(sql(`select status from group_members where id='${w.mids[1]}'`)).toBe("removed");   // removed although cycle 1 is excused
    expect(sql(`select consecutive_missed_cycles from group_members where id='${w.mids[1]}'`)).toBe("2");
  });

  it("R3b the mechanism exists but is OFF: with the evidence resolver for removal switched on, the same excused first miss means the second miss is NOT a streak of two and the member stays", async () => {
    process.env.OBLIGATION_RESOLVER_REMOVAL = "true";
    try {
      const w = world(); twoMissCycles(w);
      await missCycle(w, 1);
      const ob1 = first(`select id from group_cycle_contributions where member_id='${w.mids[1]}' and cycle_number=1`);
      await recordObligationExemption({ obligationId: ob1, cause: "platform_failure", note: "the platform refused the payment (test)", recordedBy: w.users[0] });
      await missCycle(w, 2);
      expect(sql(`select status from group_members where id='${w.mids[1]}'`)).toBe("active");
    } finally { delete process.env.OBLIGATION_RESOLVER_REMOVAL; }
  });
});

d("FI-048: removing non-leaders at the same moment", () => {
  const counts = (w: World) => sql(`select current_member_count || '|' || coalesce(total_defaults,0) from groups where id='${w.g}'`).split("|").map(Number);
  it.skipIf(ATOMIC_REMOVAL)("R4a the SAME member removed by three overlapping runs: the group counts happen to be right (absolute writes), but the removal is announced more than once", async () => {
    const w = world(); h.events.length = 0;
    await Promise.all([1, 2, 3].map(() => removeDefaultingMember({ groupId: w.g, memberId: w.mids[2], reason: "p5 concurrency test" })));
    expect(sql(`select status from group_members where id='${w.mids[2]}'`)).toBe("removed");
    expect(counts(w)).toEqual([2, 1]);
    const announced = h.events.filter(e => e.eventType === "member_removed" && e.payload?.groupId === w.g && e.payload?.isRemovedMember).length;
    expect(announced, "the removed member was notified once per overlapping call").toBeGreaterThan(1);
  });

  it.skipIf(ATOMIC_REMOVAL)("R4b DEFECT: two DIFFERENT members removed at the same moment: the member count and default count are read, incremented in memory and written back, so one update is lost (correct: count 1 and 2 defaults); repeated attempts because the race is timing dependent", async () => {
    const wrong: string[] = [];
    for (let n = 0; n < 6; n++) {
      const w = world();
      await Promise.all([removeDefaultingMember({ groupId: w.g, memberId: w.mids[1], reason: "p5 concurrency test" }), removeDefaultingMember({ groupId: w.g, memberId: w.mids[2], reason: "p5 concurrency test" })]);
      const [c, t] = counts(w);
      const realActive = Number(sql(`select count(*) from group_members where group_id='${w.g}' and status='active'`));
      expect(realActive).toBe(1);
      if (c !== 1 || t !== 2) wrong.push(`count=${c} defaults=${t}`);
    }
    console.log("[P5-R4b] wrong group counts in " + wrong.length + " of 6 attempts: " + wrong.join("; "));
    expect(wrong.length, "at least one lost update across the attempts (documents the defect)").toBeGreaterThan(0);
  });
});
