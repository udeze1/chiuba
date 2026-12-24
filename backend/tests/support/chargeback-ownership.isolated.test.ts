import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest";
import express from "express";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";

// ISOLATED (Day 61, OW-84e and the case-opening half of OW-84d; no network, no database). The REAL customer route POST /support/tickets and the REAL admin route POST /support/admin/chargebacks over a programmable stand-in
// for the database. Before Day 61 the customer route attached ANY transaction id to a ticket and, for a chargeback issue, opened a case for it with the disputed total, so a foreign (or unknown, or not-a-UUID) id could create a
// case that blocked the real owner's genuine dispute (one case per transaction). What this proves:
//   1. a transaction that is not the caller's (or one they took no part in) is ONE generic 404 and creates NOTHING: no ticket, no case;
//   2. the caller who was debited gets the ticket linked and, for a chargeback issue, the case; a participant (a ledger entry on the transaction, such as a recipient) gets the ticket linked and NO case;
//   3. a malformed id is refused the same way and never reaches the database as a UUID; a lookup failure is a stable 500, never treated as ownership;
//   4. no transaction id at all still creates a plain ticket (unchanged);
//   5. the admin route refuses a non-successful transaction (422) and a ticket that belongs to a different customer (422) before creating a case.
// Does NOT prove the database function's eligibility rules (tests/support/chargeback-refund-v2.live.test.ts).

const OWNER = "11111111-1111-4111-8111-111111111111", OTHER = "22222222-2222-4222-8222-222222222222", RECIPIENT = "33333333-3333-4333-8333-333333333333";
const TX_OWN = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", TX_FOREIGN = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", TX_TRANSFER = "cccccccc-cccc-4ccc-8ccc-cccccccccccc", TX_PENDING = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";

const st = vi.hoisted(() => ({
  txs: {} as Record<string, { initiated_by: string; transaction_type: string; status: string; total_amount: number; metadata: Record<string, unknown> | null }>,
  ledgerOwners: {} as Record<string, string[]>,     // transaction id -> account owner ids with a ledger entry on it
  tickets: [] as Array<Record<string, unknown>>,
  cases: [] as Array<Record<string, unknown>>,
  ticketRows: {} as Record<string, { id: string; user_id: string }>,
  lookupFails: false,
}));

vi.mock("../../src/lib/supabase", () => {
  const chain = (table: string) => {
    const s = { mode: "select", filters: {} as Record<string, unknown>, payload: undefined as Record<string, unknown> | undefined };
    const resolve = () => {
      if (table === "transactions" && s.mode === "select") {
        if (st.lookupFails) return { data: null, error: { message: "lookup failed internal detail" } };
        const t = st.txs[String(s.filters.id)]; return { data: t ?? null, error: null };
      }
      if (table === "ledger_entries" && s.mode === "select") {
        const owners = st.ledgerOwners[String(s.filters.transaction_id)] ?? [];
        return { data: owners.includes(String(s.filters["accounts.owner_id"])) ? { id: "le-1" } : null, error: null };
      }
      if (table === "support_tickets" && s.mode === "insert") { st.tickets.push(s.payload!); return { data: { id: "tk-new", created_at: "2026-01-01T00:00:00Z", status: "open" }, error: null }; }
      if (table === "support_tickets" && s.mode === "select") { const r = st.ticketRows[String(s.filters.id)]; return { data: r ?? null, error: null }; }
      if (table === "chargeback_cases" && s.mode === "insert") { st.cases.push(s.payload!); return { data: { id: "cb-new", transaction_id: s.payload!.transaction_id, amount: s.payload!.amount, status: "open", created_at: "x" }, error: null }; }
      return { data: null, error: null };
    };
    const b: Record<string, unknown> = {};
    for (const m of ["select", "neq", "not", "in", "order", "limit", "is", "gte", "lt", "or"]) b[m] = () => b;
    b.eq = (c: string, v: unknown) => { s.filters[c] = v; return b; };
    b.insert = (v: Record<string, unknown>) => { s.mode = "insert"; s.payload = v; return b; };
    b.update = () => b;
    b.maybeSingle = async () => resolve(); b.single = async () => resolve();
    b.then = (res: (v: unknown) => unknown) => Promise.resolve(table === "support_tickets" && s.mode === "select" ? { data: [], error: null } : resolve()).then(res);
    return b;
  };
  const supabase = { from: (t: string) => chain(t), rpc: async () => ({ data: null, error: null }) };
  return { supabase, createAuthClient: () => supabase };
});
vi.mock("../../src/middleware/auth", () => ({
  authMiddleware: (req: { headers: Record<string, string>; userId?: string }, _r: unknown, next: () => void) => { req.userId = req.headers["x-user"]; next(); },
  requireAdmin: (req: { userId?: string; adminRole?: unknown }, _r: unknown, next: () => void) => { req.userId = "admin-1"; req.adminRole = { name: "ops", permissions: { resolve_chargebacks: true } }; next(); },
}));
vi.mock("../../src/lib/events", () => ({ emitEvent: async () => ({ id: "ev-1" }) }));
vi.mock("../../src/lib/supportDeliveryHealth", () => ({ emitSupportEventSafely: async () => undefined }));
vi.mock("../../src/lib/supportIntelligence", async (orig) => ({
  ...(await orig<typeof import("../../src/lib/supportIntelligence")>()),
  scorePriority: async () => "normal", routeToTeam: () => "payments", checkFraudAutoEscalation: async () => false,
}));
vi.mock("../../src/lib/security", async (orig) => ({ ...(await orig<typeof import("../../src/lib/security")>()), logAdminAction: async () => undefined }));

import supportRoutes from "../../src/routes/support";
import { authMiddleware } from "../../src/middleware/auth";

let server: Server; let base = "";
beforeAll(async () => { const app = express(); app.use(express.json()); app.use("/support", authMiddleware as never, supportRoutes); await new Promise<void>((r) => { server = app.listen(0, "127.0.0.1", () => r()); }); base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`; });
afterAll(() => new Promise<void>((r) => server.close(() => r())));
const realError = console.error;
beforeEach(() => {
  st.tickets = []; st.cases = []; st.lookupFails = false;
  st.txs = {
    [TX_OWN]: { initiated_by: OWNER, transaction_type: "withdrawal", status: "success", total_amount: 5000, metadata: null },
    [TX_FOREIGN]: { initiated_by: OTHER, transaction_type: "withdrawal", status: "success", total_amount: 7000, metadata: null },
    [TX_TRANSFER]: { initiated_by: OTHER, transaction_type: "transfer", status: "success", total_amount: 3000, metadata: null },
    [TX_PENDING]: { initiated_by: OWNER, transaction_type: "withdrawal", status: "pending", total_amount: 100, metadata: null },
  };
  st.ledgerOwners = { [TX_TRANSFER]: [OTHER, RECIPIENT] };
  st.ticketRows = { "tk-owner": { id: "tk-owner", user_id: OWNER }, "tk-other": { id: "tk-other", user_id: OTHER } };
  console.error = () => undefined;
});
afterAll(() => { console.error = realError; });
let seq = 0;
const openTicket = async (user: string, body: Record<string, unknown>) => {
  const r = await fetch(`${base}/support/tickets`, { method: "POST", headers: { "content-type": "application/json", "x-user": user }, body: JSON.stringify({ topic: "Transactions & Payments", issue: "Double debit", description: `unique ${seq++}`, ...body }) });
  return { status: r.status, body: await r.json() as Record<string, any> };   // eslint-disable-line @typescript-eslint/no-explicit-any
};
const adminOpen = async (body: Record<string, unknown>) => {
  const r = await fetch(`${base}/support/admin/chargebacks`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  return { status: r.status, body: await r.json() as Record<string, any> };   // eslint-disable-line @typescript-eslint/no-explicit-any
};

describe("OW-84e: the customer route", () => {
  it("a foreign transaction id: one generic 404, no ticket, no case (the owner's later genuine dispute is not blocked)", async () => {
    const r = await openTicket(OWNER, { transactionId: TX_FOREIGN });
    expect(r.status).toBe(404); expect(r.body.code).toBe("TRANSACTION_NOT_FOUND"); expect(JSON.stringify(r.body)).not.toMatch(/OTHER|7000|withdrawal/);
    expect(st.tickets).toEqual([]); expect(st.cases).toEqual([]);
  });
  it("an unknown id and a malformed id get the identical answer (existence is not revealed) and create nothing", async () => {
    const unknown = await openTicket(OWNER, { transactionId: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee" });
    const bad = await openTicket(OWNER, { transactionId: "not-a-uuid" });
    const object = await openTicket(OWNER, { transactionId: { $ne: "x" } });
    expect(unknown.status).toBe(404); expect(bad.status).toBe(404); expect(object.status).toBe(404);
    expect(unknown.body).toEqual(bad.body); expect(bad.body).toEqual(object.body); expect(st.tickets).toEqual([]); expect(st.cases).toEqual([]);
  });
  it("the debited customer: the ticket is linked and, for a chargeback issue, the case is opened with the transaction's own total", async () => {
    const r = await openTicket(OWNER, { transactionId: TX_OWN });
    expect(r.status).toBe(201); expect(st.tickets).toHaveLength(1); expect(st.tickets[0].transaction_id).toBe(TX_OWN);
    expect(st.cases).toHaveLength(1); expect(st.cases[0].transaction_id).toBe(TX_OWN); expect(st.cases[0].amount).toBe(5000); expect(r.body.chargebackId).toBe("cb-new");
  });
  it("a participant (the recipient of a transfer, with a ledger entry on it): the ticket is linked, NO case is opened", async () => {
    const r = await openTicket(RECIPIENT, { transactionId: TX_TRANSFER, issue: "Money not received" });
    expect(r.status).toBe(201); expect(st.tickets).toHaveLength(1); expect(st.tickets[0].transaction_id).toBe(TX_TRANSFER); expect(st.cases).toEqual([]); expect(r.body.chargebackId).toBeNull();
  });
  it("a customer with no part in a transfer is refused even though the transaction exists", async () => {
    const r = await openTicket("44444444-4444-4444-8444-444444444444", { transactionId: TX_TRANSFER });
    expect(r.status).toBe(404); expect(st.tickets).toEqual([]); expect(st.cases).toEqual([]);
  });
  it("no transaction id: a plain ticket, unchanged; a non-chargeback issue on the caller's own transaction opens no case", async () => {
    const plain = await openTicket(OWNER, {});
    expect(plain.status).toBe(201); expect(st.cases).toEqual([]);
    const other = await openTicket(OWNER, { transactionId: TX_OWN, issue: "App feedback" });
    expect(other.status).toBe(201); expect(st.cases).toEqual([]);
  });
  it("an ownership lookup failure is a stable 500 with no database text and creates nothing (never treated as ownership)", async () => {
    st.lookupFails = true;
    const r = await openTicket(OWNER, { transactionId: TX_OWN });
    expect(r.status).toBe(500); expect(JSON.stringify(r.body)).not.toMatch(/internal detail/); expect(st.tickets).toEqual([]); expect(st.cases).toEqual([]);
  });
});

describe("OW-84d/e: the admin route that opens a case", () => {
  it("a successful transaction with the customer's own ticket opens the case with the transaction's total", async () => {
    const r = await adminOpen({ transactionId: TX_OWN, ticketId: "tk-owner" });
    expect(r.status).toBe(201); expect(st.cases).toHaveLength(1); expect(st.cases[0].amount).toBe(5000);
  });
  it("a pending (or failed) transaction is refused 422: it moved no money and a case on it would block the real dispute", async () => {
    const r = await adminOpen({ transactionId: TX_PENDING, ticketId: "tk-owner" });
    expect(r.status).toBe(422); expect(r.body.code).toBe("TRANSACTION_NOT_REFUNDABLE"); expect(st.cases).toEqual([]);
  });
  it("a ticket that belongs to a different customer than the one debited is refused 422", async () => {
    const r = await adminOpen({ transactionId: TX_OWN, ticketId: "tk-other" });
    expect(r.status).toBe(422); expect(r.body.code).toBe("TICKET_TRANSACTION_MISMATCH"); expect(st.cases).toEqual([]);
  });
});
