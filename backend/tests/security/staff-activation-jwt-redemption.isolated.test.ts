import { describe, it, expect, vi, beforeAll, afterAll, beforeEach, afterEach } from "vitest";
import express from "express";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";

// ISOLATED (Day 47): no network, no database. The REAL /staff-activation router and the REAL forwardedUserRpc helper over (a) a stand-in for the service-role client that FAILS the test if it is ever used to redeem or look up a user,
// (b) a stubbed fetch that plays PostgREST, (c) recorders for logs and audit. PROVES backend behaviour: the caller's own bearer + the publishable key are forwarded; the only argument is SHA-256(token), computed once; no user id / email
// is sent; no service-role fallback; every outcome maps to the documented status; failures are generic; the raw token and its hash never appear in a response, log or audit record.
// DOES NOT PROVE: that the database derives identity correctly from the JWT (SQL suite + live rig, Day 45), that hosted PostgREST/Supabase deliver the claims (Day 46: UNVERIFIED), or the real authMiddleware (covered elsewhere).

const rec = vi.hoisted(() => ({
  serviceRoleUsed: [] as string[],
  logs: [] as unknown[],
  audits: [] as Array<Record<string, unknown>>,
  allowance: { allowed: true, retryAfterSeconds: 0 },
  allowanceKeys: [] as string[],
}));

vi.mock("../../src/lib/supabase", () => {
  const trap = (name: string) => (..._a: unknown[]) => { rec.serviceRoleUsed.push(name); throw new Error("the service-role client must not be used by the activation route"); };
  const supabase = { rpc: trap("rpc"), from: trap("from"), auth: { admin: { getUserById: trap("auth.admin.getUserById") }, getUser: trap("auth.getUser") } };
  return { supabase, createAuthClient: () => supabase };
});
vi.mock("../../src/middleware/auth", () => ({
  // stand-in for the real authMiddleware (covered by admin-step1-require-admin.isolated.test.ts): no bearer -> 401, otherwise the user id comes from a test header
  authMiddleware: (req: any, res: any, next: any) => { if (!req.headers.authorization) { res.status(401).json({ error: "Missing authorization token" }); return; } req.userId = String(req.headers["x-user"] ?? "11111111-1111-4111-8111-111111111111"); next(); },
}));
vi.mock("../../src/lib/attemptGuard", () => ({ consumeAllowance: async (key: string) => { rec.allowanceKeys.push(key); return rec.allowance; } }));
vi.mock("../../src/lib/audit", () => ({ recordAudit: async (a: Record<string, unknown>) => { rec.audits.push(a); return true; }, AuditUnavailableError: class AuditUnavailableError extends Error {} }));
vi.mock("../../src/lib/logger", () => {
  const sink = (...a: unknown[]) => { rec.logs.push(a); };
  const logger = { debug: sink, info: sink, warn: sink, error: sink, log: sink };
  return { logger, default: logger };
});

import staffActivationRoutes from "../../src/routes/staffActivation";

const TOKEN = "SECRET-invitation-token-AbCdEf0123456789_xyz";
const HASH = crypto.createHash("sha256").update(TOKEN).digest("hex");
const USER_JWT = "hdr.eyJzdWIiOiJ1In0.user-signature-9f3a";
const PUB = "sb_publishable_localtestkey0123456789";
const RPC_URL = "http://127.0.0.1:9/rest/v1/rpc/staff_accept_invitation";
const realFetch = globalThis.fetch;
type Seen = { url: string; headers: Record<string, string>; body: any };
let seen: Seen[] = []; let upstream: { status: number; json: unknown; throws?: boolean } = { status: 200, json: { outcome: "accepted" } };

let server: Server; let base = "";
beforeAll(async () => {
  const app = express(); app.use(express.json()); app.use("/staff-activation", staffActivationRoutes);
  await new Promise<void>((r) => { server = app.listen(0, "127.0.0.1", () => r()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => { await new Promise<void>((r) => server.close(() => r())); });
const savedPub = process.env.SUPABASE_PUBLISHABLE_KEY;
beforeEach(() => {
  seen = []; rec.serviceRoleUsed.length = 0; rec.logs.length = 0; rec.audits.length = 0; rec.allowanceKeys.length = 0; rec.allowance = { allowed: true, retryAfterSeconds: 0 };
  upstream = { status: 200, json: { outcome: "accepted" } }; process.env.SUPABASE_PUBLISHABLE_KEY = PUB;
  vi.stubGlobal("fetch", vi.fn(async (u: unknown, init?: any) => {
    const url = String(u); if (url.startsWith(base)) return realFetch(u as never, init);
    const h = new Headers(init?.headers); const headers: Record<string, string> = {}; h.forEach((v, k) => { headers[k] = v; });
    seen.push({ url, headers, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    if (upstream.throws) throw new TypeError("fetch failed: SECRET-NETWORK-DETAIL");
    return new Response(JSON.stringify(upstream.json), { status: upstream.status, headers: { "content-type": "application/json" } });
  }));
});
afterEach(() => { vi.unstubAllGlobals(); if (savedPub === undefined) delete process.env.SUPABASE_PUBLISHABLE_KEY; else process.env.SUPABASE_PUBLISHABLE_KEY = savedPub; });

const accept = async (body: unknown = { token: TOKEN }, headers: Record<string, string> = { authorization: `Bearer ${USER_JWT}` }) => {
  const r = await fetch(base + "/staff-activation/accept", { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
  const text = await r.text(); return { status: r.status, text, json: (() => { try { return JSON.parse(text); } catch { return {}; } })() as Record<string, any> };   // eslint-disable-line @typescript-eslint/no-explicit-any
};
const everything = () => JSON.stringify([rec.logs, rec.audits]);

describe("identity forwarding: what is sent to the database", () => {
  it("forwards the caller's OWN bearer unchanged, with the publishable key, to staff_accept_invitation, exactly once, with ONLY p_token_hash = sha256(token)", async () => {
    const r = await accept();
    expect(r.status, r.text).toBe(200); expect(r.json).toMatchObject({ success: true, outcome: "accepted" });
    expect(seen).toHaveLength(1);
    expect(seen[0].url).toBe(RPC_URL);
    expect(seen[0].headers.authorization).toBe(`Bearer ${USER_JWT}`);
    expect(seen[0].headers.apikey).toBe(PUB);
    expect(seen[0].body).toEqual({ p_token_hash: HASH });                                   // the ONLY argument; no user id, email, actor, owner flag or permission
    expect(Object.keys(seen[0].body)).toEqual(["p_token_hash"]);
  });
  it("the legacy function is never called and the service-role client is never touched (no admin-API email lookup, no rpc, no table read)", async () => {
    await accept();
    expect(rec.serviceRoleUsed).toEqual([]);
    expect(seen.map((s) => s.url).some((u) => /accept_staff_invitation/.test(u))).toBe(false);
  });
  it("a user id or email in the request body is IGNORED (identity comes from the JWT only)", async () => {
    await accept({ token: TOKEN, userId: "99999999-9999-4999-8999-999999999999", user_id: "x", email: "someone.else@example.test", p_user_id: "y", p_email: "z" });
    expect(seen[0].body).toEqual({ p_token_hash: HASH });
  });
  it("the token is hashed with SHA-256 (64 lowercase hex), and the hash is of the raw token", async () => {
    await accept(); expect(seen[0].body.p_token_hash).toMatch(/^[0-9a-f]{64}$/); expect(seen[0].body.p_token_hash).toBe(HASH);
  });
  it("rate limiting stays active and is keyed by the authenticated user", async () => {
    await accept(undefined, { authorization: `Bearer ${USER_JWT}`, "x-user": "22222222-2222-4222-8222-222222222222" });
    expect(rec.allowanceKeys).toEqual(["staff-activation:22222222-2222-4222-8222-222222222222"]);
    rec.allowance = { allowed: false, retryAfterSeconds: 120 }; seen = [];
    const r = await accept(); expect(r.status).toBe(429); expect(seen).toEqual([]);          // blocked BEFORE any database call
  });
  it("no bearer -> 401 from the authentication middleware and nothing is sent anywhere", async () => {
    const r = await accept({ token: TOKEN }, {}); expect(r.status).toBe(401); expect(seen).toEqual([]); expect(rec.serviceRoleUsed).toEqual([]);
  });
  it("a malformed token is refused (400) before any database call", async () => {
    for (const t of [undefined, 5, "", "short", "x".repeat(201)]) { const r = await accept({ token: t }); expect(r.status).toBe(400); expect(r.json.code).toBe("invalid"); }
    expect(seen).toEqual([]);
  });
});

describe("fail closed: configuration and no fallback", () => {
  it("publishable key missing -> 503 STAFF_IDENTITY_NOT_CONFIGURED, nothing is sent, and NO fallback to the service-role client or a legacy key", async () => {
    delete process.env.SUPABASE_PUBLISHABLE_KEY; process.env.SUPABASE_ANON_KEY = "legacy-anon-key-must-not-be-used";
    const r = await accept(); expect(r.status).toBe(503); expect(r.json).toMatchObject({ success: false, code: "STAFF_IDENTITY_NOT_CONFIGURED" });
    expect(seen).toEqual([]); expect(rec.serviceRoleUsed).toEqual([]);
  });
  it("a publishable key that is really the service-role key is refused (503), nothing sent", async () => {
    process.env.SUPABASE_PUBLISHABLE_KEY = "sb_secret_looks_like_a_service_key_0123456789";
    const r = await accept(); expect(r.status).toBe(503); expect(seen).toEqual([]);
  });
  it("after ANY failure there is no second attempt and no legacy call (exactly one upstream request, zero service-role use)", async () => {
    for (const [status, json, throws] of [[401, { code: "PGRST303", message: "JWT expired" }, false], [403, { code: "42501", message: "permission denied" }, false], [500, { code: "XX000", message: "boom" }, false], [200, {}, true]] as const) {
      seen = []; upstream = { status, json, throws }; await accept(); expect(seen).toHaveLength(1);
    }
    expect(rec.serviceRoleUsed).toEqual([]);
  });
});

describe("error mapping (authentication vs authorization vs infrastructure)", () => {
  const cases: Array<[string, number, unknown, boolean, number, string]> = [
    ["PGRST303 (expired JWT)", 401, { code: "PGRST303", message: "JWT expired" }, false, 401, "STAFF_IDENTITY_TOKEN_REJECTED"],
    ["PGRST301 (invalid JWT)", 401, { code: "PGRST301", message: "JWSError JWSInvalidSignature" }, false, 401, "STAFF_IDENTITY_TOKEN_REJECTED"],
    ["PGRST302 (no credential)", 401, { code: "PGRST302", message: "Anonymous access is disabled" }, false, 401, "STAFF_IDENTITY_TOKEN_REJECTED"],
    ["gateway 401 without a PostgREST code", 401, { message: "Invalid JWT" }, false, 401, "STAFF_IDENTITY_TOKEN_REJECTED"],
    ["database permission denial 42501 (identity not established / not permitted)", 403, { code: "42501", message: "invitee identity not established", details: "anonymous_session" }, false, 403, "STAFF_IDENTITY_REFUSED"],
    ["42501 even when PostgREST answers 401 for it (still an authorization refusal)", 401, { code: "42501", message: "permission denied for function staff_accept_invitation" }, false, 403, "STAFF_IDENTITY_REFUSED"],
    ["function missing (PGRST202)", 404, { code: "PGRST202", message: "SECRET-DB-DETAIL could not find the function" }, false, 500, "STAFF_IDENTITY_UNAVAILABLE"],
    ["database error", 500, { code: "XX000", message: "SECRET-DB-DETAIL relation x", details: "SECRET-DETAIL", hint: "SECRET-HINT" }, false, 500, "STAFF_IDENTITY_UNAVAILABLE"],
    ["network failure", 200, {}, true, 500, "STAFF_IDENTITY_UNAVAILABLE"],
  ];
  for (const [name, status, json, throws, want, code] of cases) {
    it(`${name} -> ${want} ${code}, generic message, no upstream text`, async () => {
      upstream = { status, json, throws }; const r = await accept();
      expect(r.status).toBe(want); expect(r.json.code).toBe(code); expect(r.json.success).toBe(false);
      expect(r.text).not.toMatch(/SECRET|PGRST|JWT|jws|relation|permission denied|42501|function|detail|hint/i);
      expect(r.text).not.toContain(TOKEN); expect(r.text).not.toContain(HASH);
    });
  }
  it("an unexpected success payload (no outcome) is a safe 500, never a pass-through", async () => {
    for (const j of [null, [], {}, { outcome: 5 }, "accepted"]) { upstream = { status: 200, json: j }; const r = await accept(); expect(r.status).toBe(500); expect(r.json.code).toBe("STAFF_ACTIVATION_UNAVAILABLE"); }
  });
});

describe("invitation outcomes keep the existing response contract", () => {
  const OUT: Array<[string, number]> = [["accepted", 200], ["invalid", 400], ["expired", 410], ["revoked", 410], ["already_used", 409], ["email_mismatch", 403], ["customer_identity", 403], ["position_taken", 409],
    ["auth_user_not_found", 403], ["email_not_confirmed", 403], ["auth_user_disabled", 403], ["position_requires_founder_owner", 403], ["already_seated", 409], ["invalid_expiry", 400]];
  for (const [outcome, status] of OUT) {
    it(`${outcome} -> ${status}`, async () => {
      upstream = { status: 200, json: { outcome, admin_user_id: outcome === "accepted" ? "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" : undefined } };
      const r = await accept();
      expect(r.status).toBe(status); expect(r.json.outcome).toBe(outcome); expect(r.json.success).toBe(outcome === "accepted");
      if (outcome === "accepted") expect(r.json.note).toMatch(/second factor/); else expect(r.json.error).toBe("This invitation cannot be used.");
    });
  }
  it("an outcome the route does not know is a 400 refusal (as before)", async () => { upstream = { status: 200, json: { outcome: "something_new" } }; const r = await accept(); expect([r.status, r.json.success]).toEqual([400, false]); });
  it("email_not_confirmed also carries the legacy code email_unconfirmed (frontend compatibility)", async () => { upstream = { status: 200, json: { outcome: "email_not_confirmed" } }; const r = await accept(); expect(r.json.code).toBe("email_unconfirmed"); });
  it("every refusal is audited with the outcome only (and acceptance is audited by the database function itself)", async () => {
    upstream = { status: 200, json: { outcome: "expired" } }; await accept();
    expect(rec.audits).toEqual([{ action: "staff_invitation_refused", outcome: "rejected", actorType: "customer", subjectUserId: "11111111-1111-4111-8111-111111111111", entityType: "staff_invitation", reason: "expired" }]);
    rec.audits.length = 0; upstream = { status: 200, json: { outcome: "accepted" } }; await accept(); expect(rec.audits).toEqual([]);
  });
});

describe("secrecy: the raw token and its hash never leave the request path", () => {
  it("neither appears in any response, log record or audit record, across success, refusal and failure", async () => {
    const scenarios: Array<[number, unknown, boolean]> = [[200, { outcome: "accepted" }, false], [200, { outcome: "invalid" }, false], [401, { code: "PGRST303", message: "JWT expired" }, false], [500, { code: "XX000", message: "x" }, false], [200, {}, true]];
    const bodies: string[] = [];
    for (const [status, json, throws] of scenarios) { upstream = { status, json, throws }; bodies.push((await accept()).text); }
    delete process.env.SUPABASE_PUBLISHABLE_KEY; bodies.push((await accept()).text);
    const all = everything() + bodies.join("|");
    expect(all).not.toContain(TOKEN); expect(all).not.toContain(HASH); expect(all).not.toContain(USER_JWT); expect(all).not.toContain(PUB);
  });
});

describe("static guarantees about the route source (alternate redemption paths)", () => {
  const src = fs.readFileSync(path.resolve(__dirname, "../../src/routes/staffActivation.ts"), "utf8").replace(/\/\/.*$/gm, "");
  it("does not import the service-role client and never names the legacy function or the admin-API user lookup", () => {
    expect(src).not.toMatch(/lib\/supabase/); expect(src).not.toMatch(/accept_staff_invitation/); expect(src).not.toMatch(/getUserById/); expect(src).not.toMatch(/\.rpc\(/); expect(src).not.toMatch(/createAuthClient|SERVICE_ROLE|SUPABASE_ANON_KEY/);
  });
  it("sends exactly one argument to the new function", () => { expect(src).toMatch(/callAsSignedInUser\(req, "staff_accept_invitation", \{ p_token_hash: sha256\(token\) \}\)/); expect((src.match(/callAsSignedInUser\(/g) ?? []).length).toBe(1); });
  it("the only route is POST /accept", () => { expect((src.match(/router\.(get|post|put|patch|delete)\(/g) ?? []).length).toBe(1); });
  it("the only remaining source callers of the legacy function are none (the database function is untouched and only reachable with the service role)", () => {
    const root = path.resolve(__dirname, "../../src"); const hits: string[] = [];
    const walk = (d: string) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (/\.tsx?$/.test(e.name) && /accept_staff_invitation/.test(fs.readFileSync(p, "utf8").replace(/\/\/.*$/gm, ""))) hits.push(path.relative(root, p)); } };
    walk(root); expect(hits).toEqual([]);
  });
});
