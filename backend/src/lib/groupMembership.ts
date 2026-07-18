import { supabase } from "./supabase";
import { emitEvent } from "./events";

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
  await supabase
    .from("group_members")
    .update({
      status: "removed",
      removed_at: removedAt,
      removed_by: null, // system-driven, not a person — see docs/GROUP_MANAGEMENT_MODEL.md §2
      removal_reason: reason,
    })
    .eq("id", memberId);

  await supabase
    .from("groups")
    .update({
      current_member_count: Math.max((group.current_member_count ?? 1) - 1, 0),
      // Bug fix (found this pass): total_defaults was never incremented
      // anywhere — groupHealth.ts's defaultRate has always read a real 0.
      total_defaults: (group.total_defaults ?? 0) + 1,
    })
    .eq("id", groupId);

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
      payload: { groupId, groupName: group.name },
      source: "groups",
    });
  }
}
