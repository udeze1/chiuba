import { describe, it, expect, vi, beforeAll, afterAll, afterEach } from "vitest";
import express from "express";
import crypto, { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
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
    let sub: string | undefined; try { sub = JSON.parse(Buffer.from(String(req.headers.authorization ?? "").replace(/^Bearer\s+/i, "").split(".")[1], "base64url").toString("utf8")).sub; } catch { /* no usable bearer */ }
    const u = req.headers["x-user"] ?? sub; if (!u) { res.status(401).json({ error: "Authentication required" }); return; }
    req.userId = u; next();
  },
}));

import { installAdminGuards } from "../../src/middleware/adminGuard";
import adminStaffRoutes from "../../src/routes/adminStaff";
import staffActivationRoutes from "../../src/routes/staffActivation";
import adminAuditOpsRoutes from "../../src/routes/adminAuditOps";
import adminTraceRoutes from "../../src/routes/adminTrace";
import adminRetentionRoutes from "../../src/routes/adminRetention";
import adminMoneyIntegrityRoutes from "../../src/routes/adminMoneyIntegrity";
import adminProviderReconciliationRoutes from "../../src/routes/adminProviderReconciliation";
import { requestId } from "../../src/middleware/requestLogger";
import { requestContextMiddleware } from "../../src/lib/requestContext";
import { globalErrorHandler } from "../../src/middleware/errorHandler";
import { supabase } from "../../src/lib/supabase";
import { createTestUser } from "../helpers/testUser";
import { testDb } from "../helpers/targetDb";

let server: Server; let base = ""; let orgId = "";
const staffRows: string[] = [];
type Staff = { userId: string; adminRowId: string; roleId: string };
// Day 58: authority-changing staff routes forward the caller's own bearer to a database function that derives the actor and requires aal2. The token is signed with the LOCAL throwaway secret (test input, not Supabase Auth).
const sendAs = async (method: string, url: string, user: string, body?: unknown) => { const r = await fetch(base + url, { method, headers: { "content-type": "application/json", "x-user": user, authorization: `Bearer ${bearerFor(user, { aal: "aal2" })}` }, body: body === undefined ? undefined : JSON.stringify(body) }); return { status: r.status, body: await r.json().catch(() => ({})) as Record<string, any>, text: "" }; };
const get = async (url: string, user?: string) => { const r = await fetch(base + url, { headers: user ? { "x-user": user } : {} }); return { status: r.status, body: await r.json().catch(() => ({})) as Record<string, any>, text: "" }; };
const send = async (method: string, url: string, user: string | undefined, body?: unknown) => { const r = await fetch(base + url, { method, headers: { "content-type": "application/json", ...(user ? { "x-user": user } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) }); return { status: r.status, body: await r.json().catch(() => ({})) as Record<string, any> }; };

// DAY 47/48: /staff-activation/accept forwards the caller's OWN bearer to the identity-bound database function, and PostgREST verifies it with the local throwaway secret. The staff Auth identities are created straight in the
// disposable database WITH an email (the local shim's createUser stores only an id, and the database now proves the Auth email). Local disposable database only (testDb() refuses anything else).
const psql = (q: string): string => execFileSync(path.join(os.homedir(), "chiuba-tools", "pgsql", "bin", "psql.exe"), ["-X", "-q", "-h", "127.0.0.1", "-p", "5432", "-U", "postgres", "-d", testDb(), "-v", "ON_ERROR_STOP=1", "-At", "-c", q], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).replace(/\r/g, "").trim();
const authUser = (label: string) => { const id = randomUUID(); const email = `${label}-${Date.now()}-${id.slice(0, 6)}@chiuba.test`; psql(`insert into auth.users (id, email, email_confirmed_at) values ('${id}', '${email}', now())`); return { id, email }; };
const bearerFor = (userId: string, over: Record<string, unknown> = {}) => { const secret = fs.readFileSync(path.join(os.homedir(), "chiuba-tools", "rehearsal_jwt_secret.txt"), "utf8").trim(); const b = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url"); const h = b({ alg: "HS256", typ: "JWT" }), p = b({ sub: userId, role: "authenticated", aal: "aal1", iss: "local", exp: Math.floor(Date.now() / 1000) + 3600, is_anonymous: false, ...over }); return `${h}.${p}.${crypto.createHmac("sha256", secret).update(`${h}.${p}`).digest("base64url")}`; };
const accept = async (userId: string | undefined, body: unknown, over: Record<string, unknown> = {}) => { const r = await fetch(base + "/staff-activation/accept", { method: "POST", headers: { "content-type": "application/json", ...(userId ? { authorization: `Bearer ${bearerFor(userId, over)}` } : {}) }, body: JSON.stringify(body) }); return { status: r.status, body: await r.json().catch(() => ({})) as Record<string, any> }; };

async function staff(label: string, permissions: Record<string, boolean>): Promise<Staff> {
  const u = await createTestUser(`http-${label}`);
  // staff identity must be separate from customer identity in production; these test identities are customers created by the shared helper, which is fine for guard / permission tests
  const roleName = `zz_test_http_${label}_${Date.now()}`; const wild = (permissions as Record<string, unknown>)["*"] === true; let role: { id: string };
  // Day 58: wildcard authority is a database-owner action, so a wildcard FIXTURE is created in an owner session (psql), never through the service-role client
  if (wild) { const rid = randomUUID(); psql(`insert into admin_roles (id, org_id, name, permissions) values ('${rid}', '${orgId}', '${roleName}', '{"*": true}'::jsonb)`); role = { id: rid }; }
  else { const { data: r0, error: re } = await supabase.from("admin_roles").insert({ org_id: orgId, name: roleName, permissions }).select("id").single(); if (re || !r0) throw new Error(re?.message); role = r0 as { id: string }; }
  let row: { id: string };
  if (wild) { const aid = randomUUID(); psql(`insert into admin_users (id, org_id, user_id, role_id, is_active) values ('${aid}', '${orgId}', '${u.userId}', '${role.id}', true)`); row = { id: aid }; }
  else { const { data: r1, error: ae } = await supabase.from("admin_users").insert({ org_id: orgId, user_id: u.userId, role_id: role.id, is_active: true }).select("id").single(); if (ae || !r1) throw new Error(ae?.message); row = r1 as { id: string }; }
  staffRows.push(row.id);
  return { userId: u.userId, adminRowId: row.id, roleId: role.id };
}
const auditFor = async (action: string, entityId?: string) => { let q = supabase.from("audit_logs").select("action, outcome, actor_type, actor_id, entity_id, reason, metadata, before_state, after_state").eq("action", action).order("created_at", { ascending: false }).limit(5); if (entityId) q = q.eq("entity_id", entityId); return ((await q).data ?? []) as any[]; };
const breakAudit = () => { const real = supabase.from.bind(supabase); return vi.spyOn(supabase, "from").mockImplementation(((tbl: string) => { const b: any = real(tbl as any); return tbl === "audit_logs" ? new Proxy(b, { get: (o, k) => k === "insert" ? (async () => ({ error: { message: "simulated outage", code: "08006" } })) : o[k] }) : b; }) as any); };

beforeAll(async () => {
  const { data } = await supabase.from("admin_roles").select("org_id").limit(1).single(); orgId = (data as any).org_id; process.env.CHIUBA_ORG_ID = orgId;
  const app = express(); app.use(express.json()); app.use(requestId); app.use(requestContextMiddleware);
  installAdminGuards(app);
  app.use("/admin/staff", adminStaffRoutes); app.use("/staff-activation", staffActivationRoutes);
  app.use("/admin/audit-ops", adminAuditOpsRoutes); app.use("/admin/retention", adminRetentionRoutes); app.use("/admin/trace", adminTraceRoutes); app.use("/admin/money-integrity", adminMoneyIntegrityRoutes); app.use("/admin/provider-reconciliation", adminProviderReconciliationRoutes);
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
    expect(text).not.toMatch(/token_hash|pin_hash|"pin"\s*:|password|private_key|service_role|bearer /i);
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
    expect((await sendAs("POST", "/admin/staff/invitations", other.userId, { email: "a@b.test", roleId: (role as any).id })).status).toBe(403);
    expect((await sendAs("POST", "/admin/staff/invitations", mgr.userId, { email: "not-an-email", roleId: (role as any).id })).status).toBe(400);
    const inv = await sendAs("POST", "/admin/staff/invitations", mgr.userId, { email: `http-${Date.now()}@chiuba.test`, roleId: (role as any).id }); expect(inv.status).toBe(201); expect(inv.body.token.length).toBeGreaterThan(30);
    const list = await get("/admin/staff/invitations", mgr.userId); expect(JSON.stringify(list.body)).not.toContain(inv.body.token); expect(JSON.stringify(list.body)).not.toMatch(/token_hash/);
    // Day 58 (45c): the stored hash is the redemption credential, so the application credential cannot read it. Prove (a) the service client is refused, (b) the OWNER view holds the SHA-256 of the token and never the token.
    const hidden = await supabase.from("staff_invitations").select("token_hash").eq("id", inv.body.invitationId).single(); expect(hidden.error).not.toBeNull(); expect(hidden.data).toBeNull();
    const stored = psql(`select token_hash from staff_invitations where id='${inv.body.invitationId}'`).trim(); expect(stored).toBe(crypto.createHash("sha256").update(inv.body.token).digest("hex")); expect(stored).not.toBe(inv.body.token); expect(stored).toMatch(/^[0-9a-f]{64}$/);
    expect((await auditFor("staff_invitation_created", inv.body.invitationId))[0]).toMatchObject({ actor_type: "staff", actor_id: mgr.userId });
        // Day 58: the invitation and its audit rows are written by ONE database function in one transaction, so there is no separate audit step to break.
  });
  it("least privilege: a manager cannot invite into an owner role or a role holding permissions they lack, and cannot open a founder seat without the founder role", async () => {
    const mgr = await staff("mgr2", { manage_admins: true });
    const { data: owner } = await supabase.from("admin_roles").select("id").eq("name", "founder_owner").single(); const { data: fin } = await supabase.from("admin_roles").select("id").eq("name", "finance_reconciliation").single();
    expect((await sendAs("POST", "/admin/staff/invitations", mgr.userId, { email: "o@y.test", roleId: (owner as any).id })).status).toBe(403);
    expect((await sendAs("POST", "/admin/staff/invitations", mgr.userId, { email: "f@y.test", roleId: (fin as any).id })).status).toBe(403);
    const seat = await sendAs("POST", "/admin/staff/invitations", mgr.userId, { email: "p@y.test", roleId: (fin as any).id, position: "founder_2" }); expect(seat.status).toBe(400); expect(seat.body.code).toBe("FOUNDER_SEAT_DATABASE_BOOTSTRAP_ONLY");
  });
  it("activation (Day 47 contract: signed-in bearer -> identity-bound database function with only the token hash): refused for a customer account and for the wrong user; accepted once for a staff-only account; reuse refused; access then works through the real guard", async () => {
    const mgr = await staff("mgr3", { manage_admins: true, view_audit_health: true, view_financial_trace: true, view_retention: true });
    const { data: role } = await supabase.from("admin_roles").select("id").eq("name", "read_only_auditor").single();
    const staffUser = authUser("http-staff"); const email = staffUser.email;          // an Auth identity that exists in the database WITH its confirmed email, and has no customer profile
    const inv = await sendAs("POST", "/admin/staff/invitations", mgr.userId, { email, roleId: (role as any).id }); const token = inv.body.token as string;
    const custA = authUser("http-cust"); const cust = { userId: custA.id, email: custA.email };
    const phone = `+2348${String(Date.now()).slice(-9)}`; expect((await supabase.from("users").insert({ id: cust.userId, phone_number: phone })).error).toBeNull(); expect((await supabase.from("profiles").insert({ user_id: cust.userId, phone_number: phone })).error).toBeNull();   // a CUSTOMER identity: has a profile
    const custInv = await sendAs("POST", "/admin/staff/invitations", mgr.userId, { email: cust.email, roleId: (role as any).id });
    const asCustomer = await accept(cust.userId, { token: custInv.body.token }); expect(asCustomer.status).toBe(403); expect(asCustomer.body.outcome).toBe("customer_identity");
    expect((await accept(undefined, { token })).status).toBe(401);
    expect((await accept(staffUser.id, { token }, { exp: Math.floor(Date.now() / 1000) - 120 })).status).toBe(401);                 // an expired bearer is refused by the API layer
    expect((await send("POST", "/staff-activation/accept", staffUser.id, { token })).status).toBe(401);                                // a backend identity header alone is not a bearer: nothing is sent to the database
    expect((await accept(staffUser.id, { token: "short" })).status).toBe(400);
    const guessed = await accept(staffUser.id, { token: "x".repeat(43) }); expect(guessed.body.outcome).toBe("invalid");                          // a well-formed but wrong token: the credential is required
    const wrong = await createTestUser("http-act-wrong"); const wrongTry = await accept(wrong.userId, { token }); expect(wrongTry.body.outcome).not.toBe("accepted"); expect(wrongTry.status).toBe(403);
    expect(((await supabase.from("staff_invitations").select("status").eq("id", inv.body.invitationId).single()).data as any).status).toBe("pending");   // the wrong person did not consume it
    expect((await get("/admin/audit-ops/health", staffUser.id)).status).toBe(403);                            // not staff yet
    const ok = await accept(staffUser.id, { token }); expect(ok.status).toBe(200); expect(ok.body.outcome).toBe("accepted");
    expect((await accept(staffUser.id, { token })).status).toBe(409);
    expect((await get("/admin/trace/request/abc", staffUser.id)).status).toBe(200);                           // read_only_auditor holds view_financial_trace
    expect((await get("/admin/staff/members", staffUser.id)).status).toBe(403);                               // but not manage_admins
    expect((await auditFor("staff_invitation_accepted"))[0]).toMatchObject({ actor_type: "staff", actor_id: staffUser.id });
    const { data: row } = await supabase.from("admin_users").select("id").eq("user_id", staffUser.id).single(); staffRows.push((row as any).id);
    // revoke: not by themselves, reason required, then access is gone immediately
    expect((await sendAs("POST", `/admin/staff/members/${(row as any).id}/revoke`, mgr.userId, { reason: "x" })).status).toBe(400);
    expect((await sendAs("POST", `/admin/staff/members/${(row as any).id}/revoke`, mgr.userId, { reason: "contract finished, access removed" })).status).toBe(200);
    expect((await get("/admin/trace/request/abc", staffUser.id)).status).toBe(403);
    expect((await auditFor("staff_access_revoked"))[0]).toMatchObject({ actor_type: "staff", actor_id: mgr.userId });
  }, 60_000);
  it("nobody changes or revokes their own access; permission edits cannot grant what the editor lacks; the members list holds no secrets", async () => {
    const mgr = await staff("mgr4", { manage_admins: true });
    expect((await sendAs("POST", `/admin/staff/members/${mgr.adminRowId}/revoke`, mgr.userId, { reason: "revoking myself please" })).body.outcome).toBe("self_revocation_forbidden");
    const { data: ro } = await supabase.from("admin_roles").select("id").eq("name", "read_only_auditor").single();
    expect((await sendAs("POST", `/admin/staff/members/${mgr.adminRowId}/role`, mgr.userId, { roleId: (ro as any).id, reason: "changing my own role" })).body.outcome).toBe("self_change_forbidden");
    const edit = await sendAs("PUT", `/admin/staff/roles/${mgr.roleId}/permissions`, mgr.userId, { permissions: { manage_admins: true, approve_erasure: true }, reason: "granting something I lack" }); expect(edit.body.outcome).toBe("cannot_grant_unheld_permission");
    const members = await get("/admin/staff/members", mgr.userId); expect(members.status).toBe(200); expect(JSON.stringify(members.body)).not.toMatch(/token|pin|password|secret/i);
    const pos = await get("/admin/staff/positions", mgr.userId); expect((pos.body.positions as any[]).every(p => p.status === "unassigned" || p.admin_user_id)).toBe(true);
  });
});

d("money-integrity routes (read-only report and one-call transaction lifecycle)", () => {
  it("401 without credentials, 403 for a customer and for staff without the permission", async () => {
    const p = "/admin/money-integrity/report";
    expect((await get(p)).status).toBe(401);
    const c = await createTestUser("http-mi-cust"); expect((await get(p, c.userId)).status).toBe(403);
    const none = await staff("mi-none", { manage_support: true }); expect((await get(p, none.userId)).status).toBe(403);
    expect((await get(`/admin/money-integrity/transaction/${randomUUID()}`, none.userId)).status).toBe(403);
  });
  it("either view_money_integrity or the existing view_financial_trace opens it; the report names what needs a person and exposes no secrets", async () => {
    const a = await staff("mi-a", { view_money_integrity: true }); const b = await staff("mi-b", { view_financial_trace: true });
    for (const s of [a, b]) {
      const r = await fetch(`${base}/admin/money-integrity/report?sample=3`, { headers: { "x-user": s.userId } }); const text = await r.text(); expect(r.status).toBe(200);
      const body = JSON.parse(text).report; expect(["clean", "attention"]).toContain(body.verdict); expect(Array.isArray(body.needs_attention)).toBe(true);
      expect(body.ledger).toHaveProperty("balance_vs_ledger"); expect(body.transactions).toHaveProperty("overdue_pending"); expect(body.emergency_fund).toHaveProperty("unproven_disbursement"); expect(body.suspense).toHaveProperty("balance"); expect(body.reconciliation).toHaveProperty("open_findings");
      expect(text).not.toMatch(/token_hash|pin_hash|password|private_key|service_role|bearer /i);
    }
    expect((await get("/admin/money-integrity/report?overdueMinutes=abc&sample=999", a.userId)).status).toBe(200);      // bad numbers are clamped, never an error
  });
  it("one transaction: the derived outcome and the full financial trace in one read, by id and by reference; the read is audited with the staff member as actor; an unknown id is 404", async () => {
    const s = await staff("mi-life", { view_money_integrity: true });
    const { data: tx } = await supabase.from("transactions").select("id, reference").eq("status", "success").not("reference", "is", null).order("created_at", { ascending: false }).limit(1).single();
    const byId = await get(`/admin/money-integrity/transaction/${(tx as any).id}`, s.userId); expect(byId.status).toBe(200);
    expect(byId.body.canonical.found).toBe(true); expect(["succeeded", "unknown"]).toContain(byId.body.canonical.outcome); expect(byId.body.trace.found).toBe(true);
    expect((await get(`/admin/money-integrity/transaction/${(tx as any).reference}`, s.userId)).status).toBe(200);
    const a = (await auditFor("money_lifecycle_viewed", (tx as any).id))[0]; expect(a.actor_type).toBe("staff"); expect(a.actor_id).toBe(s.userId);
    expect((await get(`/admin/money-integrity/transaction/${randomUUID()}`, s.userId)).status).toBe(404);
  });
  it("the lifecycle read is withheld (503) when its own audit record cannot be written", async () => {
    const s = await staff("mi-down", { view_money_integrity: true });
    const { data: tx } = await supabase.from("transactions").select("id").order("created_at", { ascending: false }).limit(1).single();
    breakAudit(); const r = await get(`/admin/money-integrity/transaction/${(tx as any).id}`, s.userId);
    expect(r.status).toBe(503); expect(r.body.code).toBe("AUDIT_UNAVAILABLE"); expect(r.body.canonical).toBeUndefined(); expect(r.body.trace).toBeUndefined();
  });
});

d("provider reconciliation routes (statement ingestion, matching queue)", () => {
  const stmt = (over: Record<string, unknown> = {}) => ({
    provider: "vfdtest", source: "test_fixture", mode: "mock", accountRef: "POOL", periodFrom: "2026-11-01T00:00:00Z", periodTo: "2026-11-09T00:00:00Z",
    lines: [{ providerRef: `HTTP-${randomUUID()}`, sessionId: null, direction: "inflow", amount: 1250, occurredAt: "2026-11-05T10:00:00.000Z", statusCode: "00", statusClass: "success", counterparty: null, raw: {} }], ...over,
  });
  it("401 without credentials, 403 for a customer, for read-only staff on a write, and for staff with no permission", async () => {
    expect((await get("/admin/provider-reconciliation/unmatched")).status).toBe(401);
    const c = await createTestUser("http-pr-cust"); expect((await get("/admin/provider-reconciliation/unmatched", c.userId)).status).toBe(403);
    const none = await staff("pr-none", { manage_support: true }); expect((await get("/admin/provider-reconciliation/unmatched", none.userId)).status).toBe(403);
    const reader = await staff("pr-read", { view_money_integrity: true });
    expect((await get("/admin/provider-reconciliation/unmatched", reader.userId)).status).toBe(200);
    expect((await send("POST", "/admin/provider-reconciliation/statements", reader.userId, stmt())).status).toBe(403);       // viewing is not ingesting
    expect((await send("POST", `/admin/provider-reconciliation/statements/${randomUUID()}/reconcile`, reader.userId, {})).status).toBe(403);
  });
  it("ingests a statement, reconciles it, lists the unmatched item with its age, and a second identical ingest is recognised (nothing stored twice); every write is audited", async () => {
    const w = await staff("pr-write", { manage_finance_inputs: true, view_money_integrity: true });
    const body = stmt(); const ref = (body.lines as any[])[0].providerRef;
    const first = await send("POST", "/admin/provider-reconciliation/statements", w.userId, { ...body, reconcile: true });
    expect(first.status).toBe(201); expect(first.body.alreadyIngested).toBe(false); expect(first.body.storedLines).toBe(1);
    expect(first.body.reconciliation.findings_by_kind.provider_only_inflow).toBeGreaterThanOrEqual(1);              // the provider shows money we have no record of
    const queue = await get("/admin/provider-reconciliation/unmatched?limit=200", w.userId); expect(queue.status).toBe(200);
    const item = (queue.body.items as any[]).find(i => String(i.description).includes(ref)); expect(item).toBeDefined(); expect(item.issue_type).toBe("provider_only_inflow"); expect(item.severity).toBe("critical"); expect(item.ageDays).toBeGreaterThanOrEqual(0);
    const again = await send("POST", "/admin/provider-reconciliation/statements", w.userId, body); expect(again.status).toBe(200); expect(again.body.alreadyIngested).toBe(true); expect(again.body.batchId).toBe(first.body.batchId);
    const rerun = await send("POST", `/admin/provider-reconciliation/statements/${first.body.batchId}/reconcile`, w.userId, {}); expect(rerun.status).toBe(200); expect(rerun.body.new_findings).toBe(0);   // re-running is safe
    expect((await auditFor("provider_statement_ingested"))[0]).toMatchObject({ actor_type: "staff", actor_id: w.userId });
    expect((await auditFor("provider_reconciliation_run", first.body.batchId))[0]).toMatchObject({ actor_type: "staff", actor_id: w.userId });
    expect((await get("/admin/provider-reconciliation/statements", w.userId)).body.statements.some((s: any) => s.id === first.body.batchId)).toBe(true);
  });
  it("live evidence is refused while the provider is in mock mode; invalid input is a clear 400; unreadable VFD rows are rejected and reported, readable ones are kept", async () => {
    const w = await staff("pr-write2", { manage_finance_inputs: true });
    expect((await send("POST", "/admin/provider-reconciliation/statements", w.userId, stmt({ mode: "live" }))).status).toBe(409);
    expect((await send("POST", "/admin/provider-reconciliation/statements", w.userId, stmt({ mode: "weird" }))).status).toBe(400);
    expect((await send("POST", "/admin/provider-reconciliation/statements", w.userId, stmt({ periodFrom: "nope" }))).status).toBe(400);
    expect((await send("POST", "/admin/provider-reconciliation/statements", w.userId, { provider: "vfdtest", source: "test_fixture", mode: "mock", periodFrom: "2026-11-01T00:00:00Z", periodTo: "2026-11-09T00:00:00Z" })).status).toBe(400);
    const vfd = await send("POST", "/admin/provider-reconciliation/statements", w.userId, { provider: "vfdtest", source: "test_fixture", mode: "mock", periodFrom: "2026-11-01T00:00:00Z", periodTo: "2026-11-09T00:00:00Z",
      vfdRows: [{ time: "2026-11-05T10:00:00.000Z", transactionType: "OUTFLOW", transactionId: `VFDROW-${randomUUID()}`, amount: "800", toAccountNo: "0123456789", sessionId: "S1", transactionResponse: "00" }, { transactionType: "SIDEWAYS", transactionId: "x", amount: "1", time: "2026-11-05T10:00:00Z" }] });
    expect(vfd.status).toBe(201); expect(vfd.body.rejected).toEqual([{ index: 1, reason: "unknown_transaction_type" }]); expect(vfd.body.lines).toBe(1);
    const stored = await supabase.from("provider_statement_lines").select("counterparty, direction, amount").eq("batch_id", vfd.body.batchId); expect((stored.data as any[])[0]).toMatchObject({ direction: "outflow", counterparty: { account: "****6789" } });
    expect((await send("POST", "/admin/provider-reconciliation/statements", w.userId, { provider: "vfdtest", source: "test_fixture", mode: "mock", periodFrom: "2026-11-01T00:00:00Z", periodTo: "2026-11-09T00:00:00Z", vfdRows: [{ transactionType: "SIDEWAYS" }] })).status).toBe(422);
  });
  it("nothing is stored and no run starts when the audit trail cannot be written (503); stored statements cannot be edited or deleted", async () => {
    const w = await staff("pr-write3", { manage_finance_inputs: true });
    const before = Number((await supabase.from("provider_statement_batches").select("id", { count: "exact", head: true })).count);
    breakAudit(); const r = await send("POST", "/admin/provider-reconciliation/statements", w.userId, stmt()); vi.restoreAllMocks();
    expect(r.status).toBe(503); expect(r.body.code).toBe("AUDIT_UNAVAILABLE");
    expect(Number((await supabase.from("provider_statement_batches").select("id", { count: "exact", head: true })).count)).toBe(before);
    const { data: any1 } = await supabase.from("provider_statement_lines").select("id").limit(1).single();
    const upd = await supabase.from("provider_statement_lines").update({ amount: 1 }).eq("id", (any1 as any).id); expect(upd.error).not.toBeNull();
    const del = await supabase.from("provider_statement_batches").delete().neq("id", randomUUID()); expect(del.error).not.toBeNull();
  });
});
