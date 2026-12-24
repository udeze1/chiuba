import { supabase } from "./supabase";
import { enforceRulesRecorded, DecisionSnapshotError } from "./decisionSnapshots";
import { maxActiveGroupsPerUser, isMembershipLimitError, isLeadershipLimitError, LEADERSHIP_LIMIT_YOU } from "./groupLimits";

// ── Admission: the one way a pending membership becomes an active one ───────
//
// Used by accepting an invitation, approving a join request and confirming a
// migration claim, so all three enforce the same rules in the same order:
//   1. group_join rule (Emergency Fund debt gate and the membership limit),
//      which gives the person a clear reason;
//   2. admit_member_atomic, which re-checks group status, capacity and the
//      membership limit under a lock and flips the member to active in the same
//      transaction. That second check is what holds under concurrent requests.
//
// Fails CLOSED: if the database function is not there, admission is refused with a
// 503 rather than falling back to an unchecked write.

export type AdmissionResult =
  | { ok: true }
  | { ok: false; httpStatus: number; code: string; error: string };

const REFUSALS: Record<string, { httpStatus: number; code: string; error: string }> = {
  not_found:     { httpStatus: 404, code: "NOT_FOUND",     error: "Invitation not found" },
  not_pending:   { httpStatus: 400, code: "NOT_PENDING",   error: "This invitation is no longer pending" },
  not_accepting: { httpStatus: 400, code: "NOT_ACCEPTING", error: "This group is not accepting new members" },
  full:          { httpStatus: 400, code: "GROUP_FULL",    error: "Group is full" },
  group_limit:   { httpStatus: 403, code: "GROUP_LIMIT",   error: `You're already in ${maxActiveGroupsPerUser()} group(s), the current limit. Leave or complete one before joining another.` },
};

export async function admitPendingMember(params: {
  memberId: string;
  userId: string;
  // false when the group's member count already includes this person (migration).
  incrementCount?: boolean;
}): Promise<AdmissionResult> {
  const { memberId, userId, incrementCount = true } = params;

  const { data: member } = await supabase
    .from("group_members")
    .select("id, group_id, user_id, status")
    .eq("id", memberId)
    .maybeSingle();
  if (!member || member.user_id !== userId) return { ok: false, ...REFUSALS.not_found };
  if (member.status !== "invited" && member.status !== "requested") return { ok: false, ...REFUSALS.not_pending };

  let rule;
  try { rule = await enforceRulesRecorded(userId, "group_join", { groupId: member.group_id }, { requestKey: `admission:${memberId}`, process: "lib/groupAdmission.ts admitPendingMember", decisionType: "group_join_eligibility" }); }
  catch (e) { if (e instanceof DecisionSnapshotError) return { ok: false, httpStatus: 503, code: "DECISION_SNAPSHOT_UNAVAILABLE", error: "The decision could not be safely recorded, so nothing was changed. Please try again in a moment." }; throw e; }
  if (!rule.allowed) return { ok: false, httpStatus: 403, code: "RULE_BLOCKED", error: rule.reason };

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: status, error } = await (supabase as any).rpc("admit_member_atomic", {
    p_member_id: memberId,
    p_user_id: userId,
    p_max_active_groups: maxActiveGroupsPerUser(),
    p_increment_count: incrementCount,
  });
  if (error) {
    // The database's last-resort limits refused (a leader being admitted into a second-over-limit slot, or a lost race): the admission
    // rolled back whole and the pending row is untouched, so say what happened rather than "unavailable".
    if (isMembershipLimitError(error)) return { ok: false, ...REFUSALS.group_limit };
    if (isLeadershipLimitError(error)) return { ok: false, httpStatus: 409, code: "LEADERSHIP_LIMIT", error: LEADERSHIP_LIMIT_YOU() };
    console.error("[groupAdmission] admit_member_atomic failed:", error.message);
    return { ok: false, httpStatus: 503, code: "ADMISSION_UNAVAILABLE", error: "Joining is temporarily unavailable. Please try again shortly." };
  }
  if (status === "ok") return { ok: true };
  const refusal = REFUSALS[status as string];
  return { ok: false, ...(refusal ?? { httpStatus: 400, code: "REFUSED", error: "You can't join this group right now" }) };
}
