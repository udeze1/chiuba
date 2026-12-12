import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest";
import express from "express";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";

// ISOLATED (Day 61, completed Day 62; OW-84a and OW-84b including EVENT RECOVERY; no network, no database). The REAL PATCH /support/admin/chargebacks/:caseId/resolve handler, the REAL follow-up module
// (lib/chargebackFollowUps.ts) and the REAL scheduled sweep run over a programmable stand-in for the database and for emitEvent. The database function process_chargeback_refund is stubbed as "committed" (its atomicity,
// eligibility, fee, claim and audit behaviour are proven on a disposable database by tests/support/chargeback-refund-v2.live.test.ts and chargeback-refund-integrity.live.test.ts).
// History: Day 61 first CHARACTERISED two defects (a failure after the commit answered 500 although the customer was credited; a failed audit write vanished) and then inverted them. Day 62 found a third: the real emitEvent
// does NOT throw when its insert fails, it returns { id: null }, so a failed event was lost without a trace; and an event reported "pending" was never re-emitted. What this file proves:
//   1. a committed refund is NEVER reported as failed because a later step failed: 200, success, unfinished steps listed as pending;
//   2. an event that comes back with id null is a failure (pending), and a RETRY re-emits it exactly once; an event that already exists is never emitted again (deterministic identity: the refund transaction for a
//      refund, the disputed transaction for denied and closed) so duplicate delivery and repeated recovery produce no second notification;
//   3. two recoveries at the same instant produce ONE event (compare-and-swap on the ticket row) and a recovery inside the lease reports "in progress" instead of emitting; a claimant that crashed after claiming is
//      recovered after the lease, once;
//   4. a repeat of a refunded case NEVER calls the refund function (nor any other database function); it only finishes follow-ups and answers 409 CB005 with refunded:true;
//   5. the scheduled sweep finishes interrupted cases (events, ticket message and resolution, audit row), skips cases it cannot attribute, is idempotent, and never moves money;
//   6. denied and closed: audit written once and a failed write is reported, never silent; the member signal is emitted once and only for denied.
// Does NOT prove anything about the database or the real events table.

const st = vi.hoisted(() => ({
  rpcCalls: [] as Array<{ fn: string; args: Record<string, unknown> }>,
  rpcResult: { data: [{ refund_transaction_id: "rt-1", amount: 5000, recipient_user_id: "cust-1" }], error: null } as { data: unknown; error: { code?: string; message: string } | null },
  caseStatus: "open" as string,
  caseRows: [] as Array<Record<string, unknown>>,                      // for the sweep
  refundTx: { id: "rt-1", total_amount: 5000, metadata: { beneficiary_user_id: "cust-1" } } as Record<string, unknown> | null,
  ticket: { id: "tk-1", user_id: "cust-1", created_at: "2026-01-01T00:00:00Z", status: "open", updated_at: "2026-01-01T00:00:00Z" } as Record<string, unknown> | null,
  events: [] as Array<{ id: string; transaction_id: string; event_type: string }>,
  emitCalls: [] as Array<{ eventType: string; transactionId?: string }>,
  emitMode: "ok" as "ok" | "null" | "throw",
  emitFailOnly: null as string | null,                                    // limit the failure mode to one event type
  messages: [] as Array<Record<string, unknown>>, priorAgentMessage: false,
  adminActions: [] as Array<Record<string, unknown>>, auditExists: true, failAuditInsert: false, failMessageInsert: false, failTicketRead: false,
  signals: [] as Array<Record<string, unknown>>,
  errors: [] as unknown[],
}));

vi.mock("../../src/lib/supabase", () => {
  const chain = (table: string) => {
    const s = { mode: "select", payload: undefined as Record<string, unknown> | undefined, eq: {} as Record<string, unknown>, neq: {} as Record<string, unknown>, isNull: [] as string[] };
    const resolve = () => {
      if (table === "chargeback_cases") {
        if (s.mode === "select" && s.eq.id !== undefined) return { data: { status: st.caseStatus, transaction_id: "tx-1", ticket_id: "tk-1", amount: 5000, resolved_at: "2026-01-01T00:00:00Z" }, error: null };
        if (s.mode === "select") return { data: st.caseRows, error: null };
        if (s.mode === "update") return { data: [{ id: "case-1" }], error: null };
      }
      if (table === "transactions" && s.mode === "select") return { data: st.refundTx, error: null };
      if (table === "events" && s.mode === "select") { const f = st.events.filter((e) => e.transaction_id === s.eq.transaction_id && e.event_type === s.eq.event_type); return { data: f, error: null }; }
      if (table === "support_tickets" && s.mode === "select") { if (st.failTicketRead) return { data: null, error: { message: "ticket store unavailable" } }; return { data: st.ticket, error: null }; }
      if (table === "support_tickets" && s.mode === "update") {
        const t = st.ticket; if (!t) return { data: [], error: null };
        if (s.eq.updated_at !== undefined && s.eq.updated_at !== t.updated_at) return { data: [], error: null };     // compare-and-swap lost
        if (s.neq.status !== undefined && t.status === s.neq.status) return { data: [], error: null };
        st.ticket = { ...t, ...s.payload }; return { data: [{ id: t.id }], error: null };
      }
      if (table === "ticket_messages" && s.mode === "select") return { data: st.priorAgentMessage ? [{ id: "m-1" }] : [], error: null };
      if (table === "ticket_messages" && s.mode === "insert") { if (st.failMessageInsert) return { data: null, error: { message: "message store unavailable" } }; st.messages.push(s.payload!); st.priorAgentMessage = true; return { data: null, error: null }; }
      if (table === "admin_actions" && s.mode === "select") return { data: st.auditExists ? [{ id: "a-1" }] : [], error: null };
      if (table === "admin_actions" && s.mode === "insert") { if (st.failAuditInsert) return { data: null, error: { message: "audit store unavailable" } }; st.adminActions.push(s.payload!); st.auditExists = true; return { data: null, error: null }; }
      return { data: null, error: null };
    };
    const b: Record<string, unknown> = {};
    for (const m of ["select", "not", "in", "order", "limit", "gte", "lte"]) b[m] = () => b;
    b.eq = (c: string, v: unknown) => { s.eq[c] = v; return b; };
    b.neq = (c: string, v: unknown) => { s.neq[c] = v; return b; };
    b.is = (c: string) => { s.isNull.push(c); return b; };
    b.update = (v: Record<string, unknown>) => { s.mode = "update"; s.payload = v; return b; };
    b.insert = (v: Record<string, unknown>) => { s.mode = "insert"; s.payload = v; return b; };
    b.maybeSingle = async () => resolve(); b.single = async () => resolve();
    b.then = (res: (v: unknown) => unknown) => Promise.resolve(resolve()).then(res);
    return b;
  };
  const supabase = { from: (t: string) => chain(t), rpc: async (fn: string, args: Record<string, unknown>) => { st.rpcCalls.push({ fn, args }); return st.rpcResult; } };
  return { supabase, createAuthClient: () => supabase };
});
vi.mock("../../src/middleware/auth", () => ({
  authMiddleware: (req: { userId?: string }, _r: unknown, next: () => void) => { req.userId = "admin-1"; next(); },
  requireAdmin: (req: { userId?: string; adminRole?: unknown }, _r: unknown, next: () => void) => { req.userId = "admin-1"; req.adminRole = { name: "ops", permissions: { resolve_chargebacks: true } }; next(); },
}));
// emitEvent like the real one: idempotent per (transaction_id, event_type); on insert failure it does NOT throw, it returns { id: null }
vi.mock("../../src/lib/events", () => ({
  emitEvent: async (e: { eventType: string; transactionId?: string }) => {
    st.emitCalls.push({ eventType: e.eventType, transactionId: e.transactionId });
    const applies = st.emitFailOnly === null || st.emitFailOnly === e.eventType;
    if (st.emitMode === "throw" && applies) throw new Error("event store unavailable");
    if (st.emitMode === "null" && applies) return { id: null, event_type: e.eventType };
    const existing = st.events.find((x) => x.transaction_id === e.transactionId && x.event_type === e.eventType);
    if (existing) return existing;
    const row = { id: `ev-${st.events.length + 1}`, transaction_id: String(e.transactionId), event_type: e.eventType }; st.events.push(row); return row;
  },
}));
vi.mock("../../src/lib/signals", async (orig) => ({ ...(await orig<typeof import("../../src/lib/signals")>()), emitSignal: async (s: Record<string, unknown>) => { st.signals.push(s); } }));

import supportRoutes from "../../src/routes/support";
import { finishChargebackFollowUps, recoverChargebackFollowUps, FOLLOW_UP_LEASE_MS } from "../../src/lib/chargebackFollowUps";

let server: Server; let base = "";
beforeAll(async () => { const app = express(); app.use(express.json()); app.use("/support", supportRoutes); await new Promise<void>((r) => { server = app.listen(0, "127.0.0.1", () => r()); }); base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`; });
afterAll(() => new Promise<void>((r) => server.close(() => r())));
const realError = console.error;
beforeEach(() => {
  st.rpcCalls = []; st.rpcResult = { data: [{ refund_transaction_id: "rt-1", amount: 5000, recipient_user_id: "cust-1" }], error: null };
  st.caseStatus = "open"; st.caseRows = []; st.refundTx = { id: "rt-1", total_amount: 5000, metadata: { beneficiary_user_id: "cust-1" } };
  st.ticket = { id: "tk-1", user_id: "cust-1", created_at: "2026-01-01T00:00:00Z", status: "open", updated_at: "2026-01-01T00:00:00Z" };
  st.events = []; st.emitCalls = []; st.emitMode = "ok"; st.emitFailOnly = null; st.messages = []; st.priorAgentMessage = false;
  st.adminActions = []; st.auditExists = true; st.failAuditInsert = false; st.failMessageInsert = false; st.failTicketRead = false; st.signals = []; st.errors = [];
  console.error = (...a: unknown[]) => { st.errors.push(a); };
});
afterAll(() => { console.error = realError; });
const resolveCase = async (resolution = "refunded") => {
  const r = await fetch(`${base}/support/admin/chargebacks/case-1/resolve`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ resolution, notes: "customer double debited" }) });
  return { status: r.status, body: await r.json() as Record<string, any> };   // eslint-disable-line @typescript-eslint/no-explicit-any
};
const direct = (over: Partial<Parameters<typeof finishChargebackFollowUps>[0]> = {}) => finishChargebackFollowUps({
  caseId: "case-1", ticketId: "tk-1", disputedTransactionId: "tx-1", resolution: "refunded", notes: "n", adminId: "admin-1", resolvedAt: "2026-01-01T00:00:00Z", auditBefore: "open", ...over,
});
const evTypes = () => st.events.map((e) => `${e.event_type}@${e.transaction_id}`).sort();

describe("the refund decision", () => {
  it("baseline: ONE refund call with only the case, the admin and the notes; the chargeback_resolved and support_ticket_resolved events are each emitted once, identified by the REFUND transaction; message and ticket done; 200 with no follow-up list", async () => {
    const r = await resolveCase();
    expect(r.status).toBe(200); expect(r.body.success).toBe(true); expect(r.body.followUp).toBeUndefined();
    expect(st.rpcCalls).toHaveLength(1); expect(st.rpcCalls[0].fn).toBe("process_chargeback_refund"); expect(Object.keys(st.rpcCalls[0].args).sort()).toEqual(["p_admin_id", "p_case_id", "p_notes"]);
    expect(evTypes()).toEqual(["chargeback_resolved@rt-1", "support_ticket_resolved@rt-1"]); expect(st.messages).toHaveLength(1); expect(st.ticket!.status).toBe("resolved"); expect(st.adminActions).toEqual([]);
  });
  it("every database refusal is relayed with a stable status and nothing after it runs", async () => {
    for (const [code, status] of [["CB005", 409], ["CB002", 409], ["CB003", 422], ["CB004", 422], ["CB006", 422], ["CB007", 422], ["CB008", 403], ["CB011", 422], ["CB012", 422], ["CB013", 422]] as const) {
      st.rpcResult = { data: null, error: { code, message: "refused" } }; st.emitCalls = []; st.messages = [];
      const r = await resolveCase(); expect(r.status, code).toBe(status); expect(st.emitCalls, code).toEqual([]); expect(st.messages, code).toEqual([]);
    }
    st.rpcResult = { data: null, error: { code: "XX000", message: "internal database detail" } };
    const r = await resolveCase(); expect(r.status).toBe(500); expect(JSON.stringify(r.body)).not.toMatch(/internal database detail/); expect(r.body.error).toMatch(/Nothing was changed/);
  });
});

describe("OW-84a: a committed refund is never reported as a failed refund", () => {
  it("the real failure mode: emitEvent returns id null (it does not throw): 200 success, pending ticket_event, no event row, refund function called once", async () => {
    st.emitMode = "null"; st.emitFailOnly = "support_ticket_resolved";
    const r = await resolveCase();
    expect(r.status).toBe(200); expect(r.body.success).toBe(true); expect(r.body.followUp).toEqual({ complete: false, pending: ["ticket_event"] });
    expect(evTypes()).toEqual(["chargeback_resolved@rt-1"]); expect(st.rpcCalls).toHaveLength(1);
  });
  it("an event store that THROWS is handled the same way (pending, 200)", async () => {
    st.emitMode = "throw"; const r = await resolveCase();
    expect(r.status).toBe(200); expect(r.body.followUp.pending.sort()).toEqual(["chargeback_event", "ticket_event"]); expect(st.ticket!.status).toBe("resolved");
  });
  it("the ticket message cannot be added: 200 success, pending ticket_message, the ticket is still resolved and the event emitted", async () => {
    st.failMessageInsert = true; const r = await resolveCase();
    expect(r.status).toBe(200); expect(r.body.followUp.pending).toEqual(["ticket_message"]); expect(st.ticket!.status).toBe("resolved"); expect(evTypes()).toContain("support_ticket_resolved@rt-1");
  });
  it("the ticket cannot be read: 200 success, pending ticket_resolution; NO event is emitted (the ticket row is the claim for both events), and the later sweep emits both exactly once", async () => {
    st.failTicketRead = true; const r = await resolveCase();
    expect(r.status).toBe(200); expect(r.body.followUp.pending).toEqual(["ticket_resolution"]); expect(st.events).toEqual([]);
    st.failTicketRead = false; st.caseStatus = "refunded"; st.caseRows = [{ id: "case-1", status: "refunded", transaction_id: "tx-1", ticket_id: "tk-1", resolution_notes: "n", resolved_at: "2026-01-01T00:00:00Z", resolved_by: "admin-1" }];
    expect((await recoverChargebackFollowUps()).stillPending).toBe(0); await recoverChargebackFollowUps();
    expect(evTypes()).toEqual(["chargeback_resolved@rt-1", "support_ticket_resolved@rt-1"]);
  });
});

describe("OW-84a: a repeat finishes the follow-ups and never refunds again", () => {
  it("after a first attempt whose events failed, a LATER repeat answers 409 CB005 refunded:true, re-emits each missing event exactly once, and calls NO database function", async () => {
    st.emitMode = "null";
    const first = await resolveCase();
    expect(first.status).toBe(200); expect(first.body.followUp.pending.sort()).toEqual(["chargeback_event", "ticket_event"]); expect(st.events).toEqual([]);
    st.emitMode = "ok"; st.caseStatus = "refunded"; (st.ticket as Record<string, unknown>).updated_at = "2026-01-01T00:00:00Z";   // the claim lease has passed
    const retry = await resolveCase();
    expect(retry.status).toBe(409); expect(retry.body.code).toBe("CB005"); expect(retry.body.refunded).toBe(true); expect(retry.body.followUp).toEqual({ complete: true, pending: [] });
    expect(evTypes()).toEqual(["chargeback_resolved@rt-1", "support_ticket_resolved@rt-1"]);
    expect(st.rpcCalls).toHaveLength(1);                                    // the single original call, nothing since
    const third = await resolveCase();
    expect(third.status).toBe(409); expect(st.events).toHaveLength(2); expect(st.messages).toHaveLength(1);     // duplicate delivery: nothing new
  });
  it("a repeat INSIDE the claim lease does not emit: it reports ticket_event_in_progress and leaves the event to the claimant", async () => {
    st.emitMode = "null"; st.emitFailOnly = "support_ticket_resolved"; await resolveCase();           // claimed (updated_at is now), event lost
    st.emitMode = "ok"; st.caseStatus = "refunded";
    const retry = await resolveCase();
    expect(retry.status).toBe(409); expect(retry.body.followUp.pending).toEqual(["ticket_event_in_progress"]); expect(evTypes()).toEqual(["chargeback_resolved@rt-1"]);
  });
  it("a repeat that asks for a different resolution on a refunded case is the plain 409 (no follow-up, no refund call)", async () => {
    st.caseStatus = "refunded"; const r = await resolveCase("denied");
    expect(r.status).toBe(409); expect(r.body.followUp).toBeUndefined(); expect(st.rpcCalls).toEqual([]); expect(st.emitCalls).toEqual([]);
  });
});

describe("event recovery: identity, duplicates, concurrency, interruption", () => {
  it("TWO recoveries at the same instant produce ONE support_ticket_resolved event (compare-and-swap on the ticket row); the loser reports in progress", async () => {
    const [a, b] = await Promise.all([direct(), direct()]);
    expect(st.events.filter((e) => e.event_type === "support_ticket_resolved")).toHaveLength(1);
    expect([...a.pending, ...b.pending].filter((x) => x === "ticket_event_in_progress")).toHaveLength(1);
  });
  it("an INTERRUPTED claimant (claimed the ticket, then the process died before emitting): inside the lease nothing is emitted; after the lease the event is emitted ONCE; a further run is a no-op", async () => {
    st.ticket = { ...st.ticket!, status: "resolved", updated_at: new Date().toISOString() };                // claimed just now, no event
    const early = await direct(); expect(early.pending).toContain("ticket_event_in_progress"); expect(st.events.filter((e) => e.event_type === "support_ticket_resolved")).toEqual([]);
    const later = await direct({ now: () => Date.now() + FOLLOW_UP_LEASE_MS + 5_000 });
    expect(later.pending).toEqual([]); expect(st.events.filter((e) => e.event_type === "support_ticket_resolved")).toHaveLength(1);
    const again = await direct({ now: () => Date.now() + 3 * FOLLOW_UP_LEASE_MS }); expect(again.complete).toBe(true); expect(st.events).toHaveLength(2);
  });
  it("the event already exists (a notification was sent) but the ticket status is missing: only the status is fixed, NO second event", async () => {
    st.events.push({ id: "ev-x", transaction_id: "rt-1", event_type: "support_ticket_resolved" }, { id: "ev-y", transaction_id: "rt-1", event_type: "chargeback_resolved" });
    const r = await direct(); expect(r.complete).toBe(true); expect(st.ticket!.status).toBe("resolved"); expect(st.events).toHaveLength(2);
  });
  it("an event with a failed insert is retried and, once the store recovers, emitted exactly once even if recovery runs many times", async () => {
    st.emitMode = "null"; const first = await direct(); expect(first.pending.sort()).toEqual(["chargeback_event", "ticket_event"]);
    st.emitMode = "ok"; const later = (): number => Date.now() + 60_000;
    for (let i = 0; i < 4; i++) await direct({ now: later });
    expect(evTypes()).toEqual(["chargeback_resolved@rt-1", "support_ticket_resolved@rt-1"]);
  });
  it("denied: the event is identified by the DISPUTED transaction; the member signal is emitted once, only for denied; closed and refunded emit no signal", async () => {
    await direct({ resolution: "denied" }); expect(evTypes()).toEqual(["support_ticket_resolved@tx-1"]); expect(st.signals).toHaveLength(1); expect(st.signals[0].transactionId).toBe("tx-1");
    await direct({ resolution: "denied", now: () => Date.now() + 60_000 }); expect(st.signals).toHaveLength(1);
    st.events = []; st.signals = []; st.ticket = { ...st.ticket!, status: "open", updated_at: "2026-01-01T00:00:00Z" };
    await direct({ resolution: "closed" }); expect(st.signals).toEqual([]);
  });
  it("the follow-ups never call a database function (nothing here can issue a refund)", async () => {
    await direct(); await direct({ resolution: "denied" }); await recoverChargebackFollowUps(); expect(st.rpcCalls).toEqual([]);
  });
});

describe("the scheduled sweep (interrupted requests are finished without anyone retrying)", () => {
  const caseRow = (over: Record<string, unknown> = {}) => ({ id: "case-1", status: "refunded", transaction_id: "tx-1", ticket_id: "tk-1", resolution_notes: "customer double debited", resolved_at: "2026-01-01T00:00:00Z", resolved_by: "admin-1", ...over });
  it("finishes an interrupted refunded case completely (events, message, ticket, audit row), once; a second sweep changes nothing", async () => {
    st.caseRows = [caseRow()]; st.auditExists = false;
    const one = await recoverChargebackFollowUps();
    expect(one).toEqual({ checked: 1, stillPending: 0, errors: [] });
    expect(evTypes()).toEqual(["chargeback_resolved@rt-1", "support_ticket_resolved@rt-1"]); expect(st.messages).toHaveLength(1); expect(st.adminActions).toHaveLength(1); expect(st.ticket!.status).toBe("resolved");
    const two = await recoverChargebackFollowUps({}); expect(two.stillPending).toBe(0); expect(st.events).toHaveLength(2); expect(st.messages).toHaveLength(1); expect(st.adminActions).toHaveLength(1);
  });
  it("skips a case with no recorded resolver, reports a real failure (event store down) as stillPending, and treats a held claim as not-a-failure", async () => {
    st.caseRows = [caseRow({ id: "case-2", resolved_by: null })]; expect((await recoverChargebackFollowUps()).stillPending).toBe(0); expect(st.emitCalls).toEqual([]);
    st.caseRows = [caseRow()]; st.emitMode = "null"; const down = await recoverChargebackFollowUps(); expect(down.stillPending).toBe(1); expect(down.errors[0]).toMatch(/case-1: .*ticket_event/);
    st.emitMode = "ok"; st.ticket = { ...st.ticket!, status: "resolved", updated_at: new Date().toISOString() }; st.events = [{ id: "e1", transaction_id: "rt-1", event_type: "chargeback_resolved" }];
    const held = await recoverChargebackFollowUps(); expect(held.stillPending).toBe(0); expect(held.errors).toEqual([]);
  });
});

describe("OW-84b: audit", () => {
  it("an OLDER function version (or a refund made before v2) wrote no audit row: the follow-ups write exactly ONE, checked; a failed write is listed as admin_audit and the refund is still reported as done", async () => {
    st.auditExists = false; const ok = await resolveCase();
    expect(ok.status).toBe(200); expect(st.adminActions).toHaveLength(1); expect(st.adminActions[0].action_type).toBe("resolve_chargeback"); expect(st.adminActions[0].target_entity_id).toBe("case-1");
    st.adminActions = []; st.auditExists = false; st.failAuditInsert = true; st.events = []; st.priorAgentMessage = false; st.ticket = { ...st.ticket!, status: "open", updated_at: "2026-01-01T00:00:00Z" };
    const failed = await resolveCase();
    expect(failed.status).toBe(200); expect(failed.body.success).toBe(true); expect(failed.body.followUp.pending).toEqual(["admin_audit"]); expect(JSON.stringify(st.errors)).toMatch(/admin audit row not written/);
  });
  it("denied: the route writes the audit row once (none exists); a failed write is reported, not silent; the refund function is never called", async () => {
    st.auditExists = false; const ok = await resolveCase("denied");
    expect(ok.status).toBe(200); expect(st.adminActions).toHaveLength(1); expect(st.rpcCalls).toEqual([]);
    st.adminActions = []; st.auditExists = false; st.failAuditInsert = true; st.ticket = { ...st.ticket!, status: "open", updated_at: "2026-01-01T00:00:00Z" }; st.events = [];
    const failed = await resolveCase("closed"); expect(failed.status).toBe(200); expect(failed.body.followUp.pending).toContain("admin_audit");
  });
});
