import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest";
import express from "express";
import fs from "node:fs";
import path from "node:path";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";

// ISOLATED (Day 60, no network, no real database): the REAL /admin/staff router over a RECORDING database stand-in. Proves, for the service-role reads that remain in routes/adminStaff.ts:
//   1. access control: the three list reads and every write route need the manage_admins permission; a caller without it gets 403 and the database is never touched;
//   2. data exposure: every list read names its columns (no "*"), and none selects an invitation's token hash;
//   3. error handling: a database error or an exception on a list read is one stable 500 with no database text, code or detail in the response;
//   4. fail-closed policy lookups: if the target role's permissions cannot be read, the Operating Funds pre-check cannot run, so the request is refused (503) and nothing is sent to the database function
//      (before Day 60 a failed lookup silently skipped the check);
//   5. the legitimate paths still work: lookups that succeed behave as before (the funding refusal still answers 403; an ordinary role proceeds to the database function).
// Does NOT prove: that the database grants these reads to the service role (it does: post-apply invariants 05, 06 and 09), or anything about real tokens.

const rec = vi.hoisted(() => ({
  selects: [] as Array<{ table: string; columns: string }>,
  rpcs: [] as Array<{ fn: string; args: Record<string, unknown> }>,
  mode: "ok" as "ok" | "error" | "throw",
  roleLookup: "ok" as "ok" | "error",
  roles: {} as Record<string, { permissions: Record<string, unknown> }>,
  logged: [] as unknown[],
}));

vi.mock("../../src/lib/logger", () => ({ logger: { info: () => undefined, warn: () => undefined, debug: () => undefined, error: (...a: unknown[]) => { rec.logged.push(a); } } }));
vi.mock("../../src/lib/supabase", () => {
  const chain = (table: string) => {
    const st = { table, columns: "", filters: {} as Record<string, unknown> };
    const result = () => {
      if (rec.mode === "throw") throw new Error("connection string postgres://secret@internal-host leaked");
      if (table === "admin_roles") {
        if (rec.roleLookup === "error") return { data: null, error: { code: "XX000", message: "relation admin_roles internal detail" } };
        return { data: rec.roles[String(st.filters.id)] ?? null, error: null };
      }
      if (rec.mode === "error") return { data: null, error: { code: "42P01", message: "relation \"staff_invitations\" does not exist (internal detail)" } };
      return { data: [{ id: "row-1" }], error: null };
    };
    const p: any = new Proxy(function () { /* callable */ }, {   // eslint-disable-line @typescript-eslint/no-explicit-any
      get(_t, prop) {
        if (prop === "then") return (res: any, rej: any) => { try { return Promise.resolve(result()).then(res, rej); } catch (e) { return Promise.reject(e).then(res, rej); } };   // eslint-disable-line @typescript-eslint/no-explicit-any
        return (...args: any[]) => {   // eslint-disable-line @typescript-eslint/no-explicit-any
          const m = String(prop);
          if (m === "select") { st.columns = String(args[0] ?? ""); rec.selects.push({ table, columns: st.columns }); }
          if (m === "eq") st.filters[args[0]] = args[1];
          if (m === "maybeSingle" || m === "single") return Promise.resolve().then(() => result());
          return p;
        };
      },
    });
    return p;
  };
  const supabase = { from: (t: string) => chain(t), rpc: async () => { throw new Error("the service-role client must not call any function from this route"); } };
  return { supabase, createAuthClient: () => supabase };
});
vi.mock("../../src/lib/forwardedUserRpc", () => ({
  callAsSignedInUser: async (_req: unknown, fn: string, args: Record<string, unknown>) => { rec.rpcs.push({ fn, args }); return { ok: true, data: { outcome: "updated", invitation_id: "inv-1", expires_at: "2099-01-01T00:00:00Z" } }; },
}));

import adminStaffRoutes from "../../src/routes/adminStaff";

const FUNDING_ROLE = "11111111-1111-4111-8111-111111111111";
const ORDINARY_ROLE = "33333333-3333-4333-8333-333333333333";
const TARGET = "44444444-4444-4444-8444-444444444444";
let caller: { permissions: Record<string, unknown> } | null = { permissions: { manage_admins: true } };

let server: Server; let base = "";
beforeAll(async () => {
  const app = express(); app.use(express.json());
  app.use((req, _res, next) => { (req as any).adminRole = caller; (req as any).userId = "00000000-0000-4000-8000-00000000c0de"; next(); });   // eslint-disable-line @typescript-eslint/no-explicit-any
  app.use("/admin/staff", adminStaffRoutes);
  await new Promise<void>((r) => { server = app.listen(0, "127.0.0.1", () => r()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => { await new Promise<void>((r) => server.close(() => r())); });
beforeEach(() => {
  rec.selects.length = 0; rec.rpcs.length = 0; rec.logged.length = 0; rec.mode = "ok"; rec.roleLookup = "ok";
  rec.roles = { [FUNDING_ROLE]: { permissions: { operating_funds_controller: true } }, [ORDINARY_ROLE]: { permissions: { manage_support: true } } };
  caller = { permissions: { manage_admins: true } };
});
const call = async (method: string, p: string, body?: unknown) => {
  const r = await fetch(base + p, { method, headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, text: await r.text() };
};
const LISTS = ["/admin/staff/members", "/admin/staff/positions", "/admin/staff/invitations"];

describe("access control", () => {
  it.each(LISTS)("GET %s needs manage_admins: no role, or a role without it, is 403 and the database is not touched", async (p) => {
    caller = null; const a = await call("GET", p);
    caller = { permissions: { manage_support: true } }; const b = await call("GET", p);
    expect(a.status).toBe(403); expect(b.status).toBe(403); expect(rec.selects).toEqual([]);
  });
  it("every write route is also gated, and a permitted caller reaches the database function", async () => {
    caller = { permissions: { manage_support: true } };
    const writes: Array<[string, string, unknown]> = [
      ["POST", "/admin/staff/invitations", { email: "a@example.test", roleId: ORDINARY_ROLE }],
      ["DELETE", `/admin/staff/invitations/${TARGET}`, {}],
      ["POST", `/admin/staff/members/${TARGET}/revoke`, { reason: "x" }],
      ["POST", `/admin/staff/members/${TARGET}/role`, { roleId: ORDINARY_ROLE, reason: "x" }],
      ["PUT", `/admin/staff/roles/${ORDINARY_ROLE}/permissions`, { permissions: { manage_support: true }, reason: "x" }],
    ];
    for (const [m, p, b] of writes) expect((await call(m, p, b)).status, `${m} ${p}`).toBe(403);
    expect(rec.rpcs).toEqual([]); expect(rec.selects).toEqual([]);
    caller = { permissions: { manage_admins: true } };
    expect((await call("PUT", `/admin/staff/roles/${ORDINARY_ROLE}/permissions`, { permissions: { manage_support: true }, reason: "x" })).status).toBe(200);
    expect(rec.rpcs.map((r) => r.fn)).toEqual(["staff_update_role_permissions"]);
  });
});

describe("data exposure: explicit columns, no token hash", () => {
  it("each list read names its columns (no *) and none selects token_hash; the invitations list is the only one on staff_invitations", async () => {
    for (const p of LISTS) expect((await call("GET", p)).status).toBe(200);
    expect(rec.selects.map((s) => s.table)).toEqual(["admin_users", "founder_positions", "staff_invitations"]);
    for (const s of rec.selects) { expect(s.columns).not.toContain("*"); expect(s.columns).not.toMatch(/token/i); expect(s.columns.length).toBeGreaterThan(5); }
  });
  it("source guard: no select in routes/adminStaff.ts uses * or names token_hash", () => {
    const src = fs.readFileSync(path.resolve(__dirname, "../../src/routes/adminStaff.ts"), "utf8");
    const selects = [...src.matchAll(/\.select\(("[^"]*")/g)].map((m) => m[1]);
    expect(selects.length).toBe(4);   // three list reads + the one shared role-permissions lookup
    for (const s of selects) { expect(s).not.toContain("*"); expect(s).not.toMatch(/token_hash/); }
  });
});

describe("error handling: one stable answer, no database text", () => {
  const SECRETS = /42P01|XX000|relation|does not exist|internal detail|postgres:\/\/|secret@|internal-host|connection string/i;
  it.each(LISTS)("GET %s: a database error is a stable 500", async (p) => {
    rec.mode = "error";
    const r = await call("GET", p);
    expect(r.status).toBe(500); expect(JSON.parse(r.text)).toEqual({ success: false, code: "STAFF_LIST_UNAVAILABLE", error: "The list could not be loaded. Please try again later." });
    expect(r.text).not.toMatch(SECRETS);
    expect(JSON.stringify(rec.logged)).not.toMatch(/internal detail|postgres:\/\//);   // logged by code only
  });
  it.each(LISTS)("GET %s: an exception is the same stable 500 (and never an unhandled rejection)", async (p) => {
    rec.mode = "throw";
    const r = await call("GET", p);
    expect(r.status).toBe(500); expect(JSON.parse(r.text).code).toBe("STAFF_LIST_UNAVAILABLE"); expect(r.text).not.toMatch(SECRETS);
    expect(JSON.stringify(rec.logged)).not.toMatch(/postgres:\/\/|secret@|internal-host/);
  });
});

describe("the funding-policy lookup fails closed", () => {
  it("a failed lookup refuses invitation, role change and permission edit with 503; nothing reaches the database function; no database text", async () => {
    rec.roleLookup = "error";
    const a = await call("POST", "/admin/staff/invitations", { email: "a@example.test", roleId: ORDINARY_ROLE });
    const b = await call("POST", `/admin/staff/members/${TARGET}/role`, { roleId: ORDINARY_ROLE, reason: "x" });
    const c = await call("PUT", `/admin/staff/roles/${ORDINARY_ROLE}/permissions`, { permissions: { manage_support: true }, reason: "x" });
    for (const r of [a, b, c]) { expect(r.status).toBe(503); expect(JSON.parse(r.text).code).toBe("STAFF_POLICY_CHECK_UNAVAILABLE"); expect(r.text).not.toMatch(/XX000|internal detail|admin_roles/); }
    expect(rec.rpcs).toEqual([]);
  });
  it("a lookup that succeeds still enforces the policy (funding role: 403) and still lets an ordinary role through to the database function", async () => {
    const funding = await call("POST", "/admin/staff/invitations", { email: "a@example.test", roleId: FUNDING_ROLE });
    expect(funding.status).toBe(403); expect(JSON.parse(funding.text).code).toBe("PROTECTED_FUNDING_PERMISSION"); expect(rec.rpcs).toEqual([]);
    const move = await call("POST", `/admin/staff/members/${TARGET}/role`, { roleId: FUNDING_ROLE, reason: "x" });
    expect(move.status).toBe(403);
    const grant = await call("PUT", `/admin/staff/roles/${ORDINARY_ROLE}/permissions`, { permissions: { operating_funds_controller: true }, reason: "x" });
    expect(grant.status).toBe(403); expect(rec.rpcs).toEqual([]);
    const ok = await call("POST", `/admin/staff/members/${TARGET}/role`, { roleId: ORDINARY_ROLE, reason: "x" });
    expect(ok.status).toBe(200); expect(rec.rpcs.map((r) => r.fn)).toEqual(["staff_change_member_role"]);
  });
  it("an unknown role (lookup succeeds, no row) is not refused here: the database function answers role_not_found", async () => {
    const r = await call("POST", `/admin/staff/members/${TARGET}/role`, { roleId: "55555555-5555-4555-8555-555555555555", reason: "x" });
    expect(r.status).toBe(200); expect(rec.rpcs.map((x) => x.fn)).toEqual(["staff_change_member_role"]);
  });
});

describe("the service-role client performs no write in this router", () => {
  it("source guard: no insert, update, upsert or delete on the service-role client in routes/adminStaff.ts", () => {
    const src = fs.readFileSync(path.resolve(__dirname, "../../src/routes/adminStaff.ts"), "utf8").split("\n").filter((l) => !/^\s*\/\//.test(l)).join("\n");
    expect(src).not.toMatch(/supabase\s*\.from\([^)]*\)\s*\.(insert|update|upsert|delete)\b/);
    expect(src).not.toMatch(/supabase\s*\.rpc\(/);
  });
});
