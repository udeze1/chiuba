import { describe, it, expect, vi, afterEach } from "vitest";
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import os from "node:os";
import path from "node:path";

// F-C1: a scheduled airtime purchase whose process died between the wallet debit and the recorded provider result.
// The persisted state after a crash is built exactly as the real sequence leaves it (transaction `pending` under the schedule's idempotency key, a REAL ledger debit through the real ledger
// function, provider attempts as callProviderWithAttempts writes them), then the REAL scheduler job (runScheduledPayments) and the REAL outward-payment resolver run against real PostgreSQL.
// Nothing here calls a live provider: buyAirtime must NEVER be called by recovery (asserted), and the provider's status answer is simulated.
// Run with ~/chiuba-tools/s1live/run_live_twopin.sh. Refused anywhere else.
const LOCAL = /^http:\/\/127\.0\.0\.1/.test(process.env.SUPABASE_URL ?? "") && process.env.TWOPIN_LIVE === "1";
const d = describe.skipIf(!LOCAL);
process.env.VFD_MOCK_MODE = "true"; process.env.OTP_MOCK_MODE = "true"; process.env.NODE_ENV = "test";

import { paymentProvider } from "../../src/lib/payments";
import { createTestUser } from "../helpers/testUser";
import { creditAccount, debitAccount } from "../../src/lib/ledger";
import { getUserAccount } from "../../src/lib/groupAccounts";
import { runScheduledPayments } from "../../src/lib/scheduledPayments";
import { runOutwardPaymentResolution } from "../../src/lib/outwardPayments";
import { recoverInterruptedUtilityPayments, classifyAttempts } from "../../src/lib/interruptedUtilityRecovery";
import { insertIdempotentTransaction } from "../../src/lib/idempotency";
import { testDb } from "../helpers/targetDb";

const PSQL = path.join(os.homedir(), "chiuba-tools", "pgsql", "bin", "psql.exe");
const sql = (q: string): string => execFileSync(PSQL, ["-h", "127.0.0.1", "-p", "5432", "-U", "postgres", "-d", testDb("twopin_rehearsal"), "-v", "ON_ERROR_STOP=1", "-At", "-c", q], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
afterEach(() => { vi.restoreAllMocks(); });

type W = { user: string; accountId: string; scheduleId: string; txId: string };
const balance = (id: string) => Number(sql(`select balance from accounts where id='${id}'`));
const debitsOf = (txId: string) => Number(sql(`select count(*) from ledger_entries where transaction_id='${txId}' and entry_type='debit' and account_id in (select id from accounts where account_type='user_main')`));   // the customer's wallet (the bank mirror posts its own entry under the same transaction)
const creditsOf = (reversalOf: string) => Number(sql(`select count(*) from ledger_entries e join transactions t on t.id = e.transaction_id where t.transaction_type='reversal' and t.metadata->>'originalTransactionId'='${reversalOf}' and e.entry_type='credit'`));
const scheduleStatus = (id: string) => sql(`select status from scheduled_payments where id='${id}'`);
const txStatus = (id: string) => sql(`select status from transactions where id='${id}'`);
const txMeta = (id: string, key: string) => sql(`select coalesce(metadata->>'${key}','') from transactions where id='${id}'`);

/** A customer, a due schedule and the persisted transaction a crash leaves: `debited` puts a real debit in the ledger; `ageMinutes` makes it old enough for recovery to act. */
async function crashed(opts: { debited: boolean; ageMinutes?: number; attempts?: Array<{ status: string; code?: string; response?: Record<string, unknown> }> }): Promise<W> {
  const u = await createTestUser(`f-c1-${randomUUID().slice(0, 6)}`);
  const acct = (await getUserAccount(u.userId))!;
  const fund = (await insertIdempotentTransaction({ transaction_type: "deposit", total_amount: 10_000, status: "success", metadata: {} })).transaction.transactionId;
  await creditAccount({ accountId: acct.id, transactionId: fund, amount: 10_000, referenceType: "deposit" });
  const scheduleId = randomUUID(); const txId = randomUUID();
  sql(`insert into scheduled_payments (id, user_id, payment_type, amount, scheduled_for, status, phone, network) values ('${scheduleId}', '${u.userId}', 'airtime', 500, now() - interval '1 hour', 'pending', '08031234567', 'MTN')`);
  sql(`insert into transactions (id, reference, transaction_type, status, total_amount, currency, initiated_by, idempotency_key, metadata, created_at, updated_at) values ('${txId}', 'SCH-F-C1-${txId.slice(0, 8)}', 'airtime', 'pending', 500, 'NGN', '${u.userId}', 'scheduled-payment-${scheduleId}', '{"phone":"08031234567","network":"MTN","account_id":"${acct.id}","scheduled_payment_id":"${scheduleId}"}', now() - interval '${opts.ageMinutes ?? 0} minutes', now() - interval '${opts.ageMinutes ?? 0} minutes')`);   // Day 17: the (optional) age is supplied AT INSERT; a transaction's creation time is immutable afterwards
  if (opts.debited) await debitAccount({ accountId: acct.id, transactionId: txId, amount: 500, description: "Scheduled airtime", referenceType: "utility", firstMovementGuard: true });
  (opts.attempts ?? []).forEach((a, i) => sql(`insert into transaction_attempts (transaction_id, attempt_number, status, error_code, metadata) values ('${txId}', ${i + 1}, '${a.status}', ${a.code ? `'${a.code}'` : "null"}, ${a.response ? `'${JSON.stringify({ response: a.response })}'::jsonb` : "null"})`));
  return { user: u.userId, accountId: acct.id, scheduleId, txId };
}
const spies = () => ({
  buy: vi.spyOn(paymentProvider, "buyAirtime").mockRejectedValue(new Error("recovery must NEVER buy again")),
});

d("F-C1 scheduled airtime: the persisted states a crash can leave, and what the system now does", () => {
  it("REPRODUCTION of the defect on the old code is recorded in the gap register; this is the fixed behaviour: debited + pending is NOT marked failed", async () => {
    const w = await crashed({ debited: true });
    const bal0 = balance(w.accountId); const { buy } = spies();
    await runScheduledPayments();
    expect(scheduleStatus(w.scheduleId)).toBe("executed");           // the customer WAS charged: the schedule must not say failed
    expect(txStatus(w.txId)).toBe("pending");                         // the purchase itself is left for the resolver
    expect(balance(w.accountId)).toBe(bal0); expect(debitsOf(w.txId)).toBe(1); expect(buy).not.toHaveBeenCalled();
  });

  it("CRASH AFTER THE DEBIT, BEFORE ANY PROVIDER ATTEMPT: nothing sent; marked unknown (never refunded blindly); a provider timeout keeps it unknown; the provider's later answer settles it once", async () => {
    const w = await crashed({ debited: true, ageMinutes: 30 }); const { buy } = spies();
    const bal0 = balance(w.accountId);
    vi.spyOn(paymentProvider, "checkStatus").mockRejectedValue(new Error("ETIMEDOUT"));
    await runScheduledPayments(); await runOutwardPaymentResolution();
    expect(txMeta(w.txId, "providerOutcome")).toBe("unknown"); expect(txMeta(w.txId, "providerOutcomeReason")).toMatch(/interrupted_after_debit.*no provider attempt/);
    expect(txStatus(w.txId)).toBe("pending"); expect(balance(w.accountId)).toBe(bal0); expect(creditsOf(w.txId)).toBe(0);   // a timeout is never a failure: no refund
    await runOutwardPaymentResolution(); await runOutwardPaymentResolution();                                                   // repeats change nothing
    expect(debitsOf(w.txId)).toBe(1); expect(balance(w.accountId)).toBe(bal0);
    // The resolver now rechecks on a back-off (2 min doubling), so after the timed-out run above the row is not due again until that time passes. Simulate the wait (do NOT change the provider answer or skip the check).
    sql(`update transactions set metadata = jsonb_set(metadata, '{providerOutcomeNextCheckAt}', to_jsonb('2000-01-01T00:00:00.000Z'::text)) where id='${w.txId}'`);
    vi.restoreAllMocks(); spies();
    vi.spyOn(paymentProvider, "checkStatus").mockResolvedValue({ success: true, reference: "r", providerReference: "PR-1", status: "success", message: "delivered" } as never);
    await runOutwardPaymentResolution(); await runOutwardPaymentResolution();
    expect(txStatus(w.txId)).toBe("success"); expect(debitsOf(w.txId)).toBe(1); expect(balance(w.accountId)).toBe(bal0); expect(scheduleStatus(w.scheduleId)).toBe("executed");
    expect(buy).not.toHaveBeenCalled();
  });

  it("CRASH WHILE THE PROVIDER CALL WAS IN FLIGHT (attempt initiated, no answer): the provider may have delivered, so it stays debited and unknown; a confirmed FAILURE refunds exactly once and marks the schedule failed", async () => {
    const w = await crashed({ debited: true, ageMinutes: 30, attempts: [{ status: "initiated" }] }); spies();
    const bal0 = balance(w.accountId);
    vi.spyOn(paymentProvider, "checkStatus").mockResolvedValue({ success: false, reference: "r", providerReference: "", status: "failed", message: "not delivered" } as never);
    await runOutwardPaymentResolution();
    expect(txMeta(w.txId, "providerOutcomeReason")).toMatch(/without a final answer: initiated/);
    expect(txStatus(w.txId)).toBe("reversed"); expect(balance(w.accountId)).toBe(bal0 + 500); expect(creditsOf(w.txId)).toBe(1); expect(scheduleStatus(w.scheduleId)).toBe("failed");
    await runOutwardPaymentResolution(); await runScheduledPayments(); await runOutwardPaymentResolution();
    expect(balance(w.accountId)).toBe(bal0 + 500); expect(creditsOf(w.txId)).toBe(1); expect(debitsOf(w.txId)).toBe(1);   // no second refund, no second debit
  });

  it("CRASH AFTER THE PROVIDER CONFIRMED, BEFORE success WAS RECORDED (our own attempt record says completed): completed from our record, the provider is not even asked, money stays debited once", async () => {
    const w = await crashed({ debited: true, ageMinutes: 30, attempts: [{ status: "completed", response: { success: true, providerReference: "PR-OK", message: "delivered" } }] }); const { buy } = spies();
    const status = vi.spyOn(paymentProvider, "checkStatus").mockRejectedValue(new Error("must not be needed"));
    const bal0 = balance(w.accountId);
    await runOutwardPaymentResolution(); await runOutwardPaymentResolution();
    expect(txStatus(w.txId)).toBe("success"); expect(balance(w.accountId)).toBe(bal0); expect(debitsOf(w.txId)).toBe(1); expect(creditsOf(w.txId)).toBe(0);
    expect(scheduleStatus(w.scheduleId)).toBe("executed");
    // the resolver also works on OTHER pending unknown-outcome payments in this shared test database, so the assertion is about THIS purchase's reference only
    expect(status.mock.calls.some(c => String(c[0]).includes(w.txId.slice(0, 8)))).toBe(false); expect(buy).not.toHaveBeenCalled();
    expect(sql(`select count(*) from payment_references where transaction_id='${w.txId}' and provider_reference='PR-OK'`)).toBe("1");
  });

  it("CRASH AFTER THE PROVIDER DECLINED, BEFORE THE REVERSAL (every attempt declined): refunded exactly once from our own record; repeated runs and a replayed schedule change nothing", async () => {
    const w = await crashed({ debited: true, ageMinutes: 30, attempts: [{ status: "failed", code: "PROVIDER_DECLINED" }] }); spies();
    const bal0 = balance(w.accountId);
    await runOutwardPaymentResolution(); await runOutwardPaymentResolution(); await runScheduledPayments();
    expect(txStatus(w.txId)).toBe("reversed"); expect(balance(w.accountId)).toBe(bal0 + 500); expect(creditsOf(w.txId)).toBe(1); expect(debitsOf(w.txId)).toBe(1);
    expect(scheduleStatus(w.scheduleId)).toBe("failed");
  });

  it("CRASH BEFORE THE DEBIT: nothing was taken. Young: left alone. Old: the transaction and the schedule are closed as failed, the balance is untouched", async () => {
    const young = await crashed({ debited: false, ageMinutes: 2 }); const old = await crashed({ debited: false, ageMinutes: 30 }); spies();
    const y0 = balance(young.accountId), o0 = balance(old.accountId);
    await runScheduledPayments(); await runOutwardPaymentResolution();
    expect(scheduleStatus(young.scheduleId)).toBe("pending"); expect(txStatus(young.txId)).toBe("pending");
    expect(scheduleStatus(old.scheduleId)).toBe("failed"); expect(txStatus(old.txId)).toBe("failed");
    expect(balance(young.accountId)).toBe(y0); expect(balance(old.accountId)).toBe(o0); expect(debitsOf(old.txId)).toBe(0);
  });

  it("a purchase still within the lease is never touched by recovery (it may be in flight), and one with a debit but no marker is only examined once old", async () => {
    const w = await crashed({ debited: true, ageMinutes: 3 }); spies();
    const r = await recoverInterruptedUtilityPayments();
    expect(txMeta(w.txId, "providerOutcome")).toBe(""); expect(r.markedUnknown).toBe(0);
  });

  it("TWO RECOVERY RUNS AT THE SAME MOMENT: one marking, one settlement, one refund at most", async () => {
    const w = await crashed({ debited: true, ageMinutes: 30, attempts: [{ status: "failed", code: "PROVIDER_NOT_SENT" }] }); spies();
    const bal0 = balance(w.accountId);
    await Promise.all([runOutwardPaymentResolution(), runOutwardPaymentResolution()]);
    expect(creditsOf(w.txId)).toBeLessThanOrEqual(1); expect(debitsOf(w.txId)).toBe(1);
    await runOutwardPaymentResolution();
    expect(creditsOf(w.txId)).toBe(1); expect(balance(w.accountId)).toBe(bal0 + 500);
  });
});

describe("attempt classification (pure)", () => {
  it("separates confirmed, declined-for-certain and unknown, and never calls an unfinished attempt a failure", () => {
    expect(classifyAttempts([{ status: "completed", error_code: null, metadata: { response: { success: true, providerReference: "P" } } }]).kind).toBe("confirmed");
    expect(classifyAttempts([{ status: "failed", error_code: "PROVIDER_DECLINED", metadata: null }]).kind).toBe("declined");
    expect(classifyAttempts([{ status: "failed", error_code: "PROVIDER_NOT_SENT", metadata: null }, { status: "failed", error_code: "PROVIDER_NOT_SENT", metadata: null }]).kind).toBe("declined");
    expect(classifyAttempts([]).kind).toBe("unknown");
    expect(classifyAttempts([{ status: "initiated", error_code: null, metadata: null }]).kind).toBe("unknown");
    expect(classifyAttempts([{ status: "unknown", error_code: "PROVIDER_OUTCOME_UNKNOWN", metadata: null }]).kind).toBe("unknown");
    expect(classifyAttempts([{ status: "failed", error_code: "PROVIDER_NOT_SENT", metadata: null }, { status: "unknown", error_code: "PROVIDER_OUTCOME_UNKNOWN", metadata: null }]).kind).toBe("unknown");
  });
});
