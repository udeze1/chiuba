import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest";
import express from "express";
import fs from "node:fs";
import path from "node:path";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";

// ISOLATED (no network, no database). Day 33: the remaining backend surfaces of the strict wildcard rule, which had NO test:
//   1. GET /admin/ops/me  `superAdmin`            2. the operating-funds read gate (GET /admin/operating-funds/policy) stays "*"-only, Boolean true only
//   3. the owner flag the staff routes hand to the database functions (p_actor_is_owner)
//   4. TypeScript agrees, value for value, with what the APPLIED Chiuba-dev SQL answered on Day 32 (fixture generated from the Day 32 read-only result).
// What it does NOT prove: a live HTTP run with real tokens (the live Day 33 companion does that on disposable V).
const rec = vi.hoisted(() => ({ rpcs: [] as Array<{ fn: string; args: Record<string, unknown> }>, policyReads: 0 }));
vi.mock("../../src/lib/supabase", () => {
  const chain: any = new Proxy(function () { /* callable */ }, { get(_t, prop) { if (prop === "then") return (res: any) => Promise.resolve({ data: { permissions: {} }, error: null }).then(res); return () => chain; } });
  return { supabase: { from: () => chain, rpc: async (fn: string, args: Record<string, unknown>) => { rec.rpcs.push({ fn, args }); return { data: { outcome: "updated", success: true }, error: null }; } } };
});
vi.mock("../../src/lib/forwardedUserRpc", () => ({ callAsSignedInUser: async (_req: unknown, fn: string, args: Record<string, unknown>) => { rec.rpcs.push({ fn, args }); return { ok: true, data: { outcome: "updated" } }; } }));
vi.mock("../../src/lib/audit", () => ({ recordAudit: async () => undefined, AuditUnavailableError: class extends Error {} }));
vi.mock("../../src/lib/operatingPolicy", () => ({ getOperatingSpendContext: async () => { rec.policyReads++; return null; }, describeDiscretionary: () => "n/a" }));
vi.mock("../../src/lib/platformAccounts", () => ({ getChiubaOperatingAccount: async () => null, getSuspenseAccount: async () => null, getMfbMirrorAccount: async () => null }));
vi.mock("../../src/lib/treasury", async (orig) => ({ ...(await orig() as object), recordLiquidityEvent: async () => undefined }));
vi.mock("../../src/lib/userScopedClient", () => ({ rpcAsCaller: async () => ({ data: null, error: null }) }));

import staffRouter from "../../src/routes/adminStaff";
import opsRouter from "../../src/routes/adminOps";
import fundsRouter from "../../src/routes/adminOperatingFunds";
import { grantsWildcard, malformedWildcardKeys } from "../../src/lib/security";

let role: { name: string; permissions: Record<string, unknown> } | null = null;
let server: Server; let base = "";
beforeAll(async () => {
  const app = express(); app.use(express.json());
  app.use((req, _res, next) => { (req as any).adminRole = role; (req as any).userId = "actor-1"; next(); });
  app.use("/admin/staff", staffRouter); app.use("/admin/ops", opsRouter); app.use("/admin/operating-funds", fundsRouter);
  await new Promise<void>((r) => { server = app.listen(0, "127.0.0.1", () => r()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((r) => server.close(() => r())));
beforeEach(() => { rec.rpcs.length = 0; rec.policyReads = 0; role = null; });

describe("GET /admin/ops/me  superAdmin", () => {
  it.each([
    ["Boolean true *", { "*": true }, true], ["Boolean true all", { all: true }, true], ["Boolean false *", { "*": false }, false], ["string true *", { "*": "true" }, false], ["string false *", { "*": "false" }, false],
    ["number 1 all", { all: 1 }, false], ["null *", { "*": null }, false], ["empty string all", { all: "" }, false], ["array *", { "*": [true] }, false], ["explicit only", { manage_support: true }, false],
  ])("%s", async (_l, perms, want) => {
    role = { name: "r", permissions: perms as Record<string, unknown> };
    const b = await (await fetch(`${base}/admin/ops/me`)).json() as { superAdmin: boolean; permissions: string[] };
    expect(b.superAdmin).toBe(want);
    expect(b.permissions).toEqual(Object.keys(perms).filter((k) => (perms as Record<string, unknown>)[k] === true));   // the explicit list is unchanged (Boolean-true keys only)
  });
});

describe("operating-funds read gate stays '*'-only and Boolean-only", () => {
  const get = async (perms: Record<string, unknown>) => { role = { name: "r", permissions: perms }; return fetch(`${base}/admin/operating-funds/policy`); };
  it("allows Boolean true '*' (reaches the handler)", async () => { expect((await get({ "*": true })).status).toBe(200); expect(rec.policyReads).toBe(1); });
  it.each([["all: true is NOT enough (unchanged *-only behaviour)", { all: true }], ["'*' false", { "*": false }], ["'*' string true", { "*": "true" }], ["'*' number 1", { "*": 1 }], ["'*' null", { "*": null }], ["'*' array", { "*": [true] }], ["no wildcard, no key", { manage_support: true }]])(
    "refuses %s with 403 and never reaches the handler", async (_l, perms) => { const r = await get(perms); expect(r.status).toBe(403); expect(rec.policyReads).toBe(0); });
  it("explicit keys still open it, a wildcard is not needed", async () => {
    for (const k of ["manage_operating_funds", "operating_funds_founder", "operating_funds_controller", "view_money_integrity", "view_financial_trace"]) { rec.policyReads = 0; expect((await get({ [k]: true })).status, k).toBe(200); }
    expect((await get({ view_money_integrity: "true" })).status).toBe(403);
  });
});

describe("Day 58: the route hands the database NO owner flag, actor or permission claim (staff PUT permissions)", () => {
  const put = async (perms: Record<string, unknown>) => { role = { name: "r", permissions: { manage_admins: true, ...perms } }; return fetch(`${base}/admin/staff/roles/7d1c1f3e-6d0a-4c53-9a4b-0a1b2c3d4e5f/permissions`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ permissions: { manage_support: true }, reason: "day33 owner flag test" }) }); };
  it.each([["'*' true", { "*": true }, true], ["'all' true", { all: true }, true], ["'*' false", { "*": false }, false], ["'*' string true", { "*": "true" }, false], ["'all' number 1", { all: 1 }, false], ["no wildcard", {}, false]])(
    "%s -> only role, permissions and reason are sent (authority is derived by the database from the verified token)", async (_l, perms) => { const r = await put(perms); expect(r.status).toBe(200); expect(rec.rpcs[0].fn).toBe("staff_update_role_permissions"); expect(Object.keys(rec.rpcs[0].args).sort()).toEqual(["p_permissions", "p_reason", "p_role_id"]); });
});

describe("TypeScript agrees with the SQL that is APPLIED on Chiuba-dev (Day 32 fixture)", () => {
  const fx = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "fixtures", "security", "wildcard_sql_answers_chiuba_dev_2026-11-20.json"), "utf8")) as {
    helper_matrix_wildcard_grants: Array<{ key: string; value: string; grants: boolean }>; constraint_rule_matrix_accepts: Array<{ key: string; value: string; accepted: boolean }>; helper_missing_and_nonobject: Record<string, boolean>; };
  const VALUE: Record<string, unknown> = { true: true, false: false, str_true: "true", str_false: "false", num_1: 1, num_0: 0, json_null: null, empty_str: "", array: [true], object: { v: true } };
  it("the fixture covers both keys x 10 values", () => { expect(fx.helper_matrix_wildcard_grants).toHaveLength(20); expect(fx.constraint_rule_matrix_accepts).toHaveLength(20); });
  it("grantsWildcard == is_wildcard_permissions for every value", () => {
    for (const row of fx.helper_matrix_wildcard_grants) expect(grantsWildcard({ [row.key]: VALUE[row.value] }), `${row.key}=${row.value}`).toBe(row.grants);
  });
  it("malformedWildcardKeys is empty exactly when the CHECK constraint rule accepts", () => {
    for (const row of fx.constraint_rule_matrix_accepts) expect(malformedWildcardKeys({ [row.key]: VALUE[row.value] }).length === 0, `${row.key}=${row.value}`).toBe(row.accepted);
  });
  it("missing key / empty object / SQL NULL / array agree", () => {
    expect(grantsWildcard({ manage_support: true })).toBe(fx.helper_missing_and_nonobject.missing_key);
    expect(grantsWildcard({})).toBe(fx.helper_missing_and_nonobject.empty_object);
    expect(grantsWildcard(null)).toBe(fx.helper_missing_and_nonobject.null);
    expect(grantsWildcard(["*"])).toBe(fx.helper_missing_and_nonobject.array);
    expect(grantsWildcard({ "*": false, all: true })).toBe(fx.helper_missing_and_nonobject.both_one_valid);
  });
});
