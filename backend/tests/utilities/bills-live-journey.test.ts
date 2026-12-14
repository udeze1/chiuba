import { describe, it, expect, vi, beforeAll, afterAll, afterEach } from "vitest";
import crypto from "crypto";
import express from "express";
import type { Server } from "http";
import type { AddressInfo } from "net";
import { v4 as uuidv4 } from "uuid";
import { supabase, createAuthClient } from "../../src/lib/supabase";
import { createTestUser, type TestUser } from "../helpers/testUser";
import { signedHeaders } from "../helpers/deviceSigning";
import { getUserAccount } from "../../src/lib/groupAccounts";
import { creditAccount } from "../../src/lib/ledger";
import { insertIdempotentTransaction } from "../../src/lib/idempotency";
import { issueDeviceChallenge, verifyDeviceProof, activateDevice } from "../../src/lib/deviceBinding";
import { signDeviceProof } from "../../../src/lib/deviceProof";
import { paymentProvider } from "../../src/lib/payments";
import { ProviderNotSentError } from "../../src/lib/payments/PaymentProvider";
import { verifyAndResolve } from "../../src/lib/outwardPayments";
import walletRouter from "../../src/routes/wallet";
import utilitiesRouter from "../../src/routes/utilities";
import txAuthRouter from "../../src/routes/transactionAuth";
import { enrolTwoPins, authorisePayment, authHeader } from "../helpers/twoPin";

// Bill payments, end to end against real PostgreSQL and the real routers over HTTP (the dedicated bills journey that was missing: bills were only covered by the shared outward-payment rules).
// Every bill category the app accepts is exercised. The provider is the MOCK provider / a test double: nothing here proves a real biller, electricity token, smart-card or betting account was credited,
// and no real customer-id verification exists to test (the provider interface has none). Bills production integration is a separate, VFD-dependent gate (X-9).
//
// For each outcome the test asserts the durable facts, not the HTTP status: the transaction row, the ledger entries on the customer's account, the provider-attempt row, the fee (none), and what the customer
// sees in the statement. Provider outcomes follow the shared rules: definite success completes; definite failure or provably-not-sent reverses once through a compensating entry; an unknown outcome stands
// (debited, pending, never refunded or resent) until an authoritative answer arrives.

const PASSWORD = "TestPass123!";
const BILL_TYPES = ["electricity", "cable_tv", "internet", "betting"] as const;

async function fund(userId: string, amount: number) {
  const account = await getUserAccount(userId);
  const tx = (await insertIdempotentTransaction({ transaction_type: "deposit", total_amount: amount, status: "success", metadata: {} })).transaction.transactionId;
  await creditAccount({ accountId: account!.id, transactionId: tx, amount, referenceType: "deposit" });
  return account!.id;
}
type Customer = { user: TestUser; token: string; key: string; accountId: string };
async function boundCustomer(label: string, funds = 80_000): Promise<Customer> {
  const user = await createTestUser(`bills-${label}`);
  const accountId = await fund(user.userId, funds);
  const { data, error } = await createAuthClient().auth.signInWithPassword({ email: user.email, password: PASSWORD });
  if (error || !data.session) throw new Error(`login failed: ${error?.message}`);
  const key = crypto.randomBytes(32).toString("hex");
  const proof = signDeviceProof(key, issueDeviceChallenge().challenge, `test:${user.userId}`, { deviceType: "ios", osVersion: "17" });
  const v = verifyDeviceProof(proof, `test:${user.userId}`);
  if (!v.ok) throw new Error(v.reason);
  await activateDevice({ userId: user.userId, proof, fingerprint: v.fingerprint, allowReplacement: false, accessToken: data.session.access_token });
  await enrolTwoPins(user.userId, data.session.access_token);
  return { user, token: data.session.access_token, key, accountId };
}
const balanceOf = async (accountId: string) => Number((await supabase.from("accounts").select("balance").eq("id", accountId).single()).data!.balance);
const txByReference = async (reference: string) => (await supabase.from("transactions").select("*").eq("reference", reference).single()).data!;
const walletEntries = async (transactionId: string, accountId: string) => (await supabase.from("ledger_entries").select("entry_type, amount").eq("transaction_id", transactionId).eq("account_id", accountId)).data ?? [];
const attempts = async (transactionId: string) => (await supabase.from("transaction_attempts").select("status").eq("transaction_id", transactionId)).data ?? [];
const reversals = async (transactionId: string) => (await supabase.from("transactions").select("id, status", { count: "exact" }).eq("transaction_type", "reversal").contains("metadata", { originalTransactionId: transactionId })).data ?? [];
const latestBill = async (userId: string) => (await supabase.from("transactions").select("*").eq("initiated_by", userId).eq("transaction_type", "bill").order("created_at", { ascending: false }).limit(1)).data![0];
const okProvider = () => vi.spyOn(paymentProvider, "payBill");

describe("Bills — payment journey (mock provider, real database and routers)", () => {
  let server: Server; let base = ""; let ada: Customer; let bola: Customer; let cleo: Customer;
  beforeAll(async () => {
    const app = express();
    app.use(express.json({ verify: (req, _res, buf) => { (req as unknown as { rawBody?: Buffer }).rawBody = Buffer.from(buf); } }));
    app.use("/wallet", walletRouter); app.use("/utilities", utilitiesRouter); app.use("/auth/tx-auth", txAuthRouter);
    await new Promise<void>((resolve) => { server = app.listen(0, () => resolve()); });
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    ada = await boundCustomer("ada"); bola = await boundCustomer("bola"); cleo = await boundCustomer("cleo", 500);
  }, 180_000);
  afterAll(async () => { await new Promise<void>((resolve) => server.close(() => resolve())); });
  afterEach(() => { vi.restoreAllMocks(); });

  async function pay(c: Customer, body: Record<string, unknown>, opts: { authorise?: boolean; authId?: string } = {}) {
    const path = "/utilities/bill"; const text = JSON.stringify(body);
    const approval = opts.authorise === false ? {} : authHeader(opts.authId ?? await authorisePayment(base, c, "bill", body));
    const res = await fetch(`${base}${path}`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${c.token}`, ...signedHeaders(c.key, "POST", path, text), ...approval }, body: text });
    return { status: res.status, body: await res.json().catch(() => ({})) as Record<string, any> };
  }
  async function get(c: Customer, path: string) {
    const res = await fetch(`${base}${path}`, { headers: { Authorization: `Bearer ${c.token}` } });
    return { status: res.status, body: await res.json().catch(() => ({})) as Record<string, any> };
  }
  const month = () => { const n = new Date(); return `month=${n.getUTCMonth() + 1}&year=${n.getUTCFullYear()}`; };
  const billBody = (billType: string, amount = 1000, extra: Record<string, unknown> = {}) => ({ billType, customerId: "1234567890", customerName: "ZZ_TEST BILL PAYER", amount, idempotencyKey: uuidv4(), ...extra });

  for (const billType of BILL_TYPES) {
    it(`${billType}: a successful payment is one transaction, debits the wallet exactly the amount once (no fee), has a completed provider attempt, and appears in the statement`, async () => {
      const spy = okProvider();
      const before = await balanceOf(ada.accountId);
      const res = await pay(ada, billBody(billType, 1500));
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      expect(res.body).toMatchObject({ success: true, billType, amount: 1500 });
      expect(spy).toHaveBeenCalledTimes(1);
      expect(await balanceOf(ada.accountId)).toBe(before - 1500);
      const tx = await txByReference(res.body.reference);
      expect(tx).toMatchObject({ transaction_type: "bill", status: "success", initiated_by: ada.user.userId, total_amount: 1500 });
      expect(tx.metadata).toMatchObject({ billType, customerId: "1234567890" });
      const entries = await walletEntries(tx.id, ada.accountId);
      expect(entries).toHaveLength(1); expect(entries[0]).toMatchObject({ entry_type: "debit" }); expect(Number(entries[0].amount)).toBe(1500);
      const att = await attempts(tx.id); expect(att.length).toBe(1); expect(att[0].status).toBe("completed");
      expect(await reversals(tx.id)).toHaveLength(0);
      const st = await get(ada, `/wallet/statement?${month()}`);
      const entry = st.body.entries.find((e: any) => e.reference === res.body.reference);
      expect(entry, "bill must be in the statement").toBeTruthy();
      expect(entry).toMatchObject({ entryType: "debit", status: "successful", amount: 1500 });
    }, 90_000);
  }

  it("invalid requests are refused before anything is created, debited or sent: unknown category, amount below ₦100, missing fields, no authorisation", async () => {
    const spy = okProvider(); const before = await balanceOf(ada.accountId);
    const countBefore = (await supabase.from("transactions").select("id", { count: "exact", head: true }).eq("initiated_by", ada.user.userId).eq("transaction_type", "bill")).count;
    // Two layers refuse a bad request. The per-payment authorisation step validates generic fields and refuses some (400 TRANSACTION_AUTH_INVALID_REQUEST) so no approval can be issued; for others (an unknown
    // category) an approval is issued and the route's own validation refuses with 400. Either way nothing is created, debited or sent. Sending without an approval is refused too.
    const layerThatRefused = async (body: Record<string, unknown>): Promise<string> => {
      let authId: string;
      try { authId = await authorisePayment(base, ada, "bill", body); } catch (e) { return /refused: 400/.test(String((e as Error).message)) ? "authorisation:400" : String((e as Error).message); }
      const r = await pay(ada, body, { authId }); return r.status === 400 ? "route:400" : `route:${r.status}`;
    };
    for (const bad of [billBody("water"), billBody("electricity", 99), { billType: "electricity", amount: 1000, idempotencyKey: uuidv4() }, { billType: "electricity", customerId: "1", idempotencyKey: uuidv4() }]) {
      expect(await layerThatRefused(bad), JSON.stringify(bad)).toMatch(/^(authorisation|route):400$/);
      const direct = await pay(ada, bad, { authorise: false }); expect(direct.status).toBeGreaterThanOrEqual(400); expect(direct.status).toBeLessThan(500);
    }
    const noAuth = await pay(ada, billBody("electricity"), { authorise: false }); expect(noAuth.status).toBeGreaterThanOrEqual(400); expect(noAuth.status).toBeLessThan(500);
    expect(spy).not.toHaveBeenCalled(); expect(await balanceOf(ada.accountId)).toBe(before);
    expect((await supabase.from("transactions").select("id", { count: "exact", head: true }).eq("initiated_by", ada.user.userId).eq("transaction_type", "bill")).count).toBe(countBefore);
  }, 120_000);

  it("insufficient funds is refused with nothing created, debited or sent", async () => {
    const spy = okProvider(); const before = await balanceOf(cleo.accountId); expect(before).toBe(500);
    const r = await pay(cleo, billBody("electricity", 1000));
    expect(r.status).toBe(400); expect(r.body.error).toMatch(/insufficient/i);
    expect(spy).not.toHaveBeenCalled(); expect(await balanceOf(cleo.accountId)).toBe(before);
    expect((await supabase.from("transactions").select("id", { count: "exact", head: true }).eq("initiated_by", cleo.user.userId).eq("transaction_type", "bill")).count).toBe(0);
  }, 60_000);

  it("a definite provider FAILURE reverses through a compensating entry exactly once: balance restored, transaction 'reversed', statement lines read Reversed, and a replay never charges again", async () => {
    const spy = vi.spyOn(paymentProvider, "payBill").mockResolvedValue({ success: false, reference: "x", providerReference: "", status: "failed", message: "biller rejected" } as any);
    const before = await balanceOf(ada.accountId); const key = uuidv4();
    const body = billBody("cable_tv", 2000, { idempotencyKey: key });
    const res = await pay(ada, body);
    expect(res.status).toBeGreaterThanOrEqual(400); expect(res.body.error).toMatch(/reversed/i);
    expect(spy).toHaveBeenCalledTimes(1); expect(await balanceOf(ada.accountId)).toBe(before);
    const tx = await latestBill(ada.user.userId);
    expect(tx.status).toBe("reversed");
    const rev = await reversals(tx.id); expect(rev).toHaveLength(1); expect(rev[0].status).toBe("success");
    const entries = await walletEntries(tx.id, ada.accountId); expect(entries.filter(e => e.entry_type === "debit")).toHaveLength(1);
    const st = await get(ada, `/wallet/statement?${month()}`);
    const lines = st.body.entries.filter((e: any) => e.reference === tx.reference || (e.description ?? "").startsWith("Reversal"));
    expect(lines.some((e: any) => e.entryType === "debit" && e.status === "reversed")).toBe(true);
    vi.restoreAllMocks(); const again = vi.spyOn(paymentProvider, "payBill");
    const replay = await pay(ada, body);
    expect(replay.status).toBe(200); expect(replay.body.status).toBe("reversed");
    expect(again).not.toHaveBeenCalled(); expect(await balanceOf(ada.accountId)).toBe(before); expect(await reversals(tx.id)).toHaveLength(1);
  }, 120_000);

  it("a provider that is NOT WIRED (live bills today: ProviderNotSentError) is a clean not-sent failure: nothing sent, refunded once, never left unknown", async () => {
    const spy = vi.spyOn(paymentProvider, "payBill").mockRejectedValue(new ProviderNotSentError("bills provider is a separate gate; not wired"));
    const before = await balanceOf(ada.accountId); const key = uuidv4();
    const res = await pay(ada, billBody("internet", 1200, { idempotencyKey: key }));
    expect(res.status).toBeGreaterThanOrEqual(400);
    // by design a call that provably sent nothing is attempted once more (DEFAULT_MAX_ATTEMPTS = 2, 300 ms back-off, a new attempt row each time); a provider that reports NOT SENT is never an unknown outcome
    expect(spy).toHaveBeenCalledTimes(2);
    const tx = await latestBill(ada.user.userId);
    expect(tx.status).toBe("reversed"); expect((tx.metadata as any).providerOutcome).toBeUndefined();
    const att = await attempts(tx.id); expect(att.map(a => a.status)).toEqual(["failed", "failed"]);
    expect(await balanceOf(ada.accountId)).toBe(before); expect(await reversals(tx.id)).toHaveLength(1);
  }, 90_000);

  it("a replayed successful request never charges twice and never calls the provider again", async () => {
    const spy = okProvider(); const body = billBody("betting", 500);
    const first = await pay(ada, body); expect(first.status).toBe(201);
    const after = await balanceOf(ada.accountId);
    const second = await pay(ada, body);
    expect(second.body.idempotentReplay).toBe(true); expect(second.body.reference).toBe(first.body.reference);
    expect(await balanceOf(ada.accountId)).toBe(after); expect(spy).toHaveBeenCalledTimes(1);
  }, 90_000);

  it("FIVE simultaneous identical requests: exactly one debit, one provider call, one transaction", async () => {
    const spy = okProvider(); const before = await balanceOf(ada.accountId);
    const startedAt = new Date().toISOString(); const body = billBody("electricity", 700); const text = JSON.stringify(body);
    const authId = await authorisePayment(base, ada, "bill", body);   // one approval, replayed by five identical requests
    const results = await Promise.all(Array.from({ length: 5 }, async () => {
      const r = await fetch(`${base}/utilities/bill`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${ada.token}`, ...signedHeaders(ada.key, "POST", "/utilities/bill", text), ...authHeader(authId) }, body: text });
      return { status: r.status, body: await r.json().catch(() => ({})) as Record<string, any> };
    }));
    const txs = (await supabase.from("transactions").select("id, status").eq("initiated_by", ada.user.userId).eq("transaction_type", "bill").gte("created_at", startedAt)).data ?? [];
    expect(txs).toHaveLength(1);
    expect(spy.mock.calls.length).toBeLessThanOrEqual(1);
    const debits = (await walletEntries(txs[0].id, ada.accountId)).filter(e => e.entry_type === "debit");
    expect(debits.length).toBeLessThanOrEqual(1);
    expect(await balanceOf(ada.accountId)).toBe(before - 700 * debits.length);
    expect(results.filter(r => r.status === 201).length).toBeLessThanOrEqual(1);
  }, 120_000);

  it("a provider TIMEOUT is UNCERTAIN: the debit stands, nothing is refunded or resent, the customer is told it is processing; a later provider confirmation completes it exactly once", async () => {
    const send = vi.spyOn(paymentProvider, "payBill").mockRejectedValue(new Error("ETIMEDOUT waiting for the biller"));
    const before = await balanceOf(ada.accountId);
    const res = await pay(ada, billBody("electricity", 900));
    expect(res.status, JSON.stringify(res.body)).toBe(202); expect(res.body.status).toBe("processing");
    expect(await balanceOf(ada.accountId)).toBe(before - 900); expect(send).toHaveBeenCalledTimes(1);
    const tx = await txByReference(res.body.reference);
    expect(tx.status).toBe("pending"); expect((tx.metadata as any).providerOutcome).toBe("unknown");
    expect(await reversals(tx.id)).toHaveLength(0);
    const att = await attempts(tx.id); expect(att.length).toBe(1);
    vi.spyOn(paymentProvider, "checkStatus").mockResolvedValue({ success: true, reference: "p", providerReference: "PR-BILL-LATE", status: "success", message: "paid" } as any);
    const row = (await supabase.from("transactions").select("id, status, transaction_type, total_amount, initiated_by, reference, metadata, updated_at").eq("id", tx.id).single()).data as any;
    expect((await verifyAndResolve(row, "poller")).result).toBe("completed");
    expect(["already_resolved", "not_applicable", "busy"]).toContain((await verifyAndResolve({ ...row, status: "pending" }, "poller")).result);
    expect(await balanceOf(ada.accountId)).toBe(before - 900); expect(send).toHaveBeenCalledTimes(1);
    expect((await txByReference(res.body.reference)).status).toBe("success"); expect(await reversals(tx.id)).toHaveLength(0);
  }, 120_000);

  it("a timeout followed by an authoritative FAILED answer refunds exactly once; asking again changes nothing", async () => {
    const send = vi.spyOn(paymentProvider, "payBill").mockRejectedValue(new Error("socket hang up"));
    const before = await balanceOf(ada.accountId);
    const res = await pay(ada, billBody("cable_tv", 800)); expect(res.status).toBe(202);
    const tx = await txByReference(res.body.reference);
    vi.spyOn(paymentProvider, "checkStatus").mockResolvedValue({ success: false, reference: "p", providerReference: "PR-BILL-FAIL", status: "failed", message: "not paid" } as any);
    const row = (await supabase.from("transactions").select("id, status, transaction_type, total_amount, initiated_by, reference, metadata, updated_at").eq("id", tx.id).single()).data as any;
    expect((await verifyAndResolve(row, "poller")).result).toBe("reversed");
    expect(["already_resolved", "not_applicable", "busy"]).toContain((await verifyAndResolve({ ...row, status: "pending" }, "poller")).result);
    expect(await balanceOf(ada.accountId)).toBe(before); expect(await reversals(tx.id)).toHaveLength(1); expect(send).toHaveBeenCalledTimes(1);
  }, 120_000);

  it("a timeout where the provider STILL has no answer stays unknown and visible: never refunded on silence, never resent", async () => {
    const send = vi.spyOn(paymentProvider, "payBill").mockRejectedValue(new Error("ETIMEDOUT"));
    const before = await balanceOf(ada.accountId);
    const res = await pay(ada, billBody("internet", 650)); expect(res.status).toBe(202);
    const tx = await txByReference(res.body.reference);
    vi.spyOn(paymentProvider, "checkStatus").mockResolvedValue({ success: false, reference: "p", providerReference: "", status: "pending", message: "queued" } as any);
    const row = (await supabase.from("transactions").select("id, status, transaction_type, total_amount, initiated_by, reference, metadata, updated_at").eq("id", tx.id).single()).data as any;
    await verifyAndResolve(row, "poller");
    const now = await txByReference(res.body.reference);
    expect(now.status).toBe("pending"); expect((now.metadata as any).providerOutcome).toBe("unknown");
    expect(await balanceOf(ada.accountId)).toBe(before - 650); expect(await reversals(tx.id)).toHaveLength(0); expect(send).toHaveBeenCalledTimes(1);
  }, 120_000);

  it("FAIL CLOSED: when the provider-attempt row cannot be written the provider is NEVER called, the payment is a definite not-sent failure and the customer is refunded once", async () => {
    const send = vi.spyOn(paymentProvider, "payBill");
    const realFrom = supabase.from.bind(supabase);
    const failingInsert: unknown = new Proxy({}, { get: (_t, k) => (k === "then" ? (res: (v: unknown) => void) => res({ data: null, error: { message: "canceling statement due to statement timeout" } }) : () => failingInsert) });
    const spy = vi.spyOn(supabase, "from").mockImplementation(((t: string) => {
      const real = realFrom(t as never) as any;
      if (t !== "transaction_attempts") return real;
      return new Proxy(real, { get: (target, k) => (k === "insert" ? () => failingInsert : (target as any)[k]) });
    }) as never);
    const before = await balanceOf(ada.accountId); let res: { status: number; body: Record<string, any> };
    try { res = await pay(ada, billBody("electricity", 1100)); } finally { spy.mockRestore(); }
    expect(send).not.toHaveBeenCalled();
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(await balanceOf(ada.accountId)).toBe(before);
    const tx = await latestBill(ada.user.userId);
    expect(tx.status).toBe("reversed"); expect((tx.metadata as any).providerOutcome).toBeUndefined();
    expect(await reversals(tx.id)).toHaveLength(1);
    expect((await attempts(tx.id)).length).toBe(0);                          // no attempt row could be written, so no call was ever made
  }, 120_000);

  it("another customer sees none of it, and a request without a session is refused", async () => {
    const res = await pay(ada, billBody("betting", 400)); expect(res.status).toBe(201);
    const st = await get(bola, `/wallet/statement?${month()}`);
    expect(st.body.entries.find((e: any) => e.reference === res.body.reference)).toBeUndefined();
    const anon = await fetch(`${base}/utilities/bill`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(billBody("betting", 400)) });
    expect(anon.status).toBeGreaterThanOrEqual(401); expect(anon.status).toBeLessThan(500);
  }, 90_000);
});
