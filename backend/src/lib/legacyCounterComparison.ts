import type { ClassifiedObligation } from "./obligationClassification";

// Stage 3 / I-04: READ-ONLY comparison of a member's legacy contribution counters with what the obligation evidence derives, for a dry-run report before any migration of
// consumers. It decides nothing and changes nothing: promotion-on-default, the early-payout rule, ranking, removal and the Group Behaviour score keep reading the legacy
// counters until a founder decision moves them. NOT imported by any module yet (observer; the guard in tests/intelligence/decision-consumers keeps it that way).
//
// What the legacy counters are (groupCycles.ts / routes/groups.ts): total_contributions_missed is incremented once when a missed claim is made and NEVER decremented (a later
// recovery adds to total_contributions_made as well); consecutive_missed_cycles is reset to 0 by any payment; both are lifetime-in-group, undated, and unaware of exemptions.
// So the counter answers "was a miss EVER recorded", which equals the evidence's originalDefault - not "is anything unpaid now" and not "is the member responsible".

export type LegacyCounters = { made: number; missed: number; consecutiveMissed?: number };
export type CounterComparison = {
  legacy: LegacyCounters;
  evidence: { originalDefaults: number; personalDefaults: number; exemptedDefaults: number; recoveredDefaults: number; unrecoveredNow: number; inFlight: number; derivedMade: number; undecided: number };
  /** Reasons the legacy counter and the evidence give different answers to "should this member be treated as having defaulted?". Empty = they agree. */
  disagreements: { code: "exempted_miss_still_counted" | "recovered_miss_still_blocks" | "miss_in_flight_counted" | "counter_ahead_of_evidence" | "counter_behind_evidence" | "made_differs"; detail: string }[];
  /** What the legacy rule `missed > 0` says versus what the evidence says about a CURRENT, personal, unrecovered default. */
  legacyTreatsAsDefaulter: boolean;
  evidenceTreatsAsCurrentPersonalDefaulter: boolean | null;     // null = no assessable evidence
};

const PAID = new Set(["early", "on_time", "late_within_grace", "late_after_grace_undetected", "recovered"]);

export function compareLegacyCounters(legacy: LegacyCounters, classified: ClassifiedObligation[]): CounterComparison {
  const seen = new Set<string>(); const obs = classified.filter(o => !seen.has(o.obligationId) && seen.add(o.obligationId));
  const originalDefaults = obs.filter(o => o.originalDefault).length;
  const personalDefaults = obs.filter(o => o.personalDefault).length;
  const exemptedDefaults = obs.filter(o => o.originalDefault && !o.personalDefault && o.cls !== "missed_payment_in_flight").length;
  const recoveredDefaults = obs.filter(o => o.cls === "recovered").length;
  const unrecoveredNow = obs.filter(o => o.cls === "missed_unrecovered" && o.personalDefault).length;
  const inFlight = obs.filter(o => o.cls === "missed_payment_in_flight").length;
  const derivedMade = obs.filter(o => PAID.has(o.cls)).length;
  const undecided = obs.filter(o => !o.assessable).length;
  const d: CounterComparison["disagreements"] = [];
  if (exemptedDefaults > 0) d.push({ code: "exempted_miss_still_counted", detail: `${exemptedDefaults} miss(es) have a confirmed non-personal cause but the counter still counts them against the member` });
  if (recoveredDefaults > 0 && unrecoveredNow === 0) d.push({ code: "recovered_miss_still_blocks", detail: `${recoveredDefaults} miss(es) were later paid; the counter never decreases, so a rule on 'missed > 0' still treats the member as in default` });
  if (inFlight > 0) d.push({ code: "miss_in_flight_counted", detail: `${inFlight} miss(es) were recorded while a payment claim existed; unresolved, not yet a personal default` });
  if (legacy.missed > originalDefaults) d.push({ code: "counter_ahead_of_evidence", detail: `counter ${legacy.missed} vs ${originalDefaults} original defaults in the evidence${undecided ? ` (${undecided} obligation(s) undecided)` : ""}` });
  if (legacy.missed < originalDefaults) d.push({ code: "counter_behind_evidence", detail: `counter ${legacy.missed} vs ${originalDefaults} original defaults in the evidence` });
  if (legacy.made !== derivedMade) d.push({ code: "made_differs", detail: `counter ${legacy.made} vs ${derivedMade} derived from payments` });
  const assessable = obs.filter(o => o.assessable).length;
  return {
    legacy, evidence: { originalDefaults, personalDefaults, exemptedDefaults, recoveredDefaults, unrecoveredNow, inFlight, derivedMade, undecided }, disagreements: d,
    legacyTreatsAsDefaulter: legacy.missed > 0,
    evidenceTreatsAsCurrentPersonalDefaulter: assessable === 0 ? null : unrecoveredNow > 0,
  };
}

// ── FD-01: every consumer of the legacy counters, and a per-decision comparison against the evidence ──────────────────────────────────────────────────────────────────────
// The counters stay as historical compatibility data. NO decision consumer is switched here. This registry is the complete list (a test fails if a new file starts reading a
// counter without being added), and compareDecisions shows, per member and group, where the counter-based decision and the evidence-based answer differ - the evidence needed
// before any consumer is moved (STAGE3_FOLLOWUP FD-01 step order: removal guard, promotion, early payout, ranking, Group Behaviour).
export const LEGACY_COUNTER_CONSUMERS: { file: string; reads: string; use: "decision" | "score" | "display_or_analytics" | "simulation" | "writer" }[] = [
  { file: "lib/groupCycles.ts", reads: "total_contributions_missed, consecutive_missed_cycles", use: "writer" },        // increments on a missed claim; the removal streak is decided here
  { file: "routes/groups.ts", reads: "total_contributions_made, consecutive_on_time, consecutive_missed_cycles", use: "writer" },   // increments on a payment; resets the removal streak
  { file: "lib/payoutEngine.ts", reads: "total_contributions_missed, total_contributions_made, consecutive_on_time", use: "decision" },   // promotion trigger, candidate ranking, perfect-record milestone
  { file: "lib/rules.ts", reads: "total_contributions_missed, total_contributions_made", use: "decision" },              // early-payout rule, activation ranking consistency
  { file: "lib/groupBehavior.ts", reads: "total_contributions_missed, total_contributions_made, consecutive_on_time", use: "score" },   // lifetime Group Behaviour score
  { file: "lib/groupHealth.ts", reads: "groups.total_contributions_missed", use: "score" },                                // group completion rate -> Health
  { file: "lib/analytics.ts", reads: "groups.total_contributions_missed", use: "display_or_analytics" },
  { file: "lib/businessMetrics.ts", reads: "group_members counters", use: "display_or_analytics" },
  { file: "routes/admin.ts", reads: "group_members counters", use: "display_or_analytics" },
  { file: "routes/adminOps.ts", reads: "group_members counters", use: "display_or_analytics" },
  { file: "lib/devEdition/simulation.ts", reads: "counters", use: "simulation" },
  { file: "lib/legacyCounterComparison.ts", reads: "(this module: comparison only)", use: "display_or_analytics" },
  { file: "lib/intelligenceEvidenceView.ts", reads: "group_members counters (report only)", use: "display_or_analytics" },
  { file: "lib/intelligenceActivation.ts", reads: "group_members counters (Stage 3B Task 7: readiness evaluation compares them with the dated evidence; decides no member outcome)", use: "display_or_analytics" },
  { file: "lib/rankingEvidence.ts", reads: "group_members counters (report only: describes what the live ranking feeds in)", use: "display_or_analytics" },
];

export type DecisionComparison = {
  removal: { legacy: boolean; evidence: boolean | null; equivalent: boolean | null };
  promotion: { legacy: boolean; evidence: boolean | null; equivalent: boolean | null };
  earlyPayoutCleanHistory: { legacy: boolean; evidence: boolean | null; equivalent: boolean | null };
  divergences: string[];
  /** true only when every decision agrees AND there is assessable evidence. Never true on unknown evidence. */
  safeEquivalence: boolean;
};

/** Pure. The three counter-based decisions beside what the evidence says. `removalAfter` mirrors CONSECUTIVE_MISSES_BEFORE_REMOVAL (2) and is passed in, not owned here. */
export function compareDecisions(legacy: LegacyCounters, classified: ClassifiedObligation[], removalAfter = 2, minMade = 2): DecisionComparison {
  const seen = new Set<string>(); const obs = classified.filter(o => !seen.has(o.obligationId) && seen.add(o.obligationId)).sort((a, b) => a.cycleNumber - b.cycleNumber);
  const assessable = obs.filter(o => o.assessable);
  const unknown = assessable.length === 0;
  // trailing run of unrecovered PERSONAL defaults (an exempted, recovered or paid obligation breaks the run), the evidence analogue of consecutive_missed_cycles
  let run = 0; for (let i = obs.length - 1; i >= 0; i--) { const o = obs[i]; if (!o.assessable) continue; if (o.cls === "missed_unrecovered" && o.personalDefault) run++; else break; }
  const unrecoveredNow = obs.filter(o => o.cls === "missed_unrecovered" && o.personalDefault).length;
  const personalEver = obs.filter(o => o.personalDefault).length;
  const derivedMade = obs.filter(o => PAID.has(o.cls)).length;
  const mk = (l: boolean, e: boolean | null) => ({ legacy: l, evidence: e, equivalent: e === null ? null : l === e });
  const removal = mk((legacy.consecutiveMissed ?? 0) >= removalAfter, unknown ? null : run >= removalAfter);
  const promotion = mk(legacy.missed > 0, unknown ? null : unrecoveredNow > 0);
  const early = mk(legacy.made < minMade || legacy.missed > 0, unknown ? null : derivedMade < minMade || personalEver > 0);
  const c = compareLegacyCounters(legacy, classified);
  const divergences: string[] = [];
  if (removal.equivalent === false) divergences.push(removal.legacy ? "removal: the counter would remove, the evidence would not (recovered/exempted/in-flight miss)" : "removal: the evidence shows a run of unrecovered personal defaults the counter does not");
  if (promotion.equivalent === false) divergences.push(promotion.legacy ? "promotion: the counter blocks the recipient, the evidence shows nothing unpaid now (recovered or exempted miss)" : "promotion: the evidence shows an unpaid personal default the counter does not");
  if (early.equivalent === false) divergences.push(early.legacy ? "early payout: the counter fails the clean-history test, the evidence passes it (exempted miss or payments the counter lacks)" : "early payout: the evidence fails the clean-history test, the counter passes it");
  for (const d of c.disagreements) divergences.push(`counter: ${d.code}`);
  return { removal, promotion, earlyPayoutCleanHistory: early, divergences, safeEquivalence: !unknown && divergences.length === 0 };
}

/** Pure. Summarises many comparisons into the figures a founder needs before a switch: how many members each decision would change, and whether any evidence is unexplained. */
export function equivalenceSummary(list: DecisionComparison[]) {
  const n = (f: (d: DecisionComparison) => boolean) => list.filter(f).length;
  return {
    members: list.length, unknownEvidence: n(d => d.removal.evidence === null),
    wouldChange: { removal: n(d => d.removal.equivalent === false), promotion: n(d => d.promotion.equivalent === false), earlyPayoutCleanHistory: n(d => d.earlyPayoutCleanHistory.equivalent === false) },
    counterDriftCases: n(d => d.divergences.some(x => /counter_(ahead|behind)_of_evidence|made_differs/.test(x))),
    safeToSwitch: list.length > 0 && list.every(d => d.safeEquivalence),
  };
}
