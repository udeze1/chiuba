import { describe, it, expect, vi, beforeEach, beforeAll, afterAll } from "vitest";
import express from "express";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";

// Route-level test of the REAL src/routes/webhooks.ts inbound-credit path, against an in-memory stand-in for the
// database that mirrors the live constraints that matter here: transactions.idempotency_key is UNIQUE, and
// payment_references has NO uniqueness on provider_reference (confirmed from the live catalog 2026-10-25).
// Every other collaborator (events, signals, rules, treasury, the ledger RPC) is stubbed; the ledger stub records
// each credit so the test can count how many times a customer was actually credited.
// Nothing here touches the network or the live project.

type Row = Record<string, any>;
const db: { accounts: Row[]; transactions: Row[]; payment_references: Row[] } = { accounts: [], transactions: [], payment_references: [] };
const credits: Array<{ accountId: string; transactionId: string; amount: number }> = [];
const DB_LATENCY_MS = 4; // every call yields, so two simultaneous requests genuinely interleave

vi.mock("../../src/lib/supabase", () => {
  const delay = () => new Promise<void>(r => setTimeout(r, DB_LATENCY_MS));
  const from = (table: keyof typeof db) => {
    let op: "select" | "insert" | "update" = "select";
    let payload: Row = {};
    const filters: Array<(r: Row) => boolean> = [];
    let head = false, wantRow = false, one: "single" | "maybe" | null = null;

    const run = async () => {
      await delay();
      const rows = db[table];
      if (op === "insert") {
        if (table === "transactions" && payload.idempotency_key && rows.some(r => r.idempotency_key === payload.idempotency_key)) {
          return { data: null, error: { code: "23505", message: "duplicate key value violates unique constraint \"transactions_idempotency_key_key\"" }, count: null };
        }
        const row = { status: "pending", ...payload };
        rows.push(row);
        return { data: wantRow ? row : null, error: null, count: null };
      }
      const matched = rows.filter(r => filters.every(f => f(r)));
      if (op === "update") { matched.forEach(r => Object.assign(r, payload)); return { data: null, error: null, count: null }; }
      if (head) return { data: null, error: null, count: matched.length };
      if (one === "maybe") {
        if (matched.length > 1) return { data: null, error: { code: "PGRST116", message: "multiple rows returned" }, count: null };
        return { data: matched[0] ?? null, error: null, count: null };
      }
      if (one === "single") return matched[0] ? { data: matched[0], error: null, count: null } : { data: null, error: { message: "no rows" }, count: null };
      return { data: matched, error: null, count: matched.length };
    };

    const b: any = {
      select: (_c?: string, opts?: { head?: boolean }) => { if (opts?.head) head = true; if (op !== "select") wantRow = true; return b; },
      insert: (p: Row) => { op = "insert"; payload = p; return b; },
      update: (p: Row) => { op = "update"; payload = p; return b; },
      eq: (c: string, v: unknown) => { filters.push(r => r[c] === v); return b; },
      gte: (c: string, v: unknown) => { filters.push(r => r[c] >= (v as never)); return b; },
      in: (c: string, v: unknown[]) => { filters.push(r => v.includes(r[c])); return b; },
      is: (c: string, v: unknown) => { filters.push(r => (r[c] ?? null) === v); return b; },
      order: () => b, limit: () => b,
      maybeSingle: () => { one = "maybe"; return run(); },
      single: () => { one = "single"; return run(); },
      then: (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) => run().then(res, rej),
    };
    return b;
  };
  return { supabase: { from } };
});

vi.mock("../../src/lib/payments", () => ({
  getProviderByName: (name: string) => name !== "vfd" ? undefined : ({
    name: "vfd",
    verifyWebhookSignature: (_raw: Buffer, headers: Record<string, unknown>) => headers["x-test-sig"] === "ok",
    parseWebhookEvent: (raw: Buffer) => JSON.parse(raw.toString()),
  }),
}));
vi.mock("../../src/lib/ledger", () => ({
  creditAccount: async (p: { accountId: string; transactionId: string; amount: number }) => {
    await new Promise(r => setTimeout(r, DB_LATENCY_MS));
    credits.push(p);
    return { balanceBefore: 0, balanceAfter: p.amount, entryId: "e" };
  },
}));
vi.mock("../../src/lib/events", () => ({ emitEvent: async () => ({ id: "evt-1" }) }));
vi.mock("../../src/lib/signals", () => ({ emitSignal: async () => undefined, RULES: new Proxy({}, { get: () => "rule" }) }));
vi.mock("../../src/lib/outcomes", () => ({ recordOutcome: async () => undefined }));
vi.mock("../../src/lib/compliance", () => ({ writeAuditLog: async () => undefined }));
vi.mock("../../src/lib/rules", () => ({ enforceRules: async () => ({ allowed: true }) }));
vi.mock("../../src/lib/treasury", () => ({ triggerLiquidityEvent: () => undefined, fulfillSettlementForecastByTransaction: async () => undefined, markForecastFailedByTransaction: async () => undefined }));
vi.mock("../../src/lib/systemIntelligence", () => ({ ingestSystemEvent: async () => undefined }));
vi.mock("../../src/lib/platformAccounts", () => ({ getSuspenseAccount: async () => ({ id: "suspense-1" }) }));

import webhooksRouter from "../../src/routes/webhooks";

let server: Server; let base: string;
beforeAll(async () => {
  const app = express();
  app.use(express.json({ verify: (req, _res, buf) => { (req as express.Request & { rawBody?: Buffer }).rawBody = Buffer.from(buf); } }));
  app.use("/webhooks", webhooksRouter);
  await new Promise<void>(r => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => { await new Promise(r => server.close(r)); });

beforeEach(() => {
  db.accounts = [{ id: "acct-1", owner_id: "user-1", account_status: "active", account_number: "9900000001", provider: "vfd" }];
  db.transactions = []; db.payment_references = []; credits.length = 0;
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

const inbound = (providerReference = "VFD-REF-1", amount = 5000) => ({
  eventType: "credit", providerReference, status: "success", amount, destinationAccountNumber: "9900000001", raw: { providerReference },
});
const deliver = (body: object, sig = "ok") => fetch(`${base}/webhooks/vfd`, { method: "POST", headers: { "content-type": "application/json", "x-test-sig": sig }, body: JSON.stringify(body) });

describe("inbound bank-transfer webhook: crediting a customer", () => {
  it("a validly signed inbound credit credits the customer exactly once, with one deposit and one payment reference", async () => {
    const res = await deliver(inbound());
    expect(res.status).toBe(200);
    expect(credits).toHaveLength(1);
    expect(credits[0]).toMatchObject({ accountId: "acct-1", amount: 5000 });
    expect(db.transactions.filter(t => t.transaction_type === "deposit" && t.status === "success")).toHaveLength(1);
    expect(db.payment_references).toHaveLength(1);
  });

  it("an invalid signature is rejected and nothing is credited", async () => {
    const res = await deliver(inbound(), "forged");
    expect(res.status).toBe(401);
    expect(credits).toHaveLength(0);
    expect(db.transactions).toHaveLength(0);
  });

  it("the provider re-delivering the same webhook AFTER the first finished does not credit twice", async () => {
    expect((await deliver(inbound())).status).toBe(200);
    const second = await deliver(inbound());
    expect(second.status).toBe(200);
    expect(credits).toHaveLength(1);
  });

  it("a zero-amount inbound credit is ignored", async () => {
    await deliver(inbound("VFD-REF-0", 0));
    expect(credits).toHaveLength(0);
  });

  it("two different transfers (different provider references) are both credited", async () => {
    await deliver(inbound("VFD-REF-A", 1000));
    await deliver(inbound("VFD-REF-B", 2000));
    expect(credits.map(c => c.amount).sort()).toEqual([1000, 2000]);
  });
});

// DEFECT (found in Step 1): handleInboundCredit looks the provider reference up in payment_references, then
// inserts the deposit transaction WITHOUT an idempotency key and the payment reference without any uniqueness
// guard. Two deliveries of the same webhook that overlap in time both pass the lookup before either has written,
// so the customer is credited twice for one real bank transfer. The Suspense path in the same file already does
// this correctly (idempotency key `suspense-credit-<providerReference>`). The fix needs no migration (it reuses
// the existing UNIQUE transactions.idempotency_key) but changes the frozen Transfers & Payments area, so it is
// recorded as a known gap until approved. When fixed, switch this to a plain `it`.
describe("KNOWN GAP: simultaneous duplicate deliveries", () => {
  it.fails("two overlapping deliveries of the same inbound credit credit the customer only once", async () => {
    const [a, b] = await Promise.all([deliver(inbound("VFD-RACE-1")), deliver(inbound("VFD-RACE-1"))]);
    expect([a.status, b.status]).toEqual([200, 200]);
    expect(credits).toHaveLength(1);
    expect(db.transactions.filter(t => t.transaction_type === "deposit")).toHaveLength(1);
  });
});
