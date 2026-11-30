import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest";
import express from "express";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";

// ISOLATED (no network, no real database). Day 31: the role-write path rejects malformed wildcard values with a CLEAR error BEFORE any database call, maps the database constraint's refusal to the same clear
// error, and changes nothing else about permission editing. The database constraint (admin_roles_wildcard_keys_boolean) is the final boundary and is proven on disposable V (tests/audit/sql/wildcard_constraint.sql).
const rec = vi.hoisted(() => ({ rpcs: [] as Array<{ fn: string; args: Record<string, unknown> }>, selects: 0, rpcError: null as null | { code?: string; message: string }, rpcData: { outcome: "updated", success: true } as Record<string, unknown> }));

vi.mock("../../src/lib/supabase", () => {
  const chain: any = new Proxy(function () { /* callable */ }, {
    get(_t, prop) {
      if (prop === "then") return (res: any) => Promise.resolve({ data: { permissions: {} }, error: null }).then(res);
      return (..._a: any[]) => { if (prop === "select") rec.selects++; return chain; };
    },
  });
  return { supabase: { from: () => chain, rpc: async (fn: string, args: Record<string, unknown>) => { rec.rpcs.push({ fn, args }); return rec.rpcError ? { data: null, error: rec.rpcError } : { data: rec.rpcData, error: null }; } } };
});
vi.mock("../../src/lib/forwardedUserRpc", () => ({ callAsSignedInUser: async (_req: unknown, fn: string, args: Record<string, unknown>) => { rec.rpcs.push({ fn, args }); const code = rec.rpcError?.code; if (rec.rpcError) return code === "23514" ? { ok: false, kind: "rejected", httpStatus: 400, code: "STAFF_ADMIN_REQUEST_REJECTED" } : { ok: false, kind: "error", httpStatus: 500, code: "STAFF_IDENTITY_UNAVAILABLE" }; return { ok: true, data: rec.rpcData }; } }));
vi.mock("../../src/lib/audit", () => ({ recordAudit: async () => undefined, AuditUnavailableError: class extends Error {} }));

import staffRouter from "../../src/routes/adminStaff";
import { malformedWildcardKeys } from "../../src/lib/security";

const ROLE = "7d1c1f3e-6d0a-4c53-9a4b-0a1b2c3d4e5f";
let server: Server; let base = "";
beforeAll(async () => {
  const app = express(); app.use(express.json());
  app.use((req, _res, next) => { (req as any).adminRole = { name: "ops", permissions: { manage_admins: true, manage_support: true } }; (req as any).userId = "actor-1"; next(); });
  app.use("/admin/staff", staffRouter);
  await new Promise<void>((r) => { server = app.listen(0, "127.0.0.1", () => r()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((r) => server.close(() => r())));
beforeEach(() => { rec.rpcs.length = 0; rec.selects = 0; rec.rpcError = null; });
const put = (permissions: unknown) => fetch(`${base}/admin/staff/roles/${ROLE}/permissions`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ permissions, reason: "day31 validation test" }) });

describe("malformedWildcardKeys (same invariant as the database constraint)", () => {
  it.each([
    ["string true", { "*": "true" }, ["*"]], ["string false", { "*": "false" }, ["*"]], ["number 1", { "*": 1 }, ["*"]], ["number 0", { all: 0 }, ["all"]], ["null", { "*": null }, ["*"]],
    ["empty string", { all: "" }, ["all"]], ["array", { "*": [true] }, ["*"]], ["object", { all: { v: true } }, ["all"]], ["both malformed", { "*": "x", all: 2 }, ["*", "all"]],
  ])("rejects %s", (_l, p, want) => expect(malformedWildcardKeys(p)).toEqual(want));
  it.each([
    ["true", { "*": true }], ["false", { "*": false }], ["all true", { all: true }], ["both Boolean", { "*": true, all: false }], ["neither key", { manage_support: true }], ["empty object", {}],
    ["unrelated non-Boolean permission values are NOT this rule's business", { manage_support: "yes", note: 1 }],
  ])("accepts %s", (_l, p) => expect(malformedWildcardKeys(p)).toEqual([]));
  it("non-object shapes are not judged by this helper", () => { for (const v of [null, undefined, "x", 1, [], ["*"]]) expect(malformedWildcardKeys(v)).toEqual([]); });
  it("an inherited key is not a stored key", () => expect(malformedWildcardKeys(Object.create({ "*": "true" }))).toEqual([]));
});

describe("PUT /admin/staff/roles/:id/permissions", () => {
  it.each([["string true", { "*": "true" }], ["string false", { "*": "false" }], ["number", { all: 1 }], ["null", { "*": null }], ["empty string", { all: "" }], ["array", { "*": [] }], ["object", { all: {} }]])(
    "refuses %s with a clear 400 and makes NO database call", async (_l, p) => {
      const r = await put(p); const b = await r.json() as Record<string, unknown>;
      expect(r.status).toBe(400); expect(b.code).toBe("INVALID_WILDCARD_VALUE"); expect(String(b.error)).toMatch(/true or false/);
      expect(rec.rpcs).toHaveLength(0); expect(rec.selects).toBe(0);
    });
  it("accepts Boolean wildcard keys and explicit permissions (reaches the RPC unchanged)", async () => {
    for (const p of [{ "*": false, manage_support: true }, { manage_support: true }, { all: false }]) {
      rec.rpcs.length = 0; const r = await put(p);
      expect(r.status).toBe(200); expect(rec.rpcs).toHaveLength(1); expect(rec.rpcs[0].fn).toBe("staff_update_role_permissions"); expect(rec.rpcs[0].args.p_permissions).toEqual(p);
    }
  });
  it("Day 58: only role, permissions and reason are sent; the actor and owner status are derived by the database from the verified token", async () => {
    await put({ manage_support: true });
    expect(Object.keys(rec.rpcs[0].args).sort()).toEqual(["p_permissions", "p_reason", "p_role_id"]); expect(rec.rpcs[0].args).toMatchObject({ p_role_id: ROLE });
  });
  it("a database check refusal (SQLSTATE 23514) that gets past the route pre-check is a stable 400 with no database text, not a 500", async () => {
    rec.rpcError = { code: "23514", message: 'new row for relation "admin_roles" violates check constraint "admin_roles_wildcard_keys_boolean"' };
    const r = await put({ manage_support: true }); const b = await r.json() as Record<string, unknown>;
    expect(r.status).toBe(400); expect(b.code).toBe("STAFF_ADMIN_REQUEST_REJECTED"); expect(JSON.stringify(b)).not.toMatch(/check constraint|admin_roles/);
  });
  it("any other database error is still a 500 (not swallowed)", async () => {
    rec.rpcError = { message: "boom" }; expect((await put({ manage_support: true })).status).toBe(500);
  });
});
