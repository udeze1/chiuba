import { supabase } from "./supabase";
import { emitEvent } from "./events";

// ── Notification Roadmap Phase 2.3 — Platform Broadcast System ──
//
// RT-02 (proactive incident/outage notice), RL-10 (new feature announcement),
// RL-11 (policy/terms update notice) — all three are "All active users"
// recipients per the Canonical Registry (eventRegistry.ts), admin-triggered
// rather than detected by a background job. "Active" = profiles.account_status
// = 'active' (the column admin.ts's freeze/unfreeze routes already assumed
// existed — a real bug found alongside this feature; see migration
// 20260730q, which added it).
export type BroadcastType = "incident" | "feature_announcement" | "policy_update";

const EVENT_TYPE_BY_BROADCAST: Record<BroadcastType, "incident_notice" | "feature_announced" | "policy_update_notice"> = {
  incident:              "incident_notice",
  feature_announcement:  "feature_announced",
  policy_update:         "policy_update_notice",
};

export async function sendPlatformBroadcast(params: {
  broadcastType: BroadcastType;
  feature?: string; // required by RT-02/RL-10's template variable; unused for policy_update (RL-11 takes none)
  // Defaults to every active user on the platform. Overridable to a specific
  // cohort — real usage for a targeted resend, and lets tests exercise a real
  // fan-out without emitting to the platform's entire real user base.
  recipientUserIds?: string[];
}): Promise<{ recipientCount: number }> {
  const { broadcastType, feature, recipientUserIds } = params;

  let targetUserIds = recipientUserIds;
  if (!targetUserIds) {
    const { data: activeUsers } = await supabase
      .from("profiles")
      .select("user_id")
      .eq("account_status", "active");
    targetUserIds = (activeUsers ?? []).map(u => u.user_id);
  }

  const eventType = EVENT_TYPE_BY_BROADCAST[broadcastType];
  for (const userId of targetUserIds) {
    await emitEvent({
      eventType,
      aggregateId: userId,
      aggregateType: "user",
      payload: feature ? { feature } : {},
      source: "admin_broadcast",
    });
  }

  return { recipientCount: targetUserIds.length };
}
