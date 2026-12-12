import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest";
import express from "express";
import fs from "node:fs";
import path from "node:path";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";

// ISOLATED (no network, no real database): the REAL admin router (routes/admin.ts), the REAL /admin-mfa and /staff-activation routers and the REAL requireAdminPermission gate, over a RECORDING stand-in for the database.
// Administrator authority, Step 1 (Day 27). What it proves:
//   1. the three legacy WRITE routes (POST /admin/roles, /admin/grant, /admin/revoke/:id) answer 403 with ONE code (LEGACY_ADMIN_ROUTE_DISABLED) for every caller, make no database call and no RPC, and no other write path to the
//      administrator tables remains in routes/admin.ts;
//   2. GET /admin/roles needs manage_admins; 3. GET /admin/users/:id selects an explicit column list and the response carries no date of birth, address or BVN / NIN hash;
//   4. the administrator audit-trail reads (GET /security/admin-actions and its entity route) are gated by log_actions (the gate itself, plus a source check that both routes use it, because index.ts cannot be started in an isolated test);
//   5. /admin-mfa (MFA enrolment) and /staff-activation/accept do not go through requireAdmin and keep working for an administrator with no role / a user who is not staff yet.
// What it does NOT prove: behaviour against a real database or real JWTs, or the real index.ts wiring beyond the source check (the Day 25 live route tests exercise the real guard chain and need disposable V).

const rec = vi.hoisted(() => ({
  calls: [] as Array<{ table: string; mode: string; columns?: string }>,
  rpcs: [] as Array<{ fn: string; args: Record<string, unknown> }>,
  adminRows: {} as Record<string, { id: string }>,
  roleList: [] as Array<Record<string, unknown>>,
  profile: null as Record<string, unknown> | null,
}));

vi.mock("../../src/lib/supabase", () => {
  const resolveOp = (st: { table: string; mode: string; single: boolean; columns?: string; filters: Record<string, unknown> }) => {
    rec.calls.push({ table: st.table, mode: st.mode, columns: st.columns });
    if (st.mode !== "select") return { data: st.single ? { id: "new" } : [], error: null };
    if (st.table === "admin_users" && st.single) return { data: rec.adminRows[String(st.filters.user_id)] ?? null, error: null };
    if (st.table === "admin_roles" && !st.single) return { data: rec.roleList, error: null };
    if (st.table === "profiles" && st.single) {
      if (!rec.profile) return { data: null, error: null };
      if (!st.columns || st.columns.trim() === "*") return { data: { ...rec.profile }, error: null };
      const wanted = st.columns.split(",").map((c) => c.trim());
      return { data: Object.fromEntries(Object.entries(rec.profile).filter(([k]) => wanted.includes(k))), error: null };   // like the real database: only the requested columns come back
    }
    return st.single ? { data: null, error: null } : { data: [], error: null };
  };
  const chain = (table: string) => {
    const st = { table, mode: "select", single: false, columns: undefined as string | undefined, filters: {} as Record<string, unknown> };
    const p: any = new Proxy(function () { /* callable proxy */ }, {
      get(_t, prop) {
        if (prop === "then") return (res: any, rej: any) => Promise.resolve(resolveOp(st)).then(res, rej);
        return (...args: any[]) => {
          const m = String(prop);
          if (m === "select" && st.mode === "select") st.columns = args[0];
          if (["insert", "update", "upsert", "delete"].includes(m)) st.mode = m;
          if (m === "single" || m === "maybeSingle") st.single = true;
          if (m === "eq") st.filters[args[0]] = args[1];
          return p;
        };
      },
    });
    return p;
  };
  const supabase = {
    from: (t: string) => chain(t),
    rpc: async (fn: string, args: Record<string, unknown>) => { rec.rpcs.push({ fn, args }); return { data: { outcome: "accepted", success: true }, error: null }; },
    auth: { admin: { getUserById: async () => ({ data: { user: { email: "new.staff@example.test", email_confirmed_at: "2026-01-01T00:00:00Z" } }, error: null }) } },
  };
  return { supabase, createAuthClient: () => supabase };
});
vi.mock("../../src/lib/audit", () => ({ recordAudit: async () => true, AuditUnavailableError: class AuditUnavailableError extends Error {} }));
vi.mock("../../src/lib/security", async (orig) => ({ ...(await orig<typeof import("../../src/lib/security")>()), logAdminAction: async () => undefined }));
vi.mock("../../src/lib/attemptGuard", async (orig) => ({ ...(await orig<typeof import("../../src/lib/attemptGuard")>()), consumeAllowance: async () => ({ allowed: true, retryAfterSeconds: 0 }) }));
vi.mock("../../src/lib/adminMfa", async (orig) => ({ ...(await orig<typeof import("../../src/lib/adminMfa")>()), listFactors: async () => [], enrollTotp: async () => ({ factorId: "factor-1", qrCode: "qr", secret: "secret", uri: "otpauth://totp/x" }) }));
// MFA and staff-activation routers authenticate with authMiddleware; here it only reads the user id from a header (the real one is covered in admin-step1-require-admin.isolated.test.ts).
vi.mock("../../src/middleware/auth", async (orig) => ({
  ...(await orig<typeof import("../../src/middleware/auth")>()),
  authMiddleware: (req: any, res: any, next: () => void) => { if (!req.headers["x-user"]) { res.status(401).json({ error: "Authentication required" }); return; } req.userId = req.headers["x-user"]; next(); },
}));

import { requireAdminPermission } from "../../src/middleware/requireAdminPermission";
import adminMfaRoutes from "../../src/routes/adminMfa";
import staffActivationRoutes from "../../src/routes/staffActivation";

const SRC = path.resolve(__dirname, "../../src");
const text = (rel: string) => fs.readFileSync(path.join(SRC, rel), "utf8");
const CALLERS: Record<string, { name: string; permissions: Record<string, boolean> } | undefined> = {
  owner: { name: "owner", permissions: { "*": true } },
  manager: { name: "manager", permissions: { manage_admins: true } },
  support: { name: "support", permissions: { manage_support: true } },
  auditor: { name: "auditor", permissions: { log_actions: true } },
  none: undefined,
};
const ADMIN_USER = "44444444-4444-4444-8444-444444444444";
const ROLE = "11111111-1111-4111-8111-111111111111";

const realFetch = globalThis.fetch;
let server: Server; let base = ""; let adminModule: typeof import("../../src/routes/admin"); let adminLoadError = "";
beforeAll(async () => {
  const app = express(); app.use(express.json());
  app.use("/admin", (req, _res, next) => { (req as any).adminRole = CALLERS[String(req.headers["x-caller"] ?? "owner")]; (req as any).userId = "00000000-0000-4000-8000-00000000c0de"; next(); });
  try { adminModule = await import("../../src/routes/admin"); app.use("/admin", adminModule.default); } catch (e) { adminLoadError = String((e as Error).message).slice(0, 300); }
  app.use("/admin-mfa", adminMfaRoutes); app.use("/staff-activation", staffActivationRoutes);
  app.get("/gate/:perm", (req, _res, next) => { (req as any).adminRole = CALLERS[String(req.headers["x-caller"] ?? "owner")]; next(); }, (req, res, next) => requireAdminPermission(req.params.perm)(req, res, next), (_req, res) => { res.json({ through: true }); });
  await new Promise<void>((r) => { server = app.listen(0, "127.0.0.1", () => r()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => { await new Promise<void>((r) => server.close(() => r())); });
beforeEach(() => {
  rec.calls.length = 0; rec.rpcs.length = 0; rec.adminRows = {}; rec.roleList = [{ id: ROLE, name: "support", permissions: { manage_support: true }, created_at: "2026-01-01" }];
  rec.profile = { user_id: "u9", full_name: "Test Person", gender: "female", phone_number: "+2348030000000", kyc_tier: 1, kyc_status: "approved", account_status: "active", onboarding_completed: true, pin_set: true, created_at: "2026-01-01", updated_at: "2026-01-02",
    date_of_birth: "1990-01-01", address: "1 Private Street, Enugu", bvn_hash: "bvn-hash-value", nin_hash: "nin-hash-value" };
});
const call = async (method: string, p: string, headers: Record<string, string> = {}, body?: unknown) => {
  const r = await fetch(base + p, { method, headers: { "content-type": "application/json", ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, json: (await r.json().catch(() => ({}))) as Record<string, any> };   // eslint-disable-line @typescript-eslint/no-explicit-any
};
const as = (caller: string) => ({ "x-caller": caller });

describe("0. the admin router loads under the stand-in (otherwise the cases below would be reported, not silently skipped)", () => {
  it("loads", () => { expect(adminLoadError).toBe(""); });
});

describe("1. the three legacy administrator WRITE routes are disabled for every caller", () => {
  const LEGACY: Array<[string, string, unknown]> = [
    ["POST", "/admin/roles", { name: "Anything", permissions: { "*": true } }],
    ["POST", "/admin/grant", { userId: ADMIN_USER, roleId: ROLE }],
    ["POST", `/admin/revoke/${ADMIN_USER}`, { reason: "legacy" }],
  ];
  for (const caller of Object.keys(CALLERS)) {
    it(`[${caller}] POST /admin/roles, /admin/grant and /admin/revoke/:id each answer 403 LEGACY_ADMIN_ROUTE_DISABLED and touch nothing`, async () => {
      for (const [method, p, body] of LEGACY) {
        const r = await call(method, p, as(caller), body);
        expect([p, r.status, r.json.code]).toEqual([p, 403, "LEGACY_ADMIN_ROUTE_DISABLED"]);
      }
      expect(rec.calls).toEqual([]);                                                       // no read, no write
      expect(rec.rpcs).toEqual([]);
    });
  }
  it("the legacy routes cannot change administrator roles or access: even a wildcard owner sending the exact bodies that used to work causes no write", async () => {
    await call("POST", "/admin/roles", as("owner"), { name: "Support Lead", permissions: { view_support: true } });
    await call("POST", "/admin/grant", as("owner"), { userId: ADMIN_USER, roleId: ROLE });
    await call("POST", `/admin/revoke/${ADMIN_USER}`, as("owner"), { reason: "x" });
    expect(rec.calls.filter((c) => c.mode !== "select")).toEqual([]);
  });
  it("no alias or duplicate handler: exactly three registered write layers on those paths, none for PUT/PATCH/DELETE", () => {
    const stack = ((adminModule.default as any).stack ?? []) as Array<{ route?: { path: string; methods: Record<string, boolean> } }>;
    const hits = stack.filter((l) => l.route && /^\/(roles|grant|revoke)/.test(l.route.path)).map((l) => ({ path: l.route!.path, methods: Object.keys(l.route!.methods).sort().join(",") }));
    expect(hits.filter((h) => h.methods.includes("post")).map((h) => h.path).sort()).toEqual(["/grant", "/revoke/:adminUserId", "/roles"]);
    expect(hits.filter((h) => /put|patch|delete/.test(h.methods))).toEqual([]);
  });
  it("source guard: routes/admin.ts contains no insert/update/upsert/delete against admin_users or admin_roles, and every legacy path is bound to the disabled handler", () => {
    const src = text("routes/admin.ts");
    expect(/from\(\s*["']admin_(users|roles)["']\s*\)\s*\.\s*(insert|update|upsert|delete)/.test(src)).toBe(false);
    const bound = [...src.matchAll(/router\.(post|put|patch|delete)\(\s*"\/(roles|grant|revoke)[^"]*"\s*,\s*([A-Za-z]+)\s*\)/g)].map((m) => m[3]);
    expect(bound).toEqual(["legacyAdminWriteDisabled", "legacyAdminWriteDisabled", "legacyAdminWriteDisabled"]);
    expect([...src.matchAll(/router\.(post|put|patch|delete)\(\s*"\/(roles|grant|revoke)/g)].length).toBe(3);
  });
});

describe("2. GET /admin/roles needs manage_admins", () => {
  it("INTENDED: a support-only administrator and an administrator with no role are refused (403 Missing permission: manage_admins) and nothing is read", async () => {
    for (const caller of ["support", "auditor", "none"]) {
      const r = await call("GET", "/admin/roles", as(caller));
      expect([caller, r.status, r.json.error]).toEqual([caller, 403, "Missing permission: manage_admins"]);
    }
    expect(rec.calls).toEqual([]);
  });
  it("CONTROL: manage_admins and the owner wildcard still list the roles", async () => {
    for (const caller of ["manager", "owner"]) {
      const r = await call("GET", "/admin/roles", as(caller));
      expect([caller, r.status, r.json.roles?.length]).toEqual([caller, 200, 1]);
    }
  });
});

describe("3. GET /admin/users/:id carries no date of birth, address or BVN / NIN hash", () => {
  it("INTENDED: the profile is selected with an explicit column list (not *) that excludes the four sensitive fields, and the response has none of them", async () => {
    const r = await call("GET", "/admin/users/u9", as("support"));
    expect(r.status).toBe(200);
    const sel = rec.calls.find((c) => c.table === "profiles")?.columns ?? "";
    expect(sel.trim()).not.toBe("*"); expect(sel).toBe(adminModule.ADMIN_USER_PROFILE_COLUMNS);
    for (const forbidden of ["date_of_birth", "address", "bvn_hash", "nin_hash"]) expect(sel).not.toContain(forbidden);
    expect(Object.keys(r.json.profile)).toEqual(expect.arrayContaining(["user_id", "full_name", "phone_number", "kyc_tier", "kyc_status", "account_status"]));
    for (const forbidden of ["date_of_birth", "address", "bvn_hash", "nin_hash"]) expect(r.json.profile).not.toHaveProperty(forbidden);
    expect(JSON.stringify(r.json)).not.toMatch(/1 Private Street|bvn-hash-value|nin-hash-value|1990-01-01/);
  });
  it("CONTROL: the route is still reachable by an ordinary administrator and still answers 404 for an unknown user", async () => {
    rec.profile = null;
    expect((await call("GET", "/admin/users/nobody", as("support"))).status).toBe(404);
  });
});

describe("4. the administrator audit-trail reads are gated by log_actions", () => {
  it("INTENDED: a support-only administrator and an administrator with no role are refused with 403 Missing permission: log_actions; the handler is never reached", async () => {
    for (const caller of ["support", "manager", "none"]) {
      const r = await call("GET", "/gate/log_actions", as(caller));
      expect([caller, r.status, r.json.error, r.json.through]).toEqual([caller, 403, "Missing permission: log_actions", undefined]);
    }
  });
  it("CONTROL: log_actions and the owner wildcard pass the gate", async () => {
    for (const caller of ["auditor", "owner"]) expect([caller, (await call("GET", "/gate/log_actions", as(caller))).json.through]).toEqual([caller, true]);
  });
  it("source guard: both GET /security/admin-actions routes in index.ts use requireAdminPermission(\"log_actions\"); the POST is closed (Stage 3 Batch 3)", () => {
    const src = text("index.ts");
    expect([...src.matchAll(/app\.get\(\s*"\/security\/admin-actions(\/:entityId)?"\s*,\s*requireAdminPermission\(\s*"log_actions"\s*\)/g)].length).toBe(2);
    expect([...src.matchAll(/app\.get\(\s*"\/security\/admin-actions/g)].length).toBe(2);                 // no third, ungated read
    expect(src).not.toContain("Insufficient permission: log_actions required");   // the writing handler no longer exists; the POST only answers 410
    expect(src).toContain("AUDIT_WRITE_CLOSED");
  });
});

describe("5. MFA enrolment and staff activation are unaffected (they do not use requireAdmin)", () => {
  it("source guard: neither router references requireAdmin", () => {
    expect(text("routes/adminMfa.ts")).not.toMatch(/requireAdmin/); expect(text("routes/staffActivation.ts")).not.toMatch(/requireAdmin/);
  });
  it("CONTROL: an ACTIVE administrator with no role can still read MFA status and start enrolment, so a role-less account is not locked out of MFA setup", async () => {
    rec.adminRows["roleless-user"] = { id: "admin-row" };
    const st = await call("GET", "/admin-mfa/status", { "x-user": "roleless-user", authorization: "Bearer a.b.c" });
    expect([st.status, st.json.enrolled]).toEqual([200, false]);
    const en = await call("POST", "/admin-mfa/enroll", { "x-user": "roleless-user", authorization: "Bearer a.b.c" }, {});
    expect([en.status, en.json.factorId]).toEqual([200, "factor-1"]);
  });
  it("CONTROL: a user who is not an administrator is still refused by the MFA router (unchanged)", async () => {
    const st = await call("GET", "/admin-mfa/status", { "x-user": "not-staff", authorization: "Bearer a.b.c" });
    expect([st.status, st.json.error]).toEqual([403, "Admin access required"]);
  });
  it("CONTROL: /staff-activation/accept still works for a user who is not staff yet and never reads the administrator tables (Day 47: via the JWT-bound RPC, not the legacy service-role call)", async () => {
    const seen: string[] = []; process.env.SUPABASE_PUBLISHABLE_KEY = "sb_publishable_localtestkey0123456789";
    vi.stubGlobal("fetch", vi.fn(async (u: unknown, init?: { method?: string }) => { const url = String(u); if (url.startsWith(base)) return realFetch(u as never, init as never); seen.push(url); return new Response(JSON.stringify({ outcome: "accepted" }), { status: 200, headers: { "content-type": "application/json" } }); }));
    try {
      const r = await call("POST", "/staff-activation/accept", { "x-user": "invitee-1", authorization: "Bearer a.b.c" }, { token: "a-valid-looking-invitation-token-123456" });
      expect([r.status, r.json.outcome]).toEqual([200, "accepted"]);
      expect(rec.rpcs).toEqual([]);                                                       // the service-role stand-in is never asked to redeem
      expect(seen).toEqual(["http://127.0.0.1:9/rest/v1/rpc/staff_accept_invitation"]);
      expect(rec.calls.filter((c) => c.table === "admin_users" || c.table === "admin_roles")).toEqual([]);
    } finally { vi.unstubAllGlobals(); delete process.env.SUPABASE_PUBLISHABLE_KEY; }
  });
});
