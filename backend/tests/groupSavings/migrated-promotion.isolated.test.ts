import { describe, it, expect, vi, beforeEach } from "vitest";

// These tests exercise the Emergency Fund ENABLED payout path (97% net contributions, shortfall cover, debt). The V1 default (off) is tested in v1-emergency-fund-scope.
vi.hoisted(() => { process.env.EMERGENCY_FUND_ENABLED = "true"; });

// Promotion-on-default must not reshuffle a migrated group's initial rotation, and must keep working for ordinary
// groups. ISOLATED: the REAL payout engine, payout ranking and cycle logic over the in-memory database and fake
// ledger (tests/helpers/fakeMoney.ts). Only eligibility (enforceRules) and side-effect services are stubbed, so the
// swap itself is real. Same-group renewal is not built yet, so a migrated group has only its initial rotation.

vi.mock("../../src/lib/supabase", async () => ({ supabase: (await import("../helpers/fakeMoney")).fakeSupabase }));
vi.mock("../../src/lib/ledger", async () => ({ ...(await import("../helpers/fakeMoney")).fakeLedger }));
vi.mock("../../src/lib/events", () => ({ emitEvent: async () => ({ id: "evt" }) }));
vi.mock("../../src/lib/signals", () => ({ emitSignal: async () => undefined, RULES: new Proxy({}, { get: (_t, k) => String(k) }) }));
vi.mock("../../src/lib/outcomes", () => ({ recordOutcome: async () => undefined }));
vi.mock("../../src/lib/rules", () => ({ enforceRules: async () => ({ allowed: true }), rankPayoutOrder: async () => [] }));
vi.mock("../../src/lib/treasury", () => ({ triggerLiquidityEvent: () => undefined }));
vi.mock("../../src/lib/groupHealth", () => ({ triggerGroupHealth: async () => undefined }));
vi.mock("../../src/lib/groupBehavior", () => ({ triggerGroupBehavior: async () => undefined }));
vi.mock("../../src/lib/groupMembership", () => ({ removeDefaultingMember: async () => undefined }));
vi.mock("../../src/lib/emergencyFundDebt", () => ({ reconcileEmergencyFundDebtsForCycle: async () => undefined, getOutstandingDebtsForMemberInGroup: async () => [] }));
vi.mock("../../src/lib/referrals", () => ({ creditReferralRewardIfEligible: async () => undefined }));
vi.mock("../../src/lib/trust", () => ({ scoreToBand: () => "trusted" }));

import { runAutomaticGroupPayouts } from "../../src/lib/payoutEngine";
import { db, resetAll, faults } from "../helpers/fakeMoney";
import { drawKey, payoutDrawSeed } from "../../src/lib/payoutDraw";

const DAY = 24 * 60 * 60 * 1000;
const T = (n: string): any[] => ((db as any)[n] ??= []);

function seed(migrated: boolean) {
  resetAll();
  for (const t of ["groups", "group_members", "group_cycles", "group_cycle_contributions", "group_milestones", "trust_engine", "group_behavior_metrics"]) (db as any)[t] = [];
  db.accounts.push({ id: "pool-g1", owner_id: "g1", owner_type: "group", account_type: "group_pool", account_status: "active", account_number: "P1", balance: 100_000 });
  db.accounts.push({ id: "ef-g1", owner_id: "g1", owner_type: "group", account_type: "group_emergency_fund", account_status: "active", account_number: "E1", balance: 0 });
  for (const u of ["u1", "u2", "u3"]) db.accounts.push({ id: `w-${u}`, owner_id: u, owner_type: "user", account_type: "user_main", account_status: "active", account_number: `W${u}`, balance: 0 });
  T("groups").push({ id: "g1", name: "Ajo", status: "active", contribution_amount: 1000, current_cycle: 1, current_member_count: 3, total_cycles_planned: 3, total_payouts_completed: 0, migration_checkpoint_id: migrated ? "cp1" : null });
  // u1 is scheduled first and has defaulted (a missed contribution); u2 then u3 follow, both unpaid and eligible.
  ["u1", "u2", "u3"].forEach((u, i) => T("group_members").push({ id: `m-${u}`, group_id: "g1", user_id: u, status: "active", role: "member", payout_collected: false, total_contributions_made: 0, consecutive_on_time: 0, total_contributions_missed: u === "u1" ? 1 : 0, joined_at: new Date(Date.UTC(2026, 0, 1 + i)).toISOString() }));
  ["u1", "u2", "u3"].forEach((u, i) => {
    const due = new Date(Date.now() + (i - 5) * DAY);
    T("group_cycles").push({ id: `c${i + 1}`, group_id: "g1", cycle_number: i + 1, due_date: due.toISOString(), grace_ends_at: new Date(due.getTime() + 3 * DAY).toISOString(), payout_recipient_user_id: u, payout_position: i + 1, status: i === 0 ? "collecting" : "pending" });
  });
}
const cycle = (n: number) => T("group_cycles").find(c => c.cycle_number === n);
const payout = () => db.transactions.find(t => t.transaction_type === "payout");

beforeEach(() => { vi.spyOn(console, "warn").mockImplementation(() => undefined); vi.spyOn(console, "error").mockImplementation(() => undefined); });

describe("promotion-on-default", () => {
  // Of the two equally-ranked later members, the reproducible draw (not who joined first) decides who is promoted.
  const drawWinner = () => ["u2", "u3"].sort((a, b) => { const ka = drawKey(payoutDrawSeed("g1", 1), a); const kb = drawKey(payoutDrawSeed("g1", 1), b); return ka[0] - kb[0] || ka[1] - kb[1]; })[0];

  it("control: in an ordinary group a defaulting recipient's slot is taken by the best eligible later member (tied candidates: the draw decides)", async () => {
    seed(false);
    await runAutomaticGroupPayouts({ groupIds: ["g1"] });
    const winner = drawWinner(); const other = winner === "u2" ? "u3" : "u2";
    expect(payout()?.metadata.recipient_user_id).toBe(winner);
    expect(cycle(1).payout_recipient_user_id).toBe(winner);
    expect([cycle(2).payout_recipient_user_id, cycle(3).payout_recipient_user_id].sort()).toEqual(["u1", other].sort());   // the defaulter moved back; nobody else changed
  });

  it("after a swap each member's own payout position still matches the schedule row they hold (the position travels with the person)", async () => {
    seed(false);
    T("group_members").forEach((m, i) => { m.payout_position = i + 1; });
    await runAutomaticGroupPayouts({ groupIds: ["g1"] });
    const winner = drawWinner();
    expect(cycle(1).payout_recipient_user_id).toBe(winner);
    for (const c of T("group_cycles")) expect(T("group_members").find(m => m.user_id === c.payout_recipient_user_id).payout_position).toBe(c.payout_position);
    expect(T("group_members").map(m => [m.user_id, m.payout_position])).toEqual([["u1", 1], ["u2", 2], ["u3", 3]]);   // member fields untouched
  });

  it("a swap that fails part-way is undone completely: nobody is paid against a half-swapped schedule, and a retry works", async () => {
    seed(false);
    const holders = () => T("group_cycles").map(c => [c.cycle_number, c.payout_recipient_user_id, c.payout_position]);
    const before = JSON.stringify(holders());
    faults.failUpdate = { table: "group_cycles", nth: 2, seen: 0 };               // the second schedule write fails
    const run = await runAutomaticGroupPayouts({ groupIds: ["g1"] });
    faults.failUpdate = null;
    expect(run.errors.join()).toMatch(/Slot swap failed and was undone/);
    expect(payout()).toBeUndefined();                                             // no payout was made
    expect(JSON.stringify(holders())).toBe(before);                               // the first write was undone
    await runAutomaticGroupPayouts({ groupIds: ["g1"] });                         // the next run swaps cleanly and pays
    expect(payout()?.metadata.recipient_user_id).toBe(drawWinner());
  });

  it("a slot that changed while the swap was being made is detected and nothing is overwritten", async () => {
    seed(false);
    T("group_members").forEach((m, i) => { m.payout_position = i + 1; });
    const { promoteEarlyPayoutCandidate } = await import("../../src/lib/payoutEngine");
    await expect(promoteEarlyPayoutCandidate({
      currentCycleRowId: "c1", currentCyclePosition: 1, defaultingUserId: "someone-else",      // c1 is not held by this user
      candidate: { userId: "u2", memberId: "m-u2", cycleRowId: "c2", cycleNumber: 2, payoutPosition: 2 },
    })).rejects.toThrow(/Slot swap failed and was undone/);
    expect(T("group_cycles").map(c => c.payout_recipient_user_id)).toEqual(["u1", "u2", "u3"]);
  });

  it("who is promoted does not depend on who joined first", async () => {
    seed(false);
    T("group_members").forEach((m, i) => { m.joined_at = new Date(Date.UTC(2026, 0, 10 - i)).toISOString(); });   // joining order reversed
    await runAutomaticGroupPayouts({ groupIds: ["g1"] });
    expect(payout()?.metadata.recipient_user_id).toBe(drawWinner());
  });

  it("a migrated group's initial rotation is never reshuffled: the scheduled recipient is paid and every slot is unchanged", async () => {
    seed(true);
    await runAutomaticGroupPayouts({ groupIds: ["g1"] });
    expect(payout()?.metadata.recipient_user_id).toBe("u1");
    expect([1, 2, 3].map(n => cycle(n).payout_recipient_user_id)).toEqual(["u1", "u2", "u3"]);
    expect([1, 2, 3].map(n => cycle(n).payout_position)).toEqual([1, 2, 3]);
    expect(payout()?.metadata.originalScheduledUserId).toBeUndefined();
  });
});
