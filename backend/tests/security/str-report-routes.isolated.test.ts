import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest";
import express from "express";
import type { Server } from "http";
import type { AddressInfo } from "net";

// FG-19: suspicious transaction report review and submission AS THEY BEHAVE TODAY. The REAL routes of routes/admin.ts; SIMULATED: the database, the audit writer, staff identity. Nothing is sent to anyone.
const mem = vi.hoisted(() => ({ db: null as unknown as import("../helpers/memDb").MemDb, audits: [] as { actionType: string; actorId?: string }[], perms: { review_str: true } as Record<string, boolean> }));
vi.mock("../../src/lib/supabase", async () => {
  const { MemDb } = await import("../helpers/memDb"); mem.db = new MemDb();
  const supabase = { from: (t: string) => mem.db.from(t), rpc: async () => ({ data: null, error: null }), auth: { admin: {} } };
  return { supabase, createAuthClient: () => supabase };
});
vi.mock("../../src/lib/auditReliable", () => ({ auditIntentFirst: async () => ({ ok: true }), auditCompletion: async () => undefined, auditAsync: () => undefined, newAuditKey: () => "k", auditBestEffort: async (p: { actionType: string }) => { mem.audits.push(p); } }));
vi.mock("../../src/lib/events", async (orig) => ({ ...(await orig<typeof import("../../src/lib/events")>()), emitEvent: async () => ({ id: "e" }) }));
import admin from "../../src/routes/admin";

let server: Server; let base = "";
beforeAll(async () => {
  const app = express(); app.use(express.json());
  app.use("/admin", (req, _res, next) => { Object.assign(req, { userId: "staff-1", adminRole: { name: "r", permissions: mem.perms } }); next(); }, admin);
  await new Promise<void>(r => { server = app.listen(0, "127.0.0.1", () => r()); }); base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>(r => server.close(() => r())));
const post = async (p: string, body: unknown) => { const r = await fetch(`${base}/admin/str-reports/r1/${p}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }); return { status: r.status, body: await r.json().catch(() => ({})) as Record<string, unknown> }; };
const report = () => mem.db.rows("str_reports")[0] as Record<string, unknown>;
const seed = (status = "draft") => mem.db.rows("str_reports").push({ id: "r1", user_id: "u1", status, details: "original details" });
beforeEach(() => { mem.db.reset(); mem.audits.length = 0; mem.perms = { review_str: true }; });

describe("review", () => {
  it("escalate moves a draft to pending_review and records who, when and why, keeping the original details", async () => {
    seed(); expect((await post("review", { decision: "escalate", notes: "pattern confirmed" })).status).toBe(200);
    expect(report()).toMatchObject({ status: "pending_review", reviewed_by: "staff-1", review_notes: "pattern confirmed", details: "original details" }); expect(mem.audits.map(a => a.actionType)).toContain("review_str_report");
  });
  it("dismiss closes a draft", async () => { seed(); await post("review", { decision: "dismiss", notes: "explained" }); expect(report().status).toBe("dismissed"); });
  it.each([[{ decision: "approve", notes: "x" }], [{ decision: "escalate" }], [{ notes: "x" }]])("refuses an incomplete or unknown request %j", async (body) => { seed(); expect((await post("review", body)).status).toBe(400); expect(report().status).toBe("draft"); });
  it.each(["pending_review", "submitted", "dismissed"])("cannot re-review a report that is %s", async (s) => { seed(s); expect((await post("review", { decision: "dismiss", notes: "x" })).status).toBe(409); expect(report().status).toBe(s); });
  it("needs the review_str permission", async () => { seed(); mem.perms = {}; expect((await post("review", { decision: "dismiss", notes: "x" })).status).toBe(403); expect(report().status).toBe("draft"); });
  it("KNOWN LIMIT (FG-15): one person with the permission can escalate and then mark submitted; no second person is required", async () => {
    seed(); await post("review", { decision: "escalate", notes: "x" }); expect((await post("mark-submitted", { notes: "ref 1" })).status).toBe(200); expect(report()).toMatchObject({ reviewed_by: "staff-1", submitted_by: "staff-1" });
  });
});
describe("mark submitted", () => {
  it("only from pending_review, with notes", async () => {
    seed(); expect((await post("mark-submitted", { notes: "ref" })).status).toBe(409); report().status = "pending_review";
    expect((await post("mark-submitted", {})).status).toBe(400); expect((await post("mark-submitted", { notes: "ref" })).status).toBe(200); expect(report().status).toBe("submitted");
    expect((await post("mark-submitted", { notes: "ref" })).status).toBe(409);
  });
  it("F9/F10 (D2): an optional submissionReference is trimmed and recorded ONCE on the submitted row, in a second statement; without it nothing new is written", async () => {
    seed("pending_review"); expect((await post("mark-submitted", { notes: "n", submissionReference: "  NFIU-2026-77 " })).status).toBe(200);
    expect(report()).toMatchObject({ status: "submitted", submission_reference: "NFIU-2026-77" });
    mem.db.reset(); seed("pending_review"); expect((await post("mark-submitted", { notes: "n" })).status).toBe(200); expect(report().submission_reference).toBeUndefined();
  });
  it("W71: if the reference cannot be saved the answer is NOT success (500 STR_REFERENCE_NOT_RECORDED, submitted:true); the same request again records it once; it is never overwritten", async () => {
    const origFrom = mem.db.from.bind(mem.db); let failRef = true;
    mem.db.from = ((t: string) => { const b = origFrom(t) as Record<string, any>; if (t === "str_reports") { const upd = b.update; b.update = (p: Record<string, unknown>) => { if (failRef && "submission_reference" in p) { const chain: Record<string, any> = { eq: () => chain, is: () => chain, select: () => Promise.resolve({ data: null, error: { message: "column does not exist" } }) }; return chain; } return upd(p); }; } return b; }) as typeof mem.db.from;
    try {
      seed("pending_review"); const first = await post("mark-submitted", { notes: "n", submissionReference: "NFIU-9" });
      expect(first.status).toBe(500); expect(first.body).toMatchObject({ success: false, submitted: true, code: "STR_REFERENCE_NOT_RECORDED" });
      expect(report()).toMatchObject({ status: "submitted", submitted_by: "staff-1" }); expect(report().submission_reference).toBeUndefined();
      expect((await post("mark-submitted", { notes: "n" })).status).toBe(409);                                        // without a reference a submitted report is still a conflict
      failRef = false; const retry = await post("mark-submitted", { notes: "retry", submissionReference: "NFIU-9" });
      expect(retry.status).toBe(200); expect(report()).toMatchObject({ status: "submitted", submission_reference: "NFIU-9" });
      expect((await post("mark-submitted", { notes: "again", submissionReference: "OTHER" })).status).toBe(409); expect(report().submission_reference).toBe("NFIU-9");   // never overwritten
      expect(mem.audits.map(a => a.actionType)).toEqual(expect.arrayContaining(["submit_str_report", "record_str_submission_reference"]));
    } finally { mem.db.from = origFrom as typeof mem.db.from; }
  });
  it("F9/F10 (D2): a blank, oversized or non-text submissionReference is refused with 400 BEFORE anything changes", async () => {
    for (const bad of ["   ", "x".repeat(201), 12345]) { mem.db.reset(); seed("pending_review"); expect((await post("mark-submitted", { notes: "n", submissionReference: bad })).status).toBe(400); expect(report().status).toBe("pending_review"); }
  });
  it("KNOWN LIMIT (FG-14): the submission reference is not stored on the report, only in the staff action log; nothing proves anything was sent", async () => {
    seed("pending_review"); await post("mark-submitted", { notes: "CBN ref 123" }); expect(JSON.stringify(report())).not.toContain("CBN ref 123");
  });
});
