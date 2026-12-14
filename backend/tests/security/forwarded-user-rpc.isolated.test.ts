import { describe, it, expect, vi, beforeAll, afterAll, beforeEach, afterEach } from "vitest";
import express from "express";
import fs from "node:fs";
import path from "node:path";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { bearerToken, resolvePublishableKey, callAsSignedInUser } from "../../src/lib/forwardedUserRpc";
import pilotRouter from "../../src/routes/adminStaffIdentityPilot";

// ISOLATED (no network, no database). Day 36 / Stage 3.2a: what the backend SENDS when it forwards a signed-in administrator's token: the user's own token as the bearer, the PUBLISHABLE key as the api key, no actor / owner /
// permission argument, no fallback to the service-role client or key, no token in any log. What it does NOT prove: that the database derives the identity correctly (staff_identity_pilot.sql) or that PostgREST verifies the token
// (staff-identity-pilot.live.test.ts), or anything about hosted Supabase.
const URL_ = "http://127.0.0.1:54359"; const TOKEN = "tok.eyJzdWIiOiJ4In0.sig-User-Token-9f3a"; const PUB = "sb_publishable_localtestkey0123456789"; const SERVICE = "sb_secret_localservicekey0123456789";
const env = (over: Record<string, string | undefined> = {}): NodeJS.ProcessEnv => ({ SUPABASE_URL: URL_, SUPABASE_PUBLISHABLE_KEY: PUB, SUPABASE_SERVICE_ROLE_KEY: SERVICE, ...over } as NodeJS.ProcessEnv);
const req = (authorization?: string) => ({ headers: authorization === undefined ? {} : { authorization } }) as never;
type Captured = { url: string; method: string; headers: Record<string, string>; body: unknown };
const capture = (status: number, json: unknown) => { const calls: Captured[] = []; const f = vi.fn(async (input: unknown, init?: { method?: string; headers?: unknown; body?: unknown }) => { const h = new Headers(init?.headers as HeadersInit); calls.push({ url: String(input), method: String(init?.method ?? "GET"), headers: Object.fromEntries(h.entries()), body: init?.body ? JSON.parse(String(init.body)) : undefined }); return new Response(JSON.stringify(json), { status, headers: { "content-type": "application/json" } }); }); return { f: f as unknown as typeof fetch, calls }; };
const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");

describe("bearerToken", () => {
  it.each([["Bearer abc.def.ghi", "abc.def.ghi"], ["bearer abc", "abc"], ["Bearer   abc  ", "abc"]])("%j -> %j", (h, want) => expect(bearerToken(req(h))).toBe(want));
  it.each([[undefined], [""], ["Bearer"], ["Bearer "], ["Basic abc"], ["abc"], ["Bearer a b"], ["Bearer a\nBearer b"]])("%j -> no token", (h) => expect(bearerToken(req(h as string | undefined))).toBeNull());
  it("the token is read from the Authorization header only, never from a body or query", () => expect(bearerToken({ headers: {}, body: { token: "x" }, query: { token: "y" } } as never)).toBeNull());
});

describe("resolvePublishableKey (fail closed; the secret key is never a substitute)", () => {
  it("accepts a publishable key", () => expect(resolvePublishableKey(env())).toEqual({ key: PUB }));
  it("accepts the legacy anon-role JWT as a public key (local stack)", () => { const anon = `h.${b64({ role: "anon" })}.s`; expect(resolvePublishableKey(env({ SUPABASE_PUBLISHABLE_KEY: anon }))).toEqual({ key: anon }); });
  it.each([["unset", undefined], ["empty", ""], ["blank", "   "]])("%s -> missing", (_l, v) => expect(resolvePublishableKey(env({ SUPABASE_PUBLISHABLE_KEY: v }))).toEqual({ error: "missing" }));
  it("a missing publishable key is NOT replaced by SUPABASE_ANON_KEY or the secret key", () => expect(resolvePublishableKey(env({ SUPABASE_PUBLISHABLE_KEY: undefined, SUPABASE_ANON_KEY: "legacy", SUPABASE_SERVICE_ROLE_KEY: SERVICE }))).toEqual({ error: "missing" }));
  it.each([["an sb_secret_ key", SERVICE], ["a key equal to the service-role key", "some-other-format-key"], ["a JWT whose role is service_role", `h.${b64({ role: "service_role" })}.s`]])("refuses %s", (_l, k) => expect(resolvePublishableKey(env({ SUPABASE_PUBLISHABLE_KEY: k, SUPABASE_SERVICE_ROLE_KEY: k === "some-other-format-key" ? "some-other-format-key" : SERVICE }))).toEqual({ error: "looks_like_secret" }));
});

describe("callAsSignedInUser: what is sent", () => {
  it("forwards the user's own token as the bearer and the publishable key as the api key, to the rpc endpoint, with exactly the given arguments", async () => {
    const { f, calls } = capture(200, { outcome: "revoked" });
    const r = await callAsSignedInUser(req(`Bearer ${TOKEN}`), "staff_revoke_member", { p_admin_user_id: "7d1c1f3e-6d0a-4c53-9a4b-0a1b2c3d4e5f", p_reason: "pilot test reason" }, { env: env(), fetch: f });
    expect(r).toEqual({ ok: true, data: { outcome: "revoked" } });
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(`${URL_}/rest/v1/rpc/staff_revoke_member`); expect(calls[0].method).toBe("POST");
    expect(calls[0].headers.authorization).toBe(`Bearer ${TOKEN}`);
    expect(calls[0].headers.apikey).toBe(PUB);
    expect(Object.values(calls[0].headers).join("|")).not.toContain(SERVICE);
    expect(calls[0].body).toEqual({ p_admin_user_id: "7d1c1f3e-6d0a-4c53-9a4b-0a1b2c3d4e5f", p_reason: "pilot test reason" });
    expect(Object.keys(calls[0].body as object).some((k) => /actor|owner|founder|permission/i.test(k))).toBe(false);
  });
  it("staff_whoami is called with no arguments at all", async () => {
    const { f, calls } = capture(200, { user_id: "x" });
    await callAsSignedInUser(req(`Bearer ${TOKEN}`), "staff_whoami", {}, { env: env(), fetch: f });
    expect(calls[0].body).toEqual({});
  });
});

describe("callAsSignedInUser: fail closed, no fallback, nothing sent", () => {
  it("no token -> 401 and NOTHING is sent", async () => { const { f, calls } = capture(200, {}); const r = await callAsSignedInUser(req(), "staff_whoami", {}, { env: env(), fetch: f }); expect(r).toMatchObject({ ok: false, kind: "no_token", httpStatus: 401 }); expect(calls).toHaveLength(0); });
  it("publishable key missing -> 503 configuration error and NOTHING is sent (no fallback to the secret key)", async () => { const { f, calls } = capture(200, {}); const r = await callAsSignedInUser(req(`Bearer ${TOKEN}`), "staff_whoami", {}, { env: env({ SUPABASE_PUBLISHABLE_KEY: undefined }), fetch: f }); expect(r).toMatchObject({ ok: false, kind: "not_configured", httpStatus: 503, code: "STAFF_IDENTITY_NOT_CONFIGURED" }); expect(calls).toHaveLength(0); });
  it("publishable key equal to the secret key -> refused, nothing sent", async () => { const { f, calls } = capture(200, {}); const r = await callAsSignedInUser(req(`Bearer ${TOKEN}`), "staff_whoami", {}, { env: env({ SUPABASE_PUBLISHABLE_KEY: SERVICE }), fetch: f }); expect(r).toMatchObject({ ok: false, kind: "not_configured" }); expect(calls).toHaveLength(0); });
  it("missing SUPABASE_URL -> 503, nothing sent", async () => { const { f, calls } = capture(200, {}); const r = await callAsSignedInUser(req(`Bearer ${TOKEN}`), "staff_whoami", {}, { env: env({ SUPABASE_URL: undefined }), fetch: f }); expect(r).toMatchObject({ ok: false, kind: "not_configured" }); expect(calls).toHaveLength(0); });
  it.each([
    ["42501 from the database (not a verified active administrator / not permitted)", 403, { code: "42501", message: "staff identity not established", details: "not_active_administrator" }, { kind: "refused", httpStatus: 403, code: "STAFF_IDENTITY_REFUSED" }],
    ["PGRST301 (PostgREST rejected the token)", 401, { code: "PGRST301", message: "JWSError JWSInvalidSignature" }, { kind: "token_rejected", httpStatus: 401, code: "STAFF_IDENTITY_TOKEN_REJECTED" }],
    ["PGRST303 (JWT claims validation failed: an EXPIRED token) — Day 47", 401, { code: "PGRST303", message: "JWT expired" }, { kind: "token_rejected", httpStatus: 401, code: "STAFF_IDENTITY_TOKEN_REJECTED" }],
    ["PGRST302 (no usable credential)", 401, { code: "PGRST302", message: "Anonymous access is disabled" }, { kind: "token_rejected", httpStatus: 401, code: "STAFF_IDENTITY_TOKEN_REJECTED" }],
    ["a bare gateway 401 with no PostgREST code", 401, { message: "Invalid JWT" }, { kind: "token_rejected", httpStatus: 401, code: "STAFF_IDENTITY_TOKEN_REJECTED" }],
    ["a gateway 401 with a NUMERIC code", 401, { code: 401, msg: "Invalid JWT" }, { kind: "token_rejected", httpStatus: 401, code: "STAFF_IDENTITY_TOKEN_REJECTED" }],
    ["42501 answered with HTTP 401 stays an AUTHORIZATION refusal (403), never 'unauthenticated'", 401, { code: "42501", message: "permission denied for function staff_accept_invitation" }, { kind: "refused", httpStatus: 403, code: "STAFF_IDENTITY_REFUSED" }],
    ["a 403 without a code is NOT treated as an authentication failure", 403, { message: "forbidden" }, { kind: "error", httpStatus: 500, code: "STAFF_IDENTITY_UNAVAILABLE" }],
    ["any other database error", 500, { code: "XX000", message: "SECRET-DB-DETAIL" }, { kind: "error", httpStatus: 500, code: "STAFF_IDENTITY_UNAVAILABLE" }],
    ["a 404 (function missing)", 404, { code: "PGRST202", message: "SECRET-DB-DETAIL" }, { kind: "error", httpStatus: 500, code: "STAFF_IDENTITY_UNAVAILABLE" }],
  ])("%s", async (_l, status, body, want) => {
    const { f } = capture(status, body); const r = await callAsSignedInUser(req(`Bearer ${TOKEN}`), "staff_whoami", {}, { env: env(), fetch: f });
    expect(r).toMatchObject({ ok: false, ...want }); expect(JSON.stringify(r)).not.toContain("SECRET-DB-DETAIL"); expect(JSON.stringify(r)).not.toContain("not_active_administrator");
  });
  it("a transport failure fails closed (500), it does not retry as another identity", async () => {
    const calls: string[] = []; const f = vi.fn(async (input: unknown) => { calls.push(String(input)); throw new TypeError("fetch failed"); }) as unknown as typeof fetch;
    const r = await callAsSignedInUser(req(`Bearer ${TOKEN}`), "staff_whoami", {}, { env: env(), fetch: f });
    expect(r).toMatchObject({ ok: false, kind: "error", httpStatus: 500 }); expect(calls.length).toBeLessThanOrEqual(3);   // supabase-js may retry the SAME request; none carries another identity
  });
});

describe("no token or key is ever logged", () => {
  const sinks: string[] = []; const spies: Array<ReturnType<typeof vi.spyOn>> = [];
  beforeEach(() => { sinks.length = 0; for (const m of ["log", "info", "warn", "error", "debug"] as const) spies.push(vi.spyOn(console, m).mockImplementation((...a: unknown[]) => { sinks.push(a.map(String).join(" ")); })); spies.push(vi.spyOn(process.stdout, "write").mockImplementation(((s: unknown) => { sinks.push(String(s)); return true; }) as never), vi.spyOn(process.stderr, "write").mockImplementation(((s: unknown) => { sinks.push(String(s)); return true; }) as never)); });
  afterEach(() => { spies.splice(0).forEach((s) => s.mockRestore()); });
  it("success, refusal, rejection, configuration failure and transport failure never print the token, the publishable key or the secret key", async () => {
    const bad = vi.fn(async () => { throw new Error("boom"); }) as unknown as typeof fetch;
    for (const [status, body] of [[200, {}], [403, { code: "42501" }], [401, { code: "PGRST301" }], [500, { code: "XX000", message: "x" }]] as const) { const { f } = capture(status, body); await callAsSignedInUser(req(`Bearer ${TOKEN}`), "staff_whoami", {}, { env: env(), fetch: f }); }
    await callAsSignedInUser(req(`Bearer ${TOKEN}`), "staff_whoami", {}, { env: env({ SUPABASE_PUBLISHABLE_KEY: undefined }), fetch: bad });
    await callAsSignedInUser(req(`Bearer ${TOKEN}`), "staff_whoami", {}, { env: env(), fetch: bad });
    const all = sinks.join("\n"); expect(all).not.toContain(TOKEN); expect(all).not.toContain("sig-User-Token-9f3a"); expect(all).not.toContain(SERVICE); expect(all).not.toContain("localtestkey0123456789");
  });
});

describe("source guards (no service-role client, no identity arguments)", () => {
  const read = (rel: string) => fs.readFileSync(path.join(__dirname, "..", "..", "src", rel), "utf8");
  it.each(["lib/forwardedUserRpc.ts", "routes/adminStaffIdentityPilot.ts"])("%s does not import or reference the shared service-role client", (f) => { const t = read(f); expect(t).not.toMatch(/from\s+["'](\.\.?\/)+(lib\/)?supabase["']/); expect(t).not.toMatch(/createAuthClient/); });
  it("the helper compares against the service key only to REFUSE it, and never passes it to createClient", () => { const t = read("lib/forwardedUserRpc.ts"); const uses = [...t.matchAll(/SERVICE_ROLE_KEY/g)].length; expect(uses).toBe(1); expect(t).toMatch(/createClient\(url, k\.key,/); });
  it("the pilot route sends no actor / owner / founder / permission argument and does not read req.userId or req.adminRole", () => { const t = read("routes/adminStaffIdentityPilot.ts"); expect(t).not.toMatch(/p_actor|actor_is_owner|actor_permissions|isOwner|req.userId|req.adminRole/); });
});

describe("pilot routes (real router, stubbed network)", () => {
  const realFetch = globalThis.fetch; let server: Server; let base = ""; let saved: NodeJS.ProcessEnv;
  beforeAll(async () => { const app = express(); app.use(express.json()); app.use("/pilot", pilotRouter); await new Promise<void>((r) => { server = app.listen(0, "127.0.0.1", () => r()); }); base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`; });
  afterAll(() => new Promise<void>((r) => server.close(() => r())));
  beforeEach(() => { saved = { ...process.env }; process.env.SUPABASE_URL = URL_; process.env.SUPABASE_PUBLISHABLE_KEY = PUB; process.env.SUPABASE_SERVICE_ROLE_KEY = SERVICE; });
  afterEach(() => { process.env = saved; vi.unstubAllGlobals(); });
  const ID = "7d1c1f3e-6d0a-4c53-9a4b-0a1b2c3d4e5f";
  const post = (body: unknown, auth: string | null = `Bearer ${TOKEN}`, id = ID) => realFetch(`${base}/pilot/members/${id}/revoke`, { method: "POST", headers: { "content-type": "application/json", ...(auth ? { authorization: auth } : {}) }, body: JSON.stringify(body) });
  it("no Authorization header -> 401 STAFF_IDENTITY_TOKEN_REQUIRED and no database call", async () => { const calls: string[] = []; vi.stubGlobal("fetch", vi.fn(async (u: unknown) => { calls.push(String(u)); return new Response("{}"); })); const r = await post({ reason: "a long enough reason" }, null); expect(r.status).toBe(401); expect((await r.json() as { code: string }).code).toBe("STAFF_IDENTITY_TOKEN_REQUIRED"); expect(calls).toHaveLength(0); });
  it("publishable key missing -> 503 STAFF_IDENTITY_NOT_CONFIGURED and no database call (no fallback)", async () => { delete process.env.SUPABASE_PUBLISHABLE_KEY; const calls: string[] = []; vi.stubGlobal("fetch", vi.fn(async (u: unknown) => { calls.push(String(u)); return new Response("{}"); })); const r = await post({ reason: "a long enough reason" }); expect(r.status).toBe(503); expect((await r.json() as { code: string }).code).toBe("STAFF_IDENTITY_NOT_CONFIGURED"); expect(calls).toHaveLength(0); });
  it("a malformed id is a 400 before any database call", async () => { const calls: string[] = []; vi.stubGlobal("fetch", vi.fn(async (u: unknown) => { calls.push(String(u)); return new Response("{}"); })); const r = await post({ reason: "a long enough reason" }, `Bearer ${TOKEN}`, "not-a-uuid"); expect(r.status).toBe(400); expect(calls).toHaveLength(0); });
  it("request-body fields that try to name an actor or authority are NOT forwarded: the RPC receives exactly p_admin_user_id and p_reason", async () => {
    const { f, calls } = capture(200, { outcome: "revoked", user_id: "u" }); vi.stubGlobal("fetch", f);
    const r = await post({ reason: "a long enough reason", actor: "attacker", p_actor: "attacker", p_actor_is_owner: true, isOwner: true, founder: true, permissions: { "*": true }, userId: "attacker", token: "attacker-token" });
    expect(r.status).toBe(200); expect(calls).toHaveLength(1);
    expect(calls[0].body).toEqual({ p_admin_user_id: ID, p_reason: "a long enough reason" });
    expect(calls[0].headers.authorization).toBe(`Bearer ${TOKEN}`); expect(calls[0].headers.apikey).toBe(PUB);
  });
  it.each([["revoked", 200], ["reason_required", 400], ["not_found", 404], ["self_revocation_forbidden", 403], ["already_revoked", 409], ["pilot_unsupported_target", 409]])("database outcome %s -> HTTP %i", async (outcome, status) => { vi.stubGlobal("fetch", capture(200, { outcome }).f); const r = await post({ reason: "a long enough reason" }); expect(r.status).toBe(status); });
  it("database refusal (42501) -> 403 with a generic message that carries no database detail", async () => { vi.stubGlobal("fetch", capture(403, { code: "42501", message: "staff identity not established", details: "not_active_administrator" }).f); const r = await post({ reason: "a long enough reason" }); const t = await r.text(); expect(r.status).toBe(403); expect(t).toContain("STAFF_IDENTITY_REFUSED"); expect(t).not.toContain("not_active_administrator"); });
  it("GET /me forwards the token and no arguments, and returns what the database derived", async () => { const { f, calls } = capture(200, { user_id: "u", role_name: "r" }); vi.stubGlobal("fetch", f); const r = await realFetch(`${base}/pilot/me`, { headers: { authorization: `Bearer ${TOKEN}` } }); expect(r.status).toBe(200); expect((await r.json() as { identity: { user_id: string } }).identity.user_id).toBe("u"); expect(calls[0].url).toBe(`${URL_}/rest/v1/rpc/staff_whoami`); expect(calls[0].body).toEqual({}); });
});
