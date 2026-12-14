import { supabase } from "./supabase";
import { triggerMetrics } from "./metrics";
import { isAdministrativeOutcomeRule } from "./administrativeOutcomes";
import { triggerFraudCheck } from "./fraud";

// Fixed rule IDs — seeded once in rule_definitions, never queried at runtime.
export const RULES = {
  CONTRIBUTION_SUCCESS:  "a1b2c3d4-0001-0000-0000-000000000001",
  PAYOUT_COMPLETED:      "a1b2c3d4-0002-0000-0000-000000000002",
  TRANSFER_COMPLETED:    "a1b2c3d4-0003-0000-0000-000000000003",
  DEPOSIT_SUCCESS:       "a1b2c3d4-0004-0000-0000-000000000004",
  WITHDRAWAL_SUCCESS:    "a1b2c3d4-0005-0000-0000-000000000005",
  AIRTIME_PURCHASE:      "a1b2c3d4-0006-0000-0000-000000000006",
  BILL_PAYMENT:          "a1b2c3d4-0007-0000-0000-000000000007",
  WITHDRAWAL_REVERSED:   "a1b2c3d4-0008-0000-0000-000000000008",
  DATA_PURCHASE:         "a1b2c3d4-0009-0000-0000-000000000009",
  DEPOSIT_FAILED:        "a1b2c3d4-0010-0000-0000-000000000010",
  TRANSFER_FAILED:       "a1b2c3d4-0011-0000-0000-000000000011",
  // Layer 16 review — admin freeze/unfreeze/dissolve previously emitted an
  // event (notifications) and an admin_actions row (audit) but never a
  // signal, leaving these real events invisible to Trust/Behavioral
  // Intelligence. See migration 20260806_admin_action_rule_definitions.sql.
  ADMIN_ACCOUNT_FROZEN:   "a1b2c3d4-0012-0000-0000-000000000012",
  ADMIN_ACCOUNT_UNFROZEN: "a1b2c3d4-0013-0000-0000-000000000013",
  ADMIN_GROUP_FROZEN:     "a1b2c3d4-0014-0000-0000-000000000014",
  ADMIN_GROUP_UNFROZEN:   "a1b2c3d4-0015-0000-0000-000000000015",
  ADMIN_GROUP_DISSOLVED:  "a1b2c3d4-0016-0000-0000-000000000016",
  // Extends the same fix to every other admin decision that changes a
  // user's financial identity, risk, compliance, or dispute standing — not
  // just freeze/unfreeze/dissolve. See migration
  // 20260807b_admin_signal_rule_definitions.sql.
  ADMIN_KYC_APPROVED:       "a1b2c3d4-0017-0000-0000-000000000017",
  ADMIN_KYC_REJECTED:       "a1b2c3d4-0018-0000-0000-000000000018",
  ADMIN_AML_CASE_CLEARED:   "a1b2c3d4-0019-0000-0000-000000000019",
  ADMIN_FRAUD_FLAG_RESOLVED: "a1b2c3d4-0020-0000-0000-000000000020",
  ADMIN_DISPUTE_RESOLVED:   "a1b2c3d4-0021-0000-0000-000000000021",
  ADMIN_RISK_FLAG_CREATED:  "a1b2c3d4-0022-0000-0000-000000000022",
  ADMIN_RISK_FLAG_RESOLVED: "a1b2c3d4-0023-0000-0000-000000000023",
  // Group standing change, not admin-decision-specific — covers both the
  // manual admin trigger and the future automated detection job (both call
  // groupMembership.ts's removeDefaultingMember()). See migration
  // 20260807c_member_removed_rule_definition.sql.
  MEMBER_REMOVED_FOR_DEFAULT: "a1b2c3d4-0024-0000-0000-000000000024",
  // Layer 17 review — a denied chargeback is the one support-flow outcome
  // that says something real about the user (their claim was found
  // unfounded). "refunded" confirms the platform/provider was at fault, not
  // the user's behavior — correctly emits no signal, no rule needed for it.
  // See migration 20260721_layer17_support_production_hardening.sql.
  CHARGEBACK_DENIED: "a1b2c3d4-0025-0000-0000-000000000025",
} as const;


// Maximum same-core signals per user per calendar day before saturation kicks in.
// Beyond the limit, each extra signal is multiplied by a diminishing-returns factor
// (0.5 → 0.25 → 0.1) so signal gaming is unprofitable but not zeroed out.
const SATURATION_DAILY_LIMITS: Record<SignalCore, number> = {
  reliability:  3,   // contribution events — 3 per day is the max realistic group member
  consistency:  5,   // payout / cycle events
  recovery:     2,   // recovery signals are rare; cap tightly
  streaks:      3,   // streak signals
  stability:    5,   // deposit / bill payments
  ratios:       10,  // general ratio-based signals
  engagement:   8,   // transfer / utility engagement
  social:       5,   // social / group signals
};

type SignalCore      = "reliability" | "consistency" | "recovery" | "streaks" | "stability" | "ratios" | "engagement" | "social";
type SignalDirection = "positive" | "negative" | "neutral";
type IntentClass    = "good_intent" | "bad_intent" | "neutral";
type ProductType    = "group_savings" | "daily_utilities";

export type EmitSignalParams = {
  // ── Required core fields ───────────────────────────────────────────────────
  userId:          string;
  eventId:         string | null;
  eventType:       string;
  ruleId:          string;
  signalCore:      SignalCore;
  rawSignal:       number;
  signalDirection: SignalDirection;
  intentClass:     IntentClass;
  productType:     ProductType;
  transactionId?:  string;
  /** Stage 3B Task 6: for a signal that has no transaction (a confirmed risk-flag or account-freeze member finding): "<subjectType>|<subjectId>". Gives the row a de-duplicating key that links it back to its finding, so an overturned finding can be excluded from current conduct. */
  idempotencyScope?: string;
  groupId?:        string;

  // ── Contribution signals ───────────────────────────────────────────────────
  // Pass these when the event is a group contribution.
  contributionConsistencyRate?: number;    // 0-1: on-time contributions / total expected
  cycleCompletionStreak?:       number;    // consecutive on-time contributions
  contributionTimelinessDays?:  number;    // negative = paid early, positive = paid late
  amountAdherenceRate?:         number;    // 1.0 = paid full amount, < 1.0 = short-paid
  preContributionBalanceCheck?: boolean;   // true = user had sufficient balance before contributing

  // ── Payout signals ─────────────────────────────────────────────────────────
  // Pass these when the event is a payout receipt (from the recipient's perspective).
  payoutAcceptanceSpeedHours?: number;     // hours from payout trigger to receipt
  earlyWithdrawalAttempts?:    number;     // attempted to pull out early

  // ── Utility signals ────────────────────────────────────────────────────────
  // If omitted for daily_utilities events, computed automatically from transaction history.
  utilityAttemptCount?:            number;
  utilityFailureCount?:            number;
  utilityRecoveryRate?:            number;  // recoveries / failures (0-1)
  utilityInsufficientFundsStreak?: number;  // consecutive insufficient-funds failures

  // ── Social signals ─────────────────────────────────────────────────────────
  helpingBehaviorCount?:  number;
  leadershipScore?:       number;  // 0-100
  disputeInvolvementRate?: number; // disputes per period (0-1)

  // ── Payout goal ────────────────────────────────────────────────────────────
  payoutGoalAdherence?: boolean;       // true = payout used as stated (savings goal met)

  // ── Group-level aggregate signals ──────────────────────────────────────────
  // Snapshot of the group's overall health at the time of this event.
  groupContributionRate?:    number;   // group-wide on-time contribution rate
  groupCycleCompletionRate?: number;
  groupDefaultRate?:         number;
  groupPayoutDisputeRate?:   number;   // dispute rate on payouts within this group
  groupRecoveryRate?:        number;   // how well the group recovers from defaults
  groupChurnRate?:           number;   // member churn rate
  groupAvgTimelinesScore?:   number;   // average timeliness across all members
};

// ── Internal DB helpers ────────────────────────────────────────────────────────

// Queries contribution transaction history to compute default metrics.
// A "default" in the group savings context = a failed or reversed contribution.
async function computeUserDefaultMetrics(userId: string): Promise<{
  defaultCount:   number;
  defaultRate:    number;
  recoveryRate:   number;
}> {
  try {
    const { data } = await supabase
      .from("transactions")
      .select("status")
      .eq("initiated_by", userId)
      .eq("transaction_type", "contribution");

    if (!data || data.length === 0) return { defaultCount: 0, defaultRate: 0, recoveryRate: 1 };

    const total     = data.length;
    const failed    = data.filter(t => t.status === "failed" || t.status === "reversed").length;
    const recovered = data.filter(t => t.status === "reversed").length;

    return {
      defaultCount: failed,
      defaultRate:  total   > 0 ? parseFloat((failed    / total).toFixed(4)) : 0,
      recoveryRate: failed  > 0 ? parseFloat((recovered / failed).toFixed(4)) : 1,
    };
  } catch {
    return { defaultCount: 0, defaultRate: 0, recoveryRate: 1 };
  }
}

// Queries utility transaction history to compute cumulative attempt/failure counts.
// Called automatically for daily_utilities signals when caller doesn't provide counts.
async function computeUtilityMetrics(userId: string): Promise<{
  attemptCount: number;
  failureCount: number;
}> {
  try {
    const { data } = await supabase
      .from("transactions")
      .select("status")
      .eq("initiated_by", userId)
      .in("transaction_type", ["airtime", "data", "bill"]);

    if (!data) return { attemptCount: 0, failureCount: 0 };

    return {
      attemptCount: data.length,
      failureCount: data.filter(t => t.status === "failed" || t.status === "reversed").length,
    };
  } catch {
    return { attemptCount: 0, failureCount: 0 };
  }
}

// ── Saturation check ──────────────────────────────────────────────────────────
// Counts same-core signals emitted by this user today. Beyond the daily limit,
// returns a diminishing-returns context_multiplier so repeated gaming adds
// progressively less to the score while still satisfying the CHECK constraint:
//   adjusted_signal = raw_signal * context_multiplier
//
// Multipliers are exact-representable fractions (1.0, 0.5, 0.25, 0.1) so
// JavaScript multiplication + toFixed(8) rounding produces values that Postgres
// NUMERIC arithmetic agrees with — no CHECK constraint violations.

async function checkSaturation(
  userId: string,
  signalCore: SignalCore,
  rawSignal: number,
): Promise<{
  contextMultiplier:   number;
  adjustedSignal:      number;
  saturationApplied:   boolean;
  saturationCap:       number | null;
}> {
  const todayUtc = new Date();
  todayUtc.setUTCHours(0, 0, 0, 0);

  const { count } = await supabase
    .from("behavioral_signals")
    .select("*", { count: "exact", head: true })
    .eq("user_id", userId)
    .eq("signal_core", signalCore)
    .gte("created_at", todayUtc.toISOString());

  const todayCount = count ?? 0;
  const limit      = SATURATION_DAILY_LIMITS[signalCore];
  const excess     = todayCount - limit;

  const contextMultiplier =
    excess <= 0  ? 1.0  :
    excess <= 3  ? 0.5  :
    excess <= 7  ? 0.25 :
                   0.1;

  const adjustedSignal   = parseFloat((rawSignal * contextMultiplier).toFixed(8));
  const saturationApplied = excess > 0;

  return {
    contextMultiplier,
    adjustedSignal,
    saturationApplied,
    saturationCap: saturationApplied ? adjustedSignal : null,
  };
}

// ── emitSignal ─────────────────────────────────────────────────────────────────
// Emits one behavioral signal per financial event.
// Never throws — signal failure must never block the primary operation.
// Computes and writes default metrics + utility metrics at insert time so that
// the Financial Identity layer has real data (not NULL) on every signal row.

export async function emitSignal(params: EmitSignalParams): Promise<void> {
  if (isAdministrativeOutcomeRule(params.ruleId)) return;   // Stage 3B D7: administrative resolution is not member behaviour (see ADMINISTRATIVE_OUTCOME_RULE_IDS)
  if (!params.eventId) {
    console.warn("[SIGNAL] Skipped — no event ID (event emission may have failed):", {
      eventType: params.eventType,
      userId:    params.userId,
    });
    return;
  }

  // Scoped per-user (not just per-transaction+rule) so two different users
  // signaled from the same transaction (e.g. a transfer's sender and
  // recipient) never collide on this unique key — only a genuine re-delivery
  // of the SAME user's SAME event is meant to be caught here.
  const idempotencyKey = params.transactionId
    ? `${params.transactionId}:${params.ruleId}:${params.userId}`
    : params.idempotencyScope
    ? `${params.idempotencyScope}:${params.ruleId}:${params.userId}`
    : null;

  // ── Resolve utility counts ─────────────────────────────────────────────────
  // Auto-compute from transaction history for daily_utilities events if caller
  // didn't provide them (which is the case for all current utility route calls).
  let utilityAttemptCount = params.utilityAttemptCount ?? null;
  let utilityFailureCount = params.utilityFailureCount ?? null;

  if (params.productType === "daily_utilities" && utilityAttemptCount === null) {
    const utilityMetrics  = await computeUtilityMetrics(params.userId);
    utilityAttemptCount   = utilityMetrics.attemptCount;
    utilityFailureCount   = utilityMetrics.failureCount;
  }

  // utility_failure_rate = failures / attempts (computed from resolved counts)
  const utilityFailureRate =
    utilityAttemptCount !== null &&
    utilityFailureCount !== null &&
    utilityAttemptCount > 0
      ? parseFloat((utilityFailureCount / utilityAttemptCount).toFixed(4))
      : null;

  // ── Resolve default metrics ────────────────────────────────────────────────
  // Always computed from contribution transaction history so every signal row
  // carries the user's cumulative default profile at the time of the event.
  const dm = await computeUserDefaultMetrics(params.userId);

  // ── Saturation check ───────────────────────────────────────────────────────
  // Determines context_multiplier and adjusted_signal based on how many same-core
  // signals this user has already emitted today. Excess signals receive diminishing
  // returns (0.5 / 0.25 / 0.1) to prevent gaming while satisfying the CHECK constraint.
  const sat = await checkSaturation(params.userId, params.signalCore, params.rawSignal);

  // ── Write signal row ───────────────────────────────────────────────────────
  const { error } = await supabase.from("behavioral_signals").insert({
    user_id:          params.userId,
    event_id:         params.eventId,
    event_type:       params.eventType as never,
    rule_id:          params.ruleId,
    product_type:     params.productType,
    signal_core:      params.signalCore,
    signal_direction: params.signalDirection,
    intent_class:     params.intentClass,
    raw_signal:       params.rawSignal,
    adjusted_signal:  sat.adjustedSignal,
    context_multiplier: sat.contextMultiplier,
    signal_source:    "event",
    signal_weight:    1.0,               // starts at full weight; decayed by signal_decay pipeline
    saturation_applied: sat.saturationApplied,
    saturation_cap:     sat.saturationCap,
    group_id:         params.groupId ?? null,
    idempotency_key:  idempotencyKey,

    // Contribution signals
    contribution_consistency_rate:  params.contributionConsistencyRate  ?? null,
    cycle_completion_streak:        params.cycleCompletionStreak        ?? null,
    contribution_timeliness_days:   params.contributionTimelinessDays   ?? null,
    amount_adherence_rate:          params.amountAdherenceRate          ?? null,
    pre_contribution_balance_check: params.preContributionBalanceCheck  ?? null,

    // Payout signals
    payout_acceptance_speed_hours: params.payoutAcceptanceSpeedHours ?? null,
    early_withdrawal_attempts:     params.earlyWithdrawalAttempts    ?? null,
    payout_goal_adherence:         params.payoutGoalAdherence        ?? null,

    // Utility signals — resolved above (auto-computed or from caller)
    utility_attempt_count:             utilityAttemptCount,
    utility_failure_count:             utilityFailureCount,
    utility_failure_rate:              utilityFailureRate,
    utility_recovery_rate:             params.utilityRecoveryRate             ?? null,
    utility_insufficient_funds_streak: params.utilityInsufficientFundsStreak  ?? null,

    // Default metrics — always written; NULL only if user has zero contribution history
    user_default_count:          dm.defaultCount > 0 ? dm.defaultCount  : null,
    user_default_rate:           dm.defaultCount > 0 ? dm.defaultRate   : null,
    user_default_recovery_rate:  dm.defaultCount > 0 ? dm.recoveryRate  : null,

    // Social signals
    helping_behavior_count:   params.helpingBehaviorCount    ?? null,
    leadership_score:         params.leadershipScore         ?? null,
    dispute_involvement_rate: params.disputeInvolvementRate  ?? null,

    // Group-level aggregate signals
    group_contribution_rate:    params.groupContributionRate   ?? null,
    group_cycle_completion_rate: params.groupCycleCompletionRate ?? null,
    group_default_rate:         params.groupDefaultRate        ?? null,
    group_payout_dispute_rate:  params.groupPayoutDisputeRate  ?? null,
    group_recovery_rate:        params.groupRecoveryRate       ?? null,
    group_churn_rate:           params.groupChurnRate          ?? null,
    group_avg_timeliness_score: params.groupAvgTimelinesScore  ?? null,

    // free_rider_score, churn_risk_score, debt_interference_detected are computed
    // by the signal_enrichment scheduler job (they require cross-user comparison
    // and historical pattern analysis — cannot be derived from a single event).
  });

  if (error) {
    console.error("[AUDIT] Failed to emit behavioral signal — requires investigation:", {
      userId:    params.userId,
      eventType: params.eventType,
      ruleId:    params.ruleId,
      error:     error.message,
    });
    return;
  }

  // Fire-and-forget — none of these must ever block the primary response
  triggerMetrics(params.userId, params.productType).catch(err => {
    console.error("[METRICS] Computation failed:", { userId: params.userId, error: (err as Error).message });
  });

  triggerFraudCheck(params.userId).catch(err => {
    console.error("[FRAUD] Check failed:", { userId: params.userId, error: (err as Error).message });
  });
}

// ── Signal enrichment (periodic) ───────────────────────────────────────────────
// Computes three complex signals that require historical pattern analysis and
// cannot be derived from a single event at emission time:
//
//   free_rider_score       — receives group benefits without proportional contribution
//   churn_risk_score       — declining activity suggests imminent platform exit
//   debt_interference_detected — repeated failures suggest external debt pressure
//
// Writes these to the most recent behavioral_signals row that has NULL enrichment
// fields. Only NULL columns are touched — core signal values never change.

export async function enrichUserSignals(userId: string): Promise<void> {
  try {
    // Find the most recent signal row eligible for enrichment
    const { data: target } = await supabase
      .from("behavioral_signals")
      .select("id")
      .eq("user_id", userId)
      .is("free_rider_score", null)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (!target) return; // All rows already enriched, nothing to do

    // ── 1. free_rider_score ────────────────────────────────────────────────────
    // Measures whether a user receives group payouts without proportional contributions.
    // Scale: 0 (exemplary contributor) → 100 (pure free rider)
    const { data: memberships } = await supabase
      .from("group_members")
      .select("total_contributions_made, payout_collected")
      .eq("user_id", userId);

    let freeRiderScore = 0;
    if (memberships && memberships.length > 0) {
      const payoutsReceived   = memberships.filter(m => m.payout_collected).length;
      const totalContribs     = memberships.reduce((sum, m) => sum + (m.total_contributions_made ?? 0), 0);
      const avgContribsPerGroup = memberships.length > 0 ? totalContribs / memberships.length : 0;

      if (payoutsReceived > 0 && totalContribs === 0) {
        // Received a payout but made zero contributions — maximum free rider
        freeRiderScore = 100;
      } else if (payoutsReceived > 0 && avgContribsPerGroup < 3) {
        // Received payout with very few contributions — moderate free rider
        // Score scales from 60 (2 contribs) down to 0 (3+ contribs)
        freeRiderScore = Math.max(0, Math.round((1 - avgContribsPerGroup / 3) * 60));
      }
    }

    // ── 2. churn_risk_score ────────────────────────────────────────────────────
    // Measures likelihood the user will become inactive.
    // Compares last-30-day signal count to the prior 30 days.
    // Scale: 0 (stable/growing) → 100 (inactive for 2 months)
    const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
    const sixtyDaysAgo  = new Date(Date.now() - 60 * 24 * 60 * 60 * 1000).toISOString();

    const [recentRes, prevRes] = await Promise.all([
      supabase.from("behavioral_signals").select("*", { count: "exact", head: true }).eq("user_id", userId).gte("created_at", thirtyDaysAgo),
      supabase.from("behavioral_signals").select("*", { count: "exact", head: true }).eq("user_id", userId).gte("created_at", sixtyDaysAgo).lt("created_at", thirtyDaysAgo),
    ]);

    const recentActivity = recentRes.count  ?? 0;
    const prevActivity   = prevRes.count    ?? 0;

    let churnRiskScore: number;
    if (recentActivity === 0 && prevActivity === 0) {
      churnRiskScore = 90;  // Completely inactive for 2 months
    } else if (recentActivity === 0 && prevActivity > 0) {
      churnRiskScore = 75;  // Was active, now completely stopped
    } else if (prevActivity > 0 && recentActivity < prevActivity * 0.5) {
      churnRiskScore = 50;  // Activity dropped more than 50%
    } else if (prevActivity > 0 && recentActivity < prevActivity * 0.8) {
      churnRiskScore = 25;  // Activity declined somewhat
    } else {
      churnRiskScore = 0;   // Stable or growing activity
    }

    // ── 3. debt_interference_detected ─────────────────────────────────────────
    // True when repeated recent transaction failures suggest external financial
    // pressure (debt obligations) are preventing normal platform activity.
    const { data: recentFailures } = await supabase
      .from("transactions")
      .select("id")
      .eq("initiated_by", userId)
      .in("status", ["failed", "reversed"])
      .gte("created_at", thirtyDaysAgo);

    // Two or more failures in 30 days suggests debt interference pattern
    const debtInterferenceDetected = (recentFailures?.length ?? 0) >= 2;

    // ── Write enrichment values to the target row ──────────────────────────────
    await supabase
      .from("behavioral_signals")
      .update({
        free_rider_score:          freeRiderScore,
        churn_risk_score:          churnRiskScore,
        debt_interference_detected: debtInterferenceDetected,
      })
      .eq("id", target.id);

  } catch (err) {
    console.error("[ENRICHMENT] Failed to enrich signals:", {
      userId,
      error: (err as Error).message,
    });
  }
}

// ── runSignalEnrichmentPipeline ────────────────────────────────────────────────
// Scheduler entry point. Finds all users with unenriched signal rows (last 30 days)
// and computes free_rider_score, churn_risk_score, debt_interference_detected.
// Runs at 1am WAT — between analytics (midnight) and FI pipeline (2am).

export async function runSignalEnrichmentPipeline(): Promise<{
  success:       boolean;
  enrichedCount: number;
  errors:        string[];
}> {
  const errors:        string[] = [];
  let   enrichedCount           = 0;

  const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();

  // Find distinct users who have at least one unenriched signal in the last 30 days
  const { data: rows } = await supabase
    .from("behavioral_signals")
    .select("user_id")
    .is("free_rider_score", null)
    .gte("created_at", thirtyDaysAgo);

  if (!rows || rows.length === 0) {
    return { success: true, enrichedCount: 0, errors: [] };
  }

  const uniqueUsers = [...new Set(rows.map(r => r.user_id as string))];
  console.log(`[ENRICHMENT] Enriching signals for ${uniqueUsers.length} users`);

  for (const userId of uniqueUsers) {
    try {
      await enrichUserSignals(userId);
      enrichedCount++;
    } catch (err) {
      const msg = `${userId}: ${(err as Error).message}`;
      errors.push(msg);
      console.error("[ENRICHMENT] User failed:", msg);
    }
  }

  console.log(`[ENRICHMENT] Complete — ${enrichedCount} users enriched, ${errors.length} errors`);
  return { success: errors.length === 0, enrichedCount, errors };
}

// ── runSignalDecayPipeline ─────────────────────────────────────────────────────
// Applies temporal decay to signal_weight on aging behavioral_signals rows.
// Signal rows are immutable (no content changes) — only signal_weight and
// last_decayed_at are updated, which are temporal-decay tracking fields, not
// financial data. Runs weekly (Sunday midnight WAT) to keep decay costs low.
//
// Weight schedule:
//   0–30 days   → 1.0  (full weight, no update needed)
//   31–90 days  → 0.7  (recent history, slightly discounted)
//   91–180 days → 0.5  (older pattern, half-weight)
//   181+ days   → 0.2  (stale signal, retained for audit only)

export async function runSignalDecayPipeline(): Promise<{
  success: boolean;
  errors:  string[];
}> {
  const now    = new Date().toISOString();
  const errors: string[] = [];

  const brackets = [
    { daysMin: 181, daysMax: null, weight: 0.2 },
    { daysMin: 91,  daysMax: 181, weight: 0.5 },
    { daysMin: 31,  daysMax: 91,  weight: 0.7 },
  ];

  for (const b of brackets) {
    const olderThan = new Date(Date.now() - b.daysMin * 86_400_000).toISOString();
    const newerThan = b.daysMax
      ? new Date(Date.now() - b.daysMax * 86_400_000).toISOString()
      : null;

    let query = supabase
      .from("behavioral_signals")
      .update({ signal_weight: b.weight, last_decayed_at: now })
      .lt("created_at", olderThan)
      .neq("signal_weight", b.weight);   // skip rows already at the correct weight

    if (newerThan) query = query.gte("created_at", newerThan);

    const { error } = await query;
    if (error) {
      const msg = `decay bracket ${b.daysMin}d: ${error.message}`;
      errors.push(msg);
      console.error("[DECAY]", msg);
    } else {
      console.log(`[DECAY] bracket ${b.daysMin}d → weight ${b.weight} updated`);
    }
  }

  console.log(`[DECAY] Signal decay pipeline complete — ${errors.length} errors`);
  return { success: errors.length === 0, errors };
}
