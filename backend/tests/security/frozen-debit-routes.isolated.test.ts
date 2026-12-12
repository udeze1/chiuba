import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest";
import express from "express";
import fs from "node:fs";
import path from "node:path";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";

// ISOLATED (A1-A3 / W7, Day 82). The REAL frozen-debit router over spies: the explicit permission gate runs BEFORE any database call (a wildcard role, an unrelated role and a missing session never reach the database), the database refusals map to the
// right answers, consumption is off by default, and the router is mounted behind the administrator guard. The database behaviour itself (identity checks, state machine, audit, single use, concurrency) is proved by tests/security/frozen-debit-requests.live.test.ts.
const calls = { rpc: [] as string[], from: [] as string[], debit: 0 };
vi.mock("../../src/lib/supabase", () => ({ supabase: { rpc: async (n: string) => { calls.rpc.push(n); return { data: null, error: null }; }, from: (t: string) => { calls.from.push(t); throw new Error("the database must not be touched"); } } }));
vi.mock("../../src/lib/ledger", () => ({ debitAccount: async () => { calls.debit++; return {}; } }));

import router, { mapDbError, enabledTransactionTypes } from "../../src/routes/adminFrozenDebit";
const ROOT = path.resolve(__dirname, "../..");
let server: Server; let base = ""; let role: any; let uid: string | null;
beforeAll(async () => {
  const app = express(); app.use(express.json());
  app.use((req: any, _res, next) => { req.adminRole = role; req.userId = uid; next(); });
  app.use("/admin/frozen-debit", router);
  await new Promise<void>((r) => { server = app.listen(0, r); }); base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => { await new Promise((r) => server.close(r)); delete process.env.FROZEN_DEBIT_ENABLED_TRANSACTION_TYPES; });
beforeEach(() => { calls.rpc.length = 0; calls.from.length = 0; calls.debit = 0; uid = "11111111-1111-4111-8111-111111111111"; role = { name: "t", permissions: { authorise_frozen_debit: true } }; });
const ID = "22222222-2222-4222-8222-222222222222";
const all: Array<[string, string]> = [["POST", "/requests"], ["GET", "/requests"], ["GET", `/requests/${ID}`], ["POST", `/requests/${ID}/approve`], ["POST", `/requests/${ID}/reject`], ["POST", `/requests/${ID}/cancel`], ["POST", `/requests/${ID}/consume`], ["POST", `/requests/${ID}/sync`]];
const hit = (m: string, p: string) => fetch(`${base}/admin/frozen-debit${p}`, { method: m, headers: { "content-type": "application/json" }, body: m === "POST" ? JSON.stringify({ requesterId: "x", approverId: "y" }) : undefined });

describe("the permission gate runs before any database or ledger call, on every route", () => {
  it.each([["a wildcard role", { name: "w", permissions: { "*": true } }], ["the all alias", { name: "w", permissions: { all: true } }], ["an unrelated finance role", { name: "f", permissions: { reverse_transactions: true, finance_reconciliation: true } }], ["the string \"true\"", { name: "s", permissions: { authorise_frozen_debit: "true" } }], ["no role", null]])("%s is refused 403 on all eight routes", async (_n, r) => {
    role = r;
    for (const [m, p] of all) { const res = await hit(m, p); expect(res.status, `${m} ${p}`).toBe(403); expect((await res.json()).code).toBe("missing_permission"); }
    expect(calls.rpc).toEqual([]); expect(calls.from).toEqual([]); expect(calls.debit).toBe(0);
  });
  it("a holder without a session is refused 401 before the database", async () => {
    uid = null; const res = await hit("POST", "/requests"); expect(res.status).toBe(401); expect(calls.rpc).toEqual([]); expect(calls.from).toEqual([]);
  });
});

describe("input is validated before the database is called; identities in a body are never read", () => {
  it("a create request with bad input is refused 400 with no database call; a body requesterId is not forwarded (the rpc, when reached, carries the session)", async () => {
    const bad = await fetch(`${base}/admin/frozen-debit/requests`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ transactionId: "nope", accountId: ID, amount: 5, reason: "long enough reason", evidenceReference: "EV1" }) });
    expect(bad.status).toBe(400); expect(calls.rpc).toEqual([]);
    let seen: Record<string, unknown> = {};
    const mod: any = await import("../../src/lib/supabase"); mod.supabase.rpc = async (n: string, a: Record<string, unknown>) => { calls.rpc.push(n); seen = a; return { data: ID, error: null }; };
    const ok = await fetch(`${base}/admin/frozen-debit/requests`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ transactionId: ID, accountId: ID, amount: 200, reason: "court order ref 2026/114", evidenceReference: "EV1", purpose: "test_purpose", destinationAccountId: ID, requesterId: "99999999-9999-4999-8999-999999999999" }) });
    expect(ok.status).toBe(201); expect(seen.p_requester).toBe("11111111-1111-4111-8111-111111111111"); expect(JSON.stringify(seen)).not.toContain("99999999");
  });
  it("approve passes the SESSION as the approver whatever the body says", async () => {
    let seen: Record<string, unknown> = {}; const mod: any = await import("../../src/lib/supabase"); mod.supabase.rpc = async (n: string, a: Record<string, unknown>) => { seen = a; return { data: "authorised", error: null }; };
    const res = await fetch(`${base}/admin/frozen-debit/requests/${ID}/approve`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ note: "verified", approverId: "99999999-9999-4999-8999-999999999999", approver_id: "99999999-9999-4999-8999-999999999999" }) });
    expect(res.status).toBe(200); expect(seen.p_approver).toBe("11111111-1111-4111-8111-111111111111"); expect(JSON.stringify(seen)).not.toContain("99999999");
  });
});

describe("database refusals map to the right answers", () => {
  it.each([["CG054", 503, "unavailable_fewer_than_two_holders"], ["CG055", 403, "not_a_holder"], ["CG056", 409, "wrong_state"], ["CG057", 409, "purpose_not_permitted"], ["22023", 422, "invalid_request"], ["23505", 409, "duplicate_active_request"], ["XX000", 500, "database_error"], ["PGRST202", 500, "database_error"]])("%s -> %s %s (the 500 never leaks the message)", (c, status, code) => {
    const m = mapDbError({ code: c, message: "internal detail 4242" }); expect(m.status).toBe(status); expect(m.body.code).toBe(code);
    if (status === 500) expect(JSON.stringify(m.body)).not.toContain("4242");
  });
});

describe("consumption is OFF until the founder decides (A5) and the router is wired safely", () => {
  it("no transaction type is enabled by default; the list is read from the environment each time", () => {
    delete process.env.FROZEN_DEBIT_ENABLED_TRANSACTION_TYPES; expect(enabledTransactionTypes()).toEqual([]);
    process.env.FROZEN_DEBIT_ENABLED_TRANSACTION_TYPES = " withdrawal , bill ,"; expect(enabledTransactionTypes()).toEqual(["withdrawal", "bill"]); delete process.env.FROZEN_DEBIT_ENABLED_TRANSACTION_TYPES;
  });
  it("the router is mounted by admin.ts (behind the administrator guard) and the module never reads a requester or approver from the body, never grants a permission and never writes the request table directly", () => {
    const a = fs.readFileSync(path.join(ROOT, "src/routes/admin.ts"), "utf8"); expect(a).toMatch(/import frozenDebitRoutes from "\.\/adminFrozenDebit"/); expect(a).toMatch(/router\.use\("\/frozen-debit", frozenDebitRoutes\)/);
    const s = fs.readFileSync(path.join(ROOT, "src/routes/adminFrozenDebit.ts"), "utf8").split(/\r?\n/).filter((l) => !l.trim().startsWith("//")).join("\n");
    expect(s).not.toMatch(/b\.(requesterId|approverId)|body\??\.(requesterId|approverId|requester_id|approver_id)/); expect(s).not.toMatch(/\.insert\(|\.update\(|\.delete\(|admin_roles|admin_users/);
    expect(s).toMatch(/FROZEN_DEBIT_ENABLED_TRANSACTION_TYPES/); expect(s).toMatch(/consumption_not_enabled/);
  });
});

// Day 89: the GET routes are genuinely read-only, and the new request fields are required before any database call
describe("Day 89 hardening: read-only GETs and the complete binding input", () => {
  it("GET routes never call the synchronisation rpc or any write", async () => {
    const src = fs.readFileSync(path.join(ROOT, "src/routes/adminFrozenDebit.ts"), "utf8").split(/\r?\n/).filter((l) => !l.trim().startsWith("//")).join("\n");
    for (const m of src.matchAll(/router\.get\("[^"]+", async \(req, res\) => \{([\s\S]*?)\n\}\);/g)) { expect(m[1]).not.toMatch(/\bsync\(|\.rpc\(|\.insert\(|\.update\(|\.upsert\(|\.delete\(|debitAccount/); }
    expect((src.match(/router\.get\(/g) ?? []).length).toBe(2);
    expect(src).toMatch(/router\.post\("\/requests\/:id\/sync"/); expect(src).toMatch(/effectiveRequestStatus/);
  });
  it("a create request without purpose, destination or with a malformed original transaction is refused 400 before any database call", async () => {
    const send = (extra: Record<string, unknown>) => fetch(`${base}/admin/frozen-debit/requests`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ transactionId: ID, accountId: ID, amount: 200, reason: "court order ref 2026/114", evidenceReference: "EV1", ...extra }) });
    expect((await send({ destinationAccountId: ID })).status).toBe(400); expect((await send({ purpose: "test_purpose" })).status).toBe(400);
    expect((await send({ purpose: "Bad Purpose", destinationAccountId: ID })).status).toBe(400); expect((await send({ purpose: "test_purpose", destinationAccountId: ID, originalTransactionId: "nope" })).status).toBe(400);
    expect(calls.rpc).toEqual([]);
  });
  it("effectiveRequestStatus is display-only and correct", async () => {
    const { effectiveRequestStatus } = await import("../../src/lib/frozenDebitAuthority");
    const past = new Date(Date.now() - 60_000).toISOString(), future = new Date(Date.now() + 60_000).toISOString();
    expect(effectiveRequestStatus({ status: "requested", request_expires_at: past }, null)).toBe("expired"); expect(effectiveRequestStatus({ status: "requested", request_expires_at: future }, null)).toBe("requested");
    expect(effectiveRequestStatus({ status: "authorised" }, { consumed_at: past, expires_at: future })).toBe("consumed"); expect(effectiveRequestStatus({ status: "authorised" }, { consumed_at: null, expires_at: past })).toBe("expired");
    expect(effectiveRequestStatus({ status: "authorised" }, { consumed_at: null, expires_at: future })).toBe("authorised"); expect(effectiveRequestStatus({ status: "rejected" }, null)).toBe("rejected");
  });
});
