import { supabase } from "./supabase";
import { GROUP_LIMITS } from "../config/groupSavingsConfig";

// ── Group membership and leadership limits ───────────────────────────────────
//
// The numbers live in GROUP_LIMITS (config/groupSavingsConfig.ts), the one
// source of truth. This file is the one place that COUNTS against them, so the
// Rule Engine (rules.ts), admin seeding and every admission path measure the
// same thing the same way:
//   - memberships: group_members rows with status 'active' whose group's rotation is still live, i.e. the group is not
//     'completed' and not 'dissolved' (forming, active and paused count). A finished rotation frees its slot at once; if the
//     group is renewed and the member is re-admitted it counts again. A left membership or a pending invitation does not
//     count. Historical rows are never changed, only what is counted.
//   - groups led: group_members rows with role 'leader' and status 'active'
//
// These are advisory pre-checks that give a friendly reason. The admission step
// itself (admit_member_atomic, see groupAdmission.ts) re-checks the membership
// limit under a lock, which is what makes it hold under concurrent requests.

// Must stay equal to the membership-limit trigger (20261030140000_membership_limit_guard.sql, live-group rule in 20261030150000_live_group_membership_and_rejoin.sql).
export async function countActiveMemberships(userId: string): Promise<number> {
  const { data: rows } = await supabase
    .from("group_members")
    .select("group_id")
    .eq("user_id", userId)
    .eq("status", "active");
  const groupIds = [...new Set((rows ?? []).map(r => r.group_id as string))];
  if (groupIds.length === 0) return 0;
  const { count } = await supabase
    .from("groups")
    .select("id", { count: "exact", head: true })
    .in("id", groupIds)
    .neq("status", "dissolved")
    .neq("status", "completed");
  return count ?? 0;
}

// Live-group rule: a person may lead at most MAX_GROUPS_LED_BY_USER LIVE groups. A leader row (role leader, status active) consumes
// a slot unless its group is dissolved. Every other group status (forming, active, paused, completed) counts exactly as before;
// a completed group's leaders are already 'completed' members, so they do not appear here. Dissolving does not touch member rows
// (history is preserved), so the group's status is what frees the slot. Must stay equal to the leadership-cap trigger in
// supabase/migrations/20261028150000_leadership_cap_guard.sql.
export async function countGroupsLed(userId: string): Promise<number> {
  const { data: rows } = await supabase
    .from("group_members")
    .select("group_id")
    .eq("user_id", userId)
    .eq("role", "leader")
    .eq("status", "active");
  const groupIds = [...new Set((rows ?? []).map(r => r.group_id as string))];
  if (groupIds.length === 0) return 0;
  const { count } = await supabase
    .from("groups")
    .select("id", { count: "exact", head: true })
    .in("id", groupIds)
    .neq("status", "dissolved");
  return count ?? 0;
}

export const maxActiveGroupsPerUser = () => GROUP_LIMITS.MAX_ACTIVE_GROUPS_PER_USER;
export const maxGroupsLedByUser = () => GROUP_LIMITS.MAX_GROUPS_LED_BY_USER;

export type CapCheck = { ok: true } | { ok: false; reason: string };

export async function checkMembershipCap(userId: string): Promise<CapCheck> {
  const n = await countActiveMemberships(userId);
  if (n >= GROUP_LIMITS.MAX_ACTIVE_GROUPS_PER_USER) {
    return { ok: false, reason: `You're already in ${GROUP_LIMITS.MAX_ACTIVE_GROUPS_PER_USER} group(s), the current limit. Leave or complete one before joining another.` };
  }
  return { ok: true };
}

export async function checkLeadershipCap(userId: string): Promise<CapCheck> {
  const n = await countGroupsLed(userId);
  if (n >= GROUP_LIMITS.MAX_GROUPS_LED_BY_USER) {
    return { ok: false, reason: `This person is already leading ${GROUP_LIMITS.MAX_GROUPS_LED_BY_USER} group(s), the current limit.` };
  }
  return { ok: true };
}

// The database's leadership-cap trigger (supabase/migrations/20261028150000_leadership_cap_guard.sql) is the last-resort guarantee
// underneath the advisory pre-checks above: when two requests race past the same pre-check, the second is refused by the database
// and the calling function rolls back whole. Callers use this to tell that refusal apart from a real failure and say so plainly.
export function isLeadershipLimitError(err: { message?: string } | null | undefined): boolean {
  return !!err?.message && err.message.includes("leadership_limit");
}
// The database's membership-limit trigger (20261030140000_membership_limit_guard.sql) is the same last-resort guarantee for the other limit.
export function isMembershipLimitError(err: { message?: string } | null | undefined): boolean {
  return !!err?.message && err.message.includes("membership_limit");
}
export const MEMBERSHIP_LIMIT_YOU = () => `You're already in ${GROUP_LIMITS.MAX_ACTIVE_GROUPS_PER_USER} group(s), the current limit. Leave or complete one before joining another.`;
export const MEMBERSHIP_LIMIT_MEMBER = () => `That person is already in ${GROUP_LIMITS.MAX_ACTIVE_GROUPS_PER_USER} group(s), the current limit. Nothing was changed.`;
export const LEADERSHIP_LIMIT_YOU = () => `You're already leading ${GROUP_LIMITS.MAX_GROUPS_LED_BY_USER} group(s), the current limit.`;
export const LEADERSHIP_LIMIT_SUCCESSOR = () =>
  `The chosen member is already leading ${GROUP_LIMITS.MAX_GROUPS_LED_BY_USER} group(s), the current limit. Nothing was changed; please choose someone else.`;

// Turning a dissolved group live again puts its leader back on the live-led count, so it is held to the same limit as any other route
// into leadership. Call BEFORE the status change: while the group is still dissolved it is not part of the leader's current count.
// A group with no active leader has nothing to limit.
export async function checkGroupReactivationCap(groupId: string): Promise<CapCheck> {
  const { data: leader } = await supabase
    .from("group_members").select("user_id").eq("group_id", groupId).eq("role", "leader").eq("status", "active").maybeSingle();
  if (!leader?.user_id) return { ok: true };
  return checkLeadershipCap(leader.user_id as string);
}
