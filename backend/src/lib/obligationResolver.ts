import type { ClassifiedObligation } from "./obligationClassification";
import { MIN_ASSESSABLE_OBLIGATIONS } from "./groupObligationEvidence";

// Stage 3B R3 (FD-01, I-12, I-16): the evidence-first / counter-fallback RESOLVER. For ONE member in ONE group it answers "what is this member's obligation record?" from exactly
// ONE source and says which, so a consumer can later move from the legacy counters to the obligation evidence without ever counting an obligation twice.
//
// NOT WIRED: no decision module imports this (tests/intelligence/decision-consumers). Switching any consumer to it is a separate founder-approved step (FD-01, staged). It changes no
// counter, score, rule, ranking, removal, promotion or early-payout behaviour.
//
// The rule (never combine the two sources):
//   - evidence UNAVAILABLE (null), EMPTY, or holding nothing decided (all pending / unknown timing)  -> COUNTERS (reason says why), or UNAVAILABLE if there are no counters either;
//   - the counters record MORE misses than the evidence knows about -> COUNTERS. The evidence is incomplete (e.g. a snapshot log that predates the history); using it would LOSE a recorded
//     miss, which would turn missing evidence into a favourable result. The miss history is never erased;
//   - otherwise -> EVIDENCE (each obligation counted once, recovery keeps its original miss, approved exemptions respected). It is "corroborated" when the counters agree, "evidence_only" when
//     no counters were supplied, and "evidence_ahead" when the evidence knows more misses than a (lossy, read-then-write) counter does.
// Values from the unused source are never added in: they appear only under \`informational\`, labelled, for comparison.
// The legacy counters cannot say which payments were recoveries, so under COUNTERS the number of distinct obligations is UNKNOWN (null); \`legacyAttempts\` is returned as an attempts figure
// that may count a recovered obligation twice (I-12), never as an obligation count.

export const OBLIGATION_RESOLVER_VERSION = "obligation-resolver-v1";
export type ResolverSource = "evidence" | "counters" | "unavailable";
export type ResolverCounters = { made: number; missed: number; consecutiveMissed?: number };

export type ResolvedObligations = {
  version: string;
  source: ResolverSource;
  reason: string;
  /** How reliable the evidence is for this member (informational even when the counters were used). */
  sufficiency: {
    evidenceObligations: number; decided: number; undecided: number; baselineOnly: number; liveBacked: number;
    floor: number; meetsFloor: boolean;
    corroboration: "corroborated" | "evidence_ahead" | "evidence_incomplete" | "no_counters" | "no_evidence";
  };
  /** Present only when source === "evidence": every obligation once. */
  obligations: { total: number; decided: number; fulfilled: number; recovered: number; originalDefaults: number; personalDefaults: number; exemptedDefaults: number; unrecoveredNow: number; inFlight: number; undecided: number;
    /** Stage 3B C: of the unrecovered personal defaults, those that may justify a NEW adverse decision (a DATED miss with nothing uncertain about it) versus those resting on an undated baseline snapshot or carrying a validation flag. */
    adverseQualified: number; adverseBaselineOnly: number; adverseUncertain: number } | null;
  /** The answers the legacy consumers ask for, from the SOURCE USED. null = this source cannot say. */
  answers: { anyDefaultEver: boolean | null; currentPersonalDefault: boolean | null; consecutiveUnrecoveredDefaults: number | null;
    /** Stage 3B C: the trailing run made only of QUALIFIED unrecovered defaults (the only run that may justify a new removal). */
    consecutiveQualifiedDefaults: number | null };
  /** Only when source === "counters": attempts as the counters imply them (made + missed). May count one recovered obligation twice. NOT an obligation count. */
  legacyAttempts: number | null;
  informational: { counters: ResolverCounters | null; evidenceOriginalDefaults: number | null; evidenceDerivedMade: number | null };
  notes: string[];
};

/** Stage 3B C: an unrecovered personal default may justify a NEW adverse decision only if its miss is DATED and nothing is uncertain about it (any flag other than "baseline_origin": validation problems, unknown times). A baseline-only or uncertain default stays visible but is not enough on its own. */
export const isAdverseQualified = (o: ClassifiedObligation): boolean => o.cls === "missed_unrecovered" && o.personalDefault && o.missBasis === "dated" && o.flags.every(f => f === "baseline_origin");

const PAID = new Set(["early", "on_time", "late_within_grace", "late_after_grace_undetected", "recovered"]);

export function resolveObligations(input: { counters: ResolverCounters | null; evidence: ClassifiedObligation[] | null }): ResolvedObligations {
  const seen = new Set<string>();
  const obs = (input.evidence ?? []).filter(o => !seen.has(o.obligationId) && seen.add(o.obligationId)).sort((a, b) => a.cycleNumber - b.cycleNumber);
  const decided = obs.filter(o => o.assessable);
  const undecided = obs.length - decided.length;
  const baselineOnly = obs.filter(o => o.flags.includes("baseline_origin")).length;
  const originalDefaults = obs.filter(o => o.originalDefault).length;
  const derivedMade = obs.filter(o => PAID.has(o.cls)).length;
  const c = input.counters;
  const base = {
    version: OBLIGATION_RESOLVER_VERSION,
    informational: { counters: c ? { ...c } : null, evidenceOriginalDefaults: input.evidence === null ? null : originalDefaults, evidenceDerivedMade: input.evidence === null ? null : derivedMade },
  };
  const sufficiencyBase = { evidenceObligations: obs.length, decided: decided.length, undecided, baselineOnly, liveBacked: obs.length - baselineOnly, floor: MIN_ASSESSABLE_OBLIGATIONS, meetsFloor: decided.length >= MIN_ASSESSABLE_OBLIGATIONS };
  const useCounters = (reason: string, corroboration: ResolvedObligations["sufficiency"]["corroboration"]): ResolvedObligations => c
    ? { ...base, source: "counters", reason, sufficiency: { ...sufficiencyBase, corroboration }, obligations: null,
        answers: { anyDefaultEver: c.missed > 0, currentPersonalDefault: null, consecutiveUnrecoveredDefaults: c.consecutiveMissed ?? null, consecutiveQualifiedDefaults: null }, legacyAttempts: c.made + c.missed,
        notes: ["Counters are a lifetime cache: they cannot say whether a miss was recovered or exempted, so the distinct obligation count and the current-default answer are unknown.", "legacyAttempts may count a recovered obligation twice (I-12)."] }
    : { ...base, source: "unavailable", reason: `${reason}; and no counters were supplied`, sufficiency: { ...sufficiencyBase, corroboration }, obligations: null, answers: { anyDefaultEver: null, currentPersonalDefault: null, consecutiveUnrecoveredDefaults: null, consecutiveQualifiedDefaults: null }, legacyAttempts: null, notes: ["Nothing is known about this member's obligations from either source; unknown is not 'clean'."] };

  if (input.evidence === null) return useCounters("evidence_unavailable: the obligation log could not be read", "no_evidence");
  if (obs.length === 0) return useCounters("no_evidence: the log holds no obligation for this member and group", "no_evidence");
  if (decided.length === 0) return useCounters("evidence_undecided: every obligation is pending or has unknown timing", "no_evidence");
  if (c && c.missed > originalDefaults) return useCounters(`evidence_incomplete: the counters record ${c.missed} miss(es) but the evidence knows ${originalDefaults}; a recorded miss is never discarded`, "evidence_incomplete");

  const unrecoveredNow = obs.filter(o => o.cls === "missed_unrecovered" && o.personalDefault).length;
  let run = 0; for (let i = obs.length - 1; i >= 0; i--) { const o = obs[i]; if (!o.assessable) continue; if (o.cls === "missed_unrecovered" && o.personalDefault) run++; else break; }
  const corroboration: ResolvedObligations["sufficiency"]["corroboration"] = !c ? "no_counters" : c.missed === originalDefaults ? "corroborated" : "evidence_ahead";
  let qrun = 0; for (let i = obs.length - 1; i >= 0; i--) { const o = obs[i]; if (!o.assessable) continue; if (isAdverseQualified(o)) qrun++; else break; }
  const unrecoveredList = obs.filter(o => o.cls === "missed_unrecovered" && o.personalDefault);
  return {
    ...base, source: "evidence",
    reason: corroboration === "corroborated" ? "evidence_corroborated_by_counters" : corroboration === "evidence_ahead" ? "evidence_knows_more_misses_than_the_counters" : "evidence_only",
    sufficiency: { ...sufficiencyBase, corroboration },
    obligations: {
      total: obs.length, decided: decided.length, fulfilled: derivedMade, recovered: obs.filter(o => o.cls === "recovered").length, originalDefaults,
      personalDefaults: obs.filter(o => o.personalDefault).length, exemptedDefaults: obs.filter(o => o.originalDefault && !o.personalDefault && o.cls !== "missed_payment_in_flight").length,
      unrecoveredNow, inFlight: obs.filter(o => o.cls === "missed_payment_in_flight").length, undecided,
      adverseQualified: unrecoveredList.filter(isAdverseQualified).length, adverseBaselineOnly: unrecoveredList.filter(o => o.missBasis === "baseline").length, adverseUncertain: unrecoveredList.filter(o => o.missBasis === "dated" && !isAdverseQualified(o)).length,
    },
    answers: { anyDefaultEver: originalDefaults > 0, currentPersonalDefault: unrecoveredNow > 0, consecutiveUnrecoveredDefaults: run, consecutiveQualifiedDefaults: qrun },
    legacyAttempts: null,
    notes: [`Each of the ${obs.length} obligation(s) is counted once; a recovered obligation keeps its original miss.`, ...(baselineOnly > 0 ? [`${baselineOnly} obligation(s) come from the baseline snapshot: their status is known but not when it happened.`] : []), ...(decided.length < MIN_ASSESSABLE_OBLIGATIONS ? [`fewer than ${MIN_ASSESSABLE_OBLIGATIONS} decided obligations: counts are exact, rates over this member should be read as unknown.`] : [])],
  };
}
