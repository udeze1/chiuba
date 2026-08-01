// ── Group Savings — Calendar (date interpretation layer) ──────────────────────
// group_cycles remains the only source of truth for Group Savings dates —
// due_date and grace_ends_at are computed once, at activation, by
// groupCycles.ts's generateCycleSchedule and never recomputed. This module
// does not generate or store any date; it centralizes the "what does this
// stored date mean right now" logic that used to be reimplemented
// independently in three places (groupCycles.ts's missed-detection and
// reminder jobs, payoutEngine.ts's automatic-payout job, and routes/
// groups.ts's /contribute handler) — see the Group Savings Scheduling
// Architecture audit (2026-07-30) for the full finding.
//
// Two different kinds of comparison live here, and they're handled
// differently on purpose:
//
// 1. Instant comparisons (isWithinGracePeriod, isOverdue, overdueByMs) — a
//    grace_ends_at is a precise timestamp, so "has this passed" is the same
//    answer in every timezone. No anchoring needed.
// 2. Calendar-day comparisons (isSameCalendarDayOffset, and everything built
//    on it) — "is today the day to send this reminder" depends on which
//    timezone's midnight you're measuring against. These are explicitly
//    anchored to Africa/Lagos (WAT) rather than the server process's local
//    timezone, the same fix already applied to birthdayTracking.ts for the
//    identical bug class: a server running outside WAT would otherwise
//    silently shift a reminder, or an early/late contribution
//    classification, by a day right at the WAT midnight boundary. WAT has no
//    DST, so this anchoring is also strictly safer than local-time
//    arithmetic on any server whose own zone does observe DST.

export const GROUP_CALENDAR_TIMEZONE = "Africa/Lagos";

// Grace period after a due date before a contribution is considered missed.
// A documented, tunable constant — same treatment as CBN_LIMITS in rules.ts.
export const GRACE_PERIOD_DAYS = 3;

// How many consecutive missed cycles (after the grace period) trigger
// automatic removal via removeDefaultingMember() — see
// docs/GROUP_MANAGEMENT_MODEL.md §2's decided flow.
export const CONSECUTIVE_MISSES_BEFORE_REMOVAL = 2;

// GS-36's overdue nudge fires partway through the grace period.
export const OVERDUE_NUDGE_OFFSET_DAYS = Math.ceil(GRACE_PERIOD_DAYS / 2);

const ONE_DAY_MS = 24 * 60 * 60 * 1000;

// "YYYY-MM-DD" anchored to Africa/Lagos, not the server process's local
// timezone — en-CA gives that format directly (birthdayTracking.ts's own
// established fix for the same class of bug).
function lagosDateString(date: Date): string {
  return date.toLocaleDateString("en-CA", { timeZone: GROUP_CALENDAR_TIMEZONE });
}

// Milliseconds since epoch for UTC-midnight of `date`'s Africa/Lagos
// calendar day — a pure day-granularity value, safe to compare/subtract
// without any time-of-day or timezone noise.
function lagosDayOnly(date: Date): number {
  const [year, month, day] = lagosDateString(date).split("-").map(Number);
  return Date.UTC(year, month - 1, day);
}

// True when `target`'s Africa/Lagos calendar day is exactly `daysOffset`
// days from `now`'s Africa/Lagos calendar day (0 = same day, -1 = target was
// yesterday, 3 = target is 3 days from now, etc). Each daily reminder job
// run matches on exactly one offset, so a reminder fires on exactly one
// calendar day per cycle, never twice.
export function isSameCalendarDayOffset(target: Date | string, now: Date, daysOffset: number): boolean {
  return lagosDayOnly(new Date(target)) === lagosDayOnly(now) + daysOffset * ONE_DAY_MS;
}

// True while `now` is still within the grace period after `graceEndsAt` —
// i.e. the cycle should not yet be treated as missed/overdue/payable. Also
// doubles as "is this still within the contribution window" — the window a
// contribution is expected in runs from cycle open through grace_ends_at.
export function isWithinGracePeriod(graceEndsAt: Date | string, now: Date = new Date()): boolean {
  return new Date(graceEndsAt) > now;
}

// The inverse of isWithinGracePeriod — true once grace_ends_at has passed.
export function isOverdue(graceEndsAt: Date | string, now: Date = new Date()): boolean {
  return !isWithinGracePeriod(graceEndsAt, now);
}

// Milliseconds past grace_ends_at that `now` is. Zero or negative while
// still within grace.
export function overdueByMs(graceEndsAt: Date | string, now: Date = new Date()): number {
  return now.getTime() - new Date(graceEndsAt).getTime();
}

// True once `now` is more than `thresholdMs` past grace_ends_at — used by
// GS-38 (payout_delayed) to distinguish "not yet due" from "stuck".
export function isOverdueByMoreThan(graceEndsAt: Date | string, thresholdMs: number, now: Date = new Date()): boolean {
  return overdueByMs(graceEndsAt, now) > thresholdMs;
}

export type ContributionTiming = "paid_early" | "paid_on_time" | "paid_late" | "recovered";

// Classifies a contribution against its cycle's due_date — the same
// early/on-time/late/recovered decision routes/groups.ts's /contribute
// handler makes at payment time. `wasMissed` reflects whether this member's
// contribution row for this cycle had already been marked 'missed' by the
// nightly detection job before this payment arrived.
export function classifyContributionTiming(params: {
  dueDate: Date | string | null;
  wasMissed: boolean;
  now?: Date;
}): ContributionTiming {
  const { dueDate, wasMissed, now = new Date() } = params;

  // No schedule row (pre-existing groups activated before this schedule
  // existed) — never invent a due date after the fact, default to on-time.
  if (!dueDate) return "paid_on_time";
  if (wasMissed) return "recovered";

  const due = new Date(dueDate);
  if (now < due) return "paid_early";
  if (isSameCalendarDayOffset(due, now, 0)) return "paid_on_time";
  return "paid_late";
}
