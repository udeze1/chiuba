// Stage 3 completion / Area B (settled decision 1: unknown is not good, and unknown is not bad).
//
// The Trust formula (unchanged, founder-approved weights) reads a missing input as 0: `x ?? 0`. This module lists, for one computation, exactly which
// inputs were NOT MEASURED and were therefore read as zero, and in which direction that moves the score, so a stored score can always be told apart
// from "a measured zero". It is DESCRIPTIVE ONLY: it changes no input, weight, cap, band or decision. Changing how the formula treats an unmeasured
// input would change score outcomes and is a founder-approval item (see docs/stage3-review, Area B).
//
//   lowers   the formula rewards the input, so reading it as 0 lowers the score (an unmeasured positive trait scores like a measured absence of it)
//   raises   the formula uses (1 - input) or counts the input as good when low, so reading it as 0 RAISES the score (an unmeasured failure ratio scores like a
//            measured perfect record) - the opposite hazard, recorded with the same weight of attention
export type UnknownInput = { input: string; source: "behaviour" | "capacity"; read_as: 0; effect_of_reading_as_zero: "lowers" | "raises"; weight_in_component: number };

type Bm = Record<string, unknown> | null | undefined;

const BEHAVIOUR: [string, string, "lowers" | "raises", number][] = [
  ["success_ratio", "success_ratio", "lowers", 0.25],
  ["consistency_score", "consistency_score", "lowers", 0.20],
  ["recency_weighted_score", "recency_weighted_score", "lowers", 0.20],
  ["failure_ratio", "failure_ratio", "raises", 0.15],          // recovery input = 1 - failure_ratio
  ["current_streak", "current_streak", "lowers", 0.10],
  ["activity_frequency_score", "activity_frequency_score", "lowers", 0.10],
];
const CAPACITY: [string, string, "lowers" | "raises", number][] = [
  ["capacity_score", "capacity_score", "lowers", 0.40],
  ["cashflow_stability_score", "cashflow_stability_score", "lowers", 0.30],
  ["income_rhythm_score", "income_rhythm_score", "lowers", 0.20],
  ["max_lump_sum_capacity", "max_lump_sum_capacity", "lowers", 0.10],
];

export function unknownTrustInputs(bm: Bm, cm: Bm): { behaviourRecordMissing: boolean; capacityRecordMissing: boolean; unknown: UnknownInput[] } {
  const out: UnknownInput[] = [];
  for (const [name, col, eff, w] of BEHAVIOUR) if (bm?.[col] == null) out.push({ input: name, source: "behaviour", read_as: 0, effect_of_reading_as_zero: eff, weight_in_component: w });
  for (const [name, col, eff, w] of CAPACITY) if (cm?.[col] == null) out.push({ input: name, source: "capacity", read_as: 0, effect_of_reading_as_zero: eff, weight_in_component: w });
  return { behaviourRecordMissing: !bm, capacityRecordMissing: !cm, unknown: out };
}

// FD-05: three states for every Trust input, stored beside the existing list. DESCRIPTIVE ONLY - the formula still reads a missing input as 0 and uses every computed ratio as is.
//   measured      the input was computed from enough evidence (a real value, including a real 0, and including a favourable one)
//   insufficient  a number exists but it was computed from fewer signals than the cold-start line (success/failure ratio, streak, frequency): it is not evidence yet
//   unknown       NULL / no record: nothing was measured
// `reads_as_favourable` marks the cases where the unchanged formula turns not-measured evidence into a GOOD result: a missing or insufficient failure ratio (recovery input
// 1 - failure_ratio) and an insufficient success ratio of 1.0. Such a result is never "favourable-measured"; only a MEASURED favourable value is.
export type InputState = "measured" | "insufficient" | "unknown";
export type InputStateEntry = { input: string; state: InputState; reads_as_favourable: boolean };

export function trustInputStates(bm: Bm, cm: Bm): { inputs: InputStateEntry[]; coldStart: boolean; note: string } {
  const cold = !!bm && (bm.is_cold_start === true || bm.minimum_signals_reached === false);
  const SAMPLE_BASED = new Set(["success_ratio", "failure_ratio", "current_streak", "activity_frequency_score"]);
  const out: InputStateEntry[] = [];
  for (const [name, col] of BEHAVIOUR) {
    const v = bm?.[col];
    const state: InputState = v == null ? "unknown" : cold && SAMPLE_BASED.has(name) ? "insufficient" : "measured";
    const favourable = name === "failure_ratio" ? state !== "measured" : name === "success_ratio" ? state === "insufficient" && Number(v) >= 1 : false;
    out.push({ input: name, state, reads_as_favourable: favourable });
  }
  for (const [name, col] of CAPACITY) out.push({ input: name, state: cm?.[col] == null ? "unknown" : "measured", reads_as_favourable: false });
  return { inputs: out, coldStart: cold, note: "Descriptive. The Trust formula, weights, bands and confidence dampener are unchanged; an insufficient or unknown input still contributes as the formula reads it." };
}
