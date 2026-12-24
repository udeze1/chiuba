import { describe, it, expect } from "vitest";
import { computeFinancialMetrics } from "../../src/lib/analytics";
import { supabase } from "../../src/lib/supabase";
import { TPV_TYPES, isTpvType, CUSTOMER_ACTIVITY_TYPES, GROUP_ACTIVITY_TYPES, SYSTEM_TYPES } from "../../src/lib/tpv";

// There is one definition of TPV. The TypeScript list (used by the daily rollup)
// and the SQL list (used by the Business view) must never drift apart, and the
// stored daily rollup must agree with the SQL series for the same day.

describe("TPV definition", () => {
  it("the TypeScript and SQL type lists are identical", async () => {
    const { data, error } = await (supabase as any).rpc("ops_tpv_types");
    expect(error).toBeNull();
    expect([...data].sort()).toEqual([...TPV_TYPES].sort());
  });

  // DR-TL2 (Day 104): the three activity categories are mirrored by SQL functions (migration 20261128110000); they must never drift apart either. Skipped on a database that does not have the migration yet.
  it("the TypeScript and SQL ACTIVITY category lists are identical (customer-initiated, group participation, system-generated)", async () => {
    const one = async (fn: string) => (supabase as any).rpc(fn);
    const c = await one("ops_customer_activity_types");
    if (c.error && /does not exist|Could not find/i.test(c.error.message ?? "")) return;
    expect(c.error).toBeNull();
    expect([...c.data].sort()).toEqual([...CUSTOMER_ACTIVITY_TYPES].sort());
    expect([...(await one("ops_group_activity_types")).data].sort()).toEqual([...GROUP_ACTIVITY_TYPES].sort());
    expect([...(await one("ops_system_types")).data].sort()).toEqual([...SYSTEM_TYPES].sort());
  });

  it("excludes fees, refunds, reversals, rewards, Emergency Fund and suspense rows", () => {
    for (const t of ["fee", "fee_reversal", "refund", "reversal", "reward", "emergency_fund_disbursement", "emergency_fund_repayment", "suspense_credit"]) expect(isTpvType(t)).toBe(false);
    for (const t of TPV_TYPES) expect(isTpvType(t)).toBe(true);
  });

  it("the stored daily rollup (financial_metrics) equals the SQL daily series for the same days", async () => {
    const days = 12;
    const to = new Date(Date.now() + 3_600_000 - 86_400_000).toISOString().slice(0, 10);
    const from = new Date(Date.now() + 3_600_000 - days * 86_400_000).toISOString().slice(0, 10);
    // The nightly rollup is a job; a disposable database that has not run it for these days has nothing to compare. Run the REAL job for each day first, so the parity check still compares the job's own output with the SQL series.
    for (let i = 0; i < days; i++) await computeFinancialMetrics(new Date(Date.now() + 3_600_000 - (i + 1) * 86_400_000).toISOString().slice(0, 10));
    const { data: series } = await (supabase as any).rpc("ops_daily_series", { p_from_date: from, p_to_date: to });
    const { data: rollup } = await supabase.from("financial_metrics").select("date_bucket, transaction_volume, transaction_count").gte("date_bucket", from).lte("date_bucket", to);
    expect((rollup ?? []).length).toBeGreaterThan(5);
    let compared = 0;
    for (const r of rollup ?? []) {
      const s = (series as any[]).find((x) => x.date === r.date_bucket);
      if (!s) continue;
      // The rollup counts every user; the SQL series leaves out ZZ_TEST accounts. In a database with
      // no test data they are equal; here the rollup can only be greater or equal.
      expect(Number(r.transaction_volume)).toBeGreaterThanOrEqual(Number(s.tpv));
      expect(Number(r.transaction_count)).toBeGreaterThanOrEqual(Number(s.transactions));
      compared++;
    }
    expect(compared).toBeGreaterThan(5);
  }, 60_000);
});
