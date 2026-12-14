import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest";
import express from "express";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";

// ISOLATED: Stage 3 Batch 4 (founder Decision 6). The REAL admin and support routers over HTTP with a fake database and fake storage.
// Proves: backend-proxied release only; permission; written reason; audit INTENT persisted before any byte is read; fail closed; no storage path or signed URL ever reaches the browser; list responses are masked.
process.env.CHIUBA_ORG_ID = "00000000-0000-4000-8000-0000000000aa";
process.env.APP_ENV = "development";

const st = vi.hoisted(() => ({
  order: [] as string[],            // the sequence of audit/storage steps
  auditDown: false,
  storageMode: "ok" as "ok" | "missing" | "error" | "html",
  signedUrlCalls: 0,
  publicUrlCalls: 0,
  tables: {} as Record<string, Array<Record<string, unknown>>>,
}));
const SECRET_PATH = "11111111-aaaa-4aaa-8aaa-000000000001/passport-secret-path.jpg";
const BYTES = Buffer.from("FAKE-IMAGE-BYTES");

vi.mock("../../src/lib/supabase", () => {
  const chain = (table: string) => {
    const filters: Array<[string, unknown]> = [];
    const rows = () => (st.tables[table] ?? []).filter(r => filters.every(([k, v]) => r[k] === v));
    const p: any = new Proxy(function () { /* callable */ }, {
      get(_t, prop) {
        if (prop === "then") return (res: any, rej: any) => Promise.resolve({ data: rows(), error: null }).then(res, rej);
        const m = String(prop);
        if (m === "maybeSingle" || m === "single") return () => Promise.resolve({ data: rows()[0] ?? null, error: null });
        return (...args: any[]) => { if (m === "eq") filters.push([args[0], args[1]]); return p; };
      },
    });
    return p;
  };
  const storage = { from: (bucket: string) => ({
    download: async (path: string) => { st.order.push(`storage:${bucket}`); if (st.storageMode === "missing") return { data: null, error: { message: "Object not found" } }; if (st.storageMode === "error") return { data: null, error: { message: "boom" } };
      return { data: new Blob([st.storageMode === "html" ? Buffer.from("<script>alert(1)</script>") : BYTES], { type: st.storageMode === "html" ? "text/html" : "image/jpeg" }), error: null }; },
    createSignedUrl: async () => { st.signedUrlCalls++; return { data: { signedUrl: "https://storage.example/signed?token=SECRET" }, error: null }; },
    getPublicUrl: () => { st.publicUrlCalls++; return { data: { publicUrl: "https://storage.example/public/x" } }; },
  }) };
  const supabase = { from: (t: string) => chain(t), rpc: async () => ({ data: null, error: null }), storage, auth: { admin: {} } };
  return { supabase, createAuthClient: () => supabase };
});
vi.mock("../../src/lib/events", () => ({ emitEvent: async () => ({ id: "e" }) }));
vi.mock("../../src/lib/audit", () => ({ recordAudit: async () => true, AuditUnavailableError: class AuditUnavailableError extends Error {} }));
vi.mock("../../src/lib/auditReliable", () => ({
  auditIntentFirst: async (a: { actionType: string; reason?: string }) => { if (st.auditDown) return { ok: false, error: "down" }; st.order.push(`intent:${a.actionType}`); (globalThis as any).__lastIntent = a; return { ok: true }; },
  auditCompletion: async (a: { actionType: string }, outcome: string) => { st.order.push(`completion:${a.actionType}:${outcome}`); },
  auditBestEffort: async () => undefined, auditAsync: () => undefined, newAuditKey: () => "adm:test-key",
}));
vi.mock("../../src/lib/security", async (orig) => ({ ...(await orig<typeof import("../../src/lib/security")>()), logAdminAction: async () => undefined }));
vi.mock("../../src/middleware/auth", () => ({
  authMiddleware: (req: any, _res: any, next: any) => { req.userId = "00000000-0000-4000-8000-00000000c0de"; next(); },
  requireAdmin: (req: any, _res: any, next: any) => { req.adminRole = CALLERS[String(req.headers["x-caller"] ?? "none")]; next(); },
}));

const CALLERS: Record<string, { name: string; permissions: Record<string, boolean> } | undefined> = {
  reviewer: { name: "reviewer", permissions: { review_kyc: true } },
  investigator: { name: "investigator", permissions: { review_kyc: true, view_sensitive_identity: true } },
  agent: { name: "agent", permissions: { manage_support: true } },
  readonly: { name: "readonly", permissions: { view_audit_health: true } },
};
const DOC = "22222222-2222-4222-8222-222222222222", USER = "11111111-1111-4111-8111-111111111111", TICKET = "33333333-3333-4333-8333-333333333333", ATT = "44444444-4444-4444-8444-444444444444", OTHER_TICKET = "55555555-5555-4555-8555-555555555555";
let server: Server; let base = "";
beforeAll(async () => {
  const app = express(); app.use(express.json());
  app.use("/admin", (req, _res, next) => { (req as any).adminRole = CALLERS[String(req.headers["x-caller"] ?? "none")]; (req as any).userId = "00000000-0000-4000-8000-00000000c0de"; next(); });
  app.use("/admin", (await import("../../src/routes/admin")).default);
  app.use("/support", (await import("../../src/middleware/auth")).authMiddleware, (await import("../../src/routes/support")).default);
  await new Promise<void>(r => { server = app.listen(0, "127.0.0.1", () => { base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`; r(); }); });
});
afterAll(() => { server?.close(); });
beforeEach(() => {
  st.order = []; st.auditDown = false; st.storageMode = "ok"; st.signedUrlCalls = 0; st.publicUrlCalls = 0;
  st.tables = {
    identity_documents: [{ id: DOC, user_id: USER, document_type: "passport", document_number: "A12345678", document_url: SECRET_PATH, status: "pending", uploaded_at: "2026-12-01", reviewed_at: null }],
    ticket_attachments: [{ id: ATT, ticket_id: TICKET, file_url: "t/secret-attachment-path.png", file_type: "image/png", created_at: "2026-12-01" }],
    support_tickets: [{ id: TICKET, user_id: USER, priority: "normal", status: "open", created_at: "2026-12-01T00:00:00Z", description: "x" }],
  };
});
const call = (method: string, url: string, caller: string, body?: unknown) => fetch(base + url, { method, headers: { "content-type": "application/json", "x-caller": caller }, body: body === undefined ? undefined : JSON.stringify(body) });
const REASON = "Verifying passport against the selfie for case review";

describe("identity documents: backend-proxied release", () => {
  it("the list never carries the storage path or the full ID number", async () => {
    const r = await call("GET", `/admin/kyc/${USER}/documents`, "investigator"); const text = await r.text();
    expect(r.status).toBe(200); expect(text).not.toContain(SECRET_PATH); expect(text).not.toContain("document_url"); expect(text).not.toContain("A12345678");
    const d = JSON.parse(text).documents[0]; expect(d.has_file).toBe(true); expect(d.document_number_masked).toBe("*****5678");
  });
  it("permission: review_kyc alone is refused; view_sensitive_identity is required; the file is not read", async () => {
    expect((await call("POST", `/admin/kyc/documents/${DOC}/content`, "reviewer", { reason: REASON })).status).toBe(403);
    expect((await call("POST", `/admin/kyc/documents/${DOC}/content`, "readonly", { reason: REASON })).status).toBe(403);
    expect((await call("POST", `/admin/kyc/documents/${DOC}/content`, "none", { reason: REASON })).status).toBe(403);
    expect(st.order).toEqual([]);
  });
  it("a written reason is required (missing, too short, only spaces, control characters) and nothing is read or recorded", async () => {
    for (const body of [{}, { reason: "short" }, { reason: "          " }, { reason: "valid reason but with\u0007control" }]) expect((await call("POST", `/admin/kyc/documents/${DOC}/content`, "investigator", body)).status).toBe(400);
    expect(st.order).toEqual([]);
  });
  it("success: the audit intent is persisted BEFORE storage is read; bytes returned with no-store headers; completion recorded; reason stored", async () => {
    const r = await call("POST", `/admin/kyc/documents/${DOC}/content`, "investigator", { reason: REASON });
    expect(r.status).toBe(200); expect(Buffer.from(await r.arrayBuffer()).equals(BYTES)).toBe(true);
    expect(st.order).toEqual(["intent:kyc_document_content_released", "storage:identity-documents", "completion:kyc_document_content_released:completed"]);
    expect(r.headers.get("cache-control")).toContain("no-store"); expect(r.headers.get("x-content-type-options")).toBe("nosniff"); expect(r.headers.get("content-type")).toBe("image/jpeg");
    expect((globalThis as any).__lastIntent.reason).toBe(REASON);
    expect(JSON.stringify([...r.headers.entries()])).not.toContain(SECRET_PATH);
  });
  it("FAIL CLOSED: if the audit intent cannot be persisted nothing is read and nothing is released (503)", async () => {
    st.auditDown = true;
    const r = await call("POST", `/admin/kyc/documents/${DOC}/content`, "investigator", { reason: REASON });
    expect(r.status).toBe(503); expect(await r.text()).toContain("AUDIT_UNAVAILABLE"); expect(st.order).toEqual([]);
  });
  it("a missing or unreadable file is a clean 404/502 with a failed completion and no path in the body", async () => {
    for (const [mode, status] of [["missing", 404], ["error", 502]] as const) {
      st.storageMode = mode; st.order = []; const r = await call("POST", `/admin/kyc/documents/${DOC}/content`, "investigator", { reason: REASON }); const t = await r.text();
      expect(r.status).toBe(status); expect(t).not.toContain(SECRET_PATH); expect(st.order).toContain("completion:kyc_document_content_released:failed");
    }
  });
  it("active content is never rendered: an HTML object is sent as an opaque attachment under a sandbox policy", async () => {
    st.storageMode = "html"; const r = await call("POST", `/admin/kyc/documents/${DOC}/content`, "investigator", { reason: REASON });
    expect(r.headers.get("content-type")).toBe("application/octet-stream"); expect(r.headers.get("content-disposition")).toContain("attachment"); expect(r.headers.get("content-security-policy")).toContain("sandbox");
  });
  it("an unknown document id is 404 and records nothing", async () => {
    const r = await call("POST", `/admin/kyc/documents/99999999-9999-4999-8999-999999999999/content`, "investigator", { reason: REASON }); expect(r.status).toBe(404); expect(st.order).toEqual([]);
  });
});

describe("support ticket attachments: backend-proxied release for staff", () => {
  it("the staff ticket detail carries no storage path and no signed URL, only the proxy path", async () => {
    const r = await call("GET", `/support/admin/tickets/${TICKET}`, "agent"); const t = await r.text();
    expect(r.status).toBe(200); expect(t).not.toContain("secret-attachment-path"); expect(t).not.toContain("signedUrl"); expect(t).not.toContain("file_url"); expect(t).not.toContain("storage.example");
    expect(JSON.parse(t).attachments[0].contentPath).toBe(`/support/admin/tickets/${TICKET}/attachments/${ATT}/content`); expect(st.signedUrlCalls).toBe(0);
  });
  it("manage_support and a written reason are required; nothing is read otherwise", async () => {
    expect((await call("POST", `/support/admin/tickets/${TICKET}/attachments/${ATT}/content`, "readonly", { reason: REASON })).status).toBe(403);
    expect((await call("POST", `/support/admin/tickets/${TICKET}/attachments/${ATT}/content`, "agent", { reason: "no" })).status).toBe(400);
    expect(st.order).toEqual([]);
  });
  it("success: intent first, then storage, then completion; bytes with no-store; no signed URL created", async () => {
    const r = await call("POST", `/support/admin/tickets/${TICKET}/attachments/${ATT}/content`, "agent", { reason: REASON });
    expect(r.status).toBe(200); expect(Buffer.from(await r.arrayBuffer()).equals(BYTES)).toBe(true);
    expect(st.order).toEqual(["intent:ticket_attachment_content_released", "storage:ticket-attachments", "completion:ticket_attachment_content_released:completed"]);
    expect(r.headers.get("cache-control")).toContain("no-store"); expect(st.signedUrlCalls).toBe(0);
  });
  it("FAIL CLOSED when the audit cannot be persisted", async () => {
    st.auditDown = true; const r = await call("POST", `/support/admin/tickets/${TICKET}/attachments/${ATT}/content`, "agent", { reason: REASON });
    expect(r.status).toBe(503); expect(st.order).toEqual([]);
  });
  it("an attachment cannot be opened through a different ticket's URL", async () => {
    const r = await call("POST", `/support/admin/tickets/${OTHER_TICKET}/attachments/${ATT}/content`, "agent", { reason: REASON }); expect(r.status).toBe(404); expect(st.order).toEqual([]);
  });
});

describe("source guard: no staff-facing route can mint a storage URL", () => {
  it("signAttachmentUrls is used only by the customer's own ticket view; the admin router and support admin routes never sign or expose storage URLs", async () => {
    const fs = await import("node:fs"); const path = await import("node:path");
    const src = (f: string) => fs.readFileSync(path.join(__dirname, "..", "..", "src", f), "utf8");
    const support = src("routes/support.ts"); const adminSrc = src("routes/admin.ts");
    expect(adminSrc).not.toMatch(/createSignedUrl|getPublicUrl|signAttachmentUrls/);
    const uses = [...support.matchAll(/signAttachmentUrls\(/g)].length; expect(uses).toBe(1);   // the customer's own ticket view only
    const adminSection = support.slice(support.indexOf('router.use("/admin", requireAdmin)'));
    expect(adminSection).not.toMatch(/createSignedUrl|getPublicUrl|signAttachmentUrls\(/);
  });
});
