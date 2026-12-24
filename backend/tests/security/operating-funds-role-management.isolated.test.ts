import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest";
import express from "express";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";

// ISOLATED: the REAL /admin/staff and /admin routers (staff invitations, role change, role permissions, create role, grant) over a RECORDING stand-in for the database. No network, no real database.
// What it proves: an API attempt to grant or assign a protected funding permission is refused with a clear "database administrator" message BEFORE any write or RPC is made (the only database call is the
// read of the target role), for every caller including a founder-key holder and the owner wildcard; and ordinary role and permission management still works and DOES reach the database.
// What it does NOT prove: what the real database trigger does (that is the live test, which needs the migration applied locally and has not been run).

type Call = { table: string; mode: string };
const rec = vi.hoisted(() => ({ calls: [] as Array<{ table: string; mode: string }>, rpcs: [] as Array<{ fn: string; args: Record<string, unknown> }>, roles: {} as Record<string, { permissions: Record<string, unknown>; name?: string; id?: string }> }));

vi.mock("../../src/lib/supabase", () => {
  const resolveOp = (st: { table: string; mode: string; single: boolean; filters: Record<string, unknown>; payload: unknown }) => {
    rec.calls.push({ table: st.table, mode: st.mode });
    if (st.table === "admin_roles" && st.mode === "select") return { data: rec.roles[String(st.filters.id)] ?? null, error: null };
    if (st.table === "admin_roles" && st.mode === "insert") return { data: { id: "role-new", ...(st.payload as object) }, error: null };
    if (st.table === "admin_users" && st.mode === "upsert") return { data: { id: "admin-user-1" }, error: null };
    if (st.table === "staff_invitations" && st.mode === "insert") return { data: { id: "inv-1" }, error: null };
    if (st.single) return { data: null, error: null };
    return { data: [], error: null };                                                    // list selects (accounts / profiles customer checks) and everything else: empty
  };
  const chain = (table: string) => {
    const st = { table, mode: "select", single: false, filters: {} as Record<string, unknown>, payload: undefined as unknown };
    const p: any = new Proxy(function () { /* callable proxy */ }, {
      get(_t, prop) {
        if (prop === "then") return (res: any, rej: any) => Promise.resolve(resolveOp(st)).then(res, rej);
        return (...args: any[]) => {
          const m = String(prop);
          if (["insert", "update", "upsert", "delete"].includes(m)) { st.mode = m; st.payload = args[0]; }
          if (m === "single" || m === "maybeSingle") st.single = true;
          if (m === "eq") st.filters[args[0]] = args[1];
          return p;
        };
      },
    });
    return p;
  };
  const supabase = { from: (t: string) => chain(t), rpc: async (fn: string, args: Record<string, unknown>) => { rec.rpcs.push({ fn, args }); return { data: { outcome: "changed", success: true }, error: null }; }, auth: {} };
  return { supabase, createAuthClient: () => supabase };
});
vi.mock("../../src/lib/forwardedUserRpc", () => ({ callAsSignedInUser: async (_req: unknown, fn: string, args: Record<string, unknown>) => { rec.rpcs.push({ fn, args }); return { ok: true, data: fn === "staff_create_invitation" ? { outcome: "created", invitation_id: "inv-1", expires_at: "2099-01-01T00:00:00Z" } : { outcome: "changed" } }; } }));
vi.mock("../../src/lib/audit", () => ({ recordAudit: async () => true, AuditUnavailableError: class AuditUnavailableError extends Error {} }));
vi.mock("../../src/lib/security", async (orig) => ({ ...(await orig<typeof import("../../src/lib/security")>()), logAdminAction: async () => undefined }));

import adminStaffRoutes from "../../src/routes/adminStaff";
import { DBA_ONLY_MESSAGE } from "../../src/lib/operatingFundsRbac";

const ROLE = (id: string, permissions: Record<string, unknown>) => { rec.roles[id] = { id, permissions }; return id; };
const PLAIN = "11111111-1111-4111-8111-111111111111";
const PROTECTED_CONTROLLER = "22222222-2222-4222-8222-222222222222";
const PROTECTED_FOUNDER = "33333333-3333-4333-8333-333333333333";
const ADMIN_USER = "44444444-4444-4444-8444-444444444444";

// who is calling: the owner wildcard, a plain manager, and a person who HOLDS the explicit founder funding key (to prove there is no founder exception)
const CALLERS: Record<string, { name: string; permissions: Record<string, boolean> }> = {
  owner: { name: "owner", permissions: { "*": true } },
  manager: { name: "manager", permissions: { manage_admins: true, view_money_integrity: true } },
  founderKeyHolder: { name: "founder", permissions: { manage_admins: true, operating_funds_founder: true, manage_operating_funds: true, view_money_integrity: true } },
};

let server: Server; let base = "";
beforeAll(async () => {
  const app = express(); app.use(express.json());
  app.use((req, _res, next) => { (req as any).adminRole = CALLERS[String(req.headers["x-caller"] ?? "owner")]; (req as any).userId = "00000000-0000-4000-8000-00000000c0de"; next(); });
  app.use("/admin/staff", adminStaffRoutes);
  let adminRoutes: any = null;
  try { adminRoutes = (await import("../../src/routes/admin")).default; } catch (e) { adminRoutes = null; (globalThis as any).__adminImportError = String((e as Error).message).slice(0, 300); }
  if (adminRoutes) app.use("/admin", adminRoutes);
  await new Promise<void>((r) => { server = app.listen(0, "127.0.0.1", () => r()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => { await new Promise<void>((r) => server.close(() => r())); });
beforeEach(() => {
  rec.calls.length = 0; rec.rpcs.length = 0; for (const k of Object.keys(rec.roles)) delete rec.roles[k];
  ROLE(PLAIN, { view_money_integrity: true }); ROLE(PROTECTED_CONTROLLER, { operating_funds_controller: true, manage_operating_funds: true }); ROLE(PROTECTED_FOUNDER, { operating_funds_founder: true, manage_operating_funds: true });
});

const call = async (caller: string, method: string, p: string, body?: unknown) => {
  const r = await fetch(base + p, { method, headers: { "content-type": "application/json", "x-caller": caller }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, json: (await r.json().catch(() => ({}))) as Record<string, any> };   // eslint-disable-line @typescript-eslint/no-explicit-any
};
const writes = () => rec.calls.filter((c: Call) => c.mode !== "select");

describe("protected funding permissions are refused BEFORE any write or RPC, for every caller (no founder exception)", () => {
  for (const caller of Object.keys(CALLERS)) {
    it(`[${caller}] inviting someone into a role that carries a funding approval key is refused with the database-administrator message; nothing is written`, async () => {
      for (const roleId of [PROTECTED_CONTROLLER, PROTECTED_FOUNDER]) {
        const r = await call(caller, "POST", "/admin/staff/invitations", { email: "new.person@example.test", roleId });
        expect(r.status, JSON.stringify(r.json)).toBe(403);
        expect(r.json.code).toBe("PROTECTED_FUNDING_PERMISSION");
        expect(r.json.error).toBe(DBA_ONLY_MESSAGE);
      }
      expect(writes()).toEqual([]);                                                       // no insert, update or upsert of any kind
      expect(rec.rpcs).toEqual([]);
    });

    it(`[${caller}] moving a staff member INTO a funding-approval role is refused; no RPC is made`, async () => {
      for (const roleId of [PROTECTED_CONTROLLER, PROTECTED_FOUNDER]) {
        const r = await call(caller, "POST", `/admin/staff/members/${ADMIN_USER}/role`, { roleId, reason: "attempt to assign a funding approver" });
        expect(r.status).toBe(403); expect(r.json.error).toBe(DBA_ONLY_MESSAGE); expect(r.json.code).toBe("PROTECTED_FUNDING_PERMISSION");
      }
      expect(rec.rpcs).toEqual([]); expect(writes()).toEqual([]);
    });

    it(`[${caller}] adding a funding approval key to an existing role through the permissions editor is refused; no RPC is made`, async () => {
      const toPlain = await call(caller, "PUT", `/admin/staff/roles/${PLAIN}/permissions`, { permissions: { view_money_integrity: true, operating_funds_controller: true }, reason: "give the plain role a funding key" });
      expect(toPlain.status).toBe(403); expect(toPlain.json.error).toBe(DBA_ONLY_MESSAGE);
      const secondKey = await call(caller, "PUT", `/admin/staff/roles/${PROTECTED_CONTROLLER}/permissions`, { permissions: { operating_funds_controller: true, operating_funds_founder: true }, reason: "add the founder key to the controller role" });
      expect(secondKey.status).toBe(403); expect(secondKey.json.error).toBe(DBA_ONLY_MESSAGE);
      const asString = await call(caller, "PUT", `/admin/staff/roles/${PLAIN}/permissions`, { permissions: { operating_funds_founder: "true" }, reason: "a string value must not slip through" });
      expect(asString.status).toBe(403);
      expect(rec.rpcs).toEqual([]);
    });
  }
});

describe("ordinary role and permission management still works and reaches the database", () => {
  it("inviting someone into an ordinary role succeeds through the database function (no service-role write)", async () => {
    const r = await call("manager", "POST", "/admin/staff/invitations", { email: "ops.person@example.test", roleId: PLAIN });
    expect(r.status, JSON.stringify(r.json)).toBe(201);
    expect(rec.rpcs.map((x) => x.fn)).toEqual(["staff_create_invitation"]); expect(writes()).toEqual([]);
  });
  it("moving a staff member into an ordinary role calls the role-change function", async () => {
    const r = await call("owner", "POST", `/admin/staff/members/${ADMIN_USER}/role`, { roleId: PLAIN, reason: "ordinary move to a plain role" });
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    expect(rec.rpcs.map((x) => x.fn)).toEqual(["staff_change_member_role"]);
  });
  it("editing a plain role's permissions without any funding key reaches the permission-update function", async () => {
    const r = await call("owner", "PUT", `/admin/staff/roles/${PLAIN}/permissions`, { permissions: { view_money_integrity: true, view_audit_logs: true }, reason: "ordinary permission edit" });
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    expect(rec.rpcs.map((x) => x.fn)).toEqual(["staff_update_role_permissions"]);
  });
  it("REDUCTION is allowed: removing the funding key from a role that carries it, and editing its OTHER permissions while keeping the key, both reach the update function (so access can be withdrawn)", async () => {
    const strip = await call("owner", "PUT", `/admin/staff/roles/${PROTECTED_CONTROLLER}/permissions`, { permissions: { manage_operating_funds: true }, reason: "withdraw the controller key" });
    expect(strip.status, JSON.stringify(strip.json)).toBe(200);
    const keep = await call("owner", "PUT", `/admin/staff/roles/${PROTECTED_CONTROLLER}/permissions`, { permissions: { operating_funds_controller: true, manage_operating_funds: true, view_money_integrity: true }, reason: "edit other permissions, key unchanged" });
    expect(keep.status, JSON.stringify(keep.json)).toBe(200);
    expect(rec.rpcs.map((x) => x.fn)).toEqual(["staff_update_role_permissions", "staff_update_role_permissions"]);
  });
  it("moving a staff member OUT of a funding-approval role into an ordinary one is allowed", async () => {
    const r = await call("owner", "POST", `/admin/staff/members/${ADMIN_USER}/role`, { roleId: PLAIN, reason: "demote a former approver to a plain role" });
    expect(r.status).toBe(200); expect(rec.rpcs.map((x) => x.fn)).toEqual(["staff_change_member_role"]);
  });
  it("revoking a staff member is untouched by the funding rules (route reaches the revoke function)", async () => {
    const r = await call("owner", "POST", `/admin/staff/members/${ADMIN_USER}/revoke`, { reason: "left the company" });
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    expect(rec.rpcs.map((x) => x.fn)).toEqual(["staff_revoke_admin"]);
  });
});

// Administrator authority, Step 1 (Day 27): the legacy /admin/roles, /admin/grant and /admin/revoke WRITE routes are DISABLED (403, code LEGACY_ADMIN_ROUTE_DISABLED). These cases used to prove that the legacy routes applied the same
// funding-key rules as the staff routes and still created roles and granted access. They now prove something stronger: a funding approval key (or anything else) cannot be reached through the legacy routes at all, for any caller,
// and the legacy routes make no database call and no RPC. The staff-route cases above are unchanged. The full Step 1 coverage is in admin-step1-routes.isolated.test.ts.
describe("the legacy /admin/roles, /admin/grant and /admin/revoke routes are disabled for every caller", () => {
  const adminLoaded = () => !(globalThis as any).__adminImportError;
  it("the admin router loads under the stand-in (otherwise these cases are reported, not silently skipped)", () => { expect((globalThis as any).__adminImportError ?? "").toBe(""); });

  for (const caller of Object.keys(CALLERS)) {
    it.skipIf(!adminLoaded())(`[${caller}] POST /admin/roles with a funding approval key is refused with the documented legacy 403 before any database call`, async () => {
      const c = { ...CALLERS[caller], permissions: { ...CALLERS[caller].permissions, manage_admins: true } }; CALLERS[caller] = c;
      for (const permissions of [{ operating_funds_controller: true }, { operating_funds_founder: true, view_money_integrity: true }, { operating_funds_controller: "true" }]) {
        const r = await call(caller, "POST", "/admin/roles", { name: "Funding Approver", permissions });
        expect(r.status, JSON.stringify(r.json)).toBe(403); expect(r.json.code).toBe("LEGACY_ADMIN_ROUTE_DISABLED");
      }
      expect(rec.calls).toEqual([]);                                                       // not even a read
      expect(rec.rpcs).toEqual([]);
    });
    it.skipIf(!adminLoaded())(`[${caller}] POST /admin/grant into a funding-approval role is refused with the documented legacy 403; nothing is read or written`, async () => {
      for (const roleId of [PROTECTED_CONTROLLER, PROTECTED_FOUNDER]) {
        const r = await call(caller, "POST", "/admin/grant", { userId: ADMIN_USER, roleId });
        expect(r.status, JSON.stringify(r.json)).toBe(403); expect(r.json.code).toBe("LEGACY_ADMIN_ROUTE_DISABLED");
      }
      expect(rec.calls).toEqual([]);
      expect(rec.rpcs).toEqual([]);
    });
  }
  it.skipIf(!adminLoaded())("creating an ordinary role, granting access and revoking access through the legacy routes no longer work, even for the owner wildcard; no write happens", async () => {
    const created = await call("owner", "POST", "/admin/roles", { name: "Support Lead", permissions: { view_support: true } });
    expect(created.status, JSON.stringify(created.json)).toBe(403); expect(created.json.code).toBe("LEGACY_ADMIN_ROUTE_DISABLED");
    const granted = await call("owner", "POST", "/admin/grant", { userId: ADMIN_USER, roleId: PLAIN });
    expect(granted.status, JSON.stringify(granted.json)).toBe(403); expect(granted.json.code).toBe("LEGACY_ADMIN_ROUTE_DISABLED");
    const revoked = await call("owner", "POST", `/admin/revoke/${ADMIN_USER}`, { reason: "legacy revoke attempt" });
    expect(revoked.status, JSON.stringify(revoked.json)).toBe(403); expect(revoked.json.code).toBe("LEGACY_ADMIN_ROUTE_DISABLED");
    expect(writes()).toEqual([]); expect(rec.calls).toEqual([]); expect(rec.rpcs).toEqual([]);
  });
});
