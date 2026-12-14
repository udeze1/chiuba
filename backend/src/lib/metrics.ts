import { supabase } from "./supabase";
import { isAdministrativeOutcomeRule, memberFindingSignalSubject } from "./administrativeOutcomes";
import { triggerCapacity } from "./capacity";
import { emitEvent } from "./events";

type WindowType      = "7_day" | "30_day" | "90_day" | "lifetime";
type ProductContext  = "group_savings" | "daily_utilities" | "combined";
type BehavioralClass = "stable_saver" | "volatile_user" | "recovering_user" | "growth_stage" | "high_performer" | "cold_start";
type RatioTrend      = "improving" | "stable" | "declining";
type FrequencyBand   = "low" | "mid" | "high";

type SignalRow = {
  adjusted_signal: number;
  signal_direction: string;
  signal_core: string;
  created_at: string;
};

const WINDOW_DAYS: Record<WindowType, number> = {
  "7_day": 7,
  "30_day": 30,
  "90_day": 90,
  "lifetime": 365 * 5,
};

const RECENCY_HALF_LIFE: Record<WindowType, number> = {
  "7_day": 3,
  "30_day": 10,
  "90_day": 20,
  "lifetime": 30,
};

const MIN_SIGNALS = 5;

function windowStart(windowType: WindowType): Date {
  const d = new Date();
  d.setDate(d.getDate() - WINDOW_DAYS[windowType]);
  return d;
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

function stdDev(values: number[]): number {
  if (values.length < 2) return 0;
  const m = values.reduce((a, b) => a + b, 0) / values.length;
  return Math.sqrt(values.reduce((a, b) => a + Math.pow(b - m, 2), 0) / values.length);
}

function mean(values: number[]): number {
  return values.length === 0 ? 0 : values.reduce((a, b) => a + b, 0) / values.length;
}

function computeCurrentStreak(signals: SignalRow[]): number {
  // signals are desc — count consecutive positives from the front (most recent)
  let streak = 0;
  for (const s of signals) {
    if (s.signal_direction === "positive") streak++;
    else break;
  }
  return streak;
}

function computeLongestStreak(signals: SignalRow[]): number {
  let longest = 0;
  let run = 0;
  for (const s of [...signals].reverse()) {
    if (s.signal_direction === "positive") { run++; longest = Math.max(longest, run); }
    else run = 0;
  }
  return longest;
}

function computeRatioTrend(signals: SignalRow[]): RatioTrend | null {
  if (signals.length < 4) return null;
  const mid = Math.floor(signals.length / 2);
  // signals are desc — first half is most recent
  const recentRate = signals.slice(0, mid).filter(s => s.signal_direction === "positive").length / mid;
  const olderRate  = signals.slice(mid).filter(s => s.signal_direction === "positive").length / (signals.length - mid);
  const delta = recentRate - olderRate;
  if (delta > 0.1) return "improving";
  if (delta < -0.1) return "declining";
  return "stable";
}

function recencyWeighted(signals: SignalRow[], halfLifeDays: number): number {
  const now = Date.now();
  let numerator = 0;
  let denominator = 0;
  for (const s of signals) {
    const ageDays = (now - new Date(s.created_at).getTime()) / 86400000;
    const weight  = Math.pow(0.5, ageDays / halfLifeDays);
    numerator  += s.adjusted_signal * weight;
    denominator += weight;
  }
  return denominator > 0 ? numerator / denominator : 0;
}

function classify(params: {
  successRatio: number;
  failureRatio: number;
  currentStreak: number;
  isColdStart: boolean;
}): BehavioralClass {
  if (params.isColdStart) return "cold_start";
  if (params.successRatio >= 0.9 && params.currentStreak >= 5) return "high_performer";
  if (params.successRatio >= 0.75) return "stable_saver";
  if (params.failureRatio > 0.3 && params.successRatio < 0.5) return "volatile_user";
  if (params.failureRatio > 0.15 && params.successRatio >= 0.6) return "recovering_user";
  return "growth_stage";
}

// ─── Core computation ─────────────────────────────────────────────────────────

async function computeAndUpsert(
  userId: string,
  productContext: ProductContext,
  windowType: WindowType,
  signals: SignalRow[],
  wStart: Date,
  wEnd: Date
): Promise<void> {
  const total = signals.length;
  const nowIso = wEnd.toISOString();

  // If window is empty but an existing row exists, reset it to cold-start state
  // so it reflects the now-empty window rather than carrying stale data forward.
  if (total === 0) {
    const { data: existingEmpty } = await supabase
      .from("behavioral_metrics")
      .select("id")
      .eq("user_id", userId)
      .eq("product_context", productContext)
      .eq("window_type", windowType)
      .maybeSingle();
    if (existingEmpty?.id) {
      await supabase.from("behavioral_metrics").update({
        signals_processed: 0,
        is_cold_start: true,
        minimum_signals_reached: false,
        window_start: wStart.toISOString(),
        window_end: nowIso,
        updated_at: nowIso,
      }).eq("id", existingEmpty.id);
    }
    return;
  }

  const nowMs = wEnd.getTime();

  // Ascending order (oldest first) — needed for streak and recovery scanning
  const asc = [...signals].reverse();

  // Direction groups
  const positive = signals.filter(s => s.signal_direction === "positive");
  const negative = signals.filter(s => s.signal_direction === "negative");
  const neutral  = signals.filter(s => s.signal_direction !== "positive" && s.signal_direction !== "negative");

  const positiveCount = positive.length;
  const negativeCount = negative.length;

  // ─── D8: Ratio Memory ──────────────────────────────────────────────────────
  const successRatio = positiveCount / total;
  const failureRatio = negativeCount / total;
  const trend        = computeRatioTrend(signals);
  // recovery_ratio (% of failures that were recovered) computed after D4 — depends on recoveryCount

  // ─── D2: Consistency — signal value spread ─────────────────────────────────
  const signalStd         = stdDev(signals.map(s => s.adjusted_signal));
  const behavioralVariance = signalStd;
  const consistencyScore   = Math.max(0, Math.min(1, 1 - signalStd));
  const volatilityScore    = Math.min(1, signalStd);
  // volatility_index: composite of value variance + inverse consistency
  const volatilityIndex    = Math.min(1, (volatilityScore + (1 - consistencyScore)) / 2);

  // ─── D2: Timing variance — regularity of signal arrival intervals ──────────
  // High coefficient-of-variation in gap lengths → high timing variance.
  let timingVariance    = 1.0;
  let scheduleStability = 0.0;
  if (asc.length >= 2) {
    const gaps: number[] = [];
    for (let i = 1; i < asc.length; i++) {
      const gapHours = (new Date(asc[i].created_at).getTime() - new Date(asc[i - 1].created_at).getTime()) / 3600000;
      gaps.push(gapHours);
    }
    const gapMean = mean(gaps);
    const gapCV   = gapMean > 0 ? stdDev(gaps) / gapMean : 1;
    timingVariance    = Math.min(1, gapCV);
    scheduleStability = Math.max(0, 1 - timingVariance);
  }

  // ─── D7: Stability Memory ──────────────────────────────────────────────────
  const stabilitySignals = signals.filter(s => s.signal_core === "stability");
  const stabilityScore   = stabilitySignals.length > 0
    ? mean(stabilitySignals.map(s => s.adjusted_signal))
    : null;

  // equilibrium_index: ratio of positive energy to total signal energy (0=all negative, 1=all positive)
  const positiveSum = positive.reduce((a, s) => a + s.adjusted_signal, 0);
  const negativeAbs = Math.abs(negative.reduce((a, s) => a + s.adjusted_signal, 0));
  const equilibriumIndex = (positiveSum + negativeAbs) > 0
    ? positiveSum / (positiveSum + negativeAbs)
    : 0.5;

  // inflow_stability: how consistent are positive signal values? 1 - CV
  let inflowStability: number | null = null;
  if (positiveCount >= 2) {
    const pVals = positive.map(s => s.adjusted_signal);
    const pMean = mean(pVals);
    const pCV   = pMean > 0 ? stdDev(pVals) / pMean : 1;
    inflowStability = Math.max(0, Math.min(1, 1 - pCV));
  }

  // outflow_consistency: how consistent are negative signal values? 1 - CV
  let outflowConsistency: number | null = null;
  if (negativeCount >= 2) {
    const nVals = negative.map(s => Math.abs(s.adjusted_signal));
    const nMean = mean(nVals);
    const nCV   = nMean > 0 ? stdDev(nVals) / nMean : 1;
    outflowConsistency = Math.max(0, Math.min(1, 1 - nCV));
  }

  // ─── D3: Streak Memory ────────────────────────────────────────────────────
  const streak  = computeCurrentStreak(signals);
  const longest = computeLongestStreak(signals);
  const streakStrength = longest > 0 ? streak / longest : 0;

  // streak_broken_at: most recent timestamp where a negative signal ended a positive run.
  // Scan ascending — keep overwriting so we end on the most recent break.
  let streakBrokenAt: string | null = null;
  {
    let hadPositive = false;
    for (const s of asc) {
      if (s.signal_direction === "positive") {
        hadPositive = true;
      } else if (s.signal_direction === "negative" && hadPositive) {
        streakBrokenAt = s.created_at;
        hadPositive = false;
      }
    }
  }

  // ─── D4: Recovery Memory ──────────────────────────────────────────────────
  // For each negative signal, inspect the immediately following signal.
  let recoveryCount = 0;
  const recoveryDays: number[] = [];
  let lastRecoveryAt: string | null = null;
  const postFailureNext: SignalRow[] = [];

  for (let i = 0; i < asc.length - 1; i++) {
    if (asc[i].signal_direction !== "negative") continue;
    const next = asc[i + 1];
    postFailureNext.push(next);
    if (next.signal_direction === "positive") {
      recoveryCount++;
      recoveryDays.push(
        (new Date(next.created_at).getTime() - new Date(asc[i].created_at).getTime()) / 86400000
      );
      lastRecoveryAt = next.created_at; // ascending scan → last assignment = most recent
    }
  }

  const recoveryScore        = negativeCount > 0 ? recoveryCount / negativeCount : null;
  const recoveryVelocity     = recoveryDays.length > 0 ? mean(recoveryDays) : null;
  const postFailureStability = postFailureNext.length > 0
    ? postFailureNext.filter(s => s.signal_direction === "positive").length / postFailureNext.length
    : null;

  // D8 recovery_ratio: % of failures that were recovered (approved schema definition)
  const recoveryRatio = negativeCount > 0 ? recoveryCount / negativeCount : 0;

  // ─── D5: Decay Logic ─────────────────────────────────────────────────────
  // Stepped decay by age bracket (unlike recency_weighted which uses exponential).
  // 0–30d: 1.0 | 31–90d: 0.7 | 91–180d: 0.5 | 181+d: 0.2
  let decayedNumerator   = 0;
  let decayedDenominator = 0;
  const decayBucketCounts: Record<string, number> = { "1": 0, "0.7": 0, "0.5": 0, "0.2": 0 };

  for (const s of signals) {
    const ageDays = (nowMs - new Date(s.created_at).getTime()) / 86400000;
    const w = ageDays <= 30 ? 1.0 : ageDays <= 90 ? 0.7 : ageDays <= 180 ? 0.5 : 0.2;
    decayedNumerator   += s.adjusted_signal * w;
    decayedDenominator += w;
    decayBucketCounts[String(w)] = (decayBucketCounts[String(w)] ?? 0) + 1;
  }

  const decayedBehaviorScore = decayedDenominator > 0
    ? Math.max(0, Math.min(1, decayedNumerator / decayedDenominator))
    : 0;

  // decay_factor_applied: the weight tier used by the plurality of signals
  let dominantDecayFactor = 1.0;
  let dominantCount = 0;
  for (const [k, c] of Object.entries(decayBucketCounts)) {
    if (c > dominantCount) { dominantCount = c; dominantDecayFactor = Number(k); }
  }

  // ─── D6: Predictability ───────────────────────────────────────────────────
  // Group signals into monthly buckets. High variance across monthly success rates = low predictability.
  let predictabilityScore = 0.5; // neutral until we have at least 2 months of data
  {
    const buckets: Record<string, { pos: number; total: number }> = {};
    for (const s of signals) {
      const dt  = new Date(s.created_at);
      const key = `${dt.getFullYear()}-${dt.getMonth()}`;
      if (!buckets[key]) buckets[key] = { pos: 0, total: 0 };
      buckets[key].total++;
      if (s.signal_direction === "positive") buckets[key].pos++;
    }
    const rates = Object.values(buckets).map(b => b.pos / b.total);
    if (rates.length >= 2) {
      const rateStd = stdDev(rates);
      // max possible std dev for [0,1] proportions is 0.5
      predictabilityScore = Math.max(0, 1 - Math.min(1, rateStd / 0.5));
    }
  }

  // ─── D1: Frequency ────────────────────────────────────────────────────────
  const windowDays             = WINDOW_DAYS[windowType];
  const activityFrequency      = total / windowDays;
  const participationFrequency = activityFrequency; // semantic alias for group participation context
  const freqBand: FrequencyBand = activityFrequency < 0.5 ? "low" : activityFrequency < 2 ? "mid" : "high";

  // ─── Recency weighted (exponential) ───────────────────────────────────────
  const recencyScore = recencyWeighted(signals, RECENCY_HALF_LIFE[windowType]);

  // ─── Cold start + classification ──────────────────────────────────────────
  const isColdStart         = total < MIN_SIGNALS;
  const behavioralClass     = classify({ successRatio, failureRatio, currentStreak: streak, isColdStart });
  // classification_confidence: 0–100 scale (CHECK constraint on table)
  const classificationConfidence = Math.round(Math.min(100, (total / 20) * 100));

  // ─── Read existing row — needed to preserve cold_start_cleared_at ─────────
  const { data: existing } = await supabase
    .from("behavioral_metrics")
    .select("id, is_cold_start, cold_start_cleared_at, current_streak")
    .eq("user_id", userId)
    .eq("product_context", productContext)
    .eq("window_type", windowType)
    .maybeSingle();

  const prevWasColdStart = existing?.is_cold_start ?? true;
  const coldStartClearedAt: string | null =
    existing?.cold_start_cleared_at
      ? existing.cold_start_cleared_at       // already set in a prior computation
      : (!isColdStart && prevWasColdStart ? nowIso : null); // first time crossing the threshold

  const idempotencyKey = `${userId}:${productContext}:${windowType}:none:${wEnd.toISOString().slice(0, 10)}`;

  // ── Audit & explainability ─────────────────────────────────────────────────
  // decayed_behavior_score derives its weight from each signal's age *relative
  // to nowMs*, not from behavioral_signals.signal_weight — so it does not
  // depend on the weekly decay job's mutation of that column. Capturing the
  // exact per-signal inputs here still matters: it's what lets a future audit
  // fully explain this row from one query, without re-deriving the weight
  // formula from ageDays by hand.
  const inputsSnapshot = {
    signals: signals.map(s => ({
      adjusted_signal:  s.adjusted_signal,
      signal_direction: s.signal_direction,
      signal_core:      s.signal_core,
      created_at:       s.created_at,
    })),
    signals_processed: total,
    window_start:       wStart.toISOString(),
    window_end:          nowIso,
    computed_at:          nowIso,
  };

  const row = {
    user_id:         userId,
    product_context: productContext,
    window_type:     windowType,
    window_start:    wStart.toISOString(),
    window_end:      nowIso,
    signals_processed: total,

    // D8 — Ratio Memory
    success_ratio:  successRatio,
    failure_ratio:  failureRatio,
    recovery_ratio: recoveryRatio,
    ratio_trend:    trend,

    // D2 — Consistency
    // Stage 3 / Phase 4 (F-07, settled decision 1): a spread of values over fewer than MIN_SIGNALS signals says nothing; one signal has zero spread, which is NOT
    // perfect consistency. Unknown (NULL) below the existing cold-start floor; numbers at or above it are exactly as before.
    consistency_score:   isColdStart ? null : consistencyScore,
    behavioral_variance: isColdStart ? null : behavioralVariance,
    timing_variance:     timingVariance,
    schedule_stability:  scheduleStability,

    // D7 — Stability Memory
    stability_score:     stabilityScore,
    volatility_score:    isColdStart ? null : volatilityScore,
    volatility_index:    isColdStart ? null : volatilityIndex,
    equilibrium_index:   equilibriumIndex,
    inflow_stability:    inflowStability,
    outflow_consistency: outflowConsistency,

    // D3 — Streak Memory
    current_streak:   streak,
    longest_streak:   longest,
    streak_strength:  streakStrength,
    streak_broken_at: streakBrokenAt,

    // D4 — Recovery Memory
    recovery_score:         recoveryScore,
    recovery_velocity:      recoveryVelocity,
    post_failure_stability: postFailureStability,
    last_recovery_at:       lastRecoveryAt,

    // D5 — Decay Logic
    decayed_behavior_score: decayedBehaviorScore,
    decay_factor_applied:   dominantDecayFactor,
    last_decay_applied_at:  nowIso,

    // D6 — Predictability
    predictability_score: predictabilityScore,

    // D1 — Frequency
    activity_frequency_score:   activityFrequency,
    participation_frequency:    participationFrequency,
    transaction_frequency_band: freqBand,

    // Recency
    recency_weighted_score: recencyScore,

    // Cold start + classification
    is_cold_start:             isColdStart,
    minimum_signals_reached:   !isColdStart,
    cold_start_cleared_at:     coldStartClearedAt,
    behavioral_class:          behavioralClass,
    classification_confidence: classificationConfidence,
    classified_at:             nowIso,

    // Housekeeping
    last_signal_at:  signals[0]?.created_at ?? null,
    idempotency_key: idempotencyKey,
    updated_at:      nowIso,

    // Audit & explainability
    inputs_snapshot: inputsSnapshot,
  };

  if (existing?.id) {
    await supabase.from("behavioral_metrics").update(row).eq("id", existing.id);
  } else {
    await supabase.from("behavioral_metrics").insert(row);
  }

  // IG-10 — real, lifetime contribution streaks only (not the rolling 7/30/90
  // day windows, which would re-fire on the same streak repeatedly as it ages
  // in and out of shorter windows). Fires once per new multiple of 5 crossed
  // (floor-based, not equality, so a batch recompute that jumps several
  // signals at once still fires exactly once) — 5 is already this file's own
  // "high_performer" streak threshold above, not an arbitrary new number.
  if (productContext === "group_savings" && windowType === "lifetime" && streak > 0) {
    const prevMilestone = Math.floor((existing?.current_streak ?? 0) / 5);
    const newMilestone  = Math.floor(streak / 5);
    if (newMilestone > prevMilestone) {
      emitEvent({
        eventType: "streak_milestone",
        aggregateId: userId,
        aggregateType: "user",
        payload: { count: streak },
        source: "metrics",
      }).catch(err => {
        console.error("[METRICS] streak_milestone emit failed:", { userId, error: (err as Error).message });
      });
    }
  }
}

async function computeForContext(userId: string, productContext: ProductContext): Promise<void> {
  let query = supabase
    .from("behavioral_signals")
    .select("adjusted_signal, signal_direction, signal_core, created_at, rule_id, idempotency_key")
    .eq("user_id", userId)
    .order("created_at", { ascending: false });

  if (productContext !== "combined") {
    query = query.eq("product_type", productContext);
  }

  const { data: allRows, error } = await query;
  // Stage 3B D7: historical administrative-outcome signals stay in the table but never count as member behaviour.
  const notAdmin = (allRows ?? []).filter((r: { rule_id?: string | null }) => !isAdministrativeOutcomeRule(r.rule_id));
  // Stage 3B F: a negative signal produced by a member finding that was later OVERTURNED (withdrawn/corrected) stays in the table but is no longer current member conduct. Loaded lazily (no import cycle).
  const subjects = notAdmin.map(r => memberFindingSignalSubject(r)).filter((x): x is string => !!x);
  let overturned = new Set<string>();
  if (subjects.length > 0) { const { loadOverturnedSubjects } = await import("./attributionCorrections"); overturned = await loadOverturnedSubjects(subjects); }
  const all = overturned.size === 0 ? notAdmin : notAdmin.filter(r => { const t = memberFindingSignalSubject(r); return !(t && overturned.has(t)); });
  if (error || all.length === 0) return;

  const now = new Date();
  const windows: WindowType[] = ["7_day", "30_day", "90_day", "lifetime"];

  await Promise.all(
    windows.map((wt) => {
      const wStart   = windowStart(wt);
      const inWindow = all.filter(s => new Date(s.created_at) >= wStart);
      return computeAndUpsert(userId, productContext, wt, inWindow, wStart, now);
    })
  );
}

// Called fire-and-forget from emitSignal.
// Recomputes only the contexts touched by this product type (+ combined).
// After metrics are written, triggers capacity computation in the background.
export async function triggerMetrics(userId: string, productType: "group_savings" | "daily_utilities"): Promise<void> {
  const contexts: ProductContext[] = [productType, "combined"];
  await Promise.all(contexts.map(ctx => computeForContext(userId, ctx)));

  triggerCapacity(userId).catch(err => {
    console.error("[CAPACITY] Computation failed:", { userId, error: (err as Error).message });
  });
}

// Batch recompute for all users — called by daily scheduler to refresh decay and window boundaries.
export async function runMetricsPipeline(): Promise<{ success: boolean; errors: string[] }> {
  const { data: accounts } = await supabase.from("accounts").select("owner_id");
  const userIds = [...new Set((accounts ?? []).map(a => a.owner_id).filter(Boolean))];

  const errors: string[] = [];
  for (const userId of userIds) {
    try {
      await Promise.all([
        computeForContext(userId, "group_savings"),
        computeForContext(userId, "daily_utilities"),
        computeForContext(userId, "combined"),
      ]);
    } catch (err) {
      errors.push(`${userId}: ${(err as Error).message}`);
    }
  }
  return { success: errors.length === 0, errors };
}
