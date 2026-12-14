import { describe, it, expect, vi, beforeAll, afterAll, afterEach } from "vitest";
import express from "express";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto, { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { testDb } from "../helpers/targetDb";

// DAY 48: LIVE, LOCAL DISPOSABLE DATABASE ONLY. The complete request-to-database path of the Day 47 JWT-bound invitation redemption:
//   test client -> REAL route (src/routes/staffActivation.ts) -> REAL forwarding helper (lib/forwardedUserRpc.ts) -> local PostgREST (which VERIFIES the token's signature and expiry with the local throwaway secret)
//   -> the REAL database functions staff_accept_invitation / staff_invitee / staff_accept_core (migrations 20261122090000 + 20261123090000) -> real tables, triggers and constraints.
// SIMULATED (and only this): the backend's own authMiddleware (the local stack has no Supabase Auth, so its getUser() call cannot run). Everything the database decides never depends on it.
// NOT PROVEN HERE: that hosted Supabase Auth issues these tokens, or anything about HOSTED PostgREST (claim delivery, exposed schemas, version). See the Day 48 report.
// Skips itself unless the Day 48 runner has applied BOTH migrations to the disposable database (FOUNDER_AUTHORITY_APPLIED=1) and the stack is local.
const LOCAL = /^http:\/\/127\.0\.0\.1/.test(process.env.SUPABASE_URL ?? "") && process.env.TWOPIN_LIVE === "1" && process.env.FOUNDER_AUTHORITY_APPLIED === "1";
const d = describe.skipIf(!LOCAL);
process.env.OTP_MOCK_MODE = "true"; process.env.APP_ENV = "development"; process.env.NODE_ENV = "test"; process.env.VFD_MOCK_MODE = "true"; process.env.RATE_LIMIT_DEV_BYPASS = "true"; process.env.ADMIN_REQUIRE_MFA = "false";

const bearerSub = (req: { headers: Record<string, string> }) => { try { const t = String(req.headers.authorization ?? "").replace(/^Bearer\s+/i, ""); return JSON.parse(Buffer.from(t.split(".")[1], "base64url").toString("utf8")).sub as string | undefined; } catch { return undefined; } };
vi.mock("../../src/middleware/auth", async (orig) => ({
  ...(await orig<typeof import("../../src/middleware/auth")>()),
  // SIMULATED authMiddleware: the backend identity is the x-user header when a test sets one (to prove the database IGNORES it), else the bearer's sub. A request with neither is 401, like the real middleware.
  authMiddleware: (req: { headers: Record<string, string>; userId?: string }, res: { status: (n: number) => { json: (b: unknown) => void } }, next: () => void) => {
    const u = req.headers["x-user"] ?? bearerSub(req); if (!u) { res.status(401).json({ error: "Authentication required" }); return; } req.userId = u; next();
  },
}));
import staffActivationRoutes from "../../src/routes/staffActivation";
import { supabase } from "../../src/lib/supabase";

const PSQL = path.join(os.homedir(), "chiuba-tools", "pgsql", "bin", "psql.exe");
const sql = (q: string): string => execFileSync(PSQL, ["-X", "-q", "-h", "127.0.0.1", "-p", "5432", "-U", "postgres", "-d", testDb(), "-v", "ON_ERROR_STOP=1", "-At", "-c", q], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).replace(/\r/g, "").trim();
const secret = (): string => fs.readFileSync(path.join(os.homedir(), "chiuba-tools", "rehearsal_jwt_secret.txt"), "utf8").trim();
const b64 = (o: unknown) => Buffer.from(typeof o === "string" ? o : JSON.stringify(o)).toString("base64url");
const now = () => Math.floor(Date.now() / 1000);
const tok = (claims: Record<string, unknown>, opts: { secret?: string; alg?: string } = {}) => { const h = b64({ alg: opts.alg ?? "HS256", typ: "JWT" }), p = b64(claims); return opts.alg === "none" ? `${h}.${p}.` : `${h}.${p}.${crypto.createHmac("sha256", opts.secret ?? secret()).update(`${h}.${p}`).digest("base64url")}`; };
const good = (sub: string, over: Record<string, unknown> = {}) => ({ sub, role: "authenticated", aal: "aal1", iss: "local", exp: now() + 3600, is_anonymous: false, ...over });
const sha = (s: string) => crypto.createHash("sha256").update(s).digest("hex");

const tag = randomUUID().slice(0, 8); let ORG = ""; let R_AUD = ""; let R_FOUNDER = ""; let R_OTHER_OWNER = ""; let server: Server; let base = ""; const made: string[] = [];
const RPC_URL = () => `${process.env.SUPABASE_URL}/rest/v1/rpc`;
const mkUser = (label: string, o: { email?: string; confirmed?: boolean; banned?: boolean; deleted?: boolean; customer?: boolean } = {}) => {
  const id = randomUUID(); const email = o.email ?? `${label}-${tag}-${id.slice(0, 6)}@d48.test`;
  sql(`insert into auth.users (id, email, email_confirmed_at${o.banned ? ", banned_until" : ""}${o.deleted ? ", deleted_at" : ""}) values ('${id}', '${email}', ${o.confirmed === false ? "null" : "now()"}${o.banned ? ", now() + interval '1 day'" : ""}${o.deleted ? ", now()" : ""})`);
  if (o.customer) { const ph = `+234803${String(Math.floor(Math.random() * 1e7)).padStart(7, "0")}`; sql(`insert into public.users (id, phone_number) values ('${id}', '${ph}'); insert into public.profiles (user_id, phone_number) values ('${id}', '${ph}')`); }
  return { id, email };
};
type Inv = { id: string; raw: string; hash: string };
const mkInv = (email: string, o: { role?: string; position?: string | null; pastDays?: number; status?: string } = {}): Inv => {
  const raw = `d48-${tag}-${crypto.randomBytes(24).toString("base64url")}`; const hash = sha(raw);
  const created = o.pastDays ? `now() - interval '${o.pastDays + 1} days'` : "now()"; const expires = o.pastDays ? `now() - interval '${o.pastDays} days'` : "now() + interval '72 hours'";
  const id = sql(`insert into staff_invitations (invited_email, role_id, position, token_hash, status, expires_at, created_at, invited_by) values ('${email}', '${o.role ?? R_AUD}', ${o.position ? `'${o.position}'` : "null"}, '${hash}', '${o.status ?? "pending"}', ${expires}, ${created}, '00000000-0000-4000-8000-00000000b007') returning id`).split("\n")[0];
  return { id, raw, hash };
};
const inv = (i: Inv) => sql(`select status from staff_invitations where id='${i.id}'`);
const adminRows = (user: string) => Number(sql(`select count(*) from admin_users where user_id='${user}'`));
const seat = (p: string) => sql(`select status||'|'||coalesce(admin_user_id::text,'')  from founder_positions where position='${p}'`);
const post = async (token: string | null, body: unknown, headers: Record<string, string> = {}) => { const r = await fetch(`${base}/staff-activation/accept`, { method: "POST", headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers }, body: JSON.stringify(body) }); const text = await r.text(); let json: Record<string, any> = {}; try { json = JSON.parse(text); } catch { /* keep text */ } return { status: r.status, body: json, text }; };
const redeem = (who: { id: string }, i: Inv, over: Record<string, unknown> = {}) => post(tok(good(who.id, over)), { token: i.raw });
const rpcDirect = async (token: string, fn: string, body: unknown) => { const r = await fetch(`${RPC_URL()}/${fn}`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}`, apikey: process.env.SUPABASE_PUBLISHABLE_KEY ?? "" }, body: JSON.stringify(body) }); return { status: r.status, body: (await r.json().catch(() => ({}))) as Record<string, any> }; };

let upstream: { url: string; headers: Record<string, string>; body: string | undefined }[] = []; const realFetch = globalThis.fetch;
const spyFetch = () => { upstream = []; vi.spyOn(globalThis, "fetch").mockImplementation(async (input: any, init?: any) => { const url = typeof input === "string" ? input : input.url ?? String(input); upstream.push({ url, headers: Object.fromEntries(new Headers(init?.headers ?? {}).entries()), body: typeof init?.body === "string" ? init.body : undefined }); return realFetch(input, init); }); };
const resetSeat = (p: string) => sql(`set session_replication_role = replica; update founder_positions set status='unassigned', admin_user_id=null, assigned_at=null where position='${p}'`);   // one session: triggers off, disposable database only

beforeAll(async () => {
  if (!LOCAL) return;
  expect(sql("select current_database()||'|'||inet_server_port()")).toBe(`${testDb()}|5432`);                        // the disposable database named by TEST_DB_NAME, or nothing runs
  expect(sql("select to_regprocedure('public.staff_accept_invitation(text)') is not null and to_regprocedure('public.staff_invitee()') is not null")).toBe("t");   // both migrations are installed here
  for (const k of Object.keys(process.env)) expect(`${k}=${process.env[k] ?? ""}`).not.toMatch(/supabase\.co|pjvspgmciblnmmulkena/i);   // no hosted address or project ref is anywhere in this process' environment
  sql("alter table auth.users add column if not exists banned_until timestamptz, add column if not exists deleted_at timestamptz");     // the local auth stub lacks Supabase Auth's disabled-account columns; the function reads them through to_jsonb(u)
  ORG = sql("select gen_random_uuid()");
  R_AUD = sql(`insert into admin_roles (org_id, name, permissions) values ('${ORG}', 'ZZ_TEST d48 auditor ${tag}', '{"view_audit_health": true}') returning id`).split("\n")[0];
  R_FOUNDER = sql(`insert into admin_roles (org_id, name, permissions) values ('${ORG}', 'founder_owner', '{"*": true}') returning id`).split("\n")[0];
  R_OTHER_OWNER = sql(`insert into admin_roles (org_id, name, permissions) values ('${ORG}', 'ZZ_TEST d48 other owner ${tag}', '{"*": true}') returning id`).split("\n")[0];
  sql("insert into founder_positions (position, status) values ('founder_1', 'unassigned'), ('founder_2', 'unassigned') on conflict (position) do nothing");
  // a DATABASE-SIDE witness of what PostgREST hands the database: the JWT claims and the real role (exists only in this disposable database; dropped in afterAll)
  sql("create or replace function public.zz_d48_claims() returns jsonb language sql stable as $$ select jsonb_build_object('claims', nullif(current_setting('request.jwt.claims', true), '')::jsonb, 'db_role', current_user) $$; grant execute on function public.zz_d48_claims() to anon, authenticated");
  sql("notify pgrst, 'reload schema'"); for (let k = 0; k < 20; k++) { const p = await fetch(`${RPC_URL()}/zz_d48_claims`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${tok(good(randomUUID()))}`, apikey: process.env.SUPABASE_PUBLISHABLE_KEY ?? "" }, body: "{}" }); if (p.status !== 404) break; await new Promise(r => setTimeout(r, 500)); }   // PostgREST caches its schema: make it see the helper
  const app = express(); app.use(express.json()); app.use("/staff-activation", staffActivationRoutes);
  await new Promise<void>((r) => { server = app.listen(0, "127.0.0.1", () => r()); }); base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}, 120_000);
afterAll(() => {
  if (!LOCAL) return; server?.close();
  for (const q of ["drop trigger if exists zz_d48_fail_audit on public.audit_logs", "drop trigger if exists zz_d48_fail_actions on public.admin_actions", "drop function if exists public.zz_d48_fail()", "drop function if exists public.zz_d48_claims()"]) { try { sql(q); } catch { /* best effort */ } }
});
afterEach(() => { vi.restoreAllMocks(); });

d("0. the database receives the verified identity from PostgREST (claim delivery, proven locally)", () => {
  it("a signed-in token: PostgREST verifies it, sets the real role and hands the claims to the database", async () => {
    const u = mkUser("claims"); const r = await rpcDirect(tok(good(u.id, { aal: "aal2", email: u.email })), "zz_d48_claims", {});
    expect(r.status, JSON.stringify(r.body)).toBe(200); expect(r.body.db_role).toBe("authenticated"); expect(r.body.claims).toMatchObject({ sub: u.id, role: "authenticated", aal: "aal2", is_anonymous: false }); expect(typeof r.body.claims.exp).toBe("number");
  });
  it("the function takes ONE argument, the token hash: an extra user id / email argument is refused by the API layer, never accepted", async () => {
    expect(sql("select pg_get_function_identity_arguments('public.staff_accept_invitation(text)'::regprocedure)")).toBe("p_token_hash text");
    const victim = mkUser("v0"); const attacker = mkUser("a0"); const i = mkInv(victim.email);
    for (const extra of [{ p_user_id: victim.id }, { p_email: victim.email }, { p_actor: victim.id }, { user_id: victim.id }]) {
      const r = await rpcDirect(tok(good(attacker.id)), "staff_accept_invitation", { p_token_hash: i.hash, ...extra }); expect(r.status, JSON.stringify(extra)).toBeGreaterThanOrEqual(400); expect(r.body.outcome).toBeUndefined();
    }
    expect(inv(i)).toBe("pending");
  });
});

d("1. authentication: only a verified token reaches the database", () => {
  it("a valid signed-in token: the database derives the actor from the verified subject and the redemption is attributed to it", async () => {
    const u = mkUser("ok1"); const i = mkInv(u.email); spyFetch();
    const spyRpc = vi.spyOn(supabase, "rpc"); const spyAdmin = vi.spyOn(supabase.auth.admin, "getUserById");
    const bearer = tok(good(u.id)); const r = await post(bearer, { token: i.raw });
    expect([r.status, r.body.success, r.body.outcome]).toEqual([200, true, "accepted"]);
    // what the route sent: exactly one call to the identity-bound function, the caller's own bearer, only the hash, never the service key
    const calls = upstream.filter(c => c.url.includes("/rest/v1/rpc/staff_accept_invitation")); expect(calls).toHaveLength(1);
    expect(calls[0].headers.authorization).toBe(`Bearer ${bearer}`); expect(JSON.parse(calls[0].body!)).toEqual({ p_token_hash: i.hash }); expect(calls[0].headers.apikey).toBe(process.env.SUPABASE_PUBLISHABLE_KEY);
    expect(calls[0].headers.apikey).not.toBe(process.env.SUPABASE_SERVICE_ROLE_KEY); expect(calls[0].headers.authorization).not.toContain(process.env.SUPABASE_SERVICE_ROLE_KEY!);
    expect(upstream.some(c => /accept_staff_invitation/.test(c.url) || c.url.includes("/auth/v1/admin/"))).toBe(false);   // no legacy function, no admin-API email lookup
    expect(spyRpc.mock.calls.map(c => c[0])).not.toContain("accept_staff_invitation"); expect(spyAdmin).not.toHaveBeenCalled();
    // what the database recorded: the subject is the actor, the invitation is consumed, the administrator is active with the invited role
    expect(inv(i)).toBe("accepted"); expect(sql(`select role_id||'|'||is_active from admin_users where user_id='${u.id}'`)).toBe(`${R_AUD}|true`);
    expect(sql(`select actor_type||'|'||actor_id||'|'||outcome from audit_logs where action='staff_invitation_accepted' and actor_id='${u.id}'`)).toBe(`staff|${u.id}|succeeded`);
    expect(sql(`select actor_id from admin_actions where action_type='accept_staff_invitation' and target_entity_id = (select id from admin_users where user_id='${u.id}')`)).toBe(u.id);
    expect(r.text).not.toContain(i.raw); expect(r.text).not.toContain(i.hash); expect(r.text).not.toContain(bearer);
  });
  it("no bearer: 401, nothing reaches the database (the backend's own guard, and the forwarding helper when only a backend identity is present)", async () => {
    const u = mkUser("nb"); const i = mkInv(u.email); spyFetch();
    const a = await post(null, { token: i.raw }); expect(a.status).toBe(401);
    const b = await post(null, { token: i.raw }, { "x-user": u.id }); expect([b.status, b.body.code]).toEqual([401, "STAFF_IDENTITY_TOKEN_REQUIRED"]);      // the helper refuses even if the backend believed a user id
    expect(upstream.filter(c => c.url.includes("/rpc/"))).toHaveLength(0); expect(inv(i)).toBe("pending"); expect(adminRows(u.id)).toBe(0);
  });
  const refused: [string, (u: string) => string, number, string][] = [
    ["expired token (PostgREST answers PGRST303)", u => tok(good(u, { exp: now() - 120 })), 401, "STAFF_IDENTITY_TOKEN_REJECTED"],
    ["wrong signature", u => tok(good(u), { secret: "not-the-secret-xxxxxxxxxxxxxxxxxxxxxxxxxxxx" }), 401, "STAFF_IDENTITY_TOKEN_REJECTED"],
    ["unsigned token (alg none)", u => tok(good(u), { alg: "none" }), 401, "STAFF_IDENTITY_TOKEN_REJECTED"],
    ["payload swapped after signing", u => { const [h, , s] = tok(good(randomUUID())).split("."); return `${h}.${b64(good(u))}.${s}`; }, 401, "STAFF_IDENTITY_TOKEN_REJECTED"],
    ["anonymous database role (a genuinely signed role=anon token): no execute right", u => tok(good(u, { role: "anon" })), 403, "STAFF_IDENTITY_REFUSED"],
    ["anonymous sign-in (authenticated role, is_anonymous=true): the database refuses the identity", u => tok(good(u, { is_anonymous: true })), 403, "STAFF_IDENTITY_REFUSED"],
    ["service-role-looking claim is not an invitee identity", u => tok(good(u, { role: "service_role" })), 403, "STAFF_IDENTITY_REFUSED"],
    ["no exp claim", u => { const c: Record<string, unknown> = good(u); delete c.exp; return tok(c); }, 403, "STAFF_IDENTITY_REFUSED"],
    ["no aal claim", u => { const c: Record<string, unknown> = good(u); delete c.aal; return tok(c); }, 403, "STAFF_IDENTITY_REFUSED"],
    ["subject is not a uuid", () => tok(good("not-a-uuid")), 403, "STAFF_IDENTITY_REFUSED"],
  ];
  for (const [label, make, status, code] of refused) it(`${label}: ${status} ${code}, even though the backend believes this is the invitee; the invitation is untouched`, async () => {
    const u = mkUser("rf"); const i = mkInv(u.email); const t = make(u.id);
    const r = await post(t, { token: i.raw }, { "x-user": u.id });       // the backend-side identity is the CORRECT invitee: if any fallback existed (service role / legacy function), this would be accepted
    expect([r.status, r.body.code]).toEqual([status, code]); expect(r.body.success).toBe(false);
    expect(r.text).not.toMatch(/PGRST|permission denied|42501|JWT|claims|secret/i); expect(r.text).not.toContain(i.raw);
    expect(inv(i)).toBe("pending"); expect(adminRows(u.id)).toBe(0);
  });
  it("exactly ONE upstream request per refused call: no retry, no second path", async () => {
    const u = mkUser("one"); const i = mkInv(u.email); spyFetch(); const r = await post(tok(good(u.id, { exp: now() - 120 })), { token: i.raw }, { "x-user": u.id });
    expect(r.status).toBe(401); expect(upstream.filter(c => c.url.includes("/rest/v1/rpc/"))).toHaveLength(1);
  });
  it("the JWT subject, not any parameter, decides who is redeeming: the victim's id, email and user id in the body, query and headers change nothing", async () => {
    const victim = mkUser("victim"); const attacker = mkUser("attacker"); const i = mkInv(victim.email);
    const r = await fetch(`${base}/staff-activation/accept?user_id=${victim.id}&email=${victim.email}`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${tok(good(attacker.id))}`, "x-user": victim.id, "x-user-id": victim.id }, body: JSON.stringify({ token: i.raw, userId: victim.id, user_id: victim.id, p_user_id: victim.id, email: victim.email, p_email: victim.email, actor: victim.id }) });
    const body = await r.json() as Record<string, any>; expect([r.status, body.outcome]).toEqual([403, "email_mismatch"]);
    expect(inv(i)).toBe("pending"); expect(adminRows(victim.id)).toBe(0); expect(adminRows(attacker.id)).toBe(0);
  });
});

d("2. invitation acceptance: every refusal is decided by the database, from the Auth row it reads itself", () => {
  const outcome = async (who: { id: string }, i: Inv) => { const r = await redeem(who, i); return { status: r.status, outcome: r.body.outcome, body: r.body, text: r.text }; };
  it("the wrong user's JWT cannot redeem another person's invitation (and the invitation stays usable by the right person)", async () => {
    const right = mkUser("right"); const wrong = mkUser("wrong"); const i = mkInv(right.email);
    expect(await outcome(wrong, i)).toMatchObject({ status: 403, outcome: "email_mismatch" }); expect(inv(i)).toBe("pending"); expect(adminRows(wrong.id)).toBe(0);
    expect(await outcome(right, i)).toMatchObject({ status: 200, outcome: "accepted" });
  });
  it("the Auth email must equal the invited email: an account whose email was changed after the invitation is refused", async () => {
    const u = mkUser("chg"); const i = mkInv(u.email); sql(`update auth.users set email = 'changed-${tag}@d48.test' where id = '${u.id}'`);
    expect(await outcome(u, i)).toMatchObject({ status: 403, outcome: "email_mismatch" }); expect(inv(i)).toBe("pending");
  });
  it("the e-mail comparison ignores case and surrounding spaces only", async () => {
    const u = mkUser("case", { email: `Mixed.Case-${tag}@D48.test` }); const i = mkInv(`  mixed.case-${tag}@d48.test `); expect(await outcome(u, i)).toMatchObject({ status: 200, outcome: "accepted" });
    const u2 = mkUser("sub"); const i2 = mkInv(`x${u2.email}`); expect((await outcome(u2, i2)).outcome).toBe("email_mismatch");
  });
  it("an account whose email is NOT confirmed is refused, with the legacy compatibility code", async () => {
    const u = mkUser("unc", { confirmed: false }); const i = mkInv(u.email); const r = await outcome(u, i);
    expect([r.status, r.outcome, r.body.code, r.body.success]).toEqual([403, "email_not_confirmed", "email_unconfirmed", false]); expect(inv(i)).toBe("pending"); expect(adminRows(u.id)).toBe(0);
  });
  it("a banned Auth account is refused", async () => { const u = mkUser("ban", { banned: true }); const i = mkInv(u.email); expect(await outcome(u, i)).toMatchObject({ status: 403, outcome: "auth_user_disabled" }); expect(inv(i)).toBe("pending"); expect(adminRows(u.id)).toBe(0); });
  it("a deleted Auth account is refused", async () => { const u = mkUser("del", { deleted: true }); const i = mkInv(u.email); expect(await outcome(u, i)).toMatchObject({ status: 403, outcome: "auth_user_disabled" }); expect(inv(i)).toBe("pending"); expect(adminRows(u.id)).toBe(0); });
  it("a subject that has NO Auth account at all is refused (a valid signature is not an account)", async () => {
    const ghost = { id: randomUUID() }; const i = mkInv(`ghost-${tag}@d48.test`); expect(await outcome(ghost, i)).toMatchObject({ status: 403, outcome: "auth_user_not_found" }); expect(adminRows(ghost.id)).toBe(0);
  });
  it("a customer identity (wallet/profile account) is refused: staff and customer identities stay separate", async () => {
    const c = mkUser("cust", { customer: true }); const i = mkInv(c.email); expect(await outcome(c, i)).toMatchObject({ status: 403, outcome: "customer_identity" }); expect(inv(i)).toBe("pending"); expect(adminRows(c.id)).toBe(0);
  });
  it("an invalid token is refused (400) and writes nothing; a token that is the right length but unknown is the same", async () => {
    const u = mkUser("inv"); const r1 = await post(tok(good(u.id)), { token: "x".repeat(40) }); expect([r1.status, r1.body.outcome]).toEqual([400, "invalid"]);
    const r2 = await post(tok(good(u.id)), { token: "short" }); expect([r2.status, r2.body.code]).toEqual([400, "invalid"]);
    const r3 = await post(tok(good(u.id)), {}); expect(r3.status).toBe(400); expect(adminRows(u.id)).toBe(0);
  });
  it("an expired invitation is refused (410) and is marked expired", async () => { const u = mkUser("exp"); const i = mkInv(u.email, { pastDays: 1 }); expect(await outcome(u, i)).toMatchObject({ status: 410, outcome: "expired" }); expect(inv(i)).toBe("expired"); expect(adminRows(u.id)).toBe(0); });
  it("a revoked invitation is refused (410)", async () => { const u = mkUser("rev"); const i = mkInv(u.email, { status: "revoked" }); expect(await outcome(u, i)).toMatchObject({ status: 410, outcome: "revoked" }); expect(adminRows(u.id)).toBe(0); });
  it("an already-used invitation is refused (409), by its owner and by anyone else", async () => {
    const u = mkUser("once"); const i = mkInv(u.email); expect((await outcome(u, i)).outcome).toBe("accepted");
    expect(await outcome(u, i)).toMatchObject({ status: 409, outcome: "already_used" }); const o = mkUser("other"); expect(await outcome(o, i)).toMatchObject({ status: 409, outcome: "already_used" }); expect(adminRows(o.id)).toBe(0);
  });
  it("an invitation valid for more than 168 hours cannot even be created (the table check refuses it); the function re-checks the window for any older row", () => {
    const u = mkUser("long"); expect(() => sql(`insert into staff_invitations (invited_email, role_id, token_hash, status, expires_at, created_at, invited_by) values ('${u.email}', '${R_AUD}', '${sha("d48-long-" + tag)}', 'pending', now() + interval '400 hours', now(), '00000000-0000-4000-8000-00000000b007')`)).toThrow(/staff_invitations_expiry_window/);
  });
  it("a founder seat needs the exact founder_owner role: any other role with a seat is refused and the seat stays free", async () => {
    const u = mkUser("sr"); const i = mkInv(u.email, { role: R_OTHER_OWNER, position: "founder_2" }); expect(await outcome(u, i)).toMatchObject({ status: 403, outcome: "position_requires_founder_owner" });
    expect(seat("founder_2")).toBe("unassigned|"); expect(adminRows(u.id)).toBe(0);
  });
  it("the rate limit (10 per hour per user) answers 429 before anything is sent to the database", async () => {
    const u = mkUser("rate"); spyFetch(); let last = 0; for (let k = 0; k < 11; k++) last = (await post(tok(good(u.id)), { token: "y".repeat(30) })).status;
    expect(last).toBe(429); expect(upstream.filter(c => c.url.includes("/rest/v1/rpc/staff_accept_invitation"))).toHaveLength(10);
  });
});

d("3. concurrency: the database, not the application, is the referee", () => {
  it("six simultaneous redemptions of ONE invitation by the same invitee: exactly one acceptance, one administrator row, one audit row", async () => {
    const u = mkUser("cc1"); const i = mkInv(u.email); const rs = await Promise.all(Array.from({ length: 6 }, () => redeem(u, i)));
    const out = rs.map(r => r.body.outcome).sort(); expect(out.filter(o => o === "accepted")).toHaveLength(1); expect(out.filter(o => o === "already_used")).toHaveLength(5); expect(rs.filter(r => r.status === 200)).toHaveLength(1);
    expect(adminRows(u.id)).toBe(1); expect(sql(`select count(*) from audit_logs where action='staff_invitation_accepted' and actor_id='${u.id}'`)).toBe("1"); expect(sql(`select count(*) from admin_actions where action_type='accept_staff_invitation' and actor_id='${u.id}'`)).toBe("1");
  });
  it("simultaneous redemptions of ONE invitation by different people: only the invited person can win", async () => {
    const right = mkUser("cc2r"); const others = [mkUser("cc2a"), mkUser("cc2b"), mkUser("cc2c")]; const i = mkInv(right.email);
    const rs = await Promise.all([redeem(right, i), ...others.map(o => redeem(o, i))]); expect(rs.filter(r => r.body.outcome === "accepted")).toHaveLength(1); expect(rs[0].body.outcome).toBe("accepted");
    for (const o of others) expect(adminRows(o.id)).toBe(0); expect(adminRows(right.id)).toBe(1);
  });
  it("two different invitees claiming the SAME founder seat at once: exactly one gets it, the other is told the seat is taken, and the seat has one holder", async () => {
    const a = mkUser("seatA"); const b = mkUser("seatB"); const ia = mkInv(a.email, { role: R_FOUNDER, position: "founder_1" }); const ib = mkInv(b.email, { role: R_FOUNDER, position: "founder_1" });
    const rs = await Promise.all([redeem(a, ia), redeem(b, ib)]); const out = rs.map(r => r.body.outcome).sort(); expect(out).toEqual(["accepted", "position_taken"]);
    const winner = rs[0].body.outcome === "accepted" ? a : b; const loser = winner === a ? b : a; const [st, holder] = seat("founder_1").split("|"); expect(st).toBe("assigned"); expect(holder).toBe(sql(`select id from admin_users where user_id='${winner.id}'`));
    expect(adminRows(loser.id)).toBe(0); expect(inv(winner === a ? ib : ia)).toBe("pending");
    expect(sql("select count(*) from founder_positions where status='assigned' and position='founder_1'")).toBe("1");
  });
  it("one person redeeming two seat invitations at once ends with ONE seat (a person cannot hold both)", async () => {
    const x = mkUser("both"); const i1 = mkInv(x.email, { role: R_FOUNDER, position: "founder_2" }); const i2 = mkInv(x.email, { role: R_FOUNDER, position: "founder_2" });
    const rs = await Promise.all([redeem(x, i1), redeem(x, i2)]); expect(rs.map(r => r.body.outcome).filter(o => o === "accepted")).toHaveLength(1);
    expect(sql(`select count(*) from founder_positions where admin_user_id in (select id from admin_users where user_id='${x.id}')`)).toBe("1"); resetSeat("founder_2");
  });
});

d("4. the database is one atomic unit: a failed audit write leaves no partial activation", () => {
  const installFailure = (table: "audit_logs" | "admin_actions") => {
    const field = table === "audit_logs" ? "action" : "action_type"; const val = table === "audit_logs" ? "staff_invitation_accepted" : "accept_staff_invitation"; const name = table === "audit_logs" ? "zz_d48_fail_audit" : "zz_d48_fail_actions";
    sql(`create or replace function public.zz_d48_fail() returns trigger language plpgsql as $$ begin raise exception 'zz d48 simulated write outage on ${table}'; end $$`);
    sql(`create trigger ${name} before insert on public.${table} for each row when (new.${field} = '${val}') execute function public.zz_d48_fail()`); return name;
  };
  for (const table of ["audit_logs", "admin_actions"] as const) it(`a failure writing ${table} (the LAST writes of the function) rolls everything back: invitation still pending, no administrator, seat still free; and no database text reaches the caller`, async () => {
    const u = mkUser("atom"); const i = mkInv(u.email, { role: R_FOUNDER, position: "founder_2" }); const trig = installFailure(table);
    try {
      const r = await redeem(u, i); expect([r.status, r.body.success]).toEqual([500, false]); expect(r.text).not.toMatch(/zz d48|simulated|P0001|PGRST|permission|trigger/i);
      expect(inv(i)).toBe("pending"); expect(adminRows(u.id)).toBe(0); expect(seat("founder_2")).toBe("unassigned|"); expect(sql(`select count(*) from audit_logs where action='staff_invitation_accepted' and actor_id='${u.id}'`)).toBe("0");
    } finally { sql(`drop trigger if exists ${trig} on public.${table}`); }
    expect((await redeem(u, i)).body.outcome).toBe("accepted");           // once the outage is over the very same invitation still works: nothing was half-spent
    expect(seat("founder_2").startsWith("assigned|")).toBe(true);
    resetSeat("founder_2");        // reset the disposable seat for later tests
  });
});

d("5. API roles cannot reach the internal identity helpers; the legacy entry point stays service-role only", () => {
  const internal = ["staff_accept_core", "staff_invitee", "staff_actor_state", "founder_role_ok", "bootstrap_founder_invitation", "staff_bootstrap_actor_id", "guard_founder_positions", "guard_founder_admin_users", "guard_founder_admin_roles"];
  it("catalogue: anon and authenticated hold EXECUTE on none of the internal helpers, the legacy staff functions or the bootstrap; authenticated holds it on staff_accept_invitation only", () => {
    for (const fn of internal) for (const role of ["anon", "authenticated"]) expect(sql(`select bool_or(has_function_privilege('${role}', p.oid, 'EXECUTE')) from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = '${fn}'`), `${role} ${fn}`).toBe("f");
    for (const fn of ["accept_staff_invitation", "revoke_staff_access", "change_staff_role", "update_role_permissions"]) for (const role of ["anon", "authenticated"]) expect(sql(`select bool_or(has_function_privilege('${role}', p.oid, 'EXECUTE')) from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = '${fn}'`), `${role} ${fn}`).toBe("f");
    expect(sql("select (case when has_function_privilege('authenticated', 'public.staff_accept_invitation(text)'::regprocedure, 'EXECUTE') then 't' else 'f' end)||(case when has_function_privilege('anon', 'public.staff_accept_invitation(text)'::regprocedure, 'EXECUTE') then 't' else 'f' end)||(case when has_function_privilege('public', 'public.staff_accept_invitation(text)'::regprocedure, 'EXECUTE') then 't' else 'f' end)")).toBe("tff");
  });
  it("over the real API: a signed-in user and an anonymous caller are refused on every internal helper, and none of them executes", async () => {
    const u = mkUser("api"); const t = tok(good(u.id, { aal: "aal2" })); const anon = tok(good(u.id, { role: "anon" }));
    const calls: [string, unknown][] = [["staff_accept_core", { p_token_hash: "a".repeat(64), p_user_id: u.id, p_claimed_email: null }], ["staff_invitee", {}], ["staff_actor_state", { p_user_id: u.id }], ["founder_role_ok", { p_role_id: R_FOUNDER }], ["staff_bootstrap_actor_id", {}],
      ["bootstrap_founder_invitation", { p_invited_email: "x@d48.test", p_position: "founder_1", p_token_hash: "b".repeat(64), p_reason: "d48 probe, must be refused" }], ["accept_staff_invitation", { p_token_hash: "a".repeat(64), p_user_id: u.id, p_email: u.email }]];
    for (const [fn, body] of calls) for (const tk of [t, anon]) { const r = await rpcDirect(tk, fn, body); expect([401, 403, 404], `${fn}: ${r.status} ${JSON.stringify(r.body).slice(0, 120)}`).toContain(r.status); expect(r.body.outcome).toBeUndefined(); }
    expect(sql("select count(*) from staff_invitations where token_hash in ('" + "a".repeat(64) + "','" + "b".repeat(64) + "')")).toBe("0");
  });
  it("a legacy-function call with a caller-supplied user id is impossible from a user token, so the old trust-the-backend shortcut is closed even if code were to try it", async () => {
    const attacker = mkUser("leg"); const victim = mkUser("legv"); const i = mkInv(victim.email);
    const r = await rpcDirect(tok(good(attacker.id)), "accept_staff_invitation", { p_token_hash: i.hash, p_user_id: victim.id, p_email: victim.email }); expect(r.status).toBeGreaterThanOrEqual(401); expect(inv(i)).toBe("pending"); expect(adminRows(victim.id)).toBe(0);
  });
});
