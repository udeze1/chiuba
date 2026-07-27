import { supabase } from "./supabase";
import { emitEvent } from "./events";
import { removeDefaultingMember } from "./groupMembership";
import { triggerGroupHealth } from "./groupHealth";
import { triggerGroupBehavior } from "./groupBehavior";

// ── Group Savings — cycle schedule ────────────────────────────────────────────
// The calendar/schedule backbone. group_cycles rows are generated in full at
// activation (all due dates are deterministic from cycle_started_at +
// contribution_frequency, so there's nothing to compute lazily); the
// group_cycle_contributions rows are opened one cycle at a time — at
// activation for cycle 1, and again after each payout completes — so they
// always reflect who's actually active at the moment a cycle opens.

// Grace period after a due date before a contribution is considered missed.
// A documented, tunable constant — same treatment as CBN_LIMITS in rules.ts.
export const GRACE_PERIOD_DAYS = 3;

// How many consecutive missed cycles (after the grace period) trigger
// automatic removal via removeDefaultingMember() — see
// docs/GROUP_MANAGEMENT_MODEL.md §2's decided flow.
export const CONSECUTIVE_MISSES_BEFORE_REMOVAL = 2;

const FREQUENCY_DAYS: Record<string, number> = {
  daily:    1,
  weekly:   7,
  biweekly: 14,
};

// contribution_frequency is 'weekly' | 'biweekly' | 'monthly'. Monthly uses
// calendar-month arithmetic (not a fixed 30 days) so due dates land on the
// same day-of-month each cycle, matching how members actually think about
// "the 15th of every month" rather than drifting.
export function computeCycleDueDate(cycleStartedAt: Date, cycleNumber: number, frequency: string): Date {
  const due = new Date(cycleStartedAt);
  if (frequency === "monthly") {
    due.setMonth(due.getMonth() + cycleNumber);
  } else {
    const days = FREQUENCY_DAYS[frequency] ?? FREQUENCY_DAYS.weekly;
    due.setDate(due.getDate() + days * cycleNumber);
  }
  return due;
}

export function computeGraceEndsAt(dueDate: Date): Date {
  const grace = new Date(dueDate);
  grace.setDate(grace.getDate() + GRACE_PERIOD_DAYS);
  return grace;
}

// Generates all group_cycles rows (1..totalCyclesPlanned) at activation time,
// using the payout ranking already decided by rules.ts's rankPayoutOrder —
// this function only lays out the calendar, it doesn't decide who goes when.
export async function generateCycleSchedule(params: {
  groupId: string;
  cycleStartedAt: Date;
  frequency: string;
  totalCyclesPlanned: number;
  rankedOrder: { userId: string; position: number }[];
}): Promise<void> {
  const { groupId, cycleStartedAt, frequency, totalCyclesPlanned, rankedOrder } = params;

  const positionToUser = new Map(rankedOrder.map(r => [r.position, r.userId]));

  const rows = [];
  for (let cycleNumber = 1; cycleNumber <= totalCyclesPlanned; cycleNumber++) {
    const dueDate = computeCycleDueDate(cycleStartedAt, cycleNumber, frequency);
    rows.push({
      group_id: groupId,
      cycle_number: cycleNumber,
      due_date: dueDate.toISOString(),
      grace_ends_at: computeGraceEndsAt(dueDate).toISOString(),
      payout_recipient_user_id: positionToUser.get(cycleNumber) ?? null,
      payout_position: cycleNumber,
      status: cycleNumber === 1 ? "collecting" : "pending",
    });
  }

  if (rows.length > 0) {
    await supabase.from("group_cycles").insert(rows);
  }
}

// Opens a cycle: creates 'pending' group_cycle_contributions rows for every
// currently-active member. Called for cycle 1 at activation, and again for
// cycle N+1 after cycle N's payout completes.
export async function openCycle(groupId: string, cycleNumber: number): Promise<void> {
  const { data: members } = await supabase
    .from("group_members")
    .select("id, user_id")
    .eq("group_id", groupId)
    .eq("status", "active");

  if (!members || members.length === 0) return;

  const rows = members.map(m => ({
    group_id: groupId,
    cycle_number: cycleNumber,
    member_id: m.id,
    user_id: m.user_id,
    status: "pending",
  }));

  await supabase.from("group_cycle_contributions").upsert(rows, { onConflict: "group_id,cycle_number,member_id" });
}

// ── Rewards / badges (non-monetary) ───────────────────────────────────────────
// No new scoring system — group_milestones is a durable record of what
// already unlocked a privilege via the existing Trust gates (rules.ts's
// group_create trust-score check, and its early_payout rule reading
// trust_engine.early_payout directly). idempotent per
// (user, group, milestone_type) so a badge is only ever awarded once.
export async function awardMilestone(params: {
  userId: string;
  groupId: string | null;
  milestoneType: string;
  groupName?: string;
  metadata?: Record<string, unknown>;
}): Promise<void> {
  const { userId, groupId, milestoneType, groupName, metadata } = params;

  const { data: existing } = await supabase
    .from("group_milestones")
    .select("id")
    .eq("user_id", userId)
    .eq("milestone_type", milestoneType)
    .eq("group_id", groupId as never)
    .maybeSingle();

  if (existing) return; // already earned — never re-awarded

  await supabase.from("group_milestones").insert({
    user_id: userId,
    group_id: groupId,
    milestone_type: milestoneType,
    metadata: metadata ?? {},
  });

  await emitEvent({
    eventType: "group_milestone_earned",
    aggregateId: userId,
    aggregateType: "user",
    payload: { groupId, groupName: groupName ?? "your group", milestoneType },
    source: "groupCycles",
  });
}

// ── Missed-contribution detection ─────────────────────────────────────────────
// Scheduler entry point (scheduler.ts). For every active group, checks
// whether its current cycle's grace period has passed; any member still
// 'pending' at that point is marked 'missed'. This is the trigger
// removeDefaultingMember() (groupMembership.ts) has been waiting for since
// it was written — nothing called it automatically until this job existed.
// Recovery ('missed' → 'recovered') is handled inline in /contribute when a
// late payment arrives, not here — this job only ever detects new misses.
export async function runMissedContributionDetection(): Promise<{ success: boolean; errors: string[] }> {
  const errors: string[] = [];
  const now = new Date();

  const { data: activeGroups } = await supabase
    .from("groups")
    .select("id, name, current_cycle, total_contributions_missed")
    .eq("status", "active");

  for (const group of activeGroups ?? []) {
    try {
      const currentCycle = group.current_cycle ?? 1;

      const { data: cycleRow } = await supabase
        .from("group_cycles")
        .select("id, grace_ends_at")
        .eq("group_id", group.id)
        .eq("cycle_number", currentCycle)
        .maybeSingle();

      if (!cycleRow || new Date(cycleRow.grace_ends_at) > now) continue; // still within grace — nothing to do yet

      const { data: pendingRows } = await supabase
        .from("group_cycle_contributions")
        .select("id, member_id, user_id")
        .eq("group_id", group.id)
        .eq("cycle_number", currentCycle)
        .eq("status", "pending");

      let newlyMissedCount = 0;

      for (const row of pendingRows ?? []) {
        await supabase
          .from("group_cycle_contributions")
          .update({ status: "missed", updated_at: now.toISOString() })
          .eq("id", row.id);

        const { data: member } = await supabase
          .from("group_members")
          .select("consecutive_missed_cycles, total_contributions_missed")
          .eq("id", row.member_id)
          .single();

        const newMissCount = (member?.consecutive_missed_cycles ?? 0) + 1;
        await supabase
          .from("group_members")
          .update({
            consecutive_missed_cycles: newMissCount,
            consecutive_on_time: 0,
            total_contributions_missed: (member?.total_contributions_missed ?? 0) + 1,
          })
          .eq("id", row.member_id);

        newlyMissedCount++;

        await emitEvent({
          eventType: "contribution_missed",
          aggregateId: row.user_id,
          aggregateType: "user",
          payload: { groupId: group.id, groupName: group.name, cycle: currentCycle },
          source: "groupCycles",
        });

        // Immediate Trust Engine recalculation (Item 5) — a miss shouldn't
        // sit stale until the nightly batch; the nightly run stays as a
        // reconciliation pass on top of this.
        triggerGroupHealth(group.id).catch(err => {
          console.error("[GROUP_HEALTH] missed-contribution trigger failed:", (err as Error).message);
        });
        triggerGroupBehavior(row.user_id).catch(err => {
          console.error("[GROUP_BEHAVIOR] missed-contribution trigger failed:", (err as Error).message);
        });

        if (newMissCount >= CONSECUTIVE_MISSES_BEFORE_REMOVAL) {
          await removeDefaultingMember({
            groupId: group.id,
            memberId: row.member_id,
            reason: `${CONSECUTIVE_MISSES_BEFORE_REMOVAL} consecutive missed contributions`,
          });
        }
      }

      if (newlyMissedCount > 0) {
        await supabase
          .from("groups")
          .update({ total_contributions_missed: (group.total_contributions_missed ?? 0) + newlyMissedCount })
          .eq("id", group.id);
      }
    } catch (err) {
      errors.push(`${group.id}: ${(err as Error).message}`);
    }
  }

  return { success: errors.length === 0, errors };
}

// ── Reminders ──────────────────────────────────────────────────────────────────
// GS-35/36/37/27. All four are pure date-window queries against the
// schedule this pass built — no new detection logic, just reading
// group_cycles/group_cycle_contributions. Each fires on exactly one
// calendar day per cycle (matched by day-offset, not a range), so a daily
// job run never re-sends the same reminder twice.
function isSameCalendarDayOffset(target: Date, now: Date, daysOffset: number): boolean {
  const compare = new Date(now);
  compare.setDate(compare.getDate() + daysOffset);
  return target.toDateString() === compare.toDateString();
}

const OVERDUE_NUDGE_OFFSET_DAYS = Math.ceil(GRACE_PERIOD_DAYS / 2);

export async function runGroupReminders(): Promise<{ success: boolean; errors: string[] }> {
  const errors: string[] = [];
  const now = new Date();

  const { data: activeGroups } = await supabase
    .from("groups")
    .select("id, name, current_cycle")
    .eq("status", "active");

  for (const group of activeGroups ?? []) {
    try {
      const currentCycle = group.current_cycle ?? 1;

      const { data: cycleRow } = await supabase
        .from("group_cycles")
        .select("due_date, payout_recipient_user_id")
        .eq("group_id", group.id)
        .eq("cycle_number", currentCycle)
        .maybeSingle();

      if (!cycleRow) continue;
      const dueDate = new Date(cycleRow.due_date);

      // GS-27 — payout turn approaching, 3 days before the recipient's cycle.
      if (cycleRow.payout_recipient_user_id && isSameCalendarDayOffset(dueDate, now, 3)) {
        await emitEvent({
          eventType: "payout_turn_approaching",
          aggregateId: cycleRow.payout_recipient_user_id,
          aggregateType: "user",
          payload: { groupId: group.id, groupName: group.name, cycle: currentCycle },
          source: "groupCycles",
        });
      }

      const { data: pendingRows } = await supabase
        .from("group_cycle_contributions")
        .select("user_id")
        .eq("group_id", group.id)
        .eq("cycle_number", currentCycle)
        .eq("status", "pending");

      for (const row of pendingRows ?? []) {
        // GS-35 — due soon, 2 days before due_date.
        if (isSameCalendarDayOffset(dueDate, now, 2)) {
          await emitEvent({
            eventType: "contribution_due",
            aggregateId: row.user_id,
            aggregateType: "user",
            payload: { groupId: group.id, groupName: group.name, cycle: currentCycle, reminderType: "due_soon" },
            source: "groupCycles",
          });
        }
        // GS-37 — grace-period notice, the day after due_date.
        if (isSameCalendarDayOffset(dueDate, now, -1)) {
          await emitEvent({
            eventType: "contribution_due",
            aggregateId: row.user_id,
            aggregateType: "user",
            payload: { groupId: group.id, groupName: group.name, cycle: currentCycle, reminderType: "grace_period" },
            source: "groupCycles",
          });
        }
        // GS-36 — overdue nudge, partway through the grace period.
        if (isSameCalendarDayOffset(dueDate, now, -OVERDUE_NUDGE_OFFSET_DAYS)) {
          await emitEvent({
            eventType: "contribution_due",
            aggregateId: row.user_id,
            aggregateType: "user",
            payload: { groupId: group.id, groupName: group.name, cycle: currentCycle, reminderType: "overdue_nudge" },
            source: "groupCycles",
          });
        }
      }
    } catch (err) {
      errors.push(`${group.id}: ${(err as Error).message}`);
    }
  }

  return { success: errors.length === 0, errors };
}
