import { describe, it, expect, vi, beforeEach } from "vitest";

// ISOLATED (no network, no real database): the REAL requireAdmin and authMiddleware (middleware/auth.ts) over a stand-in for the database.
// Administrator authority, Step 1 (Day 27): an active admin_users row is not enough. An administrator whose role_id is NULL, whose role cannot be found, or whose role cannot be read is refused (403, code ADMIN_ROLE_REQUIRED)
// and the middleware fails CLOSED. Everything that already worked is checked to still work: a role-bearing administrator, the active-admin check, MFA, and ordinary (customer) authentication.
// What it does NOT prove: behaviour against a real database or real JWTs (the Day 25 live route tests do that and need disposable V).

const h = vi.hoisted(() => ({
  adminUser: null as { id: string; role_id: string | null; is_active: boolean } | null,
  role: null as { name: string; permissions: unknown } | null,
  roleError: null as { message: string } | null,
  roleThrows: false,
  user: { data: { user: { id: "user-1" } }, error: null } as { data: { user: { id: string } | null }; error: unknown },
  calls: [] as string[],
}));

vi.mock("../../src/lib/supabase", () => {
  const chain = (table: string) => {
    const p: any = {
      select: () => p, eq: () => p,
      maybeSingle: async () => {
        h.calls.push(table);
        if (table === "admin_users") return { data: h.adminUser, error: null };
        if (table === "admin_roles") { if (h.roleThrows) throw new Error("connection lost"); return { data: h.role, error: h.roleError }; }
        return { data: null, error: null };                                              // sessions and anything else
      },
    };
    return p;
  };
  const supabase = { from: (t: string) => chain(t), auth: { getUser: async () => h.user } };
  return { supabase, createAuthClient: () => supabase };
});

import { requireAdmin, authMiddleware, ADMIN_ROLE_REQUIRED } from "../../src/middleware/auth";

const mkRes = () => { const r: any = { statusCode: 200, body: undefined as any, status(c: number) { this.statusCode = c; return this; }, json(b: unknown) { this.body = b; return this; } }; return r; };
async function runRequireAdmin(req: Record<string, any>) { const res = mkRes(); let nextCalled = false; await requireAdmin(req as any, res, () => { nextCalled = true; }); return { res, nextCalled, req }; }
const jwt = (claims: Record<string, unknown>) => `x.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.y`;
const authed = (extra: Record<string, unknown> = {}) => ({ userId: "user-1", headers: {} as Record<string, string>, ...extra });

beforeEach(() => {
  h.adminUser = { id: "admin-row-1", role_id: "role-1", is_active: true };
  h.role = { name: "support", permissions: { manage_support: true } }; h.roleError = null; h.roleThrows = false;
  h.user = { data: { user: { id: "user-1" } }, error: null }; h.calls.length = 0;
  process.env.ADMIN_REQUIRE_MFA = "false";
});

describe("requireAdmin: an active administrator must have a usable role (fail closed)", () => {
  it("INTENDED: an active administrator with role_id NULL is refused with 403 ADMIN_ROLE_REQUIRED; the role table is not even read and nothing is attached", async () => {
    h.adminUser = { id: "admin-row-1", role_id: null, is_active: true };
    const { res, nextCalled, req } = await runRequireAdmin(authed());
    expect([res.statusCode, res.body.code]).toEqual([403, ADMIN_ROLE_REQUIRED]);
    expect(nextCalled).toBe(false); expect(h.calls).not.toContain("admin_roles");
    expect(req.adminRole).toBeUndefined(); expect(req.adminId).toBeUndefined();
  });
  it("a role_id that is simply absent (undefined) is treated the same as NULL", async () => {
    h.adminUser = { id: "admin-row-1", role_id: undefined as unknown as null, is_active: true };
    const { res, nextCalled } = await runRequireAdmin(authed());
    expect([res.statusCode, res.body.code, nextCalled]).toEqual([403, ADMIN_ROLE_REQUIRED, false]);
  });
  it("INTENDED: a role_id whose role record does not exist (unresolvable) is refused", async () => {
    h.role = null;
    const { res, nextCalled, req } = await runRequireAdmin(authed());
    expect([res.statusCode, res.body.code, nextCalled]).toEqual([403, ADMIN_ROLE_REQUIRED, false]);
    expect(h.calls).toContain("admin_roles"); expect(req.adminRole).toBeUndefined();
  });
  it("INTENDED: a role lookup that returns an error fails closed (403), it is not treated as an empty role", async () => {
    h.role = null; h.roleError = { message: "database unavailable" };
    const err = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { res, nextCalled } = await runRequireAdmin(authed());
    expect([res.statusCode, res.body.code, nextCalled]).toEqual([403, ADMIN_ROLE_REQUIRED, false]);
    expect(err).toHaveBeenCalled(); err.mockRestore();
  });
  it("INTENDED: a role lookup that THROWS also fails closed (403)", async () => {
    h.roleThrows = true;
    const err = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { res, nextCalled } = await runRequireAdmin(authed());
    expect([res.statusCode, res.body.code, nextCalled]).toEqual([403, ADMIN_ROLE_REQUIRED, false]);
    err.mockRestore();
  });
  it("CONTROL: a role-bearing administrator is admitted with adminId and adminRole attached", async () => {
    const { res, nextCalled, req } = await runRequireAdmin(authed());
    expect(nextCalled).toBe(true); expect(res.statusCode).toBe(200);
    expect(req.adminId).toBe("admin-row-1"); expect(req.adminRole).toEqual({ name: "support", permissions: { manage_support: true } });
  });
  it("CONTROL (design unchanged): a role that exists but holds NO permissions is still admitted (permission checks, not this middleware, restrict it)", async () => {
    h.role = { name: "empty", permissions: null };
    const { nextCalled, req } = await runRequireAdmin(authed());
    expect(nextCalled).toBe(true); expect(req.adminRole).toEqual({ name: "empty", permissions: {} });
  });
  it("CONTROL: a user with no active admin row is refused exactly as before (403 'Admin access required'); the role table is not read", async () => {
    h.adminUser = null;
    const { res, nextCalled } = await runRequireAdmin(authed());
    expect([res.statusCode, res.body.error, nextCalled]).toEqual([403, "Admin access required", false]); expect(h.calls).not.toContain("admin_roles");
  });
  it("CONTROL: no authenticated user at all is 401 exactly as before", async () => {
    const { res, nextCalled } = await runRequireAdmin({ headers: {} });
    expect([res.statusCode, nextCalled]).toEqual([401, false]);
  });
});

describe("requireAdmin keeps the MFA behaviour", () => {
  it("CONTROL: MFA required and the session is not aal2: refused with mfaRequired BEFORE the role is read", async () => {
    process.env.ADMIN_REQUIRE_MFA = "true";
    const { res, nextCalled } = await runRequireAdmin(authed({ headers: { authorization: `Bearer ${jwt({ aal: "aal1" })}` } }));
    expect([res.statusCode, res.body.mfaRequired, nextCalled]).toEqual([403, true, false]); expect(h.calls).not.toContain("admin_roles");
  });
  it("CONTROL: MFA required and the session is aal2 with a role: admitted", async () => {
    process.env.ADMIN_REQUIRE_MFA = "true";
    const { nextCalled } = await runRequireAdmin(authed({ headers: { authorization: `Bearer ${jwt({ aal: "aal2" })}` } }));
    expect(nextCalled).toBe(true);
  });
  it("INTENDED: MFA required, aal2, but NO role: still refused for the missing role", async () => {
    process.env.ADMIN_REQUIRE_MFA = "true"; h.adminUser = { id: "admin-row-1", role_id: null, is_active: true };
    const { res, nextCalled } = await runRequireAdmin(authed({ headers: { authorization: `Bearer ${jwt({ aal: "aal2" })}` } }));
    expect([res.statusCode, res.body.code, nextCalled]).toEqual([403, ADMIN_ROLE_REQUIRED, false]);
  });
});

describe("ordinary (customer) authentication is unaffected: authMiddleware never looks at administrator tables", () => {
  it("a valid token authenticates, sets userId, and reads neither admin_users nor admin_roles", async () => {
    const req: any = { headers: { authorization: "Bearer not-a-session-jwt" } }; const res = mkRes(); let nextCalled = false;
    await authMiddleware(req, res, () => { nextCalled = true; });
    expect([nextCalled, req.userId]).toEqual([true, "user-1"]);
    expect(h.calls).not.toContain("admin_users"); expect(h.calls).not.toContain("admin_roles");
  });
  it("an invalid token is still refused with 401", async () => {
    h.user = { data: { user: null }, error: { message: "invalid" } };
    const req: any = { headers: { authorization: "Bearer bad" } }; const res = mkRes(); let nextCalled = false;
    await authMiddleware(req, res, () => { nextCalled = true; });
    expect([res.statusCode, nextCalled]).toEqual([401, false]);
  });
});
