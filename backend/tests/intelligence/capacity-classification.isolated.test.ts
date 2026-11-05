import { describe, it, expect, vi, beforeEach } from "vitest";

// Stage 3 / Phase 5 (M-D01…D09, M-F08, M-G06; F-09, F-21, F-44, F-45): capacity reads what the money WAS, pages the whole ledger, and treats thin evidence as unknown.
// ISOLATED: fake database. Nothing here is live-database verification.
vi.mock("../../src/lib/supabase", async () => ({ supabase: (await import("../helpers/fakeMoney")).fakeSupabase }));
vi.mock("../../src/lib/groupBehavior", () => ({ triggerGroupBehavior: async () => undefined }));
vi.mock("../../src/lib/capitalIntelligence", () => ({ triggerCapitalIntelligence: async () => undefined }));
import { runCapacityPipeline, classifyFlow } from "../../src/lib/capacity";
import { computeFinancialExposure } from "../../src/lib/financialExposure";
import { db, resetAll, limits } from "../helpers/fakeMoney";

const T = (n: string): any[] => ((db as any)[n] ??= []);
const ago = (d: number) => new Date(Date.now() - d * 86400000).toISOString();
let n = 0;
function account(u: string) { T("accounts").push({ id: `acc-${u}`, owner_id: u, owner_type: "user", account_status: "active", balance: 0, created_at: ago(400) }); }
function entry(u: string, type: "credit" | "debit", amount: number, daysAgo: number, txType: string, txStatus = "success", bal = 0) {
  const tx = `tx-${++n}`; T("transactions").push({ id: tx, transaction_type: txType, status: txStatus });
  T("ledger_entries").push({ id: `le-${String(n).padStart(6, "0")}`, account_id: `acc-${u}`, entry_type: type, amount, created_at: ago(daysAgo), balance_before: bal, balance_after: bal, transaction_id: tx });
}
const cap = (u: string, w = "30_day") => T("capacity_metrics").find(r => r.user_id === u && r.window_type === w);
beforeEach(() => { n = 0; resetAll(); for (const t of ["capacity_metrics", "group_emergency_fund_debts", "group_cycle_contributions", "groups", "group_obligation_events", "group_obligation_exemptions"]) (db as any)[t] = []; });

describe("classifyFlow is conservative both ways", () => {
  it("credits: only deposits, peer transfers and resolved suspense credits are genuine inflow; unknown is excluded", () => {
    for (const t of ["deposit", "transfer", "suspense_credit"]) expect(classifyFlow("credit", { transaction_type: t }).flow).toBe("genuine_inflow");
    for (const t of ["payout", "refund", "reversal", "fee_reversal", "reward", "emergency_fund_disbursement", "mystery"]) expect(classifyFlow("credit", { transaction_type: t }).flow).toBe("excluded_inflow");
    expect(classifyFlow("credit", undefined)).toEqual({ flow: "excluded_inflow", label: "unclassified" });
  });
  it("debits: circulation (contribution, EF repayment) and reversed/failed are excluded; everything else, including unknown, counts as spending", () => {
    for (const t of ["contribution", "emergency_fund_repayment"]) expect(classifyFlow("debit", { transaction_type: t }).flow).toBe("excluded_outflow");
    expect(classifyFlow("debit", { transaction_type: "withdrawal", status: "reversed" }).flow).toBe("excluded_outflow");
    for (const t of ["withdrawal", "transfer", "bill", "airtime", "data", "fee"]) expect(classifyFlow("debit", { transaction_type: t, status: "success" }).flow).toBe("genuine_outflow");
    expect(classifyFlow("debit", undefined).flow).toBe("genuine_outflow");
  });
});

describe("a payout is not income (F-03, F-21)", () => {
  it("identical ledgers differing only in what the credit WAS no longer get identical capacity", async () => {
    for (const [u, creditType] of [["salary", "deposit"], ["payout", "payout"]] as const) {
      account(u); entry(u, "credit", 120000, 15, creditType, "success", 120000);
      for (const d of [12, 6, 2]) entry(u, "debit", 5000, d, "bill");
    }
    await runCapacityPipeline();
    const s = cap("salary"), p = cap("payout");
    expect(s.total_inflow).toBe(120000); expect(p.total_inflow).toBe(0);
    expect(p.inputs_snapshot.excluded_inflow).toEqual({ payout: { count: 1, amount: 120000 } });
    expect(s.inputs_snapshot.excluded_inflow).toEqual({});
  });
  it("contributions and EF repayments are excluded from spending; a reversed withdrawal and its reversal credit cancel out", async () => {
    account("m");
    entry("m", "credit", 50000, 20, "deposit"); entry("m", "credit", 50000, 12, "deposit"); entry("m", "credit", 50000, 4, "deposit");
    entry("m", "debit", 10000, 9, "contribution"); entry("m", "debit", 2000, 8, "emergency_fund_repayment");
    entry("m", "debit", 7000, 7, "withdrawal", "reversed"); entry("m", "credit", 7000, 7, "reversal");
    for (const d of [10, 6, 3]) entry("m", "debit", 1000, d, "airtime");
    await runCapacityPipeline();
    const r = cap("m");
    expect(r.total_inflow).toBe(150000); expect(r.total_outflow).toBe(3000);
    expect(Object.keys(r.inputs_snapshot.excluded_outflow).sort()).toEqual(["contribution", "emergency_fund_repayment", "reversed_or_failed"]);
    expect(r.inputs_snapshot.excluded_inflow).toEqual({ reversal: { count: 1, amount: 7000 } });
  });
});

describe("thin evidence is unknown, not perfect (F-09; settled decision 1)", () => {
  it("one deposit and two small debits: stability, rhythm and the score are NULL (they were 1.0, 1.0 and 0.75)", async () => {
    account("one"); entry("one", "credit", 50000, 12, "deposit", "success", 50000); entry("one", "debit", 1000, 11, "bill"); entry("one", "debit", 1000, 5, "bill");
    await runCapacityPipeline();
    const r = cap("one");
    expect(r.cashflow_stability_score).toBeNull(); expect(r.income_rhythm_score).toBeNull(); expect(r.capacity_score).toBeNull();
    expect(r.inputs_snapshot.unknown.join(" ")).toMatch(/cashflow_stability/);
    expect(r.is_cold_start).toBe(false);              // three genuine entries: still enough to report flows, not enough to claim stability
  });
  it("three regular deposits give real values", async () => {
    account("reg"); entry("reg", "credit", 60000, 20, "deposit", "success", 60000); entry("reg", "credit", 60000, 10, "deposit", "success", 60000); entry("reg", "credit", 60000, 3, "deposit", "success", 60000);
    for (const d of [15, 8, 2]) entry("reg", "debit", 5000, d, "bill", "success", 60000);
    await runCapacityPipeline();
    const r = cap("reg", "lifetime");
    expect(r.cashflow_stability_score).toBe(1); expect(r.income_rhythm_score).toBeCloseTo(1 - 1.5 / 8.5, 3); expect(r.capacity_score).not.toBeNull();
  });
});

describe("the whole ledger is read (F-45)", () => {
  it("1,500 ledger rows under a 1,000-row response cap: every row is counted", async () => {
    limits.maxRows = 1000; account("big");
    for (let i = 0; i < 1500; i++) entry("big", "credit", 100, 1 + (i % 60), "deposit");
    await runCapacityPipeline();
    const r = cap("big", "lifetime");
    expect(r.inputs_snapshot.genuine_credit_count).toBe(1500); expect(r.total_inflow).toBe(150000);
  });
});

describe("owed / committed / available (F-44)", () => {
  it("shows held, owed and committed separately, and says what is unknown", async () => {
    T("accounts").push({ id: "a", owner_id: "u", owner_type: "user", account_status: "active", balance: 10000 });
    T("group_emergency_fund_debts").push({ user_id: "u", status: "outstanding", remaining_amount: 2000 }, { user_id: "u", status: "repaid", remaining_amount: 0 });
    T("groups").push({ id: "g1", status: "active", contribution_amount: 3000 }, { id: "g2", status: "dissolved", contribution_amount: 9000 });
    T("group_cycle_contributions").push({ user_id: "u", group_id: "g1", status: "pending" }, { user_id: "u", group_id: "g2", status: "pending" });
    const v = await computeFinancialExposure("u");
    expect(v.held).toEqual({ balance: 10000, accountStatus: "active" });
    expect(v.owed).toMatchObject({ emergencyFundDebtRemaining: 2000, emergencyFundDebtCount: 1, hardDefaultCount: 0 });
    expect(v.committed).toEqual({ pendingObligations: 1, pendingAmount: 3000 });      // the dissolved group is not committed
    expect(v.available).toBe(7000);
    expect(v.unknown.join(" ")).toMatch(/scheduled payments/);
  });
  it("available is null (unknown), not the balance, when an obligation size is unknown", async () => {
    T("accounts").push({ id: "a", owner_id: "u2", owner_type: "user", account_status: "active", balance: 10000 });
    T("groups").push({ id: "gx", status: "active", contribution_amount: null });
    T("group_cycle_contributions").push({ user_id: "u2", group_id: "gx", status: "pending" });
    const v = await computeFinancialExposure("u2");
    expect(v.committed.pendingAmount).toBeNull(); expect(v.available).toBeNull();
  });
});
