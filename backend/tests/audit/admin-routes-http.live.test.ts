import { describe, it, expect, vi, beforeAll, afterAll, afterEach } from "vitest";
import express from "express";
import { randomUUID } from "node:crypto";
import type { Server } from "http";
import type { AddressInfo } from "net";

// REAL HTTP against the registered staff, retention, trace and audit-operations routes, behind the SAME guard chain the production server installs (installAdminGuards: authMiddleware, the REAL requireAdmin
// that loads the active admin_users row and its role from the database, the admin limiter). SIMULATED: only the JWT check (authMiddleware reads the user id from a header; Supabase Auth is not part of the
// local stack) and MFA (off). Real: routers, permission checks, audit writes, the database functions, a real PostgreSQL through the real PostgREST. Local disposable infrastructure only: refused anywhere else.
const LOCAL = /^http:\/\/127\.0\.0\.1/.test(process.env.SUPABASE_URL ?? "") && process.env.TWOPIN_LIVE === "1";
const d = describe.skipIf(!LOCAL);
process.env.OTP_MOCK_MODE = "true"; process.env.APP_ENV = "development"; process.env.NODE_ENV = "test"; process.env.VFD_MOCK_MODE = "true";
process.env.RATE_LIMIT_DEV_BYPASS = "true"; process.env.ADMIN_REQUIRE_MFA = "false";

vi.mock("../../src/middleware/auth", async (orig) => ({
  ...(await orig<typeof import("../../src/middleware/auth")>()),
  authMiddleware: (req: { headers: Record<string, string>; userId?: string }, res: { status: (n: number) => { json: (b: unknown) => void } }, next: () => void) => {
    if (!req.headers["x-user"]) { res.status(401).json({ error: "Authentication required" }); return; }
    req.userId = req.headers["x-user"]; next();
  },
}));

import { installAdminGuards } from "../../src/middleware/adminGuard";
import adminStaffRoutes from "../../src/routes/adminStaff";
import staffActivationRoutes from "../../src/routes/staffActivation";
import adminAuditOpsRoutes from "../../src/routes/adminAuditOps";
import adminTraceRoutes from "../../src/routes/adminTrace";
import adminRetentionRoutes from "../../src/routes/adminRetention";
import { requestId } from "../../src/middleware/requestLogger";
import { requestContextMiddleware } from "../../src/lib/requestContext";
import { globalErrorHandler } from "../../src/middleware/errorHandler";
import { supabase } from "../../src/lib/supabase";
import { createTestUser } from "../helpers/testUser";

let server: Server; let base = ""; let orgId = "";
const staffRows: string[] = [];
type Staff = { userId: string; adminRowId: string; roleId: string };
const get = async (url: string, user?: string) => { const r = await fetch(base + url, { headers: user ? { "x-user": user } : {} }); return { status: r.status, body: await r.json().catch(() => ({})) as Record<string, any>, text: "" }; };
const send = async (method: string, url: string, user: string | undefined, body?: unknown) => { const r = await fetch(base + url, { method, headers: { "content-type": "application/json", ...(user ? { "x-user": user } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) }); return { status: r.status, body: await r.json().catch(() => ({})) as Record<string, any> }; };

async function staff(label: string, permissions: Record<string, boolean>): Promise<Staff> {
  const u = await createTestUser(`http-${label}`);
  // staff identity must be separate from customer identity in production; these test identities are customers created by the shared helper, which is fine for guard / permission tests
  const { data: role, error: re } = await supabase.from("admin_roles").insert({ org_id: orgId, name: `zz_test_http_${label}_${Date.now()}`, permissions }).select("id").single(); if (re || !role) throw new Error(re?.message);
  const { data: row, error: ae } = await supabase.from("admin_users").insert({ org_id: orgId, user_id: u.userId, role_id: (role as any).id, is_active: true }).select("id").single(); if (ae || !row) throw new Error(ae?.message);
  staffRows.push((row as any).id);
  return { userId: u.userId, adminRowId: (row as any).id, roleId: (role as any).id };
}
const auditFor = async (action: string, entityId?: string) => { let q = supabase.from("audit_logs").select("action, outcome, actor_type, actor_id, entity_id, reason, metadata, before_state, after_state").eq("action", action).order("created_at", { ascending: false }).limit(5); if (entityId) q = q.eq("entity_id", entityId); return ((await q).data ?? []) as any[]; };
const breakAudit = () => { const real = supabase.from.bind(supabase); return vi.spyOn(supabase, "from").mockImplementation(((tbl: string) => { const b: any = real(tbl as any); return tbl === "audit_logs" ? new Proxy(b, { get: (o, k) => k === "insert" ? (async () => ({ error: { message: "simulated outage", code: "08006" } })) : o[k] }) : b; }) as any); };

beforeAll(async () => {
  const { data } = await supabase.from("admin_roles").select("org_id").limit(1).single(); orgId = (data as any).org_id; process.env.CHIUBA_ORG_ID = orgId;
  const app = express(); app.use(express.json()); app.use(requestId); app.use(requestContextMiddleware);
  installAdminGuards(app);
  app.use("/admin/staff", adminStaffRoutes); app.use("/staff-activation", staffActivationRoutes);
  app.use("/admin/audit-ops", adminAuditOpsRoutes); app.use("/admin/retention", adminRetentionRoutes); app.use("/admin/trace", adminTraceRoutes);
  app.use(globalErrorHandler as any);
  await new Promise<void>(r => { server = app.listen(0, "127.0.0.1", () => r()); }); base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}, 120_000);
afterAll(async () => { server?.close(); for (const id of staffRows) await supabase.from("admin_users").update({ is_active: false }).eq("id", id); });
afterEach(() => { vi.restoreAllMocks(); });

d("who can reach the staff, retention, trace and audit routes (real guard chain)", () => {
  const paths = ["/admin/staff/members", "/admin/retention/policies", "/admin/audit-ops/health", `/admin/trace/transaction/${randomUUID()}`];
  it("no credentials: 401 on every route", async () => { for (const p of paths) expect((await get(p)).status, p).toBe(401); });
  it("a customer who is not staff: 403 on every route", async () => { const c = await createTestUser("http-cust"); for (const p of paths) expect((await get(p, c.userId)).status, p).toBe(403); });
  it("an active staff member with no relevant permission: 403 on every route", async () => { const s = await staff("none", { manage_support: true }); for (const p of paths) expect((await get(p, s.userId)).status, p).toBe(403); });
  it("a revoked staff member (is_active=false) is refused", async () => { const s = await staff("revoked", { "*": true }); await supabase.from("admin_users").update({ is_active: false }).eq("id", s.adminRowId); expect((await get(paths[0], s.userId)).status).toBe(403); });
  it("each narrow permission opens only its own route", async () => {
    const trace = await staff("trace", { view_financial_trace: true }); const health = await staff("health", { view_audit_health: true }); const ret = await staff("ret", { view_retention: true });
    expect((await get(paths[3], trace.userId)).status).toBe(404);              // allowed through; the id does not exist
    expect((await get(paths[1], trace.userId)).status).toBe(403); expect((await get(paths[2], trace.userId)).status).toBe(403); expect((await get(paths[0], trace.userId)).status).toBe(403);
    expect((await get(paths[2], health.userId)).status).toBe(200); expect((await get(paths[3], health.userId)).status).toBe(403);
    expect((await get(paths[1], ret.userId)).status).toBe(200); expect((await get(paths[2], ret.userId)).status).toBe(403);
    expect((await send("POST", "/admin/audit-ops/run-check", health.userId, {})).status).toBe(403);   // viewing health is not investigating
  });
});

d("financial trace route", () => {
  it("returns a real trace, audits the read with the staff member as actor, and leaks no secrets", async () => {
    const s = await staff("tracer", { view_financial_trace: true });
    const { data: tx } = await supabase.from("transactions").select("id").eq("status", "success").order("created_at", { ascending: false }).limit(1).single();
    const r = await fetch(`${base}/admin/trace/transaction/${(tx as any).id}`, { headers: { "x-user": s.userId } }); const text = await r.text();
    expect(r.status).toBe(200); expect(JSON.parse(text).trace.found).toBe(true);
    expect(text).not.toMatch(/token_hash|pin_hash|"pin"|password|private_key|service_role|bearer /i);
    const a = (await auditFor("financial_trace_viewed", (tx as any).id))[0]; expect(a.actor_type).toBe("staff"); expect(a.actor_id).toBe(s.userId); expect(a.outcome).toBe("succeeded");
  });
  it("is withheld (503) when its own audit record cannot be written", async () => {
    const s = await staff("tracer2", { view_financial_trace: true });
    const { data: tx } = await supabase.from("transactions").select("id").order("created_at", { ascending: false }).limit(1).single();
    breakAudit(); const r = await get(`/admin/trace/transaction/${(tx as any).id}`, s.userId);
    expect(r.status).toBe(503); expect(r.body.code).toBe("AUDIT_UNAVAILABLE"); expect(r.body.trace).toBeUndefined();
  });
  it("request-id trace needs the same permission", async () => { const s = await staff("nope", { view_audit_health: true }); expect((await get("/admin/trace/request/abc", s.userId)).status).toBe(403); });
});

d("audit operations routes", () => {
  it("health reports the separate failure kinds; run-check works for an investigator and is audited", async () => {
    const inv = await staff("inv", { investigate_audit_discrepancies: true });
    const h = await get("/admin/audit-ops/health", inv.userId); expect(h.status).toBe(200);
    expect(JSON.stringify(h.body)).toMatch(/open_attempts_without_outcome/); expect(JSON.stringify(h.body)).toMatch(/recorded_audit_write_failures/);
    expect((await send("POST", "/admin/audit-ops/run-check", inv.userId, {})).status).toBe(200);
  });
  it("claim and resolve a finding: audited, reason required, and refused without the investigate permission", async () => {
    const inv = await staff("inv2", { investigate_audit_discrepancies: true }); const viewer = await staff("view2", { view_audit_health: true });
    const { data: att } = await supabase.from("audit_logs").insert({ action: "payment_attempted", outcome: "attempted", actor_type: "customer", request_id: `http-${randomUUID()}`, metadata: { attempt_ref: randomUUID() }, created_at: new Date(Date.now() - 3_600_000).toISOString() } as any).select("id").single();
    await send("POST", "/admin/audit-ops/run-check", inv.userId, {});
    const { data: f } = await supabase.from("audit_discrepancies").select("id, status").eq("source_audit_id", (att as any).id).single(); expect((f as any).status).toBe("open");
    expect((await send("POST", `/admin/audit-ops/discrepancies/${(f as any).id}/claim`, viewer.userId, {})).status).toBe(403);
    expect((await send("POST", `/admin/audit-ops/discrepancies/${(f as any).id}/claim`, inv.userId, {})).status).toBe(200);
    const noReason = await send("POST", `/admin/audit-ops/discrepancies/${(f as any).id}/resolve`, inv.userId, { resolution: "no_money_moved" }); expect(noReason.status).toBeGreaterThanOrEqual(400); expect(noReason.status).toBeLessThan(500);
    const ok = await send("POST", `/admin/audit-ops/discrepancies/${(f as any).id}/resolve`, inv.userId, { resolution: "no_money_moved", note: "checked the ledger: nothing moved for this attempt" }); expect(ok.status).toBe(200);
    expect(((await supabase.from("audit_discrepancies").select("status, resolved_by").eq("id", (f as any).id).single()).data as any)).toMatchObject({ status: "resolved", resolved_by: inv.userId });
  });
});

d("retention, legal holds and erasure routes", () => {
  it("policies: viewing needs view_retention, changing needs manage_retention + a reason, and the change is audited; a failed audit write changes nothing", async () => {
    const v = await staff("rv", { view_retention: true }); const m = await staff("rm", { manage_retention: true });
    const list = await get("/admin/retention/policies", v.userId); expect(list.status).toBe(200); expect(list.body.provisional).toBe(true);
    const pol = (list.body.policies as any[]).find(p => p.data_type === "application_logs");
    expect((await send("PUT", `/admin/retention/policies/${pol.id}`, v.userId, { minimumRetentionDays: 100, reason: "reviewing the log period" })).status).toBe(403);
    expect((await send("PUT", `/admin/retention/policies/${pol.id}`, m.userId, { minimumRetentionDays: 100 })).status).toBe(400);
    breakAudit(); const down = await send("PUT", `/admin/retention/policies/${pol.id}`, m.userId, { minimumRetentionDays: 111, reason: "reviewing the log period" }); vi.restoreAllMocks();
    expect(down.status).toBe(503); expect(((await supabase.from("data_retention_policies").select("minimum_retention_days").eq("id", pol.id).single()).data as any).minimum_retention_days).toBe(pol.minimum_retention_days);
    expect((await send("PUT", `/admin/retention/policies/${pol.id}`, m.userId, { minimumRetentionDays: 95, reason: "reviewing the log period" })).status).toBe(200);
    expect(((await supabase.from("data_retention_policies").select("minimum_retention_days").eq("id", pol.id).single()).data as any).minimum_retention_days).toBe(95);
    expect((await auditFor("retention_policy_changed", pol.id))[0]).toMatchObject({ actor_type: "staff", actor_id: m.userId });
    await send("PUT", `/admin/retention/policies/${pol.id}`, m.userId, { minimumRetentionDays: pol.minimum_retention_days, reason: "restoring the provisional value" });
  });
  it("legal hold: placed by one person, not releasable by the same person, blocks erasure while active", async () => {
    const a = await staff("ha", { manage_legal_holds: true }); const b = await staff("hb", { manage_legal_holds: true }); const rq = await staff("hreq", { manage_retention: true }); const ap = await staff("hap", { approve_erasure: true });
    const c = await createTestUser("http-hold");
    const placed = await send("POST", "/admin/retention/holds", a.userId, { scopeType: "user", scopeId: c.userId, reason: "regulator enquiry ref HTTP-1" }); expect(placed.status).toBe(201);
    expect((await send("POST", "/admin/retention/holds", a.userId, { scopeType: "user", reason: "regulator enquiry ref HTTP-1" })).status).toBe(400);
    expect((await send("POST", `/admin/retention/holds/${placed.body.holdId}/release`, a.userId, { reason: "closing the enquiry now" })).status).toBe(403);
    expect((await send("POST", "/admin/retention/erasures/request", rq.userId, { subjectUserId: c.userId, reason: "customer request ref HTTP-ERASE-1" })).status).toBe(202);
    const blocked = await send("POST", "/admin/retention/erasures/approve", ap.userId, { subjectUserId: c.userId }); expect(blocked.status).toBe(409); expect(blocked.body.blockers).toContain("legal_hold");
    expect(((await supabase.from("users").select("phone_number").eq("id", c.userId).single()).data as any).phone_number).toBe(c.phone);
    expect((await send("POST", `/admin/retention/holds/${placed.body.holdId}/release`, b.userId, { reason: "enquiry closed in writing" })).status).toBe(200);
    expect((await auditFor("legal_hold_placed"))[0].actor_id).toBe(a.userId);
  });
  it("erasure: two different people, anonymises personal data only, keeps the ledger and the user row, records counts and never the erased value", async () => {
    const rq = await staff("ereq", { manage_retention: true }); const ap = await staff("eap", { approve_erasure: true }); const ap2 = await staff("eap2", { approve_erasure: true });
    const c = await createTestUser("http-erase");
    expect((await send("POST", "/admin/retention/erasures/approve", ap.userId, { subjectUserId: c.userId })).status).toBe(409);       // no request yet
    expect((await send("POST", "/admin/retention/erasures/request", ap.userId, { subjectUserId: c.userId, reason: "customer request ref HTTP-ERASE-2" })).status).toBe(403);   // needs manage_retention
    expect((await send("POST", "/admin/retention/erasures/request", rq.userId, { subjectUserId: c.userId, reason: "x" })).status).toBe(400);
    expect((await send("POST", "/admin/retention/erasures/request", rq.userId, { subjectUserId: c.userId, reason: "customer request ref HTTP-ERASE-2" })).status).toBe(202);
    const both = await staff("both", { manage_retention: true, approve_erasure: true });
    await send("POST", "/admin/retention/erasures/request", both.userId, { subjectUserId: c.userId, reason: "customer request ref HTTP-ERASE-3" });
    expect((await send("POST", "/admin/retention/erasures/approve", both.userId, { subjectUserId: c.userId })).status).toBe(403);     // the requester cannot approve their own request
    const ledgerBefore = ((await supabase.from("ledger_entries").select("id", { count: "exact", head: true })).count);
    breakAudit(); const down = await send("POST", "/admin/retention/erasures/approve", ap.userId, { subjectUserId: c.userId }); vi.restoreAllMocks();
    expect(down.status).toBe(503); expect(((await supabase.from("users").select("phone_number").eq("id", c.userId).single()).data as any).phone_number).toBe(c.phone);   // nothing erased when the audit write fails
    const done = await send("POST", "/admin/retention/erasures/approve", ap2.userId, { subjectUserId: c.userId }); expect(done.status).toBe(200); expect(done.body.outcome).toBe("completed");
    expect(((await supabase.from("users").select("phone_number, email").eq("id", c.userId).single()).data as any)).toMatchObject({ phone_number: `deleted-${c.userId}`, email: null });
    expect(((await supabase.from("ledger_entries").select("id", { count: "exact", head: true })).count)).toBe(ledgerBefore);
    const rec = ((await supabase.from("erasure_operations").select("status, result, plan, requested_by, approved_by").eq("subject_user_id", c.userId).eq("status", "completed").single()).data as any);
    expect(rec.approved_by).toBe(ap2.userId); expect(rec.requested_by).not.toBe(rec.approved_by); expect(JSON.stringify(rec)).not.toContain(c.phone);
    expect(JSON.stringify(await auditFor("erasure_completed", undefined))).not.toContain(c.phone);
  });
  it("the plan route is read-only and reports blockers", async () => { const v = await staff("pv", { view_retention: true }); const c = await createTestUser("http-plan"); const r = await get(`/admin/retention/erasures/plan/${c.userId}`, v.userId); expect(r.status).toBe(200); expect(r.body.plan.will_retain).toBeDefined(); expect(((await supabase.from("users").select("phone_number").eq("id", c.userId).single()).data as any).phone_number).toBe(c.phone); });
});

d("staff administration and activation routes", () => {
  it("only manage_admins may invite; the token is shown once and never stored or listed; invitations are audited", async () => {
    const mgr = await staff("mgr", { manage_admins: true, view_audit_health: true, view_financial_trace: true, view_retention: true }); const other = await staff("oth", { view_audit_health: true });
    const { data: role } = await supabase.from("admin_roles").select("id").eq("name", "read_only_auditor").single();
    expect((await send("POST", "/admin/staff/invitations", other.userId, { email: "a@b.test", roleId: (role as any).id })).status).toBe(403);
    expect((await send("POST", "/admin/staff/invitations", mgr.userId, { email: "not-an-email", roleId: (role as any).id })).status).toBe(400);
    const inv = await send("POST", "/admin/staff/invitations", mgr.userId, { email: `http-${Date.now()}@chiuba.test`, roleId: (role as any).id }); expect(inv.status).toBe(201); expect(inv.body.token.length).toBeGreaterThan(30);
    const list = await get("/admin/staff/invitations", mgr.userId); expect(JSON.stringify(list.body)).not.toContain(inv.body.token); expect(JSON.stringify(list.body)).not.toMatch(/token_hash/);
    const stored = (await supabase.from("staff_invitations").select("token_hash").eq("id", inv.body.invitationId).single()).data as any; expect(stored.token_hash).not.toBe(inv.body.token); expect(stored.token_hash).toMatch(/^[0-9a-f]{64}$/);
    expect((await auditFor("staff_invitation_created", inv.body.invitationId))[0]).toMatchObject({ actor_type: "staff", actor_id: mgr.userId });
    breakAudit(); const down = await send("POST", "/admin/staff/invitations", mgr.userId, { email: "x@y.test", roleId: (role as any).id }); vi.restoreAllMocks(); expect(down.status).toBe(503);
  });
  it("least privilege: a manager cannot invite into an owner role or a role holding permissions they lack, and cannot open a founder seat without the founder role", async () => {
    const mgr = await staff("mgr2", { manage_admins: true });
    const { data: owner } = await supabase.from("admin_roles").select("id").eq("name", "founder_owner").single(); const { data: fin } = await supabase.from("admin_roles").select("id").eq("name", "finance_reconciliation").single();
    expect((await send("POST", "/admin/staff/invitations", mgr.userId, { email: "o@y.test", roleId: (owner as any).id })).status).toBe(403);
    expect((await send("POST", "/admin/staff/invitations", mgr.userId, { email: "f@y.test", roleId: (fin as any).id })).status).toBe(403);
    expect((await send("POST", "/admin/staff/invitations", mgr.userId, { email: "p@y.test", roleId: (fin as any).id, position: "founder_2" })).status).toBe(403);
  });
  it("activation: refused for a customer account and for the wrong email; accepted once for a staff-only account; reuse refused; access then works through the real guard", async () => {
    const mgr = await staff("mgr3", { manage_admins: true, view_audit_health: true, view_financial_trace: true, view_retention: true });
    const { data: role } = await supabase.from("admin_roles").select("id").eq("name", "read_only_auditor").single();
    const created = await supabase.auth.admin.createUser({ email: `http-staff-${Date.now()}@chiuba.test`, email_confirm: true, password: "TestPass123!" }); expect(created.error).toBeNull();
    const staffUser = created.data.user!; const email = staffUser.email!;
    const inv = await send("POST", "/admin/staff/invitations", mgr.userId, { email, roleId: (role as any).id }); const token = inv.body.token as string;
    const custAuth = await supabase.auth.admin.createUser({ email: `http-cust-${Date.now()}@chiuba.test`, email_confirm: true, password: "TestPass123!" }); expect(custAuth.error).toBeNull();
    const cust = { userId: custAuth.data.user!.id, email: custAuth.data.user!.email! };
    const phone = `+2348${String(Date.now()).slice(-9)}`; expect((await supabase.from("users").insert({ id: cust.userId, phone_number: phone })).error).toBeNull(); expect((await supabase.from("profiles").insert({ user_id: cust.userId, phone_number: phone })).error).toBeNull();   // a CUSTOMER identity: has a profile
    const custInv = await send("POST", "/admin/staff/invitations", mgr.userId, { email: cust.email, roleId: (role as any).id });
    const asCustomer = await send("POST", "/staff-activation/accept", cust.userId, { token: custInv.body.token }); expect(asCustomer.status).toBe(403); expect(asCustomer.body.outcome).toBe("customer_identity");
    expect((await send("POST", "/staff-activation/accept", undefined, { token })).status).toBe(401);
    expect((await send("POST", "/staff-activation/accept", staffUser.id, { token: "short" })).status).toBe(400);
    const wrong = await createTestUser("http-act-wrong"); expect((await send("POST", "/staff-activation/accept", wrong.userId, { token })).body.outcome).not.toBe("accepted");
    expect((await get("/admin/audit-ops/health", staffUser.id)).status).toBe(403);                            // not staff yet
    const ok = await send("POST", "/staff-activation/accept", staffUser.id, { token }); expect(ok.status).toBe(200); expect(ok.body.outcome).toBe("accepted");
    expect((await send("POST", "/staff-activation/accept", staffUser.id, { token })).status).toBe(409);
    expect((await get("/admin/trace/request/abc", staffUser.id)).status).toBe(200);                           // read_only_auditor holds view_financial_trace
    expect((await get("/admin/staff/members", staffUser.id)).status).toBe(403);                               // but not manage_admins
    expect((await auditFor("staff_invitation_accepted"))[0]).toMatchObject({ actor_type: "staff", actor_id: staffUser.id });
    const { data: row } = await supabase.from("admin_users").select("id").eq("user_id", staffUser.id).single(); staffRows.push((row as any).id);
    // revoke: not by themselves, reason required, then access is gone immediately
    expect((await send("POST", `/admin/staff/members/${(row as any).id}/revoke`, mgr.userId, { reason: "x" })).status).toBe(400);
    expect((await send("POST", `/admin/staff/members/${(row as any).id}/revoke`, mgr.userId, { reason: "contract finished, access removed" })).status).toBe(200);
    expect((await get("/admin/trace/request/abc", staffUser.id)).status).toBe(403);
    expect((await auditFor("staff_access_revoked"))[0]).toMatchObject({ actor_type: "staff", actor_id: mgr.userId });
  }, 60_000);
  it("nobody changes or revokes their own access; permission edits cannot grant what the editor lacks; the members list holds no secrets", async () => {
    const mgr = await staff("mgr4", { manage_admins: true });
    expect((await send("POST", `/admin/staff/members/${mgr.adminRowId}/revoke`, mgr.userId, { reason: "revoking myself please" })).body.outcome).toBe("self_revocation_forbidden");
    const { data: ro } = await supabase.from("admin_roles").select("id").eq("name", "read_only_auditor").single();
    expect((await send("POST", `/admin/staff/members/${mgr.adminRowId}/role`, mgr.userId, { roleId: (ro as any).id, reason: "changing my own role" })).body.outcome).toBe("self_change_forbidden");
    const edit = await send("PUT", `/admin/staff/roles/${mgr.roleId}/permissions`, mgr.userId, { permissions: { manage_admins: true, approve_erasure: true }, reason: "granting something I lack" }); expect(edit.body.outcome).toBe("cannot_grant_unheld_permission");
    const members = await get("/admin/staff/members", mgr.userId); expect(members.status).toBe(200); expect(JSON.stringify(members.body)).not.toMatch(/token|pin|password|secret/i);
    const pos = await get("/admin/staff/positions", mgr.userId); expect((pos.body.positions as any[]).every(p => p.status === "unassigned" || p.admin_user_id)).toBe(true);
  });
});
