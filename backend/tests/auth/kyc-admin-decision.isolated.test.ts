import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest";
import express from "express";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";

// ISOLATED (no network, no database): the REAL admin router (routes/admin.ts) over HTTP with a recording stub database. Stage 2 (FI-013, FI-026, OW-69), sites S3 and S4:
// admin approve and reject make ONE atomic decision through apply_kyc_decision (key, actor, tier and notes checked), never write kyc_profiles / profiles / kyc_actions directly
// when the function is installed, return an error without announcing anything when the decision fails, and replay without a second event. When the function is unavailable the decision
// fails closed (A-11: the development fallback was removed).
// What it does NOT prove: the database function itself (see the disposable-database suite), real JWTs, or the staff guard (covered elsewhere).
process.env.CHIUBA_ORG_ID = "00000000-0000-4000-8000-0000000000aa";
process.env.APP_ENV = "development";

(globalThis as unknown as { __adminLog: unknown[] }).__adminLog = [];
const rec = vi.hoisted(() => ({
  rpcs: [] as Array<{ fn: string; args: Record<string, unknown> }>,
  writes: [] as Array<{ table: string; mode: string; row: unknown }>,
  events: [] as string[],
  rpcMode: "ok" as "ok" | "error" | "replay" | "diverged" | "missing",
  existing: { kyc_status: "pending", kyc_tier: 0, user_id: "u1" } as Record<string, unknown> | null,
  failWriteOn: "" as string,
  evidence: { bvn_verified: true, nin_verified: false, selfie_verified: true } as Record<string, unknown> | null,
  correctionError: null as null | { code?: string; message: string },
}));

vi.mock("../../src/lib/supabase", () => {
  const chain = (table: string) => {
    const st = { mode: "select", row: undefined as unknown };
    const result = () => {
      if (st.mode !== "select") { rec.writes.push({ table, mode: st.mode, row: st.row }); return { data: null, error: rec.failWriteOn === table ? { message: "write failed" } : null }; }
      if (table === "kyc_profiles") return { data: rec.existing, error: null };
      if (table === "identity_verification") return { data: rec.evidence, error: null };
      return { data: null, error: null };
    };
    const p: any = new Proxy(function () { /* callable */ }, {
      get(_t, prop) {
        if (prop === "then") return (res: any, rej: any) => Promise.resolve(result()).then(res, rej);
        return (...args: any[]) => { const m = String(prop); if (["insert", "update", "upsert", "delete"].includes(m)) { st.mode = m; st.row = args[0]; } return p; };
      },
    });
    return p;
  };
  const supabase = {
    from: (t: string) => chain(t),
    rpc: async (fn: string, args: Record<string, unknown>) => {
      rec.rpcs.push({ fn, args });
      if (fn === "correct_verified_identity") return rec.correctionError ? { data: null, error: rec.correctionError } : { data: { outcome: "corrected" }, error: null };
      if (rec.rpcMode === "error") return { data: null, error: { code: "57014", message: "statement timeout" } };
      if (rec.rpcMode === "missing") return { data: null, error: { code: "PGRST202", message: "Could not find the function public.apply_kyc_decision" } };
      if (rec.rpcMode === "replay") return { data: { replayed: true, action: args.p_action, tier_after: args.p_tier, status_after: "approved" }, error: null };
      if (rec.rpcMode === "diverged") return { data: { replayed: false, changed: false, outcome: "diverged_needs_sync" }, error: null };
      return { data: { replayed: false, changed: true, outcome: "applied", action: args.p_action, tier_after: args.p_tier, status_after: args.p_action === "reject" ? "rejected" : "approved" }, error: null };
    },
    auth: { admin: {} },
  };
  return { supabase, createAuthClient: () => supabase };
});
vi.mock("../../src/lib/events", () => ({ emitEvent: async (e: { eventType: string }) => { rec.events.push(e.eventType); return { id: e.eventType }; } }));
vi.mock("../../src/lib/audit", () => ({ recordAudit: async () => true, AuditUnavailableError: class AuditUnavailableError extends Error {} }));
vi.mock("../../src/lib/auditReliable", () => ({
  auditIntentFirst: async (a: { actionType: string; targetEntityId?: string; afterState?: unknown }) => { const g = globalThis as unknown as { __adminLog: unknown[]; __auditDown?: boolean }; if (g.__auditDown) return { ok: false, error: "down" }; g.__adminLog.push(a); return { ok: true }; },
  auditCompletion: async () => undefined,
  auditBestEffort: async (a: { actionType: string; targetEntityId?: string; afterState?: unknown }) => { (globalThis as unknown as { __adminLog: unknown[] }).__adminLog.push(a); },
  auditAsync: () => undefined,
  newAuditKey: () => "adm:test-key",
}));
vi.mock("../../src/lib/security", async (orig) => ({ ...(await orig<typeof import("../../src/lib/security")>()), logAdminAction: async (a: { actionType: string; targetEntityId?: string; afterState?: unknown }) => { (globalThis as unknown as { __adminLog: unknown[] }).__adminLog.push(a); } }));

const CALLERS: Record<string, { name: string; permissions: Record<string, boolean> } | undefined> = {
  reviewer: { name: "kyc reviewer", permissions: { review_kyc: true } },
  support: { name: "support", permissions: { manage_support: true } },
  investigator: { name: "compliance investigator", permissions: { review_kyc: true, view_sensitive_identity: true } },
};
const ACTOR = "00000000-0000-4000-8000-00000000c0de"; const USER = "11111111-1111-4111-8111-111111111111";
let server: Server; let base = "";
beforeAll(async () => {
  const app = express(); app.use(express.json());
  app.use("/admin", (req, _res, next) => { (req as any).adminRole = CALLERS[String(req.headers["x-caller"] ?? "reviewer")]; (req as any).userId = ACTOR; next(); });
  app.use("/admin", (await import("../../src/routes/admin")).default);
  await new Promise<void>(r => { server = app.listen(0, "127.0.0.1", () => r()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>(r => server.close(() => r())));
beforeEach(() => { rec.rpcs = []; rec.writes = []; rec.events = []; rec.rpcMode = "ok"; rec.existing = { kyc_status: "pending", kyc_tier: 0, user_id: USER }; rec.failWriteOn = ""; });
const post = async (path: string, body: unknown, caller = "reviewer") => { const r = await fetch(base + path, { method: "POST", headers: { "content-type": "application/json", "x-caller": caller }, body: JSON.stringify(body) }); return { status: r.status, json: await r.json().catch(() => ({})) as Record<string, any> }; };
const direct = () => rec.writes.filter(w => ["kyc_profiles", "profiles", "kyc_actions"].includes(w.table));

describe("S3 admin approve: one atomic decision", () => {
  it("calls apply_kyc_decision once with the actor, tier, notes and a stable key, writes nothing directly, and announces the change once", async () => {
    const r = await post(`/admin/kyc/${USER}/approve`, { newTier: 1, notes: "documents checked", requestId: "req-approve-0001" });
    expect(r.status).toBe(200);
    expect(rec.rpcs).toHaveLength(1); const a = rec.rpcs[0].args;
    expect(rec.rpcs[0].fn).toBe("apply_kyc_decision");
    expect(a).toMatchObject({ p_user_id: USER, p_action: "approve", p_tier: 1, p_actor: ACTOR, p_notes: "documents checked", p_idempotency_key: `kyc-approve:${USER}:req-approve-0001`, p_org_id: process.env.CHIUBA_ORG_ID });
    expect(direct()).toEqual([]);
    expect(rec.events).toEqual(["kyc_approved", "tier_upgraded"]);
  });
  it("a failed decision returns 500 KYC_DECISION_FAILED, announces nothing and writes nothing directly", async () => {
    rec.rpcMode = "error";
    const r = await post(`/admin/kyc/${USER}/approve`, { newTier: 1, notes: "reviewed the documents", requestId: "req-approve-0002" });
    expect(r.status).toBe(500); expect(r.json.code).toBe("KYC_DECISION_FAILED");
    expect(rec.events).toEqual([]); expect(direct()).toEqual([]);
  });
  it("a replay (same request id) answers success but emits no second event", async () => {
    rec.rpcMode = "replay";
    const r = await post(`/admin/kyc/${USER}/approve`, { newTier: 1, notes: "reviewed the documents", requestId: "req-approve-0001" });
    expect(r.status).toBe(200); expect(rec.events).toEqual([]);
  });
  it("a divergence between the verification record and the profile copy is a 409, never a success", async () => {
    rec.rpcMode = "diverged";
    const r = await post(`/admin/kyc/${USER}/approve`, { newTier: 1, notes: "reviewed the documents" });
    expect(r.status).toBe(409); expect(r.json.code).toBe("KYC_RECORDS_DIVERGED"); expect(rec.events).toEqual([]);
  });
  it("without a client request id the key is stable for the same administrator, customer and tier (a double click replays)", async () => {
    await post(`/admin/kyc/${USER}/approve`, { newTier: 1, notes: "reviewed the documents" }); await post(`/admin/kyc/${USER}/approve`, { newTier: 1, notes: "reviewed the documents" });
    expect(rec.rpcs).toHaveLength(2); expect(rec.rpcs[0].args.p_idempotency_key).toBe(rec.rpcs[1].args.p_idempotency_key);
  });
  it("a caller without review_kyc is refused before any call; a bad tier is refused", async () => {
    expect((await post(`/admin/kyc/${USER}/approve`, { newTier: 1, notes: "reviewed the documents" }, "support")).status).toBe(403);
    expect((await post(`/admin/kyc/${USER}/approve`, { newTier: 7 })).status).toBe(400);
    expect(rec.rpcs).toHaveLength(0);
  });
  it("an unknown customer is a 404 and nothing is decided", async () => {
    rec.existing = null; expect((await post(`/admin/kyc/${USER}/approve`, { newTier: 1, notes: "reviewed the documents" })).status).toBe(404); expect(rec.rpcs).toHaveLength(0);
  });
});

describe("S4 admin reject: one atomic decision with written notes", () => {
  it("passes the reason as notes, writes nothing directly, emits kyc_rejected once; a failure announces nothing", async () => {
    const r = await post(`/admin/kyc/${USER}/reject`, { reason: "photo unreadable", requestId: "req-reject-0001" });
    expect(r.status).toBe(200);
    expect(rec.rpcs[0].args).toMatchObject({ p_action: "reject", p_tier: null, p_actor: ACTOR, p_notes: "photo unreadable", p_idempotency_key: `kyc-reject:${USER}:req-reject-0001` });
    expect(direct()).toEqual([]); expect(rec.events).toEqual(["kyc_rejected"]);
    rec.events = []; rec.rpcMode = "error";
    expect((await post(`/admin/kyc/${USER}/reject`, { reason: "photo unreadable" })).status).toBe(500); expect(rec.events).toEqual([]);
  });
  it("a missing reason is refused before any call", async () => { expect((await post(`/admin/kyc/${USER}/reject`, {})).status).toBe(400); expect(rec.rpcs).toHaveLength(0); });
});

describe("A-11: no fallback write path exists; a missing database function fails closed in every environment (admin routes)", () => {
  for (const env of ["development", "production", "staging", undefined] as const) {
    it(`APP_ENV=${String(env)}: approve with the function missing is a 500 with no direct write and nothing announced`, async () => {
      const before = process.env.APP_ENV; if (env === undefined) delete process.env.APP_ENV; else process.env.APP_ENV = env;
      try { rec.rpcMode = "missing"; const r = await post(`/admin/kyc/${USER}/approve`, { newTier: 1, notes: "ok, documents reviewed" }); expect(r.status).toBe(500); expect(direct()).toEqual([]); expect(rec.events).toEqual([]); }
      finally { if (before === undefined) delete process.env.APP_ENV; else process.env.APP_ENV = before; }
    });
  }
  it("reject with the function missing is refused the same way", async () => {
    rec.rpcMode = "missing"; const r = await post(`/admin/kyc/${USER}/reject`, { reason: "photo unreadable" }); expect(r.status).toBe(500); expect(direct()).toEqual([]); expect(rec.events).toEqual([]);
  });
});

describe("Stage 3: administrator views of identity documents are audited and errors are not leaked", () => {
  it("a document view persists the access record BEFORE serving the list, and never records content", async () => {
    (globalThis as unknown as { __adminLog: unknown[] }).__adminLog.length = 0;
    const res = await fetch(base + `/admin/kyc/${USER}/documents`, { headers: { "content-type": "application/json", "x-caller": "investigator" } });
    expect(res.status).toBe(200);
    const log = (globalThis as unknown as { __adminLog: Array<{ actionType: string; targetEntityId?: string }> }).__adminLog;
    const row = log.find(l => l.actionType === "kyc_documents_viewed");
    expect(row?.targetEntityId).toBe(USER);
    expect(JSON.stringify(row)).not.toMatch(/document_url|document_number/);
  });
  it("if the access record cannot be persisted, nothing is released (503 AUDIT_UNAVAILABLE, no document data in the body)", async () => {
    const g = globalThis as unknown as { __auditDown?: boolean }; g.__auditDown = true;
    try {
      const res = await fetch(base + `/admin/kyc/${USER}/documents`, { headers: { "content-type": "application/json", "x-caller": "investigator" } });
      const body = await res.text();
      expect(res.status).toBe(503); expect(body).toContain("AUDIT_UNAVAILABLE"); expect(body).not.toMatch(/document_url|document_number|"documents"/);
    } finally { g.__auditDown = false; }
  });
  it("if the review intent cannot be persisted, the review is not applied (503)", async () => {
    const g = globalThis as unknown as { __auditDown?: boolean }; g.__auditDown = true;
    try {
      const res = await fetch(base + `/admin/kyc/documents/11111111-1111-4111-8111-111111111111/review`, { method: "PATCH", headers: { "content-type": "application/json", "x-caller": "investigator" }, body: JSON.stringify({ status: "approved" }) });
      expect([503, 404]).toContain(res.status);
      if (res.status === 503) expect((await res.json()).code).toBe("AUDIT_UNAVAILABLE");
    } finally { g.__auditDown = false; }
  });
});

describe("Stage 3 Batch 2: Tier 2 and Tier 3 stay disabled, and document access needs view_sensitive_identity", () => {
  it.each([2, 3])("approving Tier %i is refused 403 TIER_NOT_ENABLED before any decision is made, even for a reviewer", async (tier) => {
    const r = await post(`/admin/kyc/${USER}/approve`, { newTier: tier, requestId: "req-tier-refused-" + tier });
    expect(r.status).toBe(403); expect(r.json.code).toBe("TIER_NOT_ENABLED"); expect(rec.rpcs).toHaveLength(0); expect(rec.events).toEqual([]); expect(direct()).toEqual([]);
  });
  it("a Tier 1 approval still works", async () => { expect((await post(`/admin/kyc/${USER}/approve`, { newTier: 1, notes: "reviewed the documents", requestId: "req-tier1-ok-0001" })).status).toBe(200); expect(rec.rpcs).toHaveLength(1); });
  it("review_kyc alone cannot list identity documents; view_sensitive_identity is also required", async () => {
    const res = await fetch(base + `/admin/kyc/${USER}/documents`, { headers: { "content-type": "application/json", "x-caller": "reviewer" } });
    expect(res.status).toBe(403); expect((await res.json() as { error: string }).error).toMatch(/view_sensitive_identity/);
  });
});

describe("Stage 3 Batch 3: an ordinary approval never releases a sanctions hold (route level)", () => {
  it("a customer under sanctions review: approve is refused 409 SANCTIONS_HOLD_ACTIVE, no decision, no event, no direct write", async () => {
    rec.existing = { kyc_status: "sanctions_review", kyc_tier: 0, user_id: USER };
    const r = await post(`/admin/kyc/${USER}/approve`, { newTier: 1, notes: "reviewed the documents", requestId: "req-hold-refused-01" });
    expect(r.status).toBe(409); expect(r.json.code).toBe("SANCTIONS_HOLD_ACTIVE"); expect(rec.rpcs).toHaveLength(0); expect(rec.events).toEqual([]); expect(direct()).toEqual([]);
  });
  it("retries and a different request id are refused the same way", async () => {
    rec.existing = { kyc_status: "sanctions_review", kyc_tier: 0, user_id: USER };
    for (const id of ["req-hold-refused-02", "req-hold-refused-02", "req-hold-refused-03"]) expect((await post(`/admin/kyc/${USER}/approve`, { newTier: 1, notes: "reviewed the documents", requestId: id })).status).toBe(409);
    expect(rec.rpcs).toHaveLength(0);
  });
  it("if the hold appears between the route's read and the function call, the database refuses and the route fails closed (500, nothing announced)", async () => {
    rec.rpcMode = "error"; const r = await post(`/admin/kyc/${USER}/approve`, { newTier: 1, notes: "reviewed the documents", requestId: "req-hold-race-0001" });
    expect(r.status).toBe(500); expect(rec.events).toEqual([]);
  });
  it("a rejection of a held customer is still allowed (it is more restrictive, not a release)", async () => {
    rec.existing = { kyc_status: "sanctions_review", kyc_tier: 0, user_id: USER };
    expect((await post(`/admin/kyc/${USER}/reject`, { reason: "held and rejected by staff", requestId: "req-hold-reject-01" })).status).toBe(200);
  });
});

describe("Stage 4 (KYC-04, KYC-02): approvals need evidence and a reason; verified identity changes only through a recorded correction", () => {
  beforeEach(() => { rec.evidence = { bvn_verified: true, nin_verified: false, selfie_verified: true }; rec.correctionError = null; });
  it("an approval with no verified BVN/NIN and selfie on record is refused 409 and nothing is decided", async () => {
    for (const ev of [null, { bvn_verified: false, nin_verified: false, selfie_verified: true }, { bvn_verified: true, nin_verified: false, selfie_verified: false }]) {
      rec.rpcs.length = 0; rec.evidence = ev; const r = await post("/admin/kyc/" + USER + "/approve", { newTier: 1, notes: "reviewed the documents", requestId: "req-evidence-0001" });
      expect([r.status, r.json.code]).toEqual([409, "KYC_EVIDENCE_REQUIRED"]); expect(rec.rpcs).toHaveLength(0);
    }
  });
  it("a NIN-only customer with a verified selfie is approvable (BVN or NIN, never both)", async () => {
    rec.evidence = { bvn_verified: false, nin_verified: true, selfie_verified: true };
    expect((await post("/admin/kyc/" + USER + "/approve", { newTier: 1, notes: "reviewed the documents", requestId: "req-evidence-0002" })).status).toBe(200);
  });
  it("an approval without a reason of at least 10 characters is refused 400 REASON_REQUIRED", async () => {
    for (const notes of [undefined, "", "short"]) { const r = await post("/admin/kyc/" + USER + "/approve", { newTier: 1, notes, requestId: "req-reason-0001" }); expect([r.status, r.json.code]).toEqual([400, "REASON_REQUIRED"]); }
  });
  const correction = (body: Record<string, unknown>, role = "investigator", id = USER) => post("/admin/kyc/" + id + "/identity-correction", body, role);
  const good = { field: "full_name", newValue: "Ada Obi", reason: "Provider spelling error, see case", evidenceRef: "doc:abc-123", requestId: "req-correction-0001" };
  it("a correction needs review_kyc AND view_sensitive_identity (403 otherwise)", async () => { expect((await correction(good, "support")).status).toBe(403); });
  it("a correction needs a supported field, a value, a reason and an evidence reference (400 otherwise); nothing is written", async () => {
    for (const bad of [{ ...good, field: "kyc_tier" }, { ...good, newValue: "" }, { ...good, reason: "short" }, { ...good, evidenceRef: "" }, { ...good, field: "date_of_birth", newValue: "tomorrow" }]) {
      rec.rpcs.length = 0; expect((await correction(bad)).status).toBe(400); expect(rec.rpcs.some(x => x.fn === "correct_verified_identity")).toBe(false);
    }
  });
  it("an administrator cannot correct their own identity", async () => { expect((await correction(good, undefined, ACTOR)).status).toBe(403); });
  it("a valid correction goes through the database function with the actor, reason and evidence; a database refusal is passed on without detail", async () => {
    rec.rpcs.length = 0; const ok = await correction(good); expect(ok.status).toBe(200);
    expect(rec.rpcs.find(x => x.fn === "correct_verified_identity")?.args).toMatchObject({ p_user_id: USER, p_field: "full_name", p_new_value: "Ada Obi", p_actor: ACTOR, p_evidence_ref: "doc:abc-123" });
    rec.correctionError = { code: "22023", message: "internal detail" }; const refused = await correction(good); expect(refused.status).toBe(400); expect(JSON.stringify(refused.json)).not.toContain("internal detail");
    rec.correctionError = { message: "boom" }; expect((await correction(good)).status).toBe(500);
  });
});
