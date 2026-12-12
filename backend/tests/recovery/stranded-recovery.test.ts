import { describe, it, expect, vi, beforeEach } from "vitest";

// The stranded-transaction recovery job (credits a customer back after a failed payment whose automatic reversal also failed).
// Regression tests for the approved fix (2026-10-27): a refund is posted only for money the ledger proves was debited and not yet
// returned, exactly once, however many runs overlap. Each "must not" case below reproduced a real defect in the previous job:
// the ₦500 credit with no debit, the second refund, the over-credit after a partial refund, credit despite provider success, wrong
// owner, wrong type, one refund per overlapping run, and a result the scheduler could not see fail.
// In-memory database and ledger (tests/helpers/fakeMoney.ts); nothing touches the network or any project.

vi.mock("../../src/lib/supabase", async () => ({ supabase: (await import("../helpers/fakeMoney")).fakeSupabase }));
vi.mock("../../src/lib/ledger", async () => ({
  creditAccount: (await import("../helpers/fakeMoney")).fakeLedger.creditAccount,
  LedgerCallError: class LedgerCallError extends Error { dbCode?: string; constructor(m: string, s?: { code?: string | null }) { super(m); if (s?.code) this.dbCode = String(s.code); } },
}));
vi.mock("../../src/lib/events", () => ({ emitEvent: async () => ({ id: "ev-1" }) }));
vi.mock("../../src/lib/signals", () => ({ emitSignal: async () => undefined, RULES: { WITHDRAWAL_REVERSED: "withdrawal_reversed" } }));
vi.mock("../../src/lib/outcomes", () => ({ recordOutcome: async () => undefined }));

import * as recovery from "../../src/lib/strandedTransactionRecovery";
import { db, faults, fakeLedger, fakeSupabase, resetAll, rpcHandlers } from "../helpers/fakeMoney";

type Impl = { recoverStrandedTransactions: () => Promise<any> };
const REASON = "reversal_failed_after_provider_failure";
const row = (table: string) => ((db as any)[table] ??= []) as any[];
let n = 0;

/** A customer wallet, and a payment that failed at the provider with its automatic reversal also failed. */
async function seed(o: { type?: string; amount?: number; debit?: boolean; refunded?: number; providerSuccess?: boolean; ownerMatches?: boolean; account?: boolean; accountId?: boolean } = {}) {
  const { type = "withdrawal", amount = 500, debit = true, refunded = 0, providerSuccess = false, ownerMatches = true, account = true, accountId = true } = o;
  // ids are UUIDs like the real ones: the atomic reversal key is built from the original transaction id and refuses anything else
  const user = `user-${++n}`, acct = `acct-${n}`, txId = `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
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
  resetAll(); n = 0; vi.restoreAllMocks();   // resetAll installs the in-memory post_reversal_credit (tests/helpers/fakeMoney.ts)
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  vi.spyOn(console, "log").mockImplementation(() => undefined);
});

function scenario(name: string, fn: (impl: Impl) => Promise<void>) {
  it(name, () => fn(recovery));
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
  });

  scenario("a refund already posted by the original route is not paid again (only the unrefunded remainder, here none)", async (impl) => {
    const { acct, txId } = await seed({ amount: 500, refunded: 500 });
    expect(balance(acct)).toBe(10_000);
    await impl.recoverStrandedTransactions();
    expect(refunds(acct)).toHaveLength(1);
    expect(balance(acct)).toBe(10_000);
    expect(status(txId)).toBe("reversed");          // closed from the ledger's evidence
  });

  scenario("a partial refund already posted: the database allows ONE reversal per original (CG043), so the remainder is NOT credited automatically: it is blocked and reported for manual review (decision B10)", async (impl) => {
    const { acct, txId } = await seed({ amount: 500, refunded: 200 });
    expect(balance(acct)).toBe(9_700);
    const r = await impl.recoverStrandedTransactions();
    expect(balance(acct)).toBe(9_700);
    expect(refunds(acct).reduce((s, e) => s + e.amount, 0)).toBe(200);
    expect(status(txId)).toBe("failed");
    expect(r.unverified).toBe(1);
    expect(r.success).toBe(false);                  // visible, not "completed"
    expect(row("transactions").find(x => x.id === txId).metadata.recoveryBlocked.reason).toMatch(/CG043/);
  });

  scenario("the provider recorded success for the payment: no refund (it would pay twice)", async (impl) => {
    const { acct, txId } = await seed({ amount: 500, providerSuccess: true });
    await impl.recoverStrandedTransactions();
    expect(refunds(acct)).toHaveLength(0);
    expect(status(txId)).toBe("failed");
  });

  scenario("the account is not owned by the user who initiated the payment: no refund", async (impl) => {
    const { acct } = await seed({ amount: 500, ownerMatches: false });
    await impl.recoverStrandedTransactions();
    expect(refunds(acct)).toHaveLength(0);
  });

  scenario("a transaction type this job does not own is never refunded", async (impl) => {
    const { acct } = await seed({ type: "transfer", amount: 500 });
    await impl.recoverStrandedTransactions();
    expect(refunds(acct)).toHaveLength(0);
  });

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
  });
});

describe("duplicate and concurrent recovery requests", () => {
  scenario("two overlapping runs produce exactly one refund", async (impl) => {
    const { acct } = await seed({ amount: 500 });
    await Promise.all([impl.recoverStrandedTransactions(), impl.recoverStrandedTransactions()]);
    expect(refunds(acct)).toHaveLength(1);
    expect(balance(acct)).toBe(10_000);
  });

  scenario("five overlapping runs produce exactly one refund", async (impl) => {
    const { acct } = await seed({ amount: 500 });
    await Promise.all([1, 2, 3, 4, 5].map(() => impl.recoverStrandedTransactions()));
    expect(refunds(acct)).toHaveLength(1);
  });

  scenario("a recovery row left by an earlier attempt WITHOUT a ledger entry is resumed by the SAME key: exactly one credit (the database function, not an application claim, is the referee)", async (impl) => {
    const { acct, txId } = await seed({ amount: 500 });
    row("transactions").push({ id: "rcv-x", transaction_type: "reversal", status: "pending", total_amount: 500, initiated_by: "u", idempotency_key: `recovery-reversal-${txId}`, metadata: { originalTransactionId: txId } });
    await impl.recoverStrandedTransactions();
    expect(refunds(acct)).toHaveLength(1);
    expect(balance(acct)).toBe(10_000);
    expect(row("transactions").filter(x => x.idempotency_key === `recovery-reversal-${txId}`)).toHaveLength(1);
  });

  scenario("an earlier attempt that DID post the credit under the recovery key is not paid a second time (replay), and the original is closed", async (impl) => {
    const { acct, txId } = await seed({ amount: 500 });
    row("transactions").push({ id: "rcv-y", transaction_type: "reversal", status: "success", total_amount: 500, initiated_by: "u", idempotency_key: `recovery-reversal-${txId}`, metadata: { originalTransactionId: txId } });
    await fakeLedger.creditAccount({ accountId: acct, transactionId: "rcv-y", amount: 500, referenceId: txId, referenceType: "reversal" });
    await impl.recoverStrandedTransactions();
    expect(refunds(acct)).toHaveLength(1);
    expect(balance(acct)).toBe(10_000);
    expect(status(txId)).toBe("reversed");
  });

  scenario("a DEFINITIVE database refusal (not CG043) is recorded for a human and never retried or swallowed", async (impl) => {
    const { acct, txId } = await seed({ amount: 500 });
    let calls = 0; rpcHandlers["post_reversal_credit"] = async () => { calls++; return { data: null, error: { code: "CG025", message: "account is closed" } }; };
    const r = await impl.recoverStrandedTransactions();
    expect(calls).toBe(1);
    expect(refunds(acct)).toHaveLength(0);
    expect(status(txId)).toBe("failed");
    expect(r.unverified).toBe(1);
    expect(row("transactions").find(x => x.id === txId).metadata.recoveryBlocked.reason).toMatch(/CG025/);
  });

  scenario("a LOST answer is retried with the SAME key: one credit, however many answers are lost", async (impl) => {
    const { acct, txId } = await seed({ amount: 500 });
    const real = rpcHandlers["post_reversal_credit"]; const keys: string[] = []; let calls = 0;
    rpcHandlers["post_reversal_credit"] = async (a: any) => { keys.push(a.p_key); calls++; const out = await real(a); return calls <= 2 ? { data: null, error: { message: "fetch failed" } } : out; };
    await impl.recoverStrandedTransactions();
    expect(calls).toBe(3);
    expect(new Set(keys)).toEqual(new Set([`recovery-reversal-${txId}`]));
    expect(refunds(acct)).toHaveLength(1);
    expect(balance(acct)).toBe(10_000);
    expect(status(txId)).toBe("reversed");
  });

  scenario("the refund posted but closing the original failed: the next run closes it without a second refund, and the failure was reported", async (impl) => {
    const { acct, txId } = await seed({ amount: 500 });
    faults.failUpdate = { table: "transactions", nth: 1, seen: 0 };   // the credit is now one database call; the 1st update is closing the original
    const r1 = await impl.recoverStrandedTransactions();
    expect(refunds(acct)).toHaveLength(1);
    expect(r1.success).toBe(false);
    expect(status(txId)).toBe("failed");
    faults.failUpdate = null;
    await impl.recoverStrandedTransactions();
    expect(refunds(acct)).toHaveLength(1);
    expect(status(txId)).toBe("reversed");
    expect(balance(acct)).toBe(10_000);
  });
});

describe("what the job reports", () => {
  scenario("a stuck row it could not recover makes the run unsuccessful, so the scheduler records it as failed", async (impl) => {
    await seed({ amount: 500, debit: false });
    const r = await impl.recoverStrandedTransactions();
    expect(r.success).toBe(false);
    expect(r.errors.length).toBeGreaterThan(0);
  });

  scenario("a clean run reports success", async (impl) => {
    await seed({ amount: 500 });
    const r = await impl.recoverStrandedTransactions();
    expect(r.success).toBe(true);
    expect(r.errors).toEqual([]);
  });
});
