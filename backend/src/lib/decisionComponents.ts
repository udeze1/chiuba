// Decision Snapshot alignment with the Stage 3 / 3B intelligence architecture. PURE: assembles, from inputs a decision ALREADY captured, a statement of which intelligence components contributed to it,
// which did not, what kind of information each was, and what was unknown. It adds no scoring, reads no database, calls no engine, and invents nothing: anything the decision did not capture is reported as
// "not_captured" instead of being filled in. It is stored inside the snapshot's existing `inputs` (key `intelligence_components`), so no schema change is needed and an old snapshot simply has no block
// (explainDecision reports that honestly). Components are never merged into one number: each keeps its own state.
//
// The kinds follow the product's separation of information:
//   verified_fact          recorded from the ledger / a verified record (a debt, a membership count, a completed contribution)
//   observed_behaviour     what the person was seen to do (contributions made / missed)
//   calculated_assessment  a stored output of an engine (Group Behaviour score, Trust)
//   unknown                nothing measured (never presented as known)

export const COMPONENT_BLOCK_VERSION = "intelligence-components-v2";   // v2 adds confidence, observation window and sufficiency per component; a v1 block (older snapshots) simply lacks them
export const COMPONENT_NAMES = ["obligation_evidence", "financial_capacity", "capital_intelligence", "group_behaviour", "group_health", "trust", "verified_identity", "financial_identity"] as const;
export type ComponentName = (typeof COMPONENT_NAMES)[number];
export type EvidenceKind = "verified_fact" | "observed_behaviour" | "calculated_assessment" | "unknown";
export type ComponentState = "measured" | "insufficient" | "unknown" | "not_used";

export type ComponentRole = {
  component: ComponentName | "emergency_fund_debt" | "group_membership_counts";
  contributed: boolean; kind: EvidenceKind | null; state: ComponentState;
  /** how many of the decision's subjects were in each state (ranking decides about several members at once) */
  subjects_by_state?: Partial<Record<Exclude<ComponentState, "not_used">, number>>;
  window?: string; version: string | null; as_of?: string | null; note: string;
  /** how confident the component's own stored output was, ONLY where the decision captured it (never a default, never inferred) */
  confidence?: { recorded: number; not_recorded: number; bands: Record<string, number>; scores?: { min: number | null; max: number | null }; cold_start_subjects: number };
  /** the period the component's output was observed over, ONLY where it was captured; an unknown start stays unknown (never replaced by a date) */
  observation?: { recorded: number; unknown: number; earliest_start: string | null; latest_end: string | null };
  /** whether the evidence behind the component was sufficient, as far as the decision captured it */
  sufficiency?: string;
};
export type ComponentBlock = {
  block_version: typeof COMPONENT_BLOCK_VERSION; decision_type: string; consumer: { name: string; reads: string };
  contributed: ComponentRole[]; did_not_contribute: ComponentName[];
  /** items the decision treated as zero / neutral because nothing was measured: recorded so they are never read as known */
  unknown_or_insufficient: { component: string; subjects: number; treated_as: string }[];
  not_captured: string[];
  /** captured values that contradict each other (they are excluded from the summaries above, not repaired) */
  inconsistent_inputs: string[];
  separation_note: string;
};

const SEPARATION = "Components are kept separate and are not merged into one number. A component that did not contribute is listed as such and no result is attributed to it.";
const countBy = (xs: string[]) => xs.reduce((a: Record<string, number>, s) => ((a[s] = (a[s] ?? 0) + 1), a), {});
const others = (used: ComponentName[]): ComponentName[] => COMPONENT_NAMES.filter(n => !used.includes(n));

/** What the decision captured about one Trust record. Every field beyond presence is optional: an older snapshot, or a record the engine did not compute, simply lacks them. */
export type TrustRecordFacts = { trust_evidence_recorded?: boolean | null; trust_confidence_band?: string | null; trust_confidence_score?: number | string | null; trust_window_start?: string | null; trust_window_end?: string | null; trust_cold_start?: boolean | null };
export type RankingMemberFacts = TrustRecordFacts & { made: number | null; missed: number | null; trust_row_present: boolean; behavior_row_present: boolean; trust_state?: "measured_favourable" | "measured_unfavourable" | "insufficient"; trust_computed_at?: string | null; behavior_computed_at?: string | null; behavior_window_start?: string | null; behavior_window_end?: string | null };

const ms = (v: string | null | undefined) => (v ? Date.parse(v) : NaN);
/** Confidence and observation summary of the Trust records a decision captured. Pure; contradictions are listed, not repaired. */
export function summariseTrustRecords(rows: TrustRecordFacts[], label = "trust"): { confidence: NonNullable<ComponentRole["confidence"]>; observation: NonNullable<ComponentRole["observation"]>; inconsistent: string[] } {
  const bands: Record<string, number> = {}; const scores: number[] = []; let confRecorded = 0, cold = 0, obsRecorded = 0; const starts: number[] = []; const ends: number[] = []; const inconsistent: string[] = [];
  let badConf = 0, badWindow = 0;
  for (const r of rows) {
    const evidence = r.trust_evidence_recorded === true;
    const hasConf = r.trust_confidence_band != null && r.trust_confidence_band !== "";
    if (hasConf && !evidence) { badConf++; }
    else if (hasConf && evidence) { confRecorded++; bands[r.trust_confidence_band as string] = (bands[r.trust_confidence_band as string] ?? 0) + 1; const sc = r.trust_confidence_score == null ? NaN : Number(r.trust_confidence_score); if (Number.isFinite(sc)) scores.push(sc); if (r.trust_cold_start === true) cold++; }
    const a = ms(r.trust_window_start), b = ms(r.trust_window_end);
    if (evidence && Number.isFinite(a) && Number.isFinite(b)) { if (a > b) badWindow++; else { obsRecorded++; starts.push(a); ends.push(b); } }
  }
  if (badConf) inconsistent.push(`${label}: ${badConf} record(s) carry a confidence value without the engine's evidence block, so the value could be a column default; treated as not recorded`);
  if (badWindow) inconsistent.push(`${label}: ${badWindow} record(s) have an observation window that ends before it starts; treated as unknown`);
  return {
    confidence: { recorded: confRecorded, not_recorded: rows.length - confRecorded, bands, scores: scores.length ? { min: Math.min(...scores), max: Math.max(...scores) } : { min: null, max: null }, cold_start_subjects: cold },
    observation: { recorded: obsRecorded, unknown: rows.length - obsRecorded, earliest_start: starts.length ? new Date(Math.min(...starts)).toISOString() : null, latest_end: ends.length ? new Date(Math.max(...ends)).toISOString() : null },
    inconsistent,
  };
}

/** The payout ranking reads: in-group contribution history, the lifetime Group Behaviour score and the Trust band. It does NOT read capacity, capital, group health or Financial Identity. */
export function rankingComponents(members: RankingMemberFacts[], opts: { threeStateTrust: boolean; engineVersion: string; trustTreatment: string | null }): ComponentBlock {
  const history = members.map(m => ((m.made ?? 0) + (m.missed ?? 0)) > 0 ? "measured" : "unknown");
  const behaviour = members.map(m => m.behavior_row_present ? "measured" : "unknown");
  const trust = members.map(m => opts.threeStateTrust ? (m.trust_state === "insufficient" || !m.trust_state ? "insufficient" : "measured") : m.trust_row_present ? "measured" : "unknown");
  const bState = (s: string[]) => (s.every(x => x === "measured") ? "measured" : s.every(x => x !== "measured") ? (s.includes("insufficient") ? "insufficient" : "unknown") : "insufficient") as ComponentState;
  const newest = (xs: (string | null | undefined)[]) => xs.filter((x): x is string => !!x).sort().slice(-1)[0] ?? null;
  const unknown: ComponentBlock["unknown_or_insufficient"] = [];
  const h = countBy(history), b = countBy(behaviour), t = countBy(trust);
  if (h.unknown) unknown.push({ component: "obligation_evidence", subjects: h.unknown, treated_as: "neutral contribution consistency 0.5 (no in-group history yet)" });
  if (b.unknown) unknown.push({ component: "group_behaviour", subjects: b.unknown, treated_as: "score 0 (no lifetime Group Behaviour row)" });
  if (t.unknown) unknown.push({ component: "trust", subjects: t.unknown, treated_as: "score 0 (no Trust row)" });
  if (t.insufficient) unknown.push({ component: "trust", subjects: t.insufficient, treated_as: "no band; the Trust-band criterion is skipped for the whole set (T3)" });
  const tsum = summariseTrustRecords(members);
  const bw = members.filter(m => m.behavior_row_present).map(m => ({ a: ms(m.behavior_window_start), b: ms(m.behavior_window_end) }));
  const bGood = bw.filter(x => Number.isFinite(x.a) && Number.isFinite(x.b) && x.a <= x.b);
  const bBad = bw.filter(x => Number.isFinite(x.a) && Number.isFinite(x.b) && x.a > x.b).length;
  const behaviourObs = { recorded: bGood.length, unknown: members.length - bGood.length, earliest_start: bGood.length ? new Date(Math.min(...bGood.map(x => x.a))).toISOString() : null, latest_end: bGood.length ? new Date(Math.max(...bGood.map(x => x.b))).toISOString() : null };
  const inconsistent = [...tsum.inconsistent, ...(bBad ? [`group_behaviour: ${bBad} record(s) have an observation window that ends before it starts; treated as unknown`] : [])];
  const trustSufficiency = opts.threeStateTrust
    ? `three-state treatment: ${t.measured ?? 0} measured, ${t.insufficient ?? 0} insufficient (no band), ${t.unknown ?? 0} unknown`
    : "not assessed in this decision: the legacy path reads the stored score without its input states, so sufficiency of the evidence behind it is not recorded here";
  return {
    block_version: COMPONENT_BLOCK_VERSION, decision_type: "payout_ranking", consumer: { name: "payout_ranking", reads: "contribution history, lifetime Group Behaviour score, Trust band, seeded draw" },
    contributed: [
      { component: "obligation_evidence", contributed: true, kind: "observed_behaviour", state: bState(history), subjects_by_state: h, version: null, note: "contributions made and missed inside this group" },
      { component: "group_behaviour", contributed: true, kind: "calculated_assessment", state: bState(behaviour), subjects_by_state: b, window: "lifetime", version: null, as_of: newest(members.map(m => m.behavior_computed_at)), observation: behaviourObs, note: "stored lifetime Group Behaviour score" },
      { component: "trust", contributed: true, kind: "calculated_assessment", state: bState(trust), subjects_by_state: t, window: "30_day", version: opts.trustTreatment, as_of: newest(members.map(m => m.trust_computed_at)), confidence: tsum.confidence, observation: tsum.observation, sufficiency: trustSufficiency, note: opts.threeStateTrust ? "three-state treatment applied: an insufficient Trust record gives no band, never a low band" : "legacy treatment: the stored band is used as stored (three-state enforcement was off)" },
    ],
    did_not_contribute: others(["obligation_evidence", "group_behaviour", "trust"]),
    unknown_or_insufficient: unknown,
    not_captured: [
      ...(tsum.confidence.not_recorded ? [`trust confidence for ${tsum.confidence.not_recorded} member(s): the Trust record was not computed by the evidence-recording engine, so its confidence is unknown (not defaulted)`] : []),
      ...(tsum.observation.unknown ? [`trust observation window for ${tsum.observation.unknown} member(s): unknown (not replaced by a date)`] : []),
      ...(behaviourObs.unknown ? [`group behaviour observation window for ${behaviourObs.unknown} member(s): not stored`] : []),
    ],
    inconsistent_inputs: inconsistent,
    separation_note: SEPARATION,
  };
}

export type EligibilityKind = "group_create" | "group_join" | "group_lead_transfer";
/** Eligibility decisions read verified facts (outstanding Emergency Fund debt, group counts) and, for creating a group, the stored Trust score. */
export function eligibilityComponents(action: EligibilityKind, f: { trust_row_present?: boolean } & TrustRecordFacts & { trust_state?: string }, engineVersion: string): ComponentBlock {
  const usesTrust = action === "group_create";
  const contributed: ComponentRole[] = [
    { component: "emergency_fund_debt", contributed: true, kind: "verified_fact", state: "measured", version: null, note: "outstanding Emergency Fund debt recorded against the person" },
    { component: "group_membership_counts", contributed: true, kind: "verified_fact", state: "measured", version: null, note: action === "group_lead_transfer" ? "groups currently led" : "active memberships / groups led" },
  ];
  const unknown: ComponentBlock["unknown_or_insufficient"] = [];
  const inconsistentAll: string[] = [];
  if (usesTrust) {
    const present = f.trust_row_present === true;
    const tsum = present ? summariseTrustRecords([f]) : null;
    inconsistentAll.push(...(tsum?.inconsistent ?? []));
    contributed.push({ component: "trust", contributed: true, kind: present ? "calculated_assessment" : "unknown", state: present ? "measured" : "unknown", window: "30_day", version: null,
      ...(tsum ? { confidence: tsum.confidence, observation: tsum.observation } : {}), sufficiency: f.trust_state ? `three-state treatment: ${f.trust_state}` : "not assessed in this decision: the legacy create rule reads the score only",
      note: "stored Trust score compared with the minimum for creating a group" });
    if (!present) unknown.push({ component: "trust", subjects: 1, treated_as: "score 0 (no Trust row)" });
  }
  return {
    block_version: COMPONENT_BLOCK_VERSION, decision_type: action, consumer: { name: action, reads: usesTrust ? "outstanding debt, group counts, stored Trust score" : "outstanding debt, group counts" },
    contributed, did_not_contribute: others(usesTrust ? ["trust"] : []), unknown_or_insufficient: unknown,
    not_captured: usesTrust && !f.trust_state ? ["whether the stored Trust record's input states were sufficient (the legacy create rule reads the score only)"] : [],
    inconsistent_inputs: inconsistentAll,
    separation_note: SEPARATION,
  };
}

export type StoredSnapshot = { id: string; decision_type: string; category: string; subject_user_id: string | null; group_id: string | null; decided_at: string; outcome: string; inputs: Record<string, unknown> | null; engine_version: string; policy_versions: Record<string, unknown> | null; thresholds: Record<string, unknown> | null; reason_codes: string[]; explanation: string; missing_evidence: unknown[] | null; evidence_refs?: unknown[] | null; source_timestamps: Record<string, unknown> | null; responsible_process: string };

/** Answers the thirteen explanation questions from the STORED snapshot only (never from today's data). What the snapshot does not hold is reported as "not_recorded", never guessed. */
export function explainDecision(s: StoredSnapshot) {
  const block = (s.inputs?.intelligence_components ?? null) as ComponentBlock | null;
  const NR = "not_recorded";
  return {
    what_was_decided: { decision_type: s.decision_type, category: s.category, outcome: s.outcome },
    subject: { user_id: s.subject_user_id, group_id: s.group_id },
    decided_at: s.decided_at,
    evidence_available: { evidence_refs: s.evidence_refs ?? [], source_timestamps: s.source_timestamps ?? {} },
    components_that_contributed: block ? block.contributed : NR,
    components_that_did_not_contribute: block ? block.did_not_contribute : NR,
    unknown_or_insufficient: block ? block.unknown_or_insufficient : NR,
    missing_evidence: s.missing_evidence ?? [],
    rules_and_versions: { engine_version: s.engine_version, policy_versions: s.policy_versions ?? {}, thresholds: s.thresholds ?? {}, component_block_version: block ? block.block_version : NR },
    observation_period: block ? block.contributed.map(c => ({ component: c.component, window: c.window ?? null, as_of: c.as_of ?? null, observed: c.observation ?? "not_captured_in_this_block_version" })) : NR,
    confidence: block ? (block.contributed.find(c => c.component === "trust")?.confidence ?? "not_captured_in_this_block_version") : NR,
    evidence_sufficiency: block ? block.contributed.map(c => ({ component: c.component, sufficiency: c.sufficiency ?? "not_captured_in_this_block_version" })) : NR,
    inconsistent_inputs: block ? (block.inconsistent_inputs ?? []) : NR,
    resulting_assessment: { outcome: s.outcome, reason_codes: s.reason_codes },
    downstream_consumer: block ? block.consumer : NR,
    why: s.explanation,
    reproducible_from_stored_inputs: Array.isArray((s.inputs as { members?: unknown[] } | null)?.members) || (s.inputs !== null && typeof s.inputs === "object" && Object.keys(s.inputs).some(k => k.endsWith("_ef_debt") || k === "outstanding_ef_debt")),
    responsible_process: s.responsible_process,
  };
}
