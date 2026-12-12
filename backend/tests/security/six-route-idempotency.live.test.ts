import { describe, it, expect, vi, beforeAll, afterAll, beforeEach, afterEach } from "vitest";
import express from "express";
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import os from "node:os";
import path from "node:path";
import type { Server } from "http";
import type { AddressInfo } from "net";
import { fakeToken } from "../helpers/memDb";

// LR-057 / OW-83 (Day 15): STRICT idempotency on the six payment-authorised routes, proved over real HTTP against a disposable PostgreSQL (real PostgREST as service_role, real routers, real two-PIN authorisation, real ledger functions,
// the MOCK provider). SIMULATED: session authentication (a header), device checks. Nothing here touches Chiuba-dev or a live provider. Provider calls are counted by wrapping the mock provider's real methods (the call goes through).
// What is proved, for each of transfer, withdraw, airtime, data, bill and scheduled airtime: a missing, null, non-string, empty, whitespace-only, over-long or badly-formed key is refused 400 and NOTHING is created (no transaction, no debit,
// no provider call, no schedule); the begin-authorisation step refuses the same keys; a valid key is stored EXACTLY (namespaced by the user) ; the same request repeated (sequentially and three at once) moves money once and calls the
// provider once; different keys over identical details are two separate payments; a failed payment retried with the same key is replayed as failed with no second debit or provider call, and a new key is a new attempt.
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
import utilitiesRouter from "../../src/routes/utilities";
import txPinRouter from "../../src/routes/transactionPin";
import txAuthRouter from "../../src/routes/transactionAuth";
import { requestId } from "../../src/middleware/requestLogger";
import { requestContextMiddleware } from "../../src/lib/requestContext";
import { globalErrorHandler } from "../../src/middleware/errorHandler";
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

type Cust = { user: string; sid: string; accountId: string; accountNumber: string; txpin: string };
let base = "", server: Server; let bola: Cust;

async function customer(label: string, balance: number): Promise<Cust> {
  const t = await createTestUser(`sk-${label}`);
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
const key = () => `sk-key-${randomUUID()}`;
async function approve(c: Cust, purpose: string, b: Record<string, unknown>) {
  const begun = await call(c, "/auth/tx-auth/begin", { purpose, details: b, idempotencyKey: b.idempotencyKey });
  await call(c, "/auth/tx-auth/confirm", { authId: begun.body.authId, pin: c.txpin }); return begun.body.authId as string;
}
const settled = () => new Promise(r => setTimeout(r, 600));
const txByKey = (c: Cust, k: string) => sql(`select coalesce(string_agg(id::text, ','), '') from transactions where idempotency_key='${c.user}:${k}'`);
const txCountForUser = (c: Cust) => Number(sql(`select count(*) from transactions where initiated_by='${c.user}' and transaction_type <> 'deposit'`));
const schedCount = (c: Cust) => Number(sql(`select count(*) from scheduled_payments where user_id='${c.user}'`));
const attempts = (txId: string) => Number(sql(`select count(*) from transaction_attempts where transaction_id='${txId}'`));
const entries = (txId: string) => Number(sql(`select count(*) from ledger_entries where transaction_id='${txId}'`));

type R = { name: string; purpose: string; url: string; body: (k: string) => Record<string, unknown>; spy: "transfer" | "buyAirtime" | "buyData" | "payBill" | null; creates: "transaction" | "schedule"; moves: boolean };
const WEEK = () => new Date(Date.now() + 7 * 24 * 3600_000).toISOString();
const ROUTES: R[] = [
  { name: "wallet transfer", purpose: "transfer", url: "/wallet/transfer", body: (k) => ({ amount: 300, idempotencyKey: k, recipientAccountNumber: bola.accountNumber, description: "sk" }), spy: null, creates: "transaction", moves: true },
  { name: "wallet withdraw", purpose: "withdraw", url: "/wallet/withdraw", body: (k) => ({ amount: 1_000, idempotencyKey: k, bankCode: "058", bankAccountNumber: "0123456789", description: "bank" }), spy: "transfer", creates: "transaction", moves: true },
  { name: "airtime", purpose: "airtime", url: "/utilities/airtime", body: (k) => ({ phone: "08031234567", amount: 200, network: "MTN", idempotencyKey: k }), spy: "buyAirtime", creates: "transaction", moves: true },
  { name: "data", purpose: "data", url: "/utilities/data", body: (k) => ({ phone: "08051234567", planCode: "d2", planName: "1GB (1 Day)", amount: 300, network: "AIRTEL", idempotencyKey: k }), spy: "buyData", creates: "transaction", moves: true },
  { name: "bill", purpose: "bill", url: "/utilities/bill", body: (k) => ({ billType: "electricity", customerId: "45012345678", amount: 1_500, customerName: "Ada", idempotencyKey: k }), spy: "payBill", creates: "transaction", moves: true },
  { name: "scheduled airtime", purpose: "airtime_schedule", url: "/utilities/airtime/schedule", body: (k) => ({ phone: "08031234567", amount: 200, network: "MTN", scheduledFor: WEEK(), idempotencyKey: k }), spy: null, creates: "schedule", moves: false },
];
// requests whose key must be refused; JSON cannot carry undefined, so "missing" is the field being absent
const BAD: Array<[string, unknown, boolean]> = [["missing", undefined, true], ["null", null, false], ["a number", 12345, false], ["an object", { k: "v" }, false], ["an array", ["k"], false], ["empty string", "", false], ["whitespace only", "        ", false],
  ["tab and newline", "\t\n \r\t\n \r", false], ["129 characters", "a".repeat(129), false], ["a space inside", "idem 12345678", false], ["a slash", "idem/12345678", false], ["non-ASCII", "idém-12345678", false], ["leading space", " idem-12345678", false]];

beforeAll(async () => {
  if (!LOCAL) return;
  const app = express();
  app.use(requestId); app.use(requestContextMiddleware);
  app.use(express.json({ verify: (req, _res, buf) => { (req as unknown as { rawBody?: Buffer }).rawBody = Buffer.from(buf); } }));
  app.use("/wallet", walletRouter); app.use("/utilities", utilitiesRouter); app.use("/auth/tx-pin", txPinRouter); app.use("/auth/tx-auth", txAuthRouter);
  app.use(globalErrorHandler);
  await new Promise<void>(r => { server = app.listen(0, "127.0.0.1", () => r()); }); base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  bola = await customer("bola", 1_000);
}, 180_000);
afterAll(() => new Promise<void>(r => (server ? server.close(() => r()) : r())));
beforeEach(() => { __resetAttemptGuardMemory(); });
afterEach(async () => { vi.restoreAllMocks(); await settled(); });

describe.each(ROUTES)("six-route strict idempotency: $name", (rt) => {
  d("bad keys", () => {
    it("every missing, non-string, empty, whitespace-only, over-long or badly-formed key is refused 400 at the gate and NOTHING is created: no transaction, no debit, no provider call, no schedule", async () => {
      const ada = await customer(`t${Math.random().toString(36).slice(2,8)}`, 200_000);   // a FRESH customer per case: the risk rules hold repeated payments from one customer for review, which would mask what is tested here
      const spy = rt.spy ? vi.spyOn(paymentProvider, rt.spy) : null;
      const a0 = balance(ada.accountId), t0 = txCountForUser(ada), s0 = schedCount(ada);
      const goodKey = key(); const authId = await approve(ada, rt.purpose, rt.body(goodKey));   // a REAL authorisation for a valid payment: the bad-key request must still be refused
      for (const [label, bad, absent] of BAD) {
        const body = rt.body("placeholder-key"); if (absent) delete (body as any).idempotencyKey; else (body as any).idempotencyKey = bad;
        const r = await call(ada, rt.url, body, { [TRANSACTION_AUTH_HEADER]: authId });
        expect(r.status, label).toBe(400); expect(r.body.code, label).toBe("TRANSACTION_AUTH_INVALID_REQUEST");
      }
      expect(balance(ada.accountId)).toBe(a0); expect(txCountForUser(ada)).toBe(t0); expect(schedCount(ada)).toBe(s0);
      if (spy) expect(spy).not.toHaveBeenCalled();
    });
    it("the authorisation step (begin) refuses the same keys, so no authorisation can even be created for them", async () => {
      const ada = await customer(`t${Math.random().toString(36).slice(2,8)}`, 200_000);   // a FRESH customer per case: the risk rules hold repeated payments from one customer for review, which would mask what is tested here
      for (const [label, bad, absent] of BAD.filter(b => b[0] !== "missing" || true)) {
        const body = rt.body("placeholder-key"); if (absent) delete (body as any).idempotencyKey; else (body as any).idempotencyKey = bad;
        const begun = await call(ada, "/auth/tx-auth/begin", { purpose: rt.purpose, details: body, idempotencyKey: absent ? undefined : bad });
        expect(begun.status, label).toBe(400); expect(begun.body.authId, label).toBeUndefined();
      }
    });
  });

  d("valid key, replay, concurrency, different keys", () => {
    it("a valid key is stored EXACTLY (namespaced by the user), the same request repeated (sequential, then three at once) is one payment, and the provider is called at most once", async () => {
      const ada = await customer(`t${Math.random().toString(36).slice(2,8)}`, 200_000);   // a FRESH customer per case: the risk rules hold repeated payments from one customer for review, which would mask what is tested here
      const spy = rt.spy ? vi.spyOn(paymentProvider, rt.spy) : null;
      const k = key(); const body = rt.body(k); const authId = await approve(ada, rt.purpose, body); const hdr = { [TRANSACTION_AUTH_HEADER]: authId };
      const a0 = balance(ada.accountId); const t0 = txCountForUser(ada), s0 = schedCount(ada);
      const first = await call(ada, rt.url, body, hdr); expect(first.status, JSON.stringify(first.body)).toBeLessThan(300);
      const a1 = balance(ada.accountId);
      const second = await call(ada, rt.url, body, hdr); expect(second.status, JSON.stringify(second.body)).toBeLessThan(300);
      const burst = await Promise.all([call(ada, rt.url, body, hdr), call(ada, rt.url, body, hdr), call(ada, rt.url, body, hdr)]);
      for (const b of burst) expect(b.status, JSON.stringify(b.body)).toBeLessThan(500);
      if (rt.creates === "transaction") {
        const ids = txByKey(ada, k).split(",").filter(Boolean); expect(ids, "exactly one transaction holds this exact key").toHaveLength(1);
        expect(sql(`select idempotency_key from transactions where id='${ids[0]}'`), "the stored key is the client's key byte for byte, namespaced by the user").toBe(`${ada.user}:${k}`);
        expect(txCountForUser(ada) - t0, "one new payment transaction (plus at most its fee row)").toBeLessThanOrEqual(2);
        expect(entries(ids[0]), "one posting pair: " + JSON.stringify(first.body)).toBeGreaterThanOrEqual(2);
        if (spy) expect(spy.mock.calls.length, "the provider was asked once").toBe(1);
        if (spy) expect(attempts(ids[0])).toBeGreaterThanOrEqual(1);
      } else {
        expect(schedCount(ada) - s0, "one schedule however many times it was sent").toBe(1);
      }
      expect(a0 - a1, "the customer was charged on the first call").toBeGreaterThanOrEqual(rt.moves ? 1 : 0);
      expect(balance(ada.accountId), "and never again by the repeats").toBe(a1);
    });

    it("DIFFERENT keys over IDENTICAL payment details are two separate legitimate payments", async () => {
      const ada = await customer(`t${Math.random().toString(36).slice(2,8)}`, 200_000);   // a FRESH customer per case: the risk rules hold repeated payments from one customer for review, which would mask what is tested here
      const k1 = key(), k2 = key(); const b1 = rt.body(k1), b2 = rt.body(k2);
      const a0 = balance(ada.accountId); const s0 = schedCount(ada);
      const r1 = await call(ada, rt.url, b1, { [TRANSACTION_AUTH_HEADER]: await approve(ada, rt.purpose, b1) });
      const r2 = await call(ada, rt.url, b2, { [TRANSACTION_AUTH_HEADER]: await approve(ada, rt.purpose, b2) });
      expect(r1.status, JSON.stringify(r1.body)).toBeLessThan(300); expect(r2.status, JSON.stringify(r2.body)).toBeLessThan(300);
      if (rt.creates === "transaction") {
        expect(txByKey(ada, k1)).not.toBe(""); expect(txByKey(ada, k2)).not.toBe(""); expect(txByKey(ada, k1)).not.toBe(txByKey(ada, k2));
        expect(a0 - balance(ada.accountId), "charged twice: " + JSON.stringify([r1.body, r2.body])).toBeGreaterThanOrEqual(2 * (b1.amount as number));
      } else expect(schedCount(ada) - s0).toBe(2);
    });
  });
});

d("failed payment then retry (withdraw and airtime, the two with an external provider and a visible failure path)", () => {
  const CASES: Array<{ rt: R; spy: "transfer" | "buyAirtime" }> = [{ rt: ROUTES[1], spy: "transfer" }, { rt: ROUTES[2], spy: "buyAirtime" }];
  it.each(CASES)("$rt.name: a provider FAILURE leaves the customer whole; the same key and authorisation are replayed as failed with NO second debit or provider call; a NEW key is a new attempt that can succeed", async ({ rt, spy }) => {
    const ada = await customer(`t${Math.random().toString(36).slice(2,8)}`, 200_000);
    const failing = vi.spyOn(paymentProvider, spy).mockResolvedValue({ success: false, reference: "p", providerReference: "", status: "failed", message: "declined" } as never);
    const a0 = balance(ada.accountId);
    const k = key(); const body = rt.body(k); const authId = await approve(ada, rt.purpose, body); const hdr = { [TRANSACTION_AUTH_HEADER]: authId };
    await call(ada, rt.url, body, hdr);
    expect(balance(ada.accountId), "a failed payment leaves the balance as it was (compensated)").toBe(a0);
    const id = txByKey(ada, k); expect(id).not.toBe("");
    const callsAfterFirst = failing.mock.calls.length;
    const again = await call(ada, rt.url, body, hdr);
    expect(again.status, "the replay answers without charging").toBeLessThan(500);
    expect(balance(ada.accountId), "no second debit on replay").toBe(a0);
    expect(failing.mock.calls.length, "no second provider call on replay").toBe(callsAfterFirst);
    expect(txByKey(ada, k), "still exactly one transaction for that key").toBe(id);
    vi.restoreAllMocks();
    const k2 = key(); const b2 = rt.body(k2);
    const ok = await call(ada, rt.url, b2, { [TRANSACTION_AUTH_HEADER]: await approve(ada, rt.purpose, b2) });
    expect(ok.status, JSON.stringify(ok.body)).toBeLessThan(300); expect(balance(ada.accountId), "a new key is a new attempt and is charged").toBeLessThan(a0);
    expect(txByKey(ada, k2)).not.toBe(id);
  });
});

// Day 14 routes re-proved against the real stack (strict key + the environment guard are both in force here: APP_ENV=development, VFD_MOCK_MODE=true, NODE_ENV=test)
d("POST /wallet/deposit (Day 14 strict key): replay, concurrency, different keys, bad keys", () => {
  const dep = (c: Cust, k: unknown, over: Record<string, unknown> = {}) => call(c, "/wallet/deposit", { amount: 1_000, ...(k === undefined ? {} : { idempotencyKey: k }), ...over });
  it("the same key sent twice and three at once credits the customer ONCE (one transaction, one posting), stored exactly as sent", async () => {
    const c = await customer(`dep${Math.random().toString(36).slice(2, 7)}`, 1_000); const k = key(); const a0 = balance(c.accountId);
    const first = await dep(c, k); expect(first.status, JSON.stringify(first.body)).toBeLessThan(300);
    const rest = await Promise.all([dep(c, k), dep(c, k), dep(c, k)]); for (const r of rest) expect(r.status, JSON.stringify(r.body)).toBeLessThan(500);
    expect(await dep(c, k).then(r => r.status)).toBeLessThan(500);
    const ids = txByKey(c, k).split(",").filter(Boolean); expect(ids).toHaveLength(1);
    expect(sql(`select idempotency_key from transactions where id='${ids[0]}'`)).toBe(`${c.user}:${k}`);
    expect(balance(c.accountId) - a0, "credited once").toBe(1_000); expect(Number(sql(`select count(*) from ledger_entries where transaction_id='${ids[0]}' and account_id='${c.accountId}'`)), "exactly one posting to the customer").toBe(1);
  });
  it("different keys over identical details are two separate deposits", async () => {
    const c = await customer(`dep${Math.random().toString(36).slice(2, 7)}`, 1_000); const a0 = balance(c.accountId);
    expect((await dep(c, key())).status).toBeLessThan(300); expect((await dep(c, key())).status).toBeLessThan(300);
    expect(balance(c.accountId) - a0).toBe(2_000);
  });
  it("every bad key is refused 400 IDEMPOTENCY_KEY_INVALID and nothing is credited or created", async () => {
    const c = await customer(`dep${Math.random().toString(36).slice(2, 7)}`, 1_000); const a0 = balance(c.accountId); const t0 = txCountForUser(c);
    for (const [label, bad, absent] of BAD) { const r = await dep(c, absent ? undefined : bad); expect(r.status, label).toBe(400); expect(r.body.code, label).toBe("IDEMPOTENCY_KEY_INVALID"); }
    expect(balance(c.accountId)).toBe(a0); expect(txCountForUser(c)).toBe(t0);
  });
});
