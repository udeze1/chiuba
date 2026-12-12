import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest";
import express from "express";
import type { Server } from "http";
import type { AddressInfo } from "net";

// FAD-02 (application layer): the REAL AML routes of routes/admin.ts. SIMULATED: the database (in memory), the audit writer and the side effects of a decision.
const mem = vi.hoisted(() => ({ db: null as unknown as import("../helpers/memDb").MemDb, audits: [] as { actionType: string; metadata?: Record<string, unknown> }[] }));
vi.mock("../../src/lib/supabase", async () => {
  const { MemDb } = await import("../helpers/memDb"); mem.db = new MemDb();
  const supabase = { from: (t: string) => mem.db.from(t), rpc: async () => ({ data: null, error: null }), auth: { admin: {} } };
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
    expect((await call("POST", "/admin/aml/cases/c1/assign", { assignTo: "staff-1" })).body.code).toBe("AML_CASE_DECIDED");
    expect(row().case_status).toBe("cleared"); expect(row().metadata.decision_history).toHaveLength(1);
  });
  it("an unknown resolution or a missing reason changes nothing", async () => {
    expect((await call("POST", "/admin/aml/cases/c1/resolve", { resolution: "open", reason: "x" })).status).toBe(400);
    expect((await call("POST", "/admin/aml/cases/c1/resolve", { resolution: "cleared" })).status).toBe(400);
    expect(row()).toMatchObject({ case_status: "open", metadata: ORIGINAL });
  });
  it("assigning an escalated case keeps it escalated", async () => {
    row().case_status = "escalated";
    expect((await call("POST", "/admin/aml/cases/c1/assign", { assignTo: "staff-1" })).status).toBe(200);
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
