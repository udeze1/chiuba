import { describe, it, expect, vi, beforeEach } from "vitest";

// Analytics after renewal (audit open item G). ISOLATED: the REAL analytics functions over an in-memory database.
// Cycle numbers keep counting across rotations (rotation 2 of a 5-cycle group runs cycles 6..10) while
// total_cycles_planned is one rotation's length, and the group's payout counter is lifetime. Before the fix a renewed
// group read as 100% complete from its first cycle. Proves the numbers for: the initial rotation, a renewed rotation
// not yet started, in progress, and completed. Read-only: nothing here writes a rotation, cycle or financial record.

vi.mock("../../src/lib/supabase", async () => ({ supabase: (await import("../helpers/fakeMoney")).fakeSupabase }));
vi.mock("../../src/lib/systemIntelligence", () => ({ ingestSystemEvent: async () => undefined }));
vi.mock("../../src/lib/platformAccounts", () => ({ getChiubaOperatingAccount: async () => ({ id: "op" }) }));

import { getGroupHealthKPIs, computeCommunityMetrics } from "../../src/lib/analytics";
import { cycleInCurrentRotation } from "../../src/lib/groupRotation";
import { db, resetAll } from "../helpers/fakeMoney";

const T = (n: string): any[] => ((db as any)[n] ??= []);
const G = "g1";

function seed(o: { current: number; payouts: number; status?: string; rotations?: { n: number; start: number; status: string }[]; completedCycles?: number[] }) {
  resetAll();
  for (const t of ["groups", "group_rotations", "group_cycles", "group_members", "community_metrics", "analytics_events"]) (db as any)[t] = [];
  T("groups").push({ id: G, status: o.status ?? "active", current_cycle: o.current, total_cycles_planned: 5, current_member_count: 5,
    total_contributions_made: 10, total_contributions_missed: 0, total_payouts_completed: o.payouts, total_defaults: 0, location: "Enugu" });
  for (const r of o.rotations ?? []) T("group_rotations").push({ id: `r${r.n}`, group_id: G, rotation_number: r.n, start_cycle: r.start, status: r.status });
  for (let c = 1; c <= 10; c++) T("group_cycles").push({ id: `c${c}`, group_id: G, cycle_number: c, status: (o.completedCycles ?? []).includes(c) ? "completed" : "open" });
}
const kpi = () => getGroupHealthKPIs(G);
const community = async () => { await computeCommunityMetrics(G, "2026-10-28"); return T("community_metrics").find(r => r.group_id === G); };

const R1 = [] as { n: number; start: number; status: string }[];
const RENEWED = (r2: string) => [{ n: 1, start: 1, status: "completed" }, { n: 2, start: 6, status: r2 }];

beforeEach(() => resetAll());

describe("the position within a rotation", () => {
  it("is the stored cycle for a group with no rotation info or still in its first rotation", () => {
    expect(cycleInCurrentRotation(undefined, 3)).toBe(3);
    expect(cycleInCurrentRotation({ rotationNumber: 1, startCycle: 1 }, 3)).toBe(3);
    expect(cycleInCurrentRotation(undefined, null)).toBe(0);
  });
  it("counts from the rotation's own start, and is never negative before the first cycle opens", () => {
    expect(cycleInCurrentRotation({ rotationNumber: 2, startCycle: 6 }, 6)).toBe(1);
    expect(cycleInCurrentRotation({ rotationNumber: 2, startCycle: 6 }, 10)).toBe(5);
    expect(cycleInCurrentRotation({ rotationNumber: 2, startCycle: 6 }, 5)).toBe(0);
  });
});

describe("getGroupHealthKPIs", () => {
  it("initial rotation, in progress: unchanged (3 of 5 cycles, 3 of 3 payouts)", async () => {
    seed({ current: 3, payouts: 3, rotations: R1 });
    const k = await kpi();
    expect(k.cycleCompletionRate).toBe(0.6);
    expect(k.payoutSuccessRate).toBe(1);
  });
  it("initial rotation, a payout missing: unchanged (3 cycles elapsed, 2 paid)", async () => {
    seed({ current: 3, payouts: 2, rotations: R1 });
    expect((await kpi()).payoutSuccessRate).toBe(0.6667);
  });
  it("renewed, not started (current cycle still the old rotation's last): 0% complete, not 100%", async () => {
    seed({ current: 5, payouts: 5, rotations: RENEWED("forming"), completedCycles: [1, 2, 3, 4, 5] });
    const k = await kpi();
    expect(k.cycleCompletionRate).toBe(0);
    expect(k.payoutSuccessRate).toBe(1);   // nothing is expected yet
  });
  it("renewed, first cycle open: 20% complete (was 100%), and the old rotation's payouts do not mask a missing one", async () => {
    seed({ current: 6, payouts: 5, rotations: RENEWED("active"), completedCycles: [1, 2, 3, 4, 5] });
    const k = await kpi();
    expect(k.cycleCompletionRate).toBe(0.2);
    expect(k.payoutSuccessRate).toBe(0);    // 1 expected in this rotation, 0 paid (was 0.8333 from the lifetime counter)
  });
  it("renewed, third cycle open with two paid: 60% complete, 2 of 3 paid", async () => {
    seed({ current: 8, payouts: 7, rotations: RENEWED("active"), completedCycles: [1, 2, 3, 4, 5, 6, 7] });
    const k = await kpi();
    expect(k.cycleCompletionRate).toBe(0.6);
    expect(k.payoutSuccessRate).toBe(0.6667);
  });
  it("renewed and completed: 100% complete, all paid", async () => {
    seed({ current: 10, payouts: 10, status: "completed", rotations: [{ n: 1, start: 1, status: "completed" }, { n: 2, start: 6, status: "completed" }], completedCycles: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] });
    const k = await kpi();
    expect(k.cycleCompletionRate).toBe(1);
    expect(k.payoutSuccessRate).toBe(1);
  });
});

describe("computeCommunityMetrics (stored cycle_completion_rate)", () => {
  it("initial rotation, in progress: unchanged", async () => {
    seed({ current: 3, payouts: 3, rotations: R1 });
    expect((await community()).cycle_completion_rate).toBe(0.6);
  });
  it("renewed, first cycle open: 0.2, not 1", async () => {
    seed({ current: 6, payouts: 5, rotations: RENEWED("active") });
    expect((await community()).cycle_completion_rate).toBe(0.2);
  });
  it("renewed and completed: 1", async () => {
    seed({ current: 10, payouts: 10, status: "completed", rotations: RENEWED("completed") });
    expect((await community()).cycle_completion_rate).toBe(1);
  });
});

describe("history is not rewritten", () => {
  it("reading analytics changes no group, rotation or cycle row", async () => {
    seed({ current: 6, payouts: 5, rotations: RENEWED("active"), completedCycles: [1, 2, 3, 4, 5] });
    const before = JSON.stringify([T("groups"), T("group_rotations"), T("group_cycles")]);
    await kpi();
    expect(JSON.stringify([T("groups"), T("group_rotations"), T("group_cycles")])).toBe(before);
  });
});
