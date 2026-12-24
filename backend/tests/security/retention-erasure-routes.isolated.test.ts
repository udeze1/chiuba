import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest";
import express from "express";
import fs from "node:fs";
import path from "node:path";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";

// ISOLATED: Stage 3 Batch 6. The REAL retention / legal-hold / erasure router over HTTP with a fake database. Proves the approved permission model, the two-person rule, required audit (fail closed),
// that no route deletes anything, and that nothing in the code applies a retention period by itself. Does NOT prove the database functions (see b6 scratch-database tests) or any legal position.
const st = vi.hoisted(() => ({
  auditDown: false, audits: [] as string[], rpcs: [] as Array<{ fn: string; args: Record<string, unknown> }>,
  erasureRequest: null as null | { actor_id: string | null; reason: string | null; created_at: string },
  erasureOutcome: "completed" as string, hold: { id: "", status: "active", placed_by: "" } as { id: string; status: string; placed_by: string },
  policyUpdates: 0, holdsInserted: 0,
}));
vi.mock("../../src/lib/audit", () => ({
  AuditUnavailableError: class AuditUnavailableError extends Error {},
  recordAudit: async (a: { action: string }) => { if (st.auditDown) { const { AuditUnavailableError } = await import("../../src/lib/audit"); throw new AuditUnavailableError("down"); } st.audits.push(a.action); return true; },
}));
vi.mock("../../src/lib/supabase", () => {
  const chain = (table: string) => {
    let mode = "select";
    const result = (): { data: unknown; error: unknown } => {
      if (table === "audit_logs") return { data: st.erasureRequest, error: null };
      if (table === "legal_holds") { if (mode === "insert") { st.holdsInserted++; return { data: { id: "hold-1" }, error: null }; } if (mode === "update") return { data: st.hold.status === "active" ? { id: st.hold.id } : null, error: null }; return { data: st.hold.id ? st.hold : null, error: null }; }
      if (table === "data_retention_policies") { if (mode === "update") { st.policyUpdates++; return { data: null, error: null }; } return { data: { data_type: "x", data_class: "financial_record", minimum_retention_days: 1826, legal_review_status: "unconfirmed" }, error: null }; }
      return { data: null, error: null };
    };
    const p: any = new Proxy(function () { /* callable */ }, { get(_t, prop) { if (prop === "then") return (res: any, rej: any) => Promise.resolve(result()).then(res, rej); const m = String(prop); if (m === "maybeSingle" || m === "single") return () => Promise.resolve(result()); return () => { if (["insert", "update", "delete"].includes(m)) mode = m; return p; }; } });
    return p;
  };
  return { supabase: { from: (t: string) => chain(t), rpc: async (fn: string, args: Record<string, unknown>) => { st.rpcs.push({ fn, args }); if (fn === "plan_erasure") return { data: { blockers: [], anonymise: ["users", "profiles"], kept: ["ledger", "claims"] }, error: null }; if (fn === "execute_erasure") return { data: { outcome: st.erasureOutcome }, error: null }; return { data: null, error: null }; } } };
});

const CALLERS: Record<string, { name: string; permissions: Record<string, boolean> } | undefined> = {
  viewer: { name: "viewer", permissions: { view_retention: true } },
  requester: { name: "requester", permissions: { view_retention: true, manage_retention: true } },
  approver: { name: "approver", permissions: { approve_erasure: true } },
  holds: { name: "holds", permissions: { manage_legal_holds: true } },
  kyc: { name: "kyc", permissions: { review_kyc: true, view_sensitive_identity: true } },
  owner: { name: "owner", permissions: { "*": true } },
};
const ME = "00000000-0000-4000-8000-0000000000aa", OTHER = "00000000-0000-4000-8000-0000000000bb", SUBJECT = "11111111-1111-4111-8111-111111111111", POLICY = "22222222-2222-4222-8222-222222222222";
let server: Server; let base = ""; let actor = ME;
beforeAll(async () => {
  const app = express(); app.use(express.json());
  app.use((req, _res, next) => { (req as any).adminRole = CALLERS[String(req.headers["x-caller"] ?? "none")]; (req as any).userId = actor; next(); });
  app.use("/", (await import("../../src/routes/adminRetention")).default);
  await new Promise<void>(r => { server = app.listen(0, "127.0.0.1", () => { base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`; r(); }); });
});
afterAll(() => { server?.close(); });
beforeEach(() => { st.auditDown = false; st.audits = []; st.rpcs = []; st.erasureRequest = null; st.erasureOutcome = "completed"; st.hold = { id: "hold-1", status: "active", placed_by: OTHER }; st.policyUpdates = 0; st.holdsInserted = 0; actor = ME; });
const call = (method: string, url: string, caller: string, body?: unknown) => fetch(base + url, { method, headers: { "content-type": "application/json", "x-caller": caller }, body: body === undefined ? undefined : JSON.stringify(body) });
const REASON = "Customer erasure request reference ER-2026-0001";

describe("permission model (each action needs its own narrow permission)", () => {
  const matrix: Array<[string, string, string, string, unknown]> = [
    ["GET", "/policies", "viewer", "kyc", undefined], ["PUT", `/policies/${POLICY}`, "requester", "viewer", { reason: REASON, legalReviewStatus: "in_review" }],
    ["GET", "/holds", "holds", "requester", undefined], ["POST", "/holds", "holds", "approver", { scopeType: "all_evidence", reason: REASON }],
    ["GET", `/erasures/plan/${SUBJECT}`, "viewer", "approver", undefined], ["POST", "/erasures/request", "requester", "viewer", { subjectUserId: SUBJECT, reason: REASON }],
    ["POST", "/erasures/approve", "approver", "requester", { subjectUserId: SUBJECT }],
  ];
  it.each(matrix)("%s %s: allowed with the right permission, refused 403 for a role that lacks it, and for an identity reviewer", async (method, url, ok, denied, body) => {
    st.erasureRequest = { actor_id: OTHER, reason: REASON, created_at: new Date().toISOString() };
    expect((await call(method, url, ok, body)).status, `${ok} should pass the gate`).not.toBe(403);
    expect((await call(method, url, denied, body)).status).toBe(403);
    expect((await call(method, url, "kyc", body)).status).toBe(403);
    expect((await call(method, url, "none", body)).status).toBe(403);
  });
  it("the founder wildcard passes every gate", async () => { expect((await call("GET", "/policies", "owner")).status).toBe(200); expect((await call("GET", "/holds", "owner")).status).toBe(200); });
});

describe("erasure needs two different people and a recorded reason; the audit is required (fail closed)", () => {
  it("request: a missing subject or a short reason is refused and nothing is recorded", async () => {
    expect((await call("POST", "/erasures/request", "requester", { reason: REASON })).status).toBe(400);
    expect((await call("POST", "/erasures/request", "requester", { subjectUserId: SUBJECT, reason: "short" })).status).toBe(400);
    expect(st.audits).toEqual([]);
  });
  it("request: recorded in the audit, 202, and NOTHING is erased (no execute call)", async () => {
    const r = await call("POST", "/erasures/request", "requester", { subjectUserId: SUBJECT, reason: REASON });
    expect(r.status).toBe(202); expect(st.audits).toContain("erasure_requested"); expect(st.rpcs.some(x => x.fn === "execute_erasure")).toBe(false);
  });
  it("approve: with no recent request it is refused 409 and nothing is executed", async () => {
    const r = await call("POST", "/erasures/approve", "approver", { subjectUserId: SUBJECT }); expect(r.status).toBe(409); expect(st.rpcs.some(x => x.fn === "execute_erasure")).toBe(false);
  });
  it("approve: the person who requested cannot approve (403) and nothing is executed", async () => {
    st.erasureRequest = { actor_id: ME, reason: REASON, created_at: new Date().toISOString() }; actor = ME;
    const r = await call("POST", "/erasures/approve", "approver", { subjectUserId: SUBJECT }); expect(r.status).toBe(403); expect(st.rpcs.some(x => x.fn === "execute_erasure")).toBe(false);
  });
  it("approve: a DIFFERENT approver executes through the database function with both people named; the database's refusal (blocked) is passed on as 409", async () => {
    st.erasureRequest = { actor_id: OTHER, reason: REASON, created_at: new Date().toISOString() };
    let r = await call("POST", "/erasures/approve", "approver", { subjectUserId: SUBJECT }); expect(r.status).toBe(200);
    expect(st.rpcs.find(x => x.fn === "execute_erasure")?.args).toMatchObject({ p_user_id: SUBJECT, p_requested_by: OTHER, p_approved_by: ME });
    expect(st.audits).toEqual(expect.arrayContaining(["erasure_approved"]));
    st.erasureOutcome = "blocked"; r = await call("POST", "/erasures/approve", "approver", { subjectUserId: SUBJECT }); expect(r.status).toBe(409);
  });
  it("if the audit trail is unavailable nothing is requested, approved or executed (503 AUDIT_UNAVAILABLE)", async () => {
    st.auditDown = true; st.erasureRequest = { actor_id: OTHER, reason: REASON, created_at: new Date().toISOString() };
    for (const [m, u, c, b] of [["POST", "/erasures/request", "requester", { subjectUserId: SUBJECT, reason: REASON }], ["POST", "/erasures/approve", "approver", { subjectUserId: SUBJECT }], ["POST", "/holds", "holds", { scopeType: "all_evidence", reason: REASON }], ["PUT", `/policies/${POLICY}`, "requester", { reason: REASON, notes: "n" }]] as const) {
      const r = await call(m, u, c, b); expect(r.status, `${m} ${u}`).toBe(503); expect(await r.text()).toContain("AUDIT_UNAVAILABLE");
    }
    expect(st.rpcs.some(x => x.fn === "execute_erasure")).toBe(false); expect(st.holdsInserted).toBe(0); expect(st.policyUpdates).toBe(0);
  });
});

describe("legal holds", () => {
  it("a hold cannot be released by the person who placed it; another staff member can release it", async () => {
    st.hold = { id: "hold-1", status: "active", placed_by: ME }; actor = ME;
    expect((await call("POST", "/holds/22222222-2222-4222-8222-222222222222/release", "holds", { reason: REASON })).status).toBe(403);
    st.hold = { id: "hold-1", status: "active", placed_by: OTHER };
    expect((await call("POST", "/holds/22222222-2222-4222-8222-222222222222/release", "holds", { reason: REASON })).status).toBe(200);
    expect(st.audits).toContain("legal_hold_released");
  });
  it("a hold needs a scope and a reason", async () => {
    expect((await call("POST", "/holds", "holds", { scopeType: "user", reason: REASON })).status).toBe(400);          // user scope without an id
    expect((await call("POST", "/holds", "holds", { scopeType: "all_evidence", reason: "x" })).status).toBe(400);
  });
});

describe("source guards: nothing deletes, and nothing applies a retention period by itself", () => {
  const SRC = path.join(__dirname, "..", "..", "src"); const text = (f: string) => fs.readFileSync(path.join(SRC, f), "utf8");
  it("the retention router has no delete route and no direct delete of any table", () => {
    const t = text("routes/adminRetention.ts"); expect(t).not.toMatch(/router\.delete\(/); expect(t).not.toMatch(/\.delete\(\)/);
  });
  it("no code applies a retention period (the periods are labels pending counsel: no job reads retention_period_days or acts on action_on_expiry)", () => {
    const hits: string[] = [];
    (function walk(d: string) { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (p.endsWith(".ts")) { const t = fs.readFileSync(p, "utf8"); if (/retention_period_days|action_on_expiry/.test(t)) hits.push(path.relative(SRC, p).split(path.sep).join("/")); } } })(SRC);
    expect(hits).toEqual([]);
  });
  it("the policy route only changes the minimum, the review status and the notes, and says every period is provisional", () => {
    const t = text("routes/adminRetention.ts"); expect(t).toContain("provisional: true"); expect(t).not.toMatch(/retention_period_days|action_on_expiry/);
  });
});
