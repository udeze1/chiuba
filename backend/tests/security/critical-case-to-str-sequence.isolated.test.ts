import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest";
import express from "express";
import type { Server } from "http";
import type { AddressInfo } from "net";

// W48: one realistic SEQUENCE across detection, AML case, STR draft, review, assignment, human decision and audit history. REAL: evaluateForAml (lib/fraud.ts), generateStr (lib/compliance.ts), the AML and STR routes of routes/admin.ts.
// SIMULATED: the database (in memory; every insert gets an id), the route audit writer, the operations alert. Reuses the harnesses of aml-case-routes and str-report-routes; it adds the chain, not new per-step cases.
// Evidence class: SIMULATED. Not shown: a real database, concurrency across servers, a delivered alert, a real person's decision.
type Row = Record<string, unknown>;
const mem = vi.hoisted(() => ({ db: null as unknown as import("../helpers/memDb").MemDb, routeAudits: [] as { actionType: string; targetEntityId?: string; reason?: string }[] }));
vi.mock("../../src/lib/supabase", async () => {
  const { MemDb } = await import("../helpers/memDb"); mem.db = new MemDb();
  const from = (t: string) => { const b = mem.db.from(t) as Record<string, any>; const insert = b.insert; b.insert = (p: Row) => insert({ id: p.id ?? `${t}-${mem.db.rows(t).length + 1}`, ...p }); return b; };
  const supabase = { from, rpc: (fn: string, args: Record<string, unknown>) => mem.db.rpc(fn, args), auth: { admin: {} } };
  return { supabase, createAuthClient: () => supabase };
});
vi.mock("../../src/lib/auditReliable", () => ({ auditIntentFirst: async () => ({ ok: true }), auditCompletion: async () => undefined, auditAsync: () => undefined, newAuditKey: () => "k",
  auditBestEffort: async (p: { actionType: string; targetEntityId?: string; reason?: string }) => { mem.routeAudits.push(p); }, auditViewRecord: async () => "recorded", pageAuditFailure: () => true }));
vi.mock("../../src/lib/opsAlerts", () => ({ alertOpsAdmins: async () => ({ recipientCount: 1, failedCount: 0, reachedAnyone: true }) }));
vi.mock("../../src/lib/events", async (orig) => ({ ...(await orig<typeof import("../../src/lib/events")>()), emitEvent: async () => ({ id: "e" }) }));
vi.mock("../../src/lib/signals", async (orig) => ({ ...(await orig<typeof import("../../src/lib/signals")>()), emitSignal: async () => undefined }));
vi.mock("../../src/lib/systemIntelligence", async (orig) => ({ ...(await orig<typeof import("../../src/lib/systemIntelligence")>()), ingestSystemEvent: async () => undefined }));
vi.mock("../../src/lib/crossAccountIntelligence", () => ({ getNetworkContextForUser: async () => null }));
vi.mock("../../src/lib/fraudSignalRules", () => ({ checkRepeatedAuthorisationFailures: async () => null, checkRepeatedFailuresOrReversals: async () => null, checkOutflowAfterAccountChange: async () => null }));
import admin from "../../src/routes/admin";
import { evaluateForAml } from "../../src/lib/fraud";

let server: Server; let base = "";
beforeAll(async () => {
  const app = express(); app.use(express.json());
  app.use("/admin", (req, _res, next) => { Object.assign(req, { userId: "staff-1", adminRole: { name: "owner", permissions: { "*": true, manage_aml_cases: true, review_str: true } } }); next(); }, admin);
  await new Promise<void>(r => { server = app.listen(0, "127.0.0.1", () => r()); }); base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>(r => server.close(() => r())));
beforeEach(() => { mem.db.reset(); mem.routeAudits.length = 0; vi.spyOn(console, "error").mockImplementation(() => undefined); vi.spyOn(console, "warn").mockImplementation(() => undefined); });
const call = async (path: string, body: unknown) => { const r = await fetch(base + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }); return { status: r.status, body: await r.json().catch(() => ({})) as Record<string, any> }; };
const det = (pattern: string, severity: 1 | 2 | 3 | 4) => ({ pattern, severity, confidence: 85, evidence: [`${pattern} observed`], metadata: {} });
const cases = () => mem.db.rows("aml_cases") as Row[]; const strs = () => mem.db.rows("str_reports") as Row[];
const allAudit = () => JSON.stringify([...mem.db.tables.values()]) + JSON.stringify(mem.routeAudits);

describe("critical detection to human decision", () => {
  it("critical detection -> one case and one STR draft linked to it -> repeat detection adds nothing -> assign -> clear with the STR still open: told, audited, nothing else changed -> the STR is then dismissed by its own review", async () => {
    await evaluateForAml("u1", [det("structuring_detected", 4)]); await new Promise(r => setTimeout(r, 20));
    expect(cases()).toHaveLength(1); expect(strs()).toHaveLength(1); expect(strs()[0]).toMatchObject({ risk_reference_id: cases()[0].id, user_id: "u1", status: "draft" });
    const original = JSON.stringify(cases()[0].metadata); const draftDetails = JSON.stringify(strs()[0].details);

    await evaluateForAml("u1", [det("structuring_detected", 4)]); await new Promise(r => setTimeout(r, 20)); expect(cases()).toHaveLength(1); expect(strs()).toHaveLength(1);       // duplicate detection: nothing new

    const caseId = String(cases()[0].id);
    expect((await call(`/admin/aml/cases/${caseId}/assign`, { assignTo: "00000000-0000-4000-8000-0000000000a1" })).status).toBe(200); expect(cases()[0].case_status).toBe("investigating");

    // W52 (D-W45-2 Option B): a critical case cannot be cleared while its STR is open unless a human records a disposition reason
    const refused = await call(`/admin/aml/cases/${caseId}/resolve`, { resolution: "cleared", reason: "explained by trade pattern" }); expect(refused.status).toBe(409); expect(refused.body.code).toBe("AML_CASE_OPEN_STR"); expect(cases()[0].case_status).toBe("investigating");
    const decided = await call(`/admin/aml/cases/${caseId}/resolve`, { resolution: "cleared", reason: "explained by trade pattern", strDisposition: { reason: "Compliance owner reviewed; STR left for its own review" } });
    expect(decided.status).toBe(200); expect((decided.body.openStrReports as unknown[]).length).toBe(1); expect(decided.body.openStrReports).toEqual([{ id: strs()[0].id, status: "draft" }]); expect(String(decided.body.note)).toMatch(/does not dispose/);
    expect(cases()[0].case_status).toBe("cleared"); expect(strs()[0].status).toBe("draft");                                            // nothing blocked, nothing auto-changed
    const md = cases()[0].metadata as Row; expect(JSON.stringify({ ...md, decision_history: undefined })).toBe(JSON.stringify({ ...JSON.parse(original), decision_history: undefined }));       // original evidence untouched
    expect((md.decision_history as Row[]).map(d => [d.from, d.to, d.by])).toEqual([["investigating", "cleared", "staff-1"]]);
    expect(JSON.stringify(strs()[0].details)).toBe(draftDetails); expect(allAudit()).toContain("aml_case_decided_with_open_str");

    // the open STR is still reviewable on its own track, and the reviewer's decision is recorded without touching the case
    expect((await call(`/admin/str-reports/${strs()[0].id}/review`, { decision: "dismiss", notes: "no reportable activity" })).status).toBe(200);
    expect(strs()[0]).toMatchObject({ status: "dismissed", reviewed_by: "staff-1", review_notes: "no reportable activity" }); expect(cases()[0].case_status).toBe("cleared");
    expect(mem.routeAudits.map(a => a.actionType)).toEqual(expect.arrayContaining(["assign_aml_case", "resolve_aml_case", "review_str_report"]));
  });
  it("after a human decision, the same detection reviewed again opens a NEW case and draft (a decided case never suppresses a later detection), and the old case's history is untouched", async () => {
    await evaluateForAml("u1", [det("structuring_detected", 4)]); await new Promise(r => setTimeout(r, 20)); const first = String(cases()[0].id);
    await call(`/admin/aml/cases/${first}/resolve`, { resolution: "closed", reason: "reviewed", strDisposition: { reason: "Reviewed; STR handled on its own track" } }); const history = JSON.stringify((cases()[0].metadata as Row).decision_history);
    await evaluateForAml("u1", [det("structuring_detected", 4)]); await new Promise(r => setTimeout(r, 20));
    expect(cases()).toHaveLength(2); expect(strs()).toHaveLength(2); expect(strs()[1].risk_reference_id).toBe(cases()[1].id); expect(JSON.stringify((cases()[0].metadata as Row).decision_history)).toBe(history);
  });
  it("a decided case cannot be reassigned, reopened or re-decided by a late request (compare-and-set)", async () => {
    await evaluateForAml("u1", [det("velocity_breach", 3)]); const id = String(cases()[0].id); await call(`/admin/aml/cases/${id}/resolve`, { resolution: "cleared", reason: "ok" });
    expect((await call(`/admin/aml/cases/${id}/assign`, { assignTo: "00000000-0000-4000-8000-0000000000a1" })).status).toBe(409); expect((await call(`/admin/aml/cases/${id}/resolve`, { resolution: "closed", reason: "late" })).status).toBe(409); expect(cases()[0].case_status).toBe("cleared");
  });
});
