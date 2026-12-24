import { createHash, randomBytes } from "node:crypto";
import { v4 as uuidv4 } from "uuid";
import { supabase } from "./supabase";
import { enforceRulesRecorded, DecisionSnapshotError } from "./decisionSnapshots";
import { emitEvent } from "./events";
import { admitPendingMember, type AdmissionResult } from "./groupAdmission";
import { getRotationInfo } from "./groupRotation";
import { INVITATION_LINK } from "../config/groupSavingsConfig";

// ── The group's invitation link ──────────────────────────────────────────────
//
// A group has ONE active invitation link at a time. Its leader shares that one link
// with as many prospective members as they like; each person opens it, reviews the
// group, and accepts or declines for themselves. It expires 24 hours after it is
// created, can be revoked early, and generating a new one replaces (invalidates) the
// old one. It belongs to one group and can never admit anyone to another.
//
// Journey: the leader generates the link -> a person opens it (in the app, or after
// installing and signing up) -> the app redeems it for the signed-in account -> that
// creates a PENDING invitation ('invited' group_members row) -> the person accepts
// explicitly, which is where admission is decided (see groupAdmission.ts).
//
// Security, in one place:
//   - The link is a random 32-byte token. Only its SHA-256 hash is stored, so the raw
//     link exists only in the leader's app after generation; nothing about any invitee
//     is in the link or the table.
//   - Every use re-checks, from the database, that the link is not revoked, not expired
//     and not exhausted, AND that the leader who issued it is still the group's active
//     leader. A leader who loses leadership therefore cannot keep admitting people with
//     an old link, and the link is revoked the moment that is noticed.
//   - Opening or previewing a link admits nobody and reserves no seat. Capacity and the
//     membership limit are decided by the database at acceptance (admit_member_atomic).
//   - A "use" of the link is a successful admission. It is claimed with a
//     compare-and-set at acceptance and handed back if the admission then fails, so a
//     link can never admit more people than its cap even when many accept at once. The
//     cap is the group's free capacity when the link was created (never above
//     INVITATION_LINK.MAX_ADMISSIONS_CEILING).
//   - A pending invitation can be accepted only while the group's CURRENT link is open
//     and is not older than the invitation, so revoking or replacing the link also cuts
//     off the invitations it produced.

export type LinkResult<T> = ({ ok: true } & T) | { ok: false; httpStatus: number; code: string; error: string };
const fail = (httpStatus: number, code: string, error: string) => ({ ok: false as const, httpStatus, code, error });

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}
const newToken = () => randomBytes(32).toString("base64url");

// A stable UUID-shaped id for the pending-invitation row of one person in one group.
export function invitationRowId(groupId: string, userId: string): string {
  const h = createHash("sha256").update(`group-invitation:${groupId}:${userId}`).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`;
}

type LinkRow = { id: string; group_id: string; issued_by: string; created_at: string; expires_at: string; max_uses: number; use_count: number; revoked_at: string | null };
type Problem = { httpStatus: number; code: string; error: string };

const LINK_COLUMNS = "id, group_id, issued_by, created_at, expires_at, max_uses, use_count, revoked_at";
const NO_LONGER_VALID: Problem = { httpStatus: 410, code: "LINK_REVOKED", error: "This invitation link is no longer valid" };

async function isActiveLeader(groupId: string, userId: string): Promise<boolean> {
  const { data } = await supabase.from("group_members").select("role, status").eq("group_id", groupId).eq("user_id", userId).maybeSingle();
  return !!data && data.role === "leader" && data.status === "active";
}

async function loadLink(token: string): Promise<LinkRow | null> {
  if (typeof token !== "string" || token.length < 20 || token.length > 200) return null;
  const { data } = await supabase.from("group_invitation_links").select(LINK_COLUMNS).eq("token_hash", hashToken(token)).maybeSingle();
  return (data as LinkRow | null) ?? null;
}

function linkProblem(link: LinkRow, now = new Date()): Problem | null {
  if (link.revoked_at) return NO_LONGER_VALID;
  if (new Date(link.expires_at) <= now) return { httpStatus: 410, code: "LINK_EXPIRED", error: "This invitation link has expired" };
  if (link.use_count >= link.max_uses) return { httpStatus: 410, code: "LINK_USED", error: "This invitation link has reached its limit" };
  return null;
}

// The state checks plus the authority check: the leader who issued the link must still be
// the group's active leader. If not, the link is revoked on the spot so it stays dead.
async function linkOpenProblem(link: LinkRow): Promise<Problem | null> {
  const problem = linkProblem(link);
  if (problem) return problem;
  if (!(await isActiveLeader(link.group_id, link.issued_by))) {
    await supabase.from("group_invitation_links").update({ revoked_at: new Date().toISOString() }).eq("id", link.id).is("revoked_at", null);
    return NO_LONGER_VALID;
  }
  return null;
}

async function currentLink(groupId: string): Promise<LinkRow | null> {
  const { data } = await supabase.from("group_invitation_links").select(LINK_COLUMNS).eq("group_id", groupId).is("revoked_at", null)
    .order("created_at", { ascending: false }).order("id", { ascending: false }).limit(1);
  return ((data ?? [])[0] as LinkRow | undefined) ?? null;
}

// ── Leader: generate (or replace) / status / revoke / cancel ────────────────

// Generates the group's link. Any earlier link of this group, expired or not, stops working.
// Calling it again is how a leader "regenerates".
export async function createInvitationLink(p: { groupId: string; leaderUserId: string }): Promise<LinkResult<{ token: string; path: string; expiresAt: string; maxAdmissions: number }>> {
  const { data: group } = await supabase.from("groups").select("id, status, current_member_count, max_members").eq("id", p.groupId).maybeSingle();
  if (!group) return fail(404, "NOT_FOUND", "Group not found");

  if (!(await isActiveLeader(p.groupId, p.leaderUserId))) return fail(403, "NOT_LEADER", "Only the group leader can create invitation links");

  if (group.status !== "forming") return fail(400, "NOT_ACCEPTING", "This group is not accepting new members");
  const free = group.max_members - (group.current_member_count ?? 0);
  if (free <= 0) return fail(400, "GROUP_FULL", "Group is full");

  const now = new Date();
  const nowIso = now.toISOString();

  // One active link per group: retire every link this group still has open.
  const { error: retireError } = await supabase.from("group_invitation_links").update({ revoked_at: nowIso }).eq("group_id", p.groupId).is("revoked_at", null);
  if (retireError) return fail(500, "CREATE_FAILED", "Couldn't create the invitation link");

  const token = newToken();
  const id = uuidv4();
  const expiresAt = new Date(now.getTime() + INVITATION_LINK.TTL_HOURS * 60 * 60 * 1000).toISOString();
  const maxAdmissions = Math.max(1, Math.min(free, INVITATION_LINK.MAX_ADMISSIONS_CEILING));
  const { error } = await supabase.from("group_invitation_links").insert({
    id, group_id: p.groupId, issued_by: p.leaderUserId, token_hash: hashToken(token),
    created_at: nowIso, expires_at: expiresAt, max_uses: maxAdmissions, use_count: 0,
  });
  // 23505 = the database's one-open-link-per-group index (migration 20261030120000) refused a second link because another generation got
  // in first. Same answer as the application-level reconciliation below gives.
  if (error) return error.code === "23505"
    ? fail(409, "LINK_CONFLICT", "A newer invitation link was just generated. Refresh and use that one.")
    : fail(500, "CREATE_FAILED", "Couldn't create the invitation link");

  // Two generations at the same moment must not leave two live links: the newest one
  // (ties broken by id) survives and the other retires itself. (With the database index in place this can no longer happen;
  // it stays as the safeguard for a database that does not have the index yet.)
  const open = await supabase.from("group_invitation_links").select("id").eq("group_id", p.groupId).is("revoked_at", null)
    .order("created_at", { ascending: false }).order("id", { ascending: false });
  const openIds = (open.data ?? []).map((r: { id: string }) => r.id);
  if (openIds.length > 0 && openIds[0] !== id) {
    await supabase.from("group_invitation_links").update({ revoked_at: new Date().toISOString() }).eq("id", id).is("revoked_at", null);
    return fail(409, "LINK_CONFLICT", "A newer invitation link was just generated. Refresh and use that one.");
  }
  const stragglers = openIds.filter((x: string) => x !== id);
  if (stragglers.length > 0) await supabase.from("group_invitation_links").update({ revoked_at: new Date().toISOString() }).in("id", stragglers).is("revoked_at", null);

  return { ok: true, token, path: `invite/${token}`, expiresAt, maxAdmissions };
}

export type LinkState = "none" | "active" | "expired" | "exhausted";

// What the leader's screen shows. The raw link is never returned (only its hash is kept), so a
// leader copies or shares it from the device that generated it, or generates a new one.
export async function getInvitationLinkStatus(p: { groupId: string; leaderUserId: string }): Promise<LinkResult<{ state: LinkState; link?: { createdAt: string; expiresAt: string; maxAdmissions: number; admitted: number; remaining: number } }>> {
  if (!(await isActiveLeader(p.groupId, p.leaderUserId))) return fail(403, "NOT_LEADER", "Only the group leader can see the invitation link");
  const link = await currentLink(p.groupId);
  if (!link) return { ok: true, state: "none" };
  const problem = await linkOpenProblem(link);
  const state: LinkState = !problem ? "active" : problem.code === "LINK_EXPIRED" ? "expired" : problem.code === "LINK_USED" ? "exhausted" : "none";
  if (state === "none") return { ok: true, state };
  return { ok: true, state, link: { createdAt: link.created_at, expiresAt: link.expires_at, maxAdmissions: link.max_uses, admitted: link.use_count, remaining: Math.max(0, link.max_uses - link.use_count) } };
}

export async function revokeInvitationLinks(p: { groupId: string; leaderUserId: string }): Promise<LinkResult<{ revoked: number }>> {
  if (!(await isActiveLeader(p.groupId, p.leaderUserId))) return fail(403, "NOT_LEADER", "Only the group leader can revoke invitation links");
  const { data } = await supabase
    .from("group_invitation_links")
    .update({ revoked_at: new Date().toISOString() })
    .eq("group_id", p.groupId)
    .is("revoked_at", null)
    .select("id");
  return { ok: true, revoked: (data ?? []).length };
}

// When someone stops being a group's leader, links they issued stop working. (Every use also re-checks this, so
// a missed call here cannot leave a usable link behind.) Never throws: it runs after the leadership change succeeded.
export async function revokeLinksIssuedBy(groupId: string, userId: string): Promise<void> {
  try {
    await supabase.from("group_invitation_links").update({ revoked_at: new Date().toISOString() }).eq("group_id", groupId).eq("issued_by", userId).is("revoked_at", null);
  } catch (err) {
    console.error("[INVITATION_LINKS] could not revoke the former leader's links:", (err as Error).message);
  }
}

// A pending invitation the leader no longer wants. Only an 'invited' row, and only by the leader.
export async function cancelPendingInvitation(p: { groupId: string; memberId: string; leaderUserId: string }): Promise<LinkResult<object>> {
  if (!(await isActiveLeader(p.groupId, p.leaderUserId))) return fail(403, "NOT_LEADER", "Only the group leader can cancel an invitation");
  const { data: row } = await supabase.from("group_members").select("id, group_id, status").eq("id", p.memberId).maybeSingle();
  if (!row || row.group_id !== p.groupId) return fail(404, "NOT_FOUND", "Invitation not found");
  if (row.status !== "invited") return fail(400, "NOT_PENDING", "Only a pending invitation can be cancelled");
  const { data: changed } = await supabase
    .from("group_members")
    .update({ status: "removed", removed_at: new Date().toISOString(), removal_reason: "Invitation cancelled by the leader" })
    .eq("id", p.memberId)
    .eq("status", "invited")
    .select("id");
  if (!changed || changed.length === 0) return fail(400, "NOT_PENDING", "Only a pending invitation can be cancelled");
  return { ok: true };
}

// ── Anyone signed in: preview / redeem ───────────────────────────────────────

export type InvitationPreview = {
  groupName: string; leaderName: string; leaderAvatarUrl: string | null;
  contributionAmount: number; frequency: string; totalCycles: number | null; startDate: string | null; payoutOrder: string | null;
  memberCount: number; maxMembers: number; spotsLeft: number; status: string; expiresAt: string;
};

// What a recipient sees before deciding. Real group data only; nothing about other members, accounts, balances or
// the leader beyond the name and picture they already show to their own group.
export async function previewInvitationLink(token: string): Promise<LinkResult<{ preview: InvitationPreview }>> {
  const link = await loadLink(token);
  if (!link) return fail(404, "INVALID_LINK", "Invalid invitation link");
  const problem = await linkOpenProblem(link);
  if (problem) return fail(problem.httpStatus, problem.code, problem.error);

  const { data: group } = await supabase.from("groups")
    .select("id, name, status, current_member_count, max_members, contribution_amount, contribution_frequency, total_cycles_planned, start_date, payout_order_type")
    .eq("id", link.group_id).maybeSingle();
  if (!group) return fail(404, "INVALID_LINK", "Invalid invitation link");
  if (group.status !== "forming") return fail(410, "NOT_ACCEPTING", "This group is not accepting new members");

  const { data: profile } = await supabase.from("profiles").select("full_name, profile_image_url").eq("user_id", link.issued_by).maybeSingle();
  const memberCount = group.current_member_count ?? 0;
  return {
    ok: true,
    preview: {
      groupName: group.name,
      leaderName: profile?.full_name ?? "Chiuba group leader",
      leaderAvatarUrl: profile?.profile_image_url ?? null,
      contributionAmount: group.contribution_amount ?? 0,
      frequency: group.contribution_frequency ?? "",
      totalCycles: group.total_cycles_planned ?? null,
      startDate: group.start_date ?? null,
      payoutOrder: group.payout_order_type ?? null,
      memberCount, maxMembers: group.max_members, spotsLeft: Math.max(0, group.max_members - memberCount),
      status: group.status, expiresAt: link.expires_at,
    },
  };
}

// Opening the link for a signed-in account creates that person's pending invitation. It consumes nothing from the link
// and reserves no seat; many people can do this with the same link. Acceptance is where the cap and capacity apply.
export async function redeemInvitationLink(p: { token: string; userId: string }): Promise<LinkResult<{ memberId: string; groupId: string; groupName: string; replay: boolean }>> {
  const link = await loadLink(p.token);
  if (!link) return fail(404, "INVALID_LINK", "Invalid invitation link");
  const problem = await linkOpenProblem(link);
  if (problem) return fail(problem.httpStatus, problem.code, problem.error);

  const { data: group } = await supabase.from("groups").select("id, name, status, current_member_count, max_members").eq("id", link.group_id).maybeSingle();
  if (!group) return fail(404, "INVALID_LINK", "Invalid invitation link");

  const { data: existing } = await supabase.from("group_members").select("id, status, joined_at").eq("group_id", link.group_id).eq("user_id", p.userId).maybeSingle();
  // A re-tapped link, or the app retrying: hand back the invitation they already hold. If it was made under an OLDER link
  // (which has since been replaced), opening the current link brings it under that one, so the person never has to ask again.
  if (existing?.status === "invited") {
    if (!existing.joined_at || new Date(existing.joined_at) < new Date(link.created_at)) {
      await supabase.from("group_members").update({ joined_at: new Date().toISOString() }).eq("id", existing.id).eq("status", "invited");
    }
    return { ok: true, memberId: existing.id, groupId: group.id, groupName: group.name, replay: true };
  }
  if (existing && existing.status !== "left" && existing.status !== "removed") {
    return fail(400, "ALREADY_MEMBER", "You already have a place or a pending request in this group");
  }

  if (group.status !== "forming") return fail(410, "NOT_ACCEPTING", "This group is not accepting new members");
  if ((group.current_member_count ?? 0) >= group.max_members) return fail(400, "GROUP_FULL", "Group is full");

  // The invitation must not be a way round the admission rules: the person is told now if they could not join
  // (limit, Emergency Fund debt) rather than being handed an invitation that can never be accepted. Accepting re-checks.
  let rule;
  try { rule = await enforceRulesRecorded(p.userId, "group_join", { groupId: group.id }, { requestKey: `invitation-link-redeem:${link.id}`, process: "lib/groupInvitationLinks.ts redeemInvitationLink", decisionType: "group_join_eligibility" }); }
  catch (e) { if (e instanceof DecisionSnapshotError) return fail(503, "DECISION_SNAPSHOT_UNAVAILABLE", "The decision could not be safely recorded, so nothing was changed. Please try again in a moment."); throw e; }
  if (!rule.allowed) return fail(403, "RULE_BLOCKED", rule.reason);

  // The invitation row's id is derived from (group, person), so the same account redeeming on two devices at once
  // produces the SAME id and the primary key lets only one insert through. joined_at records when the invitation was
  // made (admission resets it), which is how acceptance knows which link the invitation came from.
  const memberId = existing?.id ?? invitationRowId(group.id, p.userId);
  const invitedAt = new Date().toISOString();
  const { error: writeError } = existing
    ? await supabase.from("group_members").update({ status: "invited", joined_at: invitedAt, left_at: null, removed_at: null, removal_reason: null }).eq("id", existing.id)
    : await supabase.from("group_members").insert({ id: memberId, group_id: group.id, user_id: p.userId, role: "member", status: "invited", joined_at: invitedAt });
  if (writeError) {
    if (writeError.code === "23505") {
      const { data: winner } = await supabase.from("group_members").select("id, status").eq("group_id", group.id).eq("user_id", p.userId).maybeSingle();
      if (winner?.status === "invited") return { ok: true, memberId: winner.id, groupId: group.id, groupName: group.name, replay: true };
    }
    return fail(500, "REDEEM_FAILED", "Couldn't add the invitation. Please try again.");
  }

  emitEvent({
    eventType: "member_invited", aggregateId: p.userId, aggregateType: "user",
    payload: { groupId: group.id, groupName: group.name, invitedBy: link.issued_by },
    initiatedBy: link.issued_by, source: "groups",
  }).catch(err => console.error("[EVENTS] member_invited (link) failed:", (err as Error).message));

  return { ok: true, memberId, groupId: group.id, groupName: group.name, replay: false };
}

// ── Accepting ────────────────────────────────────────────────────────────────

type InvitationRow = { id: string; group_id: string; user_id: string; status: string; joined_at: string | null; migration_checkpoint_id: string | null };

// An invitation made through a group's link (as opposed to a migration claim, or a renewal's re-confirmation, which have
// their own flows and are not tied to the link).
async function cameFromLink(m: InvitationRow): Promise<boolean> {
  if (m.migration_checkpoint_id) return false;
  return (await getRotationInfo(m.group_id)).rotationNumber === 1;
}

// Is this invitation still acceptable as far as the link is concerned? The group's CURRENT link must be open (not revoked,
// not expired, not exhausted, issued by the still-active leader) and no newer than the invitation, so replacing or revoking
// the link also closes the invitations it produced.
async function peekLink(m: InvitationRow): Promise<{ ok: true; link: LinkRow } | { ok: false } & Problem> {
  const link = await currentLink(m.group_id);
  if (!link) return { ok: false, ...NO_LONGER_VALID, error: "This invitation is no longer valid. Ask the group's leader for a new link." };
  const problem = await linkOpenProblem(link);
  if (problem) return { ok: false, ...problem };
  if (m.joined_at && new Date(m.joined_at) < new Date(link.created_at)) {
    return { ok: false, ...NO_LONGER_VALID, error: "This invitation was replaced by a newer link. Ask the group's leader for the current link." };
  }
  return { ok: true, link };
}

// For the recipient's invitation list: can this one still be accepted?
export async function invitationAccess(m: InvitationRow): Promise<{ open: true } | { open: false; code: string; error: string }> {
  if (!(await cameFromLink(m))) return { open: true };
  const gate = await peekLink(m);
  return gate.ok ? { open: true } : { open: false, code: gate.code, error: gate.error };
}

// Accepting an invitation. For one made through the group's link, a use of the link (a successful admission) is claimed
// with a compare-and-set BEFORE the admission and handed back if the admission fails, so the link's cap holds however many
// people accept at once. Capacity and the membership limit are then decided by the database in admit_member_atomic.
export async function acceptInvitation(p: { memberId: string; userId: string }): Promise<AdmissionResult> {
  const { data: member } = await supabase.from("group_members").select("id, group_id, user_id, status, joined_at, migration_checkpoint_id").eq("id", p.memberId).maybeSingle();
  if (!member || member.user_id !== p.userId) return { ok: false, httpStatus: 404, code: "NOT_FOUND", error: "Invitation not found" };
  if (member.status !== "invited") return { ok: false, httpStatus: 400, code: "NOT_PENDING", error: "This invitation is no longer pending" };

  if (!(await cameFromLink(member as InvitationRow))) return admitPendingMember({ memberId: p.memberId, userId: p.userId });

  const gate = await peekLink(member as InvitationRow);
  if (!gate.ok) return { ok: false, httpStatus: gate.httpStatus, code: gate.code, error: gate.error };
  if (!(await consumeUse(gate.link.id))) return { ok: false, httpStatus: 410, code: "LINK_USED", error: "This invitation link has reached its limit" };

  const admission = await admitPendingMember({ memberId: p.memberId, userId: p.userId });
  if (!admission.ok) await releaseUse(gate.link.id);
  return admission;
}

async function consumeUse(linkId: string): Promise<boolean> {
  for (let attempt = 0; attempt < 8; attempt++) {
    const { data: row } = await supabase.from("group_invitation_links").select("use_count, max_uses, revoked_at, expires_at").eq("id", linkId).maybeSingle();
    if (!row || row.revoked_at || new Date(row.expires_at) <= new Date() || row.use_count >= row.max_uses) return false;
    const { data: won } = await supabase
      .from("group_invitation_links")
      .update({ use_count: row.use_count + 1 })
      .eq("id", linkId)
      .eq("use_count", row.use_count)
      .select("id");
    if (won && won.length > 0) return true;
  }
  return false;
}

async function releaseUse(linkId: string): Promise<void> {
  for (let attempt = 0; attempt < 8; attempt++) {
    const { data: row } = await supabase.from("group_invitation_links").select("use_count").eq("id", linkId).maybeSingle();
    if (!row || row.use_count <= 0) return;
    const { data: won } = await supabase.from("group_invitation_links").update({ use_count: row.use_count - 1 }).eq("id", linkId).eq("use_count", row.use_count).select("id");
    if (won && won.length > 0) return;
  }
}
