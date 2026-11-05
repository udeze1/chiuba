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

export const COMPONENT_BLOCK_VERSION = "intelligence-components-v1";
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
};
export type ComponentBlock = {
  block_version: typeof COMPONENT_BLOCK_VERSION; decision_type: string; consumer: { name: string; reads: string };
  contributed: ComponentRole[]; did_not_contribute: ComponentName[];
  /** items the decision treated as zero / neutral because nothing was measured: recorded so they are never read as known */
  unknown_or_insufficient: { component: string; subjects: number; treated_as: string }[];
  not_captured: string[];
  separation_note: string;
};

const SEPARATION = "Components are kept separate and are not merged into one number. A component that did not contribute is listed as such and no result is attributed to it.";
const countBy = (xs: string[]) => xs.reduce((a: Record<string, number>, s) => ((a[s] = (a[s] ?? 0) + 1), a), {});
const others = (used: ComponentName[]): ComponentName[] => COMPONENT_NAMES.filter(n => !used.includes(n));

export type RankingMemberFacts = { made: number | null; missed: number | null; trust_row_present: boolean; behavior_row_present: boolean; trust_state?: "measured_favourable" | "measured_unfavourable" | "insufficient"; trust_computed_at?: string | null; behavior_computed_at?: string | null };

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
  return {
    block_version: COMPONENT_BLOCK_VERSION, decision_type: "payout_ranking", consumer: { name: "payout_ranking", reads: "contribution history, lifetime Group Behaviour score, Trust band, seeded draw" },
    contributed: [
      { component: "obligation_evidence", contributed: true, kind: "observed_behaviour", state: bState(history), subjects_by_state: h, version: null, note: "contributions made and missed inside this group" },
      { component: "group_behaviour", contributed: true, kind: "calculated_assessment", state: bState(behaviour), subjects_by_state: b, window: "lifetime", version: null, as_of: newest(members.map(m => m.behavior_computed_at)), note: "stored lifetime Group Behaviour score" },
      { component: "trust", contributed: true, kind: "calculated_assessment", state: bState(trust), subjects_by_state: t, window: "30_day", version: opts.trustTreatment, as_of: newest(members.map(m => m.trust_computed_at)), note: opts.threeStateTrust ? "three-state treatment applied: an insufficient Trust record gives no band, never a low band" : "legacy treatment: the stored band is used as stored (three-state enforcement was off)" },
    ],
    did_not_contribute: others(["obligation_evidence", "group_behaviour", "trust"]),
    unknown_or_insufficient: unknown,
    not_captured: ["trust confidence band", "observation period start (only the read time and each score's computed time were captured)"],
    separation_note: SEPARATION,
  };
}

export type EligibilityKind = "group_create" | "group_join" | "group_lead_transfer";
/** Eligibility decisions read verified facts (outstanding Emergency Fund debt, group counts) and, for creating a group, the stored Trust score. */
export function eligibilityComponents(action: EligibilityKind, f: { trust_row_present?: boolean }, engineVersion: string): ComponentBlock {
  const usesTrust = action === "group_create";
  const contributed: ComponentRole[] = [
    { component: "emergency_fund_debt", contributed: true, kind: "verified_fact", state: "measured", version: null, note: "outstanding Emergency Fund debt recorded against the person" },
    { component: "group_membership_counts", contributed: true, kind: "verified_fact", state: "measured", version: null, note: action === "group_lead_transfer" ? "groups currently led" : "active memberships / groups led" },
  ];
  const unknown: ComponentBlock["unknown_or_insufficient"] = [];
  if (usesTrust) {
    const present = f.trust_row_present === true;
    contributed.push({ component: "trust", contributed: true, kind: present ? "calculated_assessment" : "unknown", state: present ? "measured" : "unknown", window: "30_day", version: null, note: "stored Trust score compared with the minimum for creating a group" });
    if (!present) unknown.push({ component: "trust", subjects: 1, treated_as: "score 0 (no Trust row)" });
  }
  return {
    block_version: COMPONENT_BLOCK_VERSION, decision_type: action, consumer: { name: action, reads: usesTrust ? "outstanding debt, group counts, stored Trust score" : "outstanding debt, group counts" },
    contributed, did_not_contribute: others(usesTrust ? ["trust"] : []), unknown_or_insufficient: unknown,
    not_captured: usesTrust ? ["whether the stored Trust record's input states were sufficient (the legacy create rule reads the score only)"] : [],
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
    observation_period: block ? block.contributed.map(c => ({ component: c.component, window: c.window ?? null, as_of: c.as_of ?? null })) : NR,
    confidence: block && block.not_captured.some(n => n.includes("confidence")) ? "not_captured_in_this_decision" : NR,
    resulting_assessment: { outcome: s.outcome, reason_codes: s.reason_codes },
    downstream_consumer: block ? block.consumer : NR,
    why: s.explanation,
    reproducible_from_stored_inputs: Array.isArray((s.inputs as { members?: unknown[] } | null)?.members) || (s.inputs !== null && typeof s.inputs === "object" && Object.keys(s.inputs).some(k => k.endsWith("_ef_debt") || k === "outstanding_ef_debt")),
    responsible_process: s.responsible_process,
  };
}
