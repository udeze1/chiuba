import { describe, it, expect, vi, afterEach } from "vitest";
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import os from "node:os";
import path from "node:path";

// WITHDRAWAL crash windows (the same family as F-C1). The persisted state after a process death is built exactly as the real route (wallet.ts /withdraw) leaves it: the withdrawal `pending` with its
// fee facts and settlement reserve written BEFORE the debit, a REAL ledger debit, and provider attempts as callProviderWithAttempts writes them. Then the REAL recovery (the resolver job, which now
// starts with recoverInterruptedUtilityPayments) runs against real PostgreSQL. The central rule under test: an uncertain provider outcome never causes a second debit or an uncontrolled second payout:
// `paymentProvider.transfer` must NEVER be called by recovery (asserted), refunds happen at most once, the fee at most once. Run with ~/chiuba-tools/s1live/run_live_twopin.sh. Refused anywhere else.
const LOCAL = /^http:\/\/127\.0\.0\.1/.test(process.env.SUPABASE_URL ?? "") && process.env.TWOPIN_LIVE === "1";
const d = describe.skipIf(!LOCAL);
process.env.VFD_MOCK_MODE = "true"; process.env.OTP_MOCK_MODE = "true"; process.env.NODE_ENV = "test";

import { paymentProvider } from "../../src/lib/payments";
import { createTestUser } from "../helpers/testUser";
import { creditAccount, debitAccount } from "../../src/lib/ledger";
import { getUserAccount } from "../../src/lib/groupAccounts";
import { runOutwardPaymentResolution } from "../../src/lib/outwardPayments";
import { recoverInterruptedUtilityPayments } from "../../src/lib/interruptedUtilityRecovery";
import { lockSettlementReserve } from "../../src/lib/treasury";
import { insertIdempotentTransaction } from "../../src/lib/idempotency";
import { testDb } from "../helpers/targetDb";

const PSQL = path.join(os.homedir(), "chiuba-tools", "pgsql", "bin", "psql.exe");
const sql = (q: string): string => execFileSync(PSQL, ["-h", "127.0.0.1", "-p", "5432", "-U", "postgres", "-d", testDb("twopin_rehearsal"), "-v", "ON_ERROR_STOP=1", "-At", "-c", q], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).split(String.fromCharCode(13)).join("").trim();
afterEach(() => { vi.restoreAllMocks(); });

const AMOUNT = 1000, FEE = 25;
type W = { user: string; accountId: string; txId: string; reserveId: string | null; startBalance: number };
const balance = (id: string) => Number(sql(`select balance from accounts where id='${id}'`));
const status = (id: string) => sql(`select status from transactions where id='${id}'`);
const meta = (id: string, k: string) => sql(`select coalesce(metadata->>'${k}','') from transactions where id='${id}'`);
const walletDebits = (txId: string) => Number(sql(`select count(*) from ledger_entries where transaction_id='${txId}' and entry_type='debit' and account_id in (select id from accounts where account_type='user_main')`));
const refunds = (txId: string) => Number(sql(`select count(*) from ledger_entries e join transactions t on t.id=e.transaction_id where t.transaction_type='reversal' and t.metadata->>'originalTransactionId'='${txId}' and e.entry_type='credit'`));
const feeTxs = (txId: string) => Number(sql(`select count(*) from transactions where transaction_type='fee' and metadata->>'originalTransactionId'='${txId}'`));
const reserveLocked = (id: string) => sql(`select locked from settlement_reserves where id='${id}'`);

async function crashed(o: { debited: boolean; ageMinutes?: number; attempts?: Array<{ status: string; code?: string; response?: Record<string, unknown> }>; withFeeFacts?: boolean; held?: boolean }): Promise<W> {
  const u = await createTestUser(`wd-${randomUUID().slice(0, 6)}`); const acct = (await getUserAccount(u.userId))!;
  const fund = (await insertIdempotentTransaction({ transaction_type: "deposit", total_amount: 10_000, status: "success", metadata: {} })).transaction.transactionId;
  await creditAccount({ accountId: acct.id, transactionId: fund, amount: 10_000, referenceType: "deposit" });
  const startBalance = balance(acct.id);
  const reserveId = await lockSettlementReserve({ purpose: "withdrawal_pending", amount: AMOUNT, expiresAt: new Date(Date.now() + 2 * 3600_000).toISOString() });
  const txId = randomUUID(); const withFacts = o.withFeeFacts !== false;
  const metadata = { account_id: acct.id, bank_code: "058", bank_account_number: "0123456789", beneficiary_name: "TEST", description: "Withdrawal", ...(withFacts ? { feeAmount: FEE, feeRuleId: null, narration: "Withdrawal to TEST", reserveId } : {}), ...(o.held ? { requiresManualReview: true, manualReviewReason: "risk_policy" } : {}) };
  sql(`insert into transactions (id, reference, transaction_type, status, total_amount, currency, initiated_by, metadata, created_at, updated_at) values ('${txId}', 'WDR-CRASH-${txId.slice(0, 8)}', 'withdrawal', 'pending', ${AMOUNT}, 'NGN', '${u.userId}', '${JSON.stringify(metadata)}'::jsonb, now() - interval '${o.ageMinutes ?? 0} minutes', now() - interval '${o.ageMinutes ?? 0} minutes')`);   // Day 17: age supplied AT INSERT (creation time is immutable afterwards)
  if (o.debited) await debitAccount({ accountId: acct.id, transactionId: txId, amount: AMOUNT, description: "Withdrawal", referenceType: "withdrawal", firstMovementGuard: true });
  (o.attempts ?? []).forEach((a, i) => sql(`insert into transaction_attempts (transaction_id, attempt_number, status, error_code, metadata) values ('${txId}', ${i + 1}, '${a.status}', ${a.code ? `'${a.code}'` : "null"}, ${a.response ? `'${JSON.stringify({ response: a.response })}'::jsonb` : "null"})`));
  return { user: u.userId, accountId: acct.id, txId, reserveId, startBalance };
}
const neverSend = () => vi.spyOn(paymentProvider, "transfer").mockRejectedValue(new Error("recovery must NEVER send a payment"));

d("withdrawal: every persisted state a crash can leave, and what recovery does (real database)", () => {
  it("CRASH AFTER THE DEBIT, BEFORE ANY PROVIDER ATTEMPT: marked unknown, never sent, never refunded blindly; a provider timeout keeps it unknown; its later confirmation completes it with the fee charged ONCE", async () => {
    const w = await crashed({ debited: true, ageMinutes: 30 }); const send = neverSend();
    vi.spyOn(paymentProvider, "checkStatus").mockRejectedValue(new Error("ETIMEDOUT"));
    await runOutwardPaymentResolution(); await runOutwardPaymentResolution();
    expect(meta(w.txId, "providerOutcome")).toBe("unknown"); expect(meta(w.txId, "providerOutcomeReason")).toMatch(/interrupted_after_debit.*no provider attempt/);
    expect(status(w.txId)).toBe("pending"); expect(refunds(w.txId)).toBe(0); expect(feeTxs(w.txId)).toBe(0); expect(balance(w.accountId)).toBe(w.startBalance - AMOUNT);
    // The resolver now rechecks on a back-off (2 min doubling), so after the timed-out run above the row is not due again until that time passes. Simulate the wait (do NOT change the provider answer or skip the check).
    sql(`update transactions set metadata = jsonb_set(metadata, '{providerOutcomeNextCheckAt}', to_jsonb('2000-01-01T00:00:00.000Z'::text)) where id='${w.txId}'`);
    vi.restoreAllMocks(); neverSend();
    vi.spyOn(paymentProvider, "checkStatus").mockResolvedValue({ success: true, reference: "r", providerReference: "PR-W1", status: "success", message: "paid" } as never);
    await runOutwardPaymentResolution(); await runOutwardPaymentResolution(); await runOutwardPaymentResolution();
    expect(status(w.txId)).toBe("success"); expect(walletDebits(w.txId)).toBe(1); expect(feeTxs(w.txId)).toBe(1);
    expect(balance(w.accountId)).toBe(w.startBalance - AMOUNT - FEE);                       // principal once, fee once
    expect(reserveLocked(w.reserveId!)).toBe("f");                                          // the settlement reserve was released
    expect(send).not.toHaveBeenCalled();
  });

  it("CRASH WHILE THE PROVIDER CALL WAS IN FLIGHT (attempt initiated): debited and unknown; a confirmed FAILURE refunds exactly once, releases the reserve and charges NO fee", async () => {
    const w = await crashed({ debited: true, ageMinutes: 30, attempts: [{ status: "initiated" }] }); const send = neverSend();
    vi.spyOn(paymentProvider, "checkStatus").mockResolvedValue({ success: false, reference: "r", providerReference: "", status: "failed", message: "not paid" } as never);
    await runOutwardPaymentResolution(); await runOutwardPaymentResolution();
    expect(meta(w.txId, "providerOutcomeReason")).toMatch(/without a final answer: initiated/);
    expect(status(w.txId)).toBe("reversed"); expect(refunds(w.txId)).toBe(1); expect(balance(w.accountId)).toBe(w.startBalance); expect(feeTxs(w.txId)).toBe(0);
    expect(reserveLocked(w.reserveId!)).toBe("f"); expect(walletDebits(w.txId)).toBe(1); expect(send).not.toHaveBeenCalled();
  });

  it("CRASH AFTER THE PROVIDER CONFIRMED, BEFORE success WAS RECORDED (our attempt record says completed): completed from our record without asking the provider; fee once; reserve released", async () => {
    const w = await crashed({ debited: true, ageMinutes: 30, attempts: [{ status: "completed", response: { success: true, providerReference: "PR-OK", message: "paid" } }] }); const send = neverSend();
    const check = vi.spyOn(paymentProvider, "checkStatus").mockRejectedValue(new Error("must not be needed"));
    await runOutwardPaymentResolution(); await runOutwardPaymentResolution();
    expect(status(w.txId)).toBe("success"); expect(feeTxs(w.txId)).toBe(1); expect(balance(w.accountId)).toBe(w.startBalance - AMOUNT - FEE); expect(refunds(w.txId)).toBe(0);
    expect(reserveLocked(w.reserveId!)).toBe("f"); expect(sql(`select count(*) from payment_references where transaction_id='${w.txId}' and provider_reference='PR-OK'`)).toBe("1");
    expect(check.mock.calls.some(c => String(c[0]).includes(w.txId.slice(0, 8)))).toBe(false); expect(send).not.toHaveBeenCalled();
  });

  it("CRASH AFTER THE PROVIDER DECLINED, BEFORE THE REVERSAL: refunded exactly once from our own record; repeats change nothing", async () => {
    const w = await crashed({ debited: true, ageMinutes: 30, attempts: [{ status: "failed", code: "PROVIDER_DECLINED" }] }); const send = neverSend();
    await runOutwardPaymentResolution(); await runOutwardPaymentResolution(); await runOutwardPaymentResolution();
    expect(status(w.txId)).toBe("reversed"); expect(refunds(w.txId)).toBe(1); expect(walletDebits(w.txId)).toBe(1); expect(balance(w.accountId)).toBe(w.startBalance); expect(feeTxs(w.txId)).toBe(0); expect(send).not.toHaveBeenCalled();
  });

  it("CRASH BEFORE THE DEBIT: nothing taken. Young: untouched. Old: closed as failed and the reserve released; the balance never moves", async () => {
    const young = await crashed({ debited: false, ageMinutes: 2 }); const old = await crashed({ debited: false, ageMinutes: 30 }); neverSend();
    await runOutwardPaymentResolution(); await runOutwardPaymentResolution();
    expect(status(young.txId)).toBe("pending"); expect(reserveLocked(young.reserveId!)).toBe("t");
    expect(status(old.txId)).toBe("failed"); expect(reserveLocked(old.reserveId!)).toBe("f");
    expect(balance(young.accountId)).toBe(young.startBalance); expect(balance(old.accountId)).toBe(old.startBalance); expect(walletDebits(old.txId)).toBe(0);
  });

  it("A WITHDRAWAL HELD FOR REVIEW is never touched by recovery (with no debit it is waiting for a person, not stuck)", async () => {
    const w = await crashed({ debited: false, ageMinutes: 600, held: true }); neverSend();
    await runOutwardPaymentResolution();
    expect(status(w.txId)).toBe("pending"); expect(meta(w.txId, "requiresManualReview")).toBe("true"); expect(balance(w.accountId)).toBe(w.startBalance);
  });

  it("A WITHDRAWAL CREATED BEFORE THE FEE FACTS WERE RECORDED: still settled, but NO fee is invented; it is counted so it is visible", async () => {
    const w = await crashed({ debited: true, ageMinutes: 30, withFeeFacts: false, attempts: [{ status: "completed", response: { success: true, providerReference: "PR-L", message: "paid" } }] }); neverSend();
    const r = await recoverInterruptedUtilityPayments();
    expect(r.withdrawalsWithoutFeeFacts).toBeGreaterThanOrEqual(1);
    await runOutwardPaymentResolution();
    expect(status(w.txId)).toBe("success"); expect(feeTxs(w.txId)).toBe(0); expect(balance(w.accountId)).toBe(w.startBalance - AMOUNT);
  });

  it("SIMULTANEOUS RECOVERY RUNS: one marking, one settlement, at most one refund, never a second debit", async () => {
    const w = await crashed({ debited: true, ageMinutes: 30, attempts: [{ status: "failed", code: "PROVIDER_NOT_SENT" }] }); const send = neverSend();
    await Promise.all([runOutwardPaymentResolution(), runOutwardPaymentResolution(), runOutwardPaymentResolution()]);
    await runOutwardPaymentResolution();
    expect(refunds(w.txId)).toBe(1); expect(walletDebits(w.txId)).toBe(1); expect(balance(w.accountId)).toBe(w.startBalance); expect(send).not.toHaveBeenCalled();
  });

  it("SIMULTANEOUS CONFIRMATION RUNS: the fee is charged once even when two resolvers confirm at the same moment", async () => {
    const w = await crashed({ debited: true, ageMinutes: 30, attempts: [{ status: "completed", response: { success: true, providerReference: "PR-C", message: "paid" } }] }); neverSend();
    await Promise.all([runOutwardPaymentResolution(), runOutwardPaymentResolution()]); await runOutwardPaymentResolution();
    expect(status(w.txId)).toBe("success"); expect(feeTxs(w.txId)).toBe(1); expect(balance(w.accountId)).toBe(w.startBalance - AMOUNT - FEE);
  });
  it("VOLUME: more than a window's worth of OLDER payments that recovery must always skip (held for review) do not starve a newer interrupted withdrawal", async () => {
    const owner = sql("select id from users limit 1");
    sql(`insert into transactions (id, reference, transaction_type, status, total_amount, currency, initiated_by, metadata, created_at, updated_at) select gen_random_uuid(), 'HELD-VOL-' || g || '-' || substr(gen_random_uuid()::text, 1, 6), 'withdrawal', 'pending', 100, 'NGN', '${owner}', '{"requiresManualReview": true, "manualReviewReason": "risk_policy"}'::jsonb, now() - interval '30 days' - (g * interval '1 second'), now() - interval '30 days' from generate_series(1, 230) g`);
    const w = await crashed({ debited: true, ageMinutes: 30, attempts: [{ status: "failed", code: "PROVIDER_DECLINED" }] }); const send = neverSend();
    await runOutwardPaymentResolution(); await runOutwardPaymentResolution();
    expect(status(w.txId)).toBe("reversed"); expect(refunds(w.txId)).toBe(1); expect(balance(w.accountId)).toBe(w.startBalance); expect(send).not.toHaveBeenCalled();
  });
});
