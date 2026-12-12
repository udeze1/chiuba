import { describe, it, expect, vi, beforeEach } from "vitest";
import express from "express";
import type { AddressInfo } from "net";

// The audit library, the outcome taxonomy, the request context and the money-route audit middleware, with a FAKE data layer (no database). What the real database enforces (append-only triggers,
// the trace function, real routes and ledger) is proved in audit-evidence.live.test.ts; this file proves the logic that must hold whatever the database does: fail-closed, honest outcomes, redaction.
const h = vi.hoisted(() => ({ inserts: [] as { table: string; row: any }[], mode: "ok" as "ok" | "fail" | "legacy_columns", failTables: new Set<string>(), txRow: null as null | Record<string, unknown> }));
vi.mock("../../src/lib/supabase", () => ({
  supabase: {
    // OW-94 option B (RL-10): a lost audit row is recorded ONLY through the restricted wrapper; any other function name is refused, as the database would refuse it.
    rpc: async (fn: string, a: any) => {
      if (fn !== "record_audit_write_failure") return { error: { message: "permission denied for function " + fn, code: "42501" } };
      // mirrors the checks in 20261120110000_audit_failure_writer_restricted.sql (object with a text action, at most 64 kB) and the three arguments
      const bad = typeof a?.p_pk !== "string" || typeof a?.p_message !== "string" || !a?.p_attempted || typeof a.p_attempted !== "object" || typeof a.p_attempted.action !== "string" || JSON.stringify(a.p_attempted).length > 65536;
      if (bad) return { error: { message: "attempted audit row must be a JSON object with an action", code: "22023" } };
      if (h.failTables.has("evidence_capture_failures")) return { error: { message: "simulated outage", code: "08006" } };
      h.inserts.push({ table: "evidence_capture_failures", row: { source_table: "audit_logs", attempted_event: a.p_attempted, message: a.p_message } }); return { error: null };
    },
    from: (table: string) => ({
    insert: async (row: any) => {
      if (h.failTables.has(table)) return { error: { message: "simulated outage", code: "08006" } };
      if (table === "audit_logs" && h.mode === "fail") return { error: { message: "simulated outage", code: "08006" } };
      if (table === "audit_logs" && h.mode === "legacy_columns" && "actor_type" in row) return { error: { message: 'column "actor_type" of relation "audit_logs" does not exist', code: "42703" } };
      h.inserts.push({ table, row }); return { error: null };
    },
    select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: h.txRow, error: null }) }) }),
  }) },
}));
vi.mock("../../src/lib/fraud", () => ({ triggerFraudCheck: async () => undefined, triggerLeadChecks: () => undefined }));

import { classifyPaymentOutcome, auditMoneyMovement } from "../../src/middleware/auditMoneyMovement";
import { recordAudit, redactForAudit, AuditUnavailableError } from "../../src/lib/audit";
import { correlationUuid, currentContext, runAsSystem, requestContextMiddleware } from "../../src/lib/requestContext";

beforeEach(() => { h.inserts = []; h.mode = "ok"; h.failTables.clear(); h.txRow = null; });
const auditRows = () => h.inserts.filter(i => i.table === "audit_logs").map(i => i.row);

describe("outcome taxonomy: rejected, failed, unknown, reversed, pending and succeeded are never interchangeable", () => {
  const cases: [number, unknown, string, string][] = [
    [200, { success: true, status: "success" }, "succeeded", "completed"],
    [200, { success: true }, "succeeded", "completed"],
    [403, { code: "TRANSACTION_AUTH_REQUIRED" }, "rejected", "TRANSACTION_AUTH_REQUIRED"],
    [400, { error: "Insufficient funds" }, "rejected", "Insufficient funds"],
    [429, { error: "slow down" }, "rejected", "slow down"],
    [200, { success: false, status: "failed" }, "failed", "processing_failed"],
    [200, { success: false, status: "reversed" }, "reversed", "money_returned"],
    [202, { requiresManualReview: true }, "pending", "held_for_manual_review"],
    [202, { success: true, status: "processing" }, "unknown", "provider_outcome_unknown"],
    [202, { success: true, status: "pending" }, "pending", "awaiting_settlement"],
    [500, { error: "boom" }, "unknown", "server_error_after_attempt"],
    [503, { code: "AUDIT_UNAVAILABLE" }, "unknown", "AUDIT_UNAVAILABLE"],
    [200, null, "succeeded", "completed"],
  ];
  it.each(cases)("HTTP %i %j -> %s (%s)", (status, body, outcome, reason) => { expect(classifyPaymentOutcome(status, body)).toEqual({ outcome, reason }); });
  it("the six outcomes are distinct values", () => { expect(new Set(cases.map(c => c[2])).size).toBe(6); });
});

describe("redaction", () => {
  it("removes credentials by key and by pattern and reduces identifiers to the last four; never mutates its input", () => {
    const input = { pin: "1234", otp: "999999", token: "abc", note: "password=hunter2hunter2", accountNumber: "0123456789", phone: "08012345678", nested: [{ recipientAccountNumber: "9876543210" }], amount: 500 };
    const copy = JSON.stringify(input); const out = JSON.stringify(redactForAudit(input));
    for (const s of ["1234", "999999", "\"abc\"", "hunter2", "0123456789", "08012345678", "9876543210"]) expect(out).not.toContain(s);
    expect(out).toContain("6789"); expect(out).toContain("500"); expect(JSON.stringify(input)).toBe(copy);
  });
});

describe("request context and actors", () => {
  it("a request id maps to the same UUID every time, and a UUID request id is its own correlation id", () => {
    expect(correlationUuid("client-supplied-id-123")).toBe(correlationUuid("client-supplied-id-123"));
    expect(correlationUuid("client-supplied-id-123")).not.toBe(correlationUuid("client-supplied-id-124"));
    const u = "0b1e5f64-6d54-4c9d-8e45-3f6d5b8a1a11"; expect(correlationUuid(u)).toBe(u);
  });
  it("outside any request the actor is the system; a scheduled job is its own identifiable actor with its own correlation id; two jobs never share one", async () => {
    expect(currentContext()).toEqual({ actorType: "system", actorId: null });
    const a = await runAsSystem("job_a", async () => currentContext()), b = await runAsSystem("job_b", async () => currentContext());
    expect([a.actorType, a.jobName, b.jobName]).toEqual(["scheduler", "job_a", "job_b"]); expect(a.correlationId).not.toBe(b.correlationId);
  });
  it("inside a request the actor is the authenticated user; a path under /admin makes the actor staff", async () => {
    const app = express(); app.use((req, _r, n) => { req.requestId = "req-ctx-test-1"; n(); }); app.use(requestContextMiddleware);
    app.get("/wallet/x", (req, res) => { (req as any).userId = "u1"; res.json(currentContext()); });
    app.get("/admin/x", (req, res) => { (req as any).userId = "a1"; res.json(currentContext()); });
    const s = await new Promise<import("http").Server>(r => { const x = app.listen(0, "127.0.0.1", () => r(x)); }); const base = `http://127.0.0.1:${(s.address() as AddressInfo).port}`;
    try { const c = await (await fetch(base + "/wallet/x")).json() as any, st = await (await fetch(base + "/admin/x")).json() as any;
      expect([c.actorType, c.actorId, c.correlationId]).toEqual(["customer", "u1", correlationUuid("req-ctx-test-1")]); expect([st.actorType, st.actorId]).toEqual(["staff", "a1"]); }
    finally { s.close(); }
  });
});

describe("recordAudit: required vs best-effort, and honest failure", () => {
  it("writes actor, subject, outcome, transaction link, reason and redacted state", async () => {
    expect(await recordAudit({ action: "x_done", outcome: "succeeded", subjectUserId: "cust", transactionId: "tx1", reason: "because", before: { status: "a", pin: "1" }, after: { status: "b" }, metadata: { otp: "1" } })).toBe(true);
    const r = auditRows()[0]; expect([r.action, r.outcome, r.user_id, r.transaction_id, r.reason, r.actor_type]).toEqual(["x_done", "succeeded", "cust", "tx1", "because", "system"]);
    expect(JSON.stringify(r)).not.toMatch(/"pin":"1"|"otp":"1"/);
  });
  it("REQUIRED: a failed write throws AuditUnavailableError (the caller must stop)", async () => {
    h.mode = "fail"; await expect(recordAudit({ action: "must_have" }, { required: true })).rejects.toBeInstanceOf(AuditUnavailableError);
  });
  it("BEST EFFORT: a failed write returns false, does not throw, and keeps a failure record naming the lost action", async () => {
    h.mode = "fail"; expect(await recordAudit({ action: "nice_to_have", entityId: "e1" })).toBe(false);
    const kept = h.inserts.find(i => i.table === "evidence_capture_failures"); expect(kept?.row.source_table).toBe("audit_logs"); expect(kept?.row.attempted_event.action).toBe("nice_to_have");
  });
  it("BOTH failing: still never throws for best-effort (and the loss is logged)", async () => {
    h.mode = "fail"; h.failTables.add("evidence_capture_failures"); expect(await recordAudit({ action: "doubly_lost" })).toBe(false);
  });
  it("before the audit migration is applied the extra fields are folded into metadata, nothing is lost and nothing throws", async () => {
    h.mode = "legacy_columns"; expect(await recordAudit({ action: "legacy_ok", outcome: "succeeded", transactionId: "tx9", reason: "r" })).toBe(true);
    const r = auditRows()[0]; expect("actor_type" in r).toBe(false); expect(r.metadata._audit.transaction_id).toBe("tx9"); expect(r.metadata._audit.outcome).toBe("succeeded");
  });
});

describe("money-route audit middleware (fake data layer)", () => {
  async function run(handler: (req: any, res: any) => void, body: Record<string, unknown> = { amount: 500, idempotencyKey: "k-123456789" }) {
    const app = express(); app.use(express.json()); app.use((req, _r, n) => { req.requestId = "req-mw-" + Math.random(); (req as any).userId = "cust-1"; n(); }); app.use(requestContextMiddleware);
    let ran = 0; app.post("/pay", auditMoneyMovement("transfer"), (req, res) => { ran++; handler(req, res); });
    const s = await new Promise<import("http").Server>(r => { const x = app.listen(0, "127.0.0.1", () => r(x)); }); const base = `http://127.0.0.1:${(s.address() as AddressInfo).port}`;
    try { const r = await fetch(base + "/pay", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }); const j = await r.json().catch(() => ({})); await new Promise(x => setTimeout(x, 60)); return { status: r.status, body: j as any, ran }; }
    finally { s.close(); }
  }
  it("records the attempt BEFORE the handler and the outcome AFTER, leaving the handler's answer unchanged", async () => {
    const r = await run((_q, res) => res.status(200).json({ success: true, transactionId: "tx-1", reference: "R1" }));
    expect([r.status, r.body.transactionId, r.ran]).toEqual([200, "tx-1", 1]);
    const rows = auditRows(); expect(rows.map(x => x.action)).toEqual(["payment_attempted", "payment_outcome"]);
    expect([rows[0].outcome, rows[1].outcome, rows[1].transaction_id]).toEqual(["attempted", "succeeded", "tx-1"]); expect(rows[0].correlation_id).toBe(rows[1].correlation_id);
  });
  it("FAIL CLOSED: if the attempt cannot be recorded the handler never runs and the customer gets 503 AUDIT_UNAVAILABLE", async () => {
    h.mode = "fail"; const r = await run((_q, res) => res.json({ success: true }));
    expect([r.status, r.body.code, r.ran]).toEqual([503, "AUDIT_UNAVAILABLE", 0]);
  });
  it("an outcome that cannot be recorded does not change or delay the customer's answer; the attempt record still stands", async () => {
    const r = await run((_q, res) => { h.mode = "fail"; res.status(200).json({ success: true, transactionId: "tx-2" }); });     // the outage starts after the attempt was written
    expect([r.status, r.body.transactionId]).toEqual([200, "tx-2"]);
    expect(h.inserts.filter(i => i.table === "audit_logs").map(i => i.row.action)).toEqual(["payment_attempted"]);               // no false success record, and the missing outcome is itself visible
    expect(h.inserts.some(i => i.table === "evidence_capture_failures")).toBe(true);
  });
  it("only the allow-listed non-secret request fields are stored: a PIN, token or password in the body never reaches the audit record", async () => {
    await run((_q, res) => res.json({ success: true }), { amount: 500, idempotencyKey: "k-123456789", recipientAccountNumber: "0123456789", loginPin: "482915", pin: "3917", password: "p", token: "t", signature: "s" });
    const all = JSON.stringify(auditRows());
    for (const s of ["482915", "3917", "loginPin", "password", "signature", "0123456789"]) expect(all).not.toContain(s);
    expect(auditRows()[0].metadata.request.recipientAccountNumber).toMatch(/6789$/);
  });
  it("a 4xx answer is recorded as rejected even when the idempotency key matches an older successful transaction (no relabelling)", async () => {
    h.txRow = { id: "old-tx", status: "success", created_at: new Date(Date.now() - 60_000).toISOString() };
    await run((_q, res) => res.status(403).json({ code: "TRANSACTION_AUTH_INVALID" }));
    const o = auditRows().find(x => x.action === "payment_outcome")!; expect([o.outcome, o.transaction_id]).toEqual(["rejected", null]);
  });
  it("a 5xx answer is linked to the transaction the request created and described by that transaction's real state", async () => {
    h.txRow = { id: "tx-new", status: "reversed", created_at: new Date().toISOString() };
    await run((_q, res) => res.status(500).json({ error: "Airtime purchase failed" }));
    const o = auditRows().find(x => x.action === "payment_outcome")!; expect([o.outcome, o.transaction_id, o.reason]).toEqual(["reversed", "tx-new", "money_returned"]);
  });
});
