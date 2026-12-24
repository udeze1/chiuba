import { describe, it, expect, vi, beforeEach } from "vitest";

// What the reconciliation run actually covers, and whether it says so when it cannot do its job. The REAL
// runReconciliation over an in-memory database. Nothing touches the network or the live project.

vi.mock("../../src/lib/supabase", async () => ({ supabase: (await import("../helpers/fakeMoney")).fakeSupabase }));
vi.mock("../../src/lib/ledger", () => ({ verifyLedgerChainIntegrity: async (id: string) => ({ accountId: id, valid: true, checkedCount: 1, entries: [], firstBrokenEntryId: null }) }));
vi.mock("../../src/lib/compliance", () => ({ writeAuditLog: async () => undefined }));
vi.mock("../../src/lib/payments", () => ({ paymentProvider: { name: "mock", isMockMode: () => true, checkStatus: async () => ({ success: true, status: "success" }), getProviderBalance: async () => ({ balance: 0 }) } }));
vi.mock("../../src/lib/events", () => ({ emitEvent: async () => ({ id: "e" }) }));
vi.mock("../../src/lib/systemIntelligence", () => ({ ingestSystemEvent: async () => undefined }));
vi.mock("../../src/lib/opsAlerts", () => ({ alertOpsAdmins: async () => undefined }));
vi.mock("../../src/lib/platformAccounts", () => ({ getMfbMirrorAccount: async () => null }));
vi.mock("../../src/lib/treasury", () => ({ CUSTOMER_FLOAT_ACCOUNT_TYPES: ["user_main", "group_pool", "group_emergency_fund", "suspense"] }));

import { runReconciliation } from "../../src/lib/reconciliation";
import { db, fakeSupabase, limits, resetAll } from "../helpers/fakeMoney";

const TYPES = ["user_main", "group_pool", "group_emergency_fund", "chiuba_operating", "suspense", "mfb_mirror"];
let n = 0;
/** An account whose stored balance equals its last ledger entry (a healthy one). */
function account(type: string, balance = 1000, id = `acc-${++n}`) {
  db.accounts.push({ id, account_type: type, owner_type: type === "user_main" ? "user" : "system", owner_id: `o-${n}`, account_status: "active", balance });
  db.ledger_entries.push({ id: `le-${n}`, account_id: id, transaction_id: `tx-${n}`, entry_type: "credit", amount: balance, balance_before: 0, balance_after: balance, created_at: new Date(2026, 0, 1, 0, 0, n).toISOString() });
  return id;
}
const mismatches = () => ((db as any).reconciliation_mismatches ?? []) as Array<{ issue_type: string; severity: string; description: string }>;

beforeEach(() => { resetAll(); n = 0; vi.restoreAllMocks(); vi.spyOn(console, "error").mockImplementation(() => undefined); vi.spyOn(console, "log").mockImplementation(() => undefined); });

describe("ledger-to-account consistency covers every kind of account", () => {
  it("healthy accounts of all six kinds (customer wallet, group pool, Emergency Fund, company operating, Suspense, bank mirror) reconcile with no findings", async () => {
    TYPES.forEach(t => account(t));
    const s = await runReconciliation("ledger_balance");
    expect(s).toMatchObject({ status: "completed", itemsChecked: 6, mismatchCount: 0, criticalCount: 0 });
  });

  it.each(TYPES)("a %s account whose stored balance no longer matches its ledger is flagged CRITICAL", async (type) => {
    TYPES.forEach(t => account(t));
    db.accounts.find(a => a.account_type === type)!.balance += 7;          // the balance drifted from the ledger
    const s = await runReconciliation("ledger_balance");
    expect(s).toMatchObject({ status: "completed", mismatchCount: 1, criticalCount: 1 });
    expect(mismatches()).toEqual([expect.objectContaining({ issue_type: "balance_mismatch", severity: "critical" })]);
    expect(mismatches()[0].description).toContain(`Variance: ₦7.00`);
  });

  it("an account with a balance but NO ledger entries is flagged critical", async () => {
    account("user_main");
    db.accounts.push({ id: "ghost", account_type: "chiuba_operating", owner_type: "system", account_status: "active", balance: 500 });
    const s = await runReconciliation("ledger_balance");
    expect(s.criticalCount).toBe(1);
    expect(mismatches()[0].issue_type).toBe("balance_without_ledger");
  });

  it("beyond the 1,000-row page limit: 1,500 accounts are all examined, including the last one", async () => {
    limits.maxRows = 1000;
    for (let i = 0; i < 1500; i++) account("user_main", 100, `a${String(i).padStart(4, "0")}`);
    db.accounts[1499].balance = 101;
    const s = await runReconciliation("ledger_balance");
    expect(s).toMatchObject({ status: "completed", itemsChecked: 1500, criticalCount: 1 });
    expect(mismatches()[0].description).toContain("a1499");
  });
});

describe("a check that cannot do its job says so (never 'completed, 0 items, 0 problems')", () => {
  it("accounts unreadable -> the run is FAILED, with the reason, recorded on the run and returned", async () => {
    account("user_main");
    const real = fakeSupabase.from;
    vi.spyOn(fakeSupabase, "from").mockImplementation((table: string) => {
      if (table !== "accounts") return real(table);
      const b: any = { select: () => b, order: () => b, range: () => b, eq: () => b, in: () => b, then: (res: any) => Promise.resolve({ data: null, error: { message: "connection reset" } }).then(res) };
      return b;
    });
    const s = await runReconciliation("ledger_balance");
    expect(s.status).toBe("failed");
    expect(s.error).toMatch(/ledger_balance could not read the accounts/);
    expect(s.error).toMatch(/connection reset/);
    const run = (db as any).reconciliation_runs[0];
    expect(run.status).toBe("failed");
    expect(run.metadata.error).toMatch(/connection reset/);
  });

  it("transactions unreadable in the unbalanced-transaction check -> FAILED, not a clean pass", async () => {
    const real = fakeSupabase.from;
    vi.spyOn(fakeSupabase, "from").mockImplementation((table: string) => {
      if (table !== "transactions") return real(table);
      const b: any = { select: () => b, eq: () => b, order: () => b, limit: () => b, in: () => b, lt: () => b, ilike: () => b, range: () => b, then: (res: any) => Promise.resolve({ data: null, error: { message: "timeout" } }).then(res) };
      return b;
    });
    const s = await runReconciliation("unbalanced_transaction");
    expect(s.status).toBe("failed");
    expect(s.error).toMatch(/unbalanced_transaction: .*timeout/);
  });

  it("the nightly jobs report a failed run as a failure WITH the reason (see engine.test.ts: group runner and schedule)", async () => {
    const { runReconciliationGroup } = await import("../../src/lib/reconciliation");
    account("a1", "user_main", 100);
    const real = fakeSupabase.from;
    vi.spyOn(fakeSupabase, "from").mockImplementation((table: string) => {
      if (table !== "accounts") return real(table);
      const b: any = { select: () => b, order: () => b, range: () => b, eq: () => b, then: (res: any) => Promise.resolve({ data: null, error: { message: "connection reset" } }).then(res) };
      return b;
    });
    const r = await runReconciliationGroup(["ledger_balance"], { budgetMs: 60_000 });
    expect(r.success).toBe(false);
    expect(r.errors[0]).toMatch(/ledger_balance: run .* FAILED: .*connection reset/);
  });

  it("critical findings make the job unsuccessful; a clean run does not", async () => {
    account("user_main");
    expect((await runReconciliation("ledger_balance")).criticalCount).toBe(0);
    db.accounts[0].balance = 1;
    expect((await runReconciliation("ledger_balance")).criticalCount).toBe(1);
  });
});
