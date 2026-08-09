import { supabase } from "./supabase";
import { triggerTrust } from "./trust";
import { EMERGENCY_FUND_DEBT_CONFIG } from "../config/groupSavingsConfig";

// ── Types ─────────────────────────────────────────────────────────────────────

type GroupTrustBand = "unproven" | "emerging" | "consistent" | "reliable" | "anchor";

type MemberRow = {
  id: string;
  group_id: string;
  role: "leader" | "member";
  status: "invited" | "active" | "defaulted" | "removed" | "left" | "completed";
  total_contributions_made: number | null;
  total_contributions_missed: number | null;
  consecutive_on_time: number | null;
  payout_position: number | null;
  payout_collected: boolean | null;
  payout_collected_at: string | null;
  joined_at: string | null;
  left_at: string | null;
  removed_at: string | null;
};

type GroupRow = {
  id: string;
  created_by: string;
  max_members: number;
  payout_order_type: "automatic" | "manual";
  contribution_frequency: "weekly" | "biweekly" | "monthly";
  status: "forming" | "active" | "paused" | "completed" | "dissolved";
  current_cycle: number | null;
};

type EfDebtRow = { created_at: string; status: string; remaining_amount: number };

// ── Helpers ───────────────────────────────────────────────────────────────────

function stdDev(values: number[]): number {
  if (values.length < 2) return 0;
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  const variance = values.reduce((a, b) => a + Math.pow(b - mean, 2), 0) / values.length;
  return Math.sqrt(variance);
}

// Cycle/Circle Semantic Correction (2026-08-08): renamed from
// computeCycleMultiplier — this operates on complete rotations (a member's
// group_members.status reaching 'completed', set only when an entire
// rotation finishes — payoutEngine.ts), not individual cycles. Same
// thresholds, same logic; naming only.
function computeCircleMultiplier(circlesCompleted: number): number {
  if (circlesCompleted >= 31) return 0.50;
  if (circlesCompleted >= 16) return 0.60;
  if (circlesCompleted >= 6)  return 0.80;
  return 1.00;
}

function classifyGroupTrustBand(
  circlesCompleted: number,
  score: number,
  renewalRate: number,
  leadershipRolesHeld: number
): GroupTrustBand {
  if (circlesCompleted === 0) return "unproven";
  if (score >= 0.85 && leadershipRolesHeld > 0) return "anchor";
  if (score >= 0.70 && renewalRate >= 0.70) return "reliable";
  if (score >= 0.50 && circlesCompleted >= 3) return "consistent";
  return "emerging";
}

// ── Core computation ──────────────────────────────────────────────────────────

async function computeForWindow(
  userId: string,
  memberships: MemberRow[],
  groupMap: Map<string, GroupRow>,
  peerTrustScores: number[],
  efDebtRows: EfDebtRow[],
  wStart: Date,
  wEnd: Date,
  windowType: string
): Promise<void> {
  const now = new Date();

  // Filter memberships active during the window
  let activeMemberships: MemberRow[];
  if (windowType === "30_day") {
    activeMemberships = memberships.filter(m => {
      const joinedAt = m.joined_at ? new Date(m.joined_at) : null;
      const leftAt   = m.left_at   ? new Date(m.left_at)   : null;
      const removedAt = m.removed_at ? new Date(m.removed_at) : null;
      const exitAt = leftAt ?? removedAt ?? null;
      if (!joinedAt) return false;
      if (joinedAt > wEnd) return false;
      if (exitAt !== null && exitAt <= wStart) return false;
      return true;
    });
  } else {
    // lifetime: use all memberships
    activeMemberships = memberships;
  }

  // ── Commitment ──────────────────────────────────────────────────────────────
  // Cycle/Circle Semantic Correction (2026-08-08): these were named "cycle"
  // throughout but always measured whole completed/abandoned/active
  // ROTATIONS (group_members.status), confirmed against payoutEngine.ts —
  // status only ever reaches 'completed' once, at the exact moment an
  // entire rotation finishes. Renamed to circles*; the underlying data and
  // every downstream formula are unchanged.
  const circlesCompleted = activeMemberships.filter(m => m.status === "completed").length;
  const circlesAbandoned = activeMemberships.filter(
    m => m.status === "defaulted" || m.status === "left" || m.status === "removed"
  ).length;
  const circlesActive    = activeMemberships.filter(m => m.status === "active").length;
  const groupsJoined     = activeMemberships.length;

  const circleCompletionRate = (circlesCompleted + circlesAbandoned) > 0
    ? circlesCompleted / (circlesCompleted + circlesAbandoned)
    : 0;

  const minimumCirclesReached = circlesCompleted >= 1;

  // ── Contributions ───────────────────────────────────────────────────────────
  const totalMade   = activeMemberships.reduce((sum, m) => sum + (m.total_contributions_made  ?? 0), 0);
  const totalMissed = activeMemberships.reduce((sum, m) => sum + (m.total_contributions_missed ?? 0), 0);
  const contributionsTotal = totalMade + totalMissed;

  const maxConsecutive = activeMemberships.length > 0
    ? Math.max(...activeMemberships.map(m => m.consecutive_on_time ?? 0))
    : 0;

  const successRate   = contributionsTotal > 0 ? totalMade / contributionsTotal : 0;
  const streakBonus   = Math.min(1, maxConsecutive / 10);
  const contributionTimingScore = Math.min(1, successRate * 0.70 + streakBonus * 0.30);

  // ── Position (NULL-safe) ────────────────────────────────────────────────────
  // payout_order_type no longer distinguishes anything (Payout System item
  // 3 — manual order no longer exists as a real behavior; every group's
  // schedule, including any pre-existing group still labeled 'manual', gets
  // real positions from the same activation-time ranking). Checking
  // payout_position directly is both sufficient and correct now — the old
  // payout_order_type condition would have silently excluded a legacy
  // 'manual' group's members from real position data they actually have.
  const orderedMemberships = activeMemberships.filter(m => m.payout_position !== null);

  let earlyPositions   = 0;
  let latePositions    = 0;
  let neutralPositions = 0;

  for (const m of orderedMemberships) {
    const group = groupMap.get(m.group_id);
    const maxMembers = group?.max_members ?? 1;
    const relativePos = (m.payout_position as number) / Math.max(1, maxMembers);
    if (relativePos <= 0.33)      earlyPositions++;
    else if (relativePos >= 0.67) latePositions++;
    else                          neutralPositions++;
  }

  const earlyPositionRate: number | null = orderedMemberships.length > 0
    ? earlyPositions / orderedMemberships.length
    : null;

  // ── Loyalty ─────────────────────────────────────────────────────────────────
  const renewalRate = groupsJoined > 0 ? circlesCompleted / groupsJoined : 0;

  const payoutReceivedMemberships = activeMemberships.filter(m => m.payout_collected === true);
  const postPayoutCompleted = activeMemberships.filter(
    m => m.payout_collected === true && m.status === "completed"
  ).length;

  const postPayoutContinuation = payoutReceivedMemberships.length > 0
    ? (postPayoutCompleted / payoutReceivedMemberships.length) >= 0.50
    : false;

  const payoutSeekingFlag =
    renewalRate < 0.40 && !postPayoutContinuation && circlesAbandoned > circlesCompleted;

  // ── Social capital ──────────────────────────────────────────────────────────
  const leadershipRolesHeld = activeMemberships.filter(m => m.role === "leader").length;

  const groupsOrganized = activeMemberships.filter(m => {
    const group = groupMap.get(m.group_id);
    return group?.created_by === userId;
  }).length;

  const vouchingEvents = 0; // Phase 2 — vouching data not yet in schema

  const socialCapitalScore = Math.min(1,
    leadershipRolesHeld * 0.10 +
    groupsOrganized     * 0.15 +
    vouchingEvents      * 0.20
  );

  // ── Recovery (deferred) ─────────────────────────────────────────────────────
  // Per-contribution timestamps not yet in schema — recovery speed cannot be computed.
  // recoveryEvents = totalMissed gives a raw count for future wiring.
  const recoveryEvents             = totalMissed;
  const recoveryWithoutEscalation  = 0;
  const recoveryAfterEscalation    = 0;
  const avgRecoverySpeedDays       = 0;
  const recoveryProactivityScore   = 0;

  // ── Cross-group consistency ──────────────────────────────────────────────────
  const membershipsWithData = activeMemberships.filter(
    m => (m.total_contributions_made ?? 0) + (m.total_contributions_missed ?? 0) > 0
  );

  const perGroupRates = membershipsWithData.map(m => {
    const made   = m.total_contributions_made   ?? 0;
    const missed = m.total_contributions_missed  ?? 0;
    return made / (made + missed);
  });

  const consistencySD = stdDev(perGroupRates);
  const consistencyAcrossGroups = Math.max(0, 1 - consistencySD);

  const bestGroupRate  = perGroupRates.length > 0 ? Math.max(...perGroupRates) : 0;
  const worstGroupRate = perGroupRates.length > 0 ? Math.min(...perGroupRates) : 0;
  const consistencyFlag = (bestGroupRate - worstGroupRate) > 0.30;

  // ── Network quality ─────────────────────────────────────────────────────────
  const avgPeerTrustScore = peerTrustScores.length > 0
    ? peerTrustScores.reduce((a, b) => a + b, 0) / peerTrustScores.length
    : 0;
  const highTrustPeerCount = peerTrustScores.filter(s => s >= 0.40).length;

  // ── Circle multiplier ───────────────────────────────────────────────────────
  const circleMultiplier         = computeCircleMultiplier(circlesCompleted);
  const diminishingReturnsActive = circlesCompleted >= 6;

  // ── Emergency Fund debt (window-scoped, permanent once stored) ─────────────
  // Counts EF-debt events CREATED within this specific window — lifetime
  // and 30_day are computed independently, each from its own window slice.
  // A later repayment does not remove the row or retroactively rewrite an
  // already-computed window's score (permanent behavioral history) — only
  // the debt row's own status changes, which this count doesn't read at all.
  const efDebtEventsInWindow = efDebtRows.filter(d => {
    const createdAt = new Date(d.created_at);
    return createdAt >= wStart && createdAt <= wEnd;
  }).length;
  const efDebtOutstandingAmount = efDebtRows
    .filter(d => d.status !== "repaid")
    .reduce((sum, d) => sum + (d.remaining_amount ?? 0), 0);
  const efDebtPenalty = Math.min(
    EMERGENCY_FUND_DEBT_CONFIG.GROUP_BEHAVIOR_PENALTY_CAP,
    efDebtEventsInWindow * EMERGENCY_FUND_DEBT_CONFIG.GROUP_BEHAVIOR_PENALTY_PER_EVENT
  );

  // ── Composite scores ────────────────────────────────────────────────────────
  const commitmentScore = Math.min(1,
    contributionTimingScore * 0.40 +
    circleCompletionRate    * 0.35 +
    renewalRate             * 0.25
  );

  const positionSignal      = earlyPositionRate !== null ? (1 - earlyPositionRate) * 0.10 : 0;
  const recoveryContribution = recoveryEvents > 0 ? recoveryProactivityScore * 0.15 : 0;

  const groupBehaviorScore = Math.max(0, Math.min(1,
    commitmentScore         * 0.35 +
    consistencyAcrossGroups * 0.20 +
    socialCapitalScore      * 0.15 +
    recoveryContribution          +
    positionSignal                +
    avgPeerTrustScore       * 0.05
    - efDebtPenalty
  ));

  // ── Cold start ──────────────────────────────────────────────────────────────
  const isColdStart              = groupsJoined === 0;
  const minimumGroupDataReached  = circlesCompleted >= 1;

  // ── Group trust band ────────────────────────────────────────────────────────
  const groupTrustBand = classifyGroupTrustBand(
    circlesCompleted,
    groupBehaviorScore,
    renewalRate,
    leadershipRolesHeld
  );

  // ── Audit fields ────────────────────────────────────────────────────────────
  const idempotencyKey = `${userId}:${windowType}:${wEnd.toISOString().slice(0, 10)}`;

  const inputsSnapshot = {
    total_memberships:        groupsJoined,
    circles_completed:        circlesCompleted,
    contribution_success_rate: successRate,
    max_consecutive:          maxConsecutive,
    circle_multiplier:        circleMultiplier,
    computed_at:              now.toISOString(),
  };

  // ── Row ──────────────────────────────────────────────────────────────────────
  const row = {
    user_id:              userId,
    window_type:          windowType,
    window_start:         wStart.toISOString(),
    window_end:           wEnd.toISOString(),

    // Commitment
    circles_completed:       circlesCompleted,
    circles_active:          circlesActive,
    circles_abandoned:       circlesAbandoned,
    circle_completion_rate:  circleCompletionRate,
    minimum_circles_reached: minimumCirclesReached,

    // Contributions
    contributions_total:        contributionsTotal,
    contributions_made:         totalMade,
    contributions_missed:       totalMissed,
    max_consecutive_on_time:    maxConsecutive,
    contribution_timing_score:  contributionTimingScore,

    // Position
    groups_with_position_data: orderedMemberships.length,
    early_positions_taken:     earlyPositions,
    late_positions_taken:      latePositions,
    neutral_positions_taken:   neutralPositions,
    early_position_rate:       earlyPositionRate,

    // Loyalty
    groups_joined:            groupsJoined,
    groups_completed:         circlesCompleted,
    groups_abandoned_count:   circlesAbandoned,
    renewal_rate:             renewalRate,
    post_payout_continuation: postPayoutContinuation,
    payout_seeking_flag:      payoutSeekingFlag,

    // Social capital
    leadership_roles_held: leadershipRolesHeld,
    groups_organized:      groupsOrganized,
    vouching_events:       vouchingEvents,
    social_capital_score:  socialCapitalScore,

    // Recovery
    recovery_events:             recoveryEvents,
    recovery_without_escalation: recoveryWithoutEscalation,
    recovery_after_escalation:   recoveryAfterEscalation,
    avg_recovery_speed_days:     avgRecoverySpeedDays,
    recovery_proactivity_score:  recoveryProactivityScore,

    // Cross-group consistency
    groups_with_data:          membershipsWithData.length,
    consistency_across_groups: consistencyAcrossGroups,
    best_group_timing_score:   bestGroupRate,
    worst_group_timing_score:  worstGroupRate,
    consistency_flag:          consistencyFlag,

    // Network quality
    avg_peer_trust_score:  avgPeerTrustScore,
    high_trust_peer_count: highTrustPeerCount,

    // Circle multiplier
    circle_multiplier:          circleMultiplier,
    diminishing_returns_active: diminishingReturnsActive,

    // Emergency Fund debt
    emergency_fund_debt_events:             efDebtEventsInWindow,
    emergency_fund_debt_outstanding_amount: efDebtOutstandingAmount,
    emergency_fund_debt_penalty:            efDebtPenalty,

    // Composite scores
    commitment_score:     commitmentScore,
    group_behavior_score: groupBehaviorScore,
    group_trust_band:     groupTrustBand,

    // Cold start
    is_cold_start:              isColdStart,
    minimum_group_data_reached: minimumGroupDataReached,

    // Audit
    idempotency_key:  idempotencyKey,
    computed_at:      now.toISOString(),
    inputs_snapshot:  inputsSnapshot,
    updated_at:       now.toISOString(),
  };

  // ── Upsert ───────────────────────────────────────────────────────────────────
  const { data: existing } = await (supabase as any)
    .from("group_behavior_metrics")
    .select("id")
    .eq("user_id", userId)
    .eq("window_type", windowType)
    .maybeSingle();

  if (existing?.id) {
    const { error: updateError } = await (supabase as any)
      .from("group_behavior_metrics")
      .update(row)
      .eq("id", existing.id);
    if (updateError) {
      console.error("[GROUP_BEHAVIOR] group_behavior_metrics update failed:", {
        userId, windowType, error: updateError.message ?? updateError,
      });
    }
  } else {
    const { error: insertError } = await (supabase as any)
      .from("group_behavior_metrics")
      .insert(row);
    if (insertError) {
      console.error("[GROUP_BEHAVIOR] group_behavior_metrics insert failed:", {
        userId, windowType, error: insertError.message ?? insertError,
      });
    }
  }
}

// ── User-level computation ─────────────────────────────────────────────────────

async function computeGroupBehaviorForUser(userId: string): Promise<void> {
  // 1. Fetch all group_members for user (excluding invited)
  const { data: memberships, error: memErr } = await supabase
    .from("group_members")
    .select("id, group_id, role, status, total_contributions_made, total_contributions_missed, consecutive_on_time, payout_position, payout_collected, payout_collected_at, joined_at, left_at, removed_at")
    .eq("user_id", userId)
    .neq("status", "invited") as { data: MemberRow[] | null; error: unknown };

  const now = new Date();

  // Fetched once, shared by both window computations below — EF debt rows
  // for this user across every group, regardless of membership status
  // (matches the plan's "debt survives removal" rule; a removed member's
  // past debt events must still count toward their behavioral history).
  const { data: efDebtRowsRaw } = await supabase
    .from("group_emergency_fund_debts")
    .select("created_at, status, remaining_amount")
    .eq("user_id", userId) as { data: EfDebtRow[] | null };
  const efDebtRows: EfDebtRow[] = efDebtRowsRaw ?? [];

  // 2. Cold start: no memberships found — write cold-start rows for both windows
  if (memErr || !memberships || memberships.length === 0) {
    const lifetimeStart = new Date(0);
    const thirtyDayStart = new Date(now);
    thirtyDayStart.setDate(thirtyDayStart.getDate() - 30);

    await computeForWindow(userId, [], new Map(), [], efDebtRows, lifetimeStart, now, "lifetime");
    await computeForWindow(userId, [], new Map(), [], efDebtRows, thirtyDayStart, now, "30_day");
    return;
  }

  // 3. Get unique group IDs
  const groupIds = [...new Set(memberships.map(m => m.group_id))];

  // 4. Fetch groups data
  const { data: groups } = await supabase
    .from("groups")
    .select("id, created_by, max_members, payout_order_type, contribution_frequency, status, current_cycle")
    .in("id", groupIds) as { data: GroupRow[] | null };

  // 5. Build groupMap
  const groupMap = new Map<string, GroupRow>();
  for (const g of (groups ?? [])) {
    groupMap.set(g.id, g);
  }

  // 6. Fetch peer trust scores
  const { data: peerMemberRows } = await supabase
    .from("group_members")
    .select("user_id")
    .in("group_id", groupIds)
    .neq("user_id", userId)
    .neq("status", "invited") as { data: { user_id: string }[] | null };

  const peerIds = [...new Set((peerMemberRows ?? []).map(r => r.user_id))];

  let peerTrustScores: number[] = [];
  if (peerIds.length > 0) {
    const { data: trustRows } = await supabase
      .from("trust_engine")
      .select("chiuba_trust_score")
      .in("user_id", peerIds)
      .eq("window_type", "30_day") as { data: { chiuba_trust_score: number }[] | null };

    peerTrustScores = (trustRows ?? [])
      .map(r => r.chiuba_trust_score)
      .filter((s): s is number => typeof s === "number");
  }

  // 7. Lifetime window
  const lifetimeStart = new Date(0);
  await computeForWindow(userId, memberships, groupMap, peerTrustScores, efDebtRows, lifetimeStart, now, "lifetime");

  // 8. 30-day window
  const thirtyDayStart = new Date(now);
  thirtyDayStart.setDate(thirtyDayStart.getDate() - 30);
  await computeForWindow(userId, memberships, groupMap, peerTrustScores, efDebtRows, thirtyDayStart, now, "30_day");
}

// ── Public API ─────────────────────────────────────────────────────────────────

/**
 * Event-driven trigger: compute group behavior for one user, then fire trust computation.
 * Called fire-and-forget from capacity.ts after financial capacity is refreshed.
 */
export async function triggerGroupBehavior(userId: string): Promise<void> {
  await computeGroupBehaviorForUser(userId);

  // Group Behavior → Trust Engine (next layer in pipeline)
  triggerTrust(userId).catch(err => {
    console.error("[TRUST] Computation failed after group behavior:", {
      userId,
      error: (err as Error).message,
    });
  });
}

/**
 * Batch recompute: refresh group behavior metrics for all active users.
 * Called by scheduler at 1:50am WAT — after capacity (1:45am), before trust (1:55am).
 */
export async function runGroupBehaviorPipeline(): Promise<{ success: boolean; errors: string[] }> {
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
      await computeGroupBehaviorForUser(userId);
    } catch (err) {
      errors.push(`${userId}: ${(err as Error).message}`);
    }
  }

  return { success: errors.length === 0, errors };
}
