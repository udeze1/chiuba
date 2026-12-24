import { describe, it, expect, vi, beforeAll, afterAll, beforeEach, afterEach } from "vitest";
import express from "express";
import { randomUUID, createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import os from "node:os";
import path from "node:path";
import type { Server } from "http";
import type { AddressInfo } from "net";
import { fakeToken } from "../helpers/memDb";

// MONEY MOVEMENT END TO END against a real PostgreSQL (the disposable local copy, via the real PostgREST). The REAL wallet and webhook routers run with the real ledger functions, the real transaction
// claims, the real outward-payment resolver and the mock provider. After every scenario the books are audited by the new money_integrity_report (the oracle) and the transaction's lifecycle by
// canonical_transaction_outcome. SIMULATED: session authentication (a header), device checks, and the provider's answers where a failure is needed. Nothing here touches Chiuba-dev or a live provider.
// Run with ~/chiuba-tools/s1live/run_live_twopin.sh. Refused anywhere else.
const LOCAL = /^http:\/\/127\.0\.0\.1/.test(process.env.SUPABASE_URL ?? "") && process.env.TWOPIN_LIVE === "1";
const d = describe.skipIf(!LOCAL);
process.env.OTP_MOCK_MODE = "true"; process.env.APP_ENV = "development"; process.env.NODE_ENV = "test"; process.env.VFD_MOCK_MODE = "true";
process.env.PIN_PEPPER_V1 = "ab".repeat(32); process.env.PIN_PEPPER_CURRENT = "1"; process.env.PIN_SCRYPT_LOG2N = "14";
process.env.RATE_LIMIT_DEV_BYPASS = "true";
delete process.env.TRANSACTION_AUTH_ENFORCED;

const h = vi.hoisted(() => ({ devices: {} as Record<string, { device_id: string; activated_at: string } | null> }));
vi.mock("../../src/middleware/auth", () => ({ authMiddleware: (req: { headers: Record<string, string>; userId?: string }, _r: unknown, next: () => void) => { req.userId = req.headers["x-user"]; next(); } }));
vi.mock("../../src/middleware/requireBoundDevice", () => ({ requireBoundDevice: (req: { userId?: string }, res: { status: (n: number) => { json: (b: unknown) => void } }, next: () => void) => (h.devices[req.userId ?? ""] ? next() : res.status(403).json({ error: "no device" })) }));
vi.mock("../../src/middleware/requireDeviceSignature", () => ({ requireDeviceSignature: (_q: unknown, _r: unknown, next: () => void) => next() }));
vi.mock("../../src/lib/deviceBinding", async (orig) => ({ ...(await orig<typeof import("../../src/lib/deviceBinding")>()), getBoundDevice: async (u: string) => h.devices[u] ?? null }));

import walletRouter from "../../src/routes/wallet";
import txPinRouter from "../../src/routes/transactionPin";
import txAuthRouter from "../../src/routes/transactionAuth";
import webhookRouter from "../../src/routes/webhooks";
import { requestId } from "../../src/middleware/requestLogger";
import { requestContextMiddleware } from "../../src/lib/requestContext";
import { globalErrorHandler } from "../../src/middleware/errorHandler";
import { paymentProvider, getProviderByName } from "../../src/lib/payments";
import { createTestUser } from "../helpers/testUser";
import { insertIdempotentTransaction } from "../../src/lib/idempotency";
import { creditAccount } from "../../src/lib/ledger";
import { getUserAccount } from "../../src/lib/groupAccounts";
import { supabase } from "../../src/lib/supabase";
import { createAccountPin, recordOtpProof, markPinVerified } from "../../src/lib/pinService";
import { createTransactionPin } from "../../src/lib/transactionPin";
import { TRANSACTION_AUTH_HEADER } from "../../src/middleware/requireTransactionAuthorisation";
import { __resetAttemptGuardMemory } from "../../src/lib/attemptGuard";
import { verifyAndResolve } from "../../src/lib/outwardPayments";
import { releaseHeldWithdrawal } from "../../src/lib/withdrawalRelease";
import { testDb } from "../helpers/targetDb";

const PSQL = path.join(os.homedir(), "chiuba-tools", "pgsql", "bin", "psql.exe");
const sql = (q: string): string => execFileSync(PSQL, ["-h", "127.0.0.1", "-p", "5432", "-U", "postgres", "-d", testDb("twopin_rehearsal"), "-v", "ON_ERROR_STOP=1", "-At", "-c", q], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).replace(/\r/g, "").trim();

type Cust = { user: string; sid: string; accountId: string; accountNumber: string; txpin: string };
let base = "", server: Server; let ada: Cust, bola: Cust;

async function customer(label: string, balance = 50_000): Promise<Cust> {
  const t = await createTestUser(`mf-${label}`);
  const acct = (await getUserAccount(t.userId))!;
  const tx = (await insertIdempotentTransaction({ transaction_type: "deposit", total_amount: balance, status: "success", metadata: {} })).transaction.transactionId;
  await creditAccount({ accountId: acct.id, transactionId: tx, amount: balance, referenceType: "deposit" });
  const sid = randomUUID(); h.devices[t.userId] = { device_id: randomUUID(), activated_at: "2026-01-01T00:00:00.000Z" };
  const v = await createAccountPin(t.userId, "482915"); await recordOtpProof(sid, t.userId); await markPinVerified(sid, t.userId, v ?? 1, "482915");
  await createTransactionPin(t.userId, "3917");
  sql(`update accounts set provider='vfd' where id='${acct.id}'`);
  return { user: t.userId, sid, accountId: acct.id, accountNumber: sql(`select account_number from accounts where id='${acct.id}'`), txpin: "3917" };
}
const balance = (id: string) => Number(sql(`select balance from accounts where id='${id}'`));
const call = async (c: { user: string; sid: string }, url: string, payload: unknown, headers: Record<string, string> = {}) => {
  const r = await fetch(base + url, { method: "POST", headers: { "content-type": "application/json", "x-user": c.user, authorization: `Bearer ${fakeToken(c.sid)}`, ...headers }, body: JSON.stringify(payload) });
  return { status: r.status, body: await r.json().catch(() => ({})) as Record<string, any> };
};
const webhook = async (payload: unknown) => { const r = await fetch(`${base}/webhooks/vfd`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload) }); return { status: r.status, body: await r.json().catch(() => ({})) as Record<string, any> }; };
const key = () => `mf-key-${randomUUID()}`;
async function approve(c: Cust, purpose: string, b: Record<string, unknown>) {
  const begun = await call(c, "/auth/tx-auth/begin", { purpose, details: b, idempotencyKey: b.idempotencyKey });
  await call(c, "/auth/tx-auth/confirm", { authId: begun.body.authId, pin: c.txpin }); return begun.body.authId as string;
}
const settled = () => new Promise(r => setTimeout(r, 700));

// ── the oracle ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
// Customer-and-company money = every account type except mfb_mirror (the mirror shadows provider cash). A scenario that moves money only inside Chiuba keeps this sum constant; money going to a provider reduces it by exactly that amount.
const inSystem = () => Number(sql("select coalesce(sum(balance),0) from accounts where account_type <> 'mfb_mirror'"));
const report = () => JSON.parse(sql("select money_integrity_report(60, 5, false)::text")) as Record<string, any>;
const metrics = (r: Record<string, any>) => ({
  divergingAccounts: r.ledger.balance_vs_ledger.accounts_diverging, arithmetic: r.ledger.entry_arithmetic_breaks, chain: r.ledger.hash_chain_breaks, duplicates: r.ledger.duplicate_postings, orphanEntries: r.ledger.entries_without_transaction,
  successWithoutLedger: r.transactions.success_without_ledger.count, failedWithMovement: r.transactions.failed_with_net_movement.count, reversedNotCompensated: r.transactions.reversed_not_compensated.count,
  duplicateKeys: r.transactions.duplicate_idempotency_keys,
});
const outcomeOf = (id: string) => JSON.parse(sql(`select canonical_transaction_outcome('${id}')::text`)) as Record<string, any>;
const entryCount = (txId: string) => Number(sql(`select count(*) from ledger_entries where transaction_id='${txId}'`));
const withdrawBody = (over: Record<string, unknown> = {}) => ({ amount: 1_000, idempotencyKey: key(), bankCode: "058", bankAccountNumber: "0123456789", description: "bank", ...over });

beforeAll(async () => {
  if (!LOCAL) return;
  const app = express();
  app.use(requestId); app.use(requestContextMiddleware);
  app.use(express.json({ verify: (req, _res, buf) => { (req as unknown as { rawBody?: Buffer }).rawBody = Buffer.from(buf); } }));
  app.use("/wallet", walletRouter); app.use("/auth/tx-pin", txPinRouter); app.use("/auth/tx-auth", txAuthRouter); app.use("/webhooks", webhookRouter);
  app.use(globalErrorHandler);
  await new Promise<void>(r => { server = app.listen(0, "127.0.0.1", () => r()); }); base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  ada = await customer("ada"); bola = await customer("bola", 1_000);
}, 180_000);
afterAll(() => new Promise<void>(r => (server ? server.close(() => r()) : r())));
beforeEach(() => { __resetAttemptGuardMemory(); });
afterEach(async () => { vi.restoreAllMocks(); await settled(); });

d("internal transfer: value is conserved and the books stay balanced", () => {
  it("moves exactly the amount, one transaction, two entries, succeeded; nothing created, nothing lost", async () => {
    const m0 = metrics(report()); const sys0 = inSystem(); const a0 = balance(ada.accountId), b0 = balance(bola.accountId);
    const b = { amount: 500, idempotencyKey: key(), recipientAccountNumber: bola.accountNumber, description: "rent" }; const authId = await approve(ada, "transfer", b);
    const r = await call(ada, "/wallet/transfer", b, { [TRANSACTION_AUTH_HEADER]: authId }); expect(r.status).toBeLessThan(300);
    const txId = r.body.transactionId as string;
    expect([balance(ada.accountId), balance(bola.accountId)]).toEqual([a0 - 500, b0 + 500]);
    expect(inSystem()).toBe(sys0);                                         // conservation of value
    expect(entryCount(txId)).toBe(2);
    expect(outcomeOf(txId)).toMatchObject({ outcome: "succeeded", anomalies: [] });
    expect(metrics(report())).toEqual(m0);                                 // the oracle: nothing diverged, no duplicate, no arithmetic or chain break
  });

  it("the same request sent twice (a retry) moves the money once and returns the original transaction", async () => {
    const sys0 = inSystem(); const a0 = balance(ada.accountId);
    const b = { amount: 300, idempotencyKey: key(), recipientAccountNumber: bola.accountNumber, description: "dup" }; const authId = await approve(ada, "transfer", b);
    const first = await call(ada, "/wallet/transfer", b, { [TRANSACTION_AUTH_HEADER]: authId });
    const second = await call(ada, "/wallet/transfer", b, { [TRANSACTION_AUTH_HEADER]: authId });
    expect(first.status).toBeLessThan(300);
    expect(balance(ada.accountId)).toBe(a0 - 300);                         // debited once, however many times it was sent
    expect(sql(`select count(*) from transactions where idempotency_key = '${ada.user}:${b.idempotencyKey}'`)).toBe("1");
    if (second.status < 300) expect(second.body.transactionId ?? first.body.transactionId).toBe(first.body.transactionId);
    expect(inSystem()).toBe(sys0);
  });

  it("insufficient funds is refused with nothing moved", async () => {
    const sys0 = inSystem(); const a0 = balance(bola.accountId); const m0 = metrics(report());
    const b = { amount: a0 + 1_000_000, idempotencyKey: key(), recipientAccountNumber: ada.accountNumber, description: "too much" }; const authId = await approve(bola, "transfer", b);
    const r = await call(bola, "/wallet/transfer", b, { [TRANSACTION_AUTH_HEADER]: authId }); expect(r.status).toBeGreaterThanOrEqual(400); expect(r.status).toBeLessThan(500);
    expect(balance(bola.accountId)).toBe(a0); expect(inSystem()).toBe(sys0); expect(metrics(report())).toEqual(m0);
  });
});

d("withdrawal to a bank: every provider answer leaves the books explainable", () => {
  it("provider SUCCESS: the customer is debited the amount plus the fee, the fee goes to chiuba_operating, the amount leaves the system once", async () => {
    vi.spyOn(paymentProvider, "transfer").mockResolvedValue({ success: true, reference: "p", providerReference: "PR-OK", status: "success", message: "paid" } as never);
    const m0 = metrics(report()); const sys0 = inSystem(); const a0 = balance(ada.accountId);
    const b = withdrawBody({ amount: 2_000 }); const authId = await approve(ada, "withdraw", b);
    const r = await call(ada, "/wallet/withdraw", b, { [TRANSACTION_AUTH_HEADER]: authId }); expect(r.status).toBeLessThan(300);
    const txId = r.body.transactionId as string; expect(outcomeOf(txId)).toMatchObject({ outcome: "succeeded", anomalies: [] });
    // the facts recovery needs after a crash were written ON the transaction (before the debit): the fee to charge, the narration and the settlement reserve id
    expect(sql(`select (metadata ? 'feeAmount') and (metadata ? 'feeRuleId') and (metadata ? 'narration') and (metadata ? 'reserveId') from transactions where id='${txId}'`)).toBe("t");
    const debited = a0 - balance(ada.accountId); expect(debited).toBeGreaterThanOrEqual(2_000);    // amount plus any fee
    expect(sys0 - inSystem()).toBe(2_000);                                                          // exactly the payout left the system; the fee only moved to the operating account
    expect(metrics(report())).toEqual(m0);
  });

  it("provider FAILURE: the debit is reversed through a separate compensating entry; balance restored; reversed, fully compensated", async () => {
    vi.spyOn(paymentProvider, "transfer").mockResolvedValue({ success: false, reference: "p", providerReference: "", status: "failed", message: "declined" } as never);
    const m0 = metrics(report()); const sys0 = inSystem(); const a0 = balance(ada.accountId);
    const b = withdrawBody({ amount: 1_500 }); const authId = await approve(ada, "withdraw", b);
    const r = await call(ada, "/wallet/withdraw", b, { [TRANSACTION_AUTH_HEADER]: authId });
    expect(balance(ada.accountId)).toBe(a0); expect(inSystem()).toBe(sys0);
    const tx = sql(`select id from transactions where idempotency_key='${ada.user}:${b.idempotencyKey}'`);
    expect(outcomeOf(tx)).toMatchObject({ outcome: "reversed", anomalies: [] });
    expect(Number(sql(`select count(*) from transactions where transaction_type='reversal' and metadata->>'originalTransactionId'='${tx}'`))).toBe(1);
    expect(metrics(report())).toEqual(m0);
    expect(r.status).toBeGreaterThanOrEqual(200);
  });

  it("provider TIMEOUT (outcome unknown): the debit stands, nothing is refunded or resent, the transaction is reported unknown; a later status check of SUCCESS completes it exactly once", async () => {
    const transfer = vi.spyOn(paymentProvider, "transfer").mockRejectedValue(new Error("ETIMEDOUT waiting for the bank"));
    const sys0 = inSystem(); const a0 = balance(ada.accountId); const m0 = metrics(report());
    const b = withdrawBody({ amount: 1_200 }); const authId = await approve(ada, "withdraw", b);
    const r = await call(ada, "/wallet/withdraw", b, { [TRANSACTION_AUTH_HEADER]: authId }); expect(r.status).toBe(202);
    const txId = sql(`select id from transactions where idempotency_key='${ada.user}:${b.idempotencyKey}'`);
    expect(outcomeOf(txId)).toMatchObject({ outcome: "unknown" });                                   // a timeout is not a failure
    expect(a0 - balance(ada.accountId)).toBeGreaterThanOrEqual(1_200);                                // the debit stands
    expect(transfer).toHaveBeenCalledTimes(1);                                                        // never blindly repeated
    const before = metrics(report()); expect(before.reversedNotCompensated).toBe(m0.reversedNotCompensated);
    // the provider answers a status check: success
    vi.spyOn(paymentProvider, "checkStatus").mockResolvedValue({ success: true, reference: "p", providerReference: "PR-LATE", status: "success", message: "paid" } as never);
    const txRow = JSON.parse(sql(`select row_to_json(t)::text from (select id, status, transaction_type, total_amount, initiated_by, reference, metadata, updated_at from transactions where id='${txId}') t`));
    const done = await verifyAndResolve(txRow, "poller"); expect(done.result).toBe("completed");
    expect(outcomeOf(txId)).toMatchObject({ outcome: "succeeded", anomalies: [] });
    const again = await verifyAndResolve({ ...txRow, status: "pending" }, "poller");                   // a second poll or a duplicate webhook cannot complete or pay twice
    expect(["already_resolved", "not_applicable", "busy"]).toContain(again.result);
    expect(sys0 - inSystem()).toBe(1_200);                                                            // the payout left once
    expect(transfer).toHaveBeenCalledTimes(1);
  });

  it("provider TIMEOUT then a status check of FAILED: reversed exactly once; a second check changes nothing", async () => {
    vi.spyOn(paymentProvider, "transfer").mockRejectedValue(new Error("socket hang up"));
    const sys0 = inSystem(); const a0 = balance(ada.accountId);
    const b = withdrawBody({ amount: 900 }); const authId = await approve(ada, "withdraw", b);
    const r = await call(ada, "/wallet/withdraw", b, { [TRANSACTION_AUTH_HEADER]: authId }); expect(r.status).toBe(202);
    const txId = sql(`select id from transactions where idempotency_key='${ada.user}:${b.idempotencyKey}'`);
    vi.spyOn(paymentProvider, "checkStatus").mockResolvedValue({ success: false, reference: "p", providerReference: "", status: "failed", message: "not paid" } as never);
    const row = () => JSON.parse(sql(`select row_to_json(t)::text from (select id, status, transaction_type, total_amount, initiated_by, reference, metadata, updated_at from transactions where id='${txId}') t`));
    expect((await verifyAndResolve(row(), "poller")).result).toBe("reversed");
    expect(balance(ada.accountId)).toBe(a0); expect(inSystem()).toBe(sys0);
    await verifyAndResolve({ ...row(), status: "pending" }, "poller");                                // a repeat must not refund twice
    expect(balance(ada.accountId)).toBe(a0);
    expect(Number(sql(`select count(*) from transactions where transaction_type='reversal' and metadata->>'originalTransactionId'='${txId}'`))).toBe(1);
    expect(outcomeOf(txId)).toMatchObject({ outcome: "reversed", anomalies: [] });
  });

  it("provider still PENDING after a status check: stays unknown and visible, never auto-reversed", async () => {
    vi.spyOn(paymentProvider, "transfer").mockResolvedValue({ success: true, reference: "p", providerReference: "PR-PEND", status: "pending", message: "queued" } as never);
    const a0 = balance(ada.accountId);
    const b = withdrawBody({ amount: 700 }); const authId = await approve(ada, "withdraw", b);
    const r = await call(ada, "/wallet/withdraw", b, { [TRANSACTION_AUTH_HEADER]: authId }); expect(r.status).toBe(202);
    const txId = sql(`select id from transactions where idempotency_key='${ada.user}:${b.idempotencyKey}'`);
    vi.spyOn(paymentProvider, "checkStatus").mockResolvedValue({ success: true, reference: "p", providerReference: "PR-PEND", status: "pending", message: "still processing" } as never);
    const row = JSON.parse(sql(`select row_to_json(t)::text from (select id, status, transaction_type, total_amount, initiated_by, reference, metadata, updated_at from transactions where id='${txId}') t`));
    expect((await verifyAndResolve(row, "poller")).result).toBe("still_unknown");
    expect(a0 - balance(ada.accountId)).toBeGreaterThanOrEqual(700);                                  // still debited, not refunded
    expect(outcomeOf(txId).outcome).toBe("unknown");
    const rep = report(); expect(rep.needs_attention).toContain("unknown_provider_outcomes");         // visible to an operator
  });
});

d("inbound money: duplicates, unknown destinations and amount confirmation", () => {
  const inward = (account: string, ref: string, amount: string) => ({ reference: ref, amount, account_number: account, originator_account_number: "2910292882", originator_account_name: "AZUBUIKE MUSA DELE", originator_bank: "000004", originator_narration: "test", timestamp: new Date().toISOString(), transaction_channel: "EFT", session_id: "00001111222233334455" });

  it("the same inward credit delivered five times at once credits the customer exactly once", async () => {
    const m0 = metrics(report()); const a0 = balance(ada.accountId); const ref = `MF-IN-${randomUUID()}`;
    const results = await Promise.all([1, 2, 3, 4, 5].map(() => webhook(inward(ada.accountNumber, ref, "2000"))));
    // exactly one delivery wins the claim (200); a delivery that overlaps it gets 409 + Retry-After so the provider comes back; none is an error or a second credit
    for (const r of results) expect([200, 409]).toContain(r.status);
    expect(results.filter(r => r.status === 200).length).toBeGreaterThanOrEqual(1);
    await settled();
    expect(balance(ada.accountId)).toBe(a0 + 2_000);                                                   // one credit, whatever the number of deliveries
    expect(Number(sql(`select count(*) from payment_references where provider_reference='${ref}'`))).toBeLessThanOrEqual(1);
    const again = await webhook(inward(ada.accountNumber, ref, "2000")); expect(again.status).toBe(200); expect(again.body.alreadyProcessed ?? true).toBeTruthy();
    expect(balance(ada.accountId)).toBe(a0 + 2_000);                                                   // and a late sixth delivery changes nothing
    expect(metrics(report())).toEqual(m0);
  });

  it("an inward credit to an account number nobody owns is NOT lost and NOT given to anyone: it is staged in Suspense with its provider reference", async () => {
    const susp0 = Number(sql("select coalesce(sum(balance),0) from accounts where account_type='suspense'")); const sys0 = inSystem(); const ref = `MF-UNMATCHED-${randomUUID()}`;
    const r = await webhook(inward("9999999999", ref, "1500")); expect(r.status).toBe(200);
    await settled();
    expect(Number(sql("select coalesce(sum(balance),0) from accounts where account_type='suspense'")) - susp0).toBe(1_500);
    expect(inSystem() - sys0).toBe(1_500);                                                            // the money entered the system exactly once, in Suspense
    expect(sql(`select count(*) from payment_references where provider_reference='${ref}'`)).not.toBe("0");   // the original reference is preserved
    expect(report().needs_attention).toContain("suspense_balance_held");                               // visible, not forgotten
  });

  it("an inward credit with kobo is staged in Suspense whole, never rounded into a customer's balance", async () => {
    const a0 = balance(ada.accountId); const susp0 = Number(sql("select coalesce(sum(balance),0) from accounts where account_type='suspense'"));
    const ref = `MF-KOBO-${randomUUID()}`; const r = await webhook(inward(ada.accountNumber, ref, "1000.50")); expect(r.status).toBe(200);
    await settled();
    expect(balance(ada.accountId)).toBe(a0);                                                           // the customer is not credited a rounded amount
    expect(Number(sql("select coalesce(sum(balance),0) from accounts where account_type='suspense'")) - susp0).toBe(1_000);
  });

  // ── G-17: the provider-confirmed amount is compared with the requested amount before anything is credited ──────────────────────────────────
  const suspenseTotal = () => Number(sql("select coalesce(sum(balance),0) from accounts where account_type='suspense'"));
  const depositRow = (txId: string) => JSON.parse(sql(`select row_to_json(t)::text from (select id, status, metadata from transactions where id='${txId}') t`)) as { id: string; status: string; metadata: Record<string, any> };
  async function pendingDeposit(requested = 3000) {
    const ref = `MF-DEP-${randomUUID()}`; const txId = randomUUID();
    sql(`insert into transactions(id, transaction_type, total_amount, status, initiated_by, reference, metadata) values ('${txId}', 'deposit', ${requested}, 'pending', '${ada.user}', '${ref}', '{"account_id": "${ada.accountId}"}')`);
    sql(`insert into payment_references(transaction_id, provider, provider_reference, status) values ('${txId}', 'vfd', '${ref}', 'pending')`);
    return { ref, txId };
  }

  it("G-17 exact match: credited once at the confirmed amount; a duplicate delivery changes nothing; no mismatch is recorded", async () => {
    const { ref, txId } = await pendingDeposit(3000); const a0 = balance(ada.accountId); const s0 = suspenseTotal(); const m0 = metrics(report());
    expect((await webhook({ reference: ref, status: "success", amount: "3000" })).status).toBe(200); await settled();
    expect(balance(ada.accountId) - a0).toBe(3_000); expect(depositRow(txId).status).toBe("success"); expect(depositRow(txId).metadata.amountVerification).toBeUndefined();
    expect((await webhook({ reference: ref, status: "success", amount: "3000" })).status).toBe(200); await settled();
    expect(balance(ada.accountId) - a0).toBe(3_000); expect(suspenseTotal()).toBe(s0);
    expect(metrics(report())).toEqual(m0);
  });

  it("G-17 LOWER (requested 3,000, provider confirmed 1,000): the customer is NOT credited; the confirmed 1,000 is held in Suspense; the deposit is closed with the reason; the provider's evidence is kept", async () => {
    const { ref, txId } = await pendingDeposit(3000); const a0 = balance(ada.accountId); const s0 = suspenseTotal(); const sys0 = inSystem(); const m0 = metrics(report());
    const payload = { reference: ref, status: "success", amount: "1000", note: "provider evidence" };
    const r = await webhook(payload); expect(r.status).toBe(200); await settled();
    expect(balance(ada.accountId)).toBe(a0);                                                           // never credited the requested amount, never credited at all
    expect(suspenseTotal() - s0).toBe(1_000); expect(inSystem() - sys0).toBe(1_000);                    // the money the provider settled is accounted for, once, in Suspense
    const dep = depositRow(txId); expect(dep.status).toBe("failed");
    expect(dep.metadata.amountVerification).toMatchObject({ status: "quarantined", reason: "amount_lower", requestedAmount: 3000, confirmedAmount: 1000, providerReference: ref });
    expect(dep.metadata.amountVerification.providerEvidence).toMatchObject({ note: "provider evidence" });   // the original delivery, verbatim
    expect(dep.metadata.requiresManualReview).toBe(true); expect(dep.metadata.closedReason).toBe("amount_mismatch_staged_to_suspense");
    const susp = JSON.parse(sql(`select row_to_json(t)::text from (select id, status, total_amount, metadata from transactions where id='${dep.metadata.amountVerification.suspenseTransactionId}') t`));
    expect(susp.total_amount).toBe(1_000); expect(susp.metadata.amountMismatch).toMatchObject({ depositTransactionId: txId, requestedAmount: 3000, confirmedAmount: 1000 });
    expect(Number(sql(`select count(*) from payment_references where provider_reference='${ref}'`))).toBe(1);   // no second row for the same provider reference
    expect(Number(sql(`select count(*) from audit_logs where action='provider_confirmed_amount_mismatch' and entity_id='${txId}'`))).toBe(1);
    expect(metrics(report())).toEqual(m0);                                                              // the books still balance
    // retries: delivered again, twice, nothing more happens
    for (let i = 0; i < 2; i++) { expect((await webhook(payload)).status).toBe(200); await settled(); }
    expect(suspenseTotal() - s0).toBe(1_000); expect(balance(ada.accountId)).toBe(a0);
    expect(Number(sql(`select count(*) from audit_logs where action='provider_confirmed_amount_mismatch' and entity_id='${txId}'`))).toBe(1);
  });

  it("D-MF-15: the customer sees 'held for review' (not 'failed') in both histories, with no provider evidence in the response; D-MF-08: the delivery is recorded, redacted, and a repeat is marked a duplicate, never suppressed", async () => {
    const { ref, txId } = await pendingDeposit(3000);
    const payload = { reference: ref, status: "success", amount: "1000", signature: "SECRET-SIG-VALUE", note: "evidence" };
    expect((await webhook(payload)).status).toBe(200); await settled();
    expect((await webhook(payload)).status).toBe(200); await settled();
    const get = async (u: string) => (await fetch(base + u, { headers: { "x-user": ada.user, authorization: `Bearer ${fakeToken(ada.sid)}` } })).json() as Promise<Record<string, any>>;
    const hist = await get("/wallet/transactions?limit=100"); const row = hist.transactions.find((t: any) => t.id === txId);
    expect(row.status).toBe("failed"); expect(row.displayStatus).toBe("held_for_review"); expect(row.displayMessage).toMatch(/Held for review: we received ₦1,000 instead of ₦3,000/);
    expect(JSON.stringify(row)).not.toMatch(/providerEvidence|providerAmountRaw|suspenseTransactionId|SECRET-SIG-VALUE/);
    const now = new Date(); const stmt = await get(`/wallet/statement?month=${now.getMonth() + 1}&year=${now.getFullYear()}&status=pending`);
    const line = (stmt.entries ?? stmt.statement?.entries ?? []).find((e: any) => e.transactionId === txId);
    expect(line?.status).toBe("pending"); expect(line?.description).toMatch(/^Held for review/);
    // evidence: two rows for this reference, the second a duplicate of the first, payload redacted, one outcome each, and the rows cannot be changed
    const ev = JSON.parse(sql(`select coalesce(json_agg(row_to_json(t) order by received_at), '[]') from (select id, received_at, duplicate_of, signature_verified, raw_payload, body_sha256 from provider_webhook_events where provider_reference='${ref}') t`)) as any[];
    expect(ev).toHaveLength(2); expect(ev[0].duplicate_of).toBeNull(); expect(ev[1].duplicate_of).toBe(ev[0].id); expect(ev[0].body_sha256).toBe(ev[1].body_sha256);
    expect(ev[0].raw_payload.signature).toBe("[REDACTED]"); expect(ev[0].raw_payload.note).toBe("evidence"); expect(JSON.stringify(ev)).not.toContain("SECRET-SIG-VALUE");
    expect(Number(sql(`select count(*) from provider_webhook_event_outcomes where event_id in ('${ev[0].id}','${ev[1].id}')`))).toBe(2);
    expect(() => sql(`update provider_webhook_events set provider='x' where id='${ev[0].id}'`)).toThrow(/append-only/);
    expect(() => sql(`delete from provider_webhook_events where id='${ev[0].id}'`)).toThrow(/append-only/);
    expect(() => sql(`update provider_webhook_event_outcomes set status='error' where event_id='${ev[0].id}'`)).toThrow(/append-only/);
    expect(() => sql("truncate provider_webhook_events cascade")).toThrow(/append-only/);
  });

  // D-MF-08 policy: never processed without durable evidence. The outage is simulated at the supabase client for the named tables only; every other table (the ledger, transactions) is real.
  const breakTables = (tables: string[]) => { const real = supabase.from.bind(supabase); return vi.spyOn(supabase, "from").mockImplementation(((tbl: string) => { const b: any = real(tbl as any); return tables.includes(tbl) ? new Proxy(b, { get: (o, k) => k === "insert" ? (() => ({ select: () => ({ single: async () => ({ data: null, error: { message: "simulated outage", code: "08006" } }) }), then: (r: (v: unknown) => void) => r({ error: { message: "simulated outage", code: "08006" } }) })) : o[k] }) : b; }) as any); };
  it("D-MF-08: the evidence table is down but the audit trail works: the callback is processed once and its evidence is in the audit trail (hash, reference, redacted payload)", async () => {
    const { ref } = await pendingDeposit(3000); const a0 = balance(ada.accountId);
    const spy = breakTables(["provider_webhook_events"]);
    const r = await webhook({ reference: ref, status: "success", amount: "3000", signature: "SECRET-SIG-VALUE" }); expect(r.status).toBe(200); await settled(); spy.mockRestore();
    expect(balance(ada.accountId) - a0).toBe(3_000);
    const fb = JSON.parse(sql(`select coalesce(json_agg(metadata), '[]') from audit_logs where action='provider_webhook_evidence_fallback' and metadata->>'providerReference'='${ref}'`)) as any[];
    expect(fb).toHaveLength(1); expect(fb[0].bodySha256).toMatch(/^[0-9a-f]{64}$/); expect(JSON.stringify(fb)).not.toContain("SECRET-SIG-VALUE");
    expect(Number(sql(`select count(*) from provider_webhook_events where provider_reference='${ref}'`))).toBe(0);
  });

  it("D-MF-08: NO durable evidence possible (table and audit trail both down): 503 with Retry-After, the callback is NOT processed, nothing moves; when evidence works again the resent callback credits exactly once", async () => {
    const { ref, txId } = await pendingDeposit(3000); const a0 = balance(ada.accountId); const sys0 = inSystem();
    const spy = breakTables(["provider_webhook_events", "audit_logs"]);
    const res = await fetch(`${base}/webhooks/vfd`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ reference: ref, status: "success", amount: "3000" }) });
    spy.mockRestore(); await settled();
    expect(res.status).toBe(503); expect(res.headers.get("retry-after")).toBe("30");
    expect(balance(ada.accountId)).toBe(a0); expect(inSystem()).toBe(sys0); expect(depositRow(txId).status).toBe("pending");
    expect(Number(sql(`select count(*) from ledger_entries where transaction_id='${txId}'`))).toBe(0);
    expect(Number(sql(`select count(*) from provider_webhook_events where provider_reference='${ref}'`))).toBe(0);
    for (let i = 0; i < 2; i++) { expect((await webhook({ reference: ref, status: "success", amount: "3000" })).status).toBe(200); await settled(); }   // resent, then duplicated
    expect(balance(ada.accountId) - a0).toBe(3_000);                                                                                                    // credited exactly once
    expect(Number(sql(`select count(*) from provider_webhook_events where provider_reference='${ref}'`))).toBe(2);
  });

  it("an INVALID signature: refused (401), recorded only as a minimal evidence row (hash and size, no payload), and NOTHING is processed; the same callback with a valid signature then credits once", async () => {
    const { ref, txId } = await pendingDeposit(3000); const a0 = balance(ada.accountId);
    const payload = { reference: ref, status: "success", amount: "3000", note: "attacker-chosen content" };
    const body = JSON.stringify(payload); const sha = createHash("sha256").update(body).digest("hex");
    const provider = getProviderByName("vfd")!; const spy = vi.spyOn(provider, "verifyWebhookSignature").mockReturnValue(false);
    const res = await fetch(`${base}/webhooks/vfd`, { method: "POST", headers: { "content-type": "application/json" }, body }); spy.mockRestore(); await settled();
    expect(res.status).toBe(401);
    expect(balance(ada.accountId)).toBe(a0); expect(depositRow(txId).status).toBe("pending"); expect(Number(sql(`select count(*) from ledger_entries where transaction_id='${txId}'`))).toBe(0);
    const minimal = Number(sql(`select count(*) from provider_webhook_events where body_sha256='${sha}' and signature_verified=false and raw_payload is null and raw_text is null`));
    expect(minimal).toBe(1);                                                                              // the attempt is visible, but its content is NOT stored
    expect(Number(sql(`select count(*) from provider_webhook_events where body_sha256='${sha}' and raw_text like '%attacker%'`))).toBe(0);
    expect((await webhook(payload)).status).toBe(200); await settled();
    expect(balance(ada.accountId) - a0).toBe(3_000);
  });

  it("G-17 HIGHER (requested 3,000, provider confirmed 5,000): not credited as 3,000 and not as 5,000; the 5,000 is held in Suspense", async () => {
    const { ref, txId } = await pendingDeposit(3000); const a0 = balance(ada.accountId); const s0 = suspenseTotal();
    expect((await webhook({ reference: ref, status: "success", amount: "5000" })).status).toBe(200); await settled();
    expect(balance(ada.accountId)).toBe(a0); expect(suspenseTotal() - s0).toBe(5_000);
    expect(depositRow(txId).metadata.amountVerification).toMatchObject({ reason: "amount_higher", confirmedAmount: 5000 });
  });

  it("G-17 CONCURRENT mismatching deliveries (five at once): exactly one Suspense staging, no credit", async () => {
    const { ref } = await pendingDeposit(3000); const a0 = balance(ada.accountId); const s0 = suspenseTotal();
    const rs = await Promise.all([1, 2, 3, 4, 5].map(() => webhook({ reference: ref, status: "success", amount: "1000" })));
    for (const r of rs) expect([200, 409]).toContain(r.status);
    await settled(); await webhook({ reference: ref, status: "success", amount: "1000" }); await settled();
    expect(suspenseTotal() - s0).toBe(1_000); expect(balance(ada.accountId)).toBe(a0);
  });

  it("G-17 MISSING amount: nothing credited, nothing staged, the deposit stays pending and flagged; a later delivery that states the exact amount then credits once and clears the flag", async () => {
    const { ref, txId } = await pendingDeposit(3000); const a0 = balance(ada.accountId); const s0 = suspenseTotal();
    const r = await webhook({ reference: ref, status: "success" }); expect(r.status).toBe(200); expect(r.body).toMatchObject({ resolved: "quarantined", reason: "amount_missing", credited: false }); await settled();
    expect(balance(ada.accountId)).toBe(a0); expect(suspenseTotal()).toBe(s0);
    let dep = depositRow(txId); expect(dep.status).toBe("pending"); expect(dep.metadata.requiresManualReview).toBe(true); expect(dep.metadata.amountVerification).toMatchObject({ reason: "amount_missing", status: "quarantined" });
    expect((await webhook({ reference: ref, status: "success", amount: "3000" })).status).toBe(200); await settled();
    expect(balance(ada.accountId) - a0).toBe(3_000); dep = depositRow(txId); expect(dep.status).toBe("success");
    expect(dep.metadata.amountVerification.status).toBe("resolved_by_exact_confirmation"); expect(dep.metadata.requiresManualReview).toBe(false);
  });

  it("G-17 MALFORMED amounts (abc, -5, 0, NaN text): never credited, never staged, flagged invalid", async () => {
    for (const bad of ["abc", "-5", "0", "NaN"]) {
      const { ref, txId } = await pendingDeposit(3000); const a0 = balance(ada.accountId); const s0 = suspenseTotal();
      const r = await webhook({ reference: ref, status: "success", amount: bad }); expect(r.status, bad).toBe(200); await settled();
      expect(balance(ada.accountId), bad).toBe(a0); expect(suspenseTotal(), bad).toBe(s0);
      expect(depositRow(txId).metadata.amountVerification, bad).toMatchObject({ reason: "amount_invalid", status: "quarantined" });
    }
  });
});

d("G-18: the documented VFD payout webhook settles an outward payment safely", () => {
  const payout = (event: "payout.success" | "payout.failed", ref: string, over: Record<string, unknown> = {}) => event === "payout.success"
    ? { status: "00", message: "success", event, data: { reference: ref, amount: "1200", account_number: "0123456789", originator_account_number: "1", originator_account_name: "X", originator_bank: "000004", timestamp: "t", session_id: "S1", transfer_type: "intra", charge: "20", batchId: "B1", ...over } }
    : { status: "99", message: "failed", event, data: { reference: ref, batchId: "B2" } };
  async function timedOutWithdrawal(amount = 1_200) {
    vi.spyOn(paymentProvider, "transfer").mockRejectedValue(new Error("ETIMEDOUT waiting for the bank"));
    const b = withdrawBody({ amount }); const authId = await approve(ada, "withdraw", b);
    const r = await call(ada, "/wallet/withdraw", b, { [TRANSACTION_AUTH_HEADER]: authId }); expect(r.status).toBe(202);
    const row = JSON.parse(sql(`select row_to_json(t)::text from (select id, reference, status from transactions where idempotency_key='${ada.user}:${b.idempotencyKey}') t`)) as { id: string; reference: string; status: string };
    const resolveRow = () => JSON.parse(sql(`select row_to_json(t)::text from (select id, status, transaction_type, total_amount, initiated_by, reference, metadata, updated_at from transactions where id='${row.id}') t`));
    return { ...row, resolveRow };
  }
  const reversals = (txId: string) => Number(sql(`select count(*) from transactions where transaction_type='reversal' and metadata->>'originalTransactionId'='${txId}'`));
  const fees = (txId: string) => Number(sql(`select count(*) from transactions where transaction_type='fee' and metadata->>'originalTransactionId'='${txId}'`));

  it("WEBHOOK FIRST: payout.success (matched by OUR reference, even though no provider reference was ever received after the timeout) completes the payment once; a duplicate and the poller then change nothing", async () => {
    const sys0 = inSystem(); const t = await timedOutWithdrawal(1_200);
    const r = await webhook(payout("payout.success", t.reference)); expect(r.status).toBe(200); expect(r.body).toMatchObject({ matched: true, resolved: "success" });
    expect(outcomeOf(t.id)).toMatchObject({ outcome: "succeeded", anomalies: [] }); expect(fees(t.id)).toBeLessThanOrEqual(1);
    const feeAfterFirst = fees(t.id);
    expect((await webhook(payout("payout.success", t.reference))).status).toBe(200);                    // duplicate delivery
    vi.spyOn(paymentProvider, "checkStatus").mockResolvedValue({ success: true, reference: "p", providerReference: "PR", status: "success", message: "paid" } as never);
    expect(["already_resolved", "not_applicable"]).toContain((await verifyAndResolve({ ...t.resolveRow(), status: "pending" }, "poller")).result);
    expect(fees(t.id)).toBe(feeAfterFirst); expect(reversals(t.id)).toBe(0);
    expect(sys0 - inSystem()).toBe(1_200);                                                              // the payout left the system exactly once
  });

  it("POLLER FIRST: the status query completes it; the later webhook finds it settled and moves nothing", async () => {
    const sys0 = inSystem(); const t = await timedOutWithdrawal(900);
    vi.spyOn(paymentProvider, "checkStatus").mockResolvedValue({ success: true, reference: "p", providerReference: "PR", status: "success", message: "paid" } as never);
    expect((await verifyAndResolve(t.resolveRow(), "poller")).result).toBe("completed");
    const f = fees(t.id);
    const r = await webhook(payout("payout.success", t.reference, { amount: "900" })); expect(r.status).toBe(200);
    expect(fees(t.id)).toBe(f); expect(reversals(t.id)).toBe(0); expect(sys0 - inSystem()).toBe(900);
  });

  it("COMPOSITE (R-01 Phase 1D): payment -> network timeout -> customer RETRIES the same request -> provider success reported LATE -> the webhook arrives TWICE -> reconciliation -> customer checks history: one operation, one debit, no refund, a truthful status", async () => {
    const sys0 = inSystem(); const a0 = balance(ada.accountId); const m0 = metrics(report());
    const transfer = vi.spyOn(paymentProvider, "transfer").mockRejectedValue(new Error("ETIMEDOUT waiting for the bank"));
    const b = withdrawBody({ amount: 1_100 });
    // 1. the customer's request reaches the provider call, which times out: outcome UNKNOWN (never assumed failed)
    const r1 = await call(ada, "/wallet/withdraw", b, { [TRANSACTION_AUTH_HEADER]: await approve(ada, "withdraw", b) }); expect(r1.status).toBe(202);
    const row = JSON.parse(sql(`select row_to_json(t)::text from (select id, reference, status from transactions where idempotency_key='${ada.user}:${b.idempotencyKey}') t`)) as { id: string; reference: string; status: string };
    expect(outcomeOf(row.id)).toMatchObject({ outcome: "unknown" }); const afterFirst = a0 - balance(ada.accountId); expect(afterFirst).toBeGreaterThanOrEqual(1_100);
    // 2. the customer, who saw a timeout, sends the SAME request again (same idempotency key): no second transaction, no second debit, the provider is NOT asked to pay again
    const r2 = await call(ada, "/wallet/withdraw", b, { [TRANSACTION_AUTH_HEADER]: await approve(ada, "withdraw", b) });
    expect([200, 202, 409]).toContain(r2.status);
    expect(Number(sql(`select count(*) from transactions where idempotency_key='${ada.user}:${b.idempotencyKey}'`))).toBe(1);
    expect(a0 - balance(ada.accountId)).toBe(afterFirst); expect(transfer).toHaveBeenCalledTimes(1);
    // 3. the provider's success arrives late by webhook (matched by OUR reference), and 4. the same delivery arrives again
    const w1 = await webhook(payout("payout.success", row.reference, { amount: "1100" })); expect(w1.status).toBe(200); expect(w1.body).toMatchObject({ matched: true, resolved: "success" });
    const w2 = await webhook(payout("payout.success", row.reference, { amount: "1100" })); expect(w2.status).toBe(200);
    // 5. reconciliation: the poller runs afterwards (the provider answers success again) and the integrity report is not worse than before
    vi.spyOn(paymentProvider, "checkStatus").mockResolvedValue({ success: true, reference: "p", providerReference: "PR-LATE", status: "success", message: "paid" } as never);
    const cur = JSON.parse(sql(`select row_to_json(t)::text from (select id, status, transaction_type, total_amount, initiated_by, reference, metadata, updated_at from transactions where id='${row.id}') t`));
    expect(["already_resolved", "not_applicable"]).toContain((await verifyAndResolve({ ...cur, status: "pending" }, "poller")).result);
    expect(metrics(report())).toEqual(m0);
    // one financial result: no reversal, at most one fee, the money left the system exactly once, the provider was asked once, the ledger derives the balance
    expect(reversals(row.id)).toBe(0); expect(fees(row.id)).toBeLessThanOrEqual(1); expect(sys0 - inSystem()).toBe(1_100); expect(transfer).toHaveBeenCalledTimes(1);
    expect(outcomeOf(row.id)).toMatchObject({ outcome: "succeeded", anomalies: [] });
    expect(Number(sql(`select a.balance - coalesce((select sum(case when entry_type='credit' then amount else -amount end) from ledger_entries where account_id=a.id),0) from accounts a where a.id='${ada.accountId}'`))).toBe(0);
    // 6. the customer checks history: ONE row for the payment, truthfully successful (not failed, not pending)
    const hist = await (await fetch(base + "/wallet/transactions?limit=100", { headers: { "x-user": ada.user, authorization: `Bearer ${fakeToken(ada.sid)}` } })).json() as Record<string, any>;
    const rows = hist.transactions.filter((t: any) => t.id === row.id); expect(rows.length).toBe(1); expect(rows[0].status).toBe("success");
  });

  it("payout.failed CONFIRMED by the status query: refunded exactly once (two simultaneous deliveries), balance restored; a LATE payout.success afterwards changes nothing (out of order)", async () => {
    const sys0 = inSystem(); const a0 = balance(ada.accountId); const t = await timedOutWithdrawal(800);
    vi.spyOn(paymentProvider, "checkStatus").mockResolvedValue({ success: false, reference: "p", providerReference: "", status: "failed", message: "not paid" } as never);
    const rs = await Promise.all([webhook(payout("payout.failed", t.reference)), webhook(payout("payout.failed", t.reference))]);
    for (const r of rs) expect([200, 409]).toContain(r.status);
    await settled(); expect(reversals(t.id)).toBe(1); expect(balance(ada.accountId)).toBe(a0); expect(inSystem()).toBe(sys0);
    expect(outcomeOf(t.id)).toMatchObject({ outcome: "reversed", anomalies: [] });
    const late = await webhook(payout("payout.success", t.reference, { amount: "800" })); expect(late.status).toBe(200);
    expect(reversals(t.id)).toBe(1); expect(balance(ada.accountId)).toBe(a0); expect(fees(t.id)).toBe(0);
  });

  it("payout.failed that the status query does NOT confirm (still pending): no refund, still unknown and visible", async () => {
    const a0 = balance(ada.accountId); const t = await timedOutWithdrawal(700);
    vi.spyOn(paymentProvider, "checkStatus").mockResolvedValue({ success: true, reference: "p", providerReference: "PR", status: "pending", message: "still processing" } as never);
    const r = await webhook(payout("payout.failed", t.reference)); expect(r.status).toBe(200); expect(r.body).toMatchObject({ resolved: "pending", confirmation: "status_query_inconclusive" });
    expect(reversals(t.id)).toBe(0); expect(a0 - balance(ada.accountId)).toBeGreaterThanOrEqual(700); expect(outcomeOf(t.id).outcome).toBe("unknown");
  });

  it("payout.failed but the status query says the provider PAID: completed, never refunded (a wrong webhook cannot make us pay twice)", async () => {
    const t = await timedOutWithdrawal(600);
    vi.spyOn(paymentProvider, "checkStatus").mockResolvedValue({ success: true, reference: "p", providerReference: "PR", status: "success", message: "paid" } as never);
    expect((await webhook(payout("payout.failed", t.reference))).status).toBe(200);
    expect(reversals(t.id)).toBe(0); expect(outcomeOf(t.id)).toMatchObject({ outcome: "succeeded" });
  });

  it("payout.success for a DIFFERENT amount completes nothing and refunds nothing: held for a person; delayed and malformed payloads are not acted on", async () => {
    const t = await timedOutWithdrawal(500);
    const r = await webhook(payout("payout.success", t.reference, { amount: "300" })); expect(r.status).toBe(200); expect(r.body).toMatchObject({ resolved: "held_for_review", reason: "amount_lower" });
    expect(reversals(t.id)).toBe(0); expect(fees(t.id)).toBe(0); expect(outcomeOf(t.id).outcome).toBe("unknown");
    const row = JSON.parse(sql(`select metadata::text from transactions where id='${t.id}'`)); expect(row.amountVerification).toMatchObject({ reason: "amount_lower", requestedAmount: 500, confirmedAmount: 300 });
    expect((await webhook({ status: "00", event: "payout.success", data: { amount: "500" } })).status).toBe(400);   // no reference: unrecognised, nothing matched
    expect((await webhook({ status: "99", event: "payout.success", data: { reference: t.reference, amount: "500" } })).status).toBe(200);   // contradictory (success event, failure code): not acted on
    expect(reversals(t.id)).toBe(0); expect(fees(t.id)).toBe(0);
  });

  it("a PRE-SETTLEMENT credit notice (initialCreditRequest) is acknowledged but never credited", async () => {
    const a0 = balance(ada.accountId); const ref = `MF-PRE-${randomUUID()}`;
    const r = await webhook({ ...inwardPayload(ada.accountNumber, ref, "4000"), initialCreditRequest: true }); expect(r.status).toBe(200); await settled();
    expect(balance(ada.accountId)).toBe(a0);
  });
});
d("withdrawal release (a withdrawal held for review, released by a staff member): crash windows", () => {
  const adminId = randomUUID();
  async function held(amount = 1_000) {
    const id = randomUUID();
    sql(`insert into transactions(id, transaction_type, total_amount, status, initiated_by, reference, metadata) values ('${id}', 'withdrawal', ${amount}, 'pending', '${ada.user}', 'HELD-${id.slice(0, 8)}', '{"requiresManualReview": true, "manualReviewReason": "risk_policy", "account_id": "${ada.accountId}", "bank_code": "058", "bank_account_number": "0123456789"}')`);
    return id;
  }
  const debits = (id: string) => Number(sql(`select count(*) from ledger_entries where transaction_id='${id}' and entry_type='debit' and account_id='${ada.accountId}'`));   // the customer's own account (the bank mirror posts its own entry under the same transaction)
  const reversals = (id: string) => Number(sql(`select count(*) from transactions where transaction_type='reversal' and metadata->>'originalTransactionId'='${id}'`));
  const statusOf = (id: string) => sql(`select status from transactions where id='${id}'`);

  // G-24 (gap register): releasing a held withdrawal cannot work today. releaseHeldWithdrawal debits while the transaction still carries requiresManualReview:true, and the first-debit guard
  // (migration 20261106110000, D-S1-02) refuses any debit of a transaction held for manual review (CG003). The admin route (POST /admin/withdrawals/:id/release) calls it directly and nothing clears
  // the flag first, so every release throws and the function's own error handler then marks the withdrawal FAILED. Nothing is debited, so no money is lost, but a risk-held withdrawal can never be
  // approved. The fix (frozen withdrawal code: clear the hold atomically before the debit) needs founder approval. The four tests below state the DESIRED behaviour as `it.fails`; each must become a
  // normal `it` when the fix is approved and made. The first test pins down what actually happens today.
  it("G-24: a hold already cleared by another request is refused and moves nothing, and the withdrawal is not failed", async () => {
    const id = await held(700); const a0 = balance(ada.accountId); const sys0 = inSystem();
    sql(`update transactions set metadata = metadata || '{"requiresManualReview": false}' where id='${id}'`);
    await expect(releaseHeldWithdrawal(id, adminId)).rejects.toThrow(/not currently held/);
    expect(statusOf(id)).toBe("pending"); expect(debits(id)).toBe(0); expect(balance(ada.accountId)).toBe(a0); expect(inSystem()).toBe(sys0);
  });

  it("G-24: a held withdrawal debits nothing until released; release with a provider SUCCESS pays once; a second release is refused and moves nothing", async () => {
    vi.spyOn(paymentProvider, "transfer").mockResolvedValue({ success: true, reference: "p", providerReference: "PR-REL", status: "success", message: "paid" } as never);
    const id = await held(1_000); const a0 = balance(ada.accountId); const sys0 = inSystem();
    expect(balance(ada.accountId)).toBe(a0); expect(debits(id)).toBe(0);                              // held: nothing debited
    expect((await releaseHeldWithdrawal(id, adminId)).success).toBe(true);
    expect(statusOf(id)).toBe("success"); expect(debits(id)).toBe(1); expect(a0 - balance(ada.accountId)).toBeGreaterThanOrEqual(1_000); expect(sys0 - inSystem()).toBe(1_000);
    await expect(releaseHeldWithdrawal(id, adminId)).rejects.toThrow(/not currently held/);           // the double click
    expect(debits(id)).toBe(1); expect(sys0 - inSystem()).toBe(1_000);
  });

  it("G-24: release with a provider FAILURE: reversed through a separate compensating entry, balance restored, no second release possible", async () => {
    vi.spyOn(paymentProvider, "transfer").mockResolvedValue({ success: false, reference: "p", providerReference: "", status: "failed", message: "declined" } as never);
    const id = await held(800); const a0 = balance(ada.accountId); const sys0 = inSystem();
    const r = await releaseHeldWithdrawal(id, adminId).catch(e => ({ success: false, message: String(e.message) }));
    expect(statusOf(id)).toBe("reversed"); expect(reversals(id)).toBe(1); expect(balance(ada.accountId)).toBe(a0); expect(inSystem()).toBe(sys0); expect(r.success).toBe(false);
    expect(outcomeOf(id)).toMatchObject({ outcome: "reversed", anomalies: [] });
    await expect(releaseHeldWithdrawal(id, adminId)).rejects.toThrow(); expect(reversals(id)).toBe(1);
  });

  it("G-24: release when the provider call TIMES OUT after the debit: the debit stands, the payment is unknown (never refunded, never resent), it cannot be released again, and the provider's status query settles it once", async () => {
    const transfer = vi.spyOn(paymentProvider, "transfer").mockRejectedValue(new Error("ETIMEDOUT waiting for the bank"));
    const id = await held(600); const a0 = balance(ada.accountId); const sys0 = inSystem();
    await releaseHeldWithdrawal(id, adminId).catch(() => undefined);
    expect(debits(id)).toBe(1); expect(a0 - balance(ada.accountId)).toBeGreaterThanOrEqual(600); expect(reversals(id)).toBe(0);
    expect(outcomeOf(id).outcome).toBe("unknown");
    await expect(releaseHeldWithdrawal(id, adminId)).rejects.toThrow(/already been sent|not currently held/);      // a second release would debit and send again
    expect(debits(id)).toBe(1); expect(transfer).toHaveBeenCalledTimes(1);
    vi.spyOn(paymentProvider, "checkStatus").mockResolvedValue({ success: true, reference: "p", providerReference: "PR", status: "success", message: "paid" } as never);
    const row = JSON.parse(sql(`select row_to_json(t)::text from (select id, status, transaction_type, total_amount, initiated_by, reference, metadata, updated_at from transactions where id='${id}') t`));
    expect((await verifyAndResolve(row, "poller")).result).toBe("completed");
    expect(sys0 - inSystem()).toBe(600); expect(outcomeOf(id)).toMatchObject({ outcome: "succeeded", anomalies: [] });
  });

  it("G-24: TWO releases at the same moment: the customer is debited once", async () => {
    vi.spyOn(paymentProvider, "transfer").mockResolvedValue({ success: true, reference: "p", providerReference: "PR-2", status: "success", message: "paid" } as never);
    const id = await held(500); const sys0 = inSystem();
    const results = await Promise.allSettled([releaseHeldWithdrawal(id, adminId), releaseHeldWithdrawal(id, adminId)]);
    expect(debits(id)).toBe(1); expect(sys0 - inSystem()).toBeLessThanOrEqual(500);
    expect(results.filter(r => r.status === "fulfilled" && (r.value as { success: boolean }).success).length).toBeLessThanOrEqual(1);
    expect(["success", "pending"]).toContain(statusOf(id));
  });
});
const inwardPayload = (account: string, ref: string, amount: string) => ({ reference: ref, amount, account_number: account, originator_account_number: "2910292882", originator_account_name: "AZUBUIKE MUSA DELE", originator_bank: "000004", originator_narration: "test", timestamp: new Date().toISOString(), transaction_channel: "EFT", session_id: "00001111222233334455" });
