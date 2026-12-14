import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { unknownTrustInputs } from "../../src/lib/trustUnknownInputs";

// Stage 3 completion / Area B: an input that was never measured must be distinguishable from a measured zero and from confirmed negative behaviour.
// ISOLATED / source-level (verification levels 1-2). The Trust formula itself is deliberately unchanged here; these tests prove the limitation is RECORDED.
const bm = { success_ratio: 0, consistency_score: 0, recency_weighted_score: 0, failure_ratio: 0, current_streak: 0, activity_frequency_score: 0 };
const cm = { capacity_score: 0, cashflow_stability_score: 0, income_rhythm_score: 0, max_lump_sum_capacity: 0 };

describe("unknown inputs are listed, measured zeros are not", () => {
  it("fully measured zeros: nothing is unknown (a measured zero is a real zero)", () => {
    const r = unknownTrustInputs(bm, cm);
    expect(r).toMatchObject({ behaviourRecordMissing: false, capacityRecordMissing: false, unknown: [] });
  });
  it("NULL inputs are listed as unknown, and a measured 0 beside them is not", () => {
    const r = unknownTrustInputs({ ...bm, consistency_score: null }, { ...cm, capacity_score: null, income_rhythm_score: undefined });
    expect(r.unknown.map(u => u.input).sort()).toEqual(["capacity_score", "consistency_score", "income_rhythm_score"]);
    expect(r.unknown.every(u => u.read_as === 0)).toBe(true);
  });
  it("a missing record marks every input of that record unknown", () => {
    const r = unknownTrustInputs(null, null);
    expect(r).toMatchObject({ behaviourRecordMissing: true, capacityRecordMissing: true });
    expect(r.unknown).toHaveLength(10);
  });
  it("records the opposite hazard: an unmeasured failure ratio is read as a perfect record (raises), not as a failure", () => {
    const u = unknownTrustInputs({ ...bm, failure_ratio: null }, cm).unknown;
    expect(u).toEqual([expect.objectContaining({ input: "failure_ratio", effect_of_reading_as_zero: "raises" })]);
  });
  it("an unmeasured positive trait is never described as confirmed negative behaviour: it is 'lowers', and carries no failure fact", () => {
    const u = unknownTrustInputs({ ...bm, success_ratio: null }, cm).unknown[0];
    expect(u).toMatchObject({ effect_of_reading_as_zero: "lowers" });
    expect(Object.keys(u).sort()).toEqual(["effect_of_reading_as_zero", "input", "read_as", "source", "weight_in_component"]);
  });
  it("component weights listed match the formula in trust.ts (behaviour 0.25/0.20/0.20/0.15/0.10/0.10, capacity 0.40/0.30/0.20/0.10)", () => {
    const r = unknownTrustInputs(null, null).unknown;
    const sum = (s: string) => r.filter(u => u.source === s).reduce((t, u) => t + u.weight_in_component, 0);
    expect(sum("behaviour")).toBeCloseTo(1); expect(sum("capacity")).toBeCloseTo(1);
    const src = fs.readFileSync(path.join(__dirname, "..", "..", "src", "lib", "trust.ts"), "utf8");
    for (const w of ["inputRatios         * 0.25", "inputConsistency    * 0.20", "inputDecayedBehavior * 0.20", "inputRecovery       * 0.15", "inputCapacityScore     * 0.40", "inputCashflowStability * 0.30", "inputInflowRhythm      * 0.20"]) expect(src, w).toContain(w);
  });
});

describe("the recorded limitation is wired into the stored score and the formula is untouched", () => {
  const src = fs.readFileSync(path.join(__dirname, "..", "..", "src", "lib", "trust.ts"), "utf8");
  it("trust.ts stores unknown_inputs_read_as_zero in the evidence block, outside the score maths", () => {
    expect(src).toContain("unknown_inputs_read_as_zero: unknownTrustInputs(");
    const scoreMath = src.slice(src.indexOf("const behavioralScore"), src.indexOf("const confidenceAdjustedScore"));
    expect(scoreMath).not.toContain("unknownTrustInputs");
  });
  it("the NULL-reads-as-0 behaviour is unchanged (changing it needs founder approval)", () => {
    for (const l of ["bm?.consistency_score        ?? 0", "cm?.capacity_score            ?? 0", "cm?.cashflow_stability_score  ?? 0", "cm?.income_rhythm_score       ?? 0", "1 - (bm?.failure_ratio       ?? 0)"]) expect(src, l).toContain(l);
  });
});
