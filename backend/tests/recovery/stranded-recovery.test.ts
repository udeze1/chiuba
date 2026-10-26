import { describe, it, expect, vi, beforeEach } from "vitest";

// The stranded-transaction recovery job (credits a customer back after a failed payment whose automatic reversal also
// failed). The same scenarios run against the CURRENT job and against the PROPOSED replacement (backend/proposed/).
//  - Legitimate recovery must work in both.
//  - Where the current job is wrong, the scenario is pinned with it.fails: it passes while the defect exists and turns red
//    the moment the file is fixed, so the pin cannot be forgotten.
// In-memory database and ledger (tests/helpers/fakeMoney.ts); nothing touches the network or any project.

vi.mock("../../src/lib/supabase", async () => ({ supabase: (await import("../helpers/fakeMoney")).fakeSupabase }));
vi.mock("../../src/lib/ledger", async () => ({ creditAccount: (await import("../helpers/fakeMoney")).fakeLedger.creditAccount }));
vi.mock("../../src/lib/events", () => ({ emitEvent: async () => ({ id: "ev-1" }) }));
vi.mock("../../src/lib/signals", () => ({ emitSignal: async () => undefined, RULES: { WITHDRAWAL_REVERSED: "withdrawal_reversed" } }));
vi.mock("../../src/lib/outcomes", () => ({ recordOutcome: async () => undefined }));

import * as current from "../../src/lib/strandedTransactionRecovery";
import * as proposed from "../../proposed/strandedTransactionRecovery.proposed";
import { db, faults, fakeLedger, fakeSupabase, resetAll } from "../helpers/fakeMoney";

type Impl = { recoverStrandedTransactions: () => Promise<any> };
const REASON = "reversal_failed_after_provider_failure";
const row = (table: string) => ((db as any)[table] ??= []) as any[];
let n = 0;

/** A customer wallet, and a payment that failed at the provider with its automatic reversal also failed. */
async function seed(o: { type?: string; amount?: number; debit?: boolean; refunded?: number; providerSuccess?: boolean; ownerMatches?: boolean; account?: boolean; accountId?: boolean } = {}) {
  const { type = "withdrawal", amount = 500, debit = true, refunded = 0, providerSuccess = false, ownerMatches = true, account = true, accountId = true } = o;
  const user = `user-${++n}`, acct = `acct-${n}`, txId = `tx-${n}`;
  if (account) row("accounts").push({ id: acct, owner_id: ownerMatches ? user : "someone-else", owner_type: "user", account_type: "user_main", balance: 10_000 });
  row("transactions").push({
    id: txId, reference: `W-${n}`, transaction_type: type, status: "failed", total_amount: amount, initiated_by: user,
    metadata: { ...(accountId ? { account_id: acct } : {}), requiresManualReview: true, manualReviewReason: REASON }, created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
  });
  if (debit && account) await fakeLedger.debitAccount({ accountId: acct, transactionId: txId, amount, referenceType: "withdrawal" });
  if (refunded > 0) {
    // the original route's reversal: its own transaction row, a credit whose reference_id is the original
    const revId = `rev-${n}`;
    row("transactions").push({ id: revId, transaction_type: "reversal", status: "success", total_amount: refunded, initiated_by: user, metadata: { originalTransactionId: txId } });
    await fakeLedger.creditAccount({ accountId: acct, transactionId: revId, amount: refunded, referenceId: txId, referenceType: "reversal" });
  }
  if (providerSuccess) row("payment_references").push({ id: `pr-${n}`, transaction_id: txId, provider: "vfd", status: "success" });
  return { user, acct, txId };
}
const balance = (acct: string) => row("accounts").find(a => a.id === acct)?.balance as number;
const refunds = (acct: string) => row("ledger_entries").filter(e => e.account_id === acct && e.entry_type === "credit" && e.reference_type === "reversal");
const status = (txId: string) => row("transactions").find(t => t.id === txId)?.status as string;

beforeEach(() => {
  resetAll(); n = 0; vi.restoreAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  vi.spyOn(console, "log").mockImplementation(() => undefined);
});

/** Registers a scenario for both implementations. `currentIsWrong` pins a known defect of the current job. */
function scenario(name: string, fn: (impl: Impl) => Promise<void>, opts: { currentIsWrong?: boolean; proposedOnly?: boolean } = {}) {
  it(`proposed: ${name}`, () => fn(proposed));
  if (opts.proposedOnly) return;
  // SHOW_DEFECTS=1 runs the pinned scenarios as ordinary tests, so the actual failure message of each defect can be read.
  const pin = process.env.SHOW_DEFECTS ? it : it.fails;
  (opts.currentIsWrong ? pin : it)(`current${opts.currentIsWrong ? " (KNOWN DEFECT)" : ""}: ${name}`, () => fn(current));
}

describe("legitimate recovery still works", () => {
  scenario("a verified debit is refunded exactly once, the original is closed, and a second run does nothing", async (impl) => {
    const { acct, txId } = await seed({ amount: 500 });
    expect(balance(acct)).toBe(9_500);
    const r1 = await impl.recoverStrandedTransactions();
    expect(balance(acct)).toBe(10_000);
    expect(refunds(acct)).toHaveLength(1);
    expect(refunds(acct)[0].amount).toBe(500);
    expect(status(txId)).toBe("reversed");
    expect(r1.recovered).toBe(1);
    await impl.recoverStrandedTransactions();
    expect(refunds(acct)).toHaveLength(1);
    expect(balance(acct)).toBe(10_000);
  });

  scenario("airtime, data and bill payments are recovered the same way", async (impl) => {
    for (const type of ["airtime", "data", "bill"]) {
      const { acct } = await seed({ type, amount: 300 });
      await impl.recoverStrandedTransactions();
      expect(balance(acct)).toBe(10_000);
    }
  });

  scenario("a lost answer from the credit (it committed, then reported failure) ends with one refund and a closed original", async (impl) => {
    const { acct, txId } = await seed({ amount: 500 });
    faults.ledger.creditAfterCommit = 1;
    await impl.recoverStrandedTransactions();
    await impl.recoverStrandedTransactions();
    expect(refunds(acct)).toHaveLength(1);
    expect(balance(acct)).toBe(10_000);
    expect(status(txId)).toBe("reversed");
  });
});

describe("the ₦500 unsupported credit and related failures", () => {
  scenario("NO debit in the ledger: nothing is credited (the live ZZORIG case: ₦500 credited for a debit that never happened)", async (impl) => {
    const { acct, txId } = await seed({ amount: 500, debit: false });
    const before = balance(acct);
    const r = await impl.recoverStrandedTransactions();
    expect(refunds(acct)).toHaveLength(0);
    expect(balance(acct)).toBe(before);
    expect(status(txId)).toBe("failed");           // left for a human, not closed
    expect(r.unverified).toBe(1);
    expect(r.success).toBe(false);                  // and it is visible, not "completed"
  }, { currentIsWrong: true });

  scenario("a refund already posted by the original route is not paid again (only the unrefunded remainder, here none)", async (impl) => {
    const { acct, txId } = await seed({ amount: 500, refunded: 500 });
    expect(balance(acct)).toBe(10_000);
    await impl.recoverStrandedTransactions();
    expect(refunds(acct)).toHaveLength(1);
    expect(balance(acct)).toBe(10_000);
    expect(status(txId)).toBe("reversed");          // closed from the ledger's evidence
  }, { currentIsWrong: true });

  scenario("a partial refund already posted: only the remainder is credited", async (impl) => {
    const { acct } = await seed({ amount: 500, refunded: 200 });
    expect(balance(acct)).toBe(9_700);
    await impl.recoverStrandedTransactions();
    expect(balance(acct)).toBe(10_000);
    expect(refunds(acct).reduce((s, e) => s + e.amount, 0)).toBe(500);
  }, { currentIsWrong: true });

  scenario("the provider recorded success for the payment: no refund (it would pay twice)", async (impl) => {
    const { acct, txId } = await seed({ amount: 500, providerSuccess: true });
    await impl.recoverStrandedTransactions();
    expect(refunds(acct)).toHaveLength(0);
    expect(status(txId)).toBe("failed");
  }, { currentIsWrong: true });

  scenario("the account is not owned by the user who initiated the payment: no refund", async (impl) => {
    const { acct } = await seed({ amount: 500, ownerMatches: false });
    await impl.recoverStrandedTransactions();
    expect(refunds(acct)).toHaveLength(0);
  }, { currentIsWrong: true });

  scenario("a transaction type this job does not own is never refunded", async (impl) => {
    const { acct } = await seed({ type: "transfer", amount: 500 });
    await impl.recoverStrandedTransactions();
    expect(refunds(acct)).toHaveLength(0);
  }, { currentIsWrong: true });

  scenario("a missing account or account id never crashes the run and credits nothing", async (impl) => {
    await seed({ account: false });
    await seed({ accountId: false });
    const r = await impl.recoverStrandedTransactions();
    expect(row("ledger_entries").filter(e => e.entry_type === "credit")).toHaveLength(0);
    expect(r.recovered).toBe(0);
  });

  scenario("ledger unreadable: nothing is credited and the row is retried (not closed, not refunded)", async (impl) => {
    const { acct, txId } = await seed({ amount: 500 });
    const real = fakeSupabase.from;
    vi.spyOn(fakeSupabase, "from").mockImplementation((t: string) => {
      if (t !== "ledger_entries") return real(t);
      const b: any = { select: () => b, eq: () => b, in: () => b, then: (res: any) => Promise.resolve({ data: null, error: { message: "timeout" } }).then(res) };
      return b;
    });
    const r = await impl.recoverStrandedTransactions();
    vi.restoreAllMocks(); vi.spyOn(console, "error").mockImplementation(() => undefined); vi.spyOn(console, "log").mockImplementation(() => undefined);
    expect(refunds(acct)).toHaveLength(0);
    expect(status(txId)).toBe("failed");
    expect(r.stillFailing).toBeGreaterThan(0);
    await impl.recoverStrandedTransactions();        // ledger readable again: now it recovers
    expect(balance(acct)).toBe(10_000);
  }, { proposedOnly: true });
});

describe("duplicate and concurrent recovery requests", () => {
  scenario("two overlapping runs produce exactly one refund", async (impl) => {
    const { acct } = await seed({ amount: 500 });
    await Promise.all([impl.recoverStrandedTransactions(), impl.recoverStrandedTransactions()]);
    expect(refunds(acct)).toHaveLength(1);
    expect(balance(acct)).toBe(10_000);
  }, { currentIsWrong: true });

  scenario("five overlapping runs produce exactly one refund", async (impl) => {
    const { acct } = await seed({ amount: 500 });
    await Promise.all([1, 2, 3, 4, 5].map(() => impl.recoverStrandedTransactions()));
    expect(refunds(acct)).toHaveLength(1);
  }, { currentIsWrong: true });

  scenario("a FRESH claim by another run is respected (no credit now); a STALE claim is taken over (one credit)", async (impl) => {
    const { acct, txId } = await seed({ amount: 500 });
    row("transactions").push({ id: "rcv-x", transaction_type: "reversal", status: "success", total_amount: 500, initiated_by: "u", idempotency_key: `recovery-reversal-${txId}`,
      metadata: { originalTransactionId: txId, creditClaimedAt: new Date().toISOString() }, updated_at: new Date().toISOString() });
    const r1 = await impl.recoverStrandedTransactions();
    expect(refunds(acct)).toHaveLength(0);
    expect(r1.inProgress).toBe(1);
    row("transactions").find(t => t.id === "rcv-x").metadata.creditClaimedAt = new Date(Date.now() - 20 * 60_000).toISOString();
    await impl.recoverStrandedTransactions();
    expect(refunds(acct)).toHaveLength(1);
    expect(balance(acct)).toBe(10_000);
  }, { proposedOnly: true });

  scenario("a stale claim whose earlier run DID post the credit is not paid a second time", async (impl) => {
    const { acct, txId } = await seed({ amount: 500 });
    row("transactions").push({ id: "rcv-y", transaction_type: "reversal", status: "success", total_amount: 500, initiated_by: "u", idempotency_key: `recovery-reversal-${txId}`,
      metadata: { originalTransactionId: txId, creditClaimedAt: new Date(Date.now() - 20 * 60_000).toISOString() }, updated_at: new Date().toISOString() });
    await fakeLedger.creditAccount({ accountId: acct, transactionId: "rcv-y", amount: 500, referenceId: txId, referenceType: "reversal" });
    await impl.recoverStrandedTransactions();
    expect(refunds(acct)).toHaveLength(1);
    expect(balance(acct)).toBe(10_000);
    expect(status(txId)).toBe("reversed");
  }, { proposedOnly: true });

  scenario("the refund posted but closing the original failed: the next run closes it without a second refund, and the failure was reported", async (impl) => {
    const { acct, txId } = await seed({ amount: 500 });
    faults.failUpdate = { table: "transactions", nth: 2, seen: 0 };   // 1st update = the claim, 2nd = closing the original
    const r1 = await impl.recoverStrandedTransactions();
    expect(refunds(acct)).toHaveLength(1);
    expect(r1.success).toBe(false);
    expect(status(txId)).toBe("failed");
    faults.failUpdate = null;
    await impl.recoverStrandedTransactions();
    expect(refunds(acct)).toHaveLength(1);
    expect(status(txId)).toBe("reversed");
    expect(balance(acct)).toBe(10_000);
  }, { proposedOnly: true });
});

describe("what the job reports", () => {
  scenario("a stuck row it could not recover makes the run unsuccessful, so the scheduler records it as failed", async (impl) => {
    await seed({ amount: 500, debit: false });
    const r = await impl.recoverStrandedTransactions();
    expect(r.success).toBe(false);
    expect(r.errors.length).toBeGreaterThan(0);
  }, { currentIsWrong: true });

  scenario("a clean run reports success", async (impl) => {
    await seed({ amount: 500 });
    const r = await impl.recoverStrandedTransactions();
    expect(r.success).toBe(true);
    expect(r.errors).toEqual([]);
  }, { currentIsWrong: true });
});
