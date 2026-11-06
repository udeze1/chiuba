import { describe, it, expect } from "vitest";
import { endDateIsInFuture, lagosDateString } from "../../src/lib/lagosDate";

// Statement dates are Africa/Lagos calendar days (UTC+1, no daylight saving). Pure: no database, no clock (the instant is always passed in).
const at = (iso: string) => new Date(iso);

describe("lagosDateString: the Lagos calendar date of an instant", () => {
  it("is the UTC date until 22:59:59.999Z and the NEXT date from 23:00:00.000Z (00:00 WAT)", () => {
    expect(lagosDateString(at("2026-11-05T22:59:59.999Z"))).toBe("2026-11-05");
    expect(lagosDateString(at("2026-11-05T23:00:00.000Z"))).toBe("2026-11-06");
  });
  it("rolls the month and the year at 23:00Z on the last UTC day", () => {
    expect(lagosDateString(at("2026-11-30T23:00:00Z"))).toBe("2026-12-01");
    expect(lagosDateString(at("2026-12-31T23:00:00Z"))).toBe("2027-01-01");
    expect(lagosDateString(at("2026-12-31T22:59:59Z"))).toBe("2026-12-31");
  });
  it("handles a leap day", () => { expect(lagosDateString(at("2028-02-28T23:30:00Z"))).toBe("2028-02-29"); expect(lagosDateString(at("2028-02-29T23:30:00Z"))).toBe("2028-03-01"); });
});

describe("endDateIsInFuture: a plain date is compared as a Lagos day", () => {
  it("from 00:00 WAT, TODAY (Lagos) is allowed - the defect refused it as 'in the future'", () => {
    const now = at("2026-11-05T23:19:00Z");                         // 00:19 WAT on 6 November
    expect(endDateIsInFuture("2026-11-06", now)).toBe(false);       // today in Lagos
    expect(endDateIsInFuture("2026-11-05", now)).toBe(false);       // yesterday in Lagos
    expect(endDateIsInFuture("2026-11-07", now)).toBe(true);        // tomorrow in Lagos
    expect(new Date("2026-11-06") > now).toBe(true);                // the OLD rule (UTC midnight vs now) wrongly said "future": this is the bug
  });
  it("just before midnight WAT, tomorrow is still in the future", () => {
    const now = at("2026-11-05T22:59:59Z");                         // 23:59:59 WAT on 5 November
    expect(endDateIsInFuture("2026-11-05", now)).toBe(false); expect(endDateIsInFuture("2026-11-06", now)).toBe(true);
  });
  it("exactly at 00:00:00 WAT the new day becomes allowed", () => {
    expect(endDateIsInFuture("2026-11-06", at("2026-11-05T23:00:00Z"))).toBe(false);
    expect(endDateIsInFuture("2026-11-06", at("2026-11-05T22:59:59.999Z"))).toBe(true);
  });
  it("month and year ends: 1 December / 1 January are today (not future) from 00:00 WAT", () => {
    expect(endDateIsInFuture("2026-12-01", at("2026-11-30T23:30:00Z"))).toBe(false); expect(endDateIsInFuture("2026-12-02", at("2026-11-30T23:30:00Z"))).toBe(true);
    expect(endDateIsInFuture("2027-01-01", at("2026-12-31T23:30:00Z"))).toBe(false); expect(endDateIsInFuture("2027-01-02", at("2026-12-31T23:30:00Z"))).toBe(true);
  });
  it("a full timestamp keeps the exact instant comparison (unchanged behaviour)", () => {
    const now = at("2026-11-05T12:00:00Z");
    expect(endDateIsInFuture("2026-11-05T12:00:01Z", now)).toBe(true); expect(endDateIsInFuture("2026-11-05T11:59:59Z", now)).toBe(false);
  });
  it("garbage is not 'future' here (the route's own validation rejects it as an invalid range first)", () => { expect(endDateIsInFuture("not-a-date", at("2026-11-05T12:00:00Z"))).toBe(false); });
});
