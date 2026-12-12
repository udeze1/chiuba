import { describe, it, expect, vi, beforeEach } from "vitest";
import fs from "node:fs";
import path from "node:path";

// ISOLATED (OW-92 Day 70; no database, no network). The typed client for the five atomic posting functions: key builders, RPC argument names, result classification, error codes, and that
// its key patterns equal the ones in the proposed SQL (so the two cannot drift). It proves nothing about what the database does: that is atomic-posting-functions.live.test.ts (62/62, disposable).
const rpc = vi.fn();
vi.mock("../../src/lib/supabase", () => ({ supabase: { rpc: (...a: unknown[]) => rpc(...a) } }));
import { atomicKeys, ATOMIC_KEY_PATTERNS, postFeeCharge, postReversalCredit, postOperatingCredit, postFeeReversal, postSuspenseRefundOut, postReversalCreditResilient, AtomicPostingError } from "../../src/lib/atomicPosting";

const U = "11111111-2222-3333-4444-555555555555";
const ok = (outcome = "posted") => ({ data: [{ transaction_id: U, outcome, balance_after: 900 }], error: null });
beforeEach(() => rpc.mockReset());

describe("atomic posting client: keys", () => {
  it("builds the system keys and each matches its pattern", () => {
    expect(ATOMIC_KEY_PATTERNS.fee.test(atomicKeys.outwardFee(U))).toBe(true);
    expect(ATOMIC_KEY_PATTERNS.fee.test(atomicKeys.contributionFee(U))).toBe(true);
    expect(ATOMIC_KEY_PATTERNS.reversalCredit.test(atomicKeys.outwardReversal(U))).toBe(true);
    expect(ATOMIC_KEY_PATTERNS.reversalCredit.test(atomicKeys.recoveryReversal(U))).toBe(true);
    expect(ATOMIC_KEY_PATTERNS.operatingReversal.test(atomicKeys.outwardReversal(U))).toBe(true);
    expect(ATOMIC_KEY_PATTERNS.reward.test(atomicKeys.referralReward(U))).toBe(true);
    expect(ATOMIC_KEY_PATTERNS.feeReversal.test(atomicKeys.feeReversal(U))).toBe(true);
    expect(ATOMIC_KEY_PATTERNS.suspenseRefund.test(atomicKeys.suspenseRefund(U))).toBe(true);
  });
  it("refuses a non-uuid id and never matches a client-style key", () => {
    expect(() => atomicKeys.outwardFee("not-a-uuid")).toThrow();
    expect(() => atomicKeys.outwardReversal("")).toThrow();
    for (const re of Object.values(ATOMIC_KEY_PATTERNS)) expect(re.test(`${U}:some-client-key`)).toBe(false);
  });
  it("its patterns are exactly the ones in the proposed v2 SQL (and are strict uuid syntax, not any 36 characters)", () => {
    const sql = fs.readFileSync(path.resolve(__dirname, "../../../supabase/proposed/20261125100000_atomic_posting_functions_v2.sql"), "utf8");
    for (const re of Object.values(ATOMIC_KEY_PATTERNS)) expect(sql).toContain("'" + re.source + "'");
    expect(ATOMIC_KEY_PATTERNS.reversalCredit.test("outward-reversal-" + "z".repeat(36))).toBe(false);
    expect(ATOMIC_KEY_PATTERNS.reversalCredit.test("outward-reversal-" + "-".repeat(36))).toBe(false);
    expect(ATOMIC_KEY_PATTERNS.reversalCredit.test("recovery-reversal-" + U)).toBe(true);
  });
  it("both reversal key families name the same original uuid", () => {
    expect(atomicKeys.outwardReversal(U).endsWith(U)).toBe(true);
    expect(atomicKeys.recoveryReversal(U).endsWith(U)).toBe(true);
  });
});

describe("atomic posting client: nullable balance (NULL is never zero)", () => {
  const call = () => postReversalCredit({ accountId: "a", originalId: U, userId: "u", amount: 100, key: atomicKeys.outwardReversal(U), description: "r" });
  it("a posting made now carries its balance; a genuine zero balance stays 0", async () => {
    rpc.mockResolvedValueOnce({ data: [{ transaction_id: U, outcome: "posted", balance_after: 750 }], error: null });
    expect((await call()).balanceAfter).toBe(750);
    rpc.mockResolvedValueOnce({ data: [{ transaction_id: U, outcome: "posted", balance_after: 0 }], error: null });
    expect((await call()).balanceAfter).toBe(0);
    rpc.mockResolvedValueOnce({ data: [{ transaction_id: U, outcome: "resumed", balance_after: "1200.00" }], error: null });
    expect((await call()).balanceAfter).toBe(1200);
  });
  it("replay and finish return null, not 0, and are not mistaken for a zero balance", async () => {
    for (const outcome of ["replay", "finished"]) {
      rpc.mockResolvedValueOnce({ data: [{ transaction_id: U, outcome, balance_after: null }], error: null });
      const r = await call();
      expect(r.balanceAfter).toBeNull(); expect(r.balanceAfter === 0).toBe(false); expect(r.outcome).toBe(outcome);
    }
    rpc.mockResolvedValueOnce({ data: { transaction_id: U, outcome: "replay" }, error: null });   // a missing column on a replay is also null
    expect((await call()).balanceAfter).toBeNull();
  });
  it("a new posting without a balance, an unreadable balance, an empty string or a boolean are refused, never turned into 0", async () => {
    for (const bad of [{ outcome: "posted", balance_after: null }, { outcome: "resumed" }, { outcome: "posted", balance_after: "" }, { outcome: "posted", balance_after: "abc" }, { outcome: "replay", balance_after: true }, { outcome: "replay", balance_after: {} }]) {
      rpc.mockResolvedValueOnce({ data: [{ transaction_id: U, ...bad }], error: null });
      await expect(call()).rejects.toBeInstanceOf(AtomicPostingError);
    }
  });
  it("the new database refusal CG043 (second reversal of the same original) is definitive", async () => {
    rpc.mockResolvedValueOnce({ data: null, error: { code: "CG043", message: "already reversed" } });
    const e = await call().catch((x) => x);
    expect(e).toBeInstanceOf(AtomicPostingError); expect(e.atomicCode).toBe("CG043"); expect(e.dbCode).toBe("CG043");
  });
});

describe("atomic posting client: calls and classification", () => {
  it("sends the exact argument names for each function", async () => {
    rpc.mockResolvedValue(ok());
    await postFeeCharge({ payerAccountId: "a", operatingAccountId: "o", userId: "u", amount: 50, key: atomicKeys.outwardFee(U), description: "fee" });
    await postReversalCredit({ accountId: "a", originalId: U, userId: "u", amount: 100, key: atomicKeys.outwardReversal(U), description: "rev" });
    await postOperatingCredit({ type: "reward", operatingAccountId: "o", recipientAccountId: "r", userId: "u", amount: 100, key: atomicKeys.referralReward(U), description: "reward" });
    await postFeeReversal({ payerAccountId: "a", operatingAccountId: "o", userId: "admin", amount: 50, key: atomicKeys.feeReversal(U), description: "fr" });
    await postSuspenseRefundOut({ suspenseAccountId: "s", userId: "u", amount: 70, key: atomicKeys.suspenseRefund(U), description: "sr" });
    const names = rpc.mock.calls.map((c) => c[0]);
    expect(names).toEqual(["post_fee_charge", "post_reversal_credit", "post_operating_credit", "post_fee_reversal", "post_suspense_refund_out"]);
    expect(Object.keys(rpc.mock.calls[0][1])).toEqual(["p_payer_account", "p_operating_account", "p_user", "p_amount", "p_key", "p_description", "p_metadata", "p_reference"]);
    expect(Object.keys(rpc.mock.calls[1][1])).toEqual(["p_account", "p_user", "p_amount", "p_key", "p_original", "p_description", "p_metadata", "p_reference"]);
    expect(Object.keys(rpc.mock.calls[2][1])).toEqual(["p_type", "p_operating_account", "p_recipient_account", "p_user", "p_amount", "p_key", "p_description", "p_metadata", "p_reference"]);
    expect(Object.keys(rpc.mock.calls[4][1])).toEqual(["p_suspense_account", "p_user", "p_amount", "p_key", "p_description", "p_metadata", "p_reference"]);
  });
  it("returns the outcome and balance, passing unknown outcomes through unchanged", async () => {
    rpc.mockResolvedValueOnce(ok("replay"));
    expect(await postSuspenseRefundOut({ suspenseAccountId: "s", userId: "u", amount: 70, key: atomicKeys.suspenseRefund(U), description: "x" })).toEqual({ transactionId: U, outcome: "replay", balanceAfter: 900 });
    rpc.mockResolvedValueOnce(ok("something_new"));
    expect((await postSuspenseRefundOut({ suspenseAccountId: "s", userId: "u", amount: 70, key: atomicKeys.suspenseRefund(U), description: "x" })).outcome).toBe("something_new");
  });
  it("classifies a database refusal (CG040, CG041, CG042) as definitive and a lost answer as not", async () => {
    for (const code of ["CG040", "CG041", "CG042"]) {
      rpc.mockResolvedValueOnce({ data: null, error: { code, message: "refused" } });
      const e = await postFeeCharge({ payerAccountId: "a", operatingAccountId: "o", userId: "u", amount: 50, key: atomicKeys.outwardFee(U), description: "f" }).catch((x) => x);
      expect(e).toBeInstanceOf(AtomicPostingError);
      expect(e.atomicCode).toBe(code);
      expect(e.dbCode).toBe(code);
    }
    rpc.mockResolvedValueOnce({ data: null, error: { message: "fetch failed" } });
    const lost = await postFeeCharge({ payerAccountId: "a", operatingAccountId: "o", userId: "u", amount: 50, key: atomicKeys.outwardFee(U), description: "f" }).catch((x) => x);
    expect(lost.atomicCode).toBeUndefined();
    expect(lost.dbCode).toBeUndefined();
  });
  it("never reports success for an empty, malformed or balance-less answer", async () => {
    for (const bad of [{ data: [], error: null }, { data: null, error: null }, { data: [{ transaction_id: U }], error: null }, { data: [{ transaction_id: U, outcome: "posted", balance_after: "x" }], error: null }]) {
      rpc.mockResolvedValueOnce(bad);
      await expect(postReversalCredit({ accountId: "a", originalId: U, userId: "u", amount: 1, key: atomicKeys.outwardReversal(U), description: "r" })).rejects.toBeInstanceOf(AtomicPostingError);
    }
  });
  it("is imported ONLY by the writer families that have been cut over (W3 Families 1 to 3: reversal credits, fees, operating-funded and administrator writers); and (R-01, Day 106) the corrected suspense refund lifecycle lib/suspenseRefund.ts; nothing else calls it", () => {
    const src = path.resolve(__dirname, "../../src");
    const users: string[] = [];
    const walk = (d: string) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (p.endsWith(".ts") && !p.endsWith("atomicPosting.ts") && /from\s+["'][^"']*atomicPosting["']/.test(fs.readFileSync(p, "utf8"))) users.push(path.relative(src, p).replace(/\\/g, "/")); } };
    walk(src);
    expect(users.sort()).toEqual(["lib/devEdition/simulation.ts", "lib/feeReversal.ts", "lib/outwardPayments.ts", "lib/referrals.ts", "lib/strandedTransactionRecovery.ts", "lib/suspenseRefund.ts", "lib/withdrawalRelease.ts", "routes/admin.ts", "routes/groups.ts", "routes/utilities.ts", "routes/wallet.ts"]);
  });
});

describe("atomic posting client: resilient reversal credit (W3 Family 1)", () => {
  const P = () => ({ accountId: "a", originalId: U, userId: "u", amount: 100, key: atomicKeys.outwardReversal(U), description: "r", metadata: { originalTransactionId: U } });
  const posted = (outcome = "posted", bal: number | null = 100) => ({ data: [{ transaction_id: U, outcome, balance_after: bal }], error: null });
  it("posts once and reports the transaction", async () => {
    rpc.mockResolvedValueOnce(posted());
    expect(await postReversalCreditResilient(P(), { delayMs: 0 })).toEqual({ kind: "posted", transactionId: U, outcome: "posted", balanceAfter: 100 });
    expect(rpc).toHaveBeenCalledTimes(1);
  });
  it("a LOST answer (no database code) is retried with the SAME key and arguments, never a new key; the replay is reported as posted with a NULL balance", async () => {
    rpc.mockResolvedValueOnce({ data: null, error: { message: "fetch failed" } }).mockResolvedValueOnce({ data: null, error: { message: "gateway timeout" } }).mockResolvedValueOnce(posted("replay", null));
    const r = await postReversalCreditResilient(P(), { delayMs: 0 });
    expect(r).toEqual({ kind: "posted", transactionId: U, outcome: "replay", balanceAfter: null });
    expect(rpc).toHaveBeenCalledTimes(3);
    const keys = rpc.mock.calls.map((c) => (c[1] as Record<string, unknown>).p_key); expect(new Set(keys).size).toBe(1);
    expect(JSON.stringify(rpc.mock.calls[0][1])).toBe(JSON.stringify(rpc.mock.calls[2][1]));
  });
  it("a malformed answer (no usable result) is also undecided and retried with the same key", async () => {
    rpc.mockResolvedValueOnce({ data: [], error: null }).mockResolvedValueOnce(posted());
    expect((await postReversalCreditResilient(P(), { delayMs: 0 })).kind).toBe("posted"); expect(rpc).toHaveBeenCalledTimes(2);
  });
  it("CG043 means the original already has its credit: reported as already_reversed, never retried, never an error", async () => {
    rpc.mockResolvedValueOnce({ data: null, error: { code: "CG043", message: "already reversed" } });
    expect(await postReversalCreditResilient(P(), { delayMs: 0 })).toEqual({ kind: "already_reversed" }); expect(rpc).toHaveBeenCalledTimes(1);
  });
  it("every other database refusal is definitive: thrown at once, never retried (CG040, CG041, CG042, and the account guard's CG024 and CG025)", async () => {
    for (const code of ["CG040", "CG041", "CG042", "CG024", "CG025", "23505"]) {
      rpc.mockReset(); rpc.mockResolvedValue({ data: null, error: { code, message: "refused" } });
      const e = await postReversalCreditResilient(P(), { delayMs: 0 }).catch((x) => x);
      expect(e).toBeInstanceOf(AtomicPostingError); expect(e.dbCode).toBe(code); expect(rpc).toHaveBeenCalledTimes(1);
    }
  });
  it("after the attempts are exhausted the last undecided error is thrown (the caller leaves the original for the recovery job)", async () => {
    rpc.mockReset(); rpc.mockResolvedValue({ data: null, error: { message: "fetch failed" } });
    const e = await postReversalCreditResilient(P(), { attempts: 2, delayMs: 0 }).catch((x) => x);
    expect(e).toBeInstanceOf(AtomicPostingError); expect(e.dbCode).toBeUndefined(); expect(rpc).toHaveBeenCalledTimes(2);
  });
});
