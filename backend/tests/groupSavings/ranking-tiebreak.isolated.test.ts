import { describe, it, expect, vi, beforeEach } from "vitest";

// The payout tie-break. ISOLATED: the REAL rankPayoutOrder, the REAL ranking engine and the REAL draw over an
// in-memory database. Proves: the order for tied members does not depend on when they joined, accepted, were approved
// or linked, nor on the order the database returns rows; it is reproducible, total, different per rotation, and
// earned trust still outranks it. Code-path evidence only (the live ranking against real data is not exercised).

vi.mock("../../src/lib/supabase", async () => ({ supabase: (await import("../helpers/fakeMoney")).fakeSupabase }));
vi.mock("../../src/lib/riskPolicy", () => ({ evaluateRiskPolicy: async () => ({ allowed: true }) }));
vi.mock("../../src/lib/predictions", () => ({ logPrediction: () => undefined }));
vi.mock("../../src/lib/backgroundTask", () => ({ runInBackground: () => undefined }));
vi.mock("../../src/lib/deviceBinding", () => ({ getNewDeviceRestriction: async () => null, getExternalOutflowSince: async () => 0, NEW_DEVICE_OUTFLOW_CAP: 0, NEW_DEVICE_WINDOW_HOURS: 0 }));
vi.mock("../../src/lib/groupHealth", () => ({ getGroupComposition: async () => ({}) }));
vi.mock("../../src/lib/emergencyFundDebt", () => ({ getOutstandingDebtSummary: async () => ({ hasOutstanding: false, totalOutstanding: 0, debtCount: 0 }) }));
vi.mock("../../src/lib/trust", () => ({
  scoreToBand: (s: number) => (s >= 0.8 ? "elder" : s >= 0.6 ? "respected" : s >= 0.4 ? "trusted" : s >= 0.2 ? "known" : "emerging"),
}));

import { rankPayoutOrder } from "../../src/lib/rules";
import { drawKey, payoutDrawSeed } from "../../src/lib/payoutDraw";
import { payoutRankCriteria, rankByCriteria } from "../../src/lib/payoutRanking";
import { db, resetAll } from "../helpers/fakeMoney";

const T = (n: string): any[] => ((db as any)[n] ??= []);
const USERS = ["u1", "u2", "u3", "u4", "u5"];

function seed(opts: { groupId?: string; rotation?: number; joinedAt?: (i: number) => string; users?: string[]; shuffleRows?: boolean } = {}) {
  const groupId = opts.groupId ?? "g1"; const users = opts.users ?? USERS;
  resetAll();
  for (const t of ["groups", "group_members", "trust_engine", "group_behavior_metrics", "group_migration_members", "group_rotations"]) (db as any)[t] = [];
  T("groups").push({ id: groupId, status: "forming", migration_checkpoint_id: null });
  if (opts.rotation && opts.rotation > 1) T("group_rotations").push({ id: `rot-${groupId}-${opts.rotation}`, group_id: groupId, rotation_number: opts.rotation, start_cycle: 1 + (opts.rotation - 1) * 5, status: "forming", kind: "renewal" });
  const rows = users.map((u, i) => ({ id: `m-${u}`, group_id: groupId, user_id: u, status: "active", total_contributions_made: 0, total_contributions_missed: 0, joined_at: (opts.joinedAt ?? ((k: number) => new Date(Date.UTC(2026, 0, 1, 0, 0, k)).toISOString()))(i) }));
  T("group_members").push(...(opts.shuffleRows ? [...rows].reverse() : rows));
}
const order = async (groupId = "g1") => (await rankPayoutOrder(groupId)).map(r => r.userId);

beforeEach(() => { vi.spyOn(console, "error").mockImplementation(() => undefined); });

describe("payout tie-break: a reproducible draw, not join time", () => {
  it("a cold-start cohort (everything tied) is ordered the same whatever order they joined in", async () => {
    seed({ joinedAt: i => new Date(Date.UTC(2026, 0, 1, 0, 0, i)).toISOString() });
    const forward = await order();
    seed({ joinedAt: i => new Date(Date.UTC(2026, 0, 1, 0, 0, 4 - i)).toISOString() });     // joined in the opposite order
    const reversed = await order();
    seed({ joinedAt: () => "2026-01-01T00:00:00.000Z" });                                    // all at the same instant
    const simultaneous = await order();
    expect(reversed).toEqual(forward);
    expect(simultaneous).toEqual(forward);
  });

  it("does not depend on the order the database returns the rows (previously an exact timestamp tie was left to chance)", async () => {
    seed({ joinedAt: () => "2026-01-01T00:00:00.000Z" });
    const a = await order();
    seed({ joinedAt: () => "2026-01-01T00:00:00.000Z", shuffleRows: true });
    expect(await order()).toEqual(a);
  });

  it("is reproducible and total: the same inputs always give the same complete order, positions 1..N", async () => {
    seed();
    const first = await rankPayoutOrder("g1"); const second = await rankPayoutOrder("g1");
    expect(second).toEqual(first);
    expect(first.map(r => r.position)).toEqual([1, 2, 3, 4, 5]);
    expect(new Set(first.map(r => r.userId)).size).toBe(5);
  });

  it("matches an independently recomputed draw (anyone with the ids can verify the order)", async () => {
    seed();
    const expected = USERS.slice().sort((a, b) => {
      const ka = drawKey(payoutDrawSeed("g1", 1), a); const kb = drawKey(payoutDrawSeed("g1", 1), b);
      return ka[0] - kb[0] || ka[1] - kb[1];
    });
    expect(await order()).toEqual(expected);
  });

  it("is different for a different rotation of the same group, and different groups draw independently", async () => {
    seed({ rotation: 1 }); const r1 = await order();
    const orders = new Set<string>([r1.join()]);
    for (let rot = 2; rot <= 12; rot++) { seed({ rotation: rot }); orders.add((await order()).join()); }
    expect(orders.size).toBeGreaterThan(3);                              // not always the same tied order
  });

  it("earns no advantage for joining first: across many groups the earliest joiner goes first only about 1 time in 5", async () => {
    let earliestFirst = 0; const groups = 200;
    for (let g = 0; g < groups; g++) {
      seed({ groupId: `grp-${g}` });                                     // u1 joined earliest in every group
      if ((await order(`grp-${g}`))[0] === "u1") earliestFirst++;
    }
    expect(earliestFirst / groups).toBeGreaterThan(0.08);
    expect(earliestFirst / groups).toBeLessThan(0.35);
  });

  it("earned standing still decides first: the draw only breaks ties between otherwise equal members", async () => {
    seed();
    T("trust_engine").push({ user_id: "u4", chiuba_trust_score: 0.9 });                       // elder band
    T("group_behavior_metrics").push({ user_id: "u2", window_type: "lifetime", group_behavior_score: 0.8 });
    const o = await order();
    expect(o[0]).toBe("u2");                                                                   // best behaviour first
    expect(o[1]).toBe("u4");                                                                   // then the higher band among the tied rest
    const rest = o.slice(2);
    expect(new Set(rest)).toEqual(new Set(["u1", "u3", "u5"]));
  });

  it("members with no trust or behaviour rows are ranked on the draw like any other tied member (no hidden penalty or bonus)", async () => {
    seed();
    T("trust_engine").push({ user_id: "u1", chiuba_trust_score: 0.01 });                      // a row exists, still emerging
    // u2..u5 have no rows at all. Same band (emerging) and score 0 => tied with u1.
    const withRow = await order();
    seed();
    expect(await order()).toEqual(withRow);
  });

  it("a migrated group: its initial rotation leaves out members the leader said were already paid; a RENEWED rotation ranks everyone and uses none of the migration", async () => {
    seed();
    T("groups")[0].migration_checkpoint_id = "cp1";
    T("group_migration_members").push({ checkpoint_id: "cp1", user_id: "u1", claimed_payout_received: true }, { checkpoint_id: "cp1", user_id: "u2", claimed_payout_received: true });
    expect((await order()).sort()).toEqual(["u3", "u4", "u5"]);                                  // initial rotation: the attested-paid are left out
    T("group_rotations").push({ id: "r2", group_id: "g1", rotation_number: 2, start_cycle: 6, status: "forming", kind: "renewal" });
    expect((await order()).sort()).toEqual(USERS);                                               // renewed rotation: everyone is ranked
    // and the order is the draw for rotation 2, not anything the leader supplied
    const expected = USERS.slice().sort((a, b) => { const ka = drawKey(payoutDrawSeed("g1", 2), a); const kb = drawKey(payoutDrawSeed("g1", 2), b); return ka[0] - kb[0] || ka[1] - kb[1]; });
    expect(await order()).toEqual(expected);
  });

  it("the ranking engine treats the draw as the last two criteria after the four earned-standing ones", () => {
    const base = { groupBehaviorScore: 0.5, contributionConsistency: 0.5, completedContributionHistory: 3, trustBand: "known" as const };
    const a = payoutRankCriteria({ ...base, drawKey: [5, 0] });
    const b = payoutRankCriteria({ ...base, drawKey: [3, 9] });
    expect(a).toHaveLength(6);
    expect(rankByCriteria([{ entity: "a", criteria: a }, { entity: "b", criteria: b }])).toEqual(["b", "a"]);   // lower key first
    const c = payoutRankCriteria({ ...base, groupBehaviorScore: 0.6, drawKey: [99, 99] });
    expect(rankByCriteria([{ entity: "a", criteria: a }, { entity: "c", criteria: c }])).toEqual(["c", "a"]);   // better standing beats a lower key
  });

  it("the paid-early-access path keeps its own time-based rule (who paid first), unchanged", () => {
    const base = { groupBehaviorScore: 0.5, contributionConsistency: 0.5, completedContributionHistory: 3, trustBand: "known" as const };
    const early = payoutRankCriteria({ ...base, earliestTiebreakMs: 100 });
    const late = payoutRankCriteria({ ...base, earliestTiebreakMs: 200 });
    expect(rankByCriteria([{ entity: "late", criteria: late }, { entity: "early", criteria: early }])).toEqual(["early", "late"]);
  });
});
