import { supabase } from "./supabase";
import { emitEvent } from "./events";

// chiuba_trust_score is 0-1. Map to risk category for group composition —
// the one shared bucketing function (Contribution & Group Rules item 8):
// both this file's own composition scoring and rules.ts's checkGroupComposition
// (group-activation gate) consume this instead of each keeping its own copy.
export function memberRiskCategory(score: number): "low" | "medium" | "high" {
  if (score >= 0.6) return "low";    // Respected / Elder
  if (score >= 0.4) return "medium"; // Trusted
  return "high";                      // Emerging / Known
}

export function healthBand(score: number): string {
  if (score >= 86) return "resilient";
  if (score >= 71) return "healthy";
  if (score >= 51) return "stable";
  if (score >= 31) return "fragile";
  return "unhealthy";
}

// Score floor for each band — used by the Ops Dashboard to filter groups by
// band without needing a stored band column (band is a pure function of score).
export const HEALTH_BAND_FLOORS: Record<string, number> = {
  resilient: 86,
  healthy:   71,
  stable:    51,
  fragile:   31,
  unhealthy: 0,
};

// Live composition breakdown for a group's active members — same logic
// computeGroupHealth uses internally, exposed so the Ops Dashboard can show
// it on a group detail page without waiting for the next health computation.
export async function getGroupComposition(groupId: string): Promise<{
  lowCount: number; mediumCount: number; highCount: number; total: number;
} | null> {
  const { data: members } = await supabase
    .from("group_members")
    .select("user_id, trust_score_at_join")
    .eq("group_id", groupId)
    .eq("status", "active");

  if (!members || members.length === 0) return null;

  const userIds = members.map(m => m.user_id);
  const { data: trustRows } = await supabase
    .from("trust_engine")
    .select("user_id, chiuba_trust_score")
    .in("user_id", userIds);

  const trustMap = new Map<string, number>();
  for (const row of (trustRows ?? [])) {
    if (row.chiuba_trust_score !== null) trustMap.set(row.user_id, row.chiuba_trust_score);
  }

  let lowCount = 0, mediumCount = 0, highCount = 0;
  for (const member of members) {
    const score = trustMap.get(member.user_id) ?? (member.trust_score_at_join ?? 0);
    const category = memberRiskCategory(score);
    if (category === "low") lowCount++;
    else if (category === "medium") mediumCount++;
    else highCount++;
  }

  return { lowCount, mediumCount, highCount, total: members.length };
}

// Fire-and-forget entry point. Group health failure must never block the primary operation.
export async function triggerGroupHealth(groupId: string): Promise<void> {
  computeGroupHealth(groupId).catch(err => {
    console.error("[GROUP_HEALTH] Computation failed:", { groupId, error: (err as Error).message });
  });
}

async function computeGroupHealth(groupId: string): Promise<void> {
  // ── 1. Group performance data ───────────────────────────────────────────────
  const { data: group, error: groupError } = await supabase
    .from("groups")
    .select("id, name, current_cycle, total_cycles_planned, total_contributions_made, total_contributions_missed, total_defaults, total_payouts_completed, current_member_count, group_health_score")
    .eq("id", groupId)
    .single();

  if (groupError || !group) {
    console.error("[GROUP_HEALTH] Group not found:", groupId);
    return;
  }

  // ── 2-4. Active member composition (40% of score) ──────────────────────────
  const composition = await getGroupComposition(groupId);
  if (!composition) {
    console.error("[GROUP_HEALTH] No active members:", groupId);
    return;
  }
  const { lowCount, mediumCount, highCount, total } = composition;
  const compositionScore =
    (lowCount / total) * 1.0 +
    (mediumCount / total) * 0.6 +
    (highCount / total) * 0.2;

  // ── 5. Group performance score (60%) ───────────────────────────────────────
  const totalAttempted = (group.total_contributions_made ?? 0) + (group.total_contributions_missed ?? 0);
  // New groups with no history get a neutral 0.5 — they haven't proven or failed yet
  const contributionCompletionRate = totalAttempted > 0
    ? (group.total_contributions_made ?? 0) / totalAttempted
    : 0.5;

  const totalCycles = group.total_cycles_planned ?? 0;
  const cycleCompletionRate = totalCycles > 0
    ? (group.total_payouts_completed ?? 0) / totalCycles
    : 0.5;

  const defaultRate = (group.total_contributions_made ?? 0) > 0
    ? (group.total_defaults ?? 0) / (group.total_contributions_made ?? 1)
    : 0;

  // Maturity: 12 cycles = fully proven group. Caps at 1.0.
  const cycleMaturity = Math.min(1, (group.current_cycle ?? 0) / 12);

  const performanceScore =
    cycleCompletionRate      * 0.35 +
    contributionCompletionRate * 0.35 +
    (1 - defaultRate)        * 0.20 +
    cycleMaturity            * 0.10;

  // ── 6. Combined health score (0–100) ───────────────────────────────────────
  const rawScore = (performanceScore * 0.60) + (compositionScore * 0.40);
  const groupHealthScore = Math.round(Math.min(100, Math.max(0, rawScore * 100)));
  const band = healthBand(groupHealthScore);

  // ── 7. Write back ───────────────────────────────────────────────────────────
  const { error: updateError } = await supabase
    .from("groups")
    .update({ group_health_score: groupHealthScore, updated_at: new Date().toISOString() })
    .eq("id", groupId);

  if (updateError) {
    console.error("[GROUP_HEALTH] Update failed:", { groupId, error: updateError.message });
    return;
  }

  // Ops Dashboard trend history — one row per computation, never updated.
  await supabase.from("group_health_snapshots").insert({
    group_id: groupId,
    score: groupHealthScore,
    band,
    low_risk_members: lowCount,
    medium_risk_members: mediumCount,
    high_risk_members: highCount,
    performance_score: performanceScore,
    composition_score: compositionScore,
  });

  // GS-14 — notify the leader only on the moment a group first crosses into
  // fragile/unhealthy territory from something better, not on every
  // computation while it stays there (this job can run repeatedly) and not
  // on a brand-new group's very first score (nothing to have "degraded"
  // from yet).
  if (group.group_health_score !== null) {
    const oldBand = healthBand(group.group_health_score);
    const severity = { resilient: 0, healthy: 1, stable: 2, fragile: 3, unhealthy: 4 };
    const justDegraded = severity[band as keyof typeof severity] >= 3 && severity[oldBand as keyof typeof severity] < 3;

    if (justDegraded) {
      const { data: leader } = await supabase
        .from("group_members")
        .select("user_id")
        .eq("group_id", groupId)
        .eq("role", "leader")
        .eq("status", "active")
        .maybeSingle();

      if (leader?.user_id) {
        await emitEvent({
          eventType: "group_health_degraded",
          aggregateId: leader.user_id,
          aggregateType: "user",
          payload: { groupId, groupName: group.name, healthScore: groupHealthScore, band },
          source: "groupHealth",
        });
      }
    }
  }

  console.log(
    `[GROUP_HEALTH] ${groupId} → score=${groupHealthScore} band=${band}` +
    ` | members: ${lowCount}L ${mediumCount}M ${highCount}H` +
    ` | perf=${Math.round(performanceScore * 100)} comp=${Math.round(compositionScore * 100)}`
  );
}
