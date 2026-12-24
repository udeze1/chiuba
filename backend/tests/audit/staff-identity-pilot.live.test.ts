import { describe, it, expect, vi, beforeAll, afterAll } from "vitest";
import express from "express";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto, { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { testDb } from "../helpers/targetDb";

// LIVE, LOCAL DISPOSABLE DATABASE ONLY (Day 36 / Stage 3.2a). Requests go: test client -> REAL pilot router -> REAL forwarding helper -> local PostgREST (which VERIFIES each token's signature and expiry, with the local
// throwaway secret) -> REAL database functions. Only the backend's own authMiddleware is simulated in the "behind the admin guard" group (the local stack has no Supabase Auth); the database-level decisions never depend on it.
// It skips itself unless STAFF_IDENTITY_PILOT_APPLIED=1 (set by the Day 36 runner after migration 20261122090000 was applied to the DISPOSABLE database).
// NOT PROVEN HERE: that Supabase Auth issues these tokens, or anything about hosted PostgREST (see the Day 36 report, "blocked pending hosted verification").
const LOCAL = /^http:\/\/127\.0\.0\.1/.test(process.env.SUPABASE_URL ?? "") && process.env.TWOPIN_LIVE === "1" && process.env.STAFF_IDENTITY_PILOT_APPLIED === "1";
const d = describe.skipIf(!LOCAL);
process.env.OTP_MOCK_MODE = "true"; process.env.APP_ENV = "development"; process.env.NODE_ENV = "test"; process.env.VFD_MOCK_MODE = "true"; process.env.RATE_LIMIT_DEV_BYPASS = "true"; process.env.ADMIN_REQUIRE_MFA = "false";

const bearerSub = (req: { headers: Record<string, string> }) => { try { const t = String(req.headers.authorization ?? "").replace(/^Bearer\s+/i, ""); return JSON.parse(Buffer.from(t.split(".")[1], "base64url").toString("utf8")).sub as string | undefined; } catch { return undefined; } };
vi.mock("../../src/middleware/auth", async (orig) => ({
  ...(await orig<typeof import("../../src/middleware/auth")>()),
  // SIMULATED getUser: a bearer whose payload has a sub is "authenticated" for the BACKEND guard. PostgREST, not this, verifies signatures.
  authMiddleware: (req: { headers: Record<string, string>; userId?: string }, res: { status: (n: number) => { json: (b: unknown) => void } }, next: () => void) => { const s = bearerSub(req); if (!s) { res.status(401).json({ error: "Invalid or expired token" }); return; } req.userId = s; next(); },
}));
import { requireAdmin, authMiddleware } from "../../src/middleware/auth";
import pilotRouter from "../../src/routes/adminStaffIdentityPilot";

const PSQL = path.join(os.homedir(), "chiuba-tools", "pgsql", "bin", "psql.exe");
const sql = (q: string): string => execFileSync(PSQL, ["-X", "-q", "-h", "127.0.0.1", "-p", "5432", "-U", "postgres", "-d", testDb(), "-v", "ON_ERROR_STOP=1", "-At", "-c", q], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).replace(/\r/g, "").trim();
const secret = (): string => fs.readFileSync(path.join(os.homedir(), "chiuba-tools", "rehearsal_jwt_secret.txt"), "utf8").trim();
const b64 = (o: unknown) => Buffer.from(typeof o === "string" ? o : JSON.stringify(o)).toString("base64url");
const now = () => Math.floor(Date.now() / 1000);
/** A locally signed token. alg none / wrong secret / tampering are built explicitly below. */
const tok = (claims: Record<string, unknown>, opts: { secret?: string; alg?: string } = {}) => { const h = b64({ alg: opts.alg ?? "HS256", typ: "JWT" }), p = b64(claims); return opts.alg === "none" ? `${h}.${p}.` : `${h}.${p}.${crypto.createHmac("sha256", opts.secret ?? secret()).update(h + "." + p).digest("base64url")}`; };
const good = (sub: string, over: Record<string, unknown> = {}) => ({ sub, role: "authenticated", aal: "aal2", iss: "local", exp: now() + 3600, ...over });
const without = (o: Record<string, unknown>, k: string) => { const c = { ...o }; delete c[k]; return c; };

const tag = randomUUID().slice(0, 8); let ORG = ""; let server: Server; let guarded: Server; let base = ""; let gbase = "";
type Staff = { user: string; row: string }; const made: string[] = [];
const mkRole = (label: string, perms: Record<string, unknown>) => sql(`insert into admin_roles (org_id, name, permissions) values ('${ORG}', 'ZZ_TEST d36live ${label} ${tag}', '${JSON.stringify(perms)}') returning id`).split("\n")[0];
const mkStaff = (label: string, roleId: string | null, active = true): Staff => { const user = randomUUID(); const row = sql(`insert into admin_users (org_id, user_id, role_id, is_active) values ('${ORG}', '${user}', ${roleId ? `'${roleId}'` : "null"}, ${active}) returning id`).split("\n")[0]; made.push(row); return { user, row }; };
const isActive = (row: string) => sql(`select is_active from admin_users where id='${row}'`) === "t";
const counts = () => sql("select (select count(*) from audit_logs)||'/'||(select count(*) from admin_actions)||'/'||(select count(*) from admin_users where is_active)||'/'||(select count(*) from admin_roles)");
let R_MGR = "", R_ORD = "", R_OWN = ""; let MGR: Staff, ORD: Staff;
const call = async (b: string, method: string, url: string, token?: string | null, body?: unknown, headers: Record<string, string> = {}) => {
  const r = await fetch(b + url, { method, headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, body: (await r.json().catch(() => ({}))) as Record<string, any> };
};
const A = (m: string, u: string, t?: string | null, b?: unknown, h?: Record<string, string>) => call(base, m, u, t, b, h);
const G = (m: string, u: string, t?: string | null, b?: unknown) => call(gbase, m, u, t, b);
const REASON = "day36 live pilot test reason";

beforeAll(async () => {
  if (!LOCAL) return;
  expect(sql("select current_database()||'|'||inet_server_port()")).toBe(`${testDb()}|5432`);                       // disposable database named by TEST_DB_NAME (allow-listed), or nothing runs
  expect(sql("select to_regprocedure('public.staff_whoami()') is not null")).toBe("t");                            // the pilot migration is installed here
  expect(sql("select count(*) from pg_indexes where indexname = 'admin_users_one_active_per_user'")).toBe("1");
  ORG = sql("select gen_random_uuid()");
  R_MGR = mkRole("manager", { manage_admins: true, manage_support: true }); R_ORD = mkRole("ordinary", { manage_support: true }); R_OWN = mkRole("owner", { "*": true });
  MGR = mkStaff("mgr", R_MGR); ORD = mkStaff("ord", R_ORD);
  const a = express(); a.use(express.json()); a.use("/pilot", pilotRouter);                                                // DB-level decisions only: no backend guard in front
  const g = express(); g.use(express.json()); g.use("/guarded", authMiddleware, requireAdmin, pilotRouter);                // behind the real requireAdmin
  await new Promise<void>((r) => { server = a.listen(0, "127.0.0.1", () => r()); }); base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/pilot`;
  await new Promise<void>((r) => { guarded = g.listen(0, "127.0.0.1", () => r()); }); gbase = `http://127.0.0.1:${(guarded.address() as AddressInfo).port}/guarded`;
}, 120_000);
afterAll(() => { if (!LOCAL) return; server?.close(); guarded?.close(); for (const row of made) { try { sql(`update admin_users set is_active=false where id='${row}'`); } catch { /* best effort */ } } });

d("1. identity: the database trusts only a verified token", () => {
  it("a genuine administrator token (aal2): the database derives the identity", async () => {
    const r = await A("GET", "/me", tok(good(MGR.user)));
    expect(r.status).toBe(200); expect(r.body.identity).toMatchObject({ user_id: MGR.user, admin_user_id: MGR.row, role_name: `ZZ_TEST d36live manager ${tag}`, is_wildcard: false, derived_from: "verified_jwt_claims_and_database_rows" });
    expect(r.body.identity.permission_keys).toEqual(["manage_admins", "manage_support"]);
  });
  it("no token -> 401 and nothing reaches the database", async () => { const c = counts(); const r = await A("GET", "/me", null); expect([r.status, r.body.code]).toEqual([401, "STAFF_IDENTITY_TOKEN_REQUIRED"]); expect(counts()).toBe(c); });
  const refused: Array<[string, () => string, number, string]> = [
    ["forged: payload swapped to another administrator's sub, signature kept", () => { const [h, , s] = tok(good(MGR.user)).split("."); return `${h}.${b64(good(ORD.user))}.${s}`; }, 401, "STAFF_IDENTITY_TOKEN_REJECTED"],
    ["wrong signature (signed with a different secret)", () => tok(good(MGR.user), { secret: "not-the-secret-xxxxxxxxxxxxxxxxxxxxxxxxxxxx" }), 401, "STAFF_IDENTITY_TOKEN_REJECTED"],
    ["expired token", () => tok(good(MGR.user, { exp: now() - 120 })), 401, "STAFF_IDENTITY_TOKEN_REJECTED"],
    ["unsigned token (alg none)", () => tok(good(MGR.user), { alg: "none" }), 401, "STAFF_IDENTITY_TOKEN_REJECTED"],
    ["garbage token", () => "not.a.jwt", 401, "STAFF_IDENTITY_TOKEN_REJECTED"],
    ["aal1 (second factor not completed)", () => tok(good(MGR.user, { aal: "aal1" })), 403, "STAFF_IDENTITY_REFUSED"],
    ["aal claim missing", () => tok(without(good(MGR.user), "aal")), 403, "STAFF_IDENTITY_REFUSED"],
    ["sub missing", () => tok(without(good(MGR.user), "sub")), 403, "STAFF_IDENTITY_REFUSED"],
    ["sub empty", () => tok(good("")), 403, "STAFF_IDENTITY_REFUSED"],
    ["sub malformed", () => tok(good("not-a-uuid")), 403, "STAFF_IDENTITY_REFUSED"],
    ["wrong database role: token role service_role (signed with the real secret) carrying an administrator's sub", () => tok(good(MGR.user, { role: "service_role" })), 403, "STAFF_IDENTITY_REFUSED"],
    ["wrong database role: token role anon", () => tok(good(MGR.user, { role: "anon" })), 403, "STAFF_IDENTITY_REFUSED"],
    ["anonymous session (is_anonymous true)", () => tok(good(MGR.user, { is_anonymous: true })), 403, "STAFF_IDENTITY_REFUSED"],
  ];
  it.each(refused)("refused: %s", async (_l, make, status, code) => { const c = counts(); const r = await A("GET", "/me", make()); expect([r.status, r.body.code]).toEqual([status, code]); expect(counts()).toBe(c); });
  it("a refused token also cannot revoke anyone and writes nothing", async () => {
    const t = mkStaff("victim1", R_ORD); const c = counts();
    for (const bad of [tok(good(MGR.user, { aal: "aal1" })), tok(good(MGR.user), { secret: "not-the-secret-xxxxxxxxxxxxxxxxxxxxxxxxxxxx" }), tok(good(MGR.user, { exp: now() - 60 })), tok(good(MGR.user), { alg: "none" })]) {
      const r = await A("POST", `/members/${t.row}/revoke`, bad, { reason: REASON }); expect([401, 403]).toContain(r.status); expect(r.body.success).toBe(false);
    }
    expect(isActive(t.row)).toBe(true); expect(counts()).toBe(c);
  });
});

d("2. administrator eligibility is decided by the database", () => {
  it("an ordinary customer (valid signed-in token, no administrator row) is refused by the DATABASE", async () => { const r = await A("GET", "/me", tok(good(randomUUID()))); expect([r.status, r.body.code]).toEqual([403, "STAFF_IDENTITY_REFUSED"]); });
  it("an inactive administrator is refused", async () => { const s = mkStaff("inactive", R_MGR, false); expect((await A("GET", "/me", tok(good(s.user)))).status).toBe(403); });
  it("a role-less administrator is refused", async () => { const s = mkStaff("roleless", null); expect((await A("GET", "/me", tok(good(s.user)))).status).toBe(403); });
  it("an administrator revoked through the pilot is refused immediately afterwards", async () => {
    const t = mkStaff("revoked", R_ORD); expect((await A("GET", "/me", tok(good(t.user)))).status).toBe(200);
    expect((await A("POST", `/members/${t.row}/revoke`, tok(good(MGR.user)), { reason: REASON })).status).toBe(200);
    expect((await A("GET", "/me", tok(good(t.user)))).status).toBe(403);
  });
  it("a second ACTIVE administrator row for one user cannot even be created (unique index)", () => { expect(() => sql(`insert into admin_users (org_id, user_id, role_id, is_active) values ('${ORG}', '${MGR.user}', '${R_MGR}', true)`)).toThrow(/admin_users_one_active_per_user/); });
  it("behind the REAL backend guard: a valid administrator still works, and a customer or role-less administrator is stopped there as well", async () => {
    expect((await G("GET", "/me", tok(good(MGR.user)))).status).toBe(200);
    expect((await G("GET", "/me", tok(good(randomUUID())))).status).toBe(403);
    const rl = mkStaff("roleless2", null); const r = await G("GET", "/me", tok(good(rl.user))); expect([r.status, r.body.code]).toEqual([403, "ADMIN_ROLE_REQUIRED"]);
  });
});

d("3. authority and audit: the actor cannot be substituted", () => {
  it("an authorised administrator revokes an ordinary administrator; the audit actor is the AUTHENTICATED user", async () => {
    const t = mkStaff("target", R_ORD); const before = sql("select count(*) from audit_logs");
    const r = await A("POST", `/members/${t.row}/revoke`, tok(good(MGR.user)), { reason: REASON });
    expect([r.status, r.body.outcome, r.body.success]).toEqual([200, "revoked", true]); expect(isActive(t.row)).toBe(false);
    expect(sql(`select actor_id::text||'|'||actor_type||'|'||action||'|'||entity_id::text from audit_logs where entity_id='${t.row}' order by created_at desc limit 1`)).toBe(`${MGR.user}|staff|staff_access_revoked|${t.row}`);
    expect(sql(`select actor_id::text||'|'||action_type||'|'||(metadata->>'identity') from admin_actions where target_entity_id='${t.user}' order by created_at desc limit 1`)).toBe(`${MGR.user}|revoke_admin|database_derived_verified_jwt`);
    expect(Number(sql("select count(*) from audit_logs")) - Number(before)).toBe(1);
  });
  it("an administrator WITHOUT manage_admins is denied and nothing changes", async () => { const t = mkStaff("target2", R_ORD); const c = counts(); const r = await A("POST", `/members/${t.row}/revoke`, tok(good(ORD.user)), { reason: REASON }); expect([r.status, r.body.code]).toEqual([403, "STAFF_IDENTITY_REFUSED"]); expect(isActive(t.row)).toBe(true); expect(counts()).toBe(c); });
  it("the caller cannot substitute another actor or supply owner / founder / permission authority in the BODY, query or headers", async () => {
    const t = mkStaff("target3", R_ORD); const c = counts();
    const r = await A("POST", `/members/${t.row}/revoke?actor=${MGR.user}&p_actor=${MGR.user}&isOwner=true`, tok(good(ORD.user)), { reason: REASON, actor: MGR.user, p_actor: MGR.user, p_actor_is_owner: true, isOwner: true, founder: true, permissions: { "*": true, manage_admins: true }, userId: MGR.user },
      { "x-user": MGR.user, "x-user-id": MGR.user, "x-actor-id": MGR.user, "x-jwt-claims": JSON.stringify({ sub: MGR.user, aal: "aal2", role: "authenticated" }), "x-owner": "true" });
    expect([r.status, r.body.code]).toEqual([403, "STAFF_IDENTITY_REFUSED"]); expect(isActive(t.row)).toBe(true); expect(counts()).toBe(c);
  });
  it("injected claim headers cannot override the verified claims: the identity is still the token's subject", async () => {
    const r = await fetch(`${process.env.SUPABASE_URL}/rest/v1/rpc/staff_whoami`, { method: "POST", headers: { "content-type": "application/json", apikey: process.env.SUPABASE_PUBLISHABLE_KEY as string, authorization: `Bearer ${tok(good(ORD.user))}`, "x-jwt-claims": JSON.stringify({ sub: MGR.user, aal: "aal2", role: "authenticated" }), "request.jwt.claims": JSON.stringify({ sub: MGR.user }), "x-user-id": MGR.user }, body: "{}" });
    const b = await r.json() as { user_id?: string }; expect(r.status).toBe(200); expect(b.user_id).toBe(ORD.user);
  });
  it("the database function does not exist with an actor / owner / permission parameter (direct call through PostgREST, genuine administrator token)", async () => {
    const t = mkStaff("target4", R_ORD); const c = counts();
    for (const extra of [{ p_actor: MGR.user }, { p_actor_is_owner: true }, { p_actor_permissions: { "*": true } }]) {
      const r = await fetch(`${process.env.SUPABASE_URL}/rest/v1/rpc/staff_revoke_member`, { method: "POST", headers: { "content-type": "application/json", apikey: process.env.SUPABASE_PUBLISHABLE_KEY as string, authorization: `Bearer ${tok(good(MGR.user))}` }, body: JSON.stringify({ p_admin_user_id: t.row, p_reason: REASON, ...extra }) });
      expect([r.status, (await r.json() as { code?: string }).code]).toEqual([404, "PGRST202"]);
    }
    expect(isActive(t.row)).toBe(true); expect(counts()).toBe(c);
  });
  it("business rules still apply: short reason, self-revocation, unknown target, wildcard-role target", async () => {
    const own = mkStaff("wildcardtarget", R_OWN); const t = mkStaff("target5", R_ORD);
    expect((await A("POST", `/members/${t.row}/revoke`, tok(good(MGR.user)), { reason: "short" })).body.outcome).toBe("reason_required");
    const self = await A("POST", `/members/${MGR.row}/revoke`, tok(good(MGR.user)), { reason: REASON }); expect([self.status, self.body.outcome]).toEqual([403, "self_revocation_forbidden"]); expect(isActive(MGR.row)).toBe(true);
    expect((await A("POST", `/members/${randomUUID()}/revoke`, tok(good(MGR.user)), { reason: REASON })).body.outcome).toBe("not_found");
    const w = await A("POST", `/members/${own.row}/revoke`, tok(good(MGR.user)), { reason: REASON }); expect([w.status, w.body.outcome, w.body.reason_code]).toEqual([409, "pilot_unsupported_target", "wildcard_role"]); expect(isActive(own.row)).toBe(true);
    expect(isActive(t.row)).toBe(true);
  });
});

d("4. the service role cannot act as a person", () => {
  const SK = () => process.env.SUPABASE_SERVICE_ROLE_KEY as string;
  const direct = (fn: string, body: unknown, headers: Record<string, string> = {}) => fetch(`${process.env.SUPABASE_URL}/rest/v1/rpc/${fn}`, { method: "POST", headers: { "content-type": "application/json", apikey: SK(), authorization: `Bearer ${SK()}`, ...headers }, body: JSON.stringify(body) }).then(async (r) => ({ status: r.status, body: await r.json().catch(() => ({})) as Record<string, any> }));
  it("the service key alone is denied on both pilot functions and on the helper", async () => {
    const t = mkStaff("target6", R_ORD); const c = counts();
    for (const [fn, body] of [["staff_whoami", {}], ["staff_revoke_member", { p_admin_user_id: t.row, p_reason: REASON }], ["staff_actor", {}]] as const) { const r = await direct(fn, body); expect([r.status, r.body.code]).toEqual([403, "42501"]); expect(String(r.body.message)).toMatch(/permission denied/); }
    expect(isActive(t.row)).toBe(true); expect(counts()).toBe(c);
  });
  it("the service key plus injected claim headers is still denied", async () => { const t = mkStaff("target7", R_ORD); const r = await direct("staff_revoke_member", { p_admin_user_id: t.row, p_reason: REASON }, { "x-jwt-claims": JSON.stringify({ sub: MGR.user, aal: "aal2", role: "authenticated" }), "request.jwt.claims": JSON.stringify({ sub: MGR.user, aal: "aal2" }), "x-user-id": MGR.user }); expect([r.status, r.body.code]).toEqual([403, "42501"]); expect(isActive(t.row)).toBe(true); });
  it("a customer / ordinary token cannot call the helper directly", async () => { const r = await fetch(`${process.env.SUPABASE_URL}/rest/v1/rpc/staff_actor`, { method: "POST", headers: { "content-type": "application/json", apikey: process.env.SUPABASE_PUBLISHABLE_KEY as string, authorization: `Bearer ${tok(good(MGR.user))}` }, body: "{}" }); expect(r.status).toBe(403); });
});

d("5. configuration fails closed and nothing is logged", () => {
  it("publishable key missing -> 503 and no database write; the secret key is not used instead", async () => {
    const saved = process.env.SUPABASE_PUBLISHABLE_KEY; delete process.env.SUPABASE_PUBLISHABLE_KEY; const t = mkStaff("target8", R_ORD); const c = counts();
    try { const r = await A("POST", `/members/${t.row}/revoke`, tok(good(MGR.user)), { reason: REASON }); expect([r.status, r.body.code]).toEqual([503, "STAFF_IDENTITY_NOT_CONFIGURED"]); expect(isActive(t.row)).toBe(true); expect(counts()).toBe(c); } finally { process.env.SUPABASE_PUBLISHABLE_KEY = saved; }
  });
  it("publishable key set to the service-role key -> 503, no database write", async () => {
    const saved = process.env.SUPABASE_PUBLISHABLE_KEY; process.env.SUPABASE_PUBLISHABLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY; const t = mkStaff("target9", R_ORD); const c = counts();
    try { const r = await A("POST", `/members/${t.row}/revoke`, tok(good(MGR.user)), { reason: REASON }); expect(r.status).toBe(503); expect(isActive(t.row)).toBe(true); expect(counts()).toBe(c); } finally { process.env.SUPABASE_PUBLISHABLE_KEY = saved; }
  });
  it("no access token is printed by the helper or the route during refusals and failures", async () => {
    const out: string[] = []; const spies = [vi.spyOn(console, "log"), vi.spyOn(console, "info"), vi.spyOn(console, "warn"), vi.spyOn(console, "error"), vi.spyOn(process.stdout, "write"), vi.spyOn(process.stderr, "write")].map((s) => s.mockImplementation(((...a: unknown[]) => { out.push(a.map(String).join(" ")); return true; }) as never));
    const token = tok(good(MGR.user, { aal: "aal1" })); const saved = process.env.SUPABASE_PUBLISHABLE_KEY;
    try { await A("GET", "/me", token); delete process.env.SUPABASE_PUBLISHABLE_KEY; await A("GET", "/me", token); } finally { process.env.SUPABASE_PUBLISHABLE_KEY = saved; spies.forEach((s) => s.mockRestore()); }
    const all = out.join("\n"); expect(all).not.toContain(token); expect(all).not.toContain(token.split(".")[2]); expect(all).not.toContain(saved as string);
  });
});
