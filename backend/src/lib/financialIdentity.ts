import { supabase } from "./supabase";
import { evidenceConfidence, toStoredConfidence } from "./evidenceSufficiency";

// ── Financial Identity — Final Fusion Layer ───────────────────────────────────
//
// Reads from ALL upstream layers to build one complete, accurate user profile:
//
//   behavioral_signals  → per-event raw signals: defaults, utility failures,
//                         gaming (free_rider_score), churn risk, debt interference,
//                         intent class, signal direction
//   behavioral_metrics  → aggregated over time: consistency, recovery, streaks,
//                         predictability, stability (time-based memory)
//   financial_capacity  → capacity_score, capacity_band, capacity_trend
//   trust_engine        → trust_score, trust_change
//   group_behavior      → contributions, payout completion, circle history
//
// Writes to all 5 Financial Identity tables:
//   financial_identities         — current identity (upsert, one row per user)
//   financial_identity_history   — immutable log of every class/trajectory change
//   financial_identity_evidence  — explainability records per computation
//   financial_identity_traits    — named dimensions (update if exists, insert if new)
//   financial_identity_snapshots — daily point-in-time snapshot (idempotent)

type IdentityClass   = "emerging" | "developing" | "established" | "trusted" | "institutional";
type ConfidenceLevel = "low" | "moderate" | "high" | "very_high";
type Trajectory      = "ascending" | "stable" | "declining" | "recovering" | "unknown";

const CLASS_ORDER: IdentityClass[] = [
  "emerging", "developing", "established", "trusted", "institutional",
];

// FD-04: LEGACY COMPOSITE. reputation_strength / identity_class below read every missing input as 0 and re-weight signals Trust already contains. They are kept unchanged for
// history and compatibility and are read only by operator views and analytics. The authoritative design is lib/financialIdentityRecord.ts (verified facts, observed behaviour,
// calculated assessments, unknown). Retirement is a dual-run and cut-over decision (docs/stage3-review/STAGE3_FOLLOWUP_2026-11-03.md FD-04), not done here.
const WEIGHTS = {
  trust:      0.30,
  behavioral: 0.25,
  capacity:   0.25,
  group:      0.20,
} as const;

// ── helpers ───────────────────────────────────────────────────────────────────

// Scans rows in recency order and returns the first non-null value for a field.
// Used to extract the latest known value from behavioral_signals rows.
function latestValue<T>(rows: Record<string, unknown>[], field: string): T | null {
  for (const row of rows) {
    if (row[field] !== null && row[field] !== undefined) return row[field] as T;
  }
  return null;
}

// Same scan as latestValue(), but also returns the id of the row the value
// was actually found in — NOT necessarily rows[0] (the single most-recent
// signal), since the most recent row(s) may have this specific field null.
// Used only for evidence_reference construction (Phase 3) so a reference
// points at the row that genuinely produced the value, not just "the latest
// signal of any kind." Additive — latestValue() itself and its other call
// sites are unchanged.
function latestValueWithSource<T>(rows: Record<string, unknown>[], field: string): { value: T; id: string } | null {
  for (const row of rows) {
    if (row[field] !== null && row[field] !== undefined) {
      return { value: row[field] as T, id: row.id as string };
    }
  }
  return null;
}

function classifyIdentity(score: number): IdentityClass {
  if (score >= 82) return "institutional";
  if (score >= 65) return "trusted";
  if (score >= 45) return "established";
  if (score >= 25) return "developing";
  return "emerging";
}

function deriveTrustBand(trustScore: number): string {
  // Fallback only — trust_band is read directly from trust_engine when available
  if (trustScore >= 80) return "elder";
  if (trustScore >= 60) return "respected";
  if (trustScore >= 40) return "trusted";
  if (trustScore >= 20) return "known";
  return "emerging";
}

// Stage 3 / Phase 9 (F-26, settled decision 1): confidence reflects the QUANTITY, RECENCY and QUALITY of the evidence, not the mere existence of a row. Previously one
// deposit, two signals and no group scored "high" (15+15+15+10 points for rows existing). Now: quantity = the signals available (minimum 5, the existing cold-start floor),
// recency = the age of the newest signal, quality = the share of the four evidence layers (behaviour, Trust, capacity, group) that are missing or unknown. Weakest link wins.
function computeConfidenceLevel(params: {
  signalCount:   number;
  daysSinceLatestSignal: number | null;
  missingLayers: number;      // of 4: behaviour, trust, capacity (known), group behaviour
}): ConfidenceLevel {
  const c = evidenceConfidence({ count: params.signalCount, minimum: 5, daysSinceLatest: params.daysSinceLatestSignal, problemShare: params.missingLayers / 4 });
  return toStoredConfidence(c.level);
}

// Uses class position first, falls back to trust score delta within the same class.
function computeTrajectory(
  newClass:       IdentityClass,
  prevClass:      string | null,
  prevTrajectory: string | null,
  newTrust:       number,
  prevTrust:      number | null,
): Trajectory {
  if (!prevClass) return "unknown";

  const newPos  = CLASS_ORDER.indexOf(newClass);
  const prevPos = CLASS_ORDER.indexOf(prevClass as IdentityClass);

  if (newPos > prevPos) return "ascending";
  if (newPos < prevPos) return "declining";

  if (prevTrust !== null) {
    const delta = newTrust - prevTrust;
    if (delta >= 8)                                  return "ascending";
    if (delta <= -8)                                 return "declining";
    if (delta > 0 && prevTrajectory === "declining") return "recovering";
  }

  return "stable";
}

// ── computeFinancialIdentity ──────────────────────────────────────────────────
// Full computation pipeline for a single user.
// Safe to re-run at any time — history and evidence accumulate, identity updates.

export async function computeFinancialIdentity(
  userId:  string,
  trigger: string = "scheduled",
): Promise<{
  userId:         string;
  identityClass:  IdentityClass;
  trajectory:     Trajectory;
  compositeScore: number;
  changed:        boolean;
}> {
  const now = new Date().toISOString();

  // 1. Read all upstream layers + existing identity in parallel
  const [
    behavioralRes,
    signalsRes,
    capacityRes,
    trustRes,
    gbmLifetimeRes,
    gbm30dayRes,
    existingRes,
    fraudRes,
  ] = await Promise.all([
    // behavioral_metrics — aggregated behavioral layer (time-based memory)
    // Filter to combined + 30_day — same window trust.ts uses — to get the full cross-product view.
    supabase
      .from("behavioral_metrics")
      .select("id,consistency_score,failure_ratio,recovery_ratio,recovery_score,predictability_score,stability_score,current_streak,longest_streak")
      .eq("user_id", userId)
      .eq("product_context", "combined")
      .eq("window_type", "30_day")
      .order("updated_at", { ascending: false })
      .limit(1)
      .maybeSingle(),

    // behavioral_signals — raw per-event signals (defaults, utility, gaming, churn, intent)
    supabase
      .from("behavioral_signals")
      .select("id,created_at,user_default_count,user_default_rate,user_default_recovery_rate,utility_attempt_count,utility_failure_count,utility_failure_rate,utility_recovery_rate,utility_insufficient_funds_streak,free_rider_score,churn_risk_score,debt_interference_detected,intent_class,signal_direction,signal_weight")
      .eq("user_id", userId)
      .order("created_at", { ascending: false })
      .limit(100),

    // financial_capacity — 30-day window; capacity_score is 0-1 (scaled to 0-100 below)
    supabase
      .from("capacity_metrics")
      .select("id,capacity_score,capacity_band,capacity_trend")
      .eq("user_id", userId)
      .eq("window_type", "30_day")
      .order("updated_at", { ascending: false })
      .limit(1)
      .maybeSingle(),

    // trust_engine — chiuba_trust_score is 0-1 (scaled to 0-100 below); trust_band read directly
    supabase
      .from("trust_engine")
      .select("id,chiuba_trust_score,trust_band")
      .eq("user_id", userId)
      .eq("window_type", "30_day")
      .maybeSingle(),

    // group_behavior_metrics — lifetime window: historical circles, composite score, all signals
    (supabase as any)
      .from("group_behavior_metrics")
      .select("id,group_behavior_score,circles_completed,groups_joined,contribution_timing_score,renewal_rate,social_capital_score,payout_seeking_flag,group_trust_band")
      .eq("user_id", userId)
      .eq("window_type", "lifetime")
      .maybeSingle(),

    // group_behavior_metrics — 30_day window: currently active groups count
    (supabase as any)
      .from("group_behavior_metrics")
      .select("circles_active")
      .eq("user_id", userId)
      .eq("window_type", "30_day")
      .maybeSingle(),

    // existing identity — for trajectory comparison and version increment
    supabase
      .from("financial_identities")
      .select("*")
      .eq("user_id", userId)
      .maybeSingle(),

    // fraud flags — open count feeds fraud_risk_score
    supabase
      .from("fraud_flags")
      .select("id", { count: "exact", head: true })
      .eq("user_id", userId)
      .eq("status", "open"),
  ]);

  const behavioral  = behavioralRes.data;
  const signals     = (signalsRes.data ?? []) as Record<string, unknown>[];
  const capacity    = capacityRes.data;
  const trust       = trustRes.data;
  const gbmLifetime = gbmLifetimeRes.data as {
    id:                       string;
    group_behavior_score:     number | null;
    circles_completed:        number | null;
    groups_joined:            number | null;
    contribution_timing_score: number | null;
    renewal_rate:             number | null;
    social_capital_score:     number | null;
    payout_seeking_flag:      boolean | null;
    group_trust_band:         string | null;
  } | null;
  const gbm30day    = gbm30dayRes.data as { circles_active: number | null } | null;
  const existing    = existingRes.data;
  const openFlags   = fraudRes.count ?? 0;

  // 2. Extract latest known values from behavioral_signals rows
  const latestDefaultRate          = latestValue<number>(signals, "user_default_rate")              ?? 0;
  const latestDefaultCount         = latestValue<number>(signals, "user_default_count")             ?? 0;
  const latestDefaultRecoveryRate  = latestValue<number>(signals, "user_default_recovery_rate")     ?? 0;
  const latestUtilityFailureRate   = latestValue<number>(signals, "utility_failure_rate")           ?? 0;
  const latestUtilityRecoveryRate  = latestValue<number>(signals, "utility_recovery_rate")          ?? 0;
  const latestUtilityFundsStreak   = latestValue<number>(signals, "utility_insufficient_funds_streak") ?? 0;
  const latestFreeRiderScore       = latestValue<number>(signals, "free_rider_score")               ?? 0;
  const latestChurnRiskScore       = latestValue<number>(signals, "churn_risk_score")               ?? 0;
  const latestDebtInterference     = latestValue<boolean>(signals, "debt_interference_detected")    ?? false;

  // Row-level sources for the two evidence types that reference a specific
  // behavioral_signals field (Phase 3, Task 28) — see latestValueWithSource().
  const defaultRateSource         = latestValueWithSource<number>(signals, "user_default_rate");
  const utilityFailureRateSource  = latestValueWithSource<number>(signals, "utility_failure_rate");

  const badIntentCount   = signals.filter(s => s.intent_class   === "bad_intent").length;
  const negativeCount    = signals.filter(s => s.signal_direction === "negative").length;
  const positiveCount    = signals.filter(s => s.signal_direction === "positive").length;

  // 3. Compute component scores (each 0–100)

  // chiuba_trust_score is stored 0-1; scale to 0-100 for composite arithmetic
  const trustScore = Math.min(100, Math.max(0, (trust?.chiuba_trust_score ?? 0) * 100));

  // Raw behavioral aggregate from behavioral_metrics
  // Scores from behavioral_metrics are 0-1; multiply by 100 for composite arithmetic
  const behavioralScore = behavioral
    ? Math.min(100, Math.round((
        (behavioral.consistency_score    ?? 0) * 0.35 +
        (behavioral.recovery_score       ?? 0) * 0.30 +
        (behavioral.predictability_score ?? 0) * 0.20 +
        (behavioral.stability_score      ?? 0) * 0.15
      ) * 100))
    : 0;

  // Signals penalty: defaults, utility failures, and gaming reduce behavioral component
  const signalsPenalty = Math.min(25,
    latestDefaultRate       * 15 +
    latestUtilityFailureRate *  7 +
    (latestFreeRiderScore / 100) * 8
  );
  const adjustedBehavioralScore = Math.max(0, behavioralScore - Math.round(signalsPenalty));

  // capacity_score is stored 0-1; scale to 0-100 for composite arithmetic
  const capacityScore = Math.min(100, Math.max(0, (capacity?.capacity_score ?? 0) * 100));

  // Group score from group_behavior_metrics (intelligence layer) — 0-1 scaled to 0-100
  const groupBehaviorScore      = gbmLifetime?.group_behavior_score      ?? 0;
  const contributionTimingScore = gbmLifetime?.contribution_timing_score ?? 0; // 0-1
  const renewalRate             = gbmLifetime?.renewal_rate              ?? 0; // 0-1
  const payoutSeekingFlag       = gbmLifetime?.payout_seeking_flag       ?? false;
  const circlesCompletedCount   = gbmLifetime?.circles_completed         ?? 0;
  const groupsJoined            = gbmLifetime?.groups_joined             ?? 0;
  const groupScore              = Math.round(groupBehaviorScore * 100);

  // 4. Composite score — uses adjustedBehavioralScore so signal gaps are reflected
  const compositeScore = Math.min(100, Math.round(
    trustScore              * WEIGHTS.trust      +
    adjustedBehavioralScore * WEIGHTS.behavioral +
    capacityScore           * WEIGHTS.capacity   +
    groupScore              * WEIGHTS.group
  ));

  const identityClass   = classifyIdentity(compositeScore);
  const newest = signals[0]?.created_at as string | undefined;
  const confidenceLevel = computeConfidenceLevel({
    signalCount:   signals.length,
    daysSinceLatestSignal: newest ? (Date.now() - new Date(newest).getTime()) / 86400000 : null,
    missingLayers: [!behavioral, !trust, !capacity || capacity.capacity_score == null, !gbmLifetime].filter(Boolean).length,
  });
  const trajectory = computeTrajectory(
    identityClass,
    existing?.identity_class          ?? null,
    existing?.trajectory              ?? null,
    trustScore,
    existing?.trust_score_at_computation ?? null,
  );

  const fraudRiskScore   = Math.min(100, openFlags * 20);
  const gamingDetected   = latestFreeRiderScore > 60 || badIntentCount >= 5;
  const anomalyFlag      = (behavioral?.failure_ratio ?? 0) > 0.5
    || latestDebtInterference
    || latestUtilityFundsStreak >= 3
    || (signals.length > 0 && negativeCount > positiveCount * 2)
    || payoutSeekingFlag; // Group Behavior: pattern of leaving after payout

  const activeGroupCount = gbm30day?.circles_active ?? 0;
  const circlesCompleted = circlesCompletedCount; // from group_behavior_metrics (status='completed' count)
  const identityVersion  = (existing?.identity_version ?? 0) + 1;
  const identityAgeDays  = existing?.first_established_at
    ? Math.round((Date.now() - new Date(existing.first_established_at).getTime()) / 86400000)
    : 0;

  // 5. Upsert financial_identities (one row per user)
  const identityPayload = {
    identity_class:             identityClass,
    confidence_level:           confidenceLevel,
    trajectory,
    trust_score_at_computation: trustScore,
    trust_band_at_computation:  trust?.trust_band ?? deriveTrustBand(trustScore),
    reputation_strength:        compositeScore,  // overall financial reputation (0-100)
    fraud_risk_score:           fraudRiskScore,
    anomaly_flag:               anomalyFlag,
    gaming_detected:            gamingDetected,
    identity_age_days:          identityAgeDays,
    identity_version:           identityVersion,
    total_groups_joined:        groupsJoined,
    total_circles_completed:    circlesCompleted,
    active_group_count:         activeGroupCount,
    last_recomputed_at:         now,
    recomputation_trigger:      trigger,
    prediction_accuracy_score:  0,
    updated_at:                 now,
  };

  let identityId: string;

  if (existing) {
    const { error } = await supabase
      .from("financial_identities")
      .update(identityPayload)
      .eq("user_id", userId);
    if (error) throw new Error(`Identity update failed for ${userId}: ${error.message}`);
    identityId = existing.id;
  } else {
    const { data, error } = await supabase
      .from("financial_identities")
      .insert({ ...identityPayload, user_id: userId, first_established_at: now })
      .select("id")
      .single();
    if (error) throw new Error(`Identity insert failed for ${userId}: ${error.message}`);
    identityId = data.id;
  }

  // 6. Write history — on first establishment and whenever class or trajectory changes
  const changed = !existing
    || existing.identity_class !== identityClass
    || existing.trajectory     !== trajectory;

  if (!existing || changed) {
    const { error } = await supabase.from("financial_identity_history").insert({
      user_id:                 userId,
      new_identity_class:      identityClass,
      previous_identity_class: existing?.identity_class ?? null,
      new_trajectory:          trajectory,
      previous_trajectory:     existing?.trajectory     ?? null,
      new_trust_score:         trustScore,
      previous_trust_score:    existing?.trust_score_at_computation ?? null,
      change_reason:           existing
        ? `Recomputed via ${trigger}. Class: ${existing.identity_class} → ${identityClass}. Score: ${compositeScore}`
        : `Financial identity established via ${trigger}. Composite score: ${compositeScore}`,
      effective_at:            now,
    });
    if (error) throw new Error(`History write failed for ${userId}: ${error.message}`);
  }

  // 7. Write evidence — one record per signal source per computation cycle
  //
  // evidence_reference (Phase 3, Task 29): the bare uuid of the LIVE source
  // row — live-confirmed via information_schema that this column is `uuid`,
  // not text (the original "{table}:{id}" string-encoding plan, verified
  // only against generated TS types which map both text and uuid to
  // `string`, would have failed a real insert; caught live before this
  // shipped). Which TABLE that uuid belongs to is recovered from the
  // evidence row's own EXISTING `source_layer` column (already populated,
  // already an enum: trust_engine -> trust_engine table, financial_capacity
  // -> capacity_metrics, behavioral_signals -> behavioral_metrics OR
  // behavioral_signals depending on evidence_type, group_behavior ->
  // group_behavior_metrics, time_based_memory -> behavioral_metrics — this
  // mapping is documented in docs/archive/EVIDENCE_TRACEABILITY.md). Never a
  // _history row directly — point-in-time reconstruction is done downstream
  // by joining the resolved table's own *_history table on
  // valid_from <= recorded_at <= valid_to. Left null where no single row
  // honestly represents an aggregate value (group_completion spans many groups).
  const evidence: Array<{
    user_id:               string;
    financial_identity_id: string;
    evidence_type:         string;
    source_layer:          string;
    evidence_score:        number;
    evidence_reference:    string | null;
    recorded_at:           string;
  }> = [
    {
      user_id:               userId,
      financial_identity_id: identityId,
      evidence_type:         "trust_score_input",
      source_layer:          "trust_engine",
      evidence_score:        trustScore,
      evidence_reference:    trust ? (trust as { id: string }).id : null,
      recorded_at:           now,
    },
    {
      user_id:               userId,
      financial_identity_id: identityId,
      evidence_type:         "contribution_pattern",
      source_layer:          "group_behavior",
      evidence_score:        Math.round(contributionTimingScore * 100), // from group_behavior_metrics
      evidence_reference:    gbmLifetime ? gbmLifetime.id : null,
      recorded_at:           now,
    },
    {
      user_id:               userId,
      financial_identity_id: identityId,
      evidence_type:         "payout_behavior",
      source_layer:          "group_behavior",
      evidence_score:        Math.round(renewalRate * 100), // renewal_rate: loyalty after payout
      evidence_reference:    gbmLifetime ? gbmLifetime.id : null,
      recorded_at:           now,
    },
    {
      user_id:               userId,
      financial_identity_id: identityId,
      evidence_type:         "capacity_signal",
      source_layer:          "financial_capacity",
      evidence_score:        capacityScore,
      evidence_reference:    capacity ? (capacity as { id: string }).id : null,
      recorded_at:           now,
    },
  ];

  if (behavioral) {
    const behavioralId = (behavioral as { id: string }).id;
    evidence.push({
      user_id:               userId,
      financial_identity_id: identityId,
      evidence_type:         "streak_record",
      source_layer:          "behavioral_signals",
      evidence_score:        behavioral.consistency_score ?? 0,
      evidence_reference:    behavioralId,
      recorded_at:           now,
    });

    if ((behavioral.recovery_score ?? 0) > 0) {
      evidence.push({
        user_id:               userId,
        financial_identity_id: identityId,
        evidence_type:         "recovery_event",
        source_layer:          "time_based_memory",
        evidence_score:        behavioral.recovery_score ?? 0,
        evidence_reference:    behavioralId,
        recorded_at:           now,
      });
    }
  }

  if (circlesCompleted > 0) {
    evidence.push({
      user_id:               userId,
      financial_identity_id: identityId,
      evidence_type:         "group_completion",
      source_layer:          "group_behavior",
      evidence_score:        Math.min(100, circlesCompleted * 20),
      evidence_reference:    null, // aggregate across many groups — no single row honestly represents it
      recorded_at:           now,
    });
  }

  // Behavioral signals evidence — defaults. References the specific row
  // latestValueWithSource() found the value in, not just the most recent
  // signal of any kind (Correction 4 / Task 28).
  if (latestDefaultCount > 0 || latestDefaultRate > 0) {
    evidence.push({
      user_id:               userId,
      financial_identity_id: identityId,
      evidence_type:         "default_event",
      source_layer:          "behavioral_signals",
      evidence_score:        Math.round((1 - latestDefaultRate) * 100),
      evidence_reference:    defaultRateSource ? defaultRateSource.id : null,
      recorded_at:           now,
    });
  }

  // Behavioral signals evidence — utility reliability. Same row-accurate
  // sourcing as default_event above.
  if (signals.length > 0) {
    evidence.push({
      user_id:               userId,
      financial_identity_id: identityId,
      evidence_type:         "utility_usage",
      source_layer:          "behavioral_signals",
      evidence_score:        Math.round((1 - latestUtilityFailureRate) * 100),
      evidence_reference:    utilityFailureRateSource ? utilityFailureRateSource.id : null,
      recorded_at:           now,
    });
  }

  const { error: evidenceError } = await supabase
    .from("financial_identity_evidence")
    .insert(evidence);
  if (evidenceError) throw new Error(`Evidence insert failed for ${userId}: ${evidenceError.message}`);

  // 8. Upsert traits — 11 named dimensions covering all source layers
  const computedTraits = [
    // From behavioral_metrics
    { trait_name: "consistency_score",    trait_value: Math.round(behavioral?.consistency_score ?? 0),        confidence: behavioral     ? 85 : 10 },
    { trait_name: "recovery_strength",    trait_value: Math.round(behavioral?.recovery_score    ?? 0),        confidence: behavioral     ? 80 : 10 },
    // From behavioral_signals
    { trait_name: "default_resistance",   trait_value: Math.round((1 - latestDefaultRate) * 100),             confidence: signals.length > 0 ? 85 : 10 },
    { trait_name: "utility_reliability",  trait_value: Math.round((1 - latestUtilityFailureRate) * 100),      confidence: signals.length > 0 ? 80 : 10 },
    { trait_name: "gaming_resistance",    trait_value: Math.round(100 - latestFreeRiderScore),                 confidence: signals.length > 0 ? 75 : 10 },
    { trait_name: "churn_resistance",     trait_value: Math.round(100 - latestChurnRiskScore),                 confidence: signals.length > 0 ? 70 : 10 },
    // From group_behavior
    { trait_name: "contribution_reliability", trait_value: Math.round(contributionTimingScore * 100),         confidence: gbmLifetime ? Math.min(100, circlesCompleted * 15 + 10) : 10 },
    { trait_name: "payout_completion_rate",   trait_value: Math.round(renewalRate * 100),                     confidence: gbmLifetime ? Math.min(100, groupsJoined * 15 + 10) : 10 },
    { trait_name: "group_engagement",         trait_value: Math.min(100, groupsJoined * 20),                  confidence: gbmLifetime ? Math.min(100, groupsJoined * 15) : 10 },
    // From financial_capacity
    { trait_name: "capacity_strength",    trait_value: capacityScore,                                         confidence: capacity       ? 80 : 10 },
    // From trust_engine
    { trait_name: "trust_strength",       trait_value: Math.round(trustScore),                                confidence: trust          ? 90 : 10 },
  ];

  const { data: existingTraits } = await supabase
    .from("financial_identity_traits")
    .select("id, trait_name")
    .eq("user_id", userId);

  const traitMap = new Map((existingTraits ?? []).map(t => [t.trait_name, t.id]));

  for (const trait of computedTraits) {
    const existingId = traitMap.get(trait.trait_name);
    if (existingId) {
      await supabase
        .from("financial_identity_traits")
        .update({
          financial_identity_id: identityId,
          trait_value:           trait.trait_value,
          confidence:            trait.confidence,
          calculated_at:         now,
        })
        .eq("id", existingId);
    } else {
      await supabase.from("financial_identity_traits").insert({
        user_id:               userId,
        financial_identity_id: identityId,
        trait_name:            trait.trait_name,
        trait_value:           trait.trait_value,
        confidence:            trait.confidence,
        calculated_at:         now,
      });
    }
  }

  // 9. Daily snapshot — idempotent via unique (user_id, snapshot_date) constraint
  const today          = new Date().toISOString().split("T")[0];
  const idempotencyKey = `${userId}:${today}`;

  await supabase
    .from("financial_identity_snapshots")
    .upsert(
      {
        user_id:             userId,
        snapshot_date:       today,
        identity_class:      identityClass,
        confidence_level:    confidenceLevel,
        trajectory,
        trust_score:         trustScore,
        // Must match financial_identities.reputation_strength's semantic (compositeScore,
        // set above) — this previously stored behavioralScore under the same field name,
        // a different number. Fixed here; snapshot rows written before this fix predate
        // the correction and remain behavioral-only (not retroactively recomputable, since
        // this whole pipeline has no as_of/historical-replay parameter).
        reputation_strength: compositeScore,
        circles_completed:   circlesCompleted,
        idempotency_key:     idempotencyKey,
      },
      { onConflict: "idempotency_key", ignoreDuplicates: true }
    );

  return { userId, identityClass, trajectory, compositeScore, changed };
}

// ── computeAllFinancialIdentities ─────────────────────────────────────────────
// Batch computation for all users who have an account.
// Processes sequentially to avoid overloading upstream tables.

export async function computeAllFinancialIdentities(trigger = "scheduled"): Promise<{
  success:   boolean;
  processed: number;
  failed:    number;
  errors:    string[];
}> {
  const { data: accounts } = await supabase
    .from("accounts")
    .select("owner_id")
    .eq("owner_type", "user")
    .eq("account_status", "active");

  const userIds = [...new Set((accounts ?? []).map(a => a.owner_id).filter(Boolean))];

  let processed = 0;
  let failed    = 0;
  const errors: string[] = [];

  for (const userId of userIds) {
    try {
      await computeFinancialIdentity(userId, trigger);
      processed++;
    } catch (err) {
      failed++;
      errors.push(`${userId}: ${(err as Error).message}`);
    }
  }

  return { success: failed === 0, processed, failed, errors };
}

// ── Read helpers ──────────────────────────────────────────────────────────────

export async function getFinancialIdentity(userId: string) {
  const { data, error } = await supabase
    .from("financial_identities")
    .select("*")
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw new Error(`Failed to fetch identity: ${error.message}`);
  return data;
}

export async function getFinancialIdentityHistory(userId: string, limit = 20) {
  const { data, error } = await supabase
    .from("financial_identity_history")
    .select("*")
    .eq("user_id", userId)
    .order("effective_at", { ascending: false })
    .limit(limit);
  if (error) throw new Error(`Failed to fetch identity history: ${error.message}`);
  return data ?? [];
}

export async function getFinancialIdentityEvidence(userId: string, limit = 50) {
  const { data, error } = await supabase
    .from("financial_identity_evidence")
    .select("*")
    .eq("user_id", userId)
    .order("recorded_at", { ascending: false })
    .limit(limit);
  if (error) throw new Error(`Failed to fetch identity evidence: ${error.message}`);
  return data ?? [];
}

export async function getFinancialIdentitySnapshots(userId: string, limit = 90) {
  const { data, error } = await supabase
    .from("financial_identity_snapshots")
    .select("*")
    .eq("user_id", userId)
    .order("snapshot_date", { ascending: false })
    .limit(limit);
  if (error) throw new Error(`Failed to fetch identity snapshots: ${error.message}`);
  return data ?? [];
}

export async function getFinancialIdentityTraits(userId: string) {
  const { data, error } = await supabase
    .from("financial_identity_traits")
    .select("*")
    .eq("user_id", userId)
    .order("trait_name");
  if (error) throw new Error(`Failed to fetch identity traits: ${error.message}`);
  return data ?? [];
}

// ── runFinancialIdentityPipeline ──────────────────────────────────────────────
// Scheduler entry point. Matches the return shape the scheduler expects.

export async function runFinancialIdentityPipeline(): Promise<{
  success: boolean;
  errors:  string[];
}> {
  const result = await computeAllFinancialIdentities("scheduled");
  return { success: result.success, errors: result.errors };
}
