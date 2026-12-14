import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest";
import express from "express";
import fs from "node:fs";
import path from "node:path";
import type { Server } from "http";
import type { AddressInfo } from "net";

// ISOLATED (no network, no real database, no email): the REAL /auth/change-email and /auth/change-email/confirm handlers and the REAL lib/emailChange.ts, with a RECORDING database stand-in,
// a stand-in for the Auth REST endpoints, and a stand-in sign-in guard. Day 60 regression for the unverified-email-change flaw (the route used to mark ANY unused address confirmed via the Auth admin
// API with email_confirm: true). What this proves: no address is ever set or confirmed from the customer route without Auth verifying a code sent to the NEW address; an address belonging to another
// account is indistinguishable from a free one and nothing is sent; the customer's own token (not the service-role key) is what reaches Auth; failures are stable and carry no Auth text; the mock
// code cannot be used outside the triple-gated development mode. What it does NOT prove: Supabase Auth's real behaviour (email delivery, the project's secure-email-change setting, token lifetime)
// or anything on a phone. Those need a live check on Chiuba-dev.
process.env.NODE_ENV = "test"; delete process.env.OTP_MOCK_MODE; delete process.env.APP_ENV;

const st = vi.hoisted(() => ({
  currentEmail: "old@example.test" as string | null,
  takenBy: new Set<string>(),                 // addresses already used by ANOTHER account
  userUpdates: [] as Array<Record<string, unknown>>,
  adminWrites: [] as string[],
  authUser: { email: "old@example.test", email_confirmed_at: "2026-01-01T00:00:00Z", new_email: null as string | null },
  events: [] as Array<Record<string, unknown>>,
  authCalls: [] as Array<{ url: string; method: string; headers: Record<string, string>; body: Record<string, unknown> }>,
  authReply: { put: { status: 200, body: {} as Record<string, unknown> }, verify: { status: 200, body: {} as Record<string, unknown> } },
}));

vi.mock("../../src/lib/supabase", () => {
  const chain = (table: string) => {
    const s = { mode: "select", ilike: undefined as string | undefined };
    const b: Record<string, unknown> = {};
    for (const m of ["select", "eq", "neq", "limit", "order", "is", "in", "or", "gt", "lt"]) b[m] = () => b;
    b.ilike = (_c: string, v: string) => { s.ilike = v.replace(/\\/g, "").toLowerCase(); return b; };
    b.update = (v: Record<string, unknown>) => { s.mode = "update"; if (table === "users") st.userUpdates.push(v); return b; };
    const resolve = () => {
      if (table !== "users" || s.mode !== "select") return { data: null, error: null };
      if (s.ilike !== undefined) return { data: st.takenBy.has(s.ilike) ? { id: "other" } : null, error: null };
      return { data: st.currentEmail === null ? null : { email: st.currentEmail }, error: null };
    };
    b.maybeSingle = async () => resolve();
    b.single = b.maybeSingle;
    b.then = (res: (v: unknown) => unknown) => Promise.resolve(s.mode === "update" ? { error: null } : resolve()).then(res);
    return b;
  };
  const supabase = {
    from: (t: string) => chain(t),
    rpc: async () => ({ data: null, error: null }),
    auth: { admin: {
      getUserById: async () => ({ data: { user: st.authUser }, error: null }),
      updateUserById: async () => { st.adminWrites.push("updateUserById"); return { error: null }; },
      createUser: async () => { st.adminWrites.push("createUser"); return { error: null }; },
    } },
  };
  return { supabase, createAuthClient: () => ({ auth: {} }) };
});
vi.mock("../../src/middleware/auth", () => ({ authMiddleware: (req: { userId?: string }, _res: unknown, next: () => void) => { req.userId = "user-1"; next(); } }));
// E1 (9 December 2026): the stand-in now answers like the real emitEvent (an event WITH an id); the route checks that answer
vi.mock("../../src/lib/events", () => ({ emitEvent: async (e: Record<string, unknown>) => { st.events.push(e); return { id: "ev-" + st.events.length }; } }));
vi.mock("../../src/middleware/requirePinVerified", () => ({ requirePinVerified: (_q: unknown, _s: unknown, next: () => void) => next() }));   // the gate itself is tested elsewhere; its presence on both routes is guarded below
vi.mock("../../src/lib/emailChange", async (orig) => {
  const real = await orig<typeof import("../../src/lib/emailChange")>();
  const fakeFetch = (async (url: string, init: { method: string; headers: Record<string, string>; body: string }) => {
    st.authCalls.push({ url, method: init.method, headers: init.headers, body: JSON.parse(init.body) });
    const r = url.endsWith("/user") ? st.authReply.put : st.authReply.verify;
    return { status: r.status, json: async () => r.body };
  }) as unknown as typeof fetch;
  return {
    ...real,
    requestEmailChange: (t: string | null, e: string) => real.requestEmailChange(t, e, { fetch: fakeFetch }),
    verifyEmailChangeCode: (e: string, c: string) => real.verifyEmailChangeCode(e, c, { fetch: fakeFetch }),
  };
});

import authRouter from "../../src/routes/auth";
import { __resetAttemptGuardMemory } from "../../src/lib/attemptGuard";

let server: Server; let base = "";
beforeAll(async () => { const app = express(); app.use(express.json()); app.use("/auth", authRouter); await new Promise<void>(r => { server = app.listen(0, "127.0.0.1", () => r()); }); base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`; });
afterAll(() => new Promise<void>(r => server.close(() => r())));
const realFetch = globalThis.fetch;
const SECRET = "service-role-secret-value-for-test", PUB = "sb_publishable_testkey_000";
beforeEach(() => {
  st.currentEmail = "old@example.test"; st.takenBy = new Set(); st.userUpdates = []; st.adminWrites = []; st.events = []; st.authCalls = [];
  st.authUser = { email: "old@example.test", email_confirmed_at: "2026-01-01T00:00:00Z", new_email: null };
  st.authReply = { put: { status: 200, body: {} }, verify: { status: 200, body: {} } };
  process.env.SUPABASE_URL = "https://project.example.test"; process.env.SUPABASE_PUBLISHABLE_KEY = PUB; process.env.SUPABASE_SERVICE_ROLE_KEY = SECRET;
  __resetAttemptGuardMemory();
});
const post = async (p: string, body: unknown, token: string | null = "customer-token") => {
  const r = await realFetch(base + p, { method: "POST", headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) });
  return { status: r.status, body: await r.json() as Record<string, any> };
};
const GENERIC = "If that address can be used, we have sent a code to it. Enter the code to finish changing your email.";

describe("request: /auth/change-email never sets or confirms an address", () => {
  it("a free address: the customer's own token and the PUBLISHABLE key reach Auth; no admin write, no users update; the answer says pending", async () => {
    const r = await post("/auth/change-email", { newEmail: "New@Example.test" });
    expect(r.status).toBe(200); expect(r.body.pending).toBe(true); expect(r.body.message).toBe(GENERIC); expect(r.body.email).toBeUndefined();
    expect(st.authCalls).toHaveLength(1);
    const c = st.authCalls[0];
    expect(c.method).toBe("PUT"); expect(c.url).toBe("https://project.example.test/auth/v1/user"); expect(c.body).toEqual({ email: "new@example.test" });
    expect(c.headers.Authorization).toBe("Bearer customer-token"); expect(c.headers.apikey).toBe(PUB);
    expect(JSON.stringify(c)).not.toContain(SECRET);
    expect(st.adminWrites).toEqual([]); expect(st.userUpdates).toEqual([]); expect(st.events).toEqual([]);
  });
  it("an address that belongs to ANOTHER account (any letter case) gets the same answer and nothing is sent", async () => {
    st.takenBy.add("taken@example.test");
    const a = await post("/auth/change-email", { newEmail: "TAKEN@example.test" });
    const free = await post("/auth/change-email", { newEmail: "free@example.test" });
    expect(a.status).toBe(free.status); expect(a.body).toEqual(free.body);
    expect(st.authCalls.filter((c) => c.body.email === "taken@example.test")).toHaveLength(0);
    expect(st.userUpdates).toEqual([]);
  });
  it("Auth says the address is registered: the same generic answer (no enumeration), nothing changed", async () => {
    st.authReply.put = { status: 422, body: { error_code: "email_exists", msg: "A user with this email address has already been registered" } };
    const r = await post("/auth/change-email", { newEmail: "registered@example.test" });
    expect(r.status).toBe(200); expect(r.body.message).toBe(GENERIC); expect(JSON.stringify(r.body)).not.toMatch(/registered/i);
    expect(st.userUpdates).toEqual([]); expect(st.adminWrites).toEqual([]);
  });
  it("the current address, a malformed address and a non-string are refused before Auth is called", async () => {
    expect((await post("/auth/change-email", { newEmail: "OLD@example.test" })).body.code).toBe("EMAIL_UNCHANGED");
    expect((await post("/auth/change-email", { newEmail: "not-an-email" })).status).toBe(400);
    expect((await post("/auth/change-email", { newEmail: { $ne: "x" } })).status).toBe(400);
    expect((await post("/auth/change-email", {})).status).toBe(400);
    expect(st.authCalls).toEqual([]);
  });
  it("no bearer token: 401, nothing sent, nothing changed (no fallback to another identity)", async () => {
    const r = await post("/auth/change-email", { newEmail: "new@example.test" }, null);
    expect(r.status).toBe(401); expect(r.body.code).toBe("EMAIL_CHANGE_TOKEN_REQUIRED");
    expect(st.authCalls).toEqual([]); expect(st.userUpdates).toEqual([]);
  });
  it("publishable key missing, or equal to the service-role key: 503, nothing sent, no fallback to the secret key", async () => {
    delete process.env.SUPABASE_PUBLISHABLE_KEY;
    const a = await post("/auth/change-email", { newEmail: "a@example.test" });
    process.env.SUPABASE_PUBLISHABLE_KEY = SECRET;
    const b = await post("/auth/change-email", { newEmail: "b@example.test" });
    expect(a.status).toBe(503); expect(b.status).toBe(503); expect(a.body.code).toBe("EMAIL_CHANGE_NOT_CONFIGURED");
    expect(st.authCalls).toEqual([]);
  });
  it("an expired / rejected token is a stable 401; an Auth failure is a stable 500; no Auth text is returned", async () => {
    st.authReply.put = { status: 401, body: { error_code: "bad_jwt", msg: "invalid JWT: secret detail" } };
    const a = await post("/auth/change-email", { newEmail: "a@example.test" });
    st.authReply.put = { status: 500, body: { msg: "database exploded: internal detail" } };
    const b = await post("/auth/change-email", { newEmail: "b@example.test" });
    expect(a.status).toBe(401); expect(a.body.code).toBe("EMAIL_CHANGE_TOKEN_REJECTED");
    expect(b.status).toBe(500); expect(JSON.stringify([a.body, b.body])).not.toMatch(/secret detail|internal detail|exploded/);
    expect(st.userUpdates).toEqual([]);
  });
  it("repeated requests are rate limited (per customer and per address) with Retry-After", async () => {
    const codes: number[] = [];
    for (let i = 0; i < 4; i++) codes.push((await post("/auth/change-email", { newEmail: "same@example.test" })).status);
    expect(codes.slice(0, 3)).toEqual([200, 200, 200]); expect(codes[3]).toBe(429);
  });
  it("the mock code is NOT accepted outside the triple-gated development mode: it goes to Auth like any other code and fails", async () => {
    st.authReply.verify = { status: 403, body: { error_code: "otp_expired" } };
    const r = await post("/auth/change-email/confirm", { newEmail: "new@example.test", otp: "000000" });
    expect(r.status).toBe(400); expect(r.body.code).toBe("EMAIL_CODE_INVALID");
    expect(st.authCalls).toHaveLength(1); expect(st.userUpdates).toEqual([]);
  });
});

describe("confirm: the address is copied only after Auth verified the code and shows the account on the new address, confirmed", () => {
  it("the legitimate flow: valid code, Auth shows the new confirmed address: users updated once, event emitted, 200", async () => {
    st.authUser = { email: "new@example.test", email_confirmed_at: "2026-02-02T00:00:00Z", new_email: null };
    const r = await post("/auth/change-email/confirm", { newEmail: "New@example.test", otp: "123456" });
    expect(r.status).toBe(200); expect(r.body).toEqual({ success: true, email: "new@example.test" });
    expect(st.authCalls).toHaveLength(1); expect(st.authCalls[0].url).toBe("https://project.example.test/auth/v1/verify");
    expect(st.authCalls[0].body).toEqual({ type: "email_change", email: "new@example.test", token: "123456" });
    expect(st.userUpdates).toEqual([{ email: "new@example.test" }]); expect(st.adminWrites).toEqual([]);
    expect(st.events.map((e) => e.eventType)).toEqual(["email_changed"]);
  });
  it("wrong, expired or reused code: one stable 400, nothing changed, no Auth text", async () => {
    st.authReply.verify = { status: 403, body: { error_code: "otp_expired", msg: "Email link is invalid or has expired: detail" } };
    const r = await post("/auth/change-email/confirm", { newEmail: "new@example.test", otp: "654321" });
    expect(r.status).toBe(400); expect(r.body.code).toBe("EMAIL_CODE_INVALID"); expect(JSON.stringify(r.body)).not.toMatch(/detail|link/i);
    expect(st.userUpdates).toEqual([]); expect(st.events).toEqual([]);
  });
  it("Auth accepted the code but the account still shows the old address (a second confirmation is pending): 202, users NOT updated", async () => {
    const r = await post("/auth/change-email/confirm", { newEmail: "new@example.test", otp: "123456" });
    expect(r.status).toBe(202); expect(r.body.code).toBe("EMAIL_CHANGE_PENDING_SECOND_CONFIRMATION");
    expect(st.userUpdates).toEqual([]); expect(st.events).toEqual([]);
  });
  it("Auth shows the new address but UNCONFIRMED: users NOT updated", async () => {
    st.authUser = { email: "new@example.test", email_confirmed_at: null as unknown as string, new_email: null };
    const r = await post("/auth/change-email/confirm", { newEmail: "new@example.test", otp: "123456" });
    expect(r.status).toBe(202); expect(st.userUpdates).toEqual([]);
  });
  it("the address was taken by another account in the meantime: 409, users NOT updated", async () => {
    st.authUser = { email: "new@example.test", email_confirmed_at: "2026-02-02T00:00:00Z", new_email: null };
    st.takenBy.add("new@example.test");
    const r = await post("/auth/change-email/confirm", { newEmail: "new@example.test", otp: "123456" });
    expect(r.status).toBe(409); expect(st.userUpdates).toEqual([]);
  });
  it("a retry after success (response lost) is idempotent: 200, no second Auth call, no second update or event", async () => {
    st.currentEmail = "new@example.test";
    const r = await post("/auth/change-email/confirm", { newEmail: "new@example.test", otp: "123456" });
    expect(r.status).toBe(200); expect(st.authCalls).toEqual([]); expect(st.userUpdates).toEqual([]); expect(st.events).toEqual([]);
  });
  it("a malformed code or address is refused before Auth is called; attempts are rate limited", async () => {
    expect((await post("/auth/change-email/confirm", { newEmail: "new@example.test", otp: "12ab56" })).status).toBe(400);
    expect((await post("/auth/change-email/confirm", { newEmail: "bad", otp: "123456" })).status).toBe(400);
    expect(st.authCalls).toEqual([]);
    st.authReply.verify = { status: 403, body: {} };
    const seen: number[] = [];
    for (let i = 0; i < 9; i++) seen.push((await post("/auth/change-email/confirm", { newEmail: "new@example.test", otp: "123456" })).status);
    expect(seen.slice(0, 8).every((s) => s === 400)).toBe(true); expect(seen[8]).toBe(429);
  });
});

describe("the library", () => {
  const actual = () => vi.importActual<typeof import("../../src/lib/emailChange")>("../../src/lib/emailChange");
  it("never sends the service-role key; refuses a secret-looking publishable key without sending", async () => {
    const { requestEmailChange, verifyEmailChangeCode } = await actual(); const sent: unknown[] = []; const f = (async (...a: unknown[]) => { sent.push(a); return { status: 200, json: async () => ({}) }; }) as unknown as typeof fetch;
    const jwt = (role: string) => `h.${Buffer.from(JSON.stringify({ role })).toString("base64url")}.s`;
    const env = (k: string) => ({ SUPABASE_URL: "https://p.example.test", SUPABASE_PUBLISHABLE_KEY: k, SUPABASE_SERVICE_ROLE_KEY: SECRET }) as NodeJS.ProcessEnv;
    for (const k of ["sb_secret_abc", SECRET, jwt("service_role"), ""]) {
      const r = await requestEmailChange("t", "a@example.test", { env: env(k), fetch: f }); const v = await verifyEmailChangeCode("a@example.test", "123456", { env: env(k), fetch: f });
      expect(r).toMatchObject({ ok: false, kind: "not_configured" }); expect(v).toMatchObject({ ok: false, kind: "not_configured" });
    }
    expect(sent).toEqual([]);
    const ok = await requestEmailChange("t", "a@example.test", { env: env(PUB), fetch: f });
    expect(ok.ok).toBe(true); expect(JSON.stringify(sent)).not.toContain(SECRET);
  });
  it("a transport failure fails closed (500) and does not retry as another identity", async () => {
    const { requestEmailChange } = await actual(); const f = (async () => { throw new Error("socket hang up"); }) as unknown as typeof fetch;
    const r = await requestEmailChange("t", "a@example.test", { env: { SUPABASE_URL: "https://p.example.test", SUPABASE_PUBLISHABLE_KEY: PUB } as NodeJS.ProcessEnv, fetch: f });
    expect(r).toMatchObject({ ok: false, httpStatus: 500, code: "EMAIL_CHANGE_UNAVAILABLE" });
  });
});

describe("source guards on routes/auth.ts", () => {
  const src = fs.readFileSync(path.resolve(__dirname, "../../src/routes/auth.ts"), "utf8");
  const a = src.indexOf("// POST /auth/change-email"), b = src.indexOf("// POST /auth/change-phone was removed");
  const stripComments = (s: string) => s.split("\n").filter((l) => !/^\s*\/\//.test(l)).map((l) => l.replace(/\s\/\/.*$/, "")).join("\n");
  const block = stripComments(src.slice(a, b));
  it("the change-email handlers exist and contain no email_confirm, no admin user write and no user creation", () => {
    expect(a).toBeGreaterThan(0); expect(b).toBeGreaterThan(a);
    expect(block).toContain('router.post("/change-email"'); expect(block).toContain('router.post("/change-email/confirm"');
    expect(block).not.toMatch(/email_confirm(?!ed)/); expect(block).not.toMatch(/updateUserById|createUser|generateLink|inviteUserByEmail/);
  });
  it("the only remaining email_confirm in routes/auth.ts is the development mock-OTP sign-in's synthetic @chiuba.local identity, inside the isMockOtpEnabled branch", () => {
    const hits = [...stripComments(src).matchAll(/email_confirm\s*:\s*true/g)].map((m) => m.index!);
    expect(hits).toHaveLength(1);
    const code = stripComments(src); const before = code.slice(Math.max(0, hits[0] - 2500), hits[0]);
    expect(before).toContain("isMockOtpEnabled()"); expect(before).toContain("syntheticEmail");
  });
  it("no other route sets email_confirm from a customer-supplied address (remaining uses are derived from a verified phone number or are developer tools)", () => {
    const root = path.resolve(__dirname, "../../src");
    const walk = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]);
    const files = walk(root).filter((f) => f.endsWith(".ts") && /email_confirm\s*[:=]/.test(stripComments(fs.readFileSync(f, "utf8")))).map((f) => path.relative(root, f).replace(/\\/g, "/")).sort();
    expect(files).toEqual(["lib/devEdition/simulation.ts", "routes/auth.ts", "routes/lostNumber.ts", "routes/phoneChange.ts"]);
    for (const f of ["routes/lostNumber.ts", "routes/phoneChange.ts"]) expect(fs.readFileSync(path.join(root, f), "utf8")).toMatch(/@chiuba\.local/);
  });
});

describe("SOURCE GUARD: the address can help recover an account, so a session alone cannot change it", () => {
  it("both steps require the server-checked Login PIN", async () => {
    const src = (await import("node:fs")).readFileSync((await import("node:path")).resolve(__dirname, "../../src/routes/auth.ts"), "utf8");
    for (const route of ["/change-email", "/change-email/confirm"]) expect(src).toContain(`router.post("${route}", authMiddleware, requirePinVerified, async`);
  });
});
