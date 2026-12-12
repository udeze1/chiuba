import { supabase } from "./supabase";
import { protectedByLockout } from "./lockoutProtection";
import { runChecked, reportBookkeepingFailure } from "./bookkeeping";
import { readAll } from "./pagedRead";
import { emitEvent } from "./events";
import { removeDefaultingMember } from "./groupMembership";
import { getUserAccount } from "./groupAccounts";
import { triggerGroupHealth } from "./groupHealth";
import { triggerGroupBehavior } from "./groupBehavior";
import { effectiveCountersFor, memberKey } from "./obligationAssessment";
import { onEvidenceEvent } from "./intelligenceActivation";
import { runInBackground } from "./backgroundTask";
import {
  GRACE_PERIOD_DAYS,
  CONSECUTIVE_MISSES_BEFORE_REMOVAL,
  OVERDUE_NUDGE_OFFSET_DAYS,
  isWithinGracePeriod,
  isSameCalendarDayOffset,
  classifyContributionTiming,
} from "./groupCalendar";

// ── Group Savings — cycle schedule ────────────────────────────────────────────
// The calendar/schedule backbone. group_cycles rows are generated in full at
// activation (all due dates are deterministic from cycle_started_at +
// contribution_frequency, so there's nothing to compute lazily); the
// group_cycle_contributions rows are opened one cycle at a time — at
// activation for cycle 1, and again after each payout completes — so they
// always reflect who's actually active at the moment a cycle opens.
//
// Schedule generation (this file) and date interpretation (groupCalendar.ts)
// are deliberately split: this file is the only place a due_date or
// grace_ends_at is ever computed and written; groupCalendar.ts is the only
// place those stored values are read and interpreted (is this overdue, is
// today the day to remind). GRACE_PERIOD_DAYS and
// CONSECUTIVE_MISSES_BEFORE_REMOVAL are re-exported here for backward
// compatibility — groupCalendar.ts is their real owner.
export { GRACE_PERIOD_DAYS, CONSECUTIVE_MISSES_BEFORE_REMOVAL };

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
    // Same day of the month every cycle. A start on the 29th-31st lands on the LAST day of a shorter month instead
    // of overflowing into the next one (Jan 31 + 1 month used to become Mar 3, skipping February entirely).
    const day = due.getDate();
    due.setDate(1);
    due.setMonth(due.getMonth() + cycleNumber);
    const lastDayOfMonth = new Date(due.getFullYear(), due.getMonth() + 1, 0).getDate();
    due.setDate(Math.min(day, lastDayOfMonth));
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
//
// Existing-Group Migration (docs/MIGRATION_PAYOUT_SCHEDULING.md §4) adds two
// optional parameters, both defaulted to exactly preserve today's behavior
// for every organic-group caller (POST /groups/:groupId/activate never
// passes either): historicalAssignments seeds cycles before
// firstLiveCycleNumber with a preserved, claimed payout_recipient_user_id
// and status='completed' + migration_checkpoint_id set — reusing the
// existing 'completed' enum value (group_cycles.status has a hard CHECK
// constraint, confirmed live, that rejects any invented value) rather than
// inventing a new status. migration_checkpoint_id is the ONLY reliable way
// to tell a historically-claimed 'completed' cycle apart from a real one —
// payoutEngine.ts:412 also sets status='completed' on a genuinely
// CHiUBA-processed cycle, so status alone is ambiguous; this column,
// deliberately left NULL on every live-generated row below (never just
// "any migrated group's row"), is what makes the distinction unambiguous.
// rankedOrder's own 1-based positions (1..(N-k), covering only the
// still-unpaid members — see rules.ts's rankPayoutOrder) are shifted to
// start at firstLiveCycleNumber instead of 1.
export async function generateCycleSchedule(params: {
  groupId: string;
  cycleStartedAt: Date;
  frequency: string;
  totalCyclesPlanned: number;
  rankedOrder: { userId: string; position: number }[];
  historicalAssignments?: { cycleNumber: number; userId: string }[];
  firstLiveCycleNumber?: number;
  migrationCheckpointId?: string | null;
  // A renewed rotation continues the group's cycle numbers: rotation 2 of a
  // 5-member group is cycles 6..10. cycleOffset is the number of cycles before this
  // rotation (5 here). Positions, due dates and the migration parameters above
  // are all relative to the rotation (1..N); only the stored cycle_number is
  // shifted. 0 for a first rotation, which is exactly the previous behaviour.
  cycleOffset?: number;
}): Promise<void> {
  const {
    groupId, cycleStartedAt, frequency, totalCyclesPlanned, rankedOrder,
    historicalAssignments = [], firstLiveCycleNumber = 1, migrationCheckpointId = null, cycleOffset = 0,
  } = params;

  const historicalPositionToUser = new Map(historicalAssignments.map(h => [h.cycleNumber, h.userId]));
  const livePositionToUser = new Map(rankedOrder.map(r => [firstLiveCycleNumber - 1 + r.position, r.userId]));

  const rows = [];
  for (let cycleNumber = 1; cycleNumber <= totalCyclesPlanned; cycleNumber++) {
    const dueDate = computeCycleDueDate(cycleStartedAt, cycleNumber, frequency);
    const isHistorical = cycleNumber < firstLiveCycleNumber;
    rows.push({
      group_id: groupId,
      cycle_number: cycleOffset + cycleNumber,
      due_date: dueDate.toISOString(),
      grace_ends_at: computeGraceEndsAt(dueDate).toISOString(),
      payout_recipient_user_id: isHistorical ? (historicalPositionToUser.get(cycleNumber) ?? null) : (livePositionToUser.get(cycleNumber) ?? null),
      payout_position: cycleNumber,
      status: isHistorical ? "completed" : cycleNumber === firstLiveCycleNumber ? "collecting" : "pending",
      migration_checkpoint_id: isHistorical ? migrationCheckpointId : null,
    });
  }

  if (rows.length > 0) {
    // One statement: every planned cycle is written or none is. A failure here
    // (including UNIQUE(group_id, cycle_number) on a duplicate activation) must
    // reach the caller; swallowing it left an "active" group with no schedule.
    const { error } = await supabase.from("group_cycles").insert(rows);
    if (error) throw new Error(`Failed to write the payout schedule: ${error.message}`);
  }
}

// Opens a cycle: creates 'pending' group_cycle_contributions rows for every
// currently-active member. Called for cycle 1 at activation, and again for
// cycle N+1 after cycle N's payout completes.
export async function openCycle(groupId: string, cycleNumber: number): Promise<void> {
  await writeCycleRows(groupId, cycleNumber);
}

// Same as openCycle, but a failure reaches the caller. Used by activation, which
// must not leave an active group whose first cycle has no contribution rows.
// (openCycle itself is deliberately unchanged: after a payout it must never turn
// a successful payout into an error.)
export async function openCycleOrThrow(groupId: string, cycleNumber: number): Promise<void> {
  const error = await writeCycleRows(groupId, cycleNumber);
  if (error) throw new Error(`Failed to open the first cycle: ${error.message}`);
}

async function writeCycleRows(groupId: string, cycleNumber: number): Promise<{ message: string } | null> {
  const { data: members } = await supabase
    .from("group_members")
    .select("id, user_id")
    .eq("group_id", groupId)
    .eq("status", "active");

  if (!members || members.length === 0) return null;

  const rows = members.map(m => ({
    group_id: groupId,
    cycle_number: cycleNumber,
    member_id: m.id,
    user_id: m.user_id,
    status: "pending",
  }));

  const { error } = await supabase.from("group_cycle_contributions").upsert(rows, { onConflict: "group_id,cycle_number,member_id" });
  return error ?? null;
}

// Undoes a FAILED activation of a group that was forming a moment ago: nothing
// has been contributed or paid, so there is no money to undo. Removes the
// schedule and the empty first-cycle rows, clears assigned positions and puts the
// group back to forming, so the leader or admin can simply try again. If any
// contribution has already been paid in this group the rollback REFUSES (throws)
// and changes nothing: money has moved, so the state needs a person, not a reset.
export async function rollbackFailedActivation(
  groupId: string,
  // For a renewed rotation: only this rotation's cycles (fromCycle and later) are
  // touched, never an earlier rotation's, and the group's cycle counter returns to
  // where it was (the last cycle of the previous rotation).
  opts: { fromCycle?: number; previousCurrentCycle?: number | null } = {},
): Promise<void> {
  const fromCycle = opts.fromCycle ?? 1;
  const { count: paid } = await supabase.from("group_cycle_contributions").select("id", { count: "exact", head: true }).eq("group_id", groupId).gte("cycle_number", fromCycle).not("transaction_id", "is", null);
  if ((paid ?? 0) > 0) throw new Error("A contribution was already paid in this group, so the failed activation cannot be rolled back automatically");
  await supabase.from("group_cycle_contributions").delete().eq("group_id", groupId).gte("cycle_number", fromCycle).is("transaction_id", null);
  await supabase.from("group_cycles").delete().eq("group_id", groupId).gte("cycle_number", fromCycle);
  await supabase.from("group_members").update({ payout_position: null, payout_collected: false, payout_collected_at: null, position_assigned_at: null, position_assigned_by: null }).eq("group_id", groupId);
  await supabase.from("groups").update({ status: "forming", cycle_started_at: null, current_cycle: opts.previousCurrentCycle ?? null }).eq("id", groupId).eq("status", "active");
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
// `opts.groupIds` limits the run to those groups (used by the Developer Edition to play one
// simulated group without scanning every group). Called with no argument, as the scheduler
// does, it covers every active group exactly as before, now a page at a time: the old
// single select stopped at 1,000 rows, so past 1,000 active groups the rest were never checked.
export async function runMissedContributionDetection(opts: { groupIds?: string[] } = {}): Promise<{ success: boolean; errors: string[] }> {
  const errors: string[] = [];
  const now = new Date();

  const activeGroups = await readAll<{ id: string; name: string; current_cycle: number | null; total_contributions_missed: number | null }>((from, to) => {
    let q = supabase.from("groups").select("id, name, current_cycle, total_contributions_missed").eq("status", "active").order("id").range(from, to);
    if (opts.groupIds) q = q.in("id", opts.groupIds);
    return q;
  });

  for (const group of activeGroups ?? []) {
    try {
      const currentCycle = group.current_cycle ?? 1;

      const { data: cycleRow } = await supabase
        .from("group_cycles")
        .select("id, grace_ends_at, due_date")
        .eq("group_id", group.id)
        .eq("cycle_number", currentCycle)
        .maybeSingle();

      if (!cycleRow || isWithinGracePeriod(cycleRow.grace_ends_at, now)) continue; // still within grace — nothing to do yet

      const { data: pendingRows } = await supabase
        .from("group_cycle_contributions")
        .select("id, member_id, user_id, transaction_id")
        .eq("group_id", group.id)
        .eq("cycle_number", currentCycle)
        .eq("status", "pending");

      let newlyMissedCount = 0;

      for (const row of pendingRows ?? []) {
        // A 'pending' row that carries a transaction_id is not necessarily unpaid: the contribution route claims the
        // row with its transaction BEFORE moving money and writes the paid status AFTER, so a failed write there leaves
        // a PAID member showing 'pending'. Marking that member missed (and, after two cycles, removing them and
        // charging the Emergency Fund) would punish someone who paid. So look at the claimed transaction first.
        if (row.transaction_id) {
          const { data: claimTx } = await supabase
            .from("transactions")
            .select("id, status, updated_at")
            .eq("id", row.transaction_id)
            .maybeSingle();
          if (claimTx?.status === "success") {
            // Money was taken: record it as paid instead of missed (the status the route would have written).
            // Idempotent (conditional on the row still being pending) and now checked: if it cannot be written the row stays pending-with-a-successful-
            // claim, which this job repairs again next run, and the failure is reported. It is never marked missed instead.
            const repaired = await runChecked(() => supabase.from("group_cycle_contributions").update({
              status: classifyContributionTiming({ dueDate: cycleRow.due_date ?? null, wasMissed: false, now: new Date(claimTx.updated_at as string) }),
              paid_at: claimTx.updated_at, updated_at: now.toISOString(),
            }).eq("id", row.id).eq("status", "pending"));
            if (!repaired.ok) reportBookkeepingFailure({ operation: "missed_detection.record_paid", moneyMoved: true, next: "retry_next_run", entityType: "group_cycle_contributions", entityId: row.id, transactionId: row.transaction_id, detail: repaired.error ?? "unknown" });
            continue;
          }
          if (claimTx && (claimTx.status === "pending" || claimTx.status === "processing")) continue; // payment in flight: not a miss
          // failed, or the transaction is gone: nothing was taken. Release the stale claim, then treat it as unpaid.
          // Releasing a dead claim is conditional on it still being that claim, so repeating it is safe. If it cannot be released the row is NOT
          // marked missed this run (the state is uncertain): it is looked at again next run.
          const released = await runChecked(() => supabase.from("group_cycle_contributions").update({ transaction_id: null, updated_at: now.toISOString() })
            .eq("id", row.id).eq("transaction_id", row.transaction_id));
          if (!released.ok) {
            reportBookkeepingFailure({ operation: "missed_detection.release_dead_claim", moneyMoved: false, next: "retry_next_run", entityType: "group_cycle_contributions", entityId: row.id, transactionId: row.transaction_id, detail: released.error ?? "unknown" });
            continue;
          }
        }

        // Wave 8 (founder): no miss is recorded for a member locked out by account recovery; the row stays pending, so no counter, removal or Emergency Fund claim follows. Unknown = do not record this run.
        try {
          if (await protectedByLockout(row.user_id, cycleRow.grace_ends_at, now)) continue;
        } catch (err) {
          reportBookkeepingFailure({ operation: "missed_detection.lockout_check", moneyMoved: false, next: "retry_next_run", entityType: "group_cycle_contributions", entityId: row.id, detail: (err as Error).message });
          continue;
        }

        // Atomic claim: the WHERE status='pending' makes this conditional
        // UPDATE itself the authoritative concurrency guard -- only the
        // caller whose UPDATE actually affects a row (confirmed via the
        // returned row from .select()) may run the downstream side effects
        // below. A second worker racing the same row gets zero rows back
        // and skips entirely, rather than both proceeding on a stale
        // in-memory read of "it's still pending".
        const { data: claimed, error: claimError } = await supabase
          .from("group_cycle_contributions")
          .update({ status: "missed", updated_at: now.toISOString() })
          .eq("id", row.id)
          .eq("status", "pending")
          .select("id");

        // A FAILED claim is not "another worker already claimed this row" (that is a successful query returning zero rows). The row is still pending
        // (a failed statement changes nothing), so it is simply looked at again next run; the failure is reported instead of being mistaken for a race.
        if (claimError) {
          reportBookkeepingFailure({ operation: "missed_detection.claim_missed", moneyMoved: false, next: "retry_next_run", entityType: "group_cycle_contributions", entityId: row.id, detail: claimError.message });
          continue;
        }
        if (!claimed || claimed.length === 0) continue; // another worker already claimed this row

        const { data: member } = await supabase
          .from("group_members")
          .select("consecutive_missed_cycles, total_contributions_missed")
          .eq("id", row.member_id)
          .single();

        const newMissCount = (member?.consecutive_missed_cycles ?? 0) + 1;
        // The row is already 'missed' and will not be claimed again, so a lost counter write would silently leave this miss out of the streak the
        // removal rule counts. The values are absolute (safe to repeat); a persistent failure is reported for reconciliation. The rule itself is unchanged.
        const counters = await runChecked(() => supabase
          .from("group_members")
          .update({
            consecutive_missed_cycles: newMissCount,
            consecutive_on_time: 0,
            total_contributions_missed: (member?.total_contributions_missed ?? 0) + 1,
          })
          .eq("id", row.member_id));
        if (!counters.ok) reportBookkeepingFailure({ operation: "missed_detection.member_counters", moneyMoved: false, next: "needs_reconciliation", entityType: "group_members", entityId: row.member_id, detail: `row ${row.id} is missed but the member counters were not updated: ${counters.error}` });

        newlyMissedCount++;

        await emitEvent({
          eventType: "contribution_missed",
          aggregateId: row.user_id,
          aggregateType: "user",
          payload: { groupId: group.id, groupName: group.name, cycle: currentCycle },
          source: "groupCycles",
        });

        // GS-34 — recovery encouragement (Notification Roadmap Phase 1.9).
        // Fires only on the FIRST miss (newMissCount === 1) — a member at
        // CONSECUTIVE_MISSES_BEFORE_REMOVAL is being removed in this same
        // loop iteration below, so encouraging them to "catch up" at that
        // point would be actively misleading. This is the one real moment
        // where "you still have a chance" is both true and meaningful.
        if (newMissCount === 1) {
          await emitEvent({
            eventType: "contribution_recovery_encouragement",
            aggregateId: row.user_id,
            aggregateType: "user",
            payload: { groupId: group.id, groupName: group.name },
            source: "groupCycles",
          }).catch(err => console.error("[EVENTS] contribution_recovery_encouragement failed:", (err as Error).message));
        }

        // Immediate Trust Engine recalculation (Item 5) — a miss shouldn't
        // sit stale until the nightly batch; the nightly run stays as a
        // reconciliation pass on top of this.
        triggerGroupHealth(group.id).catch(err => {
          console.error("[GROUP_HEALTH] missed-contribution trigger failed:", (err as Error).message);
        });
        triggerGroupBehavior(row.user_id).catch(err => {
          console.error("[GROUP_BEHAVIOR] missed-contribution trigger failed:", (err as Error).message);
        });

        // Stage 3B: removal reads the shared resolver only when its OWN switch is on (default OFF). Evidence: the trailing run of unrecovered PERSONAL defaults (a recovered or exempt miss breaks it). Any failure/unknown keeps the counter.
        let removalCount = newMissCount;
        {
          const k = memberKey(group.id, row.user_id);
          const eff = await effectiveCountersFor("removal", { groupId: group.id, userId: row.user_id }, new Map([[k, { made: 0, missed: (member?.total_contributions_missed ?? 0) + 1, consecutiveMissed: newMissCount }]]));
          const e = eff?.get(k); if (e && e.source === "evidence") removalCount = e.consecutiveMissed;
        }
        if (removalCount >= CONSECUTIVE_MISSES_BEFORE_REMOVAL) {
          await removeDefaultingMember({
            groupId: group.id,
            memberId: row.member_id,
            reason: `${CONSECUTIVE_MISSES_BEFORE_REMOVAL} consecutive missed contributions`,
          });
        }
      }

      if (newlyMissedCount > 0) {
        const groupCounter = await runChecked(() => supabase
          .from("groups")
          .update({ total_contributions_missed: (group.total_contributions_missed ?? 0) + newlyMissedCount })
          .eq("id", group.id));
        if (!groupCounter.ok) reportBookkeepingFailure({ operation: "missed_detection.group_counter", moneyMoved: false, next: "needs_reconciliation", entityType: "groups", entityId: group.id, detail: groupCounter.error ?? "unknown" });
      }
    } catch (err) {
      errors.push(`${group.id}: ${(err as Error).message}`);
    }
  }

  // Stage 3B Task 7: new DATED evidence may have arrived - a reason to LOOK at readiness (never to activate by itself). Does nothing unless INTELLIGENCE_AUTO_ACTIVATION is on; never throws; not awaited by the job result.
  runInBackground("intelligence_activation.on_evidence_event", () => onEvidenceEvent("missed_contribution_detection_run"));   // tracked background work (drained on shutdown, failures logged); a no-op unless the mechanism switch is on

  return { success: errors.length === 0, errors };
}

// ── Reminders ──────────────────────────────────────────────────────────────────
// GS-35/36/37/27. All four are pure date-window queries against the
// schedule this pass built — no new detection logic, just reading
// group_cycles/group_cycle_contributions. Each fires on exactly one
// calendar day per cycle (matched by day-offset, via groupCalendar.ts's
// WAT-anchored isSameCalendarDayOffset, not a range), so a daily job run
// never re-sends the same reminder twice.
export async function runGroupReminders(): Promise<{ success: boolean; errors: string[] }> {
  const errors: string[] = [];
  const now = new Date();

  const { data: activeGroups } = await supabase
    .from("groups")
    .select("id, name, current_cycle, contribution_amount")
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
        // GS-26 (cycle 1) / GS-35 (later cycles) — due soon, 2 days before
        // due_date. Same job, same trigger point — cycle 1 is framed as
        // "the group is starting" rather than an ongoing "due soon" nudge,
        // per the Canonical Registry's own distinct copy for GS-26.
        if (isSameCalendarDayOffset(dueDate, now, 2)) {
          await emitEvent({
            eventType: "contribution_due",
            aggregateId: row.user_id,
            aggregateType: "user",
            payload: {
              groupId: group.id, groupName: group.name, cycle: currentCycle,
              reminderType: currentCycle === 1 ? "group_starting" : "due_soon",
              amount: group.contribution_amount, date: cycleRow.due_date,
            },
            source: "groupCycles",
          });

          // MM-14 (Notification Roadmap Phase 2.2) — proactive low-balance
          // warning, fired alongside the "due soon" reminder above only when
          // the member's real wallet balance can't currently cover this
          // cycle's known contribution amount. Same trigger point, no
          // separate detection job: the amount/date are already computed
          // here for GS-26/35.
          const account = await getUserAccount(row.user_id);
          if (account && account.balance < group.contribution_amount) {
            await emitEvent({
              eventType: "low_balance_warning",
              aggregateId: row.user_id,
              aggregateType: "user",
              payload: { groupId: group.id, groupName: group.name, cycle: currentCycle, balance: account.balance, amount: group.contribution_amount, date: cycleRow.due_date },
              source: "groupCycles",
            });
          }
        }
        // GS-37 — grace-period notice, the day after due_date.
        if (isSameCalendarDayOffset(dueDate, now, -1)) {
          await emitEvent({
            eventType: "contribution_due",
            aggregateId: row.user_id,
            aggregateType: "user",
            payload: { groupId: group.id, groupName: group.name, cycle: currentCycle, reminderType: "grace_period", date: cycleRow.due_date },
            source: "groupCycles",
          });
        }
        // GS-36 — overdue nudge, partway through the grace period.
        if (isSameCalendarDayOffset(dueDate, now, -OVERDUE_NUDGE_OFFSET_DAYS)) {
          await emitEvent({
            eventType: "contribution_due",
            aggregateId: row.user_id,
            aggregateType: "user",
            payload: { groupId: group.id, groupName: group.name, cycle: currentCycle, reminderType: "overdue_nudge", date: cycleRow.due_date },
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
