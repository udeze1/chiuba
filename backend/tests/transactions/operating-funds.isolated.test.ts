import { describe, it, expect, vi, beforeEach } from "vitest";

// D-MF-05: read-only operating-funds monitor. No floor is invented; the default boundary is zero.

let account: { id: string; balance: number } | null = { id: "op", balance: 1000 };
let entries: Array<{ transaction_id: string; entry_type: string; amount: number }> = [];
let txs: Array<{ id: string; transaction_type: string; total_amount?: number }> = [];
const writes: string[] = [];

vi.mock("../../src/lib/supabase", () => ({
  supabase: {
    from: (table: string) => {
      const q: any = {};
      for (const m of ["select", "eq", "gte", "limit", "in"]) q[m] = () => q;
      q.maybeSingle = async () => ({ data: table === "accounts" ? account : null, error: null });
      q.insert = () => { writes.push("insert:" + table); return q; }; q.update = () => { writes.push("update:" + table); return q; }; q.delete = () => { writes.push("delete:" + table); return q; };
      q.then = (res: (v: unknown) => void) => res({ data: table === "ledger_entries" ? entries : table === "transactions" ? txs : [], error: null });
      return q;
    },
  },
}));

import { configuredFloor, getOperatingFundsReport, runOperatingFundsCheck } from "../../src/lib/operatingFunds";

beforeEach(() => { account = { id: "op", balance: 1000 }; entries = []; txs = []; writes.length = 0; });

describe("floor", () => {
  it("is NOT invented: unset means the zero boundary, a configured number is used as given", () => {
    expect(configuredFloor(undefined)).toEqual({ floor: 0, source: "boundary_zero" });
    expect(configuredFloor("")).toEqual({ floor: 0, source: "boundary_zero" });
    expect(configuredFloor("250000")).toEqual({ floor: 250000, source: "configured" });
    expect(configuredFloor("abc")).toEqual({ floor: 0, source: "boundary_zero" });
  });
});

describe("report", () => {
  it("summarises 30-day inflow and outflow by purpose from the ledger", async () => {
    entries = [{ transaction_id: "f1", entry_type: "credit", amount: 100 }, { transaction_id: "f2", entry_type: "credit", amount: 100 }, { transaction_id: "r1", entry_type: "debit", amount: 500 }];
    txs = [{ id: "f1", transaction_type: "fee" }, { id: "f2", transaction_type: "fee" }, { id: "r1", transaction_type: "reward" }];
    const r = await getOperatingFundsReport({ env: "" });
    expect(r.last30Days.inflow).toBe(200); expect(r.last30Days.outflow).toBe(500);
    expect(r.last30Days.byPurpose.fee).toEqual({ in: 200, out: 0, count: 2 }); expect(r.last30Days.byPurpose.reward).toEqual({ in: 0, out: 500, count: 1 });
    expect(r.customerMoneyAccountTypes).toContain("user_main");
  });
});

describe("founder-readable reading", () => {
  it("an UNSET buffer is never presented as adequate liquidity, even with a healthy balance", async () => {
    account = { id: "op", balance: 5_000_000 }; const r = await getOperatingFundsReport({ env: "" });
    expect(r.bufferConfigured).toBe(false); expect(r.plain.join(" ")).toMatch(/No operating buffer has been set.*does NOT show that there is enough/);
  });
  it("a configured floor is reported as configured and a breach is stated", async () => {
    account = { id: "op", balance: 1000 }; const r = await getOperatingFundsReport({ env: "5000" });
    expect(r.bufferConfigured).toBe(true); expect(r.plain.join(" ")).toMatch(/below the configured floor of ₦5,000/); expect(r.plain.join(" ")).not.toMatch(/No operating buffer has been set/);
  });
  it("a negative balance is described as the company carrying a shortfall", async () => {
    account = { id: "op", balance: -750 }; expect((await getOperatingFundsReport({ env: "" })).plain.join(" ")).toMatch(/NEGATIVE.*shortfall is being carried by the platform/);
  });
  it("pending company-funded payments and days of cover are shown, as information and not as a buffer", async () => {
    account = { id: "op", balance: 3000 };
    entries = [{ transaction_id: "r1", entry_type: "debit", amount: 3000 }]; txs = [{ id: "r1", transaction_type: "reward", total_amount: 400 }, { id: "p1", transaction_type: "refund", total_amount: 600 }];
    const r = await getOperatingFundsReport({ env: "" });
    expect(r.pendingObligations.amount).toBe(1000); expect(r.coverDays).toBe(30);       // 3000 out over 30 days = 100 a day; 3000 / 100
    expect(r.plain.join(" ")).toMatch(/would last about 30 day/); expect(r.plain.join(" ")).toMatch(/not a buffer/);
  });
});

describe("alert", () => {
  it("is quiet while the balance is at or above the boundary", async () => { expect((await runOperatingFundsCheck({ env: "" })).success).toBe(true); });
  it("alerts when the company balance is negative and says why (default boundary)", async () => {
    account = { id: "op", balance: -4500 }; const r = await runOperatingFundsCheck({ env: "" });
    expect(r.success).toBe(false); expect(r.errors[0]).toMatch(/NEGATIVE/); expect(r.report.negative).toBe(true);
  });
  it("alerts below a configured floor", async () => {
    const r = await runOperatingFundsCheck({ env: "5000" }); expect(r.success).toBe(false); expect(r.errors[0]).toMatch(/below the configured floor/);
  });
  it("fails the check when the account cannot be read, rather than reporting a clean state", async () => {
    account = null; const r = await runOperatingFundsCheck({ env: "" }); expect(r.success).toBe(false); expect(r.errors[0]).toMatch(/not being monitored/);
  });
  it("moves nothing", async () => { await runOperatingFundsCheck({ env: "" }); expect(writes).toEqual([]); });
});
