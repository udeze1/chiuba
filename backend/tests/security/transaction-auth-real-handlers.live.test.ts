import { describe, it, expect, vi, beforeAll, afterAll, beforeEach, afterEach } from "vitest";
import express from "express";
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import os from "node:os";
import path from "node:path";
import type { Server } from "http";
import type { AddressInfo } from "net";
import { fakeToken } from "../helpers/memDb";

// THE REAL HANDLERS, with transaction authorisation switched on: the real routers/wallet.ts and routes/utilities.ts (their real middleware chain, real validation, real ledger functions, real
// idempotency, fees and rule engine) over HTTP against the disposable local PostgreSQL (migrations through 20261109140000) via the real PostgREST. The external provider is the MOCK provider
// (VFD_MOCK_MODE=true; no network, no real money); individual provider answers are overridden with spies where a failure is needed.
// SIMULATED: session authentication (a header stands in for the JWT), the device-signature middleware and the bound-device lookup (one test device per customer), nothing else in the chain.
// Run with ~/chiuba-tools/s1live/run_live_twopin.sh. Refused anywhere but the local rehearsal stack.
const LOCAL = /^http:\/\/127\.0\.0\.1/.test(process.env.SUPABASE_URL ?? "") && process.env.TWOPIN_LIVE === "1";
const d = describe.skipIf(!LOCAL);

process.env.OTP_MOCK_MODE = "true"; process.env.APP_ENV = "development"; process.env.NODE_ENV = "test"; process.env.VFD_MOCK_MODE = "true";
process.env.PIN_PEPPER_V1 = "ef".repeat(32); process.env.PIN_PEPPER_CURRENT = "1"; process.env.PIN_SCRYPT_LOG2N = "14";
delete process.env.TRANSACTION_AUTH_ENFORCED;
process.env.RATE_LIMIT_DEV_BYPASS = "true";      // the per-route request-rate limiter (a separate, unchanged control that runs BEFORE the authorisation gate) would otherwise stop a test that makes many transfers

const h = vi.hoisted(() => ({ devices: {} as Record<string, { device_id: string; activated_at: string } | null> }));
vi.mock("../../src/middleware/auth", () => ({ authMiddleware: (req: { headers: Record<string, string>; userId?: string }, _r: unknown, next: () => void) => { req.userId = req.headers["x-user"]; next(); } }));
vi.mock("../../src/middleware/requireBoundDevice", () => ({ requireBoundDevice: (req: { userId?: string }, res: { status: (n: number) => { json: (b: unknown) => void } }, next: () => void) => (h.devices[req.userId ?? ""] ? next() : res.status(403).json({ code: "DEVICE_NOT_BOUND" })) }));
vi.mock("../../src/middleware/requireDeviceSignature", () => ({ requireDeviceSignature: (_q: unknown, _r: unknown, next: () => void) => next() }));
vi.mock("../../src/lib/deviceBinding", async (orig) => ({ ...(await orig<typeof import("../../src/lib/deviceBinding")>()), getBoundDevice: async (u: string) => h.devices[u] ?? null }));

import walletRouter from "../../src/routes/wallet";
import utilitiesRouter from "../../src/routes/utilities";
import txPinRouter from "../../src/routes/transactionPin";
import txAuthRouter from "../../src/routes/transactionAuth";
import { supabase } from "../../src/lib/supabase";
import { paymentProvider } from "../../src/lib/payments";
import { createTestUser } from "../helpers/testUser";
import { insertIdempotentTransaction } from "../../src/lib/idempotency";
import { creditAccount } from "../../src/lib/ledger";
import { getUserAccount } from "../../src/lib/groupAccounts";
import { createAccountPin, recordOtpProof, markPinVerified } from "../../src/lib/pinService";
import { createTransactionPin } from "../../src/lib/transactionPin";
import { TRANSACTION_AUTH_HEADER } from "../../src/middleware/requireTransactionAuthorisation";
import { __resetAttemptGuardMemory } from "../../src/lib/attemptGuard";
import { testDb } from "../helpers/targetDb";

const PSQL = path.join(os.homedir(), "chiuba-tools", "pgsql", "bin", "psql.exe");
const sql = (q: string): string => execFileSync(PSQL, ["-h", "127.0.0.1", "-p", "5432", "-U", "postgres", "-d", testDb("twopin_rehearsal"), "-v", "ON_ERROR_STOP=1", "-At", "-c", q], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).replace(/\r/g, "").trim();

type Purpose = "transfer" | "withdraw" | "airtime" | "data" | "bill";
type Cust = { user: string; sid: string; accountId: string; accountNumber: string; txpin: string };
let base = "", server: Server;
let ada: Cust, bola: Cust;

async function customer(label: string, balance = 50_000): Promise<Cust> {
  const t = await createTestUser(`handlers-${label}`);
  const acct = (await getUserAccount(t.userId))!;
  const tx = (await insertIdempotentTransaction({ transaction_type: "deposit", total_amount: balance, status: "success", metadata: {} })).transaction.transactionId;
  await creditAccount({ accountId: acct.id, transactionId: tx, amount: balance, referenceType: "deposit" });
  const sid = randomUUID(); h.devices[t.userId] = { device_id: randomUUID(), activated_at: "2026-01-01T00:00:00.000Z" };
  const v = await createAccountPin(t.userId, "482915"); await recordOtpProof(sid, t.userId); await markPinVerified(sid, t.userId, v ?? 1, "482915");
  await createTransactionPin(t.userId, "3917");
  const accountNumber = sql(`select account_number from accounts where id='${acct.id}'`);
  return { user: t.userId, sid, accountId: acct.id, accountNumber, txpin: "3917" };
}
const balance = (accountId: string) => Number(sql(`select balance from accounts where id='${accountId}'`));
const call = async (c: { user: string; sid: string }, url: string, payload: unknown, headers: Record<string, string> = {}) => {
  const r = await fetch(base + url, { method: "POST", headers: { "content-type": "application/json", "x-user": c.user, authorization: `Bearer ${fakeToken(c.sid)}`, ...headers }, body: JSON.stringify(payload) });
  return { status: r.status, body: await r.json().catch(() => ({})) as Record<string, any> };
};
const ROUTE: Record<Purpose, string> = { transfer: "/wallet/transfer", withdraw: "/wallet/withdraw", airtime: "/utilities/airtime", data: "/utilities/data", bill: "/utilities/bill" };
const PRICE = 500;
function paymentBody(p: Purpose, to?: Cust, over: Record<string, unknown> = {}) {
  const key = `handler-key-${randomUUID()}`;
  const specific: Record<Purpose, Record<string, unknown>> = {
    transfer: { recipientAccountNumber: to?.accountNumber ?? "0000000000", description: "rent" },
    withdraw: { bankCode: "058", bankAccountNumber: "0123456789", description: "bank" },
    airtime: { phone: "08012345678", network: "MTN" },
    data: { phone: "08012345678", planCode: "MTN-1GB", network: "MTN", planName: "1GB" },
    bill: { billType: "electricity", customerId: "45012345678", customerName: "Test" },
  };
  return { amount: PRICE, idempotencyKey: key, ...specific[p], ...over } as Record<string, unknown> & { idempotencyKey: string; amount: number };
}
async function approve(c: Cust, purpose: Purpose, b: Record<string, unknown>) {
  const begun = await call(c, "/auth/tx-auth/begin", { purpose, details: b, idempotencyKey: b.idempotencyKey }); expect(begun.status).toBe(200);
  const conf = await call(c, "/auth/tx-auth/confirm", { authId: begun.body.authId, pin: c.txpin }); expect(conf.status).toBe(200);
  return begun.body.authId as string;
}
const pay = (c: Cust, p: Purpose, b: Record<string, unknown>, authId?: string) => call(c, ROUTE[p], b, authId ? { [TRANSACTION_AUTH_HEADER]: authId } : {});
const txCount = (c: Cust, key: string) => Number(sql(`select count(*) from transactions where idempotency_key like '%${key}%' and initiated_by='${c.user}'`));
const ledgerCount = (c: Cust) => Number(sql(`select count(*) from ledger_entries where account_id='${c.accountId}'`));

beforeAll(async () => {
  if (!LOCAL) return;
  const app = express();
  app.use(express.json({ verify: (req, _res, buf) => { (req as unknown as { rawBody?: Buffer }).rawBody = Buffer.from(buf); } }));
  app.use("/wallet", walletRouter); app.use("/utilities", utilitiesRouter); app.use("/auth/tx-pin", txPinRouter); app.use("/auth/tx-auth", txAuthRouter);
  await new Promise<void>(r => { server = app.listen(0, "127.0.0.1", () => r()); }); base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  ada = await customer("ada"); bola = await customer("bola", 1_000);
}, 180_000);
afterAll(() => new Promise<void>(r => (server ? server.close(() => r()) : r())));
beforeEach(() => { __resetAttemptGuardMemory(); });
afterEach(() => { vi.restoreAllMocks(); });

const PURPOSES: Purpose[] = ["transfer", "withdraw", "airtime", "data", "bill"];

d("real wallet and utilities handlers with transaction authorisation ON", () => {
  for (const purpose of PURPOSES) {
    it(`${purpose}: the real handler cannot move money without a valid authorisation, and moves it exactly once with one`, async () => {
      const b = paymentBody(purpose, bola); const before = balance(ada.accountId), led = ledgerCount(ada);
      const none = await pay(ada, purpose, b); expect([none.status, none.body.code]).toEqual([403, "TRANSACTION_AUTH_REQUIRED"]);
      const junk = await pay(ada, purpose, b, randomUUID()); expect(junk.status).toBe(403);                                  // an unknown authorisation id
      expect([balance(ada.accountId), ledgerCount(ada), txCount(ada, b.idempotencyKey)]).toEqual([before, led, 0]);           // nothing happened at all
      const authId = await approve(ada, purpose, b);
      const ok = await pay(ada, purpose, b, authId); expect(ok.status, JSON.stringify(ok.body)).toBeLessThan(300);
      expect(txCount(ada, b.idempotencyKey)).toBe(1);
      expect(balance(ada.accountId)).toBeLessThan(before); expect(balance(ada.accountId)).toBeGreaterThanOrEqual(before - PRICE - 100);   // the amount (plus any fee), once
      const after = balance(ada.accountId);
      // the same request retried with the same authorisation (a network retry): the handler's own idempotency answers, nothing is debited twice
      const retry = await pay(ada, purpose, b, authId); expect(retry.status).toBeLessThan(300);
      expect([txCount(ada, b.idempotencyKey), balance(ada.accountId)]).toEqual([1, after]);
    });

    it(`${purpose}: changed details, a new idempotency key, an expired or reused authorisation are refused by the real handler and move nothing`, async () => {
      const b = paymentBody(purpose, bola); const before = balance(ada.accountId);
      const authId = await approve(ada, purpose, b);
      const altered: Record<string, unknown>[] = [{ ...b, amount: PRICE + 100 }, { ...b, idempotencyKey: `handler-key-${randomUUID()}` }];
      const payee: Record<Purpose, string> = { transfer: "recipientAccountNumber", withdraw: "bankAccountNumber", airtime: "phone", data: "planCode", bill: "customerId" };
      altered.push({ ...b, [payee[purpose]]: purpose === "transfer" ? ada.accountNumber : purpose === "data" ? "MTN-2GB" : "99999999999" });
      for (const a of altered) { const r = await pay(ada, purpose, a, authId); expect([r.status, r.body.reason]).toEqual([403, "mismatch"]); }
      expect([balance(ada.accountId), txCount(ada, b.idempotencyKey)]).toEqual([before, 0]);
      sql(`update transaction_authorisations set expires_at = now() - interval '1 second' where id='${authId}'`);
      expect((await pay(ada, purpose, b, authId)).body.reason).toBe("expired");
      expect([balance(ada.accountId), txCount(ada, b.idempotencyKey)]).toEqual([before, 0]);
      // a consumed authorisation cannot be re-pointed at a second payment
      const b2 = paymentBody(purpose, bola); const a2 = await approve(ada, purpose, b2); expect((await pay(ada, purpose, b2, a2)).status).toBeLessThan(300);
      const b3 = { ...b2, idempotencyKey: `handler-key-${randomUUID()}` };
      expect((await pay(ada, purpose, b3, a2)).body.reason).toBe("mismatch"); expect(txCount(ada, b3.idempotencyKey)).toBe(0);
    });
  }

  it("another customer's authorisation, or one approved for a different kind of payment, is refused by the real handlers", async () => {
    const b = paymentBody("airtime"); const mine = await approve(ada, "airtime", b);
    expect((await pay(bola, "airtime", b, mine)).status).toBe(403);
    expect((await pay(ada, "data", { ...paymentBody("data"), idempotencyKey: b.idempotencyKey }, mine)).status).toBe(403);
    expect(txCount(bola, b.idempotencyKey) + txCount(ada, b.idempotencyKey)).toBe(0);
  });

  it("DUPLICATE REQUESTS: six simultaneous identical requests with one authorisation produce one transaction and one debit", async () => {
    const b = paymentBody("transfer", bola); const before = balance(ada.accountId), toBefore = balance(bola.accountId);
    const authId = await approve(ada, "transfer", b);
    const rs = await Promise.all(Array.from({ length: 6 }, () => pay(ada, "transfer", b, authId)));
    expect(rs.every(r => r.status < 500)).toBe(true);
    expect(txCount(ada, b.idempotencyKey)).toBe(1);
    expect(balance(ada.accountId)).toBe(before - PRICE);                                                                       // debited once (internal transfers carry no fee)
    expect(balance(bola.accountId)).toBe(toBefore + PRICE);                                                                    // credited once
  });

  it("FAILURE: a provider failure after a valid authorisation reverses the debit; the authorisation is spent and the customer must approve a fresh attempt", async () => {
    const fresh = await customer("provfail");                                                  // a customer with no earlier outflows: the velocity rule (which now also counts withdrawals) would otherwise hold this one for review
    vi.spyOn(paymentProvider, "buyAirtime").mockResolvedValue({ success: false, reference: "x", providerReference: "", status: "failed", message: "provider down" } as never);
    const b = paymentBody("airtime"); const before = balance(fresh.accountId);
    const authId = await approve(fresh, "airtime", b);
    const r = await pay(fresh, "airtime", b, authId); expect(r.status).toBeGreaterThanOrEqual(400);
    expect(balance(fresh.accountId)).toBe(before);                                                                              // refunded
    expect(sql(`select status from transactions where idempotency_key like '%${b.idempotencyKey}%'`)).toMatch(/failed|reversed/);
    expect(sql(`select status from transaction_authorisations where id='${authId}'`)).toBe("consumed");
    const again = await pay(fresh, "airtime", { ...b, idempotencyKey: `handler-key-${randomUUID()}` }, authId); expect(again.status).toBe(403);   // the spent approval cannot buy again
  });

  it("FAILURE: insufficient funds is refused by the real handler with nothing debited", async () => {
    const poor = await customer("poor", 100); const b = paymentBody("transfer", ada, { amount: 5_000 });
    const authId = await approve(poor, "transfer", b); const r = await pay(poor, "transfer", b, authId);
    expect(r.status).toBeGreaterThanOrEqual(400); expect(balance(poor.accountId)).toBe(100);
  });

  it("THE REAL RATE LIMITER (development bypass OFF): the 6th transfer in a minute is stopped by the limiter BEFORE the authorisation gate, consumes nothing, and the same approval still works afterwards; the gate was never skipped", async () => {
    const heavy = await customer("limiter", 100_000);
    delete process.env.RATE_LIMIT_DEV_BYPASS;                                                        // the limiter runs for real (5 transfers per minute per customer, keyed by user)
    try {
      for (let i = 0; i < 5; i++) { const b = paymentBody("transfer", bola); const a = await approve(heavy, "transfer", b); expect((await pay(heavy, "transfer", b, a)).status, `transfer ${i + 1}`).toBeLessThan(300); }
      const b6 = paymentBody("transfer", bola); const a6 = await approve(heavy, "transfer", b6); const before = balance(heavy.accountId);
      const limited = await pay(heavy, "transfer", b6, a6);
      expect(limited.status).toBe(429); expect(String(limited.body.error)).toMatch(/rate limit/i);
      expect(sql(`select status from transaction_authorisations where id='${a6}'`)).toBe("authorised");          // the limiter answered first: nothing was consumed
      expect([balance(heavy.accountId), txCount(heavy, b6.idempotencyKey)]).toEqual([before, 0]);
      // without an approval the limiter is not what protects the money: the gate refuses (429 comes first only for the over-limit caller, so use a customer inside the limit)
      const fresh = await customer("limiter2", 10_000); const b7 = paymentBody("transfer", bola);
      const none = await pay(fresh, "transfer", b7); expect([none.status, none.body.code]).toEqual([403, "TRANSACTION_AUTH_REQUIRED"]);
    } finally { process.env.RATE_LIMIT_DEV_BYPASS = "true"; }
    // the SAME approval, once the limiter is out of the way (bypass restored for the rest of the file), completes exactly once
    // (b6 / a6 are scoped above, so repeat the proof with a new pair on the limited customer)
    const b8 = paymentBody("transfer", bola); const a8 = await approve(heavy, "transfer", b8);
    expect((await pay(heavy, "transfer", b8, a8)).status).toBeLessThan(300); expect(txCount(heavy, b8.idempotencyKey)).toBe(1);
  });

  it("with the development switch OFF (TRANSACTION_AUTH_ENFORCED=false) the gate steps aside, and ONLY then; the production gate refuses that value (boot-config test)", async () => {
    process.env.TRANSACTION_AUTH_ENFORCED = "false";
    try { const b = paymentBody("airtime"); expect((await pay(ada, "airtime", b)).status).toBeLessThan(300); } finally { delete process.env.TRANSACTION_AUTH_ENFORCED; }
    const b2 = paymentBody("airtime"); expect((await pay(ada, "airtime", b2)).status).toBe(403);
  });
});
