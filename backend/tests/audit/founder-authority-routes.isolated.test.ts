import { describe, it, expect, vi, beforeAll, afterAll, beforeEach, afterEach } from "vitest";
import express from "express";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";

// ISOLATED (Day 45): the REAL /admin/staff router over a RECORDING stand-in for the database. No network, no real database.
// PROVES (backend behaviour only): the invitation lifetime setting is validated BEFORE any token exists; a founder seat is refused for any role but founder_owner before any write; the three authority routes pass ONLY the
// authenticated caller's id (never a body-supplied actor or an owner flag that could matter) and relay the database's founder-protection refusals as clean 403s.
// DOES NOT PROVE: what the database does (that is backend/tests/audit/sql/founder_authority_protection.sql + the concurrency script, run on the disposable database).

const rec = vi.hoisted(() => ({
  inserts: [] as Array<{ table: string; payload: Record<string, unknown> }>,
  rpcs: [] as Array<{ fn: string; args: Record<string, unknown> }>,
  roles: {} as Record<string, { id: string; name: string; permissions: Record<string, boolean> }>,
  seat: { status: "unassigned" } as { status: string },
  rpcOutcome: "revoked",
}));

vi.mock("../../src/lib/supabase", () => {
  const chain = (table: string) => {
    const st = { table, mode: "select", filters: {} as Record<string, unknown>, payload: undefined as unknown };
    const resolveOp = () => {
      if (st.mode === "insert") { rec.inserts.push({ table, payload: st.payload as Record<string, unknown> }); return { data: { id: "inv-1" }, error: null }; }
      if (table === "admin_roles" && st.mode === "select") return { data: rec.roles[String(st.filters.id)] ?? null, error: null };
      if (table === "founder_positions" && st.mode === "select") return { data: rec.seat, error: null };
      return { data: null, error: null };
    };
    const p: any = new Proxy(function () { /* callable */ }, {
      get(_t, prop) {
        if (prop === "then") return (res: any, rej: any) => Promise.resolve(resolveOp()).then(res, rej);
        return (...args: any[]) => { const m = String(prop); if (["insert", "update", "upsert", "delete"].includes(m)) { st.mode = m; st.payload = args[0]; } if (m === "eq") st.filters[args[0]] = args[1]; return p; };
      },
    });
    return p;
  };
  const supabase = { from: (t: string) => chain(t), rpc: async (fn: string, args: Record<string, unknown>) => { rec.rpcs.push({ fn, args }); return { data: { outcome: rec.rpcOutcome }, error: null }; } };
  return { supabase, createAuthClient: () => supabase };
});
vi.mock("../../src/lib/audit", () => ({ recordAudit: async () => true, AuditUnavailableError: class AuditUnavailableError extends Error {} }));
vi.mock("../../src/lib/security", async (orig) => ({ ...(await orig<typeof import("../../src/lib/security")>()), logAdminAction: async () => undefined }));

import adminStaffRoutes from "../../src/routes/adminStaff";
import { resolveInvitationTtlHours, DEFAULT_INVITATION_TTL_HOURS, MAX_INVITATION_TTL_HOURS } from "../../src/lib/staffInvitationTtl";

const FOUNDER_ROLE = "11111111-1111-4111-8111-111111111111";
const OTHER_OWNER_ROLE = "22222222-2222-4222-8222-222222222222";
const ORDINARY_ROLE = "33333333-3333-4333-8333-333333333333";
const TARGET = "44444444-4444-4444-8444-444444444444";
const CALLER_ID = "00000000-0000-4000-8000-00000000c0de";

let server: Server; let base = "";
beforeAll(async () => {
  const app = express(); app.use(express.json());
  app.use((req, _res, next) => { (req as any).adminRole = { name: "owner", permissions: { "*": true } }; (req as any).userId = CALLER_ID; next(); });
  app.use("/admin/staff", adminStaffRoutes);
  await new Promise<void>((r) => { server = app.listen(0, "127.0.0.1", () => r()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => { await new Promise<void>((r) => server.close(() => r())); });
const savedTtl = process.env.STAFF_INVITATION_TTL_HOURS;
beforeEach(() => {
  rec.inserts.length = 0; rec.rpcs.length = 0; rec.seat = { status: "unassigned" }; rec.rpcOutcome = "revoked";
  rec.roles = {
    [FOUNDER_ROLE]: { id: FOUNDER_ROLE, name: "founder_owner", permissions: { "*": true } },
    [OTHER_OWNER_ROLE]: { id: OTHER_OWNER_ROLE, name: "ZZ other owner", permissions: { "*": true } },
    [ORDINARY_ROLE]: { id: ORDINARY_ROLE, name: "ordinary", permissions: { manage_support: true } },
  };
  delete process.env.STAFF_INVITATION_TTL_HOURS;
});
afterEach(() => { if (savedTtl === undefined) delete process.env.STAFF_INVITATION_TTL_HOURS; else process.env.STAFF_INVITATION_TTL_HOURS = savedTtl; });

const call = async (method: string, p: string, body?: unknown) => {
  const r = await fetch(base + p, { method, headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, json: (await r.json().catch(() => ({}))) as Record<string, any> };   // eslint-disable-line @typescript-eslint/no-explicit-any
};

describe("invitation lifetime setting (unit)", () => {
  it("unset -> the documented 72 hour default", () => { expect(resolveInvitationTtlHours(undefined)).toEqual({ ok: true, hours: 72 }); expect(DEFAULT_INVITATION_TTL_HOURS).toBe(72); expect(MAX_INVITATION_TTL_HOURS).toBe(168); });
  it("accepts a plain whole number of hours from 1 to 168", () => { for (const v of ["1", "24", "72", "168"]) expect(resolveInvitationTtlHours(v)).toEqual({ ok: true, hours: Number(v) }); });
  it("refuses empty, NaN-like, malformed, zero, negative, fractional, hex, exponent and oversized values", () => {
    for (const v of ["", " ", "NaN", "abc", "72h", "-5", "0", "00", "1.5", "0x10", "1e3", "+72", "72 ", " 72", "169", "1000", "99999", "٧٢"]) {
      const r = resolveInvitationTtlHours(v);
      expect(r.ok, `value ${JSON.stringify(v)}`).toBe(false);
    }
  });
});

describe("POST /admin/staff/invitations", () => {
  it("a malformed lifetime setting refuses the request BEFORE any token or write exists", async () => {
    for (const v of ["", "NaN", "0", "-5", "169", "72h", "1e3"]) {
      process.env.STAFF_INVITATION_TTL_HOURS = v; rec.inserts.length = 0;
      const r = await call("POST", "/admin/staff/invitations", { email: "someone@example.test", roleId: ORDINARY_ROLE });
      expect(r.status, `value ${JSON.stringify(v)}`).toBe(500);
      expect(r.json.code).toBe("STAFF_INVITATION_TTL_INVALID");
      expect(r.json.token).toBeUndefined();
      expect(rec.inserts).toEqual([]);
    }
  });
  it("unset lifetime -> the invitation expires in 72 hours and stores only a token HASH", async () => {
    const before = Date.now();
    const r = await call("POST", "/admin/staff/invitations", { email: "someone@example.test", roleId: ORDINARY_ROLE });
    expect(r.status, JSON.stringify(r.json)).toBe(201);
    const ins = rec.inserts.find((i) => i.table === "staff_invitations")!.payload;
    const hours = (new Date(String(ins.expires_at)).getTime() - before) / 3_600_000;
    expect(hours).toBeGreaterThan(71.99); expect(hours).toBeLessThan(72.01);
    expect(typeof r.json.token).toBe("string"); expect(String(r.json.token).length).toBeGreaterThanOrEqual(43);   // 32 random bytes, base64url
    expect(ins.token_hash).toMatch(/^[0-9a-f]{64}$/); expect(JSON.stringify(ins)).not.toContain(String(r.json.token));
    expect(ins.invited_by).toBe(CALLER_ID);
  });
  it("168 hours is the largest accepted lifetime", async () => {
    process.env.STAFF_INVITATION_TTL_HOURS = "168";
    const before = Date.now();
    const r = await call("POST", "/admin/staff/invitations", { email: "someone@example.test", roleId: ORDINARY_ROLE });
    expect(r.status).toBe(201);
    const hours = (new Date(String(rec.inserts[0].payload.expires_at)).getTime() - before) / 3_600_000;
    expect(hours).toBeGreaterThan(167.99); expect(hours).toBeLessThan(168.01);
  });
  it("a founder seat is refused for any role other than founder_owner (even another wildcard role); nothing is written", async () => {
    const r = await call("POST", "/admin/staff/invitations", { email: "someone@example.test", roleId: OTHER_OWNER_ROLE, position: "founder_1" });
    expect(r.status).toBe(400); expect(rec.inserts).toEqual([]);
  });
  it("(legitimate) a founder_owner invitation for a free seat is created", async () => {
    const r = await call("POST", "/admin/staff/invitations", { email: "chiuba369@example.test", roleId: FOUNDER_ROLE, position: "founder_1" });
    expect(r.status, JSON.stringify(r.json)).toBe(201); expect(rec.inserts.length).toBe(1);
  });
  it("an occupied seat is refused before any write", async () => {
    rec.seat = { status: "assigned" };
    const r = await call("POST", "/admin/staff/invitations", { email: "someone@example.test", roleId: FOUNDER_ROLE, position: "founder_1" });
    expect(r.status).toBe(409); expect(rec.inserts).toEqual([]);
  });
});

describe("authority routes: only the authenticated caller is passed; founder refusals are relayed as 403", () => {
  it("revoke sends p_actor = the authenticated user, ignores any body-supplied actor/owner flag, and relays founder_protected as 403", async () => {
    rec.rpcOutcome = "founder_protected";
    const r = await call("POST", `/admin/staff/members/${TARGET}/revoke`, { reason: "a sufficiently long reason", p_actor: "99999999-9999-4999-8999-999999999999", p_actor_is_owner: true, actorId: "x" });
    expect(r.status).toBe(403); expect(r.json.success).toBe(false); expect(r.json.outcome).toBe("founder_protected");
    expect(rec.rpcs.length).toBe(1); expect(rec.rpcs[0].fn).toBe("revoke_staff_access");
    expect(rec.rpcs[0].args.p_actor).toBe(CALLER_ID);
    expect(Object.keys(rec.rpcs[0].args).sort()).toEqual(["p_actor", "p_admin_user_id", "p_reason"]);
  });
  it("role change relays founder_protected and founder_role_via_invitation_only as 403 and passes only the authenticated actor", async () => {
    for (const out of ["founder_protected", "founder_role_via_invitation_only", "actor_not_authorised"]) {
      rec.rpcOutcome = out; rec.rpcs.length = 0;
      const r = await call("POST", `/admin/staff/members/${TARGET}/role`, { roleId: ORDINARY_ROLE, reason: "a sufficiently long reason", actorId: "x" });
      expect(r.status, out).toBe(403); expect(r.json.success).toBe(false);
      expect(rec.rpcs[0].fn).toBe("change_staff_role"); expect(rec.rpcs[0].args.p_actor).toBe(CALLER_ID);
    }
  });
  it("permission edit relays founder_role_protected as 403", async () => {
    rec.rpcOutcome = "founder_role_protected";
    const r = await call("PUT", `/admin/staff/roles/${FOUNDER_ROLE}/permissions`, { permissions: { manage_support: true }, reason: "a sufficiently long reason" });
    expect(r.status).toBe(403); expect(r.json.outcome).toBe("founder_role_protected"); expect(rec.rpcs[0].fn).toBe("update_role_permissions"); expect(rec.rpcs[0].args.p_actor).toBe(CALLER_ID);
  });
  it("(legitimate) an ordinary revoke still answers 200", async () => {
    rec.rpcOutcome = "revoked";
    const r = await call("POST", `/admin/staff/members/${TARGET}/revoke`, { reason: "a sufficiently long reason" });
    expect(r.status).toBe(200); expect(r.json.success).toBe(true);
  });
});
