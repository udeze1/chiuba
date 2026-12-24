import { supabase } from "./supabase";
import { emitEvent } from "./events";
import { unknownTrustInputs, trustInputStates } from "./trustUnknownInputs";
import { EMERGENCY_FUND_DEBT_CONFIG } from "../config/groupSavingsConfig";
import { loadGroupObligationEvidence } from "./groupObligationEvidence";

export type TrustBand = "emerging" | "known" | "trusted" | "respected" | "elder";
type DisplayBand     = "Emerging" | "Known" | "Trusted" | "Respected" | "Elder";
type DisplayMaturity = "Seed" | "Observed" | "Verified" | "Trusted" | "Institutional";
type MaturityStage   = "seed" | "observed" | "verified" | "trusted" | "institutional";
type RiskState       = "new" | "stable" | "volatile" | "recovering" | "trusted";
type ScoreTrend      = "improving" | "stable" | "declining";
type ConfidenceBand  = "low" | "moderate" | "high" | "very_high";
type PredictionBasis = "streak_momentum" | "recovery_pattern" | "capacity_growth" | "insufficient_data" | "cross_context_alignment";

const VELOCITY_CAP        = 0.10; // max score rise per computation (≈ 10 pts on 0-100 scale)
const RECOVERY_CAP        = 0.05; // max score while in recovery (= 5 pts) — schema DEFAULT 5
const RECOVERY_THRESHOLD  = 3;    // clean cycles needed to exit recovery
const MAX_SINGLE_DROP     = 0.08; // max score drop per computation (= 8 pts) — schema DEFAULT 8
const COMPUTATION_VERSION = 1;

// ─── Band thresholds ─────────────────────────────────────────────────────────

// Exported so rules.ts can resolve a user's band (not just raw score) for
// band-based policy checks — e.g. the per-band group-creation contribution
// ceiling in groupSavingsConfig.ts's GROUP_CONTRIBUTION_LIMITS.
export function scoreToBand(score: number): TrustBand {
  if (score < 0.20) return "emerging";
  if (score < 0.40) return "known";
  if (score < 0.60) return "trusted";
  if (score < 0.80) return "respected";
  return "elder";
}

function toDisplayBand(band: TrustBand): DisplayBand {
  const map: Record<TrustBand, DisplayBand> = {
    emerging: "Emerging", known: "Known", trusted: "Trusted",
    respected: "Respected", elder: "Elder",
  };
  return map[band];
}

function classifyMaturity(score: number, accountAgeDays: number): { stage: MaturityStage; display: DisplayMaturity } {
  if (score < 0.20 || accountAgeDays < 7)   return { stage: "seed",        display: "Seed" };
  if (score < 0.35 || accountAgeDays < 30)  return { stage: "observed",    display: "Observed" };
  if (score < 0.55 || accountAgeDays < 60)  return { stage: "verified",    display: "Verified" };
  if (score < 0.75 || accountAgeDays < 90)  return { stage: "trusted",     display: "Trusted" };
  return                                           { stage: "institutional", display: "Institutional" };
}

function classifyRiskState(
  accountAgeDays: number,
  behavioralClass: string | null,
  score: number
): RiskState {
  if (accountAgeDays < 14) return "new";
  if (behavioralClass === "volatile_user") return "volatile";
  if (behavioralClass === "recovering_user") return "recovering";
  if (score > 0.60) return "trusted";
  return "stable";
}

function classifyConfidence(
  signalsProcessed: number | null,
  accountAgeDays: number,
  isColdStart: boolean
): { band: ConfidenceBand; score: number } {
  if (isColdStart || (signalsProcessed ?? 0) < 3) return { band: "low",      score: 0.15 };
  if ((signalsProcessed ?? 0) < 10)               return { band: "moderate",  score: 0.45 };
  if (accountAgeDays < 30)                        return { band: "moderate",  score: 0.55 };
  if ((signalsProcessed ?? 0) >= 20 && accountAgeDays >= 30) return { band: "very_high", score: 0.90 };
  return                                                      { band: "high",      score: 0.75 };
}

function predictBasis(
  streak: number | null,
  behavioralClass: string | null,
  capacityTrend: string | null,
  isColdStart: boolean,
  hasCrossContext: boolean
): PredictionBasis {
  if (isColdStart) return "insufficient_data";
  if (hasCrossContext) return "cross_context_alignment";
  if ((streak ?? 0) > 3) return "streak_momentum";
  if (behavioralClass === "recovering_user") return "recovery_pattern";
  if (capacityTrend === "growing") return "capacity_growth";
  return "streak_momentum";
}

function displayMessage(band: TrustBand, trend: ScoreTrend): string {
  const messages: Record<TrustBand, Record<ScoreTrend, string>> = {
    emerging:  { improving: "You're building trust. Keep going.", stable: "You're getting started.", declining: "Complete your first transactions to build trust." },
    known:     { improving: "Your trust is growing steadily.", stable: "You're a recognized member.", declining: "Stay consistent to maintain your standing." },
    trusted:   { improving: "Your reliability is earning you more access.", stable: "You're a trusted member of CHiUBA.", declining: "A few hiccups — stay consistent to hold your position." },
    respected: { improving: "You're approaching the highest trust level.", stable: "You're a respected and reliable user.", declining: "Your record speaks for itself — keep it clean." },
    elder:     { improving: "You've earned the highest trust in CHiUBA.", stable: "You're an Elder — your word carries weight.", declining: "Even Elders have rough patches. Your history protects you." },
  };
  return messages[band][trend];
}

// ─── Limits per band ─────────────────────────────────────────────────────────

type TrustLimits = {
  emergencyLoanLimit: number;
  earlyPayout: boolean;
  emergencyAccess: boolean;
};

// Maturity-based score cap — time cannot be shortcut.
// Max achievable trust score is gated by account age regardless of behavioral signals.
function maturityUnlockedScore(accountAgeDays: number): number {
  if (accountAgeDays < 30)  return 0.12;   // 0–30d   → max 12/100
  if (accountAgeDays < 90)  return 0.24;   // 31–90d  → max 24/100
  if (accountAgeDays < 180) return 0.40;   // 91–180d → max 40/100
  if (accountAgeDays < 365) return 0.55;   // 181–365d → max 55/100
  if (accountAgeDays < 730) return 0.70;   // 1–2yr   → max 70/100
  return 1.00;                              // 2+yr    → max 100/100
}

function limitsForBand(band: TrustBand): TrustLimits {
  // weekly_limit is intentionally NOT set here.
  // CBN regulatory tier (Tier 1/2/3) governs spend limits, not CHiUBA trust band.
  // These limits gate access to CHiUBA FEATURES only.
  // Group limits are NOT a per-band trust capability anymore — they're now a
  // flat, platform-wide config (GROUP_LIMITS in groupSavingsConfig.ts,
  // already enforced in rules.ts's group_create/group_join rules), so they
  // no longer belong in this per-band map at all.
  const map: Record<TrustBand, TrustLimits> = {
    emerging:  { emergencyLoanLimit: 0,       earlyPayout: false, emergencyAccess: false },
    known:     { emergencyLoanLimit: 5_000,   earlyPayout: false, emergencyAccess: false },
    trusted:   { emergencyLoanLimit: 20_000,  earlyPayout: true,  emergencyAccess: false },
    respected: { emergencyLoanLimit: 50_000,  earlyPayout: true,  emergencyAccess: true  },
    elder:     { emergencyLoanLimit: 100_000, earlyPayout: true,  emergencyAccess: true  },
  };
  return map[band];
}

// ─── Main computation ─────────────────────────────────────────────────────────

export async function triggerTrust(userId: string): Promise<void> {
  const now = new Date();
  const windowType = "30_day";
  const wStart = new Date(now); wStart.setDate(wStart.getDate() - 30);

  // 1. Read behavioral_metrics — 30-day combined
  const { data: bm } = await supabase
    .from("behavioral_metrics")
    .select("success_ratio, failure_ratio, consistency_score, stability_score, recency_weighted_score, current_streak, activity_frequency_score, behavioral_class, signals_processed, is_cold_start, product_context, predictability_score, volatility_index")
    .eq("user_id", userId)
    .eq("window_type", "30_day")
    .eq("product_context", "combined")
    .maybeSingle();

  // 2. Read capacity_metrics — 30-day
  const { data: cm } = await supabase
    .from("capacity_metrics")
    .select("capacity_score, cashflow_stability_score, income_rhythm_score, max_lump_sum_capacity, capacity_trend, is_cold_start")
    .eq("user_id", userId)
    .eq("window_type", "30_day")
    .maybeSingle();

  // 2b. Read group_behavior_metrics — lifetime window (circle_multiplier and historical circles)
  const { data: gbm } = await (supabase as any)
    .from("group_behavior_metrics")
    .select("circle_multiplier, circles_completed, minimum_circles_reached, diminishing_returns_active, group_behavior_score, group_trust_band")
    .eq("user_id", userId)
    .eq("window_type", "lifetime")
    .maybeSingle();

  const circleMultiplier        = gbm?.circle_multiplier         ?? 1.0;
  const totalCirclesCompleted   = gbm?.circles_completed         ?? 0;
  const minimumCirclesCompleted = gbm?.minimum_circles_reached   ?? false;
  const gbmDiminishingReturns   = gbm?.diminishing_returns_active ?? false;

  // 3. Account age
  const { data: account } = await supabase
    .from("accounts")
    .select("created_at")
    .eq("owner_id", userId)
    .eq("owner_type", "user")
    .maybeSingle();

  const accountAgeDays = account?.created_at
    ? Math.floor((now.getTime() - new Date(account.created_at).getTime()) / 86400000)
    : 0;

  // 4. Cross-context: 3-tier bonus — more contexts stable = higher trust signal.
  // group_savings + daily_utilities + inflow_rhythm → +10 bonus
  // any 2 of the above → +5 bonus
  // 1 or fewer → 0 bonus
  const { data: contextRows } = await supabase
    .from("behavioral_metrics")
    .select("product_context")
    .eq("user_id", userId)
    .eq("window_type", "30_day")
    .in("product_context", ["group_savings", "daily_utilities"]);

  const contexts        = contextRows?.map(r => r.product_context) ?? [];
  const groupSavingsStable  = contexts.includes("group_savings");
  const utilitiesStable     = contexts.includes("daily_utilities");
  const inflowRhythmStable  = (cm?.income_rhythm_score ?? 0) > 0.5;

  const stableContextCount = [groupSavingsStable, utilitiesStable, inflowRhythmStable].filter(Boolean).length;
  const crossContextBonus  =
    stableContextCount >= 3 ? 0.10 :
    stableContextCount >= 2 ? 0.05 :
    0;
  const crossContextScore  = crossContextBonus;
  const hasCrossContext    = stableContextCount >= 2;

  // 5. Cold start check
  const isColdStart = (!bm || bm.is_cold_start === true) && (!cm || cm.is_cold_start === true);
  const minimumInputsReached = !isColdStart;

  // 5b. Confidence — how trustworthy is the data behind the score?
  // Must be computed before the score so we can apply it as a dampener.
  // cold_start / <3 signals → 0.15 | <10 signals → 0.45 | <30d account → 0.55
  // ≥20 signals + ≥30d account → 0.90 | otherwise → 0.75
  const confidence = classifyConfidence(bm?.signals_processed ?? null, accountAgeDays, isColdStart);

  // 6. Build input signals
  const inputRatios        = bm?.success_ratio            ?? 0;
  const inputConsistency   = bm?.consistency_score        ?? 0;
  const inputDecayedBehavior = bm?.recency_weighted_score ?? 0;
  const inputRecovery      = 1 - (bm?.failure_ratio       ?? 0);
  const inputStreaks        = Math.min(1, (bm?.current_streak ?? 0) / 10);
  const inputFrequency     = Math.min(1, (bm?.activity_frequency_score ?? 0) / 2);
  const inputStability     = bm?.stability_score           ?? 0;
  const inputVolatility     = bm?.volatility_index      ?? 0;
  const inputPredictability = bm?.predictability_score  ?? 0;

  const inputCapacityScore      = cm?.capacity_score            ?? 0;
  const inputCashflowStability  = cm?.cashflow_stability_score  ?? 0;
  const inputInflowRhythm       = cm?.income_rhythm_score       ?? 0;
  const inputFinancialStrength  = Math.min(1, (cm?.max_lump_sum_capacity ?? 0) / 100_000);

  // 7. Behavioral score (0-1) — dampened by circleMultiplier (diminishing returns for established users)
  const behavioralScore = Math.max(0, Math.min(1,
    (inputRatios         * 0.25 +
    inputConsistency    * 0.20 +
    inputDecayedBehavior * 0.20 +
    inputRecovery       * 0.15 +
    inputStreaks        * 0.10 +
    inputFrequency      * 0.10)
    * circleMultiplier
  ));

  // 8. Capacity score (0-1)
  const capacityScoreComputed = Math.max(0, Math.min(1,
    inputCapacityScore     * 0.40 +
    inputCashflowStability * 0.30 +
    inputInflowRhythm      * 0.20 +
    inputFinancialStrength * 0.10
  ));

  const behavioralWeight = 0.65; // approved schema: Behavioral 65% + Capacity 35% = 100%
  const capacityWeight   = 0.35;

  // 9. Raw trust score — pure behavioral + capacity math, pre-dampening
  const rawTrustScore = Math.min(1,
    behavioralScore * behavioralWeight +
    capacityScoreComputed * capacityWeight +
    crossContextBonus
  );

  // 9b. Confidence dampening — the raw score reflects the math, but math without
  // enough history is unreliable. A new user with 5 clean deposits has perfect
  // ratios purely because they haven't failed yet — not because they're trustworthy.
  // Applying confidence here forces trust to be earned over real sustained history,
  // not handed out immediately for a small sample of clean transactions.
  //
  // Example: raw=0.58, confidence=0.45 (5 signals) → adjusted=0.26 → band: known
  //          raw=0.58, confidence=0.90 (20+ signals, 30+ days) → adjusted=0.52 → band: trusted
  const confidenceAdjustedScore = Math.min(1, rawTrustScore * confidence.score);

  // 10. Previous trust score (for velocity cap and delta)
  const { data: prevRow } = await supabase
    .from("trust_engine")
    .select("chiuba_trust_score, severe_violation, clean_cycles_after_failure, in_recovery_mode, recovery_cap, score_trend, emergency_access, ef_debt_penalty_events_applied, ef_debt_penalty_total")
    .eq("user_id", userId)
    .eq("window_type", windowType)
    .maybeSingle();

  const previousScore     = prevRow?.chiuba_trust_score       ?? null;
  const inRecoveryMode    = prevRow?.in_recovery_mode         ?? false;
  const severeViolation   = prevRow?.severe_violation         ?? false;
  const cleanCycles       = prevRow?.clean_cycles_after_failure ?? 0;
  const existingRecoveryCap = prevRow?.recovery_cap ?? RECOVERY_CAP;

  // 10b. Emergency Fund debt — a distinct, explicit, one-time-per-event
  // penalty ("the group safety reserve was consumed"), separate from the
  // ordinary missed-contribution dampening already flowing through
  // behavioralScore above. Counts ALL-TIME debt events (any status) — a
  // repayment never un-counts a usage event, which is what structurally
  // guarantees repaying debt does not restore Trust: ef_debt_penalty_total
  // only ever grows, nothing anywhere decrements it.
  const previouslyPenalizedEvents  = prevRow?.ef_debt_penalty_events_applied ?? 0;
  const previousEfDebtPenaltyTotal = prevRow?.ef_debt_penalty_total ?? 0;

  const { count: totalEfDebtEvents } = await supabase
    .from("group_emergency_fund_debts")
    .select("id", { count: "exact", head: true })
    .eq("user_id", userId);

  const newlyPenalizedEvents = Math.max(0, (totalEfDebtEvents ?? 0) - previouslyPenalizedEvents);
  const efDebtPenaltyThisRun = Math.max(0, Math.min(
    EMERGENCY_FUND_DEBT_CONFIG.TRUST_PENALTY_MAX_CUMULATIVE - previousEfDebtPenaltyTotal,
    newlyPenalizedEvents * EMERGENCY_FUND_DEBT_CONFIG.TRUST_PENALTY_PER_EVENT
  ));
  const efDebtPenaltyEventsApplied = previouslyPenalizedEvents + newlyPenalizedEvents;
  const efDebtPenaltyTotal         = previousEfDebtPenaltyTotal + efDebtPenaltyThisRun;
  const scoreAfterEfPenalty        = Math.max(0, confidenceAdjustedScore - efDebtPenaltyThisRun);

  // 11. Velocity cap — score cannot rise faster than VELOCITY_CAP per computation.
  // Applied to the EF-penalty-adjusted score so both the data quality and the
  // rate of change are controlled, and the existing velocity/max-drop rails
  // also bound how fast an Emergency Fund penalty can visibly move the score
  // — no separate, uncapped mechanism. Previous score was also adjusted the
  // same way, so comparison is consistent across computations.
  let cappedScore = scoreAfterEfPenalty;
  let velocityCapHit = false;
  if (previousScore !== null && scoreAfterEfPenalty > previousScore + VELOCITY_CAP) {
    cappedScore = previousScore + VELOCITY_CAP;
    velocityCapHit = true;
  }

  // 11b. Max single drop — loss is faster than gain, but not instant. Cap the fall.
  if (previousScore !== null && cappedScore < previousScore - MAX_SINGLE_DROP) {
    cappedScore = previousScore - MAX_SINGLE_DROP;
  }

  // 11c. Maturity cap — time cannot be shortcut. Even perfect behavior can't unlock
  // elder-level trust for a 2-week-old account.
  const maturityCap = maturityUnlockedScore(accountAgeDays);
  if (cappedScore > maturityCap) {
    cappedScore = maturityCap;
  }

  // 12. Recovery cap — if in recovery mode, cap the score
  if (inRecoveryMode && cappedScore > existingRecoveryCap) {
    cappedScore = existingRecoveryCap;
  }

  const chiubaTrustScore = Math.max(0, Math.min(1, cappedScore));

  // 13. Score trend
  let scoreTrend: ScoreTrend = "stable";
  if (previousScore !== null) {
    const delta = chiubaTrustScore - previousScore;
    if (delta > 0.02) scoreTrend = "improving";
    else if (delta < -0.02) scoreTrend = "declining";
  }

  const scoreDelta    = previousScore !== null ? chiubaTrustScore - previousScore : null;
  const scoreVelocity = scoreDelta ?? 0;

  // 14. Classify outputs
  const trustBand   = scoreToBand(chiubaTrustScore);
  const displayBand = toDisplayBand(trustBand);
  const maturity    = classifyMaturity(chiubaTrustScore, accountAgeDays);
  const riskState   = classifyRiskState(accountAgeDays, bm?.behavioral_class ?? null, chiubaTrustScore);
  const predBasis   = predictBasis(bm?.current_streak ?? null, bm?.behavioral_class ?? null, cm?.capacity_trend ?? null, isColdStart, hasCrossContext);
  // Stage 3B Task 1 (T1-T5, "insufficient evidence is not a favourable assessment"): the capabilities derived from the band (early payout, emergency access, emergency loan limit) are GRANTED only when every Trust
  // input was measured. If any input is insufficient or unknown (a missing failure ratio reads as a perfect recovery input in the unchanged audit score), the band-derived capabilities are stored as not granted.
  // The score, weights, confidence factors and band lines are unchanged; the stored band stays the audit-calculated one (withheld at decision time by TRUST_THREE_STATE_ENFORCEMENT, which stays OFF).
  const inputStatesForLimits = trustInputStates(bm as never, cm as never);
  const evidenceInsufficient = inputStatesForLimits.inputs.some(i => i.state !== "measured");
  const limits      = evidenceInsufficient ? { emergencyLoanLimit: 0, earlyPayout: false, emergencyAccess: false } : limitsForBand(trustBand);
  const message    = displayMessage(trustBand, scoreTrend);

  const behavioralDiversityMet = hasCrossContext;
  // groupSavingsStable, utilitiesStable, inflowRhythmStable computed at step 4
  // diminishing_returns: activated when circle_multiplier < 1.0 (Group Behavior layer)
  // stored as false until Group Behavior wires total_circles_completed
  const diminishingReturns    = false;

  // Reliability prediction: V2 ONLY — requires 1000+ users and multiple cycles.
  // Rule-based trust score is sufficient for MVP. Store schema default (0).
  const reliabilityPrediction = 0;

  const idempotencyKey = `${userId}:${windowType}:${now.toISOString().slice(0, 10)}`;

  // Stage 3 / Phase 8 (F-10, F-11, F-12; D-S3-01, D-S3-05, D-S3-09): record, next to the inputs, what the score could and could not see. SHADOW ONLY: nothing below enters
  // the score, the caps, the band or any decision, and the formula, weights, windows and rate limits are unchanged (changing them is a founder-approval item). Fail-open:
  // if the obligation evidence cannot be read, the score is computed exactly as before and the block says so.
  let obligationShadow: Record<string, unknown> | null = null;
  try {
    const o = await loadGroupObligationEvidence({ userId });
    obligationShadow = { sufficient: o.sufficient, assessable_obligations: o.assessableObligations, total_obligations: o.totalObligations, counts: o.counts, fulfilled_rate: o.rates.fulfilled.value, original_default_rate: o.rates.originalDefault.value, personal_default_rate: o.rates.personalDefault.value, consecutive_unrecovered_defaults: o.consecutiveUnrecoveredDefaults };
  } catch { obligationShadow = null; }
  const evidenceBlock = {
    note: "shadow evidence; not an input to the score",
    behaviour_signals_processed: bm?.signals_processed ?? null,
    behaviour_sufficient: !!bm && bm.is_cold_start !== true,
    consistency_known: bm?.consistency_score != null,
    capacity_known: cm?.capacity_score != null,
    cashflow_stability_known: cm?.cashflow_stability_score != null,
    income_rhythm_known: cm?.income_rhythm_score != null,
    recovery_mode_ever_set_by_this_engine: false,
    unknown_inputs_read_as_zero: unknownTrustInputs(bm as never, cm as never),
    input_states: inputStatesForLimits,
    capabilities_withheld_for_insufficient_evidence: evidenceInsufficient,
    group_obligation_shadow: obligationShadow,
  };

  const inputsSnapshot = {
    evidence: evidenceBlock,
    input_ratios: inputRatios,
    input_consistency: inputConsistency,
    input_decayed_behavior: inputDecayedBehavior,
    input_recovery: inputRecovery,
    input_streaks: inputStreaks,
    input_frequency: inputFrequency,
    input_stability: inputStability,
    input_capacity_score: inputCapacityScore,
    input_cashflow_stability: inputCashflowStability,
    input_inflow_rhythm: inputInflowRhythm,
    input_financial_strength: inputFinancialStrength,
    cross_context_bonus: crossContextBonus,
    behavioral_weight: behavioralWeight,
    capacity_weight: capacityWeight,
    input_ef_debt_penalty: efDebtPenaltyThisRun,
    computed_at: now.toISOString(),
  };

  const row = {
    user_id:              userId,
    window_type:          windowType,
    window_start:         wStart.toISOString(),
    window_end:           now.toISOString(),

    // ── Inputs from behavioral memory ─────────────────────────────────────────
    input_ratios:          inputRatios,
    input_consistency:     inputConsistency,
    input_stability:       inputStability,
    input_streaks:         inputStreaks,
    input_recovery:        inputRecovery,
    input_frequency:       inputFrequency,
    input_decayed_behavior: inputDecayedBehavior,
    input_predictability:  inputPredictability,

    // ── Inputs from financial capacity ───────────────────────────────────────
    input_capacity_score:     inputCapacityScore,
    input_cashflow_stability: inputCashflowStability,
    input_volatility:         inputVolatility,
    input_inflow_rhythm:      inputInflowRhythm,
    input_financial_strength: inputFinancialStrength,

    // ── Core weighting model (65/35) ─────────────────────────────────────────
    behavioral_weight:  behavioralWeight,
    capacity_weight:    capacityWeight,
    behavioral_score:   behavioralScore,
    capacity_score:     capacityScoreComputed,
    raw_trust_score:    rawTrustScore,
    trust_model_version: COMPUTATION_VERSION,

    // ── Cross-context validation ──────────────────────────────────────────────
    group_savings_stable:  groupSavingsStable,
    utilities_stable:      utilitiesStable,
    inflow_rhythm_stable:  inflowRhythmStable,
    cross_context_score:   crossContextScore,
    cross_context_bonus:   crossContextBonus,

    // ── Hard reality limiters ─────────────────────────────────────────────────
    maturity_unlocked_score: maturityCap,
    score_velocity_cap:   VELOCITY_CAP,
    max_rise_30_days:     0.08,
    max_rise_90_days:     0.18,
    max_rise_180_days:    0.30,
    max_rise_365_days:    0.43,
    velocity_cap_hit:     velocityCapHit,
    max_single_drop:      MAX_SINGLE_DROP,

    // ── Diminishing returns (wired by Group Behavior layer) ───────────────────
    total_circles_completed:   totalCirclesCompleted,
    circle_multiplier:         circleMultiplier,
    diminishing_returns_active: gbmDiminishingReturns,

    // ── Maturity system ───────────────────────────────────────────────────────
    account_age_days:          accountAgeDays,
    maturity_stage:            maturity.stage,
    minimum_circles_completed:  minimumCirclesCompleted,
    behavioral_diversity_met:  behavioralDiversityMet,

    // ── Recovery system ───────────────────────────────────────────────────────
    in_recovery_mode:          inRecoveryMode,
    recovery_cap:              inRecoveryMode ? existingRecoveryCap : RECOVERY_CAP,
    clean_cycles_after_failure: cleanCycles,
    severe_violation:          severeViolation,

    // ── Emergency Fund debt (one-time, never reversed) ────────────────────────
    ef_debt_penalty_events_applied: efDebtPenaltyEventsApplied,
    ef_debt_penalty_total:          efDebtPenaltyTotal,

    // ── Final score output ────────────────────────────────────────────────────
    chiuba_trust_score:  chiubaTrustScore,
    trust_band:          trustBand,
    risk_state:          riskState,
    confidence_score:    confidence.score,
    confidence_band:     confidence.band,

    // ── Reliability prediction (V2 ONLY — stored as default 0 for MVP) ────────
    reliability_prediction: reliabilityPrediction,
    prediction_basis:       predBasis,

    // ── Score history ─────────────────────────────────────────────────────────
    previous_trust_score: previousScore,
    score_delta:          scoreDelta,
    score_trend:          scoreTrend,
    score_velocity:       scoreVelocity,

    // ── Operational outputs ───────────────────────────────────────────────────
    // group_limit column intentionally cleared — group limits are now the
    // flat GROUP_LIMITS platform config (groupSavingsConfig.ts), not a
    // per-band Trust Engine output. Column kept (not dropped) per the
    // "no unnecessary database changes" instruction; just no longer written.
    group_limit:           null,
    weekly_limit:          null,           // CBN tier compliance — not trust engine concern
    early_payout:          limits.earlyPayout,
    emergency_access:      limits.emergencyAccess,
    emergency_loan_limit:  limits.emergencyLoanLimit,
    fraud_review_triggered: false,         // wired by fraud engine
    risk_review_triggered:  false,         // wired by risk engine

    // ── Cold start ────────────────────────────────────────────────────────────
    is_cold_start:        isColdStart,
    minimum_inputs_reached: minimumInputsReached,

    // ── Display layer ─────────────────────────────────────────────────────────
    display_score:    Math.round(chiubaTrustScore * 100),
    display_band:     displayBand,
    display_maturity: maturity.display,
    display_message:  message,

    // ── Audit & explainability ────────────────────────────────────────────────
    inputs_snapshot:     inputsSnapshot,
    computation_version: COMPUTATION_VERSION,
    computed_at:         now.toISOString(),
    idempotency_key:     idempotencyKey,
    updated_at:          now.toISOString(),
  };

  // Atomic upsert: one row per (user_id, window_type), enforced by a real DB
  // constraint (trust_engine_user_id_window_type_key). Previously a
  // select-then-branch, which let two concurrent first-time computations for
  // the same user both see "no existing row" and both attempt an INSERT,
  // colliding on the unrelated idempotency_key column instead of being
  // resolved as the (user_id, window_type) conflict they actually are.
  const { error: upsertError } = await supabase
    .from("trust_engine")
    .upsert(row, { onConflict: "user_id,window_type" });
  if (upsertError) {
    console.error("[TRUST] trust_engine upsert failed:", { userId, windowType, error: upsertError.message ?? upsertError });
  }

  // IG-08 / IG-09 — only on a real prior score to compare against (never on
  // a user's first-ever computation, which has nothing to have "changed"
  // from). Both reuse scoreTrend/trustBand this function already computes —
  // no new scoring logic, just telling the notification layer when either
  // one crosses a line worth telling the user about.
  if (previousScore !== null) {
    const previousBand = scoreToBand(previousScore);
    if (previousBand !== trustBand) {
      emitEvent({
        eventType: "trust_band_changed",
        aggregateId: userId,
        aggregateType: "user",
        payload: { band: displayBand },
        source: "trust",
      }).catch(err => {
        console.error("[TRUST] trust_band_changed emit failed:", { userId, error: (err as Error).message });
      });
    }
    // Only on the day it *becomes* declining, not every day it stays that
    // way — an "early warning" that repeats daily through a slump would
    // break the Emotional Communication Layer's "never repeat bad news" rule.
    if (scoreTrend === "declining" && prevRow?.score_trend !== "declining") {
      emitEvent({
        eventType: "trust_score_declining",
        aggregateId: userId,
        aggregateType: "user",
        payload: {},
        source: "trust",
      }).catch(err => {
        console.error("[TRUST] trust_score_declining emit failed:", { userId, error: (err as Error).message });
      });
    }
    // RL-05 (Roadmap continuation, Feature 7/9) — reuses emergency_access,
    // already computed by every trust recompute (respected/elder bands
    // only, see the band-limits table above) but never read by anything
    // until now. Fires only on the actual crossing into eligibility, never
    // while already eligible or on a temporary dip back out (losing access
    // is a band-change fact, covered by trust_band_changed above, not a
    // second "you're no longer eligible" alert of its own — no such event
    // exists in the registry).
    if (limits.emergencyAccess && !prevRow?.emergency_access) {
      emitEvent({
        eventType: "emergency_fund_eligible",
        aggregateId: userId,
        aggregateType: "user",
        payload: {},
        source: "trust",
      }).catch(err => {
        console.error("[TRUST] emergency_fund_eligible emit failed:", { userId, error: (err as Error).message });
      });
    }
  }

  // ── Trust → Group Behavior (pipeline continuation) ───────────────────────────
  // Group Behavior layer is the next intelligence layer. Wire trigger here when built:
  // triggerGroupBehavior(userId).catch(err => {
  //   console.error("[GROUP_BEHAVIOR] Computation failed:", { userId, error: (err as Error).message });
  // });
}

// Batch recompute: refreshes trust scores for all users.
// Called by scheduler at 1:55am WAT daily — after capacity (1:45am), before FI (2am).
async function computeTrustForUser(userId: string): Promise<void> {
  await triggerTrust(userId);
}

export async function runTrustPipeline(): Promise<{ success: boolean; errors: string[] }> {
  const { data: accounts } = await supabase
    .from("accounts")
    .select("owner_id")
    .eq("owner_type", "user")
    .eq("account_status", "active");

  const userIds = [...new Set(
    (accounts ?? []).map((a: { owner_id: string }) => a.owner_id).filter(Boolean)
  )];

  const errors: string[] = [];
  for (const userId of userIds) {
    try {
      await computeTrustForUser(userId);
    } catch (err) {
      errors.push(`${userId}: ${(err as Error).message}`);
    }
  }
  return { success: errors.length === 0, errors };
}
