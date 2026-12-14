// Statement dates are Africa/Lagos CALENDAR days (UTC+1, no daylight saving): a statement for "2026-10-01" covers 00:00:00 to 23:59:59.999 WAT on that day (see wallet.ts and the period tests).
// A plain "YYYY-MM-DD" must therefore be compared with today's LAGOS date, not with the UTC instant `new Date("YYYY-MM-DD")` (UTC midnight). Doing the latter made the hour 00:00-01:00 WAT reject a
// statement ending "today" as "in the future", because UTC was still on the previous day (found 2026-11-06 at 00:19 WAT).

const LAGOS_DATE = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Lagos", year: "numeric", month: "2-digit", day: "2-digit" });

/** The Lagos calendar date of an instant, as YYYY-MM-DD. */
export const lagosDateString = (d: Date): string => LAGOS_DATE.format(d);

/** True if `endDate` lies after today in Lagos. A plain date is compared as a Lagos calendar date; anything else keeps the exact instant comparison. */
export function endDateIsInFuture(endDate: string, now: Date = new Date()): boolean {
  if (/^\d{4}-\d{2}-\d{2}$/.test(endDate)) return endDate > lagosDateString(now);
  const end = new Date(endDate);
  return end.getTime() > now.getTime();
}
