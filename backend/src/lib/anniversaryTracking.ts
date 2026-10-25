import { supabase } from "./supabase";
import { emitEvent } from "./events";
import { eachPage, readAll } from "./pagedRead";

// ── Notification Roadmap Phase 1.8 — GS-33 (group anniversary) + RL-04
// (membership milestone) ────────────────────────────────────────────────────
//
// Both are pure date-comparison jobs against dates already stored
// (groups.created_at, users.created_at) — no new tables needed, same
// "reuse existing infra" shape as groupCycles.ts's own reminder job. Shared
// here because they're the same kind of check (does today match an
// anniversary of a stored date), even though they read different tables and
// fan out differently.

function isYearAnniversary(start: Date, now: Date, years: number): boolean {
  const target = new Date(start);
  target.setFullYear(target.getFullYear() + years);
  return target.toDateString() === now.toDateString();
}

function isMonthAnniversary(start: Date, now: Date, months: number): boolean {
  const target = new Date(start);
  target.setMonth(target.getMonth() + months);
  return target.toDateString() === now.toDateString();
}

// 1/3/6 months for the early relationship-building period, then yearly.
// Not a fixed product commitment — a reasonable default cadence.
const MEMBERSHIP_MILESTONES: Array<{ months: number; label: string }> = [
  { months: 1, label: "1 month" },
  { months: 3, label: "3 months" },
  { months: 6, label: "6 months" },
  ...Array.from({ length: 20 }, (_, i) => ({ months: (i + 1) * 12, label: `${i + 1} year${i === 0 ? "" : "s"}` })),
];

// `opts.userIds` limits the membership-milestone scan to those users (used by tests and for
// re-running one user). Without it every user is scanned, a page at a time: the scan used
// to be a single unpaged select, which stops at 1,000 rows, so once there were more than
// 1,000 users the rest never received a milestone.
export async function runAnniversaryTracking(opts: { userIds?: string[] } = {}): Promise<{ success: boolean; errors: string[] }> {
  const errors: string[] = [];
  const now = new Date();

  // GS-33 — group anniversary, fanned out to every active member (registry:
  // "Group member (all)"), same one-event-per-member pattern used
  // throughout groups.ts/payoutEngine.ts.
  const groups = await readAll<{ id: string; name: string; created_at: string }>((from, to) =>
    supabase.from("groups").select("id, name, created_at").in("status", ["active", "completed"]).order("id").range(from, to));

  for (const group of groups ?? []) {
    try {
      const created = new Date(group.created_at);
      let years = 0;
      for (let y = 1; y <= 20; y++) {
        if (isYearAnniversary(created, now, y)) { years = y; break; }
      }
      if (years === 0) continue;

      const { data: existing } = await supabase
        .from("events")
        .select("id")
        .eq("event_type", "group_anniversary")
        .eq("aggregate_id", group.id)
        .contains("payload", { years })
        .maybeSingle();
      if (existing) continue;

      const { data: members } = await supabase
        .from("group_members")
        .select("user_id")
        .eq("group_id", group.id)
        .eq("status", "active");

      for (const member of members ?? []) {
        await emitEvent({
          eventType: "group_anniversary",
          aggregateId: member.user_id,
          aggregateType: "user",
          payload: { groupId: group.id, groupName: group.name, years },
          source: "anniversaryTracking",
        });
      }
    } catch (err) {
      errors.push(`group ${group.id}: ${(err as Error).message}`);
    }
  }

  // RL-04 — membership milestone, one event per user (registry: "Account holder").
  await eachPage<{ id: string; created_at: string }>(
    (from, to) => {
      let q = supabase.from("users").select("id, created_at").order("id").range(from, to);
      if (opts.userIds) q = q.in("id", opts.userIds);
      return q;
    },
    async (users) => {
  for (const user of users) {
    try {
      const created = new Date(user.created_at);
      const milestone = MEMBERSHIP_MILESTONES.find(m => isMonthAnniversary(created, now, m.months));
      if (!milestone) continue;

      const { data: existing } = await supabase
        .from("events")
        .select("id")
        .eq("event_type", "membership_milestone_reached")
        .eq("aggregate_id", user.id)
        .contains("payload", { label: milestone.label })
        .maybeSingle();
      if (existing) continue;

      await emitEvent({
        eventType: "membership_milestone_reached",
        aggregateId: user.id,
        aggregateType: "user",
        payload: { label: milestone.label },
        source: "anniversaryTracking",
      });
    } catch (err) {
      errors.push(`user ${user.id}: ${(err as Error).message}`);
    }
  }
    },
  );

  return { success: errors.length === 0, errors };
}
