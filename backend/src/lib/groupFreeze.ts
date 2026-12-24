import { supabase } from "./supabase";

// PROPOSED, NOT YET CALLED BY ANY ROUTE (docs/ADMIN_GROUP_FREEZE_PROPOSAL.md). The admin freeze/unfreeze logic with every write
// checked, so that the route can tell members a group is frozen only after it really is.
//
// Why: the current routes write groups.status = 'frozen' (not a group_status value, so PostgreSQL rejects it), upsert group_admin_state
// with onConflict "group_id" (the table has no unique constraint on group_id, so PostgreSQL rejects that too) and ignore both errors.
// Only the audit row lands; members are then told the group is frozen and given a negative stability signal while contributions and
// payouts carry on. Unfreeze, meanwhile, sets any group to 'active', including a forming, completed or dissolved one.
//
// Design (uses only EXISTING statuses; no new status, no lifecycle change other than what 'paused' already means in the code):
//   freeze:   an ACTIVE group becomes 'paused'  (contributions and payouts already require status 'active').
//   unfreeze: only a group that is 'paused' AND recorded as frozen returns to 'active'. Nothing else can be activated from here.
// Each step is a conditional (compare-and-set) write, and a failure part-way puts the earlier writes back, so there is no half state.

export type FreezeOutcome =
  | { ok: true; groupName: string }
  | { ok: false; httpStatus: 404 | 409 | 500; error: string };

type Params = { groupId: string; actorId: string; orgId: string; reason?: string | null };

const FROZEN = "frozen";
const ACTIVE = "active";

async function recordAdminState(groupId: string, orgId: string, status: string, actorId: string): Promise<string | null> {
  // No unique constraint on group_id to upsert against, so update the existing row, or insert one.
  const now = new Date().toISOString();
  const { data: existing, error: readErr } = await supabase.from("group_admin_state").select("id").eq("group_id", groupId).maybeSingle();
  if (readErr) return readErr.message;
  if (existing?.id) {
    const { error } = await supabase.from("group_admin_state").update({ status, updated_at: now, updated_by: actorId }).eq("id", existing.id);
    return error ? error.message : null;
  }
  const { error } = await supabase.from("group_admin_state").insert({ group_id: groupId, org_id: orgId, status, updated_at: now, updated_by: actorId });
  return error ? error.message : null;
}

async function setGroupStatus(groupId: string, from: string, to: string): Promise<{ ok: boolean; error?: string }> {
  const { data, error } = await supabase.from("groups").update({ status: to, updated_at: new Date().toISOString() }).eq("id", groupId).eq("status", from).select("id");
  if (error) return { ok: false, error: error.message };
  if (!data || data.length === 0) return { ok: false };      // the group is no longer in the expected state
  return { ok: true };
}

export async function freezeGroup(p: Params): Promise<FreezeOutcome> {
  const { data: group, error: readErr } = await supabase.from("groups").select("status, name").eq("id", p.groupId).maybeSingle();
  if (readErr) return { ok: false, httpStatus: 500, error: "Could not read the group" };
  if (!group) return { ok: false, httpStatus: 404, error: "Group not found" };
  if (group.status !== ACTIVE) return { ok: false, httpStatus: 409, error: `Only an active group can be frozen (this group is ${group.status})` };

  const claim = await setGroupStatus(p.groupId, ACTIVE, "paused");
  if (claim.error) return { ok: false, httpStatus: 500, error: "Group freeze failed" };
  if (!claim.ok) return { ok: false, httpStatus: 409, error: "The group changed while freezing; check its status and try again" };

  const undo = async () => { await setGroupStatus(p.groupId, "paused", ACTIVE); await recordAdminState(p.groupId, p.orgId, ACTIVE, p.actorId); };

  const stateErr = await recordAdminState(p.groupId, p.orgId, FROZEN, p.actorId);
  if (stateErr) { await undo(); return { ok: false, httpStatus: 500, error: "Group freeze failed" }; }

  const { error: actionErr } = await supabase.from("group_admin_actions").insert({
    group_id: p.groupId, org_id: p.orgId, action_type: "freeze_group", actor_id: p.actorId,
    before_state: { status: ACTIVE }, after_state: { status: "paused", admin_state: FROZEN, reason: p.reason ?? null }, reason: p.reason ?? null,
  });
  if (actionErr) { await undo(); return { ok: false, httpStatus: 500, error: "Group freeze failed" }; }

  return { ok: true, groupName: group.name as string };
}

export async function unfreezeGroup(p: Params): Promise<FreezeOutcome> {
  const { data: group, error: readErr } = await supabase.from("groups").select("status, name").eq("id", p.groupId).maybeSingle();
  if (readErr) return { ok: false, httpStatus: 500, error: "Could not read the group" };
  if (!group) return { ok: false, httpStatus: 404, error: "Group not found" };
  if (group.status !== "paused") return { ok: false, httpStatus: 409, error: `This group is not frozen (its status is ${group.status}); nothing was changed` };

  const { data: state, error: stateReadErr } = await supabase.from("group_admin_state").select("status").eq("group_id", p.groupId).maybeSingle();
  if (stateReadErr) return { ok: false, httpStatus: 500, error: "Could not read the group's freeze record" };
  if (state?.status !== FROZEN) return { ok: false, httpStatus: 409, error: "This group is paused but was not frozen by an admin; nothing was changed" };

  const claim = await setGroupStatus(p.groupId, "paused", ACTIVE);
  if (claim.error) return { ok: false, httpStatus: 500, error: "Group unfreeze failed" };
  if (!claim.ok) return { ok: false, httpStatus: 409, error: "The group changed while unfreezing; check its status and try again" };

  const undo = async () => { await setGroupStatus(p.groupId, ACTIVE, "paused"); await recordAdminState(p.groupId, p.orgId, FROZEN, p.actorId); };

  const stateErr = await recordAdminState(p.groupId, p.orgId, ACTIVE, p.actorId);
  if (stateErr) { await undo(); return { ok: false, httpStatus: 500, error: "Group unfreeze failed" }; }

  const { error: actionErr } = await supabase.from("group_admin_actions").insert({
    group_id: p.groupId, org_id: p.orgId, action_type: "unfreeze_group", actor_id: p.actorId,
    before_state: { status: "paused", admin_state: FROZEN }, after_state: { status: ACTIVE }, reason: p.reason ?? null,
  });
  if (actionErr) { await undo(); return { ok: false, httpStatus: 500, error: "Group unfreeze failed" }; }

  return { ok: true, groupName: group.name as string };
}
