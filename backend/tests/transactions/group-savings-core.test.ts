import { describe, it, expect, vi, beforeEach, beforeAll, afterAll } from "vitest";
import express from "express";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";

// W58: this file tests the Emergency Fund behaviour (3% skim, shortfall cover, debt). The Emergency Fund is NOT part of V1 and is OFF by default (founder decision, 14 December 2026), so the switch is set ON here for the tests that are about it. The V1 (switch off) behaviour is covered by tests/groupSavings/v1-emergency-fund-scope and contribute-route.
vi.hoisted(() => { process.env.EMERGENCY_FUND_ENABLED = "true"; });

// Focused regression check of the money-critical Group Savings journeys: contributions, payouts, the payout
// schedule, and the failure / retry / concurrency loopholes around them. It mounts the REAL /groups router, the REAL
// payout engine and the REAL cycle logic over an in-memory database and ledger (see helpers/fakeMoney.ts), so nothing
// touches the network or the live project. The ledger functions' own arithmetic is covered by
// ledger-rpc.isolated.test.ts. Tests named KNOWN GAP use it.fails: they assert the behaviour we WANT.

vi.mock("../../src/lib/supabase", async () => ({ supabase: (await import("../helpers/fakeMoney")).fakeSupabase }));
vi.mock("../../src/lib/ledger", async () => ({ ...(await import("../helpers/fakeMoney")).fakeLedger }));
vi.mock("../../src/lib/events", async () => {
  const m = await import("../helpers/fakeMoney");
  return { emitEvent: async (e: Record<string, unknown>) => {
    m.events.push(e);
    const id = `evt-${m.events.length}`;
    ((m.db as any).events ??= []).push({ id, event_type: e.eventType, aggregate_id: e.aggregateId, payload: e.payload }); // the table the real dedup queries read
    return { id };
  } };
});
vi.mock("../../src/lib/signals", () => ({ emitSignal: async () => undefined, RULES: new Proxy({}, { get: (_t, k) => String(k) }) }));
vi.mock("../../src/lib/outcomes", () => ({ recordOutcome: async () => undefined }));
vi.mock("../../src/lib/rules", () => ({ enforceRules: async () => ({ allowed: true }), rankPayoutOrder: async () => [] }));
vi.mock("../../src/lib/fees", () => ({ calculateFee: async () => ({ feeAmount: 100, ruleId: "rule-contribution" }) }));
vi.mock("../../src/lib/platformAccounts", () => ({ getChiubaOperatingAccount: async () => ({ id: "acct-operating" }) }));
vi.mock("../../src/lib/treasury", () => ({ triggerLiquidityEvent: () => undefined }));
vi.mock("../../src/lib/groupHealth", () => ({ triggerGroupHealth: async () => undefined }));
vi.mock("../../src/lib/groupBehavior", () => ({ triggerGroupBehavior: async () => undefined }));
vi.mock("../../src/lib/groupMembership", async () => { const m = await import("../helpers/fakeMoney"); return { removeDefaultingMember: async (p: Record<string, unknown>) => { (m.events as any).removed = [...((m.events as any).removed ?? []), p]; } }; });
vi.mock("../../src/lib/emergencyFundDebt", () => ({ reconcileEmergencyFundDebtsForCycle: async () => undefined, getOutstandingDebtsForMemberInGroup: async () => [], voluntarilyRepayDebt: async () => ({ ok: true }) }));
vi.mock("../../src/lib/referrals", () => ({ creditReferralRewardIfEligible: async () => undefined }));
vi.mock("../../src/lib/trust", () => ({ scoreToBand: () => "known" }));
vi.mock("../../src/lib/payoutRanking", () => ({ rankByCriteria: () => [], payoutRankCriteria: () => ({}) }));
vi.mock("../../src/lib/groupReputation", () => ({ computeGroupReputation: async () => ({}) }));
vi.mock("../../src/lib/groupMigration", () => ({ getOwnClaim: async () => null, confirmOwnClaim: async () => ({}), disputeOwnClaim: async () => ({}) }));
vi.mock("../../src/lib/codes", () => ({ generateUniqueCode: async () => "CODE" }));
vi.mock("../../src/middleware/auth", () => ({ authMiddleware: (req: any, _res: any, next: any) => { req.userId = req.headers["x-user"]; next(); } }));
vi.mock("../../src/middleware/maintenanceGate", () => ({ blockDuringMaintenance: (_q: any, _s: any, n: any) => n() }));
vi.mock("../../src/middleware/requireBoundDevice", () => ({ requireBoundDevice: (_q: any, _s: any, n: any) => n() }));
vi.mock("../../src/middleware/requireDeviceSignature", () => ({ requireDeviceSignature: (_q: any, _s: any, n: any) => n() }));
vi.mock("../../src/middleware/requireRecentPin", () => ({ requireRecentPin: (_q: any, _s: any, n: any) => n() }));   // the PIN age gate has its own tests (tests/security/recent-pin)
vi.mock("../../src/middleware/requirePinVerified", () => ({ requirePinVerified: (_q: any, _s: any, n: any) => n() }));   // the account-PIN gate has its own tests (tests/auth/pin-routes); these tests are about the money rules
vi.mock("../../src/middleware/requireTransactionAuthorisation", () => ({ requireTransactionAuthorisation: () => (_q: any, _s: any, n: any) => n() }));   // payment authorisation has its own tests; these tests are about the money rules
vi.mock("../../src/middleware/groupInvitationGate", () => ({ blockIfInvitationsDisabled: (_q: any, _s: any, n: any) => n() }));
vi.mock("../../src/middleware/paidEarlyAccessGate", () => ({ blockIfPaidEarlyAccessDisabled: (_q: any, _s: any, n: any) => n() }));
vi.mock("../../src/middleware/rateLimiter", () => ({ earlyAccessLimiter: (_q: any, _s: any, n: any) => n() }));

import groupRoutes from "../../src/routes/groups";
import { executeGroupPayout, runAutomaticGroupPayouts } from "../../src/lib/payoutEngine";
import { runMissedContributionDetection, computeCycleDueDate, computeGraceEndsAt, generateCycleSchedule } from "../../src/lib/groupCycles";
import { emitEvent } from "../../src/lib/events";
import { db, events, faults, resetAll, balanceOf, entriesFor, txById, eventsOfType } from "../helpers/fakeMoney";

let server: Server; let base: string;
beforeAll(async () => {
  const app = express(); app.use(express.json()); app.use("/groups", groupRoutes);
  await new Promise<void>(r => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => { await new Promise(r => server.close(r)); });

const DAY = 24 * 60 * 60 * 1000;
const CONTRIB = 1000, FEE = 100, EF_SHARE = 30, POOL_SHARE = 970;
const USERS = ["u1", "u2", "u3"];

/** A 3-member active group, 3 cycles (u1, u2, u3 in that order), cycle 1 due `dueInDays` from now. */
function seedGroup(opts: { dueInDays?: number; walletBalance?: number } = {}) {
  const due = Date.now() + (opts.dueInDays ?? 1) * DAY;
  for (const u of USERS) db.accounts.push({ id: `w-${u}`, owner_id: u, owner_type: "user", account_type: "user_main", account_status: "active", account_number: `W${u}`, balance: opts.walletBalance ?? 10_000 });
  db.accounts.push({ id: "acct-operating", owner_id: null, owner_type: "system", account_type: "chiuba_operating", account_status: "active", account_number: "OP", balance: 0 });
  db.accounts.push({ id: "pool-g1", owner_id: "g1", owner_type: "group", account_type: "group_pool", account_status: "active", account_number: "P1", balance: 0 });
  db.accounts.push({ id: "ef-g1", owner_id: "g1", owner_type: "group", account_type: "group_emergency_fund", account_status: "active", account_number: "E1", balance: 0 });
  (db as any).groups = [{ id: "g1", name: "Market Women", status: "active", contribution_amount: CONTRIB, current_cycle: 1, current_member_count: 3, total_cycles_planned: 3, total_contributions_made: 0, total_contributions_missed: 0, total_payouts_completed: 0 }];
  (db as any).group_members = USERS.map((u, i) => ({ id: `m-${u}`, group_id: "g1", user_id: u, status: "active", role: i === 0 ? "leader" : "member", payout_collected: false, total_contributions_made: 0, total_amount_contributed: 0, consecutive_on_time: 0, consecutive_missed_cycles: 0, total_contributions_missed: 0, emergency_fund_contributed: 0 }));
  (db as any).group_cycles = USERS.map((u, i) => {
    const d = new Date(due + i * 7 * DAY);
    return { id: `c${i + 1}`, group_id: "g1", cycle_number: i + 1, due_date: d.toISOString(), grace_ends_at: new Date(d.getTime() + 3 * DAY).toISOString(), payout_recipient_user_id: u, payout_position: i + 1, status: i === 0 ? "collecting" : "pending" };
  });
  (db as any).group_cycle_contributions = USERS.map(u => ({ id: `cc-1-${u}`, group_id: "g1", cycle_number: 1, member_id: `m-${u}`, user_id: u, status: "pending", transaction_id: null }));
}
const rows = (t: string): any[] => (db as any)[t] ?? [];
const contrib = (user: string, key?: string, amount = CONTRIB) =>
  fetch(`${base}/groups/contribute`, { method: "POST", headers: { "content-type": "application/json", "x-user": user }, body: JSON.stringify({ groupId: "g1", amount, ...(key ? { idempotencyKey: key } : {}) }) });
const totalMoney = () => db.accounts.reduce((s, a) => s + a.balance, 0);
const contribTxs = () => db.transactions.filter(t => t.transaction_type === "contribution");
const payoutTxs = () => db.transactions.filter(t => t.transaction_type === "payout");
const cycleRow = (n: number) => rows("group_cycles").find(c => c.cycle_number === n);
const ccRow = (u: string, n = 1) => rows("group_cycle_contributions").find(c => c.user_id === u && c.cycle_number === n);
const member = (u: string) => rows("group_members").find(m => m.user_id === u);
const group = () => rows("groups")[0];
/** Move the clock for a cycle: its grace period ended `daysAgo` days ago. */
const endGrace = (n: number, daysAgo = 1) => { const c = cycleRow(n); c.due_date = new Date(Date.now() - (daysAgo + 3) * DAY).toISOString(); c.grace_ends_at = new Date(Date.now() - daysAgo * DAY).toISOString(); };

beforeEach(() => {
  resetAll();
  for (const t of ["groups", "group_members", "group_cycles", "group_cycle_contributions", "group_milestones"]) (db as any)[t] = [];
  delete (events as any).removed;
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

describe("1. contributions are recorded exactly once and reflected in the ledger", () => {
  it("one contribution: wallet -(1000 + 100 fee), pool +970, Emergency Fund +30, fee to the operating account, nothing created or lost", async () => {
    seedGroup(); const before = totalMoney();
    const res = await contrib("u1", "c-1");
    expect(res.status).toBe(201);
    expect(balanceOf("w-u1")).toBe(10_000 - CONTRIB - FEE);
    expect(balanceOf("pool-g1")).toBe(POOL_SHARE);
    expect(balanceOf("ef-g1")).toBe(EF_SHARE);
    expect(balanceOf("acct-operating")).toBe(FEE);
    expect(totalMoney()).toBe(before);                                  // conserved across wallet + pool + EF + operating
    const tx = contribTxs();
    expect(tx).toHaveLength(1);
    expect(tx[0]).toMatchObject({ status: "success", total_amount: CONTRIB, initiated_by: "u1" });
    expect(entriesFor(tx[0].id)).toHaveLength(3);                        // debit member, credit pool, credit EF
    expect(db.transactions.filter(t => t.transaction_type === "fee")).toHaveLength(1);
    expect(ccRow("u1")).toMatchObject({ transaction_id: tx[0].id });
    expect(["paid_early", "paid_on_time"]).toContain(ccRow("u1").status);
    expect(member("u1")).toMatchObject({ total_contributions_made: 1, total_amount_contributed: CONTRIB, emergency_fund_contributed: EF_SHARE });
    expect(group().total_contributions_made).toBe(1);
  });

  it("repeating the request (same idempotency key) takes the money once", async () => {
    seedGroup();
    expect((await contrib("u1", "dup")).status).toBe(201);
    const again = await contrib("u1", "dup");
    expect(again.status).toBe(200);
    expect(await again.json()).toMatchObject({ idempotentReplay: true, success: true });
    expect(balanceOf("w-u1")).toBe(10_000 - CONTRIB - FEE);
    expect(contribTxs()).toHaveLength(1);
  });

  it("a genuinely new second request for an already-paid cycle is refused (never turned into an advance payment)", async () => {
    seedGroup();
    await contrib("u1", "first");
    const second = await contrib("u1", "second");
    expect(second.status).toBe(409);
    expect(await second.json()).toMatchObject({ alreadyContributed: true });
    expect(balanceOf("w-u1")).toBe(10_000 - CONTRIB - FEE);
    expect(contribTxs()).toHaveLength(1);
  });

  it("two simultaneous requests for the same cycle (different keys): exactly one is taken", async () => {
    seedGroup();
    const [a, b] = await Promise.all([contrib("u1", "race-a"), contrib("u1", "race-b")]);
    expect([a.status, b.status].sort()).toEqual([201, 409]);
    expect(balanceOf("w-u1")).toBe(10_000 - CONTRIB - FEE);
    expect(contribTxs().filter(t => t.status === "success")).toHaveLength(1);
    expect(balanceOf("pool-g1")).toBe(POOL_SHARE);
  });

  it("five simultaneous requests with the SAME key: exactly one is taken", async () => {
    seedGroup();
    await Promise.all([1, 2, 3, 4, 5].map(() => contrib("u2", "same")));
    expect(balanceOf("w-u2")).toBe(10_000 - CONTRIB - FEE);
    expect(contribTxs().filter(t => t.status === "success")).toHaveLength(1);
  });

  it("three different members contributing at once are all taken, each once, and the pool reflects exactly their sum", async () => {
    seedGroup(); const before = totalMoney();
    await Promise.all(USERS.map(u => contrib(u, `k-${u}`)));
    expect(balanceOf("pool-g1")).toBe(POOL_SHARE * 3);
    expect(balanceOf("ef-g1")).toBe(EF_SHARE * 3);
    expect(contribTxs().filter(t => t.status === "success")).toHaveLength(3);
    expect(totalMoney()).toBe(before);
  });

  it("the ledger failing mid-contribution: nothing moves, the transaction is recorded as failed, the claim is released, and a retry is taken exactly once", async () => {
    seedGroup(); const before = totalMoney();
    faults.ledger.split = 1; faults.ledgerDbCode = "P0001";             // the DATABASE refuses (a confirmed failure). An uncoded throw is a lost answer = UNKNOWN: see contribute-route / money-outcome tests
    const failed = await contrib("u1", "will-fail");
    expect(failed.status).toBe(500);
    expect(balanceOf("w-u1")).toBe(10_000);
    expect(totalMoney()).toBe(before);
    expect(contribTxs()).toHaveLength(1);
    expect(contribTxs()[0].status).toBe("failed");
    expect(ccRow("u1").transaction_id).toBeNull();                       // the member is not locked out
    expect(eventsOfType("contribution_failed")).toHaveLength(1);
    expect(db.transactions.filter(t => t.transaction_type === "fee")).toHaveLength(0); // no fee for a failed contribution
    const retry = await contrib("u1", "retry-ok");
    expect(retry.status).toBe(201);
    expect(contribTxs().filter(t => t.status === "success")).toHaveLength(1);
    expect(balanceOf("w-u1")).toBe(10_000 - CONTRIB - FEE);
    expect(totalMoney()).toBe(before);
  });

  it("rejects: wrong amount, a non-member, an inactive group, and insufficient funds (no transaction, no money)", async () => {
    seedGroup();
    db.accounts.find(a => a.id === "w-u3")!.balance = 500;
    const before = totalMoney();
    expect((await contrib("u1", "w", 999)).status).toBe(400);
    expect((await contrib("stranger", "s")).status).toBe(403);          // not a member -> refused before any money
    expect((await contrib("u3", "poor")).status).toBe(400);
    group().status = "paused";
    expect((await contrib("u1", "inactive")).status).toBe(400);
    expect(contribTxs()).toHaveLength(0);
    expect(totalMoney()).toBe(before);
  });

  it("timing is classified against the real due date: before it -> early; after it -> late", async () => {
    seedGroup({ dueInDays: 5 });
    await contrib("u1", "early");
    expect(ccRow("u1").status).toBe("paid_early");
    endGrace(1, 0); cycleRow(1).due_date = new Date(Date.now() - 2 * DAY).toISOString();
    await contrib("u2", "late");
    expect(ccRow("u2").status).toBe("paid_late");
  });
});

describe("2 and 3. payouts: the right member, the right amount, exactly once, on the configured schedule", () => {
  async function allContribute() { for (const u of USERS) await contrib(u, `k-${u}-${Math.random()}`); }

  it("not paid while the cycle's grace period is still running", async () => {
    seedGroup(); await allContribute();
    const run = await runAutomaticGroupPayouts({ groupIds: ["g1"] });
    expect(run.executed).toBe(0);
    expect(payoutTxs()).toHaveLength(0);
    expect(balanceOf("pool-g1")).toBe(POOL_SHARE * 3);
  });

  it("after the grace period the SCHEDULED member is paid net x members, once, and the cycle advances", async () => {
    seedGroup(); await allContribute(); endGrace(1);
    const walletBefore = balanceOf("w-u1");
    const run = await runAutomaticGroupPayouts({ groupIds: ["g1"] });
    expect(run).toMatchObject({ executed: 1, errors: [] });
    const p = payoutTxs();
    expect(p).toHaveLength(1);
    expect(p[0]).toMatchObject({ status: "success", total_amount: POOL_SHARE * 3, initiated_by: "u1" });
    expect(balanceOf("w-u1")).toBe(walletBefore + POOL_SHARE * 3);        // the scheduled recipient u1, full amount
    expect(balanceOf("w-u2")).toBe(10_000 - CONTRIB - FEE);               // nobody else was paid
    expect(balanceOf("pool-g1")).toBe(0);
    expect(entriesFor(p[0].id)).toHaveLength(2);
    expect(member("u1")).toMatchObject({ payout_collected: true, payout_amount: POOL_SHARE * 3 });
    expect(cycleRow(1).status).toBe("completed");
    expect(group()).toMatchObject({ current_cycle: 2, total_payouts_completed: 1 });
    expect(rows("group_cycle_contributions").filter(c => c.cycle_number === 2)).toHaveLength(3); // next cycle opened
  });

  it("running the payout job again, or twice at the same moment, pays nobody a second time", async () => {
    seedGroup(); await allContribute(); endGrace(1);
    await Promise.all([runAutomaticGroupPayouts({ groupIds: ["g1"] }), runAutomaticGroupPayouts({ groupIds: ["g1"] }), runAutomaticGroupPayouts({ groupIds: ["g1"] })]);
    await runAutomaticGroupPayouts({ groupIds: ["g1"] });
    expect(payoutTxs().filter(t => t.status === "success")).toHaveLength(1);
    expect(balanceOf("w-u1")).toBe(10_000 - CONTRIB - FEE + POOL_SHARE * 3);
    expect(balanceOf("pool-g1")).toBe(0);
  });

  it("a payout can only go to the member whose turn it is, and only once", async () => {
    seedGroup(); await allContribute(); endGrace(1);
    const wrong = await executeGroupPayout({ groupId: "g1", recipientUserId: "u2", idempotencyKey: "manual-u2", initiatedBy: null });
    expect(wrong).toMatchObject({ ok: false, httpStatus: 400 });
    expect(payoutTxs()).toHaveLength(0);
    member("u1").payout_collected = true;
    const again = await executeGroupPayout({ groupId: "g1", recipientUserId: "u1", idempotencyKey: "manual-u1", initiatedBy: null });
    expect(again).toMatchObject({ ok: false, httpStatus: 400 });
    expect(payoutTxs()).toHaveLength(0);
  });

  it("a short pool (one member has not paid, no Emergency Fund cover) blocks the payout, moves nothing, and pays once when the member catches up", async () => {
    seedGroup(); await contrib("u1", "a"); await contrib("u2", "b"); endGrace(1);
    const blocked = await runAutomaticGroupPayouts({ groupIds: ["g1"] });
    expect(blocked.executed).toBe(0);
    expect(payoutTxs()).toHaveLength(0);
    expect(balanceOf("pool-g1")).toBe(POOL_SHARE * 2);
    expect(eventsOfType("payout_pool_insufficient").length).toBeGreaterThan(0);
    await contrib("u3", "late");                                         // u3 pays (the cycle row was never marked missed in this scenario)
    await runAutomaticGroupPayouts({ groupIds: ["g1"] });
    expect(payoutTxs().filter(t => t.status === "success")).toHaveLength(1);
    expect(balanceOf("pool-g1")).toBe(0);
  });

  it("a FULL rotation: each member is paid exactly once, in the scheduled order, the group completes, and no money is created or lost", async () => {
    seedGroup(); const before = totalMoney();
    const order: string[] = [];
    for (let cycle = 1; cycle <= 3; cycle++) {
      if (cycle > 1) { // the next cycle's contribution rows were opened by the previous payout
        expect(rows("group_cycle_contributions").filter(c => c.cycle_number === cycle)).toHaveLength(3);
      }
      for (const u of USERS) {
        const cc = rows("group_cycle_contributions").find(c => c.user_id === u && c.cycle_number === cycle)!;
        const res = await contrib(u, `k-${u}-${cycle}`);
        expect(res.status, `${u} cycle ${cycle}`).toBe(201);
        expect(cc.transaction_id).toBeTruthy();
      }
      endGrace(cycle);
      await runAutomaticGroupPayouts({ groupIds: ["g1"] });
      const paid = payoutTxs().filter(t => t.status === "success");
      order.push(paid[paid.length - 1].initiated_by);
    }
    expect(order).toEqual(["u1", "u2", "u3"]);
    expect(payoutTxs().filter(t => t.status === "success")).toHaveLength(3);
    for (const u of USERS) expect(member(u).status).toBe("completed");
    expect(group().status).toBe("completed");
    expect(balanceOf("pool-g1")).toBe(0);
    expect(balanceOf("ef-g1")).toBe(EF_SHARE * 9);                       // 3% of every one of the 9 contributions
    expect(balanceOf("acct-operating")).toBe(FEE * 9);
    for (const u of USERS) expect(balanceOf(`w-${u}`)).toBe(10_000 - 3 * (CONTRIB + FEE) + POOL_SHARE * 3); // paid in once, out three times
    expect(totalMoney()).toBe(before);
  });
});

describe("the payout schedule", () => {
  it("due dates follow the group's frequency from activation, and the grace period is 3 days", () => {
    const start = new Date("2026-03-02T09:00:00Z");
    expect(computeCycleDueDate(start, 1, "weekly").toISOString()).toBe("2026-03-09T09:00:00.000Z");
    expect(computeCycleDueDate(start, 3, "weekly").toISOString()).toBe("2026-03-23T09:00:00.000Z");
    expect(computeCycleDueDate(start, 2, "biweekly").toISOString()).toBe("2026-03-30T09:00:00.000Z");
    expect(computeCycleDueDate(start, 5, "daily").toISOString()).toBe("2026-03-07T09:00:00.000Z");
    expect(computeCycleDueDate(start, 2, "monthly").toISOString()).toBe("2026-05-02T09:00:00.000Z");
    expect(computeGraceEndsAt(new Date("2026-03-09T09:00:00Z")).toISOString()).toBe("2026-03-12T09:00:00.000Z");
  });

  it("monthly dates stay on the same day of the month; a start on the 31st does not skip or drift a month (end-of-month clamp)", () => {
    const start = new Date("2026-01-31T09:00:00Z");
    const dates = [1, 2, 3, 4].map(n => computeCycleDueDate(start, n, "monthly").toISOString().slice(0, 10));
    // one due date in each of Feb, Mar, Apr, May, falling on the 28th / 31st / 30th / 31st
    expect(dates).toEqual(["2026-02-28", "2026-03-31", "2026-04-30", "2026-05-31"]);
  });

  it("generateCycleSchedule gives each ranked member their own cycle, in rank order, first cycle collecting", async () => {
    await generateCycleSchedule({ groupId: "g9", cycleStartedAt: new Date("2026-03-02T09:00:00Z"), frequency: "weekly", totalCyclesPlanned: 3,
      rankedOrder: [{ userId: "second", position: 2 }, { userId: "first", position: 1 }, { userId: "third", position: 3 }] });
    const cycles = rows("group_cycles").filter(c => c.group_id === "g9").sort((a, b) => a.cycle_number - b.cycle_number);
    expect(cycles.map(c => c.payout_recipient_user_id)).toEqual(["first", "second", "third"]);
    expect(cycles.map(c => c.status)).toEqual(["collecting", "pending", "pending"]);
    const dues = cycles.map(c => new Date(c.due_date).getTime());
    expect(dues[0] < dues[1] && dues[1] < dues[2]).toBe(true);
    for (const c of cycles) expect(new Date(c.grace_ends_at).getTime() - new Date(c.due_date).getTime()).toBe(3 * DAY);
  });
});

describe("4. loopholes", () => {
  it("DEFECT (fixed): a member who PAID, but whose cycle row was left 'pending' by a failed bookkeeping write, is not marked missed or removed", async () => {
    seedGroup();
    // the claim update (1st update on the table) succeeds; the 'mark paid' update (2nd) fails after the money moved
    faults.failUpdate = { table: "group_cycle_contributions", nth: [2, 3], seen: 0 };   // persistent: the write and its one retry both fail (a single transient failure is now absorbed by the retry)
    const res = await contrib("u1", "paid-but-unrecorded");
    expect(res.status).toBe(201);
    faults.failUpdate = null;
    expect(balanceOf("w-u1")).toBe(10_000 - CONTRIB - FEE);               // the money really moved
    expect(ccRow("u1").status).toBe("pending");                            // ... but the cycle row never said so
    expect(txById(ccRow("u1").transaction_id).status).toBe("success");

    endGrace(1);
    await runMissedContributionDetection({ groupIds: ["g1"] });
    expect(ccRow("u1").status).not.toBe("missed");                        // the member paid
    expect(member("u1").consecutive_missed_cycles).toBe(0);
    expect(member("u1").total_contributions_missed).toBe(0);
    expect(eventsOfType("contribution_missed").filter(e => e.aggregateId === "u1")).toHaveLength(0);
    // the genuinely unpaid members are still detected
    expect(ccRow("u2").status).toBe("missed");
    expect(ccRow("u3").status).toBe("missed");
  });

  it("an unpaid member is marked missed once, even if the detector runs repeatedly or concurrently", async () => {
    seedGroup(); endGrace(1);
    await Promise.all([runMissedContributionDetection({ groupIds: ["g1"] }), runMissedContributionDetection({ groupIds: ["g1"] })]);
    await runMissedContributionDetection({ groupIds: ["g1"] });
    expect(member("u2").consecutive_missed_cycles).toBe(1);
    expect(eventsOfType("contribution_missed").filter(e => e.aggregateId === "u2")).toHaveLength(1);
  });

  it("a payout transaction is recorded and a retry cannot pay twice when the status write after the money moved fails", async () => {
    seedGroup(); for (const u of USERS) await contrib(u, `p-${u}`); endGrace(1);
    faults.failUpdate = { table: "transactions", nth: 1, seen: 0 };        // the payout's 'success' status write fails once
    await runAutomaticGroupPayouts({ groupIds: ["g1"] });
    faults.failUpdate = null;
    await runAutomaticGroupPayouts({ groupIds: ["g1"] });
    await runAutomaticGroupPayouts({ groupIds: ["g1"] });
    expect(balanceOf("w-u1")).toBe(10_000 - CONTRIB - FEE + POOL_SHARE * 3); // paid once, never twice
    expect(db.ledger_entries.filter(e => e.transaction_id === payoutTxs()[0].id && e.entry_type === "credit")).toHaveLength(1);
  });
});

// Stuck-payout recovery. A payout is: record the transaction (pending) -> move the money (one atomic ledger call) ->
// bookkeeping (success, member collected, cycle completed, cycle advanced). The per-cycle key stops a second payout,
// but an unfinished one used to be frozen forever. It is now resumed once the earlier attempt is provably not running,
// exactly once, and never by paying again if the money already moved.
describe("stuck-payout recovery", () => {
  const RESUME_AFTER_MS = 6 * 60 * 1000; // the lease is 5 minutes
  const age = (tx: any) => { tx.updated_at = new Date(Date.now() - RESUME_AFTER_MS).toISOString(); };
  async function readyToPay() { seedGroup(); for (const u of USERS) await contrib(u, `p-${u}`); endGrace(1); }
  const u1Final = 10_000 - CONTRIB - FEE + POOL_SHARE * 3;

  it("a transient ledger failure (nothing moved): not retried while it may still be running, retried and paid exactly once afterwards", async () => {
    await readyToPay(); const before = totalMoney();
    faults.ledger.transfer = 1;
    expect((await runAutomaticGroupPayouts({ groupIds: ["g1"] })).executed).toBe(0);
    expect(balanceOf("w-u1")).toBe(10_000 - CONTRIB - FEE);                 // nothing moved: safe
    expect(payoutTxs()).toHaveLength(1);
    expect(payoutTxs()[0].status).toBe("pending");

    expect((await runAutomaticGroupPayouts({ groupIds: ["g1"] })).executed).toBe(0);   // still fresh: leave it alone
    expect(balanceOf("w-u1")).toBe(10_000 - CONTRIB - FEE);

    age(payoutTxs()[0]);
    expect(await runAutomaticGroupPayouts({ groupIds: ["g1"] })).toMatchObject({ executed: 1, errors: [] });
    expect(balanceOf("w-u1")).toBe(u1Final);                                  // paid, once
    expect(payoutTxs()).toHaveLength(1);                                      // the SAME transaction, no second one
    expect(payoutTxs()[0].status).toBe("success");
    expect(entriesFor(payoutTxs()[0].id)).toHaveLength(2);
    expect(member("u1").payout_collected).toBe(true);
    expect(cycleRow(1).status).toBe("completed");
    expect(group()).toMatchObject({ current_cycle: 2, total_payouts_completed: 1 });
    expect(eventsOfType("payout_requested")).toHaveLength(1);                 // not announced twice
    expect(totalMoney()).toBe(before);
    await runAutomaticGroupPayouts({ groupIds: ["g1"] });
    expect(balanceOf("w-u1")).toBe(u1Final);                                  // and never again
  });

  it("the ledger COMMITTED but the caller was told it failed: the next run finishes the bookkeeping and pays nobody twice", async () => {
    await readyToPay(); const before = totalMoney();
    faults.ledger.transferAfterCommit = 1;
    expect((await runAutomaticGroupPayouts({ groupIds: ["g1"] })).executed).toBe(0);
    expect(balanceOf("w-u1")).toBe(u1Final);                                  // the money really moved
    expect(payoutTxs()[0].status).toBe("pending");                            // ...but nothing was recorded
    expect(member("u1").payout_collected).toBe(false);
    expect(group().current_cycle).toBe(1);

    age(payoutTxs()[0]);
    await runAutomaticGroupPayouts({ groupIds: ["g1"] });
    expect(balanceOf("w-u1")).toBe(u1Final);                                  // NOT paid again
    expect(db.ledger_entries.filter(e => e.transaction_id === payoutTxs()[0].id)).toHaveLength(2);
    expect(payoutTxs()).toHaveLength(1);
    expect(payoutTxs()[0].status).toBe("success");
    expect(member("u1").payout_collected).toBe(true);
    expect(cycleRow(1).status).toBe("completed");
    expect(group()).toMatchObject({ current_cycle: 2, total_payouts_completed: 1 });
    expect(totalMoney()).toBe(before);
  });

  it("several runs at the same moment after the lease: exactly one resumes, one payment", async () => {
    await readyToPay();
    faults.ledger.transfer = 1;
    await runAutomaticGroupPayouts({ groupIds: ["g1"] });
    age(payoutTxs()[0]);
    await Promise.all([1, 2, 3, 4].map(() => runAutomaticGroupPayouts({ groupIds: ["g1"] })));
    expect(balanceOf("w-u1")).toBe(u1Final);
    expect(db.ledger_entries.filter(e => e.transaction_id === payoutTxs()[0].id && e.entry_type === "credit")).toHaveLength(1);
    expect(group().total_payouts_completed).toBe(1);
  });

  it("a payout that succeeded but never advanced the cycle (the scheduler used to skip it forever) is completed, without paying again", async () => {
    await readyToPay();
    faults.failUpdate = { table: "groups", nth: 2, seen: 0 };                // payout counter lands; the 'advance to next cycle' write fails
    await runAutomaticGroupPayouts({ groupIds: ["g1"] });
    faults.failUpdate = null;
    expect(balanceOf("w-u1")).toBe(u1Final);
    expect(member("u1").payout_collected).toBe(true);
    expect(group().current_cycle).toBe(1);                                    // stuck on cycle 1

    await runAutomaticGroupPayouts({ groupIds: ["g1"] });                     // fresh: a run may still be finishing
    expect(group().current_cycle).toBe(1);
    age(payoutTxs()[0]);
    await runAutomaticGroupPayouts({ groupIds: ["g1"] });
    expect(group().current_cycle).toBe(2);
    expect(rows("group_cycle_contributions").filter(c => c.cycle_number === 2)).toHaveLength(3);
    expect(balanceOf("w-u1")).toBe(u1Final);                                  // still paid exactly once
    expect(payoutTxs()).toHaveLength(1);
    expect(group().total_payouts_completed).toBe(1);                           // counted once, not twice
  });

  it("recovery never changes WHO is paid or HOW MUCH: a resumed payout still goes to the scheduled member for the same amount", async () => {
    await readyToPay();
    faults.ledger.transfer = 1;
    await runAutomaticGroupPayouts({ groupIds: ["g1"] });
    age(payoutTxs()[0]);
    await runAutomaticGroupPayouts({ groupIds: ["g1"] });
    expect(payoutTxs()[0]).toMatchObject({ initiated_by: "u1", total_amount: POOL_SHARE * 3, status: "success" });
    expect(balanceOf("w-u2")).toBe(10_000 - CONTRIB - FEE);
    expect(balanceOf("w-u3")).toBe(10_000 - CONTRIB - FEE);
  });

  it("the next cycle's payout then proceeds normally after a recovery", async () => {
    await readyToPay();
    faults.ledger.transfer = 1;
    await runAutomaticGroupPayouts({ groupIds: ["g1"] });
    age(payoutTxs()[0]);
    await runAutomaticGroupPayouts({ groupIds: ["g1"] });
    for (const u of USERS) await contrib(u, `c2-${u}`);
    endGrace(2);
    await runAutomaticGroupPayouts({ groupIds: ["g1"] });
    expect(payoutTxs().filter(t => t.status === "success").map(t => t.initiated_by)).toEqual(["u1", "u2"]);
    expect(group().current_cycle).toBe(3);
  });
});

// ── What happens when the pool is SHORT at the recipient's payout time ───────────────────────────────────────────
// Characterisation of the actual behaviour (no policy changed): the payout is all-or-nothing, never partial; a missed
// member's share may be covered from the Emergency Fund once per missed obligation; whatever is still missing holds
// the whole payout and the recipient and the leader (only) are told; it is retried on every daily run and released
// automatically once the pool is complete.
describe("a short pool at payout time", () => {
  const net = POOL_SHARE;                                   // 970 per member
  const full = net * 3;                                      // 2910
  const setLeader = (u: string) => { for (const m of rows("group_members")) m.role = m.user_id === u ? "leader" : "member"; };
  const to = (type: string) => eventsOfType(type).map(e => e.aggregateId);
  const efAccount = () => db.accounts.find(a => a.id === "ef-g1")!;

  async function twoOfThreePaid() { seedGroup(); setLeader("u3"); await contrib("u1", "a"); await contrib("u2", "b"); endGrace(1); }

  it("is HELD, never part-paid: the recipient receives nothing until the whole amount is there", async () => {
    await twoOfThreePaid(); const before = totalMoney();
    const run = await runAutomaticGroupPayouts({ groupIds: ["g1"] });
    expect(run.executed).toBe(0);
    expect(payoutTxs()).toHaveLength(0);
    expect(balanceOf("w-u1")).toBe(10_000 - CONTRIB - FEE);               // not a naira of the available 1,940
    expect(balanceOf("pool-g1")).toBe(net * 2);                            // the contributions stay safely in the pool
    expect(group().current_cycle).toBe(1);
    expect(member("u1").payout_collected).toBe(false);
    expect(totalMoney()).toBe(before);
  });

  it("the recipient AND the leader are told it is on hold; the other members are not", async () => {
    await twoOfThreePaid();
    await runAutomaticGroupPayouts({ groupIds: ["g1"] });
    expect(to("payout_pool_insufficient").sort()).toEqual(["u1", "u3"]);   // recipient u1, leader u3; u2 hears nothing
  });

  async function renderedFor(uid: string) {
    const { mapEventToNotification } = await import("../../src/lib/notificationEventMapping");
    const { NOTIFICATION_TEMPLATES } = await import("../../src/lib/notificationTemplates");
    const ev = eventsOfType("payout_pool_insufficient").find(e => e.aggregateId === uid)!;
    const mapped = (await mapEventToNotification({ id: "e1", event_type: "payout_pool_insufficient", aggregate_id: ev.aggregateId, aggregate_type: "user", payload: ev.payload, amount: null } as never)) as any;
    const vars = mapped.templateVariables as Record<string, string>;
    const text = NOTIFICATION_TEMPLATES["GS-13"].copy.replace(/\{(\w+)\}/g, (_m: string, k: string) => vars[k]);
    return { mapped, text, copy: NOTIFICATION_TEMPLATES["GS-13"] };
  }

  it("the alert states the exact shortfall, does not claim the group was told, and promises no date", async () => {
    await twoOfThreePaid();
    await runAutomaticGroupPayouts({ groupIds: ["g1"] });
    const { mapped, text, copy } = await renderedFor("u1");
    expect(mapped).toMatchObject({ userId: "u1", canonicalEventId: "GS-13" });
    expect(eventsOfType("payout_pool_insufficient").find(e => e.aggregateId === "u1")!.payload.shortfall).toBe(net);   // 2,910 needed - 1,940 held
    expect(text).toContain("the pool is ₦970 short");
    expect(text).toMatch(/on hold/);
    expect(text).toMatch(/goes out automatically once the pool is fully funded/);
    expect(copy.copy).not.toMatch(/rest of the group|group.s been notified/);          // the old, inaccurate sentence is gone
    expect(text).not.toMatch(/\{|undefined|NaN/);
    expect(Object.keys(mapped.templateVariables).sort()).toEqual(["group_name", "shortfall_note"].sort());
    expect(copy.variables.sort()).toEqual(["group_name", "shortfall_note"].sort());
  });

  it("the shortfall is measured AFTER Emergency Fund cover", async () => {
    await twoOfThreePaid();
    efAccount().balance = 100;
    await runMissedContributionDetection({ groupIds: ["g1"] });
    await runAutomaticGroupPayouts({ groupIds: ["g1"] });
    expect(eventsOfType("payout_pool_insufficient").find(e => e.aggregateId === "u1")!.payload.shortfall).toBe(net - 100);
  });

  it("an event without a shortfall (older events) still renders a sensible message", async () => {
    const { mapEventToNotification } = await import("../../src/lib/notificationEventMapping");
    const mapped = (await mapEventToNotification({ id: "e2", event_type: "payout_pool_insufficient", aggregate_id: "u1", aggregate_type: "user", payload: { groupName: "G" }, amount: null } as never)) as any;
    expect(mapped.templateVariables).toEqual({ group_name: "G", shortfall_note: "the pool is not fully funded yet" });
  });

  it("only the recipient and the leader are alerted, and only ONCE for this cycle however many daily runs happen", async () => {
    await twoOfThreePaid();
    for (let i = 0; i < 4; i++) await runAutomaticGroupPayouts({ groupIds: ["g1"] });
    expect(to("payout_pool_insufficient").sort()).toEqual(["u1", "u3"]);           // one each; u2 hears nothing
    expect(payoutTxs()).toHaveLength(0);                                             // retried every run, still held, nothing paid
  });

  it("when the recipient is also the leader, they get one alert, not two", async () => {
    await twoOfThreePaid(); setLeader("u1");
    for (let i = 0; i < 2; i++) await runAutomaticGroupPayouts({ groupIds: ["g1"] });
    expect(to("payout_pool_insufficient")).toEqual(["u1"]);
  });

  it("an alert from a different cycle or group does not suppress this cycle's alert", async () => {
    await twoOfThreePaid();
    for (const payload of [{ groupId: "g1", cycle: 99 }, { groupId: "other", cycle: 1 }])
      for (const uid of ["u1", "u3"]) await emitEvent({ eventType: "payout_pool_insufficient", aggregateId: uid, aggregateType: "user", payload, source: "groups" } as never);
    const before = to("payout_pool_insufficient").length;
    await runAutomaticGroupPayouts({ groupIds: ["g1"] });
    expect(to("payout_pool_insufficient").length).toBe(before + 2);
  });

  it("the money rules are untouched by the alert logic: same amount, still all-or-nothing, released in full later", async () => {
    await twoOfThreePaid();
    for (let i = 0; i < 3; i++) await runAutomaticGroupPayouts({ groupIds: ["g1"] });
    expect(balanceOf("w-u1")).toBe(10_000 - CONTRIB - FEE);
    await contrib("u3", "late");
    await runAutomaticGroupPayouts({ groupIds: ["g1"] });
    expect(balanceOf("w-u1")).toBe(10_000 - CONTRIB - FEE + full);
    expect(eventsOfType("payout_completed")).toHaveLength(1);
  });

  it("a separate 'taking longer than expected' notice goes to the recipient once, after the payout is a day overdue", async () => {
    await twoOfThreePaid();
    endGrace(1, 2);                                                         // grace ended two days ago
    await runAutomaticGroupPayouts({ groupIds: ["g1"] });
    await runAutomaticGroupPayouts({ groupIds: ["g1"] });
    expect(to("payout_delayed")).toEqual(["u1"]);                           // once, to the recipient
  });

  it("released automatically, for the FULL amount, as soon as the pool is complete (a late payment is accepted)", async () => {
    await twoOfThreePaid();
    await runMissedContributionDetection({ groupIds: ["g1"] });             // u3 is now 'missed'
    expect(ccRow("u3").status).toBe("missed");
    await runAutomaticGroupPayouts({ groupIds: ["g1"] });
    expect(payoutTxs()).toHaveLength(0);
    expect((await contrib("u3", "late")).status).toBe(201);
    expect(ccRow("u3").status).toBe("recovered");
    await runAutomaticGroupPayouts({ groupIds: ["g1"] });
    expect(payoutTxs().filter(t => t.status === "success")).toHaveLength(1);
    expect(balanceOf("w-u1")).toBe(10_000 - CONTRIB - FEE + full);          // the whole amount, not a reduced one
    expect(eventsOfType("payout_completed")).toHaveLength(1);              // and the recipient hears when it lands
  });

  it("a missed member's share is covered from the Emergency Fund (once), then the recipient is paid the FULL amount", async () => {
    await twoOfThreePaid();
    efAccount().balance = 5000;
    await runMissedContributionDetection({ groupIds: ["g1"] });
    await runAutomaticGroupPayouts({ groupIds: ["g1"] });
    expect(payoutTxs().filter(t => t.status === "success")).toHaveLength(1);
    expect(balanceOf("w-u1")).toBe(10_000 - CONTRIB - FEE + full);
    expect(efAccount().balance).toBe(5000 - net);                           // exactly the missing share left the fund
    expect(db.transactions.filter(t => t.transaction_type === "emergency_fund_disbursement")).toHaveLength(1);
    expect(balanceOf("pool-g1")).toBe(0);
  });

  it("an Emergency Fund too small to cover the gap still moves what it has into the pool, the payout stays held, and it is not drained again", async () => {
    await twoOfThreePaid();
    efAccount().balance = 100;
    await runMissedContributionDetection({ groupIds: ["g1"] });
    await runAutomaticGroupPayouts({ groupIds: ["g1"] });
    expect(payoutTxs()).toHaveLength(0);                                    // no partial payout
    expect(efAccount().balance).toBe(0);
    expect(balanceOf("pool-g1")).toBe(net * 2 + 100);                       // the fund's 100 now sits in the pool
    efAccount().balance = 400;                                              // the fund is topped up by later contributions
    await runAutomaticGroupPayouts({ groupIds: ["g1"] });
    expect(efAccount().balance).toBe(400);                                  // one cover event per missed obligation: not taken again
    expect(payoutTxs()).toHaveLength(0);
  });

  it("with no missed obligation to cover (members simply have not paid yet) the Emergency Fund is not touched", async () => {
    await twoOfThreePaid();
    efAccount().balance = 5000;                                             // detection has not run, so no row is 'missed'
    await runAutomaticGroupPayouts({ groupIds: ["g1"] });
    expect(efAccount().balance).toBe(5000);
    expect(payoutTxs()).toHaveLength(0);
  });

  it("OBSERVATION: if the defaulter is removed, the payout is recomputed for the smaller group, so the recipient's pot shrinks", async () => {
    await twoOfThreePaid();
    group().current_member_count = 2;                                       // what removing a defaulting member does
    member("u3").status = "removed";
    await runAutomaticGroupPayouts({ groupIds: ["g1"] });
    expect(payoutTxs().filter(t => t.status === "success")).toHaveLength(1);
    expect(balanceOf("w-u1")).toBe(10_000 - CONTRIB - FEE + net * 2);       // net x 2, not net x 3
  });
});
