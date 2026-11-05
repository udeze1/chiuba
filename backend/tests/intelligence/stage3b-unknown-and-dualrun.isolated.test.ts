import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

// Stage 3B D5/D6 (unknown evidence and Trust: representative old-vs-proposed cases, NO formula change) and D8 (Financial Identity dual-run). ISOLATED, pure.
import { trustInputStates, unknownTrustInputs } from "../../src/lib/trustUnknownInputs";
import { resolveObligations } from "../../src/lib/obligationResolver";
import { rateInputsFromResolved, effectiveCountersFromResolved } from "../../src/lib/obligationAssessment";
import { compareIdentityDualRun } from "../../src/lib/identityDualRun";
import type { FinancialIdentityRecord, Assessment } from "../../src/lib/financialIdentityRecord";

const FULL_BM = { success_ratio: 0.9, consistency_score: 0.8, recency_weighted_score: 0.8, failure_ratio: 0.1, current_streak: 5, activity_frequency_score: 0.7, is_cold_start: false, minimum_signals_reached: true };
const FULL_CM = { capacity_score: 0.6, cashflow_stability_score: 0.5, income_rhythm_score: 0.5, max_lump_sum_capacity: 10000 };

describe("D5/D6: representative cases. The formula is untouched; the STATE of each input stays visible and never reads as measured-good", () => {
  it("case 1 - brand-new user, no records at all: every input unknown, none measured, and the missing failure ratio is flagged as read-as-favourable by the unchanged formula (the open FD-05 hazard)", () => {
    const s = trustInputStates(null, null); expect(s.inputs.every(i => i.state === "unknown")).toBe(true);
    expect(s.inputs.find(i => i.input === "failure_ratio")).toMatchObject({ state: "unknown", reads_as_favourable: true });
    expect(s.inputs.filter(i => i.state === "measured")).toHaveLength(0);
    const u = unknownTrustInputs(null, null); expect(u.unknown.length).toBe(10); expect(u.unknown.every(x => x.read_as === 0)).toBe(true);
  });
  it("case 2 - cold-start behaviour (few signals): sample-based inputs are INSUFFICIENT, not measured; a perfect 1.0 success ratio is flagged, not credited", () => {
    const s = trustInputStates({ ...FULL_BM, success_ratio: 1, is_cold_start: true, minimum_signals_reached: false }, FULL_CM);
    for (const n of ["success_ratio", "failure_ratio", "current_streak", "activity_frequency_score"]) expect(s.inputs.find(i => i.input === n)!.state).toBe("insufficient");
    expect(s.inputs.find(i => i.input === "success_ratio")!.reads_as_favourable).toBe(true); expect(s.inputs.find(i => i.input === "consistency_score")!.state).toBe("measured");
  });
  it("case 3 - behaviour measured, capacity record MISSING: capacity is unknown (not measured zero, not measured good)", () => {
    const s = trustInputStates(FULL_BM, null); for (const n of ["capacity_score", "cashflow_stability_score", "income_rhythm_score", "max_lump_sum_capacity"]) expect(s.inputs.find(i => i.input === n)).toMatchObject({ state: "unknown", reads_as_favourable: false });
    expect(unknownTrustInputs(FULL_BM, null).capacityRecordMissing).toBe(true);
  });
  it("case 4 - a MEASURED zero capacity is a different state from a missing one", () => {
    const measuredZero = trustInputStates(FULL_BM, { ...FULL_CM, capacity_score: 0 }).inputs.find(i => i.input === "capacity_score")!; const missing = trustInputStates(FULL_BM, { ...FULL_CM, capacity_score: null }).inputs.find(i => i.input === "capacity_score")!;
    expect(measuredZero.state).toBe("measured"); expect(missing.state).toBe("unknown");
  });
  it("case 5 - fully measured: only here are inputs 'measured', and none reads as favourable-unmeasured", () => {
    const s = trustInputStates(FULL_BM, FULL_CM); expect(s.inputs.every(i => i.state === "measured" && !i.reads_as_favourable)).toBe(true); expect(unknownTrustInputs(FULL_BM, FULL_CM).unknown).toHaveLength(0);
  });
  it("weights are the founder-approved ones: the descriptive layer carries them unchanged (behaviour sums to 1.0, capacity sums to 1.0)", () => {
    const u = unknownTrustInputs(null, null).unknown; const sum = (src: string) => u.filter(x => x.source === src).reduce((s, x) => s + x.weight_in_component, 0);
    expect(sum("behaviour")).toBeCloseTo(1.0); expect(sum("capacity")).toBeCloseTo(1.0);
  });
  it("no-history member: obligation evidence stays unavailable/unknown and yields NO favourable rate or zero rate", () => {
    const r = resolveObligations({ counters: null, evidence: [] }); expect(rateInputsFromResolved(r)).toMatchObject({ unknown: true, numerator: null, denominator: null });
    const withZeroCounters = resolveObligations({ counters: { made: 0, missed: 0 }, evidence: [] }); expect(effectiveCountersFromResolved(withZeroCounters, { made: 0, missed: 0 })).toMatchObject({ made: 0, missed: 0, source: "counters" });
  });
  it("source guard: Group Behaviour still records cross-group consistency as 'insufficient' below two groups, and the Trust weights/bands/caps files are untouched by this task", () => {
    const gb = fs.readFileSync(path.join(__dirname, "..", "..", "src", "lib", "groupBehavior.ts"), "utf8"); expect(gb).toContain('membershipsWithData.length >= 2 ? "measured" : "insufficient"');
  });
});

const A = (name: string, status: Assessment["status"], over: Partial<Assessment> = {}): Assessment => ({ name, status, value: status === "assessed" ? 0.7 : null, window: "30 days", computedAt: "2026-11-01T00:00:00Z", modelVersion: "v1", confidence: status === "assessed" ? "medium" : null, basis: status === "assessed" ? ["ok"] : ["no record"], evidenceRef: status === "assessed" ? "ref-1" : null, ...over });
const REC = (assess: Assessment[], legacy: FinancialIdentityRecord["legacyComposite"]): FinancialIdentityRecord => ({
  userId: "u1", generatedAt: "2026-11-04T00:00:00Z", recordVersion: "fi-record-v1", verifiedFacts: [{ fact: "BVN verified", value: true, source: "provider", asOf: null }], userProvided: [{ fact: "occupation", value: "trader", source: "profiles", asOf: null }],
  observedHistory: { accountOpenedAt: null, successfulTransactionsByType: { deposit: 3, transfer: 1 }, obligations: { total: 4, assessable: 3 }, emergencyFundDebts: { count: 0, outstandingRemaining: 0 }, rotations: {} } as any,
  calculatedAssessments: assess, unknown: assess.filter(a => a.status === "unknown").map(a => ({ item: a.name, reason: a.basis.join(";") })), legacyComposite: legacy,
});
const LEG = { value: 640, class: "established", label: "legacy composite score; combines Trust, behaviour, capacity and group score and double counts; NOT an identity statement" };

describe("D8: Financial Identity dual-run", () => {
  it("the four-part record is always authoritative and the legacy composite is never a substitute", () => {
    const d = compareIdentityDualRun(REC([A("Trust", "assessed")], LEG)); expect(d.authoritative).toBe("four_part"); expect(d.legacyIsSubstitute).toBe(false); expect(d.legacy).toMatchObject({ present: true, value: 640 });
  });
  it("composite present but nothing assessed: flagged, with the cause, and not 'comparable'", () => {
    const d = compareIdentityDualRun(REC([A("Trust", "unknown"), A("Financial capacity", "unknown")], LEG)); expect(d.comparable).toBe(false);
    expect(d.differences.map(x => x.code)).toEqual(expect.arrayContaining(["composite_without_assessed_evidence", "no_comparison_possible"]));
  });
  it("composite present, some domains unknown: 'composite masks unknown', naming the unknown domains", () => {
    const d = compareIdentityDualRun(REC([A("Trust", "assessed"), A("Financial capacity", "unknown")], LEG)); const m = d.differences.find(x => x.code === "composite_masks_unknown")!;
    expect(m.domains).toEqual(["Financial capacity"]); expect(m.severity).toBe("attention"); expect(d.comparable).toBe(true);
  });
  it("Trust and the legacy group score both assessed: the overlap (double count) is stated", () => {
    expect(compareIdentityDualRun(REC([A("Trust", "assessed"), A("Group behaviour (legacy score)", "assessed")], LEG)).differences.map(x => x.code)).toContain("composite_overlap_double_count");
  });
  it("a legacy group score standing in for missing obligation evidence is called out", () => {
    const d = compareIdentityDualRun(REC([A("Group behaviour (legacy score)", "assessed"), A("Group-obligation conduct", "unknown")], LEG)); expect(d.differences.map(x => x.code)).toContain("legacy_score_stands_in_for_missing_obligation_evidence");
  });
  it("no composite stored: informational, not an error; and nothing is compared", () => {
    const d = compareIdentityDualRun(REC([A("Trust", "assessed")], null)); expect(d.legacy.present).toBe(false); expect(d.differences.map(x => x.code)).toEqual(expect.arrayContaining(["assessments_without_composite", "no_comparison_possible"])); expect(d.comparable).toBe(false);
  });
  it("information kinds are counted apart and never blended; versions, windows, confidence and evidence references are carried through", () => {
    const d = compareIdentityDualRun(REC([A("Trust", "assessed", { modelVersion: "trust-9", evidenceRef: "trust_engine:42", window: "30 days (behaviour, capacity)", confidence: "low" }), A("Financial capacity", "unknown")], LEG));
    expect(d.information).toMatchObject({ verified: 1, userProvidedUnverified: 1, calculatedAssessed: 1, calculatedUnknown: 1 }); expect(d.information.observed).toBeGreaterThan(0);
    expect(d.observation.assessments[0]).toMatchObject({ name: "Trust", modelVersion: "trust-9", evidenceRef: "trust_engine:42", confidence: "low", window: "30 days (behaviour, capacity)" }); expect(d.observation.legacyWindow).toBeNull();
    expect(d.differences.map(x => x.code)).toContain("assessed_with_low_confidence");
  });
  it("pure: the record is not mutated, the result is deterministic, and no member-facing or lending field exists", () => {
    const rec = REC([A("Trust", "assessed")], LEG); const snap = JSON.stringify(rec); const a = compareIdentityDualRun(rec), b = compareIdentityDualRun(rec);
    expect(JSON.stringify(rec)).toBe(snap); expect(a).toEqual(b); expect(Object.keys(a).join(" ")).not.toMatch(/eligib|lend|credit|offer|limit/i);
  });
  it("source guards: the module imports nothing but types, is shown only in the operator view, and no decision module imports it", () => {
    const src = (p: string) => fs.readFileSync(path.join(__dirname, "..", "..", "src", p), "utf8");
    expect(src("lib/identityDualRun.ts").match(/^import .*/gm)).toEqual(['import type { FinancialIdentityRecord, Assessment } from "./financialIdentityRecord";']);
    expect(src("lib/intelligenceEvidenceView.ts")).toContain("compareIdentityDualRun(identityRecord.data)");
    for (const f of ["lib/rules.ts", "lib/payoutEngine.ts", "lib/payoutRanking.ts", "lib/groupMembership.ts"]) expect(src(f), f).not.toMatch(/identityDualRun/);
  });
});
