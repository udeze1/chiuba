import { isWithinGracePeriod } from "./groupCalendar";

// "Have I paid this cycle?" for ONE member, decided from dates and that member's own contribution row.
// PURE: no database, no clock of its own (the caller passes `now`), no side effects. DISPLAY ONLY: this never
// decides whether money may move; POST /groups/contribute's duplicate-payment protection stays the real safeguard.
//
// due_date and grace_ends_at are timestamptz columns, i.e. exact instants, so comparing them to `now` does not
// depend on any time zone (Lagos is UTC+1; "9 am Lagos" is simply a different instant than "9 am UTC").
//
// Words:
//   paid         the member's row is paid_early / paid_on_time / paid_late / recovered
//   processing   a payment attempt has claimed the row and has not failed (it is in flight, or settling)
//   due          before the due date, unpaid
//   grace        at or after the due date but before grace_ends_at, unpaid (the app words this as "Due")
//   overdue      at or after grace_ends_at, unpaid, OR the row is marked missed. Still payable.
//   not_started  no open cycle to pay into (group not active, or no schedule row for the current cycle)

export type MemberCycleStatus = "paid" | "processing" | "due" | "grace" | "overdue" | "not_started";

const PAID_ROW_STATUSES = ["paid_early", "paid_on_time", "paid_late", "recovered"];

export interface MemberCycleStatusInput {
  /** False when the group is not active. */
  groupActive: boolean;
  /** The current cycle's dates; null when there is no schedule row for it. */
  dueDate: Date | string | null;
  graceEndsAt: Date | string | null;
  /** The caller's own group_cycle_contributions row for the current cycle; null when there is none (the member can still pay). */
  row: { status: string; transaction_id: string | null } | null;
  /** True when the row's claiming transaction has FAILED (a dead attempt's claim, released on the member's next try): it does not count as in flight. */
  claimTransactionFailed?: boolean;
  now?: Date;
}

const validDate = (d: Date | string | null): Date | null => {
  if (d === null || d === undefined) return null;
  const t = new Date(d);
  return Number.isNaN(t.getTime()) ? null : t;
};

export function computeMemberCycleStatus(input: MemberCycleStatusInput): MemberCycleStatus {
  const { groupActive, row, claimTransactionFailed = false, now = new Date() } = input;
  const due = validDate(input.dueDate);
  const graceEnds = validDate(input.graceEndsAt);

  if (!groupActive || !due || !graceEnds) return "not_started";

  if (row && PAID_ROW_STATUSES.includes(row.status)) return "paid";

  // A claim that has not failed means another attempt is in flight (or the payment landed and the row's status write is still catching up).
  if (row && row.transaction_id && !claimTransactionFailed) return "processing";

  if (row && row.status === "missed") return "overdue";

  // isWithinGracePeriod is `graceEndsAt > now`, so at the exact grace end the cycle counts as overdue.
  if (!isWithinGracePeriod(graceEnds, now)) return "overdue";
  if (now < due) return "due";
  return "grace";
}
