import { supabase } from "./supabase";
import { enforceRulesRecorded, DecisionSnapshotError } from "./decisionSnapshots";
import { emitEvent } from "./events";
import { admitPendingMember } from "./groupAdmission";
import { getRotationInfo, rotationEndCycle } from "./groupRotation";
import { loadRotationVerdict } from "./rotationEvidence";
import { recordCompletedRotation } from "./groupRotationHistory";
import { isMigratedInitialRotation } from "./migrationTrustBoundary";

// ── Renewal: the same group runs another rotation ────────────────────────────
//
// Renewal does NOT enrol anyone. It reopens the completed group as 'forming' for
// the next rotation and asks every member of the last one to confirm they want to
// take part again; each confirms by accepting a pending invitation, which runs the
// ordinary admission rules (membership limit, Emergency Fund debt gate, capacity).
// The leader re-confirms immediately. From there it is the ordinary lifecycle:
//   - settings (amount, frequency, size) are edited with the normal group edit,
//     which is allowed while a group is forming and locked once it is active;
//   - people leave, or new members are invited by link, as in any forming group;
//   - activation (the ordinary /activate) checks that members, target and planned
//     cycles agree, ranks everyone on the LATEST Chiuba trust and behaviour data
//     with the reproducible draw as the tie-break, and writes the new schedule.
// The leader's migration order, and anything else from a migration, plays no part
// in a renewed rotation.
//
// Safety, in the order it is enforced:
//   1. Only a group whose rotation is proven complete (lib/rotationCompletion.ts)
//      can renew; there is no override. An incomplete rotation is refused.
//   2. The permanent history of the finished rotation is written BEFORE anything
//      is reset, and the renewal stops if that cannot be written.
//   3. Only one request can reopen the group (conditional status change), and a
//      database rule allows only one unfinished rotation per group, so a double
//      tap, a retry or two leaders cannot create two rotations.
//   4. If any later step fails, every change is undone and the group is back to
//      completed, so the leader can simply try again.
// Earlier rotations' cycles, contributions, payouts and ledger entries are never
// touched. Nothing here moves money.

export type RenewResult =
  | { ok: true; rotationNumber: number; startCycle: number; invited: number; replay: boolean }
  | { ok: false; httpStatus: number; code: string; error: string; problems?: string[] };
const fail = (httpStatus: number, code: string, error: string, problems?: string[]): RenewResult => ({ ok: false, httpStatus, code, error, problems });

type MemberSnapshot = {
  id: string; user_id: string; status: string; role: string;
  payout_collected: boolean | null; payout_collected_at: string | null; payout_amount: number | null;
  payout_position: number | null; position_assigned_at: string | null; position_assigned_by: string | null;
};

export async function renewGroup(p: { groupId: string; leaderUserId: string }): Promise<RenewResult> {
  const { data: group } = await supabase
    .from("groups")
    .select("id, name, status, max_members, current_member_count, total_cycles_planned, current_cycle, cycle_started_at, migration_checkpoint_id")
    .eq("id", p.groupId)
    .maybeSingle();
  if (!group) return fail(404, "NOT_FOUND", "Group not found");

  const rotation = await getRotationInfo(p.groupId);

  // A repeat of a renewal that already happened is a harmless replay, not a second renewal.
  if (group.status === "forming" && rotation.rotationNumber > 1) {
    const { data: row } = await supabase.from("group_rotations").select("status, created_by").eq("group_id", p.groupId).eq("rotation_number", rotation.rotationNumber).maybeSingle();
    if (row?.status === "forming" && row.created_by === p.leaderUserId) {
      return { ok: true, rotationNumber: rotation.rotationNumber, startCycle: rotation.startCycle, invited: 0, replay: true };
    }
  }
  if (group.status !== "completed") return fail(400, "NOT_COMPLETED", "Only a group that has finished its rotation can be renewed");

  const { data: leaderRow } = await supabase
    .from("group_members").select("id, user_id, role, status").eq("group_id", p.groupId).eq("user_id", p.leaderUserId).maybeSingle();
  if (!leaderRow || leaderRow.role !== "leader" || leaderRow.status !== "completed") {
    return fail(403, "NOT_LEADER", "Only the group's leader can renew it");
  }

  // 1. Prove the rotation genuinely completed (same test the payout engine applies).
  const loaded = await loadRotationVerdict(group, rotation);
  if ("error" in loaded) return fail(500, "EVIDENCE_UNREADABLE", "Couldn't verify that the rotation finished. Please try again.");
  if (!loaded.verdict.complete) {
    return fail(409, "NOT_VERIFIED_COMPLETE", "This rotation can't be renewed because it isn't confirmed complete.", loaded.verdict.problems);
  }

  // The leader will become an active member again; tell them now if they could not.
  let leaderRule;
  try { leaderRule = await enforceRulesRecorded(p.leaderUserId, "group_join", { groupId: p.groupId }, { requestKey: `renewal:${p.groupId}:rotation-${rotation.rotationNumber}`, process: "lib/groupRenewal.ts renewGroup", decisionType: "group_join_eligibility" }); }
  catch (e) { if (e instanceof DecisionSnapshotError) return fail(503, "DECISION_SNAPSHOT_UNAVAILABLE", "The decision could not be safely recorded, so nothing was changed. Please try again in a moment."); throw e; }
  if (!leaderRule.allowed) return fail(403, "RULE_BLOCKED", leaderRule.reason);

  // 2. The permanent record of the finished rotation, before anything is reset.
  const migratedInitial = isMigratedInitialRotation({ migration_checkpoint_id: group.migration_checkpoint_id, rotation_number: rotation.rotationNumber });
  try {
    await recordCompletedRotation({
      groupId: p.groupId, rotation, plannedCycles: loaded.plannedCycles, startedAt: group.cycle_started_at ?? null,
      evidence: loaded.verdict.evidence, creditEligible: !migratedInitial, participants: loaded.participants,
    });
  } catch (err) {
    console.error("[RENEWAL] could not write the rotation history:", (err as Error).message);
    return fail(500, "HISTORY_NOT_SAVED", "Couldn't save the finished rotation's history, so nothing was changed. Please try again.");
  }

  const nextRotation = rotation.rotationNumber + 1;
  const nextStart = rotationEndCycle(rotation, loaded.plannedCycles) + 1;

  // What we are about to change, so every step can be undone.
  const { data: snapshotRows } = await supabase
    .from("group_members")
    .select("id, user_id, status, role, payout_collected, payout_collected_at, payout_amount, payout_position, position_assigned_at, position_assigned_by")
    .eq("group_id", p.groupId).eq("status", "completed");
  const snapshot = (snapshotRows ?? []) as MemberSnapshot[];
  // The database allows one holder per (group, payout position). A member who left or was
  // removed during the last rotation keeps their old position on their row, and the
  // new rotation hands out positions 1..N again, so every leftover must be cleared or
  // activation would collide with it. Their history lives in the finished rotation's
  // schedule and record, not in this field.
  const { data: leftoverRows } = await supabase
    .from("group_members").select("id, payout_position").eq("group_id", p.groupId).neq("status", "completed").not("payout_position", "is", null);
  const leftovers = (leftoverRows ?? []) as { id: string; payout_position: number }[];
  const groupBefore = { status: group.status, current_member_count: group.current_member_count, cycle_started_at: group.cycle_started_at };

  const undo = async () => {
    try {
      await supabase.from("group_rotations").delete().eq("group_id", p.groupId).eq("rotation_number", nextRotation).eq("status", "forming");
      for (const m of snapshot) {
        await supabase.from("group_members").update({
          status: m.status, payout_collected: m.payout_collected, payout_collected_at: m.payout_collected_at, payout_amount: m.payout_amount,
          payout_position: m.payout_position, position_assigned_at: m.position_assigned_at, position_assigned_by: m.position_assigned_by,
        }).eq("id", m.id);
      }
      for (const m of leftovers) await supabase.from("group_members").update({ payout_position: m.payout_position }).eq("id", m.id);
      await supabase.from("groups").update(groupBefore).eq("id", p.groupId).eq("status", "forming");
    } catch (undoErr) {
      console.error("[RENEWAL] could not fully undo a failed renewal:", (undoErr as Error).message);
    }
  };

  // 3. Reopen the group. Only one request can do this.
  const { data: claimed, error: claimError } = await supabase
    .from("groups")
    .update({ status: "forming", current_member_count: 0, cycle_started_at: null })
    .eq("id", p.groupId).eq("status", "completed").select("id");
  if (claimError) return fail(500, "RENEWAL_FAILED", "Couldn't renew the group. Please try again.");
  if (!claimed || claimed.length === 0) return fail(409, "ALREADY_RENEWED", "This group was already renewed, or has just changed. Please refresh.");

  try {
    const { error: rotationError } = await supabase.from("group_rotations").insert({
      group_id: p.groupId, rotation_number: nextRotation, start_cycle: nextStart,
      planned_cycles: group.max_members, status: "forming", kind: "renewal", created_by: p.leaderUserId,
    });
    if (rotationError) throw new Error(rotationError.message);

    // Everyone from the last rotation becomes a pending invitation, with the
    // per-rotation fields cleared. (Lifetime contribution counters are kept; the
    // finished rotation's turns are in group_rotation_members and the ledger.)
    const { error: membersError } = await supabase
      .from("group_members")
      .update({ status: "invited", payout_collected: false, payout_collected_at: null, payout_amount: null, payout_position: null, position_assigned_at: null, position_assigned_by: null })
      .eq("group_id", p.groupId).eq("status", "completed");
    if (membersError) throw new Error(membersError.message);
    if (leftovers.length > 0) {
      const { error: clearError } = await supabase.from("group_members").update({ payout_position: null }).in("id", leftovers.map(m => m.id));
      if (clearError) throw new Error(clearError.message);
    }

    // The leader re-confirms now, under the ordinary admission step.
    const admitted = await admitPendingMember({ memberId: leaderRow.id, userId: p.leaderUserId });
    if (!admitted.ok) throw new Error(admitted.error);
  } catch (err) {
    console.error("[RENEWAL] failed, undoing:", (err as Error).message);
    await undo();
    return fail(500, "RENEWAL_FAILED", "Couldn't renew the group, so nothing was changed. Please try again.");
  }

  // 4. Ask the others to confirm. A notification failure never undoes the renewal.
  const others = snapshot.filter(m => m.user_id !== p.leaderUserId);
  for (const m of others) {
    emitEvent({
      eventType: "member_invited", aggregateId: m.user_id, aggregateType: "user",
      payload: { groupId: p.groupId, groupName: group.name, invitedBy: p.leaderUserId },
      initiatedBy: p.leaderUserId, source: "groups",
    }).catch(e => console.error("[EVENTS] member_invited (renewal) failed:", (e as Error).message));
  }

  return { ok: true, rotationNumber: nextRotation, startCycle: nextStart, invited: others.length, replay: false };
}
