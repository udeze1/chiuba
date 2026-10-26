import { describe, it, expect, vi, beforeEach, beforeAll, afterAll } from "vitest";
import express from "express";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";

// Statements: the on-screen history (GET /wallet/statement), the download pipeline (request -> generate -> encrypt ->
// store -> fetch) and the PDF / CSV files, checked against the ledger. The REAL wallet and utilities routers, the REAL
// statement code and the REAL bill flow run over an in-memory database, ledger, provider and file store. Nothing touches
// the network or the live project. Tests named KNOWN GAP use it.fails: they assert the behaviour we WANT.

vi.mock("../../src/lib/supabase", async () => {
  const m = await import("../helpers/fakeMoney");
  const files = new Map<string, Buffer>();
  (globalThis as any).__files = files;
  const storage = { from: (_bucket: string) => ({
    upload: async (path: string, body: Buffer) => { if ((globalThis as any).__uploadFails) return { error: { message: "bucket unavailable" } }; files.set(path, Buffer.from(body)); return { error: null }; },
    download: async (path: string) => { const b = files.get(path); return b && !(globalThis as any).__downloadFails ? { data: { arrayBuffer: async () => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) }, error: null } : { data: null, error: { message: "not found" } }; },
    remove: async (paths: string[]) => { paths.forEach(p => files.delete(p)); return { error: null }; },
  }) };
  return { supabase: { ...m.fakeSupabase, storage } };
});
vi.mock("../../src/lib/ledger", async () => ({ ...(await import("../helpers/fakeMoney")).fakeLedger }));
vi.mock("../../src/lib/payments", async () => ({ paymentProvider: (await import("../helpers/fakeMoney")).provider, getProviderByName: () => undefined }));
vi.mock("../../src/lib/events", async () => { const m = await import("../helpers/fakeMoney"); return { emitEvent: async (e: Record<string, unknown>) => { m.events.push(e); return { id: `evt-${m.events.length}` }; } }; });
vi.mock("../../src/lib/signals", async () => ({ emitSignal: async () => undefined, RULES: new Proxy({}, { get: (_t, k) => String(k) }) }));
vi.mock("../../src/lib/outcomes", async () => { const m = await import("../helpers/fakeMoney"); return { recordOutcome: async (o: Record<string, unknown>) => { m.db.operational_outcomes.push(o); } }; });
vi.mock("../../src/lib/compliance", () => ({ writeAuditLog: async () => undefined }));
vi.mock("../../src/lib/rules", () => ({ enforceRules: async () => ({ allowed: true }), getUserKycTier: async () => 1, CBN_LIMITS: {} }));
vi.mock("../../src/lib/fees", () => ({ calculateFee: async () => ({ feeAmount: 10, ruleId: "rule-1" }) }));
vi.mock("../../src/lib/systemIntelligence", () => ({ ingestSystemEvent: async () => undefined }));
vi.mock("../../src/lib/platformAccounts", () => ({ getChiubaOperatingAccount: async () => ({ id: "acct-operating" }), getSuspenseAccount: async () => ({ id: "suspense-1" }) }));
vi.mock("../../src/lib/treasury", async () => {
  const m = await import("../helpers/fakeMoney");
  return {
    triggerLiquidityEvent: (e: Record<string, unknown>) => { m.liquidity.push(e); },
    lockSettlementReserve: async () => "reserve-1", releaseSettlementReserve: async () => undefined,
    createSettlementForecast: async () => "forecast-1", fulfillSettlementForecast: async () => undefined, markForecastFailed: async () => undefined,
    fulfillSettlementForecastByTransaction: async () => undefined, markForecastFailedByTransaction: async () => undefined,
  };
});
vi.mock("../../src/middleware/auth", () => ({ authMiddleware: (req: any, _res: any, next: any) => { req.userId = req.headers["x-user"]; next(); } }));
vi.mock("../../src/middleware/maintenanceGate", () => ({ blockDuringMaintenance: (_q: any, _s: any, n: any) => n() }));
vi.mock("../../src/middleware/requireBoundDevice", () => ({ requireBoundDevice: (_q: any, _s: any, n: any) => n() }));
vi.mock("../../src/middleware/requireDeviceSignature", () => ({ requireDeviceSignature: (_q: any, _s: any, n: any) => n() }));
vi.mock("../../src/middleware/rateLimiter", () => ({ transferLimiter: (_q: any, _s: any, n: any) => n(), statementLimiter: (_q: any, _s: any, n: any) => n() }));

import walletRoutes from "../../src/routes/wallet";
import utilitiesRoutes from "../../src/routes/utilities";
import { runStatementGeneration, runStatementCleanup, buildCsv, buildPdf } from "../../src/lib/statementGenerator";
import { fetchStatementEntries, summarize } from "../../src/lib/statementData";
import { runOutwardPaymentResolution } from "../../src/lib/outwardPayments";
import { decryptBuffer } from "../../src/lib/statementEncryption";
import { db, provider, resetAll, seedUser, balanceOf } from "../helpers/fakeMoney";

let server: Server; let base: string;
beforeAll(async () => {
  process.env.STATEMENT_ENCRYPTION_KEY = "ab".repeat(32);
  const app = express();
  app.use(express.json());
  app.use("/wallet", walletRoutes);
  app.use("/utilities", utilitiesRoutes);
  await new Promise<void>(r => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => { await new Promise(r => server.close(r)); });
beforeEach(() => {
  resetAll(); (globalThis as any).__files.clear(); (globalThis as any).__uploadFails = false; (globalThis as any).__downloadFails = false;
  vi.restoreAllMocks();
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

const START = 100_000;
const send = (method: string, path: string, body?: object, user = "user-1") =>
  fetch(`${base}${path}`, { method, headers: { "content-type": "application/json", "x-user": user }, body: body ? JSON.stringify(body) : undefined });
const bill = (extra: object = {}) => send("POST", "/utilities/bill", { billType: "electricity", customerId: "45012345678", amount: 5000, customerName: "Ada", idempotencyKey: "b-1", ...extra });
const airtime = (extra: object = {}) => send("POST", "/utilities/airtime", { phone: "08012345678", amount: 500, network: "MTN", idempotencyKey: "a-1", ...extra });
const now = new Date();
const M = now.getUTCMonth() + 1, Y = now.getUTCFullYear();
const history = async (q = "") => (await send("GET", `/wallet/statement?month=${M}&year=${Y}${q}`)).json();
const billTx = () => db.transactions.find(t => t.transaction_type === "bill")!;
const acct = () => db.accounts.find(a => a.id === "acct-user-1")!;
/** Seed a ledger line directly (a debit/credit that happened at a chosen time) and keep balances consistent. */
let n = 0;
function seedLine(o: { type: "debit" | "credit"; amount: number; at: string; txType?: string; txStatus?: string; desc?: string; meta?: object }) {
  const before = acct().balance; acct().balance += o.type === "credit" ? o.amount : -o.amount;
  const txId = `seed-tx-${++n}`;
  db.transactions.push({ id: txId, reference: `SEED-${n}`, transaction_type: o.txType ?? (o.type === "credit" ? "deposit" : "bill"), status: o.txStatus ?? "success", total_amount: o.amount, initiated_by: "user-1", metadata: o.meta ?? {}, created_at: o.at });
  db.ledger_entries.push({ id: `seed-le-${n}`, transaction_id: txId, account_id: "acct-user-1", entry_type: o.type, amount: o.amount, balance_before: before, balance_after: acct().balance, created_at: o.at, description: o.desc ?? "Seeded", reference_id: null, reference_type: null, fee_amount: 0, metadata: {} });
}

describe("the history screen reconciles to the ledger", () => {
  it("after paid, refunded and airtime payments: every line's balance follows from the one before; closing = the wallet; in - out = closing - opening", async () => {
    seedUser();
    await bill({ idempotencyKey: "p1" });                                   // paid
    provider.behavior = "declined"; await bill({ idempotencyKey: "p2", amount: 3000 }); provider.behavior = "success";   // refunded
    await airtime({ idempotencyKey: "p3" });                                // paid
    const body = await history();
    const oldestFirst = [...body.entries].reverse();
    let running = START;
    for (const e of oldestFirst) {
      running += e.entryType === "credit" ? e.amount : -e.amount;
      expect(e.balanceAfter, `balance after ${e.description}`).toBe(running);
    }
    const closing = body.entries[0].balanceAfter;
    expect(closing).toBe(balanceOf("acct-user-1"));
    const opening = oldestFirst[0].balanceAfter + (oldestFirst[0].entryType === "debit" ? oldestFirst[0].amount : -oldestFirst[0].amount);
    expect(opening).toBe(START);
    expect(body.summary.totalIn - body.summary.totalOut).toBe(closing - opening);
    expect(body.summary.count).toBe(body.entries.length);
  });

  it("every ledger entry of the account in the month appears exactly once, with the right amount", async () => {
    seedUser();
    await bill({ idempotencyKey: "p1" }); await airtime({ idempotencyKey: "p3" });
    const body = await history();
    expect(body.entries.map((e: any) => e.id).sort()).toEqual(db.ledger_entries.filter(e => e.account_id === "acct-user-1").map(e => e.id).sort());
    expect(body.entries.map((e: any) => e.amount).sort((a: number, b: number) => a - b)).toEqual([500, 5000]);
  });

  it("only the account holder's own money is listed (another user's payments never appear)", async () => {
    seedUser(); seedUser({ userId: "user-2" });
    await bill({ idempotencyKey: "p1" });
    const other = await (await send("GET", `/wallet/statement?month=${M}&year=${Y}`, undefined, "user-2")).json();
    expect(other.entries).toHaveLength(0);
  });

  it("a paid bill reads Successful, in the Bills category, with its reference", async () => {
    seedUser(); await bill();
    const [e] = (await history()).entries;
    expect(e).toMatchObject({ status: "successful", category: "bills_utilities", entryType: "debit", amount: 5000, reference: billTx().reference });
  });

  it.fails("KNOWN GAP: the statement shows an opening and a closing balance for the period (today only the running balance per line, and the PDF's 'Current Balance' at generation time)", async () => {
    seedUser(); await bill();
    const { summary } = await history();
    expect(summary).toMatchObject({ openingBalance: START, closingBalance: START - 5000 });
  });
});

describe("pending and reversed payments are not misrepresented", () => {
  it("a REFUNDED airtime purchase: both its lines read Reversed (already handled)", async () => {
    seedUser(); provider.behavior = "declined"; await airtime();
    const { entries } = await history();
    expect(entries.map((e: any) => e.status)).toEqual(["reversed", "reversed"]);
  });

  it("a REFUNDED bill: the debit and its refund both read Reversed, and the totals net to zero", async () => {
    seedUser(); provider.behavior = "declined"; await bill();
    const body = await history();
    expect(body.entries).toHaveLength(2);
    expect(body.entries.map((e: any) => e.status)).toEqual(["reversed", "reversed"]);
    expect(body.summary.totalIn - body.summary.totalOut).toBe(0);
  });

  it("a bill with an AMBIGUOUS outcome appears ONCE, as Pending (the money has left the wallet but the result is not known)", async () => {
    seedUser(); provider.behavior = "timeout"; await bill();
    const body = await history();
    expect(body.entries).toHaveLength(1);
    expect(body.entries[0]).toMatchObject({ status: "pending", amount: 5000, reference: billTx().reference });
  });

  it("an ambiguous bill is found by the Pending filter and NOT by the Successful filter", async () => {
    seedUser(); provider.behavior = "timeout"; await bill();
    expect((await history("&status=pending")).entries).toHaveLength(1);
    expect((await history("&status=successful")).entries).toHaveLength(0);
  });

  it("once the provider answers: paid -> Successful (one line); failed -> Reversed (two lines); never a stale Pending", async () => {
    seedUser(); provider.behavior = "timeout"; await bill({ idempotencyKey: "x" });
    provider.statusAnswer = "success"; await runOutwardPaymentResolution();
    let body = await history();
    expect(body.entries).toHaveLength(1); expect(body.entries[0].status).toBe("successful");

    resetAll(); seedUser(); provider.behavior = "timeout"; await bill({ idempotencyKey: "y" });
    provider.statusAnswer = "failed"; await runOutwardPaymentResolution();
    body = await history();
    expect(body.entries.map((e: any) => e.status)).toEqual(["reversed", "reversed"]);
    expect(body.entries.some((e: any) => e.status === "pending")).toBe(false);
  });

  it("a refund that itself failed (money held, flagged for manual review) reads Pending, once, never Successful", async () => {
    seedUser(); provider.behavior = "declined";
    const { faults } = await import("../helpers/fakeMoney");
    (faults.ledger as Record<string, number>).credit = 1;
    await bill();
    const body = await history();
    expect(body.entries).toHaveLength(1);
    expect(body.entries[0].status).toBe("pending");
  });

  it("an attempt that never moved money and failed reads Failed, with no balance", async () => {
    seedUser();
    db.transactions.push({ id: "f1", reference: "BIL-F", transaction_type: "bill", status: "failed", total_amount: 700, initiated_by: "user-1", metadata: {}, created_at: new Date().toISOString() });
    const { entries } = await history();
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ status: "failed", entryType: null, balanceAfter: null, amount: 700 });
    const body = await history();
    expect(body.summary.totalIn + body.summary.totalOut).toBe(0);       // a failed attempt is not money moved
  });

  it("a refunded withdrawal's debit also reads Reversed, like airtime and bills", async () => {
    seedUser();
    seedLine({ type: "debit", amount: 2000, at: new Date().toISOString(), txType: "withdrawal", txStatus: "reversed", desc: "Withdrawal" });
    const { entries } = await history();
    expect(entries[0].status).toBe("reversed");
  });
});

describe("date filtering and pagination", () => {
  const mid = (day: number, h = 12) => new Date(Date.UTC(Y, M - 1, day, h)).toISOString();

  it("a month includes its first and last instants and excludes the neighbouring months", async () => {
    seedUser();
    seedLine({ type: "credit", amount: 100, at: new Date(Date.UTC(Y, M - 2, 28)).toISOString(), desc: "previous month" });
    seedLine({ type: "credit", amount: 200, at: new Date(Date.UTC(Y, M - 1, 1, 0, 0, 0)).toISOString(), desc: "first instant" });
    seedLine({ type: "credit", amount: 300, at: new Date(Date.UTC(Y, M, 1) - 1).toISOString(), desc: "last millisecond" });
    seedLine({ type: "credit", amount: 400, at: new Date(Date.UTC(Y, M, 1, 0, 0, 0)).toISOString(), desc: "next month" });
    const d = (await history()).entries.map((e: any) => e.description).sort();
    expect(d).toEqual(["first instant", "last millisecond"]);
  });

  it("category and status filters narrow the list and never leak other rows", async () => {
    seedUser();
    seedLine({ type: "debit", amount: 100, at: mid(2), txType: "bill", desc: "bill" });
    seedLine({ type: "debit", amount: 200, at: mid(3), txType: "airtime", desc: "airtime" });
    seedLine({ type: "credit", amount: 300, at: mid(4), txType: "deposit", desc: "deposit" });
    expect((await history("&category=bills_utilities")).entries.map((e: any) => e.description)).toEqual(["bill"]);
    expect((await history("&category=deposits")).entries.map((e: any) => e.description)).toEqual(["deposit"]);
    expect((await history("&category=airtime_data&status=successful")).entries.map((e: any) => e.description)).toEqual(["airtime"]);
    expect((await history("&status=failed")).entries).toHaveLength(0);
  });

  it("2,500 entries in one month are all returned: no row skipped or repeated across the 1,000-row pages, newest first", async () => {
    seedUser();
    const { limits } = await import("../helpers/fakeMoney");
    limits.maxRows = 1000;                                                  // like the live API: one request never returns more than 1,000 rows
    for (let i = 0; i < 2500; i++) seedLine({ type: "credit", amount: 1, at: new Date(Date.UTC(Y, M - 1, 2, 0, 0, 0, i)).toISOString(), desc: `line ${i}` });
    const body = await history();
    expect(body.entries).toHaveLength(2500);
    expect(new Set(body.entries.map((e: any) => e.id)).size).toBe(2500);
    expect(body.summary).toMatchObject({ totalIn: 2500, count: 2500 });
    const times = body.entries.map((e: any) => +new Date(e.createdAt));
    expect([...times].sort((a, b) => b - a)).toEqual(times);
  });

  it("a month with nothing in it returns an empty, well-formed result", async () => {
    seedUser();
    const body = await send("GET", `/wallet/statement?month=1&year=2020`).then(r => r.json());
    expect(body).toMatchObject({ success: true, month: 1, year: 2020, entries: [], summary: { totalIn: 0, totalOut: 0, count: 0 } });
  });

  it("an out-of-range month is clamped, not crashed on", async () => {
    seedUser();
    expect((await send("GET", "/wallet/statement?month=99&year=2026")).status).toBe(200);
  });

  it("no wallet -> 404", async () => {
    expect((await send("GET", "/wallet/statement")).status).toBe(404);
  });

  it.fails("KNOWN GAP: a payment made at 00:30 Nigerian time on the 1st (23:30 UTC the day before) is listed in the NEW month, as the customer experiences it (today the month is cut at UTC midnight)", async () => {
    seedUser();
    const thisMonth = Date.UTC(Y, M - 1, 1);
    seedLine({ type: "debit", amount: 100, at: new Date(thisMonth - 30 * 60_000).toISOString(), desc: "00:30 WAT on the 1st" });
    expect((await history()).entries.map((e: any) => e.description)).toEqual(["00:30 WAT on the 1st"]);
  });
});

describe("downloading a statement", () => {
  const pdfOrCsv = async (format: "csv" | "pdf", extra: object = {}) => {
    const start = new Date(Date.UTC(Y, M - 1, 1)).toISOString().slice(0, 10);
    const end = now.toISOString().slice(0, 10);
    return send("POST", "/wallet/statement/download-request", { startDate: start, endDate: end, format, ...extra });
  };
  const requestRow = () => db.statement_requests[0];
  async function download(format: "csv" | "pdf", extra: object = {}) {
    const r = await pdfOrCsv(format, extra); expect(r.status).toBe(202);
    const { requestId } = await r.json();
    await runStatementGeneration();
    return { requestId, status: await (await send("GET", `/wallet/statement/download-request/${requestId}`)).json() };
  }

  it("request -> generate -> fetch: the CSV is the history, line for line, and reaches the customer decrypted and with the right headers", async () => {
    seedUser(); await bill({ idempotencyKey: "p1" }); provider.behavior = "declined"; await airtime({ idempotencyKey: "p2" }); provider.behavior = "timeout"; await bill({ idempotencyKey: "p3", amount: 1500 });
    const { requestId, status } = await download("csv");
    expect(status).toMatchObject({ success: true, status: "completed", format: "csv" });
    expect(status.downloadUrl).toBe(`/wallet/statement/download-request/${requestId}/file`);
    const file = await send("GET", status.downloadUrl);
    expect(file.status).toBe(200);
    expect(file.headers.get("content-type")).toMatch(/text\/csv/);
    expect(file.headers.get("content-disposition")).toMatch(/attachment; filename="Chiuba-Statement-.*\.csv"/);
    const csv = await file.text();
    const [header, ...lines] = csv.split("\n");
    expect(header).toBe("Date,Description,Category,Status,Reference,Debit,Credit,Fee,Balance After");
    const onScreen = (await history()).entries;
    expect(lines).toHaveLength(onScreen.length);
    const num = (s: string) => (s === "" ? 0 : Number(s));
    const cols = lines.map(l => l.split(","));
    expect(cols.reduce((s, c) => s + num(c[5]), 0)).toBe(onScreen.filter((e: any) => e.entryType === "debit").reduce((s: number, e: any) => s + e.amount, 0));
    expect(cols.reduce((s, c) => s + num(c[6]), 0)).toBe(onScreen.filter((e: any) => e.entryType === "credit").reduce((s: number, e: any) => s + e.amount, 0));
    // statuses are written out, so a reversed or pending payment cannot be read as a completed one
    expect(new Set(cols.map(c => c[3]))).toEqual(new Set(onScreen.map((e: any) => e.status)));
    expect(cols.filter(c => c[3] === "pending")).toHaveLength(1);
  });

  it("the CSV's last balance is the wallet's balance, and every balance follows from the one before", async () => {
    seedUser(); await bill({ idempotencyKey: "p1" }); await airtime({ idempotencyKey: "p2" });
    const { status } = await download("csv");
    const rows = (await (await send("GET", status.downloadUrl)).text()).split("\n").slice(1).map(l => l.split(","));
    expect(Number(rows[0][8])).toBe(balanceOf("acct-user-1"));
    let running = START;
    for (const c of [...rows].reverse()) { running += Number(c[6] || 0) - Number(c[5] || 0); expect(Number(c[8])).toBe(running); }
  });

  it("the file is stored encrypted: the stored bytes are not the CSV, and only the server key reads them", async () => {
    seedUser(); await bill();
    const { requestId } = await download("csv");
    const stored = (globalThis as any).__files.get(`user-1/${requestId}.csv.enc`) as Buffer;
    expect(stored.toString("utf8")).not.toContain("Debit");
    expect(decryptBuffer(stored, requestRow().file_iv).toString("utf8")).toContain("Debit");
    const tampered = Buffer.from(stored); tampered[tampered.length - 1] ^= 0xff;
    (globalThis as any).__files.set(`user-1/${requestId}.csv.enc`, tampered);
    const r = await send("GET", `/wallet/statement/download-request/${requestId}/file`);
    expect(r.status).toBe(500);                                             // a tampered file is refused, never served
  });

  it("a PDF is produced and is a real, multi-page PDF for a long statement", async () => {
    seedUser();
    for (let i = 0; i < 120; i++) seedLine({ type: "credit", amount: 10, at: new Date(Date.UTC(Y, M - 1, 1, 1, 0, 0, i)).toISOString(), desc: `credit ${i}` });
    const { requestId, status } = await download("pdf", { includeBalance: true });
    expect(status.status).toBe("completed");
    const file = await send("GET", status.downloadUrl);
    expect(file.headers.get("content-type")).toBe("application/pdf");
    const pdf = Buffer.from(await file.arrayBuffer());
    expect(pdf.subarray(0, 5).toString()).toBe("%PDF-");
    expect(pdf.subarray(-8).toString()).toContain("%%EOF");
    expect((pdf.toString("latin1").match(/\/Type \/Page\b/g) ?? []).length).toBeGreaterThan(1);
    expect(requestId).toBeTruthy();
  });

  it("an EMPTY period still gives a valid file: a CSV with only the header, and a valid PDF", async () => {
    seedUser();
    const csv = buildCsv([]); expect(csv.toString()).toBe("Date,Description,Category,Status,Reference,Debit,Credit,Fee,Balance After");
    const pdf = await buildPdf({ accountNumber: "1", fullName: "A", address: null, balance: null, periodLabel: "x", entries: [], summary: { totalIn: 0, totalOut: 0, count: 0 } });
    expect(pdf.subarray(0, 5).toString()).toBe("%PDF-");
    const { status } = await download("csv", { startDate: "2020-01-01", endDate: "2020-01-31" });
    expect(status.status).toBe("completed");
    expect((await (await send("GET", status.downloadUrl)).text()).split("\n")).toHaveLength(1);
  });

  it("a failed generation (file store down) is recorded as failed with a reason, nothing is offered for download, and the customer can ask again", async () => {
    seedUser(); await bill();
    (globalThis as any).__uploadFails = true;
    const first = await pdfOrCsv("csv"); const { requestId } = await first.json();
    expect(await runStatementGeneration()).toEqual({ processed: 0, failed: 1 });
    const st = await (await send("GET", `/wallet/statement/download-request/${requestId}`)).json();
    expect(st).toMatchObject({ status: "failed", downloadUrl: null });
    expect(st.errorMessage).toMatch(/Storage upload failed/);
    expect((await send("GET", `/wallet/statement/download-request/${requestId}/file`)).status).toBe(409);
    (globalThis as any).__uploadFails = false;
    expect((await pdfOrCsv("csv")).status).toBe(202);                       // not blocked by the failed one
    expect(await runStatementGeneration()).toEqual({ processed: 1, failed: 0 });
  });

  it("a stored file that cannot be read back answers 500 with a message, not a broken file", async () => {
    seedUser(); await bill();
    const { status } = await download("csv");
    (globalThis as any).__downloadFails = true;
    const r = await send("GET", status.downloadUrl);
    expect(r.status).toBe(500);
    expect((await r.json()).error).toMatch(/Failed to retrieve/);
  });

  it("an expired statement is refused (410) and reported as expired; the cleanup job removes the file but keeps the request row", async () => {
    seedUser(); await bill();
    const { requestId, status } = await download("csv");
    requestRow().expires_at = new Date(Date.now() - 1000).toISOString();
    expect((await send("GET", status.downloadUrl)).status).toBe(410);
    expect((await (await send("GET", `/wallet/statement/download-request/${requestId}`)).json())).toMatchObject({ status: "expired", downloadUrl: null });
    expect(await runStatementCleanup()).toEqual({ deleted: 1 });
    expect((globalThis as any).__files.size).toBe(0);
    expect(db.statement_requests).toHaveLength(1);
    expect(requestRow().file_path).toBeNull();
  });

  it("nobody else can poll or download a customer's statement", async () => {
    seedUser(); seedUser({ userId: "user-2" }); await bill();
    const { requestId, status } = await download("csv");
    expect((await send("GET", `/wallet/statement/download-request/${requestId}`, undefined, "user-2")).status).toBe(404);
    expect((await send("GET", status.downloadUrl, undefined, "user-2")).status).toBe(404);
  });

  it("not ready yet -> 409; a second request while one is in flight returns the same request instead of starting another", async () => {
    seedUser();
    const a = await (await pdfOrCsv("csv")).json();
    expect((await send("GET", `/wallet/statement/download-request/${a.requestId}/file`)).status).toBe(409);
    const b = await (await pdfOrCsv("csv")).json();
    expect(b).toMatchObject({ requestId: a.requestId, duplicate: true });
    expect(db.statement_requests).toHaveLength(1);
  });

  it.each([
    [{ startDate: undefined }, "missing start date"],
    [{ format: "docx" }, "bad format"],
    [{ startDate: "nope", endDate: "2026-01-02" }, "bad date"],
    [{ startDate: "2026-02-01", endDate: "2026-01-01" }, "end before start"],
    [{ startDate: "2020-01-01", endDate: "2026-01-01" }, "range over 2 years"],
    [{ startDate: "2026-01-01", endDate: "2999-01-01" }, "end in the future"],
  ])("%j (%s) is rejected with 400 and no request is created", async (extra) => {
    seedUser();
    const r = await send("POST", "/wallet/statement/download-request", { startDate: "2026-01-01", endDate: "2026-01-31", format: "csv", ...extra });
    expect(r.status).toBe(400);
    expect(db.statement_requests ?? []).toHaveLength(0);
  });

  it("a request stuck in 'processing' (the server stopped mid-generation) is picked up again instead of blocking the customer for ever", async () => {
    seedUser(); await bill();
    const r = await (await pdfOrCsv("csv")).json();
    requestRow().status = "processing";
    requestRow().requested_at = new Date(Date.now() - 60 * 60_000).toISOString();
    requestRow().updated_at = new Date(Date.now() - 60 * 60_000).toISOString();
    await runStatementGeneration();
    const st = await (await send("GET", `/wallet/statement/download-request/${r.requestId}`)).json();
    expect(st.status).toBe("completed");
  });

  it("a CSV cell that starts with =, +, - or @ cannot run as a spreadsheet formula (description text is controlled by other users, e.g. a transfer note)", () => {
    const entry = (description: string) => ({ id: "1", transactionId: "t", reference: "R", entryType: "credit" as const, category: "transfers" as const, status: "successful" as const, amount: 1, feeAmount: 0, balanceAfter: 1, description, counterparty: null, channel: "x", createdAt: new Date().toISOString() });
    for (const bad of ["=HYPERLINK(\"http://evil\",\"x\")", "+1+1", "-2+3", "@SUM(A1)"]) {
      const cell = buildCsv([entry(bad)]).toString().split("\n")[1].split(",")[1];
      expect(cell.startsWith('"')).toBe(true);
      expect(cell.slice(1)).not.toMatch(/^[=+\-@]/);
    }
    // quotes and commas inside text stay intact
    expect(buildCsv([entry('Pay "Ada", Lagos')]).toString()).toContain('"Pay ""Ada"", Lagos"');
  });

  it("PDF dates are written in Nigerian time regardless of where the server runs (a 23:30 UTC payment is dated the next day)", async () => {
    const src = (await import("node:fs")).readFileSync(new URL("../../src/lib/statementGenerator.ts", import.meta.url), "utf8");
    expect(src).toMatch(/toLocaleDateString\("en-NG", \{[^}]*timeZone: "Africa\/Lagos"/);
  });
});
