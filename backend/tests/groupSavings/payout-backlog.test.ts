import { describe, it, expect } from "vitest";
import { categorisePayout, payoutLedgerShape } from "../../src/lib/payoutBacklog";

// Pillar 4: the pure rules that classify a pending payout from evidence. A payout is an internal ledger movement; the ledger, never a provider answer, is the evidence of "paid".
const tx = (total: number, pool?: string) => ({ total_amount: total, metadata: pool ? { pool_account_id: pool } : {} });

describe("payoutLedgerShape: one debit on the pool and credits adding up to the payout total, or it is not a payout", () => {
  it("none, posted, partial", () => {
    expect(payoutLedgerShape(tx(1000, "P"), [])).toBe("none");
    expect(payoutLedgerShape(tx(1000, "P"), [{ account_id: "P", entry_type: "debit", amount: 1000 }, { account_id: "U", entry_type: "credit", amount: 1000 }])).toBe("posted");
    // with an Emergency Fund debt deduction the credits are split but still add up
    expect(payoutLedgerShape(tx(1000, "P"), [{ account_id: "P", entry_type: "debit", amount: 1000 }, { account_id: "U", entry_type: "credit", amount: 700 }, { account_id: "E", entry_type: "credit", amount: 300 }])).toBe("posted");
    expect(payoutLedgerShape(tx(1000, "P"), [{ account_id: "P", entry_type: "debit", amount: 1000 }])).toBe("partial");                                    // debit without its credit
    expect(payoutLedgerShape(tx(1000, "P"), [{ account_id: "X", entry_type: "debit", amount: 1000 }, { account_id: "U", entry_type: "credit", amount: 1000 }])).toBe("partial");   // debit not on the pool
    expect(payoutLedgerShape(tx(1000, "P"), [{ account_id: "P", entry_type: "debit", amount: 900 }, { account_id: "U", entry_type: "credit", amount: 900 }])).toBe("partial");     // amount differs from the payout
  });
});

describe("categorisePayout: a status is only as good as its evidence", () => {
  it("a posted ledger means the money moved, whatever the status says", () => {
    expect(categorisePayout({ shape: "posted", hasGroup: false, hasRecipient: false, completedCyclesOwed: 0, successfulPayouts: 0 })).toBe("ledger_posted_status_open");
  });
  it("an inconsistent ledger is never settled automatically", () => {
    expect(categorisePayout({ shape: "partial", hasGroup: true, hasRecipient: true, completedCyclesOwed: 1, successfulPayouts: 1 })).toBe("ledger_partial");
  });
  it("no ledger and the recipient already paid for every completed cycle owed: a superseded duplicate", () => {
    expect(categorisePayout({ shape: "none", hasGroup: true, hasRecipient: true, completedCyclesOwed: 1, successfulPayouts: 1 })).toBe("never_moved_superseded");
    expect(categorisePayout({ shape: "none", hasGroup: true, hasRecipient: true, completedCyclesOwed: 2, successfulPayouts: 3 })).toBe("never_moved_superseded");
  });
  it("no ledger and payment NOT proven: the member may still be owed, so it is never called superseded", () => {
    expect(categorisePayout({ shape: "none", hasGroup: true, hasRecipient: true, completedCyclesOwed: 2, successfulPayouts: 1 })).toBe("never_moved_unresolved");
    expect(categorisePayout({ shape: "none", hasGroup: true, hasRecipient: true, completedCyclesOwed: 0, successfulPayouts: 0 })).toBe("never_moved_unresolved");   // no completed cycle owed: not proven paid either
  });
  it("no ledger and nothing to tie it to a member or group: no evidence", () => {
    expect(categorisePayout({ shape: "none", hasGroup: false, hasRecipient: false, completedCyclesOwed: 0, successfulPayouts: 0 })).toBe("no_evidence");
    expect(categorisePayout({ shape: "none", hasGroup: true, hasRecipient: false, completedCyclesOwed: 0, successfulPayouts: 0 })).toBe("no_evidence");
  });
});
