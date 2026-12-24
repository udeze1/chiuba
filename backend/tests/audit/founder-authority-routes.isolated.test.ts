import { describe, it, expect, vi, beforeAll, afterAll, beforeEach, afterEach } from "vitest";
import express from "express";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";

// ISOLATED (Day 45, rewritten Day 58): the REAL /admin/staff router over a RECORDING stand-in for the database and for the forwarded-token call. No network, no real database.
// PROVES (backend behaviour only): the invitation lifetime setting is validated BEFORE any token exists; a founder seat can never be requested from this route (stable 400, nothing sent to the database); every authority route
// sends the database ONLY the target, role / permissions and reason (never an actor, owner flag or permission claim: the database derives the actor from the verified token the route forwards); the route performs no
// service-role write; each database outcome (founder protection, wildcard and founder-role refusals, not pending, unavailable identity) is relayed with a stable status and no database text.
// DOES NOT PROVE: what the database does (backend/tests/audit/sql/* and the Day 58 matrix, run on the disposable database), and nothing about a real Supabase token.

const rec = vi.hoisted(() => ({
  writes: [] as Array<{ table: string; mode: string }>,
  rpcs: [] as Array<{ fn: string; args: Record<string, unknown> }>,
  roles: {} as Record<string, { id: string; name: string; permissions: Record<string, boolean> }>,
  outcome: { outcome: "revoked" } as Record<string, unknown>,
  failure: null as null | { httpStatus: number; code: string },
}));

vi.mock("../../src/lib/supabase", () => {
  const chain = (table: string) => {
    const st = { table, mode: "select", filters: {} as Record<string, unknown> };
    const p: any = new Proxy(function () { /* callable */ }, {
      get(_t, prop) {
        if (prop === "then") return (res: any, rej: any) => { if (st.mode !== "select") rec.writes.push({ table, mode: st.mode }); return Promise.resolve(table === "admin_roles" ? { data: rec.roles[String(st.filters.id)] ?? null, error: null } : { data: null, error: null }).then(res, rej); };
        return (...args: any[]) => { const m = String(prop); if (["insert", "update", "upsert", "delete"].includes(m)) st.mode = m; if (m === "eq") st.filters[args[0]] = args[1]; return p; };
      },
    });
    return p;
  };
  const supabase = { from: (t: string) => chain(t), rpc: async () => { throw new Error("the service-role client must not call any function from this route"); } };
  return { supabase, createAuthClient: () => supabase };
});
vi.mock("../../src/lib/forwardedUserRpc", () => ({
  callAsSignedInUser: async (_req: unknown, fn: string, args: Record<string, unknown>) => {
    rec.rpcs.push({ fn, args });
    if (rec.failure) return { ok: false, kind: "refused", ...rec.failure };
    return { ok: true, data: fn === "staff_create_invitation" && rec.outcome.outcome === "created" ? { outcome: "created", invitation_id: "inv-1", expires_at: "2099-01-01T00:00:00Z" } : rec.outcome };
  },
}));

import adminStaffRoutes from "../../src/routes/adminStaff";
import { resolveInvitationTtlHours, DEFAULT_INVITATION_TTL_HOURS, MAX_INVITATION_TTL_HOURS } from "../../src/lib/staffInvitationTtl";

const FOUNDER_ROLE = "11111111-1111-4111-8111-111111111111";
const ORDINARY_ROLE = "33333333-3333-4333-8333-333333333333";
const TARGET = "44444444-4444-4444-8444-444444444444";

let server: Server; let base = "";
beforeAll(async () => {
  const app = express(); app.use(express.json());
  app.use((req, _res, next) => { (req as any).adminRole = { name: "owner", permissions: { "*": true } }; (req as any).userId = "00000000-0000-4000-8000-00000000c0de"; next(); });
  app.use("/admin/staff", adminStaffRoutes);
  await new Promise<void>((r) => { server = app.listen(0, "127.0.0.1", () => r()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => { await new Promise<void>((r) => server.close(() => r())); });
const savedTtl = process.env.STAFF_INVITATION_TTL_HOURS;
beforeEach(() => {
  rec.writes.length = 0; rec.rpcs.length = 0; rec.outcome = { outcome: "revoked" }; rec.failure = null;
  rec.roles = { [FOUNDER_ROLE]: { id: FOUNDER_ROLE, name: "founder_owner", permissions: { "*": true } }, [ORDINARY_ROLE]: { id: ORDINARY_ROLE, name: "ordinary", permissions: { manage_support: true } } };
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
    for (const v of ["", " ", "NaN", "abc", "72h", "-5", "0", "00", "1.5", "0x10", "1e3", "+72", "72 ", " 72", "169", "1000", "99999", "٧٢"]) expect(resolveInvitationTtlHours(v).ok, `value ${JSON.stringify(v)}`).toBe(false);
  });
});

describe("POST /admin/staff/invitations", () => {
  it("a malformed lifetime setting refuses the request BEFORE any token or database call exists", async () => {
    for (const v of ["", "NaN", "0", "-5", "169", "72h", "1e3"]) {
      process.env.STAFF_INVITATION_TTL_HOURS = v; rec.rpcs.length = 0;
      const r = await call("POST", "/admin/staff/invitations", { email: "someone@example.test", roleId: ORDINARY_ROLE });
      expect(r.status, `value ${JSON.stringify(v)}`).toBe(500); expect(r.json.code).toBe("STAFF_INVITATION_TTL_INVALID"); expect(r.json.token).toBeUndefined(); expect(rec.rpcs).toEqual([]);
    }
  });
  it("unset lifetime -> the database is asked for 72 hours with a token HASH only; the response shows the token once", async () => {
    rec.outcome = { outcome: "created" };
    const r = await call("POST", "/admin/staff/invitations", { email: "Someone@Example.test", roleId: ORDINARY_ROLE });
    expect(r.status, JSON.stringify(r.json)).toBe(201);
    expect(rec.rpcs).toHaveLength(1); expect(rec.rpcs[0].fn).toBe("staff_create_invitation");
    expect(Object.keys(rec.rpcs[0].args).sort()).toEqual(["p_email", "p_role_id", "p_token_hash", "p_ttl_hours"]);   // no actor, no owner flag, no permission claim, no position
    expect(rec.rpcs[0].args.p_ttl_hours).toBe(72); expect(rec.rpcs[0].args.p_email).toBe("someone@example.test");
    expect(String(rec.rpcs[0].args.p_token_hash)).toMatch(/^[0-9a-f]{64}$/);
    expect(typeof r.json.token).toBe("string"); expect(String(r.json.token).length).toBeGreaterThanOrEqual(43);
    expect(JSON.stringify(rec.rpcs[0].args)).not.toContain(String(r.json.token));          // the raw token never reaches the database
    expect(rec.writes).toEqual([]);                                                          // and the service-role client wrote nothing
  });
  it("168 hours is the largest accepted lifetime", async () => {
    process.env.STAFF_INVITATION_TTL_HOURS = "168"; rec.outcome = { outcome: "created" };
    const r = await call("POST", "/admin/staff/invitations", { email: "someone@example.test", roleId: ORDINARY_ROLE });
    expect(r.status).toBe(201); expect(rec.rpcs[0].args.p_ttl_hours).toBe(168);
  });
  it("a founder seat can never be requested from this route: stable 400, nothing sent, nothing written (the route no longer has a seat branch)", async () => {
    for (const body of [{ email: "someone@example.test", roleId: FOUNDER_ROLE, position: "founder_1" }, { email: "someone@example.test", roleId: ORDINARY_ROLE, position: "founder_2" }, { email: "someone@example.test", roleId: FOUNDER_ROLE, position: "anything" }]) {
      const r = await call("POST", "/admin/staff/invitations", body);
      expect(r.status).toBe(400); expect(r.json.code).toBe("FOUNDER_SEAT_DATABASE_BOOTSTRAP_ONLY"); expect(r.json.success).toBe(false);
    }
    expect(rec.rpcs).toEqual([]); expect(rec.writes).toEqual([]);
  });
  it("database outcomes are relayed with stable statuses (founder or wildcard role: 403; unheld permission: 403; bad ttl or email: 400)", async () => {
    const cases: Array<[string, number]> = [["founder_role_database_owner_only", 403], ["wildcard_database_owner_only", 403], ["cannot_grant_unheld_permission", 403], ["role_not_found", 404], ["invalid_email", 400], ["invalid_ttl", 400]];
    for (const [outcome, status] of cases) { rec.outcome = { outcome }; const r = await call("POST", "/admin/staff/invitations", { email: "someone@example.test", roleId: ORDINARY_ROLE }); expect(r.status, outcome).toBe(status); expect(r.json.success).toBe(false); expect(r.json.token).toBeUndefined(); }
  });
  it("an identity the database refuses (not an active aal2 administrator) is a stable 403 with no database text; an expired token is a 401; a missing publishable key is a 503", async () => {
    for (const [httpStatus, code] of [[403, "STAFF_IDENTITY_REFUSED"], [401, "STAFF_IDENTITY_TOKEN_REJECTED"], [503, "STAFF_IDENTITY_NOT_CONFIGURED"]] as const) {
      rec.failure = { httpStatus, code }; const r = await call("POST", "/admin/staff/invitations", { email: "someone@example.test", roleId: ORDINARY_ROLE });
      expect(r.status).toBe(httpStatus); expect(r.json.code).toBe(code); expect(r.json.token).toBeUndefined(); expect(JSON.stringify(r.json)).not.toMatch(/permission denied|42501|SQLSTATE|function/i);
    }
  });
});

describe("authority routes: the database is told only the target, role / permissions and reason", () => {
  it("revoke sends exactly p_admin_user_id and p_reason (a body-supplied actor or owner flag is ignored) and relays founder_protected as 403", async () => {
    rec.outcome = { outcome: "founder_protected" };
    const r = await call("POST", `/admin/staff/members/${TARGET}/revoke`, { reason: "a sufficiently long reason", p_actor: "99999999-9999-4999-8999-999999999999", p_actor_is_owner: true, actorId: "x" });
    expect(r.status).toBe(403); expect(r.json.success).toBe(false); expect(r.json.outcome).toBe("founder_protected");
    expect(rec.rpcs).toHaveLength(1); expect(rec.rpcs[0].fn).toBe("staff_revoke_admin");
    expect(Object.keys(rec.rpcs[0].args).sort()).toEqual(["p_admin_user_id", "p_reason"]);
  });
  it("role change relays founder, wildcard and unheld-permission refusals as 403 and sends only target, role and reason", async () => {
    for (const out of ["founder_protected", "founder_role_via_invitation_only", "wildcard_database_owner_only", "cannot_grant_unheld_permission", "owner_only"]) {
      rec.outcome = { outcome: out }; rec.rpcs.length = 0;
      const r = await call("POST", `/admin/staff/members/${TARGET}/role`, { roleId: ORDINARY_ROLE, reason: "a sufficiently long reason", actorId: "x" });
      expect(r.status, out).toBe(403); expect(r.json.success).toBe(false);
      expect(rec.rpcs[0].fn).toBe("staff_change_member_role"); expect(Object.keys(rec.rpcs[0].args).sort()).toEqual(["p_admin_user_id", "p_reason", "p_role_id"]);
    }
  });
  it("permission edit relays founder_role_protected and wildcard_database_owner_only as 403 and sends only role, permissions and reason", async () => {
    for (const out of ["founder_role_protected", "wildcard_database_owner_only"]) {
      rec.outcome = { outcome: out }; rec.rpcs.length = 0;
      const r = await call("PUT", `/admin/staff/roles/${FOUNDER_ROLE}/permissions`, { permissions: { manage_support: true }, reason: "a sufficiently long reason" });
      expect(r.status).toBe(403); expect(r.json.outcome).toBe(out); expect(rec.rpcs[0].fn).toBe("staff_update_role_permissions");
      expect(Object.keys(rec.rpcs[0].args).sort()).toEqual(["p_permissions", "p_reason", "p_role_id"]);
    }
  });
  it("revoking an invitation: pending to revoked answers 200; an invitation that is no longer pending answers 409; the actor is never sent", async () => {
    const id = "55555555-5555-4555-8555-555555555555";
    rec.outcome = { outcome: "revoked" }; let r = await call("DELETE", `/admin/staff/invitations/${id}`); expect(r.status).toBe(200);
    expect(rec.rpcs[0].fn).toBe("staff_revoke_invitation"); expect(Object.keys(rec.rpcs[0].args).sort()).toEqual(["p_invitation_id", "p_reason"]);
    rec.outcome = { outcome: "not_pending", status: "accepted" }; r = await call("DELETE", `/admin/staff/invitations/${id}`); expect(r.status).toBe(409);
  });
  it("(legitimate) an ordinary revoke still answers 200", async () => {
    rec.outcome = { outcome: "revoked" };
    const r = await call("POST", `/admin/staff/members/${TARGET}/revoke`, { reason: "a sufficiently long reason" });
    expect(r.status).toBe(200); expect(r.json.success).toBe(true);
  });
  it("the route performs no service-role write for any authority change", async () => {
    rec.outcome = { outcome: "changed" };
    await call("POST", `/admin/staff/members/${TARGET}/role`, { roleId: ORDINARY_ROLE, reason: "a sufficiently long reason" });
    await call("PUT", `/admin/staff/roles/${ORDINARY_ROLE}/permissions`, { permissions: { manage_support: true }, reason: "a sufficiently long reason" });
    expect(rec.writes).toEqual([]);
  });
});
