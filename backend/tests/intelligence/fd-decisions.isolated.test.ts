import { describe, it, expect, vi, beforeEach } from "vitest";
import fs from "node:fs";
import path from "node:path";

// FD-03, FD-04, FD-05, FD-07 as implemented: explicit Unknown beside the unchanged ranking and Trust, the legacy identity label, and capital retention staying observational.
// ISOLATED (verification levels 1-2). Nothing here changes a score, a ranking or an eligibility outcome, and nothing is database verification.
vi.mock("../../src/lib/supabase", async () => ({ supabase: (await import("../helpers/fakeMoney")).fakeSupabase }));
vi.mock("../../src/lib/events", () => ({ emitEvent: async () => ({ id: "e" }) }));
vi.mock("../../src/lib/trust", async () => ({ ...(await vi.importActual<any>("../../src/lib/trust")), triggerTrust: async () => undefined }));
import { describeRankingEvidence, loadRankingEvidence, type RankingMember } from "../../src/lib/rankingEvidence";
import { trustInputStates, unknownTrustInputs } from "../../src/lib/trustUnknownInputs";
import { runGroupBehaviorPipeline } from "../../src/lib/groupBehavior";
import { db, resetAll } from "../helpers/fakeMoney";

const SRC = path.join(__dirname, "..", "..", "src");
const read = (p: string) => fs.readFileSync(path.join(SRC, p), "utf8");
const T = (n: string): any[] => ((db as any)[n] ??= []);
beforeEach(() => resetAll());

const gb = (score: number | null, o: Partial<RankingMember["gb"]> = {}) => ({ present: score !== null, score, isColdStart: false, groupsWithData: 3, ...o });
const mem = (userId: string, g: RankingMember["gb"], trustScore: number | null, made: number, missed: number, dk: [number, number] = [0, 0]): RankingMember => ({ userId, gb: g, trust: { present: trustScore !== null, score: trustScore }, made, missed, drawKey: dk });

describe("FD-03: unknown is explicit in the ranking picture, and the live ranking is untouched", () => {
  const members = [
    mem("established-good", gb(0.8), 0.5, 9, 1, [5, 0]),
    mem("new-cold-start", gb(0.2, { isColdStart: true, groupsWithData: 0 }), null, 0, 0, [3, 0]),
    mem("measured-poor", gb(0.1), 0.2, 2, 6, [4, 0]),
    mem("established-missing-row", gb(null), 0.5, 10, 0, [1, 0]),
  ];
  const r = describeRankingEvidence(members);
  it("states measured / insufficient / missing for each input, never merging them", () => {
    const by = Object.fromEntries(r.members.map(m => [m.userId, m]));
    expect(by["established-good"]).toMatchObject({ groupBehaviour: "measured", crossGroupConsistency: "measured", trust: "measured", unknownAny: false });
    expect(by["new-cold-start"]).toMatchObject({ groupBehaviour: "insufficient", crossGroupConsistency: "insufficient", trust: "missing", contributionHistory: "no_history", unknownAny: true });
    expect(by["established-missing-row"]).toMatchObject({ groupBehaviour: "missing", unknownAny: true });
    expect(by["measured-poor"]).toMatchObject({ groupBehaviour: "measured", unknownAny: false });
  });
  it("reproduces the live defaults exactly (missing score 0, no history 0.5, missing Trust lowest band) and the live order they produce", () => {
    const by = Object.fromEntries(r.members.map(m => [m.userId, m.liveInputs]));
    expect(by["established-missing-row"].groupBehaviorScore).toBe(0); expect(by["new-cold-start"]).toMatchObject({ contributionConsistency: 0.5, trustBand: "emerging", groupBehaviorScore: 0.2 });
    expect(r.liveOrder).toEqual(["established-good", "new-cold-start", "measured-poor", "established-missing-row"]);
  });
  it("documents the consequence: unknown evidence currently outranks measured performance (cold start above measured poor) and sits below it (missing row)", () => {
    expect(r.unknownOutranksMeasured).toBe(true);
  });
  it("the unknown-aware shadow order puts all unknowns in ONE band after the measured members, ordered only by the seeded draw, and reports who would move", () => {
    expect(r.unknownAwareShadowOrder).toEqual(["established-good", "measured-poor", "established-missing-row", "new-cold-start"]);   // draw keys 1 then 3
    expect(r.positionsThatWouldChange.map(x => x.userId).sort()).toEqual(["established-missing-row", "measured-poor", "new-cold-start"]);
    expect(r.measuredCount).toBe(2); expect(r.unknownCount).toBe(2);
  });
  it("when everyone is measured the shadow order equals the live order", () => {
    const all = describeRankingEvidence([mem("a", gb(0.8), 0.5, 5, 0), mem("b", gb(0.4), 0.3, 3, 2)]);
    expect(all.unknownAwareShadowOrder).toEqual(all.liveOrder); expect(all.unknownOutranksMeasured).toBe(false); expect(all.positionsThatWouldChange).toEqual([]);
  });
  it("the loader reads a group read-only and reproduces the same picture (fake database)", async () => {
    T("groups").push({ id: "g1" }); T("group_members").push({ group_id: "g1", user_id: "a", status: "active", total_contributions_made: 5, total_contributions_missed: 0 }, { group_id: "g1", user_id: "n", status: "active", total_contributions_made: 0, total_contributions_missed: 0 });
    T("group_behavior_metrics").push({ user_id: "a", window_type: "lifetime", group_behavior_score: 0.8, is_cold_start: false, groups_with_data: 3 }, { user_id: "n", window_type: "lifetime", group_behavior_score: 0.2, is_cold_start: true, groups_with_data: 0 });
    T("trust_engine").push({ user_id: "a", chiuba_trust_score: 0.5 });
    const x = await loadRankingEvidence("g1");
    expect(x.members.find(m => m.userId === "n")).toMatchObject({ groupBehaviour: "insufficient", trust: "missing" }); expect(x.members.find(m => m.userId === "a")).toMatchObject({ groupBehaviour: "measured" });
  });
  it("the live ranking is unchanged: no decision module imports the ranking evidence, and the live defaults are exactly as before", () => {
    for (const f of ["lib/rules.ts", "lib/payoutEngine.ts", "lib/payoutRanking.ts", "lib/groupMembership.ts"]) expect(read(f).includes("rankingEvidence"), f).toBe(false);
    expect(read("lib/rules.ts")).toContain("behaviorMap.get(m.user_id) ?? 0"); expect(read("lib/rules.ts")).toContain("scoreToBand(trustMap.get(m.user_id) ?? 0)");
  });
  it("the Group Behaviour row records which inputs were measured while the stored score is unchanged (cold start still 0.2)", async () => {
    T("accounts").push({ id: "a", owner_id: "u1", owner_type: "user", account_status: "active" });
    await runGroupBehaviorPipeline(); const row = T("group_behavior_metrics").find(x => x.window_type === "lifetime");
    expect(row.group_behavior_score).toBeCloseTo(0.2, 5);
    expect(row.inputs_snapshot.evidence).toEqual({ groups_with_data: 0, cross_group_consistency: "insufficient", cross_group_consistency_read_as_perfect_when_insufficient: true, is_cold_start: true });
  });
});

describe("FD-04: the legacy composite is labelled and the four-part record is the authoritative design", () => {
  it("the operator view says the composite is legacy and where the authoritative record is; the composite itself is unchanged", () => {
    const ops = read("routes/adminOps.ts"); expect(ops).toContain("financialIdentityNotice"); expect(ops).toMatch(/LEGACY composite[\s\S]{0,300}four-part record/);
    const f = read("lib/financialIdentity.ts"); expect(f).toContain("FD-04: LEGACY COMPOSITE"); expect(f).toMatch(/trust: +0\.30,\s*\n\s*behavioral: +0\.25,\s*\n\s*capacity: +0\.25,\s*\n\s*group: +0\.20/);
    expect(f).toContain("(capacity?.capacity_score ?? 0) * 100");        // compatibility behaviour preserved, not silently changed
  });
  it("the four-part record labels the composite legacy and keeps unknown separate", () => {
    const r = read("lib/financialIdentityRecord.ts"); expect(r).toMatch(/label: "legacy/); expect(r).toContain("fi-record-v1");
  });
});

describe("FD-05: measured, insufficient and unknown are three different states, recorded beside the unchanged formula", () => {
  const warm = { success_ratio: 0.9, consistency_score: 0.8, recency_weighted_score: 0.85, failure_ratio: 0.05, current_streak: 5, activity_frequency_score: 1, is_cold_start: false };
  const cold = { success_ratio: 1, consistency_score: null, recency_weighted_score: 1, failure_ratio: 0, current_streak: 2, activity_frequency_score: 0.5, is_cold_start: true };
  const cap = { capacity_score: 0.5, cashflow_stability_score: 0.5, income_rhythm_score: 0.5, max_lump_sum_capacity: 50000 };
  const st = (r: ReturnType<typeof trustInputStates>, name: string) => r.inputs.find(i => i.input === name)!;
  it("a warm user's real values are measured - including a favourable one and a real zero", () => {
    const r = trustInputStates({ ...warm, current_streak: 0 }, { ...cap, capacity_score: 0 });
    expect(st(r, "success_ratio")).toMatchObject({ state: "measured", reads_as_favourable: false }); expect(st(r, "failure_ratio")).toMatchObject({ state: "measured", reads_as_favourable: false });
    expect(st(r, "current_streak").state).toBe("measured"); expect(st(r, "capacity_score").state).toBe("measured");        // a measured zero is measured
  });
  it("a cold-start user's perfect-looking ratios are INSUFFICIENT and flagged as reading favourable; a NULL consistency is unknown", () => {
    const r = trustInputStates(cold, null);
    expect(st(r, "success_ratio")).toMatchObject({ state: "insufficient", reads_as_favourable: true }); expect(st(r, "failure_ratio")).toMatchObject({ state: "insufficient", reads_as_favourable: true });
    expect(st(r, "consistency_score")).toMatchObject({ state: "unknown" }); expect(r.coldStart).toBe(true);
  });
  it("missing capacity is unknown, never a measured zero; a missing failure ratio is unknown AND flagged as reading favourable", () => {
    const r = trustInputStates({ ...warm, failure_ratio: null }, { ...cap, capacity_score: null });
    expect(st(r, "capacity_score")).toMatchObject({ state: "unknown" }); expect(st(r, "failure_ratio")).toMatchObject({ state: "unknown", reads_as_favourable: true });
  });
  it("no record at all: everything unknown", () => { const r = trustInputStates(null, null); expect(r.inputs.every(i => i.state === "unknown")).toBe(true); expect(r.inputs).toHaveLength(10); });
  it("it is stored in the evidence block beside the unchanged formula; the old unknown list is unchanged", () => {
    const t = read("lib/trust.ts"); expect(t).toContain("const inputStatesForLimits = trustInputStates(bm as never, cm as never)"); expect(t).toContain("input_states: inputStatesForLimits");   // computed once by trustInputStates, stored beside the formula and used for the capability withholding
    const math = t.slice(t.indexOf("const behavioralScore"), t.indexOf("const confidenceAdjustedScore")); expect(math).not.toMatch(/trustInputStates|unknownTrustInputs/);
    expect(unknownTrustInputs({ ...warm, failure_ratio: null }, cap).unknown).toEqual([expect.objectContaining({ input: "failure_ratio", effect_of_reading_as_zero: "raises" })]);
    for (const l of ["bm?.consistency_score        ?? 0", "cm?.capacity_score            ?? 0", "1 - (bm?.failure_ratio       ?? 0)", "const behavioralWeight = 0.65", "const capacityWeight   = 0.35"]) expect(t, l).toContain(l);
  });
});

describe("FD-07: capital retention stays observational", () => {
  it("capital_retention_metrics is written by the ingestion job and read only by the admin view; no Trust, ranking, eligibility or payout code touches it", () => {
    const hits: string[] = []; const walk = (d: string) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (p.endsWith(".ts") && fs.readFileSync(p, "utf8").includes("capital_retention_metrics")) hits.push(path.relative(SRC, p).split("\\").join("/")); } };
    walk(SRC); expect(hits.sort()).toEqual(["lib/capitalDwell.ts", "lib/capitalIntelligence.ts", "lib/intelligenceEvidenceView.ts"]);   // capitalDwell.ts only names it in a comment
    for (const f of ["lib/trust.ts", "lib/rules.ts", "lib/payoutRanking.ts", "lib/payoutEngine.ts", "lib/groupHealth.ts", "lib/financialIdentity.ts", "lib/decisionSnapshots.ts"]) expect(/capital_retention|capitalDwell|capitalIntelligence/.test(read(f)), f).toBe(false);
  });
});
