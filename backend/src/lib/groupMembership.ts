import { supabase } from "./supabase";
import { emitEvent } from "./events";
import { emitSignal, RULES } from "./signals";
import { resolveLatestPredictionForEntity } from "./predictions";
import { triggerGroupHealth } from "./groupHealth";
import { triggerGroupBehavior } from "./groupBehavior";

// System-driven removal — see docs/GROUP_MANAGEMENT_MODEL.md §2. The leader
// never removes a member directly; this runs after 2 consecutive missed
// cycles following the leader's Follow-Ups escalation.
//
// NOT YET WIRED TO A TRIGGER. It depends on due-date/overdue-cycle detection,
// which doesn't exist yet (docs/WHAT_NOT_DONE_YET.md, GS-04/06/07/08/09 —
// /groups/contribute currently always records contribution_paid_on_time
// regardless of actual timing). This function is ready for the scheduler
// that will eventually call it, per CLAUDE.md's rule against building ahead
// of a feature that doesn't exist yet.
export async function removeDefaultingMember(params: {
  groupId: string;
  memberId: string;
  reason: string;
}): Promise<void> {
  const { groupId, memberId, reason } = params;

  const { data: group } = await supabase
    .from("groups")
    .select("id, name, current_member_count, total_defaults")
    .eq("id", groupId)
    .single();

  if (!group) return;

  const removedAt = new Date().toISOString();
  const { data: removedMember } = await supabase
    .from("group_members")
    .update({
      status: "removed",
      removed_at: removedAt,
      removed_by: null, // system-driven, not a person — see docs/GROUP_MANAGEMENT_MODEL.md §2
      removal_reason: reason,
    })
    .eq("id", memberId)
    .select("user_id")
    .single();

  // Prediction Intelligence — if rules.ts's free-rider flag predicted this
  // exact outcome for this member, resolve it as confirmed accurate. Only
  // the "removed" direction is auto-resolved; see predictions.ts.
  if (removedMember?.user_id) {
    resolveLatestPredictionForEntity(
      "free_rider_risk", "user", removedMember.user_id,
      "removed_for_defaulting", true
    ).catch(err => console.error("[PREDICTIONS] free_rider_risk resolve failed:", (err as Error).message));

    // Real group-standing change, previously invisible to Behavioral
    // Intelligence beyond its prediction-resolution side effect above —
    // found during the Layer 16 review's admin-action signal audit.
    //
    // emitSignal() unconditionally no-ops when eventId is falsy (guards
    // against an orphaned signal with no event to link to via
    // behavioral_signals' real FK) — the existing emitEvent("member_removed")
    // loop below only ever notified remainingMembers, never the removed
    // member themselves, so there was no real event id to pass here. Emits
    // one for the removed member specifically, distinct from — not a
    // duplicate of — the remainingMembers fan-out below.
    const removalEvent = await emitEvent({
      eventType: "member_removed",
      aggregateId: removedMember.user_id,
      aggregateType: "user",
      payload: { groupId, groupName: group.name, reason, isRemovedMember: true },
      source: "groups",
    });
    emitSignal({
      userId: removedMember.user_id, eventId: removalEvent.id, eventType: "member_removed", ruleId: RULES.MEMBER_REMOVED_FOR_DEFAULT,
      signalCore: "reliability", rawSignal: -0.35, signalDirection: "negative", intentClass: "bad_intent", productType: "group_savings", groupId,
    }).catch(err => console.error("[SIGNAL] member_removed failed:", (err as Error).message));

    // Immediate Trust Engine recalculation (Item 5) — a removal shouldn't
    // sit stale until the nightly batch.
    triggerGroupBehavior(removedMember.user_id).catch(err => {
      console.error("[GROUP_BEHAVIOR] member-removed trigger failed:", (err as Error).message);
    });
  }

  await supabase
    .from("groups")
    .update({
      current_member_count: Math.max((group.current_member_count ?? 1) - 1, 0),
      // Bug fix (found this pass): total_defaults was never incremented
      // anywhere — groupHealth.ts's defaultRate has always read a real 0.
      total_defaults: (group.total_defaults ?? 0) + 1,
    })
    .eq("id", groupId);

  triggerGroupHealth(groupId).catch(err => {
    console.error("[GROUP_HEALTH] member-removed trigger failed:", (err as Error).message);
  });

  const { data: remainingMembers } = await supabase
    .from("group_members")
    .select("user_id")
    .eq("group_id", groupId)
    .eq("status", "active");

  for (const m of remainingMembers ?? []) {
    await emitEvent({
      eventType: "member_removed",
      aggregateId: m.user_id,
      aggregateType: "user",
      payload: { groupId, groupName: group.name, removedMemberUserId: removedMember?.user_id },
      source: "groups",
    });
  }
}
