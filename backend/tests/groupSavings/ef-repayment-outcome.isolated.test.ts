import { describe, it, expect, vi, beforeEach } from "vitest";

// Emergency Fund voluntary repayment: a thrown ledger call is judged by the ledger, never by the error (design doc §16). ISOLATED: the REAL
// voluntarilyRepayDebt over the in-memory database; the ledger function is a stand-in that, like the real one, moves the money AND reduces the
// debt in one step, and can be told to throw before or after it commits.

vi.mock("../../src/lib/supabase", async () => ({ supabase: (await import("../helpers/fakeMoney")).fakeSupabase }));
const outcomes = vi.hoisted(() => ({ calls: [] as any[] }));
vi.mock("../../src/lib/outcomes", () => ({ recordOutcome: async (p: any) => { outcomes.calls.push(p); } }));
vi.mock("../../src/lib/events", () => ({ emitEvent: async () => ({ id: "evt" }) }));
vi.mock("../../src/lib/ledger", async () => {
  const fm = await import("../helpers/fakeMoney");
  return {
    ...fm.fakeLedger,
    processVoluntaryDebtRepayment: async (p: any) => {
      if ((fm.faults.ledger["voluntary"] ?? 0) > 0) { fm.faults.ledger["voluntary"]--; const e: any = new Error("injected voluntary failure"); if (fm.faults.ledgerDbCode) e.dbCode = fm.faults.ledgerDbCode; throw e; }
      const debt = (fm.db as any).group_emergency_fund_debts.find((d: any) => d.id === p.debtId);
      const applied = Math.min(p.amount, debt.remaining_amount);
      const d = await fm.post("debit", { accountId: p.memberAccountId, transactionId: p.transactionId, amount: applied });
      const c = await fm.post("credit", { accountId: p.efAccountId, transactionId: p.transactionId, amount: applied });
      debt.remaining_amount -= applied; debt.status = debt.remaining_amount === 0 ? "repaid" : "partially_repaid";
      if ((fm.faults.ledger["voluntaryAfterCommit"] ?? 0) > 0) { fm.faults.ledger["voluntaryAfterCommit"]--; throw new Error("answer lost"); }
      return { memberBalanceBefore: d.balanceBefore, memberBalanceAfter: d.balanceAfter, efBalanceBefore: c.balanceBefore, efBalanceAfter: c.balanceAfter, appliedAmount: applied, debtRemainingAfter: debt.remaining_amount, debtStatusAfter: debt.status };
    },
  };
});
vi.mock("../../src/lib/rules", () => ({ enforceRules: async () => ({ allowed: true }) }));
vi.mock("../../src/lib/trust", () => ({ triggerTrust: async () => undefined, scoreToBand: () => "known" }));
vi.mock("../../src/lib/groupBehavior", () => ({ triggerGroupBehavior: async () => undefined }));
vi.mock("../../src/lib/groupHealth", () => ({ triggerGroupHealth: async () => undefined }));
vi.mock("../../src/lib/signals", () => ({ emitSignal: async () => undefined, RULES: new Proxy({}, { get: (_t, k) => String(k) }) }));

import { voluntarilyRepayDebt } from "../../src/lib/emergencyFundDebt";
import { reconcileUnresolvedGroupMoney } from "../../src/lib/groupMoneyReconciliation";
import { db, resetAll, faults } from "../helpers/fakeMoney";

const T = (n: string): any[] => ((db as any)[n] ??= []);
const debt = () => T("group_emergency_fund_debts")[0];
const repayTxs = () => T("transactions").filter(t => t.transaction_type === "emergency_fund_repayment");
const ledgerOf = (id: string) => T("ledger_entries").filter(e => e.transaction_id === id);
const repay = (key = `k-${Math.random()}`) => voluntarilyRepayDebt({ userId: "u1", debtId: "d1", amount: 300, idempotencyKey: key });

beforeEach(() => {
  resetAll(); outcomes.calls.length = 0;
  for (const t of ["group_emergency_fund_debts", "accounts", "transactions", "ledger_entries"]) (db as any)[t] = [];
  T("accounts").push(
    { id: "wallet", owner_id: "u1", owner_type: "user", account_type: "user_main", account_status: "active", balance: 5000, account_number: "1" },
    { id: "ef", owner_id: "g1", owner_type: "group", account_type: "group_emergency_fund", account_status: "active", balance: 0, account_number: "2" },
    { id: "pool", owner_id: "g1", owner_type: "group", account_type: "group_pool", account_status: "active", balance: 0, account_number: "3" },
  );
  T("group_emergency_fund_debts").push({ id: "d1", group_id: "g1", user_id: "u1", status: "outstanding", remaining_amount: 1000, disbursement_transaction_id: "dtx" });
  T("transactions").push({ id: "dtx", transaction_type: "emergency_fund_disbursement", status: "success", total_amount: 500 });
  T("ledger_entries").push(
    { id: "le-d1", transaction_id: "dtx", account_id: "ef", entry_type: "debit", amount: 500 }, { id: "le-d2", transaction_id: "dtx", account_id: "pool", entry_type: "credit", amount: 500 },
  );
  vi.spyOn(console, "error").mockImplementation(() => undefined); vi.spyOn(console, "log").mockImplementation(() => undefined);
});

describe("Emergency Fund voluntary repayment outcomes", () => {
  it("confirmed success: recorded once", async () => {
    // the disbursement above is for 500 but the debt is for 1000: make the proof consistent
    T("transactions")[0].total_amount = 500;
    const r: any = await repay();
    expect(r.ok).toBe(true); expect(r.appliedAmount).toBe(300);
    expect(repayTxs()[0].status).toBe("success"); expect(ledgerOf(repayTxs()[0].id)).toHaveLength(2); expect(debt().remaining_amount).toBe(700);
  });

  it("a LOST ANSWER after the money moved is a success: completed from the ledger, no failure, one set of entries", async () => {
    faults.ledger = { voluntaryAfterCommit: 1 };
    const r: any = await repay();
    expect(r.ok).toBe(true); expect(r.appliedAmount).toBe(300); expect(r.remainingAmount).toBe(700);
    expect(repayTxs()[0].status).toBe("success"); expect(ledgerOf(repayTxs()[0].id)).toHaveLength(2);
    expect(T("accounts").find(a => a.id === "wallet").balance).toBe(4700);
  });

  it("UNKNOWN (no entry, no database code): pending, flagged, the member is told it is being checked, nothing is repeated, a same-key retry is refused", async () => {
    faults.ledger = { voluntary: 1 };
    const r: any = await repay("same");
    expect(r).toMatchObject({ ok: false, httpStatus: 202 });
    const tx = repayTxs()[0];
    expect(tx.status).toBe("pending"); expect(tx.metadata.requiresManualReview).toBe(true);
    expect(outcomes.calls.map(c => c.status)).toContain("pending_review");
    const again: any = await repay("same");
    expect(again.ok).toBe(false); expect(again.httpStatus).toBe(409);
    expect(T("ledger_entries").filter(e => e.transaction_id === tx.id)).toHaveLength(0); expect(debt().remaining_amount).toBe(1000);
  });

  it("CONFIRMED FAILURE (the database refused): marked failed, retry allowed", async () => {
    faults.ledger = { voluntary: 1 }; faults.ledgerDbCode = "P0001";
    const r: any = await repay();
    expect(r).toMatchObject({ ok: false, httpStatus: 400 });
    expect(repayTxs()[0].status).toBe("failed"); expect((await repay()).ok).toBe(true);
  });

  it("reconciliation: success is recorded once; no entry after the lease is a failure; neither repeats a movement", async () => {
    faults.ledger = { voluntary: 1 };
    await repay("k1"); const tx = repayTxs()[0];
    const { post } = await import("../helpers/fakeMoney");
    await post("debit", { accountId: "wallet", transactionId: tx.id, amount: 300 }); await post("credit", { accountId: "ef", transactionId: tx.id, amount: 300 });
    tx.created_at = new Date(Date.now() - 20 * 60_000).toISOString();
    expect(await reconcileUnresolvedGroupMoney()).toMatchObject({ success: true, succeeded: 1 });
    expect(tx.status).toBe("success"); expect(ledgerOf(tx.id)).toHaveLength(2);
    expect(await reconcileUnresolvedGroupMoney()).toMatchObject({ examined: 0 });

    faults.ledger = { voluntary: 1 };
    await repay("k2"); const tx2 = repayTxs()[1]; tx2.created_at = new Date(Date.now() - 20 * 60_000).toISOString();
    expect(await reconcileUnresolvedGroupMoney()).toMatchObject({ success: true, failed: 1 });
    expect(tx2.status).toBe("failed"); expect(ledgerOf(tx2.id)).toHaveLength(0);
  });
});
