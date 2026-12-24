import { trustInputStates, type InputState } from "./trustUnknownInputs";

// Stage 3B D5/D6, FD-05: a COMPARISON of how Trust treats evidence TODAY with a PROPOSED three-state evidence treatment. READ-ONLY and NOT ACTIVATED. It changes no weight, cap, band or formula and is
// imported by nothing in the running system (tests/intelligence/decision-consumers lists it as an observer). The arithmetic below MIRRORS lib/trust.ts (the 0.65/0.35 split, the input weights, the
// confidence dampener, the band lines); tests pin those constants to the source text so drift is caught. circleMultiplier and crossContextBonus are taken as supplied (default 1 and 0).
//
// EXISTING treatment (unchanged): a missing input is read as 0 (`x ?? 0`); recovery = 1 - failure_ratio, so a missing failure ratio reads as a PERFECT recovery input; the score is multiplied by a
// confidence factor (0.15 / 0.45 / 0.55 / 0.75 / 0.90) from signal count and account age, then banded.
// PROPOSED treatment (for decision, nothing new numerically): every Trust output is classified into exactly one of three states, and the band is shown ONLY for a measured state:
//   measured_favourable    every input measured (trustInputStates: no 'insufficient'/'unknown') and the unchanged score is at or above FAVOURABLE_LINE
//   measured_unfavourable  every input measured and the unchanged score is below FAVOURABLE_LINE
//   insufficient           at least one input is insufficient or unknown: NO band is shown; the unchanged score is still reported beside the state as "existing_output" for audit
// FAVOURABLE_LINE reuses the EXISTING band boundary between "known" and "trusted" (0.40) - it is the ONLY existing line that separates "not yet trusted" from "trusted"; whether it is the right line
// is a founder decision (listed in `decisionsRequired`). No weight is renormalised: renormalising over the measured inputs would be a new weighting, which is not proposed here.

export const TRUST_WEIGHTS = { behaviouralShare: 0.65, capacityShare: 0.35, behaviour: { success: 0.25, consistency: 0.20, recency: 0.20, recovery: 0.15, streak: 0.10, frequency: 0.10 }, capacity: { capacity: 0.40, cashflow: 0.30, rhythm: 0.20, lump: 0.10 } } as const;
export const BAND_LINES = [0.20, 0.40, 0.60, 0.80] as const;   // emerging < 0.20 <= known < 0.40 <= trusted < 0.60 <= respected < 0.80 <= elder (lib/trust.ts scoreToBand)
export const FAVOURABLE_LINE = 0.40;
export type Band = "emerging" | "known" | "trusted" | "respected" | "elder";
export const bandOf = (s: number): Band => (s < 0.20 ? "emerging" : s < 0.40 ? "known" : s < 0.60 ? "trusted" : s < 0.80 ? "respected" : "elder");
export const confidenceOf = (signals: number | null, ageDays: number, cold: boolean): { band: string; score: number } =>
  cold || (signals ?? 0) < 3 ? { band: "low", score: 0.15 } : (signals ?? 0) < 10 ? { band: "moderate", score: 0.45 } : ageDays < 30 ? { band: "moderate", score: 0.55 } : (signals ?? 0) >= 20 && ageDays >= 30 ? { band: "very_high", score: 0.90 } : { band: "high", score: 0.75 };

type Rec = Record<string, number | boolean | null | undefined> | null;
export type TrustCase = { label: string; behaviour: Rec; capacity: Rec; signalsProcessed: number | null; accountAgeDays: number; circleMultiplier?: number };
const num = (r: Rec, k: string) => (r && typeof r[k] === "number" ? (r[k] as number) : null);

/** The existing computation, mirrored (missing -> 0). */
export function existingTrust(c: TrustCase): { behaviouralScore: number; capacityScore: number; raw: number; confidence: { band: string; score: number }; score: number; band: Band } {
  const b = c.behaviour, m = c.capacity, W = TRUST_WEIGHTS;
  const behaviouralScore = Math.max(0, Math.min(1, ((num(b, "success_ratio") ?? 0) * W.behaviour.success + (num(b, "consistency_score") ?? 0) * W.behaviour.consistency + (num(b, "recency_weighted_score") ?? 0) * W.behaviour.recency
    + (1 - (num(b, "failure_ratio") ?? 0)) * W.behaviour.recovery + Math.min(1, (num(b, "current_streak") ?? 0) / 10) * W.behaviour.streak + Math.min(1, (num(b, "activity_frequency_score") ?? 0) / 2) * W.behaviour.frequency) * (c.circleMultiplier ?? 1)));
  const capacityScore = Math.max(0, Math.min(1, (num(m, "capacity_score") ?? 0) * W.capacity.capacity + (num(m, "cashflow_stability_score") ?? 0) * W.capacity.cashflow + (num(m, "income_rhythm_score") ?? 0) * W.capacity.rhythm + Math.min(1, (num(m, "max_lump_sum_capacity") ?? 0) / 100_000) * W.capacity.lump));
  const raw = Math.min(1, behaviouralScore * W.behaviouralShare + capacityScore * W.capacityShare);
  const confidence = confidenceOf(c.signalsProcessed, c.accountAgeDays, !!(b && b.is_cold_start === true));
  const score = Math.min(1, raw * confidence.score);
  return { behaviouralScore, capacityScore, raw, confidence, score, band: bandOf(score) };
}

export type ThreeState = "measured_favourable" | "measured_unfavourable" | "insufficient";
export type Comparison = {
  label: string; sampleSize: number | null; confidence: string;
  existing: { score: number; band: Band; missingInputsReadAsZero: number; missingFailureRatioReadsAsPerfectRecovery: boolean };
  proposed: { state: ThreeState; band: Band | null; existing_output: { score: number; band: Band }; insufficientInputs: string[]; reason: string };
  bandDifference: "none" | "band_withheld" | "band_withheld_and_existing_was_favourable";
  misleading: string[];
};

export function compareTrustTreatment(c: TrustCase): Comparison {
  const ex = existingTrust(c);
  const states = trustInputStates(c.behaviour, c.capacity);
  const notMeasured = states.inputs.filter(i => i.state !== "measured");
  const missingZero = states.inputs.filter(i => i.state === "unknown").length;
  const favourableByDefault = states.inputs.some(i => i.reads_as_favourable);
  const misleading: string[] = [];
  if (favourableByDefault) misleading.push("an unmeasured or insufficient input is read as a favourable value (failure ratio -> perfect recovery, or an insufficient perfect success ratio)");
  if (notMeasured.length && ex.band === "emerging") misleading.push("a person with no evidence is shown the LOWEST band, which reads as measured poor behaviour");
  if (notMeasured.length && ex.band !== "emerging") misleading.push(`a band (${ex.band}) is shown although ${notMeasured.length} input(s) were not measured`);
  if (c.capacity === null && c.behaviour !== null) misleading.push("a missing capacity record costs up to 35% of the raw score as if capacity were measured at zero");
  const state: ThreeState = notMeasured.length ? "insufficient" : ex.score >= FAVOURABLE_LINE ? "measured_favourable" : "measured_unfavourable";
  const band = state === "insufficient" ? null : ex.band;
  return {
    label: c.label, sampleSize: c.signalsProcessed, confidence: ex.confidence.band,
    existing: { score: round(ex.score), band: ex.band, missingInputsReadAsZero: missingZero, missingFailureRatioReadsAsPerfectRecovery: states.inputs.find(i => i.input === "failure_ratio")?.state === "unknown" },
    proposed: { state, band, existing_output: { score: round(ex.score), band: ex.band }, insufficientInputs: notMeasured.map(i => `${i.input}:${i.state}`), reason: state === "insufficient" ? "at least one input is insufficient or unknown, so no band is asserted" : state === "measured_favourable" ? "all inputs measured; score at or above the existing known/trusted line" : "all inputs measured; score below the existing known/trusted line" },
    bandDifference: state === "insufficient" ? (ex.score >= FAVOURABLE_LINE ? "band_withheld_and_existing_was_favourable" : "band_withheld") : "none",
    misleading,
  };
}
const round = (n: number) => Math.round(n * 10000) / 10000;

/** The exact numerical choices the proposal leaves to the founder (nothing here is decided or implemented). */
export const decisionsRequired = [
  { id: "T1", decision: "Is 0.40 (the existing known/trusted line) the line between measured_unfavourable and measured_favourable?", options: "keep 0.40 / choose another existing band line (0.20, 0.60) / use a separate line", numeric: true },
  { id: "T2", decision: "May a person with SOME measured inputs and some insufficient ones receive a partial (component-level) band, and if so from what minimum number of measured inputs?", options: "no partial band (as proposed) / partial from N measured inputs (N is new)", numeric: true },
  { id: "T3", decision: "What does a consumer that needs a band (payout tie-break, gates) do with 'insufficient'?", options: "treat as lowest band (today's effect) / treat as 'no band' and skip the criterion / require a minimum evidence period", numeric: false },
  { id: "T4", decision: "Should the confidence factors (0.15/0.45/0.55/0.75/0.90) keep dampening a score that is shown at all?", options: "keep unchanged (proposed) / change", numeric: true },
  { id: "T5", decision: "Should a missing failure_ratio stop reading as a perfect recovery input in the (still withheld) numeric score?", options: "leave (score unchanged, band withheld) / change the formula (a score change)", numeric: true },
] as const;

// ── Stage 3B Task 3: the APPROVED founder decisions T1-T5, applied to STORED Trust rows for decision consumers ───────────────────────────────────────────────────────────────────────────────
// T1 keep the 0.40 boundary (FAVOURABLE_LINE). T2 no partial bands (any input not measured -> insufficient; no minimum number of measured inputs is invented). T3 insufficient = NO band; a consumer
// skips the criterion or refuses, and never reads "no band" as the lowest band. T4 the confidence factors are unchanged (the stored score already includes them). T5 the numeric score formula is
// unchanged and stays available for AUDIT, but the band is withheld when failure-ratio evidence is missing (and, by T2, when any other input is).
// The decision API below returns a band ONLY for a measured state. The audit score travels in a field whose name says so; decision code must never read it.
// ENFORCEMENT is behind its own default-OFF switch (TRUST_THREE_STATE_ENFORCEMENT): turning it on changes who holds a band today (e.g. established behaviour with a missing capacity record), so it is
// switched on deliberately, not by deployment. With the switch off, every consumer runs exactly its previous logic.
export const TRUST_THREE_STATE_SWITCH = "TRUST_THREE_STATE_ENFORCEMENT";
export const isTrustThreeStateEnforced = (env: Record<string, string | undefined> = process.env): boolean => env[TRUST_THREE_STATE_SWITCH] === "true";

export type StoredTrust = { chiuba_trust_score?: number | string | null; inputs_snapshot?: { evidence?: { input_states?: { inputs?: { input: string; state: string }[] } } } | null } | null | undefined;
export type TrustDecisionState = { state: ThreeState; band: Band | null; reasons: string[]; auditScoreNotForDecisions: number | null };

/** Pure. The three-state result of one stored Trust row. Fails closed: no row, or no recorded input states, is insufficient. */
export function trustStateFromStored(row: StoredTrust): TrustDecisionState {
  if (!row) return { state: "insufficient", band: null, reasons: ["no_trust_record"], auditScoreNotForDecisions: null };
  const raw = row.chiuba_trust_score; const score = raw == null || raw === "" ? null : Number(raw);
  const audit = score !== null && Number.isFinite(score) ? score : null;
  const inputs = row.inputs_snapshot?.evidence?.input_states?.inputs;
  if (!Array.isArray(inputs) || inputs.length === 0) return { state: "insufficient", band: null, reasons: ["input_states_not_recorded"], auditScoreNotForDecisions: audit };
  const reasons: string[] = [];
  const failure = inputs.find(i => i.input === "failure_ratio");
  if (!failure || failure.state !== "measured") reasons.push(`failure_ratio_${failure ? failure.state : "absent"}`);   // T5
  for (const i of inputs) if (i.state !== "measured" && i.input !== "failure_ratio") reasons.push(`${i.input}_${i.state}`);                  // T2: no partial bands
  if (reasons.length > 0 || audit === null) return { state: "insufficient", band: null, reasons: reasons.length ? reasons : ["no_score"], auditScoreNotForDecisions: audit };
  return { state: audit >= FAVOURABLE_LINE ? "measured_favourable" : "measured_unfavourable", band: bandOf(audit), reasons: [], auditScoreNotForDecisions: audit };
}

/** The ONLY thing a decision consumer may read: a band for a measured state, otherwise null. With enforcement off, callers keep their own legacy logic and never call this. */
export const decisionBand = (row: StoredTrust): Band | null => trustStateFromStored(row).band;

/** Ranking: the Trust-band criterion is SKIPPED for the whole set when any candidate has no band (a pairwise skip is not transitive; a per-person substitute value would be an invented rank). All-or-none. */
export function rankingBandsForSet(rows: Map<string, StoredTrust>): Map<string, Band | null> {
  const bands = new Map<string, Band | null>([...rows].map(([k, r]) => [k, decisionBand(r)]));
  if ([...bands.values()].some(b => b === null)) return new Map([...bands.keys()].map(k => [k, null]));
  return bands;
}
