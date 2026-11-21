import { describe, it, expect, vi, beforeAll, afterAll } from "vitest";
import express from "express";
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import os from "node:os";
import path from "node:path";
import type { Server } from "http";
import type { AddressInfo } from "net";
import { testDb } from "../helpers/targetDb";

// DAY 25 FAILING-FIRST SECURITY TESTS for administrator authority at the HTTP layer. REAL: installAdminGuards (authMiddleware is the only simulated piece: it reads the user id from a header, because Supabase Auth is not part of the local stack), the REAL
// requireAdmin (loads the active admin_users row and its role from the database), the REAL legacy router (routes/admin.ts: /admin/roles, /admin/grant, /admin/revoke), the REAL staff router (/admin/staff) with its REAL SQL functions, and the REAL ops router, against the
// disposable database opfund_verify_v through the real PostgREST. Setup and inspection use psql on the same database (testDb(): TEST_DB_NAME must name an allow-listed disposable database; anything else is refused).
// Every test states the INTENDED security property. A test that FAILS today detects a current weakness; it is NOT a defect in the test. Synthetic identities only: staff here are BARE auth users (no profile, no wallet), so the "customer account cannot become staff" rule
// cannot mask a result. Cleanup: every synthetic administrator row is DEACTIVATED (convention: never deleted); roles created by the legacy route during the tests are deleted only when nobody holds them.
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
import adminRoutes from "../../src/routes/admin";
import adminOpsRoutes from "../../src/routes/adminOps";
import adminStaffRoutes from "../../src/routes/adminStaff";
import { requestId } from "../../src/middleware/requestLogger";
import { requestContextMiddleware } from "../../src/lib/requestContext";
import { globalErrorHandler } from "../../src/middleware/errorHandler";

const PSQL = path.join(os.homedir(), "chiuba-tools", "pgsql", "bin", "psql.exe");
const sql = (q: string): string => execFileSync(PSQL, ["-X", "-q", "-h", "127.0.0.1", "-p", "5432", "-U", "postgres", "-d", testDb(), "-v", "ON_ERROR_STOP=1", "-At", "-c", q], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).replace(/\r/g, "").trim();
const tag = randomUUID().slice(0, 8);
let server: Server; let base = ""; let ORG = "";
const made: { user: string; row: string }[] = [];
type Staff = { user: string; row: string; role: string | null };

function mkStaff(label: string, perms: Record<string, unknown> | null, active = true): Staff {
  const user = randomUUID(); sql(`insert into auth.users (id) values ('${user}')`);
  const role = perms === null ? null : sql(`insert into admin_roles (org_id, name, permissions) values ('${ORG}', 'ZZ_TEST d25r ${label} ${tag}', '${JSON.stringify(perms)}') returning id`).split("\n")[0];
  const row = sql(`insert into admin_users (org_id, user_id, role_id, is_active) values ('${ORG}', '${user}', ${role ? `'${role}'` : "null"}, ${active}) returning id`).split("\n")[0];
  made.push({ user, row }); return { user, row, role };
}
const call = async (method: string, url: string, user?: string, body?: unknown) => {
  const r = await fetch(base + url, { method, headers: { "content-type": "application/json", ...(user ? { "x-user": user } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, body: (await r.json().catch(() => ({}))) as Record<string, any> };
};
const deactivateSyntheticOwners = () => sql(`update admin_users set is_active=false where is_active and role_id in (select id from admin_roles where (permissions ? '*' or permissions ? 'all') and name like 'ZZ_TEST d25r%')`);
const isActive = (row: string) => sql(`select is_active from admin_users where id='${row}'`) === "t";
const deactivate = (row: string) => sql(`update admin_users set is_active=false where id='${row}'`);

beforeAll(async () => {
  if (!LOCAL) return;
  expect(sql("select current_database()||'|'||inet_server_port()")).toBe("opfund_verify_v|5432");     // the target is disposable V, or nothing runs
  ORG = sql("select org_id from admin_roles order by created_at limit 1");
  expect(sql(`select count(*) from admin_users au join admin_roles r on r.id=au.role_id where au.is_active and (r.permissions ? '*' or r.permissions ? 'all')`)).toBe("0");   // no pre-existing active owner: the last-owner cases need a known world
  const app = express(); app.use(express.json()); app.use(requestId); app.use(requestContextMiddleware);
  installAdminGuards(app);
  app.use("/admin/ops", adminOpsRoutes); app.use("/admin/staff", adminStaffRoutes); app.use("/admin", adminRoutes);   // same order as index.ts
  app.use(globalErrorHandler as any);
  await new Promise<void>(r => { server = app.listen(0, "127.0.0.1", () => r()); }); base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}, 120_000);
afterAll(() => {
  if (!LOCAL) return;
  server?.close();
  for (const m of made) { try { deactivate(m.row); } catch { /* best effort */ } }
  try { sql(`delete from admin_roles where name like 'ZZ_TEST d25r wc ${tag}%' and id not in (select role_id from admin_users where role_id is not null)`); } catch { /* best effort */ }
  console.log(`[d25 cleanup] synthetic administrator rows deactivated: ${made.length}; still active: ${sql(`select count(*) from admin_users where is_active and user_id in (${made.map(m => `'${m.user}'`).join(",") || "null"})`)}`);
});

const READ_ROUTES = ["/admin/roles", "/admin/users", `/admin/users/${randomUUID()}`, "/admin/fees", "/admin/risk-policies", "/admin/ops/me"];
const WRITE_ROUTES: [string, string, unknown][] = [
  ["POST", `/admin/users/${randomUUID()}/freeze`, { reason: "d25" }], ["POST", "/admin/roles", { name: "x" }], ["POST", "/admin/grant", { userId: randomUUID(), roleId: randomUUID() }],
  ["POST", `/admin/revoke/${randomUUID()}`, {}], ["GET", "/admin/staff/members", undefined], ["POST", "/admin/staff/invitations", {}], ["PUT", `/admin/staff/roles/${randomUUID()}/permissions`, {}],
];

d("1. roleless administrator: an active admin_users row with role_id NULL (real requireAdmin, real mounted routes)", () => {
  let roleless: Staff;
  beforeAll(() => { roleless = mkStaff("roleless", null); });
  it.each(READ_ROUTES)("INTENDED: rejected (401/403) on GET %s", async (route) => {
    const r = await call("GET", route, roleless.user);
    expect([401, 403], `status ${r.status} (a role-less administrator reached the handler)`).toContain(r.status);
  });
  it.each(WRITE_ROUTES)("INTENDED: rejected (403) on %s %s", async (method, route, body) => {
    const r = await call(method, route, roleless.user, body);
    expect(r.status).toBe(403);
  });
  it("a dangling role reference cannot exist: admin_users.role_id has a foreign key, so an 'unresolvable role' cannot be created", () => {
    expect(() => sql(`insert into admin_users (org_id, user_id, role_id, is_active) values ('${ORG}', '${randomUUID()}', '${randomUUID()}', true)`)).toThrow(/foreign key|violates/i);
  });
  it("CHARACTERISATION (today's design, not a pass/fail of the intended property): an active administrator whose role holds NO permissions reads the same ungated routes", async () => {
    const bare = mkStaff("emptyrole", {});
    expect((await call("GET", "/admin/roles", bare.user)).status).toBe(200);
  });
  it("CONTROL: an active administrator with an authorised role works (200 on a read, role resolved by ops/me)", async () => {
    const s = mkStaff("support", { manage_support: true });
    expect((await call("GET", "/admin/roles", s.user)).status).toBe(200);
    const me = await call("GET", "/admin/ops/me", s.user); expect(me.status).toBe(200); expect(me.body.role).toContain("ZZ_TEST d25r support");
  });
  it("CONTROL: no credentials 401; an inactive administrator 403; a user with no admin row 403", async () => {
    expect((await call("GET", "/admin/roles")).status).toBe(401);
    expect((await call("GET", "/admin/roles", mkStaff("inactive", { manage_support: true }, false).user)).status).toBe(403);
    const stranger = randomUUID(); sql(`insert into auth.users (id) values ('${stranger}')`); expect((await call("GET", "/admin/roles", stranger)).status).toBe(403);
  });
});

d("2. legacy authority routes: /admin/roles, /admin/grant, /admin/revoke/:id (real router, real database, synthetic identities)", () => {
  let mgr: Staff; let low: Staff; let wcRole: string;
  beforeAll(() => { mgr = mkStaff("mgr", { manage_admins: true }); low = mkStaff("low", { manage_support: true }); wcRole = sql(`insert into admin_roles (org_id, name, permissions) values ('${ORG}', 'ZZ_TEST d25r wc ${tag} pre', '{"*": true}') returning id`).split("\n")[0]; });
  it("INTENDED: a non-owner administrator (manage_admins only) cannot create a wildcard role via POST /admin/roles", async () => {
    const r = await call("POST", "/admin/roles", mgr.user, { name: `ZZ_TEST d25r wc ${tag} made`, permissions: { "*": true } });
    expect(r.status, `status ${r.status}; wildcard role created=${r.body?.role?.id ? "yes" : "no"}`).toBe(403);
  });
  it("INTENDED: a non-owner administrator cannot assign wildcard authority to ANOTHER user via POST /admin/grant (refusal expected as 403)", async () => {
    const target = randomUUID(); sql(`insert into auth.users (id) values ('${target}')`);
    const r = await call("POST", "/admin/grant", mgr.user, { userId: target, roleId: wcRole });
    expect(r.status, `status ${r.status} body ${JSON.stringify(r.body).slice(0, 160)}`).toBe(403);
  });
  it("INTENDED: a non-owner administrator cannot grant THEMSELVES wildcard authority via POST /admin/grant (refusal expected as 403)", async () => {
    const r = await call("POST", "/admin/grant", mgr.user, { userId: mgr.user, roleId: wcRole });
    expect(r.status, `status ${r.status} body ${JSON.stringify(r.body).slice(0, 160)}`).toBe(403);
  });
  it("RESULT CHECK: after the grant attempts above, did any administrator actually gain wildcard authority? (accuracy: a 500 error is not an authorisation refusal)", () => {
    const n = sql(`select count(*) from admin_users au join admin_roles r on r.id = au.role_id where au.role_id = '${wcRole}'`);
    expect(n, "number of administrators now holding the wildcard role created for this test").toBe("0");
  });
  it("INTENDED: a non-owner administrator cannot revoke an administrator holding founder-level (wildcard) authority via POST /admin/revoke/:id", async () => {
    const owner = mkStaff("ownertarget", { "*": true });
    const r = await call("POST", `/admin/revoke/${owner.row}`, mgr.user, { reason: "d25 probe" });
    expect(r.status, `status ${r.status}; owner still active=${isActive(owner.row)}`).toBe(403);
  });
  it("CONTROL: an administrator without manage_admins is refused (403) on all three legacy routes", async () => {
    expect((await call("POST", "/admin/roles", low.user, { name: "x", permissions: {} })).status).toBe(403);
    expect((await call("POST", "/admin/grant", low.user, { userId: randomUUID(), roleId: wcRole })).status).toBe(403);
    expect((await call("POST", `/admin/revoke/${randomUUID()}`, low.user, {})).status).toBe(403);
  });
});

d("3. legacy and staff paths together: the staff workflow's protections must not be undermined by a live legacy route", () => {
  let mgr: Staff;
  beforeAll(() => { deactivateSyntheticOwners(); mgr = mkStaff("mgr3", { manage_admins: true }); });
  it("CONTROL: an owner (wildcard) performs an authorised role change through the STAFF route and it works", async () => {
    const actor = mkStaff("owneractor", { "*": true }); const target = mkStaff("target3", { manage_support: true }); const toRole = mkStaff("rolehold3", { manage_support: true, view_audit_health: true }).role;
    const r = await call("POST", `/admin/staff/members/${target.row}/role`, actor.user, { roleId: toRole, reason: "d25 authorised role change by an owner" });
    expect([r.status, r.body.outcome]).toEqual([200, "changed"]);
    deactivate(actor.row);                                                                                       // the next case needs a known set of owners
  });
  it("CONTROL: through the STAFF route the sole owner cannot be revoked (last_owner, 409)", async () => {
    const solo = mkStaff("sole", { "*": true });
    const r = await call("POST", `/admin/staff/members/${solo.row}/revoke`, mgr.user, { reason: "d25 staff route attempt on the sole owner" });
    expect([r.status, r.body.outcome]).toEqual([409, "last_owner"]);
    expect(isActive(solo.row)).toBe(true);
    // INTENDED: the legacy route cannot do what the staff route refuses
    const legacy = await call("POST", `/admin/revoke/${solo.row}`, mgr.user, { reason: "d25 legacy attempt on the sole owner" });
    expect(legacy.status, `legacy status ${legacy.status}; sole owner still active=${isActive(solo.row)}; active owners now=${sql("select public.active_owner_count()")}`).not.toBe(200);
    expect(isActive(solo.row), "the sole owner was deactivated by the legacy route, bypassing the staff last-owner protection").toBe(true);
  });
});

d("4. wildcard semantics (existing behaviour made visible): the application and the database must agree on what counts as an owner", () => {
  beforeAll(() => { deactivateSyntheticOwners(); });
  it("INTENDED: a role whose '*' value is the STRING \"false\" is not wildcard (route check)", async () => {
    const s = mkStaff("wcstring", { "*": "false" });
    const r = await call("GET", "/admin/staff/members", s.user);
    expect(r.status, `status ${r.status}: hasPermission treats any truthy '*' value as wildcard`).toBe(403);
  });
  it("CONTROL: a role whose '*' value is boolean false is not wildcard (403)", async () => {
    const s = mkStaff("wcfalse", { "*": false });
    expect((await call("GET", "/admin/staff/members", s.user)).status).toBe(403);
  });
  it("INTENDED: the database's owner count agrees with the application (a role with '*': false is not an owner)", () => {
    const n = sql(`begin; insert into auth.users (id) values ('${randomUUID()}'); with u as (select id from auth.users order by id desc limit 1) select 1 from u; `
      + `insert into admin_roles (org_id, name, permissions) values ('${ORG}', 'ZZ_TEST d25r wc ${tag} false', '{"*": false}'); `
      + `insert into admin_users (org_id, user_id, role_id, is_active) select '${ORG}', gen_random_uuid(), id, true from admin_roles where name = 'ZZ_TEST d25r wc ${tag} false'; `
      + `select public.active_owner_count(); rollback;`).split("\n").pop();
    expect(n, "active_owner_count() with only a '*': false role holder").toBe("0");
  });
});
