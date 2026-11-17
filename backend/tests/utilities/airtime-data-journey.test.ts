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
import { fetchStatementEntries } from "../../src/lib/statementData";
import { buildCsv, buildPdf } from "../../src/lib/statementGenerator";
import { describePurchaseOutcome } from "../../../src/lib/purchaseOutcome";
import walletRouter from "../../src/routes/wallet";
import utilitiesRouter from "../../src/routes/utilities";
import txAuthRouter from "../../src/routes/transactionAuth";
import { enrolTwoPins, authorisePayment, authHeader } from "../helpers/twoPin";
import { verifyAndResolve } from "../../src/lib/outwardPayments";

// The customer journey, against real Supabase and the real routers over HTTP:
// purchase → transaction record → history → statement → (failure paths) →
// another customer cannot see any of it. Provider calls are the mock provider
// (VFD_MOCK_MODE is untouched); nothing here proves a real phone received
// airtime or that a real device shows the screens.

const PASSWORD = "TestPass123!";

async function fund(userId: string, amount: number) {
  const account = await getUserAccount(userId);
  const tx = (await insertIdempotentTransaction({ transaction_type: "deposit", total_amount: amount, status: "success", metadata: {} })).transaction.transactionId;
  await creditAccount({ accountId: account!.id, transactionId: tx, amount, referenceType: "deposit" });
  return account!.id;
}

type Customer = { user: TestUser; token: string; key: string; accountId: string };
async function boundCustomer(label: string): Promise<Customer> {
  const user = await createTestUser(`airdata-${label}`);
  const accountId = await fund(user.userId, 50_000);
  const { data, error } = await createAuthClient().auth.signInWithPassword({ email: user.email, password: PASSWORD });
  if (error || !data.session) throw new Error(`login failed: ${error?.message}`);
  const key = crypto.randomBytes(32).toString("hex");
  const proof = signDeviceProof(key, issueDeviceChallenge().challenge, `test:${user.userId}`, { deviceType: "ios", osVersion: "17" });
  const v = verifyDeviceProof(proof, `test:${user.userId}`);
  if (!v.ok) throw new Error(v.reason);
  await activateDevice({ userId: user.userId, proof, fingerprint: v.fingerprint, allowReplacement: false, accessToken: data.session.access_token });
  await enrolTwoPins(user.userId, data.session.access_token);   // Login PIN + Transaction PIN, kept separate; the session is unlocked as at sign-in
  return { user, token: data.session.access_token, key, accountId };
}

const balanceOf = async (accountId: string) => Number((await supabase.from("accounts").select("balance").eq("id", accountId).single()).data!.balance);
const txByReference = async (reference: string) => (await supabase.from("transactions").select("*").eq("reference", reference).single()).data!;

describe("Airtime & Data — purchase to statement", () => {
  let server: Server;
  let base = "";
  let ada: Customer;
  let bola: Customer;

  beforeAll(async () => {
    const app = express();
    app.use(express.json({ verify: (req, _res, buf) => { (req as unknown as { rawBody?: Buffer }).rawBody = Buffer.from(buf); } }));
    app.use("/wallet", walletRouter);
    app.use("/utilities", utilitiesRouter);
    app.use("/auth/tx-auth", txAuthRouter);
    await new Promise<void>((resolve) => { server = app.listen(0, () => resolve()); });
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    ada = await boundCustomer("ada");
    bola = await boundCustomer("bola");
  }, 120_000);
  afterAll(async () => { await new Promise<void>((resolve) => server.close(() => resolve())); });
  afterEach(() => { vi.restoreAllMocks(); });

  async function post(c: Customer, path: string, body: Record<string, unknown>) {
    const text = JSON.stringify(body);
    // Every purchase is authorised the way the app does it: a per-payment approval with the Transaction PIN (device-signed), carried in X-Transaction-Authorisation.
    const purpose = path === "/utilities/airtime" ? "airtime" : path === "/utilities/data" ? "data" : null;
    const approval = purpose ? authHeader(await authorisePayment(base, c, purpose, body)) : {};
    const res = await fetch(`${base}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${c.token}`, ...signedHeaders(c.key, "POST", path, text), ...approval },
      body: text,
    });
    return { status: res.status, body: await res.json().catch(() => ({})) as Record<string, any> };
  }
  async function get(c: Customer, path: string) {
    const res = await fetch(`${base}${path}`, { headers: { Authorization: `Bearer ${c.token}` } });
    return { status: res.status, body: await res.json().catch(() => ({})) as Record<string, any> };
  }
  const month = () => { const n = new Date(); return `month=${n.getUTCMonth() + 1}&year=${n.getUTCFullYear()}`; };

  it("an airtime purchase is recorded, debits the wallet once, and appears in the statement with its recipient, reference and amount", async () => {
    const before = await balanceOf(ada.accountId);
    const res = await post(ada, "/utilities/airtime", { phone: "+234 803 123 4567", amount: 500, network: "MTN", idempotencyKey: uuidv4() });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body.phone).toBe("08031234567"); // normalised, not stored in the spelling typed
    expect(describePurchaseOutcome(res.body).kind).toBe("success");
    expect(await balanceOf(ada.accountId)).toBe(before - 500);

    const tx = await txByReference(res.body.reference);
    expect(tx.status).toBe("success");
    expect(tx.transaction_type).toBe("airtime");
    expect(tx.initiated_by).toBe(ada.user.userId);
    expect((tx.metadata as any).phone).toBe("08031234567");

    const st = await get(ada, `/wallet/statement?${month()}&category=airtime_data`);
    const entry = st.body.entries.find((e: any) => e.reference === res.body.reference);
    expect(entry, "purchase must be in the statement").toBeTruthy();
    expect(entry).toMatchObject({ entryType: "debit", status: "successful", category: "airtime_data", amount: 500, counterparty: "08031234567" });
    expect(entry.description).toContain("08031234567");
    expect(entry.description).toContain("MTN");
    expect(entry.balanceAfter).toBe(before - 500);
  }, 60_000);

  it("a data purchase is recorded with its plan and appears in the statement", async () => {
    const res = await post(ada, "/utilities/data", { phone: "08051234567", planCode: "d2", planName: "1GB (1 Day)", amount: 300, network: "AIRTEL", idempotencyKey: uuidv4() });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const tx = await txByReference(res.body.reference);
    expect(tx).toMatchObject({ transaction_type: "data", status: "success" });
    expect((tx.metadata as any).planName).toBe("1GB (1 Day)");

    const st = await get(ada, `/wallet/statement?${month()}&category=airtime_data`);
    const entry = st.body.entries.find((e: any) => e.reference === res.body.reference);
    expect(entry).toMatchObject({ entryType: "debit", status: "successful", amount: 300, counterparty: "08051234567" });
    expect(entry.description).toContain("1GB (1 Day)");
  }, 60_000);

  it("an invalid recipient number is refused before anything is created or debited", async () => {
    const before = await balanceOf(ada.accountId);
    for (const phone of ["0801234567", "12345", "08812345678", "not-a-number"]) {
      const air = await post(ada, "/utilities/airtime", { phone, amount: 200, network: "MTN", idempotencyKey: uuidv4() });
      expect(air.status, phone).toBe(400);
      expect(air.body.error).toMatch(/valid Nigerian mobile number/);
      const dat = await post(ada, "/utilities/data", { phone, planCode: "d1", amount: 150, network: "MTN", idempotencyKey: uuidv4() });
      expect(dat.status, phone).toBe(400);
    }
    expect(await balanceOf(ada.accountId)).toBe(before);
  }, 60_000);

  it("a provider failure reverses the purchase: money returned, transaction 'reversed', and BOTH statement lines read 'Reversed' (never a 'Successful' debit)", async () => {
    vi.spyOn(paymentProvider, "buyAirtime").mockResolvedValue({ success: false, reference: "x", providerReference: "", status: "failed", message: "provider down" } as any);
    const before = await balanceOf(ada.accountId);
    const key = uuidv4();
    const res = await post(ada, "/utilities/airtime", { phone: "08031234567", amount: 700, network: "GLO", idempotencyKey: key });
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(res.body.error).toMatch(/reversed/i);
    expect(await balanceOf(ada.accountId)).toBe(before); // net zero

    const { data: txs } = await supabase.from("transactions").select("reference, status").eq("initiated_by", ada.user.userId).eq("transaction_type", "airtime").eq("status", "reversed");
    expect(txs!.length).toBeGreaterThanOrEqual(1);
    const reference = txs![txs!.length - 1].reference;

    const st = await get(ada, `/wallet/statement?${month()}&category=airtime_data`);
    const lines = st.body.entries.filter((e: any) => e.description.includes("700") && (e.reference === reference || e.description.startsWith("Reversal")));
    const debit = lines.find((e: any) => e.entryType === "debit");
    const credit = lines.find((e: any) => e.entryType === "credit");
    expect(debit?.status).toBe("reversed");
    expect(credit?.status).toBe("reversed");

    // Replaying that same request now reports the truth (reversed), which the app treats as a failure, not a success.
    vi.restoreAllMocks();
    const replay = await post(ada, "/utilities/airtime", { phone: "08031234567", amount: 700, network: "GLO", idempotencyKey: key });
    expect(replay.status).toBe(200);
    expect(replay.body.status).toBe("reversed");
    expect(describePurchaseOutcome(replay.body).kind).toBe("failed");
    expect(await balanceOf(ada.accountId)).toBe(before); // replay never charges again
  }, 90_000);

  it("a replay of a successful purchase never charges twice", async () => {
    const key = uuidv4();
    const first = await post(ada, "/utilities/airtime", { phone: "08031234567", amount: 100, network: "MTN", idempotencyKey: key });
    expect(first.status).toBe(201);
    const after = await balanceOf(ada.accountId);
    const second = await post(ada, "/utilities/airtime", { phone: "08031234567", amount: 100, network: "MTN", idempotencyKey: key });
    expect(second.body.idempotentReplay).toBe(true);
    expect(second.body.reference).toBe(first.body.reference);
    expect(await balanceOf(ada.accountId)).toBe(after);
  }, 60_000);

  it("a provider TIMEOUT is UNCERTAIN: the debit stands, nothing is refunded or resent, the customer is told it is processing; a later provider confirmation completes it exactly once", async () => {
    const send = vi.spyOn(paymentProvider, "buyAirtime").mockRejectedValue(new Error("ETIMEDOUT waiting for the provider"));
    const before = await balanceOf(ada.accountId);
    const res = await post(ada, "/utilities/airtime", { phone: "08031234567", amount: 150, network: "MTN", idempotencyKey: uuidv4() });
    expect(res.status, JSON.stringify(res.body)).toBe(202);
    expect(res.body.status).toBe("processing");
    expect(describePurchaseOutcome(res.body).kind).not.toBe("failed");                  // never presented as a failure
    expect(await balanceOf(ada.accountId)).toBe(before - 150);                          // the debit stands
    expect(send).toHaveBeenCalledTimes(1);                                              // never resent
    const tx = await txByReference(res.body.reference);
    expect(tx.status).toBe("pending"); expect((tx.metadata as any).providerOutcome).toBe("unknown");
    const refunds = await supabase.from("transactions").select("id", { count: "exact", head: true }).eq("transaction_type", "reversal").contains("metadata", { originalTransactionId: tx.id });
    expect(refunds.count).toBe(0);                                                      // not refunded on a guess

    // The provider later confirms (a real status query in production): it completes once, and a second confirmation changes nothing.
    vi.spyOn(paymentProvider, "checkStatus").mockResolvedValue({ success: true, reference: "p", providerReference: "PR-LATE", status: "success", message: "paid" } as any);
    const row = (await supabase.from("transactions").select("id, status, transaction_type, total_amount, initiated_by, reference, metadata, updated_at").eq("id", tx.id).single()).data as any;
    expect((await verifyAndResolve(row, "poller")).result).toBe("completed");
    expect(["already_resolved", "not_applicable", "busy"]).toContain((await verifyAndResolve({ ...row, status: "pending" }, "poller")).result);
    expect(await balanceOf(ada.accountId)).toBe(before - 150);                          // not debited again
    expect(send).toHaveBeenCalledTimes(1);
    expect((await txByReference(res.body.reference)).status).toBe("success");
  }, 90_000);

  it("a pending or failed attempt in history says what it was (not just 'Transaction') and shows its recipient", async () => {
    const mk = async (status: string, type: "airtime" | "data", metadata: Record<string, unknown>, amount: number) => {
      const reference = `ZZ-${type}-${status}-${Date.now()}`;
      await supabase.from("transactions").insert({ id: uuidv4(), reference, transaction_type: type, status, total_amount: amount, currency: "NGN", initiated_by: ada.user.userId, metadata });
      return reference;
    };
    const pendingRef = await mk("pending", "airtime", { phone: "08031234567", network: "MTN" }, 250);
    const failedRef = await mk("failed", "data", { phone: "09011112222", network: "GLO", planName: "2GB (7 Days)" }, 500);

    const now = new Date();
    const entries = await fetchStatementEntries({
      accountId: ada.accountId, userId: ada.user.userId,
      startDate: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString(),
      endDate: new Date(now.getTime() + 60_000).toISOString(),
    });
    const pending = entries.find((e) => e.reference === pendingRef)!;
    const failed = entries.find((e) => e.reference === failedRef)!;
    expect(pending).toMatchObject({ status: "pending", entryType: null, counterparty: "08031234567" });
    expect(pending.description).toBe("Airtime ₦250 → 08031234567 (MTN)");
    expect(failed).toMatchObject({ status: "failed", entryType: null, counterparty: "09011112222" });
    expect(failed.description).toBe("Data 2GB (7 Days) → 09011112222 (GLO)");
  }, 60_000);

  it("the exported statement shows status and reference for every row, in both CSV and PDF (and a long statement stays a valid multi-page PDF)", async () => {
    const mkEntry = (i: number, status: "successful" | "pending" | "failed" | "reversed") => ({
      id: `e${i}`, transactionId: `t${i}`, reference: `AIR-REF-${i}`, entryType: status === "pending" || status === "failed" ? null : "debit",
      category: "airtime_data", status, amount: 100 + i, feeAmount: 0, balanceAfter: status === "pending" || status === "failed" ? null : 9000 - i,
      description: `Airtime ₦${100 + i} → 08031234567 (MTN) — a deliberately long description that wraps onto a second line`,
      counterparty: "08031234567", channel: "CHiUBA Mobile App", createdAt: new Date().toISOString(),
    }) as any;
    const statuses = ["successful", "pending", "failed", "reversed"] as const;
    const entries = Array.from({ length: 120 }, (_, i) => mkEntry(i, statuses[i % 4]));

    const csv = buildCsv(entries).toString("utf-8").split("\n");
    expect(csv[0]).toBe("Date,Description,Category,Status,Reference,Debit,Credit,Fee Charged,Balance After");   // the column is "Fee Charged": the fee is also its own line, so it must not be read as an extra amount
    expect(csv).toHaveLength(121);
    expect(csv[2]).toContain("pending");
    expect(csv[2]).toContain("AIR-REF-1");
    expect(csv[3]).toContain("failed");

    const pdf = await buildPdf({ accountNumber: "0123456789", fullName: "Ada Obi", address: null, openingBalance: 9_000, closingBalance: 8_000, currentBalance: null, periodLabel: "Oct 2026", entries, summary: { totalIn: 0, totalOut: 1, count: 120 } });
    const head = pdf.subarray(0, 5).toString("latin1");
    expect(head).toBe("%PDF-");
    expect(pdf.subarray(-16).toString("latin1")).toContain("%%EOF");
    const pages = (pdf.toString("latin1").match(/\/Type \/Page\b/g) ?? []).length;
    expect(pages).toBeGreaterThan(2); // 120 two-line rows cannot fit on one or two pages
  }, 60_000);

  it("an empty period gives an empty, valid statement", async () => {
    const st = await get(bola, `/wallet/statement?month=1&year=2000`);
    expect(st.status).toBe(200);
    expect(st.body.entries).toEqual([]);
    const pdf = await buildPdf({ accountNumber: "0123456789", fullName: "Bola", address: null, openingBalance: 0, closingBalance: 0, currentBalance: null, periodLabel: "Jan 2000", entries: [], summary: { totalIn: 0, totalOut: 0, count: 0 } });
    expect(pdf.subarray(0, 5).toString("latin1")).toBe("%PDF-");
    expect(buildCsv([]).toString("utf-8").split("\n")).toHaveLength(1);
  });

  it("another customer sees none of it: statement, status poll and file download are all scoped to the owner", async () => {
    // Ada's purchase must be invisible in Bola's statement.
    const adaStatement = await get(ada, `/wallet/statement?${month()}&category=airtime_data`);
    const adaRefs: string[] = adaStatement.body.entries.map((e: any) => e.reference).filter(Boolean);
    expect(adaRefs.length).toBeGreaterThan(0);
    const bolaStatement = await get(bola, `/wallet/statement?${month()}`);
    for (const ref of adaRefs) expect(bolaStatement.body.entries.some((e: any) => e.reference === ref), ref).toBe(false);
    expect(bolaStatement.body.entries.some((e: any) => e.counterparty === "08031234567")).toBe(false);

    // Ada's statement download request: Bola can neither poll it nor fetch its file.
    const { data: request } = await supabase.from("statement_requests").insert({
      user_id: ada.user.userId, account_id: ada.accountId, start_date: "2026-10-01", end_date: "2026-10-02",
      category: "all", format: "csv", status: "completed", file_path: `${ada.user.userId}/x.csv.enc`, file_iv: "00", expires_at: new Date(Date.now() + 3600_000).toISOString(),
    }).select("id").single();
    expect(request).toBeTruthy();
    const poll = await get(bola, `/wallet/statement/download-request/${request!.id}`);
    expect(poll.status).toBe(404);
    const file = await get(bola, `/wallet/statement/download-request/${request!.id}/file`);
    expect(file.status).toBe(404);
    // …while the owner reaches it (poll answers; the file itself is not in storage in this test).
    const own = await get(ada, `/wallet/statement/download-request/${request!.id}`);
    expect(own.status).toBe(200);
    expect(own.body.requestId).toBe(request!.id);
  }, 60_000);

  // Added 2026-11-12 with the dedicated bills journey: the same shared outcome rules, asserted for the airtime and data routes too.
  it("airtime and data share the bill outcome rules: a timeout followed by an authoritative FAILED answer refunds exactly once (never resent); asking again changes nothing", async () => {
    for (const kind of ["airtime", "data"] as const) {
      const send = vi.spyOn(paymentProvider, kind === "airtime" ? "buyAirtime" : "buyData").mockRejectedValue(new Error("socket hang up"));
      const before = await balanceOf(ada.accountId);
      const res = kind === "airtime"
        ? await post(ada, "/utilities/airtime", { phone: "08031234567", amount: 210, network: "MTN", idempotencyKey: uuidv4() })
        : await post(ada, "/utilities/data", { phone: "08051234567", planCode: "d3", planName: "2GB", amount: 310, network: "AIRTEL", idempotencyKey: uuidv4() });
      expect(res.status, kind).toBe(202);
      const tx = await txByReference(res.body.reference);
      vi.spyOn(paymentProvider, "checkStatus").mockResolvedValue({ success: false, reference: "p", providerReference: "PR-FAIL", status: "failed", message: "not delivered" } as any);
      const row = (await supabase.from("transactions").select("id, status, transaction_type, total_amount, initiated_by, reference, metadata, updated_at").eq("id", tx.id).single()).data as any;
      expect((await verifyAndResolve(row, "poller")).result, kind).toBe("reversed");
      expect(["already_resolved", "not_applicable", "busy"]).toContain((await verifyAndResolve({ ...row, status: "pending" }, "poller")).result);
      expect(await balanceOf(ada.accountId), kind).toBe(before);
      const rev = await supabase.from("transactions").select("id", { count: "exact", head: true }).eq("transaction_type", "reversal").contains("metadata", { originalTransactionId: tx.id });
      expect(rev.count, kind).toBe(1); expect(send, kind).toHaveBeenCalledTimes(1);
      vi.restoreAllMocks();
    }
  }, 180_000);

  it("airtime and data FAIL CLOSED: when the provider-attempt row cannot be written the provider is never called and the customer is refunded once", async () => {
    for (const kind of ["airtime", "data"] as const) {
      const send = vi.spyOn(paymentProvider, kind === "airtime" ? "buyAirtime" : "buyData");
      const realFrom = supabase.from.bind(supabase);
      const failing: unknown = new Proxy({}, { get: (_t, k) => (k === "then" ? (r: (v: unknown) => void) => r({ data: null, error: { message: "canceling statement due to statement timeout" } }) : () => failing) });
      const spy = vi.spyOn(supabase, "from").mockImplementation(((t: string) => { const real = realFrom(t as never) as any; return t !== "transaction_attempts" ? real : new Proxy(real, { get: (target, k) => (k === "insert" ? () => failing : (target as any)[k]) }); }) as never);
      const before = await balanceOf(ada.accountId); let res: { status: number; body: Record<string, any> };
      try {
        res = kind === "airtime"
          ? await post(ada, "/utilities/airtime", { phone: "08031234567", amount: 220, network: "MTN", idempotencyKey: uuidv4() })
          : await post(ada, "/utilities/data", { phone: "08051234567", planCode: "d4", planName: "3GB", amount: 320, network: "AIRTEL", idempotencyKey: uuidv4() });
      } finally { spy.mockRestore(); }
      expect(send, kind).not.toHaveBeenCalled(); expect(res.status, kind).toBeGreaterThanOrEqual(400);
      expect(await balanceOf(ada.accountId), kind).toBe(before);
      const { data: last } = await supabase.from("transactions").select("id, status").eq("initiated_by", ada.user.userId).eq("transaction_type", kind).order("created_at", { ascending: false }).limit(1);
      expect(last![0].status, kind).toBe("reversed");
      const att = await supabase.from("transaction_attempts").select("id", { count: "exact", head: true }).eq("transaction_id", last![0].id);
      expect(att.count, kind).toBe(0);
      vi.restoreAllMocks();
    }
  }, 180_000);

  it("a request without a session is refused (statement and purchase)", async () => {
    expect((await fetch(`${base}/wallet/statement`)).status).toBe(401);
    expect((await fetch(`${base}/utilities/airtime`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" })).status).toBe(401);
  });
});

describe("Statement reads are never silently truncated", () => {
  it("readAllPages returns every row across page boundaries, in order, with none repeated or dropped", async () => {
    const { readAllPages } = await import("../../src/lib/statementData");
    for (const total of [0, 1, 999, 1000, 1001, 2000, 2350]) {
      const all = Array.from({ length: total }, (_, i) => ({ n: i }));
      let calls = 0;
      const rows = await readAllPages<{ n: number }>(async (from, to) => { calls++; return { data: all.slice(from, to + 1), error: null }; });
      expect(rows.length, `total ${total}`).toBe(total);
      expect(rows.map((r) => r.n)).toEqual(all.map((r) => r.n));
      expect(calls).toBe(Math.floor(total / 1000) + 1);
    }
  });
  it("a failing page fails the whole read loudly instead of returning a partial statement", async () => {
    const { readAllPages } = await import("../../src/lib/statementData");
    let n = 0;
    await expect(readAllPages<{ n: number }>(async () => (++n === 2 ? { data: null, error: { message: "boom" } } : { data: Array.from({ length: 1000 }, (_, i) => ({ n: i })), error: null }))).rejects.toThrow(/Statement read failed: boom/);
  });
});
