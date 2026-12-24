import { rankingComponents, eligibilityComponents } from "./decisionComponents";
import { createHash } from "node:crypto";
import { supabase } from "./supabase";
import { payoutRankCriteria, rankByCriteria, TRUST_BAND_RANK } from "./payoutRanking";
import { payoutDrawSeed, drawKey } from "./payoutDraw";
import { scoreToBand } from "./trust";
import { trustStateFromStored, isTrustThreeStateEnforced, type Band } from "./trustThreeState";
import { getRotationInfo } from "./groupRotation";
import { getOutstandingDebtSummary } from "./emergencyFundDebt";
import { countGroupsLed, countActiveMemberships } from "./groupLimits";
import { ENFORCEMENT_RULES, enforceRules, rankPayoutOrder, MIN_SCORE_GROUP_CREATE, type RuleResult } from "./rules";
import { GROUP_LIMITS, GROUP_CONTRIBUTION_LIMITS, BANDS_ALLOWED_TO_CREATE_GROUP } from "../config/groupSavingsConfig";

// ── Stage 2: decision snapshots (docs/STAGE2_DECISION_SNAPSHOTS_DESIGN.md) ───────────────────────────────────────────────────────────────────────────────
// This module only RECORDS and EXPLAINS decisions. It changes no score, rule, threshold, ranking or eligibility: the ranking below is the SAME pure engine
// (payoutRanking.ts / payoutDraw.ts / scoreToBand) applied to the SAME inputs rankPayoutOrder reads, and the leadership rules reproduced here are the two
// that enforceRules("group_lead_transfer") applies. Nothing is written unless ENABLE_DECISION_SNAPSHOTS=true (default off).

export const decisionSnapshotsEnabled = () => process.env.ENABLE_DECISION_SNAPSHOTS === "true";

export const PAYOUT_RANKING_ENGINE_VERSION = "payout-rank-lexicographic-v1";
export const LEADERSHIP_ENGINE_VERSION = "leadership-eligibility-v1";
/** Annotation only (never a decision rule): a stored score computed longer ago than this is reported as stale in the snapshot. */
export const STALE_AFTER_HOURS = 48;

export type SnapshotCandidate = {
  subject_user_id: string; member_id: string | null; eligible: boolean; exclusion_reasons: { rule: string; detail: string }[];
  inputs: Record<string, unknown>; criteria: { name: string; value: number; direction: "desc" | "asc" }[]; draw_key: [number, number] | null; rank: number | null;
};
export type SnapshotHeader = {
  decision_key: string; category: "ranking" | "promotion" | "leadership" | "eligibility" | "group"; decision_type: string;
  subject_user_id?: string | null; group_id?: string | null; rotation_number?: number | null; cycle_number?: number | null; decided_at: string;
  outcome: string; outcome_detail: Record<string, unknown>; inputs: Record<string, unknown>; evidence_refs?: unknown[]; engine_version: string;
  policy_versions?: Record<string, unknown>; thresholds?: Record<string, unknown>; reason_codes: string[]; explanation: string; missing_evidence?: unknown[];
  source_timestamps?: Record<string, unknown>; responsible_process: string;
};
export class DecisionSnapshotError extends Error {
  constructor(message: string, readonly sqlstate?: string) { super(message); this.name = "DecisionSnapshotError"; }
}

const stable = (v: unknown): string => JSON.stringify(v, (_k, x) => (x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.entries(x as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b))) : x));
export const digest16 = (v: unknown) => createHash("sha256").update(stable(v)).digest("hex").slice(0, 16);

/** The single writer: header + candidates in one atomic database call, idempotent by decision_key. Throws if the snapshot was not safely persisted. */
export async function recordDecisionSnapshot(header: SnapshotHeader, candidates: SnapshotCandidate[] = []): Promise<{ snapshotId: string; replayed: boolean }> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (supabase as any).rpc("record_decision_snapshot", { p_header: header, p_candidates: candidates });
  if (error) throw new DecisionSnapshotError(`decision snapshot not recorded: ${error.message}`, error.code);
  const row = Array.isArray(data) ? data[0] : data;
  if (!row?.snapshot_id) throw new DecisionSnapshotError("decision snapshot not recorded: empty answer");
  return { snapshotId: row.snapshot_id as string, replayed: row.replayed === true };
}

// ── 1. Payout ranking ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

export type CapturedRankingMember = {
  member_id: string; user_id: string; made: number | null; missed: number | null; joined_at: string | null;
  trust_row_present: boolean; trust_score: number | null; trust_computed_at: string | null;
  behavior_row_present: boolean; behavior_score: number | null; behavior_computed_at: string | null; migration_paid_claim: boolean;
  /** Added by migration 20261105110000; absent in snapshots taken before it. Reported only for a Trust record carrying the engine's evidence block (a column default is not a measurement); otherwise null = unknown. */
  trust_evidence_recorded?: boolean | null; trust_confidence_band?: string | null; trust_confidence_score?: number | string | null; trust_window_start?: string | null; trust_window_end?: string | null; trust_model_version?: number | null; trust_cold_start?: boolean | null;
  behavior_window_start?: string | null; behavior_window_end?: string | null;
  /** Stage 3B Task 3 (only present when TRUST_THREE_STATE_ENFORCEMENT was on at decision time): the three-state result of this member's stored Trust row. */
  trust_state?: "measured_favourable" | "measured_unfavourable" | "insufficient"; trust_band_decision?: Band | null; trust_reasons?: string[];
};
export type CapturedRankingInputs = { read_at: string; group_id: string; migration_checkpoint_id: string | null; members: CapturedRankingMember[]; /** true only when the three-state Trust treatment applied to this decision; absent for every earlier snapshot, which therefore reproduce exactly as before */ trust_three_state?: boolean };

/** PURE. Same arithmetic as rules.ts rankPayoutOrder, over captured inputs. No database access, no clock. */
export function buildPayoutRanking(captured: CapturedRankingInputs, rotationNumber: number, decidedAtIso: string) {
  const seed = payoutDrawSeed(captured.group_id, rotationNumber);
  const migrated = !!captured.migration_checkpoint_id && rotationNumber === 1;
  const missing: unknown[] = [];
  const decidedMs = Date.parse(decidedAtIso);
  const stale = (iso: string | null) => iso !== null && decidedMs - Date.parse(iso) > STALE_AFTER_HOURS * 3600_000;

  // Stage 3B Task 3: the three-state treatment is applied EXACTLY as the live ranking applies it (lib/trustThreeState rankingBandsForSet): the Trust-band criterion is skipped for the WHOLE eligible set if any
  // eligible member has no band. An audit-only score never enters the criteria. Snapshots without the flag take the unchanged path below.
  const enforced = captured.trust_three_state === true;
  const eligibleMembers = captured.members.filter(m => !(migrated && m.migration_paid_claim));
  const trustSkipped = enforced && eligibleMembers.some(m => !m.trust_band_decision);
  const candidates: SnapshotCandidate[] = [];
  const entries: { entity: { userId: string; memberId: string }; criteria: ReturnType<typeof payoutRankCriteria> }[] = [];
  for (const m of captured.members) {
    const base = { made: m.made ?? 0, missed: m.missed ?? 0, trust_score_stored: m.trust_score, trust_computed_at: m.trust_computed_at, behavior_score_stored: m.behavior_score, behavior_computed_at: m.behavior_computed_at };
    if (migrated && m.migration_paid_claim) {
      candidates.push({ subject_user_id: m.user_id, member_id: m.member_id, eligible: false, exclusion_reasons: [{ rule: "MIGRATION_ALREADY_PAID", detail: "claimed to have received a real-world payout before joining Chiuba (initial rotation only)" }], inputs: base, criteria: [], draw_key: null, rank: null });
      continue;
    }
    const totalAttempts = (m.made ?? 0) + (m.missed ?? 0);
    const consistency = totalAttempts > 0 ? (m.made ?? 0) / totalAttempts : 0.5;
    const behaviorScore = m.behavior_score ?? 0;
    const trustScore = m.trust_score ?? 0;
    const band = scoreToBand(trustScore);
    const decisionBand: Band | null = enforced ? (trustSkipped ? null : (m.trust_band_decision ?? null)) : band;
    const dk = drawKey(seed, m.user_id);
    if (enforced) { if (!m.trust_band_decision) missing.push({ user_id: m.user_id, item: "trust_band", status: "insufficient", reasons: m.trust_reasons ?? [], note: "no band: the Trust-band criterion is skipped for the whole set, not read as the lowest band" }); }
    else if (!m.trust_row_present) missing.push({ user_id: m.user_id, item: "trust_score", status: "missing", treated_as: 0, note: "the live ranking uses 0 when no Trust row exists" });
    else if (stale(m.trust_computed_at)) missing.push({ user_id: m.user_id, item: "trust_score", status: "stale", computed_at: m.trust_computed_at });
    if (!m.behavior_row_present) missing.push({ user_id: m.user_id, item: "group_behavior_score", status: "missing", treated_as: 0, note: "the live ranking uses 0 when no lifetime Group Behaviour row exists" });
    else if (stale(m.behavior_computed_at)) missing.push({ user_id: m.user_id, item: "group_behavior_score", status: "stale", computed_at: m.behavior_computed_at });
    if (totalAttempts === 0) missing.push({ user_id: m.user_id, item: "in_group_contribution_history", status: "none_yet", treated_as: "neutral consistency 0.5" });
    const criteria = payoutRankCriteria({ groupBehaviorScore: behaviorScore, contributionConsistency: consistency, completedContributionHistory: m.made ?? 0, trustBand: decisionBand, drawKey: dk });
    const names = ["group_behavior_score", "contribution_consistency", "completed_contribution_history", "trust_band_rank", "draw_key_hi", "draw_key_lo"];
    candidates.push({
      subject_user_id: m.user_id, member_id: m.member_id, eligible: true, exclusion_reasons: [],
      inputs: { ...base, ...(enforced ? { trust_state: m.trust_state ?? "insufficient", trust_band_decision: m.trust_band_decision ?? null, trust_criterion_skipped: trustSkipped, trust_band_rank: decisionBand === null ? null : TRUST_BAND_RANK[decisionBand], trust_score_audit_only: m.trust_score } : { trust_score_used: trustScore, trust_band: band, trust_band_rank: TRUST_BAND_RANK[band] }), behavior_score_used: behaviorScore, contribution_consistency: consistency, completed_contribution_history: m.made ?? 0 },
      criteria: criteria.map((c, i) => ({ name: names[i], value: c.value, direction: c.direction })), draw_key: [dk[0], dk[1]], rank: null,
    });
    entries.push({ entity: { userId: m.user_id, memberId: m.member_id }, criteria });
  }
  const ranked = rankByCriteria(entries);
  const order = ranked.map((r, idx) => ({ userId: r.userId, memberId: r.memberId, position: idx + 1 }));
  for (const o of order) { const c = candidates.find(x => x.subject_user_id === o.userId)!; c.rank = o.position; }
  return { candidates, order, missing, seed };
}

/** Reads the stored Trust rows the live ranking reads (rules.ts rankPayoutOrder: by user, last row wins) and attaches each member's three-state result. Throws on a read failure: an actioned decision must not be recorded on guessed inputs. */
async function withThreeStateTrust(captured: CapturedRankingInputs): Promise<CapturedRankingInputs> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (supabase as any).from("trust_engine").select("user_id, chiuba_trust_score, inputs_snapshot").in("user_id", captured.members.map(m => m.user_id));
  if (error) throw new DecisionSnapshotError(`trust states unreadable: ${error.message}`, error.code);
  const byUser = new Map<string, unknown>(((data ?? []) as { user_id: string }[]).map(r => [r.user_id, r]));
  return { ...captured, trust_three_state: true, members: captured.members.map(m => { const t = trustStateFromStored(byUser.get(m.user_id) as never); return { ...m, trust_state: t.state, trust_band_decision: t.band, trust_reasons: t.reasons }; }) };
}

export type RecordedPayoutOrder = { order: { userId: string; memberId: string; position: number }[]; snapshotId: string; replayed: boolean };

/**
 * Decides the payout order from ONE consistent read (decision_payout_ranking_inputs is a single statement, hence a single database snapshot), records it, and
 * returns it. The recorded inputs are exactly the ranked inputs. Fails closed: if the snapshot cannot be persisted this throws and the caller must not proceed.
 * `purpose` separates unrelated uses (activation today); the key also carries a digest of the inputs, so an identical retry returns the same snapshot while
 * genuinely different inputs are a new decision.
 */
export async function decidePayoutOrderRecorded(groupId: string, opts: { purpose: string; decisionType?: string; responsibleProcess: string; now?: () => Date }): Promise<RecordedPayoutOrder> {
  const rotation = await getRotationInfo(groupId);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (supabase as any).rpc("decision_payout_ranking_inputs", { p_group_id: groupId });
  if (error || !data) throw new DecisionSnapshotError(`payout ranking inputs unreadable: ${error?.message ?? "empty"}`, error?.code);
  let captured = data as CapturedRankingInputs;
  if (isTrustThreeStateEnforced()) captured = await withThreeStateTrust(captured);   // Stage 3B Task 3; fails closed (throws) if the Trust rows cannot be read
  const decidedAt = (opts.now ? opts.now() : new Date()).toISOString();
  const built = buildPayoutRanking(captured, rotation.rotationNumber, decidedAt);
  const inputsForRecord = { group_id: groupId, rotation_number: rotation.rotationNumber, migration_checkpoint_id: captured.migration_checkpoint_id, members: captured.members, ...(captured.trust_three_state ? { trust_three_state: true } : {}) };
  const key = `payout_ranking:${opts.purpose}:${groupId}:rotation-${rotation.rotationNumber}:${digest16(inputsForRecord)}`;
  const eligible = built.candidates.filter(c => c.eligible).length;
  const excluded = built.candidates.length - eligible;
  const header: SnapshotHeader = {
    decision_key: key, category: "ranking", decision_type: opts.decisionType ?? `payout_order_${opts.purpose}`, group_id: groupId, rotation_number: rotation.rotationNumber, decided_at: decidedAt,
    outcome: "order_decided", outcome_detail: { order: built.order.map(o => ({ user_id: o.userId, position: o.position })) },
    inputs: { ...inputsForRecord, intelligence_components: rankingComponents(captured.members, { threeStateTrust: captured.trust_three_state === true, engineVersion: PAYOUT_RANKING_ENGINE_VERSION, trustTreatment: captured.trust_three_state ? "trust-three-state-v1" : null }) },
    evidence_refs: captured.members.flatMap(m => [{ type: "trust_engine", user_id: m.user_id, as_of: m.trust_computed_at }, { type: "group_behavior_metrics", user_id: m.user_id, window: "lifetime", as_of: m.behavior_computed_at }]),
    engine_version: PAYOUT_RANKING_ENGINE_VERSION,
    policy_versions: { ranking_engine: PAYOUT_RANKING_ENGINE_VERSION, draw: "payout-draw-sha256-v1", trust_band_function: "scoreToBand-v1", ...(captured.trust_three_state ? { trust_treatment: "trust-three-state-v1 (T1 0.40, T2 no partial bands, T3 no band when insufficient, T4 confidence unchanged, T5 failure-ratio evidence required)" } : {}) },
    thresholds: { criteria_order: ["group_behavior_score desc", "contribution_consistency desc", "completed_contribution_history desc", "trust_band_rank desc", "draw_key asc"], trust_band_rank: TRUST_BAND_RANK, trust_band_cutoffs: { known: 0.2, trusted: 0.4, respected: 0.6, elder: 0.8 }, draw_seed: built.seed, neutral_consistency_without_history: 0.5, missing_score_treated_as: 0 },
    reason_codes: ["PAYOUT_RANK_LEXICOGRAPHIC", ...(excluded > 0 ? ["CANDIDATE_EXCLUDED"] : [])],
    explanation: `Payout order for rotation ${rotation.rotationNumber}: ${eligible} eligible member(s) ranked by Group Behaviour score, then in-group contribution consistency, then completed contributions, then Trust band, then a reproducible seeded draw (${built.seed}).${excluded > 0 ? ` ${excluded} member(s) were excluded.` : ""}`,
    missing_evidence: built.missing, source_timestamps: { inputs_read_at: captured.read_at }, responsible_process: opts.responsibleProcess,
  };
  const rec = await recordDecisionSnapshot(header, built.candidates);
  return { order: built.order, snapshotId: rec.snapshotId, replayed: rec.replayed };
}

// ── 2. Eligibility and leadership decisions ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
// Records what enforceRules decided for group_create, group_join and group_lead_transfer, with the inputs those rules read (captured BEFORE the rule runs) and a
// PURE reproduction of the action-specific rules. The live decision is always the authority; the reproduction proves the stored inputs explain it. Rules that run
// BEFORE the action rules inside enforceRules (risk-state restriction, liveness) are outside this scope: a block by one of them is recorded as such.
// early_payout eligibility and promotion-on-default are NOT recorded here (register D-S2-02/D-S2-08: their policy is unresolved).

export type EligibilityAction = "group_create" | "group_join" | "group_lead_transfer";
type EfDebt = { hasOutstanding: boolean; totalOutstanding: number; debtCount: number };
export type LeadershipInputs = { outstanding_ef_debt: EfDebt; groups_led_now: number; max_groups_led: number };
export type JoinInputs = { outstanding_ef_debt: EfDebt; active_memberships: number; max_active_groups: number };
export type CreateInputs = {
  trust_row_present: boolean; trust_score_used: number | null; trust_band: string;
  /** Stage 3B Task 3, only when the three-state treatment applied: 'insufficient' means no band and no decision-grade score (trust_score_used is null, trust_band is "none"). */
  trust_three_state?: boolean; trust_state?: "measured_favourable" | "measured_unfavourable" | "insufficient"; trust_reasons?: string[]; trust_score_audit_only?: number | null; min_score_group_create: number; bands_allowed_to_create: string[];
  /** Added with the component block: confidence and observation window of the stored Trust record, ONLY when it carries the engine's evidence block (otherwise absent = unknown). */
  trust_evidence_recorded?: boolean; trust_confidence_band?: string | null; trust_confidence_score?: number | string | null; trust_window_start?: string | null; trust_window_end?: string | null; trust_cold_start?: boolean | null;
  outstanding_ef_debt: EfDebt; requested_contribution: number; band_ceiling: number | null; groups_led_now: number; max_groups_led: number; active_memberships: number; max_active_groups: number;
};
export type EligibilityInputs = LeadershipInputs | JoinInputs | CreateInputs;

export async function captureLeadershipInputs(userId: string): Promise<LeadershipInputs> {
  const [debt, led] = await Promise.all([getOutstandingDebtSummary(userId), countGroupsLed(userId)]);
  return { outstanding_ef_debt: debt, groups_led_now: led, max_groups_led: GROUP_LIMITS.MAX_GROUPS_LED_BY_USER };
}
export async function captureJoinInputs(userId: string): Promise<JoinInputs> {
  const [debt, active] = await Promise.all([getOutstandingDebtSummary(userId), countActiveMemberships(userId)]);
  return { outstanding_ef_debt: debt, active_memberships: active, max_active_groups: GROUP_LIMITS.MAX_ACTIVE_GROUPS_PER_USER };
}
export async function captureCreateInputs(userId: string, requestedContribution: number): Promise<CreateInputs> {
  const [{ data: te }, debt, led, active] = await Promise.all([
    supabase.from("trust_engine").select("chiuba_trust_score, inputs_snapshot, confidence_band, confidence_score, window_start, window_end, is_cold_start").eq("user_id", userId).maybeSingle(),
    getOutstandingDebtSummary(userId), countGroupsLed(userId), countActiveMemberships(userId),
  ]);
  // confidence / window are reported only for a row the engine really computed (its evidence block is present); a column default is not a measurement
  const ev = !!(te as { inputs_snapshot?: { evidence?: unknown } } | null)?.inputs_snapshot?.evidence;
  const tdetail = te && ev ? { trust_evidence_recorded: true, trust_confidence_band: (te as any).confidence_band ?? null, trust_confidence_score: (te as any).confidence_score ?? null, trust_window_start: (te as any).window_start ?? null, trust_window_end: (te as any).window_end ?? null, trust_cold_start: (te as any).is_cold_start ?? null } : { trust_evidence_recorded: false };
  if (isTrustThreeStateEnforced()) {
    const ts = trustStateFromStored(te as never); const insufficient = ts.state === "insufficient";
    return {
      trust_row_present: !!te, trust_score_used: insufficient ? null : ts.auditScoreNotForDecisions, trust_band: insufficient ? "none" : (ts.band as string), min_score_group_create: MIN_SCORE_GROUP_CREATE, bands_allowed_to_create: [...BANDS_ALLOWED_TO_CREATE_GROUP],
      outstanding_ef_debt: debt, requested_contribution: requestedContribution, band_ceiling: insufficient ? null : ((GROUP_CONTRIBUTION_LIMITS as Record<string, number>)[ts.band as string] ?? null),
      groups_led_now: led, max_groups_led: GROUP_LIMITS.MAX_GROUPS_LED_BY_USER, active_memberships: active, max_active_groups: GROUP_LIMITS.MAX_ACTIVE_GROUPS_PER_USER,
      trust_three_state: true, trust_state: ts.state, trust_reasons: ts.reasons, trust_score_audit_only: ts.auditScoreNotForDecisions, ...tdetail,
    };
  }
  const score = Number((te?.chiuba_trust_score as number | string | null | undefined) ?? 0);     // rules.ts getUserTrustScore: a missing row reads as 0
  const band = scoreToBand(score);
  return {
    trust_row_present: !!te, trust_score_used: score, trust_band: band, min_score_group_create: MIN_SCORE_GROUP_CREATE, bands_allowed_to_create: [...BANDS_ALLOWED_TO_CREATE_GROUP],
    outstanding_ef_debt: debt, requested_contribution: requestedContribution, band_ceiling: (GROUP_CONTRIBUTION_LIMITS as Record<string, number>)[band] ?? null,
    groups_led_now: led, max_groups_led: GROUP_LIMITS.MAX_GROUPS_LED_BY_USER, active_memberships: active, max_active_groups: GROUP_LIMITS.MAX_ACTIVE_GROUPS_PER_USER, ...tdetail,
  };
}

type Repro = { allowed: boolean; ruleId: string | null; reasonCode: string };
// Rule ids are read lazily (not at import time) so modules that import this file keep working under tests that mock ./rules with a partial factory.
const RULES = () => ENFORCEMENT_RULES;

/** PURE. The action-specific rules of enforceRules, in the same order. */
export function reproduceLeadershipDecision(i: LeadershipInputs): Repro {
  if (i.outstanding_ef_debt.hasOutstanding) return { allowed: false, ruleId: RULES().EMERGENCY_FUND_DEBT_BLOCK, reasonCode: "EF_DEBT_OUTSTANDING" };
  if (i.groups_led_now >= i.max_groups_led) return { allowed: false, ruleId: RULES().MAX_GROUPS_LED_EXCEEDED, reasonCode: "LEADERSHIP_LIMIT_REACHED" };
  return { allowed: true, ruleId: null, reasonCode: "ALL_LEADERSHIP_RULES_PASSED" };
}
export function reproduceJoinDecision(i: JoinInputs): Repro {
  if (i.outstanding_ef_debt.hasOutstanding) return { allowed: false, ruleId: RULES().EMERGENCY_FUND_DEBT_BLOCK, reasonCode: "EF_DEBT_OUTSTANDING" };
  if (i.active_memberships >= i.max_active_groups) return { allowed: false, ruleId: RULES().MAX_ACTIVE_GROUPS_EXCEEDED, reasonCode: "ACTIVE_GROUP_LIMIT_REACHED" };
  return { allowed: true, ruleId: null, reasonCode: "ALL_JOIN_RULES_PASSED" };
}
export function reproduceCreateDecision(i: CreateInputs): Repro {
  if (i.trust_three_state && i.trust_state === "insufficient") return { allowed: false, ruleId: RULES().TRUST_GROUP_CREATE, reasonCode: "TRUST_EVIDENCE_INSUFFICIENT" };   // Stage 3B Task 3: no band, so not assessable
  if ((i.trust_score_used ?? 0) < i.min_score_group_create) return { allowed: false, ruleId: RULES().TRUST_GROUP_CREATE, reasonCode: "TRUST_BELOW_CREATE_MINIMUM" };
  if (!i.bands_allowed_to_create.includes(i.trust_band)) return { allowed: false, ruleId: RULES().TRUST_GROUP_CREATE, reasonCode: "BAND_NOT_ALLOWED_TO_CREATE" };
  if (i.outstanding_ef_debt.hasOutstanding) return { allowed: false, ruleId: RULES().EMERGENCY_FUND_DEBT_BLOCK, reasonCode: "EF_DEBT_OUTSTANDING" };
  if (i.requested_contribution > 0 && i.band_ceiling !== null && i.requested_contribution > i.band_ceiling) return { allowed: false, ruleId: RULES().GROUP_CONTRIBUTION_CEILING, reasonCode: "CONTRIBUTION_ABOVE_BAND_CEILING" };
  if (i.groups_led_now >= i.max_groups_led) return { allowed: false, ruleId: RULES().MAX_GROUPS_LED_EXCEEDED, reasonCode: "LEADERSHIP_LIMIT_REACHED" };
  if (i.active_memberships >= i.max_active_groups) return { allowed: false, ruleId: RULES().MAX_ACTIVE_GROUPS_EXCEEDED, reasonCode: "ACTIVE_GROUP_LIMIT_REACHED" };
  return { allowed: true, ruleId: null, reasonCode: "ALL_CREATE_RULES_PASSED" };
}
/** Plain wording for each reproduced reason code (the explanation is built from codes and recorded inputs only; nothing is invented). */
const REASON_TEXT: Record<string, string> = {
  EF_DEBT_OUTSTANDING: "an Emergency Fund balance is still outstanding", LEADERSHIP_LIMIT_REACHED: "already leading the maximum number of groups",
  ACTIVE_GROUP_LIMIT_REACHED: "already in the maximum number of groups", TRUST_BELOW_CREATE_MINIMUM: "the stored Trust score is below the minimum to create a group", TRUST_EVIDENCE_INSUFFICIENT: "the Trust evidence is insufficient, so no band can be assigned and group creation cannot be assessed yet",
  BAND_NOT_ALLOWED_TO_CREATE: "the Trust band is not allowed to create a group", CONTRIBUTION_ABOVE_BAND_CEILING: "the contribution is above the ceiling for the Trust band",
};
const reproduce = (a: EligibilityAction, i: EligibilityInputs): Repro => a === "group_create" ? reproduceCreateDecision(i as CreateInputs) : a === "group_join" ? reproduceJoinDecision(i as JoinInputs) : reproduceLeadershipDecision(i as LeadershipInputs);
const scope = (a: EligibilityAction): string[] => { const R = RULES(); return a === "group_create"
  ? [R.TRUST_GROUP_CREATE, R.EMERGENCY_FUND_DEBT_BLOCK, R.GROUP_CONTRIBUTION_CEILING, R.MAX_GROUPS_LED_EXCEEDED, R.MAX_ACTIVE_GROUPS_EXCEEDED]
  : a === "group_join" ? [R.EMERGENCY_FUND_DEBT_BLOCK, R.MAX_ACTIVE_GROUPS_EXCEEDED] : [R.EMERGENCY_FUND_DEBT_BLOCK, R.MAX_GROUPS_LED_EXCEEDED]; };

export type LiveRuleResult = { allowed: boolean; ruleId: string | null; reason: string };

/** Records one eligibility decision. `requestKey` makes an in-request retry return the same snapshot. */
export async function recordEligibilityDecision(p: {
  action: EligibilityAction; userId: string; groupId?: string | null; decisionType: string; requestKey: string; inputs: EligibilityInputs; live: LiveRuleResult; responsibleProcess: string; now?: () => Date;
}): Promise<{ snapshotId: string; replayed: boolean; consistent: boolean }> {
  const reproduced = reproduce(p.action, p.inputs);
  const outOfScope = !p.live.allowed && (p.live.ruleId === null || !scope(p.action).includes(p.live.ruleId));   // blocked by a rule that runs before the action rules
  const consistent = outOfScope ? true : reproduced.allowed === p.live.allowed && reproduced.ruleId === p.live.ruleId;
  const decidedAt = (p.now ? p.now() : new Date()).toISOString();
  const codes = outOfScope ? ["BLOCKED_BY_RULE_OUTSIDE_SNAPSHOT_SCOPE", reproduced.reasonCode] : consistent ? [reproduced.reasonCode] : [reproduced.reasonCode, "INPUTS_CHANGED_DURING_DECISION"];
  const category = p.action === "group_lead_transfer" ? "leadership" : "eligibility";
  const what = p.action === "group_create" ? "create a group" : p.action === "group_join" ? "join a group" : "lead";
  const rec = await recordDecisionSnapshot({
    decision_key: `${category}:${p.decisionType}:${p.groupId ?? "none"}:${p.userId}:${p.requestKey}:${digest16({ inputs: p.inputs, live: p.live })}`, category, decision_type: p.decisionType,
    subject_user_id: p.userId, group_id: p.groupId ?? null, decided_at: decidedAt, outcome: p.live.allowed ? "eligible" : "ineligible",
    outcome_detail: { action: p.action, live_decision: p.live, reproduced_from_inputs: reproduced, consistent, out_of_scope_block: outOfScope },
    inputs: { ...p.inputs, intelligence_components: eligibilityComponents(p.action, (({ trust_row_present, trust_state, trust_evidence_recorded, trust_confidence_band, trust_confidence_score, trust_window_start, trust_window_end, trust_cold_start }) => ({ trust_row_present, trust_state, trust_evidence_recorded, trust_confidence_band, trust_confidence_score, trust_window_start, trust_window_end, trust_cold_start }))(p.inputs as CreateInputs), LEADERSHIP_ENGINE_VERSION) }, evidence_refs: [{ type: "group_emergency_fund_debts", user_id: p.userId }, { type: "group_members", user_id: p.userId }, { type: "trust_engine", user_id: p.userId }],
    engine_version: LEADERSHIP_ENGINE_VERSION,
    policy_versions: { action: p.action, rule_ids_in_scope: scope(p.action), engine: LEADERSHIP_ENGINE_VERSION },
    thresholds: p.action === "group_create" ? { min_score_group_create: (p.inputs as CreateInputs).min_score_group_create, max_groups_led: (p.inputs as CreateInputs).max_groups_led, max_active_groups: (p.inputs as CreateInputs).max_active_groups }
      : p.action === "group_join" ? { max_active_groups: (p.inputs as JoinInputs).max_active_groups } : { MAX_GROUPS_LED_BY_USER: (p.inputs as LeadershipInputs).max_groups_led },
    reason_codes: codes,
    explanation: p.live.allowed
      ? `Eligible to ${what}: the action rules passed on the recorded inputs (${reproduced.reasonCode}).`
      : outOfScope ? `Not eligible to ${what}: blocked by rule ${p.live.ruleId ?? "unknown"} that is evaluated before the action rules (not reproduced here). Action rules on the recorded inputs would give: ${reproduced.reasonCode}.`
      : `Not eligible to ${what}: ${REASON_TEXT[reproduced.reasonCode] ?? reproduced.reasonCode} (${reproduced.reasonCode}, rule ${reproduced.ruleId}).`,
    missing_evidence: p.action === "group_create" && !(p.inputs as CreateInputs).trust_row_present ? [{ item: "trust_score", status: "missing", treated_as: 0, note: "the create rule reads 0 when no Trust row exists" }] : [],
    source_timestamps: { inputs_captured_at: decidedAt }, responsible_process: p.responsibleProcess,
  });
  return { ...rec, consistent };
}

/** Compatibility wrapper kept for the leadership hand-over. */
export async function recordLeadershipDecision(p: {
  userId: string; groupId: string; decisionType: string; requestKey: string; inputs: LeadershipInputs; live: LiveRuleResult; responsibleProcess: string; now?: () => Date;
}) { return recordEligibilityDecision({ ...p, action: "group_lead_transfer" }); }

/**
 * enforceRules plus its snapshot. Switch off: exactly enforceRules. Switch on: inputs are captured BEFORE the rule runs, the live decision is recorded, and an
 * APPROVAL whose snapshot cannot be persisted throws DecisionSnapshotError (the caller must not proceed). A refusal changes nothing, so its snapshot is best-effort.
 */
export async function enforceRulesRecorded(userId: string, action: EligibilityAction, ctx: { groupId?: string; amount?: number }, rec: { requestKey: string; process: string; decisionType: string }): Promise<RuleResult & { snapshotId?: string }> {
  if (!decisionSnapshotsEnabled()) return enforceRules(userId, action, ctx);
  const inputs = await (action === "group_create" ? captureCreateInputs(userId, ctx.amount ?? 0) : action === "group_join" ? captureJoinInputs(userId) : captureLeadershipInputs(userId)).catch(() => null);
  const live = await enforceRules(userId, action, ctx);
  try {
    if (!inputs) throw new DecisionSnapshotError("eligibility inputs unreadable");
    const r = await recordEligibilityDecision({ action, userId, groupId: ctx.groupId ?? null, decisionType: rec.decisionType, requestKey: rec.requestKey, inputs, live: { allowed: live.allowed, ruleId: live.ruleId, reason: live.reason }, responsibleProcess: rec.process });
    return { ...live, snapshotId: r.snapshotId };
  } catch (e) {
    console.error(`[decision-snapshots] ${action} decision not recorded:`, (e as Error).message);
    if (live.allowed) throw e instanceof DecisionSnapshotError ? e : new DecisionSnapshotError(`decision snapshot not recorded: ${(e as Error).message}`);
    return live;
  }
}

// ── 2b. Leader succession (ranking, then the first candidate the leadership rule allows) ──────────────────────────────────────────────────────────────

/**
 * With the switch off this is exactly the old loop (rankPayoutOrder, first candidate passing group_lead_transfer). With it on, the ranking is recorded as one
 * snapshot (decision type leader_succession_ranking) and every candidate's leadership decision is recorded; the CHOSEN successor's record must persist (throws
 * DecisionSnapshotError otherwise, before anything is changed). `leavingMemberId` is skipped, exactly as the callers did.
 *
 * `proceedOnSnapshotFailure` is a NARROW exception for the one decision that is a rule consequence, not a request someone is waiting on: the automatic removal
 * of a defaulting leader (register D-S2-02). If RECORDING fails (a DecisionSnapshotError), the same rule is applied unrecorded (rankPayoutOrder, then enforceRules
 * for each candidate: exactly the switch-off path, no new successor logic) and the failure is RETURNED as `snapshotFailure` so the caller makes the gap durable.
 * Any other error (the rule engine itself failing) still throws.
 */
export type SuccessorSnapshotFailure = { message: string; sqlstate?: string; rankedOrder: { userId: string; memberId: string; position: number }[]; chosen: { userId: string; memberId: string; position: number } | null };
export async function decideSuccessor(p: { groupId: string; leavingMemberId: string; process: string; requestKey: string; proceedOnSnapshotFailure?: boolean }): Promise<{ successor: { userId: string; memberId: string; position: number } | null; rankingSnapshotId?: string; snapshotFailure?: SuccessorSnapshotFailure }> {
  type Cand = { userId: string; memberId: string; position: number };
  if (decisionSnapshotsEnabled()) {
    let rankingSnapshotId: string | undefined;
    try {
      const r = await decidePayoutOrderRecorded(p.groupId, { purpose: `succession-${p.leavingMemberId}`, decisionType: "leader_succession_ranking", responsibleProcess: p.process });
      rankingSnapshotId = r.snapshotId;
      for (const candidate of r.order) {
        if (candidate.memberId === p.leavingMemberId) continue;
        const rule = await enforceRulesRecorded(candidate.userId, "group_lead_transfer", { groupId: p.groupId }, { requestKey: `${p.requestKey}:${candidate.memberId}`, process: p.process, decisionType: "leader_succession_eligibility" });
        if (rule.allowed) return { successor: candidate, rankingSnapshotId };
      }
      return { successor: null, rankingSnapshotId };
    } catch (e) {
      if (!p.proceedOnSnapshotFailure || !(e instanceof DecisionSnapshotError)) throw e;
      // Narrow exception (see above): the SAME rule, unrecorded, and the failure handed back to the caller.
      const rankedOrder: Cand[] = await rankPayoutOrder(p.groupId);
      let chosen: Cand | null = null;
      for (const candidate of rankedOrder) {
        if (candidate.memberId === p.leavingMemberId) continue;
        if ((await enforceRules(candidate.userId, "group_lead_transfer", { groupId: p.groupId })).allowed) { chosen = candidate; break; }
      }
      console.error("[decision-snapshots] succession decision NOT recorded (removal proceeds, the gap is reported):", e.message);
      return { successor: chosen, rankingSnapshotId, snapshotFailure: { message: e.message, sqlstate: e.sqlstate, rankedOrder, chosen } };
    }
  }
  const ranked: Cand[] = await rankPayoutOrder(p.groupId);
  for (const candidate of ranked) {
    if (candidate.memberId === p.leavingMemberId) continue;
    const rule = await enforceRulesRecorded(candidate.userId, "group_lead_transfer", { groupId: p.groupId }, { requestKey: `${p.requestKey}:${candidate.memberId}`, process: p.process, decisionType: "leader_succession_eligibility" });
    if (rule.allowed) return { successor: candidate };
  }
  return { successor: null };
}

// ── 2c. Link a payout to the ranking decision that fixed its slot ───────────────────────────────────────────────────────────────────────────────────

/**
 * The latest activation-order snapshot of this group's current rotation, or null (legacy group / feature off / table absent / unreadable). A read; never gates a
 * payout. With `trace`, it also says where the payout recipient stood in that RECORDED order and whether the cycle being paid is that recipient's recorded slot, so a
 * later slot swap (promotion-on-default, which is not snapshotted) is visible instead of silently inherited. Activation runs once per rotation (it is refused once the
 * group is active), so the latest snapshot of the rotation is the one whose order was applied.
 */
export async function findOriginatingRankingDecision(groupId: string, trace?: { recipientUserId: string; currentCycle: number }): Promise<{ id: string; decided_at: string; recorded_position: number | null; slot_matches: boolean | null } | null> {
  if (!decisionSnapshotsEnabled()) return null;
  try {
    const rotation = await getRotationInfo(groupId);
    const { data, error } = await supabase.from("decision_snapshots").select("id, decided_at, outcome_detail").eq("group_id", groupId).eq("decision_type", "payout_order_activation").eq("rotation_number", rotation.rotationNumber).order("decided_at", { ascending: false }).limit(1);
    if (error) { console.error("[decision-snapshots] originating ranking lookup failed:", error.message); return null; }
    const row = (data ?? [])[0] as any; if (!row) return null;
    let recorded: number | null = null; let matches: boolean | null = null;
    if (trace) {
      const order = (row.outcome_detail?.order ?? []) as { user_id: string; position: number }[];
      recorded = order.find(o => o.user_id === trace.recipientUserId)?.position ?? null;
      matches = recorded === null ? null : recorded === trace.currentCycle - rotation.startCycle + 1;
    }
    return { id: row.id as string, decided_at: row.decided_at as string, recorded_position: recorded, slot_matches: matches };
  } catch (e) { console.error("[decision-snapshots] originating ranking lookup failed:", (e as Error).message); return null; }
}

// ── 2d. Financial Identity: the FUTURE decision interface (no current consumer; nothing implemented) ──────────────────────────────────────────────────
// No decision consumes the Financial Identity composite today (audit section 10). If one is ever added it must record snapshots as category 'eligibility' or
// 'promotion' with decision_type prefix 'financial_identity_', and carry these fields in `inputs`. This is a TYPE ONLY: it is not used anywhere.
export type FinancialIdentityDecisionInputs = {
  identity_record_id: string; identity_as_of: string; composite_version: string;
  domain_scores: { trust: number | null; behaviour: number | null; capacity: number | null; group: number | null };   // kept separate, never averaged into one hidden number
  weights_used: { trust: number; behaviour: number; capacity: number; group: number };
  evidence_quality: { missing_domains: string[]; stale_domains: string[]; disputed_domains: string[] };
  double_count_guard: string;      // statement of which inputs overlap with Trust / Group Behaviour and how they were de-duplicated
};

// ── 3. Explanation (read-only) ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

type SnapshotRow = { id: string; decision_type: string; category: string; subject_user_id: string | null; group_id: string | null; decided_at: string; outcome: string; outcome_detail: any; inputs: any; engine_version: string; policy_versions: any; thresholds: any; reason_codes: string[]; explanation: string; missing_evidence: any[]; source_timestamps: any; responsible_process: string; recorded_at: string };
type CandidateRow = { subject_user_id: string; eligible: boolean; exclusion_reasons: { rule: string; detail: string }[]; inputs: any; criteria: { name: string; value: number; direction: string }[]; rank: number | null };

export async function loadSnapshot(id: string): Promise<{ snapshot: SnapshotRow; candidates: CandidateRow[]; links: any[] } | null> {
  const { data: s } = await supabase.from("decision_snapshots").select("*").eq("id", id).maybeSingle();
  if (!s) return null;
  const [c, l] = await Promise.all([
    supabase.from("decision_snapshot_candidates").select("subject_user_id, eligible, exclusion_reasons, inputs, criteria, rank").eq("snapshot_id", id).order("rank", { ascending: true, nullsFirst: false }),
    supabase.from("decision_snapshot_links").select("*").or(`from_snapshot_id.eq.${id},to_snapshot_id.eq.${id}`).order("id", { ascending: true }),
  ]);
  return { snapshot: s as SnapshotRow, candidates: (c.data ?? []) as CandidateRow[], links: l.data ?? [] };
}

/** "Why was this member ranked here?": built only from the stored candidates and criteria, never from today's data. */
export function explainRanking(candidates: CandidateRow[], userId: string): string {
  const me = candidates.find(c => c.subject_user_id === userId);
  if (!me) return "This member was not a candidate in this decision.";
  if (!me.eligible) return `Excluded: ${me.exclusion_reasons.map(r => `${r.rule} (${r.detail})`).join("; ")}.`;
  const eligible = candidates.filter(c => c.eligible).sort((a, b) => (a.rank ?? 0) - (b.rank ?? 0));
  if (me.rank === 1) {
    const next = eligible[1];
    if (!next) return "Ranked 1st: the only eligible member.";
    const diff = me.criteria.findIndex((c, i) => c.value !== next.criteria[i]?.value);
    return `Ranked 1st of ${eligible.length}. First difference from the member ranked 2nd was on "${me.criteria[diff]?.name}" (${me.criteria[diff]?.value} vs ${next.criteria[diff]?.value}, ${me.criteria[diff]?.direction === "desc" ? "higher wins" : "lower wins"}).`;
  }
  const above = eligible[(me.rank ?? 1) - 2];
  const diff = me.criteria.findIndex((c, i) => c.value !== above.criteria[i]?.value);
  return `Ranked ${me.rank} of ${eligible.length}. The member ranked directly above won on "${me.criteria[diff]?.name}" (${above.criteria[diff]?.value} vs this member's ${me.criteria[diff]?.value}, ${me.criteria[diff]?.direction === "desc" ? "higher wins" : "lower wins"}).`;
}

/** "What changed since the previous decision?": the previous snapshot of the same type for the same subject or group, and the differing top-level inputs. */
export async function compareWithPrevious(id: string): Promise<{ previousId: string | null; changedInputKeys: string[]; outcomeChanged: boolean } | null> {
  const cur = await loadSnapshot(id); if (!cur) return null;
  let q = supabase.from("decision_snapshots").select("id, inputs, outcome, outcome_detail").eq("decision_type", cur.snapshot.decision_type).lt("decided_at", cur.snapshot.decided_at).order("decided_at", { ascending: false }).limit(1);
  q = cur.snapshot.subject_user_id ? q.eq("subject_user_id", cur.snapshot.subject_user_id) : q.eq("group_id", cur.snapshot.group_id as string);
  const { data } = await q; const prev = (data ?? [])[0];
  if (!prev) return { previousId: null, changedInputKeys: [], outcomeChanged: false };
  const keys = new Set([...Object.keys(prev.inputs ?? {}), ...Object.keys(cur.snapshot.inputs ?? {})]);
  const changed = [...keys].filter(k => stable(prev.inputs?.[k]) !== stable(cur.snapshot.inputs?.[k]));
  return { previousId: prev.id as string, changedInputKeys: changed, outcomeChanged: stable(prev.outcome_detail) !== stable(cur.snapshot.outcome_detail) || prev.outcome !== cur.snapshot.outcome };
}
