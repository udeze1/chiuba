import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest";
import express from "express";
import type { Server } from "http";
import type { AddressInfo } from "net";

// W52 (founder decision D-W45-2, Option B in principle): a critical (priority 4) case cannot be cleared or closed while its STR is draft or pending_review unless an authorised human records a disposition reason.
// REAL: the resolve route of routes/admin.ts. SIMULATED: the database (in memory), the route audit writer, staff identity. Evidence class: SIMULATED. The safeguard never changes the STR, never changes a status silently, and defines no permitted dispositions (the reason is free text; its legal meaning is for counsel).
const mem = vi.hoisted(() => ({ db: null as unknown as import("../helpers/memDb").MemDb, perms: {} as Record<string, boolean>, strReadFails: false, hook: null as null | (() => void) }));
vi.mock("../../src/lib/supabase", async () => {
  const { MemDb } = await import("../helpers/memDb"); mem.db = new MemDb();
  const from = (t: string) => { const b = mem.db.from(t) as Record<string, any>; if (t === "str_reports") { const orig = b.then; b.then = (res: any, rej: any) => (mem.strReadFails ? Promise.resolve({ data: null, error: { message: "read failed" } }).then(res, rej) : orig((v: any) => { if (mem.hook) { const h = mem.hook; mem.hook = null; h(); } return res(v); }, rej)); } return b; };
  const supabase = { from, rpc: (fn: string, args: Record<string, unknown>) => mem.db.rpc(fn, args), auth: { admin: {} } };
  return { supabase, createAuthClient: () => supabase };
});
vi.mock("../../src/lib/auditReliable", () => ({ auditIntentFirst: async () => ({ ok: true }), auditCompletion: async () => undefined, auditAsync: () => undefined, newAuditKey: () => "k", auditBestEffort: async () => undefined, auditViewRecord: async () => "recorded", pageAuditFailure: () => true }));
vi.mock("../../src/lib/fraud", async (orig) => ({ ...(await orig<typeof import("../../src/lib/fraud")>()), recomputeRiskProfile: async () => undefined }));
vi.mock("../../src/lib/events", async (orig) => ({ ...(await orig<typeof import("../../src/lib/events")>()), emitEvent: async () => ({ id: "e" }) }));
vi.mock("../../src/lib/signals", async (orig) => ({ ...(await orig<typeof import("../../src/lib/signals")>()), emitSignal: async () => undefined }));
vi.mock("../../src/lib/systemIntelligence", async (orig) => ({ ...(await orig<typeof import("../../src/lib/systemIntelligence")>()), ingestSystemEvent: async () => undefined }));
import admin from "../../src/routes/admin";

let server: Server; let base = "";
beforeAll(async () => {
  const app = express(); app.use(express.json());
  app.use("/admin", (req, _res, next) => { Object.assign(req, { userId: "staff-1", adminRole: { name: "r", permissions: mem.perms } }); next(); }, admin);
  await new Promise<void>(r => { server = app.listen(0, "127.0.0.1", () => r()); }); base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>(r => server.close(() => r())));
const ORIGINAL = { evidence: ["3 transfers"], auto_escalated: true };
const seed = (priority = 4, str?: string, autoEscalated = true) => { mem.db.reset(); mem.strReadFails = false; mem.hook = null; mem.perms = { manage_aml_cases: true, review_str: true }; mem.db.rows("aml_cases").push({ id: "c1", user_id: "u1", case_status: "open", priority, metadata: autoEscalated ? structuredClone(ORIGINAL) : { evidence: ["3 transfers"] } }); if (str) mem.db.rows("str_reports").push({ id: "s1", risk_reference_id: "c1", status: str, details: "original" }); };
beforeEach(() => { seed(); });
const resolve = async (body: Record<string, unknown>) => { const r = await fetch(base + "/admin/aml/cases/c1/resolve", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }); return { status: r.status, body: await r.json().catch(() => ({})) as Record<string, any> }; };
const kase = () => mem.db.rows("aml_cases")[0] as { case_status: string; metadata: Record<string, any> }; const strRow = () => mem.db.rows("str_reports")[0] as Row;
type Row = Record<string, unknown>;
const D = { reason: "Reviewed with the compliance owner; STR left for its own review" };

describe("refused: a critical case with an unresolved STR and no disposition", () => {
  it.each(["draft", "pending_review"])("clearing or closing with a %s STR is refused with a clear code; the case, its history and the STR are untouched", async (st) => {
    for (const resolution of ["cleared", "closed"]) {
      seed(4, st); const r = await resolve({ resolution, reason: "explained" });
      expect(r.status).toBe(409); expect(r.body.code).toBe("AML_CASE_OPEN_STR"); expect(r.body.openStrReports).toEqual([{ id: "s1", status: st }]);
      expect(kase().case_status).toBe("open"); expect(kase().metadata).toEqual(ORIGINAL); expect(strRow()).toEqual({ id: "s1", risk_reference_id: "c1", status: st, details: "original" });
    }
  });
  it("an empty or non-object disposition is the same as none", async () => { seed(4, "draft"); expect((await resolve({ resolution: "cleared", reason: "x", strDisposition: "ok" })).status).toBe(409); expect(kase().case_status).toBe("open"); });
  it("a disposition reason under 10 characters is refused (400) and changes nothing", async () => { seed(4, "draft"); const r = await resolve({ resolution: "closed", reason: "x", strDisposition: { reason: "short" } }); expect(r.status).toBe(400); expect(kase().case_status).toBe("open"); });
  it("a person with manage_aml_cases but WITHOUT review_str cannot record the disposition (403) and changes nothing", async () => { seed(4, "draft"); mem.perms = { manage_aml_cases: true }; const r = await resolve({ resolution: "cleared", reason: "x", strDisposition: D }); expect(r.status).toBe(403); expect(kase().case_status).toBe("open"); expect(strRow().status).toBe("draft"); });
  it("fails CLOSED when the STR state cannot be read: the case is not decided (503)", async () => { seed(4, "draft"); mem.strReadFails = true; const r = await resolve({ resolution: "cleared", reason: "x", strDisposition: D }); expect(r.status).toBe(503); expect(r.body.code).toBe("AML_STR_STATE_UNKNOWN"); expect(kase().case_status).toBe("open"); });
});

describe("permitted: an authorised human records a disposition reason", () => {
  it("the case is decided, the disposition and reason are appended to the history with who and when, the original evidence is untouched, and the STR is NOT changed or dismissed", async () => {
    seed(4, "draft"); const r = await resolve({ resolution: "cleared", reason: "explained by trade pattern", strDisposition: D });
    expect(r.status).toBe(200); expect(r.body.openStrReports).toEqual([{ id: "s1", status: "draft" }]);
    expect(kase().case_status).toBe("cleared"); expect(kase().metadata).toMatchObject(ORIGINAL);
    const h = kase().metadata.decision_history; expect(h).toHaveLength(1); expect(h[0]).toMatchObject({ from: "open", to: "cleared", by: "staff-1", reason: "explained by trade pattern" }); expect(h[0].strDisposition).toMatchObject({ recordedBy: "staff-1", reason: D.reason, openStrReports: [{ id: "s1", status: "draft" }], strReportChanged: false });
    expect(strRow()).toEqual({ id: "s1", risk_reference_id: "c1", status: "draft", details: "original" });
  });
  it("a repeated request is refused as already decided and adds no second history entry", async () => {
    seed(4, "pending_review"); await resolve({ resolution: "closed", reason: "done", strDisposition: D }); const r = await resolve({ resolution: "closed", reason: "again", strDisposition: D }); expect(r.status).toBe(409); expect(r.body.code).toBe("AML_CASE_DECIDED"); expect(kase().metadata.decision_history).toHaveLength(1);
  });
  it("two simultaneous decisions: exactly one wins (compare-and-set), one history entry", async () => {
    seed(4, "draft"); const [a, b] = await Promise.all([resolve({ resolution: "cleared", reason: "first", strDisposition: D }), resolve({ resolution: "closed", reason: "second", strDisposition: D })]);
    expect([a.status, b.status].sort()).toEqual([200, 409]); expect(kase().metadata.decision_history).toHaveLength(1);
  });
});

describe("unchanged behaviour", () => {
  it.each([["dismissed"], ["submitted"]])("a critical case whose STR is %s is decided exactly as before", async (st) => { seed(4, st as string); const r = await resolve({ resolution: "cleared", reason: "ok" }); expect(r.status).toBe(200); expect(r.body.openStrReports).toBeUndefined(); expect(kase().case_status).toBe("cleared"); expect(kase().metadata.decision_history[0].strDisposition).toBeUndefined(); });
  it("escalating a critical case with an open STR is not blocked (it stays undecided)", async () => { seed(4, "draft"); expect((await resolve({ resolution: "escalated", reason: "needs a report" })).status).toBe(200); expect(kase().case_status).toBe("escalated"); });
  it("a case below priority 4 keeps the W46 behaviour: decided, with the open STR reported but not blocking", async () => { seed(3, "draft"); const r = await resolve({ resolution: "cleared", reason: "ok" }); expect(r.status).toBe(200); expect(r.body.openStrReports).toEqual([{ id: "s1", status: "draft" }]); expect(kase().case_status).toBe("cleared"); });
  it("another case's STR does not block this one (and a case that expects none needs none)", async () => { seed(4, undefined, false); mem.db.rows("str_reports").push({ id: "s9", risk_reference_id: "other", status: "draft" }); expect((await resolve({ resolution: "cleared", reason: "ok" })).status).toBe(200); });
});

// W53: the two gaps left by W52. Which cases EXPECT an STR: only auto_escalated priority-4 cases (the two code paths that create them both draft one). Race: a late unresolved STR is recorded, never ignored.
const everyRow = () => JSON.stringify([...mem.db.tables.values()]);
describe("W53: an STR the system expected but never drafted", () => {
  it.each(["cleared", "closed"])("clearing or closing (%s) an expected-but-missing STR is refused (409 AML_CASE_STR_MISSING), audited, and changes nothing", async (resolution) => {
    seed(4, undefined, true); const r = await resolve({ resolution, reason: "explained" });
    expect(r.status).toBe(409); expect(r.body.code).toBe("AML_CASE_STR_MISSING"); expect(kase().case_status).toBe("open"); expect(kase().metadata).toEqual(ORIGINAL); expect(everyRow()).toContain("aml_case_closure_refused"); expect(everyRow()).toContain("AML_CASE_STR_MISSING");
  });
  it("a disposition reason does NOT override a missing STR: the draft must be made first", async () => { seed(4, undefined, true); const r = await resolve({ resolution: "cleared", reason: "x", strDisposition: D }); expect(r.status).toBe(409); expect(r.body.code).toBe("AML_CASE_STR_MISSING"); expect(kase().case_status).toBe("open"); });
  it("once the missing draft exists the case follows the normal open-STR rule (refused without a disposition, decided with one)", async () => {
    seed(4, undefined, true); await resolve({ resolution: "cleared", reason: "x" }); mem.db.rows("str_reports").push({ id: "s1", risk_reference_id: "c1", status: "draft", details: "original" });
    expect((await resolve({ resolution: "cleared", reason: "x" })).body.code).toBe("AML_CASE_OPEN_STR"); expect((await resolve({ resolution: "cleared", reason: "x", strDisposition: D })).status).toBe(200);
  });
  it("escalating a case with a missing STR is not blocked", async () => { seed(4, undefined, true); expect((await resolve({ resolution: "escalated", reason: "needs a report" })).status).toBe(200); expect(kase().case_status).toBe("escalated"); });
  it("a priority-4 case that does NOT expect an STR (not auto-escalated) and has none is decided as before", async () => { seed(4, undefined, false); const r = await resolve({ resolution: "cleared", reason: "ok" }); expect(r.status).toBe(200); expect(kase().case_status).toBe("cleared"); });
  it("a priority-3 case with no STR is unaffected even when auto-escalated", async () => { seed(3, undefined, true); expect((await resolve({ resolution: "cleared", reason: "ok" })).status).toBe(200); });
  it("a refused request leaves no decision history, and a later accepted one adds exactly one entry", async () => {
    seed(4, "draft"); await resolve({ resolution: "cleared", reason: "x" }); expect(kase().metadata.decision_history).toBeUndefined(); await resolve({ resolution: "cleared", reason: "x", strDisposition: D }); expect(kase().metadata.decision_history).toHaveLength(1);
  });
});

describe("W53: an STR that appears between the check and the update", () => {
  it("a case that expects none passes the check, a draft lands in the gap, the case is decided, and the late unresolved STR is RECORDED and REPORTED (lateOpenStr), the STR untouched", async () => {
    seed(4, undefined, false); mem.hook = () => { mem.db.rows("str_reports").push({ id: "late", risk_reference_id: "c1", status: "draft", details: "original" }); };
    const r = await resolve({ resolution: "closed", reason: "ok" });
    expect(r.status).toBe(200); expect(r.body.lateOpenStr).toBe(true); expect(r.body.openStrReports).toEqual([{ id: "late", status: "draft" }]); expect(kase().case_status).toBe("closed");
    expect(everyRow()).toContain("aml_case_closed_with_late_open_str"); expect(strRow()).toEqual({ id: "late", risk_reference_id: "c1", status: "draft", details: "original" });
  });
  it("the same gap with a disposition already recorded is not reported as late (it was acknowledged)", async () => {
    seed(4, "draft"); const r = await resolve({ resolution: "cleared", reason: "x", strDisposition: D }); expect(r.status).toBe(200); expect(r.body.lateOpenStr).toBeUndefined(); expect(everyRow()).not.toContain("aml_case_closed_with_late_open_str");
  });
  it("two simultaneous closures still decide the case once, even when an STR appears in the gap", async () => {
    seed(4, undefined, false); mem.hook = () => { mem.db.rows("str_reports").push({ id: "late", risk_reference_id: "c1", status: "draft" }); };
    const [a, b] = await Promise.all([resolve({ resolution: "cleared", reason: "first" }), resolve({ resolution: "closed", reason: "second" })]); expect([a.status, b.status].sort()).toEqual([200, 409]); expect(kase().metadata.decision_history).toHaveLength(1);
  });
});
