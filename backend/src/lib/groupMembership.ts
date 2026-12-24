import { supabase } from "./supabase";
import { emitEvent } from "./events";
import { emitSignal, RULES } from "./signals";
import { resolveLatestPredictionForEntity } from "./predictions";
import { triggerGroupHealth } from "./groupHealth";
import { triggerGroupBehavior } from "./groupBehavior";
import { decideSuccessor } from "./decisionSnapshots";
import { recordLeaderRemovalSnapshotGap } from "./decisionSnapshotGaps";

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

  // Leader-awareness (Final Production Closure, item 5 — see
  // docs/KNOWN_TECHNICAL_DEBT.md "Leader removal can leave a group with no
  // leader"). Checked BEFORE the update so we know which path to take;
  // regular-member removal below is completely unchanged from before this.
  const { data: memberBeingRemoved } = await supabase
    .from("group_members")
    .select("user_id, role, status")
    .eq("id", memberId)
    .maybeSingle();

  if (!memberBeingRemoved || memberBeingRemoved.status !== "active") {
    return; // already removed / not found — idempotent no-op, matches the RPC's own 'already_removed' semantics
  }

  let removedMember: { user_id: string } | null = null;
  let groupCountsAlreadyUpdatedAtomically = false;

  if (memberBeingRemoved.role === "leader") {
    // Reuses the exact same trust/group-behavior/reputation ranking payout
    // order already uses — no second competing ranking system. Removal
    // always proceeds even with no eligible successor (unlike a voluntary
    // leave): a defaulting leader can't use "no successor" to block their
    // own removal — the group is left explicitly leaderless instead.
    // Stage 2: with decision snapshots on, the ranking and each candidate's leadership decision are recorded. THIS removal is a rule consequence, so (unlike a
    // request someone is waiting on) it is NOT blocked when recording fails: the same rule runs unrecorded, and the missing snapshot is made durable (audit_logs
    // gap record written BEFORE the removal) and reported by the gap monitor until explicitly resolved. Nothing retries the removal itself: this function is
    // idempotent for a replay (a member who is no longer active is a no-op), and the caller has already moved the miss out of 'pending'.
    const { successor, snapshotFailure } = await decideSuccessor({ groupId, leavingMemberId: memberId, process: "lib/groupMembership.ts removeDefaultingMember", requestKey: `removal-${memberId}`, proceedOnSnapshotFailure: true });
    if (snapshotFailure) await recordLeaderRemovalSnapshotGap({ groupId, memberId, userId: memberBeingRemoved.user_id, reason, failure: snapshotFailure });

    const { data: rpcResult, error: rpcError } = await (supabase as any).rpc(
      "remove_leader_with_succession_atomic",
      {
        p_group_id: groupId,
        p_removed_member_id: memberId,
        p_successor_member_id: successor?.memberId ?? null,
        p_removal_reason: reason,
      }
    );
    if (rpcError) {
      console.error("[GROUP_MEMBERSHIP] remove_leader_with_succession_atomic failed:", rpcError.message, { groupId, memberId });
      return;
    }
    if (rpcResult === "already_removed") return; // idempotent replay
    if (rpcResult !== "ok") {
      console.error("[GROUP_MEMBERSHIP] Unexpected succession result:", rpcResult, { groupId, memberId });
      return;
    }

    removedMember = { user_id: memberBeingRemoved.user_id };
    groupCountsAlreadyUpdatedAtomically = true; // the RPC above already updated current_member_count/total_defaults atomically

    if (successor) {
      const { data: remainingForSuccession } = await supabase
        .from("group_members")
        .select("user_id")
        .eq("group_id", groupId)
        .eq("status", "active");
      for (const m of remainingForSuccession ?? []) {
        await emitEvent({
          eventType: "group_leadership_changed",
          aggregateId: m.user_id,
          aggregateType: "user",
          payload: { groupId, groupName: group.name, newLeaderUserId: successor.userId, reason: "automatic_succession_after_removal" },
          source: "groups",
        });
      }
    }
  } else {
    // Pillar 5 / FI-048: ONE atomic, serialised removal (migration 20261201100000_remove_member_atomic, proposed) so that overlapping runs neither lose a group-count update nor announce the removal
    // twice. When the function is not installed (an environment without that migration) the previous two-write path below runs unchanged.
    const { data: atomic, error: atomicError } = await (supabase as any).rpc("remove_member_atomic", { p_group_id: groupId, p_member_id: memberId, p_removal_reason: reason });
    const fnMissing = !!atomicError && (atomicError.code === "PGRST202" || atomicError.code === "42883" || /could not find the function|does not exist/i.test(atomicError.message ?? ""));
    if (atomicError && !fnMissing) {
      console.error("[GROUP_MEMBERSHIP] remove_member_atomic failed:", atomicError.message, { groupId, memberId });
      return;   // nothing was changed; the next run decides again from the database
    }
    if (!atomicError) {
      if (atomic !== "ok") return;   // 'already_removed' (a replay or an overlapping run won), 'not_found' or 'is_leader': nothing more to do, no second announcement
      removedMember = { user_id: memberBeingRemoved.user_id };
      groupCountsAlreadyUpdatedAtomically = true;   // the function updated current_member_count and total_defaults in the same transaction
    } else {
    const removedAt = new Date().toISOString();
    const { data } = await supabase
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
    removedMember = data;
    }
  }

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

  if (!groupCountsAlreadyUpdatedAtomically) {
    await supabase
      .from("groups")
      .update({
        current_member_count: Math.max((group.current_member_count ?? 1) - 1, 0),
        // Bug fix (found this pass): total_defaults was never incremented
        // anywhere — groupHealth.ts's defaultRate has always read a real 0.
        total_defaults: (group.total_defaults ?? 0) + 1,
      })
      .eq("id", groupId);
  }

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
