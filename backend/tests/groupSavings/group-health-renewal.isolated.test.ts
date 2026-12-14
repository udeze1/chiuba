import { describe, it, expect, vi, beforeEach } from "vitest";

// Group Health after renewal. ISOLATED: the REAL, integrated computeGroupHealth (src/lib/groupHealth.ts) over an in-memory database.
// The payout term of the performance score used total_payouts_completed (a LIFETIME counter) over total_cycles_planned (ONE
// rotation's length), so after a renewal the old rotation's payouts counted toward the new one. The integrated fix counts the
// current rotation's completed cycles for a renewed group; a first-rotation group takes the original path.
//
// "Unchanged" is proven against LEGACY below: an independent, hand-written copy of the original formula (weights .35/.35/.20/.10,
// 60/40 split, all-high-risk composition = 0.2), not against the code under test.

vi.mock("../../src/lib/supabase", async () => ({ supabase: (await import("../helpers/fakeMoney")).fakeSupabase }));
vi.mock("../../src/lib/events", async () => ({ emitEvent: async (e: any) => { (globalThis as any).__healthEvents.push(e); return { id: "e" }; } }));
vi.mock("../../src/lib/groupAccounts", () => ({ getGroupEmergencyFundAccount: async () => null }));
vi.mock("../../src/lib/emergencyFundDebt", () => ({ computeGroupEfUsagePenalty: async () => 0 }));

import { triggerGroupHealth } from "../../src/lib/groupHealth";
import { db, resetAll, fakeSupabase } from "../helpers/fakeMoney";

(globalThis as any).__healthEvents = [];
const events = (): any[] => (globalThis as any).__healthEvents;
const T = (n: string): any[] => ((db as any)[n] ??= []);
const G = "g1";

type Opts = { payouts: number; current: number; rotations?: { n: number; start: number; status: string }[]; completedCycles?: number[]; made?: number; missed?: number; prior?: number | null };
function seed(o: Opts) {
  resetAll(); events().length = 0;
  for (const t of ["groups", "group_members", "trust_engine", "group_rotations", "group_cycles", "group_health_snapshots"]) (db as any)[t] = [];
  T("groups").push({ id: G, name: "Ajo", current_cycle: o.current, total_cycles_planned: 5, total_contributions_made: o.made ?? 20, total_contributions_missed: o.missed ?? 0,
    total_defaults: 0, total_payouts_completed: o.payouts, current_member_count: 5, group_health_score: o.prior ?? null, ef_risk_band: "safe" });
  for (let i = 1; i <= 5; i++) {
    T("group_members").push({ id: `m${i}`, group_id: G, user_id: `u${i}`, role: i === 1 ? "leader" : "member", status: "active", trust_score_at_join: 0.3 });
    T("trust_engine").push({ user_id: `u${i}`, chiuba_trust_score: 0.3 });                  // all high risk: a weak composition (0.2)
  }
  for (const r of o.rotations ?? []) T("group_rotations").push({ id: `r${r.n}`, group_id: G, rotation_number: r.n, start_cycle: r.start, status: r.status });
  for (let c = 1; c <= 10; c++) T("group_cycles").push({ id: `c${c}`, group_id: G, cycle_number: c, status: (o.completedCycles ?? []).includes(c) ? "completed" : "open" });
}
async function score(): Promise<{ score: number; perf: number }> {
  T("group_health_snapshots").length = 0;
  await triggerGroupHealth(G);
  for (let i = 0; i < 100 && T("group_health_snapshots").length === 0; i++) await new Promise(r => setTimeout(r, 10));
  const snap = T("group_health_snapshots")[0];
  if (!snap) throw new Error("no health snapshot was written");
  await new Promise(r => setTimeout(r, 150));                         // the degraded alert is emitted AFTER the snapshot: let the run finish
  return { score: snap.score, perf: snap.performance_score };
}
/** The ORIGINAL formula, written independently of the code under test. `paid` is whichever payout figure the formula is given. */
function legacy(o: Opts, paid: number): { score: number; perf: number } {
  const made = o.made ?? 20, missed = o.missed ?? 0;
  const rate = made + missed > 0 ? made / (made + missed) : 0.5;
  const perf = (paid / 5) * 0.35 + rate * 0.35 + 1 * 0.20 + Math.min(1, o.current / 12) * 0.10;
  return { score: Math.round(Math.min(100, Math.max(0, (perf * 0.60 + 0.2 * 0.40) * 100))), perf };
}
const RENEWED = (r2: string) => [{ n: 1, start: 1, status: "completed" }, { n: 2, start: 6, status: r2 }];
const degraded = () => events().filter(e => e.eventType === "group_health_degraded");

beforeEach(() => { vi.spyOn(console, "log").mockImplementation(() => undefined); });

describe("a group that never renewed: scoring is exactly the original formula", () => {
  it.each([
    ["new, no payouts yet", { payouts: 0, current: 1 }],
    ["mid-rotation", { payouts: 3, current: 4, completedCycles: [1, 2, 3] }],
    ["completed rotation", { payouts: 5, current: 5, completedCycles: [1, 2, 3, 4, 5] }],
    ["with a first-rotation record row only", { payouts: 5, current: 5, rotations: [{ n: 1, start: 1, status: "completed" }], completedCycles: [1, 2, 3, 4, 5] }],
    ["with missed contributions", { payouts: 2, current: 3, missed: 6 }],
    ["whose cycles table disagrees with the counter (counter still wins in rotation 1)", { payouts: 4, current: 5, completedCycles: [1] }],
  ] as [string, Opts][])("%s", async (_n, o) => {
    seed(o);
    const got = await score();
    const want = legacy(o, o.payouts);
    expect(got.perf).toBeCloseTo(want.perf, 9);
    expect(got.score).toBe(want.score);
  });
});

describe("a renewed group: the payout term is the CURRENT rotation's", () => {
  it("a renewed rotation not yet started scores its payout term as 0 of 5 (not the old rotation's 5 of 5)", async () => {
    const o: Opts = { payouts: 5, current: 5, rotations: RENEWED("forming"), completedCycles: [1, 2, 3, 4, 5] };
    seed(o);
    const got = await score();
    expect(got.perf).toBeCloseTo(legacy(o, 0).perf, 9);
    expect(got.perf).toBeCloseTo(legacy(o, 5).perf - 0.35, 9);      // exactly the 0.35 weight of the payout term
    expect(got.score).toBeLessThan(legacy(o, 5).score);
  });

  it("tracks the current rotation as it progresses (0, 1, 3, 5 of 5 paid), matching the original formula on those figures", async () => {
    const seen: number[] = [];
    for (const [paid, cur, done] of [[0, 6, [1, 2, 3, 4, 5]], [1, 7, [1, 2, 3, 4, 5, 6]], [3, 9, [1, 2, 3, 4, 5, 6, 7, 8]], [5, 10, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]]] as [number, number, number[]][]) {
      const o: Opts = { payouts: 5 + paid, current: cur, rotations: RENEWED(paid === 5 ? "completed" : "active"), completedCycles: done };
      seed(o);
      const got = await score();
      expect(got.perf).toBeCloseTo(legacy(o, paid).perf, 9);
      seen.push(got.perf);
    }
    expect(seen[0]).toBeLessThan(seen[1]); expect(seen[1]).toBeLessThan(seen[2]); expect(seen[2]).toBeLessThan(seen[3]);
  });

  it("a completed renewed rotation never exceeds the maximum payout term (the 200% inflation is gone)", async () => {
    const o: Opts = { payouts: 10, current: 10, made: 40, rotations: RENEWED("completed"), completedCycles: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] };
    seed(o);
    const got = await score();
    expect(got.perf).toBeCloseTo(legacy(o, 5).perf, 9);
    expect(got.perf).toBeLessThanOrEqual(1);
    expect(legacy(o, 10).perf).toBeGreaterThan(1);                  // what the original code produced for the same group
  });

  it("only this group's completed cycles at or after the rotation start are counted", async () => {
    const o: Opts = { payouts: 8, current: 8, rotations: RENEWED("active"), completedCycles: [1, 2, 3, 4, 5, 6, 7] };
    seed(o);
    T("group_cycles").push({ id: "x1", group_id: "other", cycle_number: 7, status: "completed" }, { id: "x2", group_id: "other", cycle_number: 8, status: "completed" });
    expect((await score()).perf).toBeCloseTo(legacy(o, 2).perf, 9); // cycles 6 and 7 only
  });
});

describe("if the rotation information cannot be read, scoring is the original formula", () => {
  it("rotation lookup unavailable", async () => {
    const o: Opts = { payouts: 5, current: 5, rotations: RENEWED("forming"), completedCycles: [1, 2, 3, 4, 5] };
    seed(o);
    (db as any).group_rotations = undefined;                          // a missing table is read as rotation 1
    const got = await score();
    expect(got.perf).toBeCloseTo(legacy(o, 5).perf, 9);
  });

  it("the current-rotation count query fails: the lifetime figure is kept, not 0, and NO false 'degraded' alert is raised", async () => {
    const o: Opts = { payouts: 8, current: 8, rotations: RENEWED("active"), completedCycles: [1, 2, 3, 4, 5, 6, 7, 8] };
    const lifetimeScore = legacy(o, 8).score;
    seed({ ...o, prior: lifetimeScore });                             // the group was last scored on the lifetime figure
    const real = fakeSupabase.from;
    const failing: any = { select: () => failing, eq: () => failing, gte: () => failing, then: (r: any) => r({ data: null, count: null, error: { message: "boom" } }) };
    (fakeSupabase as any).from = (t: string) => (t === "group_cycles" ? failing : real(t));
    try {
      const got = await score();
      expect(got.perf).toBeCloseTo(legacy(o, 8).perf, 9);
      expect(got.score).toBe(lifetimeScore);
      expect(degraded()).toEqual([]);                                 // had it scored 0, this would have dropped the band and alerted the leader
    } finally { (fakeSupabase as any).from = real; }
  });

  it("control: with a readable count of 0 (just renewed) the lower score IS legitimately alerted, so the test above is not vacuous", async () => {
    const o: Opts = { payouts: 5, current: 5, rotations: RENEWED("forming"), completedCycles: [1, 2, 3, 4, 5] };
    seed({ ...o, prior: legacy(o, 5).score });
    await score();
    expect(degraded().length).toBe(1);
  });
});

describe("what the fix does not touch", () => {
  it("writes no group, rotation, cycle or financial record other than the health score and snapshot it always wrote", async () => {
    seed({ payouts: 5, current: 6, rotations: RENEWED("active"), completedCycles: [1, 2, 3, 4, 5] });
    const frozen = () => JSON.stringify([T("group_rotations"), T("group_cycles"), db.accounts, db.ledger_entries, db.transactions]);
    const before = frozen();
    await score();
    expect(frozen()).toBe(before);
    expect(T("groups")[0].total_payouts_completed).toBe(5);          // the lifetime counter itself is never rewritten
  });
});
