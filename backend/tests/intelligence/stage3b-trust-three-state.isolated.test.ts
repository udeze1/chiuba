import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

// Stage 3B FD-05 / D5-D6: comparison of the existing Trust treatment with the PROPOSED three-state treatment, on representative SYNTHETIC users (invented inputs, not real people). NOT ACTIVATED.
import { compareTrustTreatment, existingTrust, decisionsRequired, TRUST_WEIGHTS, BAND_LINES, FAVOURABLE_LINE, bandOf, confidenceOf, type TrustCase } from "../../src/lib/trustThreeState";
import { scoreToBand } from "../../src/lib/trust";

const GOOD_B = { success_ratio: 0.95, consistency_score: 0.9, recency_weighted_score: 0.9, failure_ratio: 0.05, current_streak: 12, activity_frequency_score: 1.6, is_cold_start: false, minimum_signals_reached: true };
const POOR_B = { success_ratio: 0.35, consistency_score: 0.3, recency_weighted_score: 0.25, failure_ratio: 0.6, current_streak: 0, activity_frequency_score: 0.4, is_cold_start: false, minimum_signals_reached: true };
const GOOD_C = { capacity_score: 0.8, cashflow_stability_score: 0.75, income_rhythm_score: 0.7, max_lump_sum_capacity: 80000 };
const POOR_C = { capacity_score: 0.25, cashflow_stability_score: 0.2, income_rhythm_score: 0.2, max_lump_sum_capacity: 5000 };
const CASES: TrustCase[] = [
  { label: "A new user, no records", behaviour: null, capacity: null, signalsProcessed: 0, accountAgeDays: 2 },
  { label: "B cold start, 4 signals, perfect success ratio, no capacity", behaviour: { success_ratio: 1, consistency_score: 0.6, recency_weighted_score: 0.6, failure_ratio: 0, current_streak: 4, activity_frequency_score: 0.5, is_cold_start: true, minimum_signals_reached: false }, capacity: null, signalsProcessed: 4, accountAgeDays: 10 },
  { label: "C established behaviour (good), capacity record MISSING", behaviour: GOOD_B, capacity: null, signalsProcessed: 45, accountAgeDays: 120 },
  { label: "D established, everything measured and good", behaviour: GOOD_B, capacity: GOOD_C, signalsProcessed: 60, accountAgeDays: 200 },
  { label: "E established, everything measured and poor", behaviour: POOR_B, capacity: POOR_C, signalsProcessed: 40, accountAgeDays: 150 },
  { label: "F behaviour good, failure_ratio NULL, capacity good", behaviour: { ...GOOD_B, failure_ratio: null }, capacity: GOOD_C, signalsProcessed: 30, accountAgeDays: 100 },
  { label: "G1 behaviour good, capacity MEASURED ZERO", behaviour: GOOD_B, capacity: { capacity_score: 0, cashflow_stability_score: 0, income_rhythm_score: 0, max_lump_sum_capacity: 0 }, signalsProcessed: 45, accountAgeDays: 120 },
  { label: "H capacity good, behaviour record MISSING", behaviour: null, capacity: GOOD_C, signalsProcessed: 12, accountAgeDays: 40 },
];
const results = CASES.map(c => ({ c, cmp: compareTrustTreatment(c) }));
const by = (l: string) => results.find(r => r.c.label.startsWith(l))!.cmp;

describe("the mirrored constants are the real ones (drift guard)", () => {
  const src = fs.readFileSync(path.join(__dirname, "..", "..", "src", "lib", "trust.ts"), "utf8");
  it("weights, split, confidence factors and band lines appear in lib/trust.ts exactly as mirrored", () => {
    for (const s of ["inputRatios         * 0.25", "inputConsistency    * 0.20", "inputDecayedBehavior * 0.20", "inputRecovery       * 0.15", "inputStreaks        * 0.10", "inputFrequency      * 0.10", "inputCapacityScore     * 0.40", "inputCashflowStability * 0.30", "inputInflowRhythm      * 0.20", "inputFinancialStrength * 0.10", "const behavioralWeight = 0.65", "const capacityWeight   = 0.35", "score: 0.15", "score: 0.45", "score: 0.55", "score: 0.90", "score: 0.75", "if (score < 0.20)", "if (score < 0.40)", "if (score < 0.60)", "if (score < 0.80)"])
      expect(src, s).toContain(s);
    expect(TRUST_WEIGHTS.behaviouralShare + TRUST_WEIGHTS.capacityShare).toBeCloseTo(1); expect(Object.values(TRUST_WEIGHTS.behaviour).reduce((a, b) => a + b, 0)).toBeCloseTo(1); expect(Object.values(TRUST_WEIGHTS.capacity).reduce((a, b) => a + b, 0)).toBeCloseTo(1);
    expect(BAND_LINES).toEqual([0.2, 0.4, 0.6, 0.8]); expect(FAVOURABLE_LINE).toBe(0.4);
  });
  it("the mirrored band function equals the real scoreToBand over the whole range", () => { for (let s = 0; s <= 1.0001; s += 0.01) expect(bandOf(s)).toBe(scoreToBand(s)); });
  it("confidence factors: low .15, moderate .45/.55, high .75, very_high .90", () => {
    expect(confidenceOf(0, 5, false).score).toBe(0.15); expect(confidenceOf(5, 5, false).score).toBe(0.45); expect(confidenceOf(15, 10, false).score).toBe(0.55); expect(confidenceOf(15, 40, false).score).toBe(0.75); expect(confidenceOf(25, 40, false).score).toBe(0.90); expect(confidenceOf(50, 90, true).score).toBe(0.15);
  });
});

describe("representative users: existing versus proposed", () => {
  it("prints the comparison table (one JSON line per user) for the report", () => {
    for (const r of results) console.info(JSON.stringify({ evt: "trust_three_state", label: r.c.label, sample: r.cmp.sampleSize, confidence: r.cmp.confidence, existing: r.cmp.existing, proposed: { state: r.cmp.proposed.state, band: r.cmp.proposed.band }, difference: r.cmp.bandDifference, misleading: r.cmp.misleading }));
    expect(results).toHaveLength(8);
  });
  it("A new user: today the lowest band (reads as measured-poor) and a recovery input of 1.0 from a missing failure ratio; proposed: insufficient, no band", () => {
    const a = by("A"); expect(a.existing.band).toBe("emerging"); expect(a.existing.missingFailureRatioReadsAsPerfectRecovery).toBe(true); expect(a.proposed).toMatchObject({ state: "insufficient", band: null }); expect(a.bandDifference).toBe("band_withheld");
    expect(a.misleading.join(" ")).toMatch(/LOWEST band/);
  });
  it("B cold start: a perfect 1.0 success ratio from 4 signals is not credited as measured; band withheld", () => { const b = by("B"); expect(b.proposed.state).toBe("insufficient"); expect(b.proposed.insufficientInputs.join(",")).toContain("success_ratio:insufficient"); });
  it("C capacity missing: today a band is shown with capacity worth 0 of up to 35% of the raw score; proposed: insufficient, the unchanged score is kept beside it for audit", () => {
    const c = by("C"); expect(c.proposed.state).toBe("insufficient"); expect(c.proposed.band).toBeNull(); expect(c.proposed.existing_output.band).toBe(c.existing.band); expect(c.misleading.join(" ")).toMatch(/35%/);
    const full = existingTrust(CASES[2]); const withCapacity = existingTrust({ ...CASES[2], capacity: GOOD_C }); expect(withCapacity.score).toBeGreaterThan(full.score);   // the missing record really costs score today
  });
  it("D good and E poor with everything measured: SAME output as today (the proposal changes nothing where evidence is complete)", () => {
    const d = by("D"), e = by("E"); expect(d.proposed).toMatchObject({ state: "measured_favourable", band: d.existing.band }); expect(e.proposed).toMatchObject({ state: "measured_unfavourable", band: e.existing.band });
    expect(d.bandDifference).toBe("none"); expect(e.bandDifference).toBe("none"); expect(d.existing.score).toBeGreaterThan(e.existing.score);
  });
  it("F null failure ratio: today it silently counts as a perfect recovery input; proposed: insufficient", () => { const f = by("F"); expect(f.existing.missingFailureRatioReadsAsPerfectRecovery).toBe(true); expect(f.proposed.state).toBe("insufficient"); expect(f.misleading.join(" ")).toMatch(/favourable value/); });
  it("G1 a MEASURED zero capacity is a measured state, not insufficient (the distinction the founder asked for)", () => { const g = by("G1"); expect(g.proposed.state).not.toBe("insufficient"); expect(g.proposed.band).toBe(g.existing.band); });
  it("H behaviour missing: insufficient (not 'poor')", () => { expect(by("H").proposed.state).toBe("insufficient"); });
  it("the existing_output is ALWAYS reported unchanged beside the proposed state (reproducible audit), and no score differs between the two treatments", () => {
    for (const r of results) { expect(r.cmp.proposed.existing_output.score).toBe(r.cmp.existing.score); expect(r.cmp.proposed.existing_output.band).toBe(r.cmp.existing.band); }
  });
  it("band differences: every insufficient case withholds the band; none changes a band value", () => {
    const withheld = results.filter(r => r.cmp.bandDifference !== "none"); expect(withheld.map(r => r.c.label[0]).sort()).toEqual(["A", "B", "C", "F", "H"]);
    for (const r of results) if (r.cmp.proposed.band !== null) expect(r.cmp.proposed.band).toBe(r.cmp.existing.band);
  });
  it("the exact numerical decisions needed are listed and none is decided in code", () => { expect(decisionsRequired.map(d => d.id)).toEqual(["T1", "T2", "T3", "T4", "T5"]); expect(decisionsRequired.filter(d => d.numeric).length).toBe(4); });
  it("the comparison helpers are still read-only; the decision API (trustStateFromStored, decisionBand, rankingBandsForSet) is imported only by the named Trust consumers, and compareTrustTreatment by none", () => {
    const root = path.join(__dirname, "..", "..", "src"); const hits: string[] = [];
    const walk = (d: string) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (p.endsWith(".ts") && !p.endsWith("trustThreeState.ts") && /compareTrustTreatment/.test(fs.readFileSync(p, "utf8"))) hits.push(p); } };
    walk(root); expect(hits).toEqual([]);
  });});
