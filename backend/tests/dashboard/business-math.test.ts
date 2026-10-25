import { describe, it, expect } from "vitest";
import {
  resolvePeriod, ratio, pctChange, metric, unavailable, providerCost, spendInWindow, lifetimeValue, paybackMonths,
  monthlyBurn, runwayMonths, breakEvenRevenue, lagosMonthBounds, monthKey, isPeriod,
} from "../../src/lib/businessMath";

describe("periods", () => {
  const now = new Date("2026-10-09T12:00:00Z");
  it("resolve to rolling windows with an equally long previous window", () => {
    const m = resolvePeriod("month", now);
    expect(m.days).toBe(30);
    expect(m.to).toEqual(now);
    expect(m.to.getTime() - m.from.getTime()).toBe(30 * 86_400_000);
    expect(m.from.getTime() - m.prevFrom.getTime()).toBe(30 * 86_400_000);
    expect(resolvePeriod("day", now).label).toBe("last 24 hours");
    expect(resolvePeriod("year", now).days).toBe(365);
  });
  it("only accepts the four periods", () => {
    expect(isPeriod("week")).toBe(true);
    expect(isPeriod("decade")).toBe(false);
    expect(isPeriod(undefined)).toBe(false);
  });
});

describe("ratio and change keep zero and unknown apart", () => {
  it("ratio is unknown, not zero, when the denominator is zero or missing", () => {
    expect(ratio(5, 10)).toBe(0.5);
    expect(ratio(0, 10)).toBe(0);
    expect(ratio(5, 0)).toBeNull();
    expect(ratio(null, 10)).toBeNull();
    expect(ratio(5, undefined)).toBeNull();
  });
  it("percent change needs a positive earlier value", () => {
    expect(pctChange(150, 100)).toBe(0.5);
    expect(pctChange(50, 100)).toBe(-0.5);
    expect(pctChange(10, 0)).toBeNull();
    expect(pctChange(null, 100)).toBeNull();
  });
});

describe("metric builders", () => {
  const base = { definition: "d", source: "s" };
  it("a null value is always 'unavailable', whatever status was asked for", () => {
    expect(metric("k", "L", null, "ngn", { ...base, status: "verified" }).status).toBe("unavailable");
  });
  it("a real zero is a verified zero", () => {
    const m = metric("k", "L", 0, "count", base);
    expect(m.value).toBe(0);
    expect(m.status).toBe("verified");
  });
  it("carries the previous value and the change", () => {
    const m = metric("k", "L", 120, "count", { ...base, previous: 100 });
    expect(m.previous).toBe(100);
    expect(m.changePct).toBeCloseTo(0.2);
  });
  it("unavailable() explains why", () => {
    const m = unavailable("cac", "CAC", "ngn", "Awaiting business input", base);
    expect(m).toMatchObject({ value: null, status: "unavailable", note: "Awaiting business input" });
  });
});

describe("providerCost", () => {
  const totals = { withdrawal: { success_count: 10, success_volume: 500_000 }, airtime: { success_count: 4, success_volume: 4_000 } };
  it("is count x fixed fee + volume x percent, per type", () => {
    const r = providerCost(totals, [
      { transaction_type: "withdrawal", fixed_fee: 10, percent_fee: 0.5, effective_from: "2026-01-01" },
      { transaction_type: "airtime", fixed_fee: 0, percent_fee: -2, effective_from: "2026-01-01" },
    ], new Date("2026-10-09T00:00:00Z"));
    expect(r.total).toBeCloseTo(10 * 10 + 500_000 * 0.005 + 4_000 * -0.02);   // 100 + 2500 - 80
    expect(r.total).toBeCloseTo(2520);
    expect(r.missing).toEqual([]);
  });
  it("reports types that moved money but have no rate, instead of treating them as free", () => {
    const r = providerCost(totals, [{ transaction_type: "withdrawal", fixed_fee: 10, percent_fee: 0, effective_from: "2026-01-01" }], new Date("2026-10-09T00:00:00Z"));
    expect(r.missing).toEqual(["airtime"]);
    expect(r.covered).toEqual(["withdrawal"]);
    expect(r.total).toBe(100);
  });
  it("uses the rate in force on the date, and ignores future-dated rates", () => {
    const rates = [
      { transaction_type: "withdrawal", fixed_fee: 10, percent_fee: 0, effective_from: "2026-01-01" },
      { transaction_type: "withdrawal", fixed_fee: 50, percent_fee: 0, effective_from: "2026-06-01" },
      { transaction_type: "withdrawal", fixed_fee: 999, percent_fee: 0, effective_from: "2027-01-01" },
    ];
    expect(providerCost({ withdrawal: { success_count: 1, success_volume: 0 } }, rates, new Date("2026-10-09")).total).toBe(50);
    expect(providerCost({ withdrawal: { success_count: 1, success_volume: 0 } }, rates, new Date("2026-03-01")).total).toBe(10);
  });
  it("no rates at all means no cost can be stated", () => {
    const r = providerCost(totals, [], new Date("2026-10-09"));
    expect(r.anyRates).toBe(false);
    expect(r.missing.sort()).toEqual(["airtime", "withdrawal"]);
  });
  it("ignores types with no activity", () => {
    expect(providerCost({ bill: { success_count: 0, success_volume: 0 } }, [], new Date()).missing).toEqual([]);
  });
});

describe("spendInWindow", () => {
  const row = { period_start: "2026-10-01", period_end: "2026-10-10", amount: 100_000, channel: "all" };   // 10 days
  it("counts a spend entry fully when the window contains it", () => {
    expect(spendInWindow([row], new Date("2026-09-01T00:00:00Z"), new Date("2026-11-01T00:00:00Z"))).toBeCloseTo(100_000);
  });
  it("pro-rates by days when the window cuts the entry", () => {
    expect(spendInWindow([row], new Date("2026-10-06T00:00:00Z"), new Date("2026-11-01T00:00:00Z"))).toBeCloseTo(50_000);
  });
  it("ignores entries outside the window", () => {
    expect(spendInWindow([row], new Date("2026-11-01T00:00:00Z"), new Date("2026-12-01T00:00:00Z"))).toBe(0);
  });
});

describe("unit economics", () => {
  it("LTV = monthly ARPU / monthly churn, unknown without churn", () => {
    expect(lifetimeValue(500, 0.1)).toBe(5000);
    expect(lifetimeValue(500, 0)).toBeNull();
    expect(lifetimeValue(null, 0.1)).toBeNull();
  });
  it("payback = CAC / monthly ARPU", () => {
    expect(paybackMonths(1500, 500)).toBe(3);
    expect(paybackMonths(1500, 0)).toBeNull();
    expect(paybackMonths(null, 500)).toBeNull();
  });
});

describe("company finances", () => {
  it("burn is the shortfall, zero when revenue covers expenses, unknown when an input is missing", () => {
    expect(monthlyBurn(1_000_000, 400_000)).toBe(600_000);
    expect(monthlyBurn(300_000, 400_000)).toBe(0);
    expect(monthlyBurn(null, 400_000)).toBeNull();
    expect(monthlyBurn(1_000_000, null)).toBeNull();
  });
  it("runway is cash / burn, infinite when not burning, unknown without cash", () => {
    expect(runwayMonths(6_000_000, 600_000)).toBe(10);
    expect(runwayMonths(6_000_000, 0)).toBe(Infinity);
    expect(runwayMonths(null, 600_000)).toBeNull();
    expect(runwayMonths(-5, 600_000)).toBe(0);
  });
  it("break-even revenue = opex / gross margin", () => {
    expect(breakEvenRevenue(900_000, 0.6)).toBe(1_500_000);
    expect(breakEvenRevenue(900_000, 0)).toBeNull();
    expect(breakEvenRevenue(null, 0.6)).toBeNull();
  });
});

describe("Lagos months", () => {
  it("a Lagos month starts at 23:00 UTC the evening before", () => {
    const { from, to } = lagosMonthBounds("2026-10-01");
    expect(from.toISOString()).toBe("2026-09-30T23:00:00.000Z");
    expect(to.toISOString()).toBe("2026-10-31T23:00:00.000Z");
  });
  it("month key reads the Lagos calendar", () => {
    expect(monthKey(new Date("2026-09-30T23:30:00Z"))).toBe("2026-10-01");
    expect(monthKey(new Date("2026-10-15T10:00:00Z"))).toBe("2026-10-01");
  });
});
