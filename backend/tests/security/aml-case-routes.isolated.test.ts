import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest";
import express from "express";
import type { Server } from "http";
import type { AddressInfo } from "net";

// FAD-02 (application layer): the REAL AML routes of routes/admin.ts. SIMULATED: the database (in memory), the audit writer and the side effects of a decision.
const mem = vi.hoisted(() => ({ db: null as unknown as import("../helpers/memDb").MemDb, audits: [] as { actionType: string; metadata?: Record<string, unknown> }[] }));
vi.mock("../../src/lib/supabase", async () => {
  const { MemDb } = await import("../helpers/memDb"); mem.db = new MemDb();
  const supabase = { from: (t: string) => mem.db.from(t), rpc: (fn: string, args: Record<string, unknown>) => mem.db.rpc(fn, args), auth: { admin: {} } };
  return { supabase, createAuthClient: () => supabase };
});
vi.mock("../../src/lib/auditReliable", () => ({
  auditIntentFirst: async () => ({ ok: true }), auditCompletion: async () => undefined, auditAsync: () => undefined, newAuditKey: () => "k",
  auditBestEffort: async (p: { actionType: string; metadata?: Record<string, unknown> }) => { mem.audits.push(p); },
  auditViewRecord: async (p: { actionType: string; metadata?: Record<string, unknown> }) => { mem.audits.push(p); return "recorded"; }, pageAuditFailure: () => true,
}));
vi.mock("../../src/lib/fraud", async (orig) => ({ ...(await orig<typeof import("../../src/lib/fraud")>()), recomputeRiskProfile: async () => undefined }));
vi.mock("../../src/lib/events", async (orig) => ({ ...(await orig<typeof import("../../src/lib/events")>()), emitEvent: async () => ({ id: "e" }) }));
vi.mock("../../src/lib/signals", async (orig) => ({ ...(await orig<typeof import("../../src/lib/signals")>()), emitSignal: async () => undefined }));
vi.mock("../../src/lib/systemIntelligence", async (orig) => ({ ...(await orig<typeof import("../../src/lib/systemIntelligence")>()), ingestSystemEvent: async () => undefined }));

import admin from "../../src/routes/admin";

let server: Server; let base = "";
beforeAll(async () => {
  const app = express(); app.use(express.json());
  app.use("/admin", (req, _res, next) => { Object.assign(req, { userId: "staff-1", adminRole: { name: "owner", permissions: { "*": true, manage_aml_cases: true, review_str: true } } }); next(); }, admin);
  await new Promise<void>(r => { server = app.listen(0, "127.0.0.1", () => r()); }); base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>(r => server.close(() => r())));
const ORIGINAL = { evidence: ["3 transfers"], detections: [{ pattern: "structuring" }], auto_escalated: true };
beforeEach(() => { mem.db.reset(); mem.audits.length = 0; mem.db.rows("aml_cases").push({ id: "c1", user_id: "u1", case_status: "open", priority: 3, metadata: structuredClone(ORIGINAL) }); });
const call = async (method: string, path: string, body?: unknown) => {
  const r = await fetch(base + path, { method, headers: { "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => ({})) as Record<string, unknown> };
};
const row = () => mem.db.rows("aml_cases")[0] as { case_status: string; metadata: Record<string, any> };

describe("FAD-02: decisions never destroy evidence", () => {
  it("resolving keeps the original evidence and appends the decision", async () => {
    expect((await call("POST", "/admin/aml/cases/c1/resolve", { resolution: "escalated", reason: "needs a report" })).status).toBe(200);
    expect((await call("POST", "/admin/aml/cases/c1/resolve", { resolution: "cleared", reason: "explained by trade" })).status).toBe(200);
    expect(row().metadata).toMatchObject(ORIGINAL);
    expect(row().metadata.decision_history.map((d: { from: string; to: string; by: string }) => [d.from, d.to, d.by])).toEqual([["open", "escalated", "staff-1"], ["escalated", "cleared", "staff-1"]]);
  });
  it("a decided case cannot be decided or reassigned again", async () => {
    await call("POST", "/admin/aml/cases/c1/resolve", { resolution: "cleared", reason: "explained" });
    expect((await call("POST", "/admin/aml/cases/c1/resolve", { resolution: "closed", reason: "again" })).body.code).toBe("AML_CASE_DECIDED");
    expect((await call("POST", "/admin/aml/cases/c1/assign", { assignTo: "00000000-0000-4000-8000-0000000000a1" })).body.code).toBe("AML_CASE_DECIDED");
    expect(row().case_status).toBe("cleared"); expect(row().metadata.decision_history).toHaveLength(1);
  });
  it("an unknown resolution or a missing reason changes nothing", async () => {
    expect((await call("POST", "/admin/aml/cases/c1/resolve", { resolution: "open", reason: "x" })).status).toBe(400);
    expect((await call("POST", "/admin/aml/cases/c1/resolve", { resolution: "cleared" })).status).toBe(400);
    expect(row()).toMatchObject({ case_status: "open", metadata: ORIGINAL });
  });
  it("assigning an escalated case keeps it escalated", async () => {
    row().case_status = "escalated";
    expect((await call("POST", "/admin/aml/cases/c1/assign", { assignTo: "00000000-0000-4000-8000-0000000000a1" })).status).toBe(200);
    expect(row().case_status).toBe("escalated");
  });
  it("viewing the case list is recorded with identifiers only", async () => {
    expect((await call("GET", "/admin/aml/cases")).status).toBe(200);
    const view = mem.audits.find(a => a.actionType === "view_aml_cases")!;
    expect(view.metadata!.caseIds).toEqual(["c1"]); expect(JSON.stringify(view.metadata)).not.toContain("3 transfers");
  });
});

// W46 (visibility only; policy D-W45-2 undecided): deciding a critical case does not dispose of its STR. The decider is told, an audit row is left, and NOTHING is blocked or changed.
const everyRow = () => JSON.stringify([...mem.db.tables.values()]);
describe("W46: a case decided while its STR is still open", () => {
  it("cleared with a draft STR: succeeds, says so, audits it, and leaves the STR and the case evidence exactly as they were", async () => {
    mem.db.rows("str_reports").push({ id: "s1", risk_reference_id: "c1", status: "draft", details: "original" });
    const r = await call("POST", "/admin/aml/cases/c1/resolve", { resolution: "cleared", reason: "explained" });
    expect(r.status).toBe(200); expect(r.body.openStrReports).toEqual([{ id: "s1", status: "draft" }]); expect(String(r.body.note)).toMatch(/does not dispose/);
    expect(everyRow()).toContain("aml_case_decided_with_open_str"); expect(mem.db.rows("str_reports")[0]).toEqual({ id: "s1", risk_reference_id: "c1", status: "draft", details: "original" }); expect(row().metadata).toMatchObject(ORIGINAL);
  });
  it("closed with a pending_review STR is flagged the same way", async () => {
    mem.db.rows("str_reports").push({ id: "s1", risk_reference_id: "c1", status: "pending_review" }); const r = await call("POST", "/admin/aml/cases/c1/resolve", { resolution: "closed", reason: "done" }); expect(r.body.openStrReports).toEqual([{ id: "s1", status: "pending_review" }]);
  });
  it("no open STR, or an STR already dismissed/submitted, adds nothing", async () => {
    mem.db.rows("str_reports").push({ id: "s1", risk_reference_id: "c1", status: "dismissed" }, { id: "s2", risk_reference_id: "other", status: "draft" });
    const r = await call("POST", "/admin/aml/cases/c1/resolve", { resolution: "cleared", reason: "x" }); expect(r.status).toBe(200); expect(r.body.openStrReports).toBeUndefined(); expect(everyRow()).not.toContain("aml_case_decided_with_open_str");
  });
  it("escalating a case (still undecided) does not raise it", async () => {
    mem.db.rows("str_reports").push({ id: "s1", risk_reference_id: "c1", status: "draft" }); const r = await call("POST", "/admin/aml/cases/c1/resolve", { resolution: "escalated", reason: "x" }); expect(r.body.openStrReports).toBeUndefined();
  });
});

describe("W71: status changes go through the database function aml_case_transition() (one transaction: status + history event), never a direct UPDATE", () => {
  const events = () => mem.db.rows("aml_case_events") as { case_id: string; event_type: string; actor_id: string; from_status: string; to_status: string; reason: string; payload: Record<string, unknown> }[];
  const STAFF = "00000000-0000-4000-8000-0000000000b2";
  it("resolve: exactly one history event (actor, from, to, reason); the response carries its id; decision_history keeps the event id", async () => {
    const r = await call("POST", "/admin/aml/cases/c1/resolve", { resolution: "cleared", reason: "explained by trade" });
    expect(r.status).toBe(200); expect(events()).toHaveLength(1);
    expect(events()[0]).toMatchObject({ case_id: "c1", event_type: "resolution", actor_id: "staff-1", from_status: "open", to_status: "cleared", reason: "explained by trade" });
    expect(r.body.eventId).toBeTruthy(); expect(r.body.decisionHistoryRecorded).toBe(true);
    expect(row().metadata.decision_history[0]).toMatchObject({ from: "open", to: "cleared", eventId: events()[0].id });
    expect(mem.db.rpcCalls.map(c => c.fn)).toEqual(["aml_case_transition"]);
  });
  it("assign: one 'assigned' event naming the assignee; the status follows the existing rule", async () => {
    const r = await call("POST", "/admin/aml/cases/c1/assign", { assignTo: STAFF }); expect(r.status).toBe(200);
    expect(row()).toMatchObject({ case_status: "investigating", assigned_to: STAFF }); expect(events()[0]).toMatchObject({ event_type: "assigned", from_status: "open", to_status: "investigating", payload: { assigned_to: STAFF } });
  });
  it("a database error leaves the case untouched: status, history and evidence unchanged; the answer is an honest 500", async () => {
    mem.db.rpcError = { message: "connection reset", code: "08006" };
    const r = await call("POST", "/admin/aml/cases/c1/resolve", { resolution: "closed", reason: "done" });
    expect(r.status).toBe(500); expect(r.body.code).toBe("AML_TRANSITION_FAILED"); expect(row().case_status).toBe("open"); expect(row().metadata).toEqual(ORIGINAL); expect(events()).toHaveLength(0);
    const a = await call("POST", "/admin/aml/cases/c1/assign", { assignTo: STAFF }); expect(a.status).toBe(500); expect(row().case_status).toBe("open");
  });
  it("FAIL CLOSED: where the function is not installed the case is NOT changed by a direct update; the answer is 503", async () => {
    mem.db.rpcError = { message: "Could not find the function public.aml_case_transition", code: "PGRST202" };
    const r = await call("POST", "/admin/aml/cases/c1/resolve", { resolution: "cleared", reason: "x" });
    expect(r.status).toBe(503); expect(r.body.code).toBe("AML_TRANSITION_UNAVAILABLE"); expect(row().case_status).toBe("open"); expect(events()).toHaveLength(0);
  });
  it("a request that lost a race gets the stale answer (409), not a second decision", async () => {
    const { transitionAmlCase, amlTransitionHttp } = await import("../../src/lib/amlCaseTransition");
    row().case_status = "investigating";
    const r = await transitionAmlCase({ caseId: "c1", expectedStatus: "open", newStatus: "cleared", actorId: "staff-1", reason: "late" });
    expect(r).toMatchObject({ ok: false, kind: "stale", status: "investigating" }); expect(amlTransitionHttp(r as never)).toMatchObject({ status: 409, body: { code: "AML_CASE_CHANGED" } }); expect(events()).toHaveLength(0);
    const d = await transitionAmlCase({ caseId: "c1", expectedStatus: "investigating", newStatus: "cleared", actorId: "staff-1", reason: "ok" }); expect(d.ok).toBe(true);
    const again = await transitionAmlCase({ caseId: "c1", expectedStatus: "cleared", newStatus: "open" as never, actorId: "staff-1", reason: "reopen" });
    expect(again).toMatchObject({ ok: false, kind: "already_decided" }); expect(events()).toHaveLength(1);
  });
  it("a critical case closed over an open STR: the disposition (who, why, which STR) is written INTO the history event itself; the STR is not changed", async () => {
    row().case_status = "open"; (mem.db.rows("aml_cases")[0] as Record<string, unknown>).priority = 4; mem.db.rows("str_reports").push({ id: "s1", risk_reference_id: "c1", status: "draft" });
    const r = await call("POST", "/admin/aml/cases/c1/resolve", { resolution: "cleared", reason: "explained", strDisposition: { reason: "STR stays with the reviewer for decision" } });
    expect(r.status).toBe(200); expect(events()[0].reason).toContain("explained"); expect(events()[0].reason).toContain("STR disposition recorded by staff-1: STR stays with the reviewer for decision"); expect(events()[0].reason).toContain("s1=draft");
    expect((mem.db.rows("str_reports")[0] as { status: string }).status).toBe("draft");
  });
  it("if only the structured decision_history append fails, the case and its history event stand, the answer says so, and an audit row records the gap", async () => {
    const orig = mem.db.rpc.bind(mem.db);
    mem.db.rpc = async (fn: string, args: Record<string, unknown> = {}) => { const out = await orig(fn, args); row().case_status = "closed"; return out; };
    const r = await call("POST", "/admin/aml/cases/c1/resolve", { resolution: "cleared", reason: "x" });
    expect(r.status).toBe(200); expect(r.body.decisionHistoryRecorded).toBe(false); expect(events()).toHaveLength(1); expect(row().metadata.decision_history).toBeUndefined();
    mem.db.rpc = orig;
  });
  it("assignTo must be a user id: a malformed value is a 400 before anything is read or changed", async () => {
    const r = await call("POST", "/admin/aml/cases/c1/assign", { assignTo: "not-a-uuid" }); expect(r.status).toBe(400); expect(r.body.code).toBe("AML_ASSIGN_INVALID"); expect(mem.db.rpcCalls).toHaveLength(0);
  });
});
