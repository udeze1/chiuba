// DAY 34 COPY of admin-authority-routes.constrained.live.test.ts (Day 33, left untouched because its hash is recorded in Day 33 evidence). The ONLY difference: the target assertion no longer hard-codes disposable V; it
// asserts the database named by TEST_DB_NAME, which testDb() accepts only if it is on the disposable allowlist (opfund_verify_<x>, evid_test, evid_matrix, opctl_verify), so the same tests can run on a FRESH database built
// from the regenerated baseline (opfund_verify_d34). Additions (never removals): group 8 now ALSO asserts, for every rejected request, that no database write happened at all (audit_logs, admin_actions, admin_roles, admin_users row counts unchanged, and the
// target role row was not even rewritten: its xmin is unchanged). No assertion weakened, the constraint not relaxed.
// DAY 33 COMPANION FOR A CONSTRAINED DATABASE. Copy of admin-authority-routes.step1.live.test.ts (Day 28), which, like the Day 25 original, is LEFT UNTOUCHED as historical evidence.
// Why a third file: once migration 20261121090000 (CHECK admin_roles_wildcard_keys_boolean) is applied, the database REFUSES to store a role such as {"*": "false"}, so the one Day 25/28 fixture that creates one
// (group 4, "a role whose '*' value is the STRING \"false\"") can no longer even be set up. Differences from the Day 28 companion, and ONLY these:
//   (1) that single test is replaced by two: (a) the database refuses to store the malformed role (explicitly SKIPPED, with a reason, on a database where the constraint is not installed; it is never silently passed),
//       (b) the application-level property it really stood for: a role whose "*" is Boolean false is not wildcard (the Boolean-false CONTROL right after it already covers the route; kept unchanged).
//   (2) group 8 (new, Day 33): live proof of the role-write path: the staff permission-edit route answers 400 INVALID_WILDCARD_VALUE for every malformed wildcard value, writes nothing, still accepts Boolean values, and a
//       non-owner can no longer store an inert malformed value.
// Every other assertion is byte-identical to the Day 28 companion. Nothing is weakened and the constraint is not relaxed. Target: disposable V only (asserts opfund_verify_v|5432).
// (Original Day 28 header follows.) DAY 28 COMPANION of backend/tests/audit/admin-authority-routes.live.test.ts (the Day 25 failing-first acceptance test, which is left untouched as evidence).
// This copy differs from the original in EXACTLY TWO existing controls, both of which asserted that GET /admin/roles returns 200 to an administrator who does not hold manage_admins.
// Day 27 Step 1 deliberately changed that behaviour (GET /admin/roles now needs manage_admins), so those two assertions are re-pointed, not weakened:
//   (1) "CHARACTERISATION ... role holds NO permissions reads the same ungated routes": the 200 is now asserted on GET /admin/fees (an ungated read); the same administrator's GET /admin/roles is asserted 403.
//   (2) "CONTROL: an active administrator with an authorised role works": the 200 is now asserted on GET /admin/fees; the same administrator's GET /admin/roles is asserted 403 'Missing permission: manage_admins'.
// Every other assertion is byte-identical to the original (the role-less reads, legacy routes, last-owner and wildcard cases are NOT changed; the two wildcard-semantics cases that Step 1 does not address still fail by design: they belong to Step 2).
// Day 28 additions are appended at the end (groups 5-7). Target: disposable V only (the harness asserts opfund_verify_v|5432).
import { describe, it, expect, vi, beforeAll, afterAll } from "vitest";
import { supabase } from "../../src/lib/supabase";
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
// Day 58: the authority-changing /admin/staff routes forward the caller's OWN bearer to a database function that derives the actor and requires aal2. The bearer is signed with the LOCAL throwaway secret (a test input, not Supabase Auth).
const staffBearer = (sub: string): string => { const nodeFs = require("node:fs") as typeof import("node:fs"); const nodeCrypto = require("node:crypto") as typeof import("node:crypto"); const secret = nodeFs.readFileSync(path.join(os.homedir(), "chiuba-tools", "rehearsal_jwt_secret.txt"), "utf8").trim(); const b = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url"); const h = b({ alg: "HS256", typ: "JWT" }), p = b({ sub, role: "authenticated", aal: "aal2", iss: "local", exp: Math.floor(Date.now() / 1000) + 3600, is_anonymous: false }); return `${h}.${p}.${nodeCrypto.createHmac("sha256", secret).update(`${h}.${p}`).digest("base64url")}`; };
const call = async (method: string, url: string, user?: string, body?: unknown) => {
  const r = await fetch(base + url, { method, headers: { "content-type": "application/json", ...(user ? { "x-user": user } : {}), ...(user && url.startsWith("/admin/staff") ? { authorization: `Bearer ${staffBearer(user)}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, body: (await r.json().catch(() => ({}))) as Record<string, any> };
};
const deactivateSyntheticOwners = () => sql(`update admin_users set is_active=false where is_active and role_id in (select id from admin_roles where (permissions ? '*' or permissions ? 'all') and name like 'ZZ_TEST d25r%')`);
const isActive = (row: string) => sql(`select is_active from admin_users where id='${row}'`) === "t";
const deactivate = (row: string) => sql(`update admin_users set is_active=false where id='${row}'`);

beforeAll(async () => {
  if (!LOCAL) return;
  expect(sql("select current_database()||'|'||inet_server_port()")).toBe(`${testDb()}|5432`);     // the target is disposable V, or nothing runs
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
  it("CHARACTERISATION (today's design, not a pass/fail of the intended property): an active administrator whose role holds NO permissions reads the same ungated routes [DAY 28: 200 asserted on /admin/fees; /admin/roles is now 403]", async () => {
    const bare = mkStaff("emptyrole", {});
    expect((await call("GET", "/admin/fees", bare.user)).status).toBe(200);
    expect((await call("GET", "/admin/roles", bare.user)).status).toBe(403);
  });
  it("CONTROL: an active administrator with an authorised role works (200 on a read, role resolved by ops/me)", async () => {
    const s = mkStaff("support", { manage_support: true });
    expect((await call("GET", "/admin/fees", s.user)).status).toBe(200);                               // DAY 28: was /admin/roles
    const rl = await call("GET", "/admin/roles", s.user); expect([rl.status, rl.body.error]).toEqual([403, "Missing permission: manage_admins"]);   // DAY 28: the intended Step 1 change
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
  it("INTENDED (constrained database): a role whose '*' value is the STRING \"false\" cannot be stored at all", (ctx) => {
    if (sql("select count(*) from pg_constraint where conname = 'admin_roles_wildcard_keys_boolean'") !== "1") ctx.skip("the constraint admin_roles_wildcard_keys_boolean is not installed on this database");
    let refused = ""; try { mkStaff("wcstring", { "*": "false" }); } catch (e: any) { refused = String(e.stderr ?? e.message); }
    expect(refused, "the database must refuse the malformed role").toMatch(/admin_roles_wildcard_keys_boolean/);
    expect(sql(`select count(*) from admin_roles where name = 'ZZ_TEST d25r wcstring ${tag}'`)).toBe("0");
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

// ===================================================================================================================================================================================================
// DAY 28 ADDITIONS (companion only; the original Day 25 file is untouched). These tests make sure a 403 is not mistaken for proof of a control: each one checks WHERE the refusal came from (the error code or message) and that the request
// reached the intended middleware or handler. They also verify, live, that the legacy routes cause no side effect, that MFA and the active-administrator check are intact, and that authorised administrators keep their access.
// ===================================================================================================================================================================================================
const jwtWith = (claims: Record<string, unknown>) => `x.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.y`;
const callH = async (method: string, url: string, user: string | undefined, extra: Record<string, string> = {}, body?: unknown) => {
  const r = await fetch(base + url, { method, headers: { "content-type": "application/json", ...(user ? { "x-user": user } : {}), ...extra }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, body: (await r.json().catch(() => ({}))) as Record<string, any> };
};

d("5. Day 28: the role-less rejection comes from requireAdmin itself, and role-bearing administrators still reach the handlers", () => {
  it("INTENDED: a role-less administrator is refused 403 with code ADMIN_ROLE_REQUIRED on every representative read AND write route (the refusal is requireAdmin's, not a later permission check)", async () => {
    const roleless = mkStaff("roleless28", null);
    for (const route of [...READ_ROUTES, "/admin/staff/members"]) {
      const r = await call("GET", route, roleless.user);
      expect([route, r.status, r.body.code]).toEqual([route, 403, "ADMIN_ROLE_REQUIRED"]);
    }
    for (const [method, route, body] of WRITE_ROUTES) {
      const r = await call(method, route, roleless.user, body);
      expect([method + " " + route, r.status, r.body.code]).toEqual([method + " " + route, 403, "ADMIN_ROLE_REQUIRED"]);
    }
  });
  it("CONTROL (proves the refusals above are not a broken setup): an administrator WITH a role but WITHOUT freeze_user is refused by the PERMISSION check (different reason, no ADMIN_ROLE_REQUIRED code), so the request reached the handler", async () => {
    const s = mkStaff("support28", { manage_support: true });
    const r = await call("POST", `/admin/users/${randomUUID()}/freeze`, s.user, { reason: "d28" });
    expect([r.status, r.body.error, r.body.code]).toEqual([403, "Missing permission: freeze_user", undefined]);
  });
  it("CONTROL: an administrator WITH freeze_user reaches the freeze handler (404 'User not found' for an unknown user; nothing is written)", async () => {
    const s = mkStaff("freezer28", { freeze_user: true });
    const before = sql("select count(*) from admin_actions");
    const r = await call("POST", `/admin/users/${randomUUID()}/freeze`, s.user, { reason: "d28 probe" });
    expect([r.status, r.body.error]).toEqual([404, "User not found"]);
    expect(sql("select count(*) from admin_actions")).toBe(before);
  });
  it("CONTROL: an ordinary role-bearing administrator keeps access to ungated reads (users list, fees, risk policies, ops/me with the resolved role name)", async () => {
    const s = mkStaff("reader28", { manage_support: true });
    for (const route of ["/admin/users", "/admin/fees", "/admin/risk-policies"]) expect([route, (await call("GET", route, s.user)).status]).toEqual([route, 200]);
    const me = await call("GET", "/admin/ops/me", s.user); expect([me.status, String(me.body.role).includes("ZZ_TEST d25r reader28")]).toEqual([200, true]);
  });
  it("EXISTING CHECKS INTACT: no credentials 401 'Authentication required'; an inactive administrator and a user with no admin row both 403 'Admin access required' (requireAdmin's active-admin check, not the role check)", async () => {
    const none = await call("GET", "/admin/fees"); expect([none.status, none.body.error]).toEqual([401, "Authentication required"]);
    const inactive = await call("GET", "/admin/fees", mkStaff("inactive28", { manage_support: true }, false).user); expect([inactive.status, inactive.body.error, inactive.body.code]).toEqual([403, "Admin access required", undefined]);
    const stranger = randomUUID(); sql(`insert into auth.users (id) values ('${stranger}')`);
    const s2 = await call("GET", "/admin/fees", stranger); expect([s2.status, s2.body.error, s2.body.code]).toEqual([403, "Admin access required", undefined]);
  });
  it("EXISTING CHECKS INTACT: MFA is still enforced by the real guard chain (ADMIN_REQUIRE_MFA=true): aal1 and no token are refused with mfaRequired; aal2 with a role passes; aal2 WITHOUT a role is refused for the role", async () => {
    const s = mkStaff("mfa28", { manage_support: true }); const rl = mkStaff("mfaroleless28", null);
    process.env.ADMIN_REQUIRE_MFA = "true";
    try {
      const a1 = await callH("GET", "/admin/fees", s.user, { authorization: `Bearer ${jwtWith({ aal: "aal1" })}` }); expect([a1.status, a1.body.mfaRequired]).toEqual([403, true]);
      const none = await callH("GET", "/admin/fees", s.user); expect([none.status, none.body.mfaRequired]).toEqual([403, true]);
      const a2 = await callH("GET", "/admin/fees", s.user, { authorization: `Bearer ${jwtWith({ aal: "aal2" })}` }); expect(a2.status).toBe(200);
      const a2r = await callH("GET", "/admin/fees", rl.user, { authorization: `Bearer ${jwtWith({ aal: "aal2" })}` }); expect([a2r.status, a2r.body.code]).toEqual([403, "ADMIN_ROLE_REQUIRED"]);
    } finally { process.env.ADMIN_REQUIRE_MFA = "false"; }
  });
  it("NOT PRODUCIBLE LIVE (covered by the isolated tests): a missing or unreadable role cannot be created here: a role held by an administrator cannot be deleted (foreign key), and a dangling role_id cannot be inserted", () => {
    const s = mkStaff("held28", { manage_support: true });
    expect(() => sql(`delete from admin_roles where id = '${s.role}'`)).toThrow(/foreign key|violates/i);
    expect(() => sql(`insert into admin_users (org_id, user_id, role_id, is_active) values ('${ORG}', '${randomUUID()}', '${randomUUID()}', true)`)).toThrow(/foreign key|violates/i);
  });
});

d("6. Day 28: GET /admin/roles needs manage_admins (the second intended Step 1 change)", () => {
  it("INTENDED: an administrator with an ordinary role, and one whose role holds no permissions, get 403 'Missing permission: manage_admins' (the permission check's own message) and no role listing", async () => {
    for (const [label, perms] of [["support", { manage_support: true }], ["emptyrole", {}]] as Array<[string, Record<string, unknown>]>) {
      const s = mkStaff(`${label}28r`, perms);
      const r = await call("GET", "/admin/roles", s.user);
      expect([label, r.status, r.body.error, r.body.roles, r.body.code]).toEqual([label, 403, "Missing permission: manage_admins", undefined, undefined]);
    }
  });
  it("CONTROL: manage_admins and the owner wildcard still receive the listing (a roles array that includes the caller's own synthetic role)", async () => {
    const mgr = mkStaff("rolelist28mgr", { manage_admins: true });
    const a = await call("GET", "/admin/roles", mgr.user); expect(a.status).toBe(200); expect(Array.isArray(a.body.roles)).toBe(true);
    expect(a.body.roles.some((x: { id: string }) => x.id === mgr.role)).toBe(true);
    const owner = mkStaff("rolelist28owner", { "*": true });
    try { const b = await call("GET", "/admin/roles", owner.user); expect([b.status, Array.isArray(b.body.roles)]).toEqual([200, true]); } finally { deactivate(owner.row); }
  });
});

d("7. Day 28: the three legacy write routes stay disabled with NO side effects (live)", () => {
  it("each of POST /admin/roles, /admin/grant and /admin/revoke/:id answers 403 LEGACY_ADMIN_ROUTE_DISABLED for a wildcard owner, a manage_admins holder and an ordinary administrator; no RPC is made; the administrator tables, roles and both audit tables are unchanged", async () => {
    const owner = mkStaff("legacyowner28", { "*": true }); const mgr = mkStaff("legacymgr28", { manage_admins: true }); const low = mkStaff("legacylow28", { manage_support: true });
    const target = mkStaff("legacytarget28", { manage_support: true }); const grantee = randomUUID(); sql(`insert into auth.users (id) values ('${grantee}')`);
    const fingerprint = () => sql(`select (select md5(coalesce(string_agg(id::text || is_active::text || coalesce(role_id::text, ''), ',' order by id), '')) from admin_users) || '|' || (select md5(coalesce(string_agg(id::text || name || permissions::text, ',' order by id), '')) from admin_roles) || '|' || (select count(*) from admin_actions) || '|' || (select count(*) from audit_logs)`);
    const before = fingerprint(); const rpc = vi.spyOn(supabase, "rpc");
    try {
      for (const who of [owner, mgr, low]) {
        const calls: Array<[string, string, unknown]> = [["POST", "/admin/roles", { name: `ZZ_TEST d25r wc ${tag} d28`, permissions: { "*": true } }], ["POST", "/admin/grant", { userId: grantee, roleId: owner.role }], ["POST", `/admin/revoke/${target.row}`, { reason: "d28 legacy attempt" }]];
        for (const [method, url, body] of calls) { const r = await call(method, url, who.user, body); expect([url, r.status, r.body.code]).toEqual([url, 403, "LEGACY_ADMIN_ROUTE_DISABLED"]); }
      }
      expect(rpc).not.toHaveBeenCalled();
      expect(fingerprint()).toBe(before);
      expect(isActive(target.row)).toBe(true);
      expect(sql(`select count(*) from admin_users where user_id = '${grantee}'`)).toBe("0");
    } finally { rpc.mockRestore(); deactivate(owner.row); }
  });
});

// ===================================================================================================================================================================================================
// DAY 33 ADDITIONS (group 8): the role-write path, live. REAL: the staff router and its REAL update_role_permissions function on V; only authMiddleware is simulated (as in every group above).
// ===================================================================================================================================================================================================
d("8. role-write path: malformed wildcard values are refused with a clear 400 and nothing is written", () => {
  const writeCounts = () => sql(`select (select count(*) from audit_logs)||'/'||(select count(*) from admin_actions)||'/'||(select count(*) from admin_roles)||'/'||(select count(*) from admin_users)`);
  const roleXmin = (id: string) => sql(`select xmin::text from admin_roles where id = '${id}'`);
  const rolePerms = (id: string) => sql(`select permissions::text from admin_roles where id = '${id}'`);
  const mkRole = (label: string, perms: Record<string, unknown>) => sql(`insert into admin_roles (org_id, name, permissions) values ('${ORG}', 'ZZ_TEST d33 ${label} ${tag}', '${JSON.stringify(perms)}') returning id`).split("\n")[0];
  const put = (user: string, roleId: string, permissions: unknown) => call("PUT", `/admin/staff/roles/${roleId}/permissions`, user, { permissions, reason: "day33 role write path test" });
  beforeAll(() => { deactivateSyntheticOwners(); });

  it("an owner submitting any malformed '*' / 'all' value gets 400 INVALID_WILDCARD_VALUE and the role is unchanged", async () => {
    const owner = mkStaff("d33owner", { "*": true }); const role = mkRole("target", { manage_support: true }); const before = rolePerms(role); const xmin0 = roleXmin(role); const writes0 = writeCounts();
    try {
      const cases: Array<[string, Record<string, unknown>]> = [["string true", { "*": "true" }], ["string false", { "*": "false" }], ["number", { all: 1 }], ["zero", { "*": 0 }], ["null", { "*": null }], ["empty string", { all: "" }], ["array", { "*": [true] }], ["object", { all: { v: true } }]];
      for (const [label, p] of cases) {
        const r = await put(owner.user, role, p);
        expect([label, r.status, r.body.code], `${label}: ${JSON.stringify(r.body)}`).toEqual([label, 400, "INVALID_WILDCARD_VALUE"]);
        expect(rolePerms(role), `${label}: the role must be unchanged`).toBe(before);
        expect(writeCounts(), `${label}: a rejected request must write NOTHING (audit_logs/admin_actions/admin_roles/admin_users)`).toBe(writes0); expect(roleXmin(role), `${label}: the role row must not even be rewritten`).toBe(xmin0);
      }
    } finally { deactivate(owner.row); }
  });
  it("a NON-owner manager can no longer store an inert malformed value (Day 29 observation D17 closed)", async () => {
    const mgr = mkStaff("d33mgr", { manage_admins: true, manage_support: true }); const role = mkRole("target2", { manage_support: true }); const before = rolePerms(role); const xmin0 = roleXmin(role); const writes0 = writeCounts();
    try {
      const r = await put(mgr.user, role, { "*": "false", manage_support: true });
      expect([r.status, r.body.code]).toEqual([400, "INVALID_WILDCARD_VALUE"]); expect(rolePerms(role)).toBe(before); expect(writeCounts()).toBe(writes0); expect(roleXmin(role)).toBe(xmin0);
    } finally { deactivate(mgr.row); }
  });
  it("Boolean wildcard values and explicit permissions are still accepted; owner-only rules unchanged", async () => {
    const owner = mkStaff("d33owner2", { "*": true }); const mgr = mkStaff("d33mgr2", { manage_admins: true, manage_support: true });
    const role = mkRole("target3", { manage_support: true });
    try {
      let r = await put(owner.user, role, { "*": false, manage_support: true }); expect([r.status, r.body.outcome]).toEqual([200, "updated"]); expect(sql(`select permissions = '{"*": false, "manage_support": true}'::jsonb from admin_roles where id = '${role}'`)).toBe("t");
      r = await put(owner.user, role, { manage_support: true }); expect([r.status, r.body.outcome]).toEqual([200, "updated"]);
      r = await put(mgr.user, role, { "*": true });   // a non-owner still cannot write a real wildcard
      expect([r.status, r.body.outcome]).toEqual([403, "wildcard_database_owner_only"]);
      r = await put(mgr.user, role, { manage_support: true }); expect([r.status, r.body.outcome]).toEqual([200, "updated"]);
    } finally { deactivate(owner.row); deactivate(mgr.row); }
  });
});
