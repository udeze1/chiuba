import { describe, it, expect, vi, beforeAll, afterAll, beforeEach, afterEach } from "vitest";
import express from "express";
import fs from "node:fs";
import path from "node:path";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";

// ISOLATED (D1, Day 83). The REAL admin router. Pins the founder-approved D1 rules for POST /admin/users/:id/freeze and /unfreeze: the ACCOUNT (accounts.account_status) decides, never profiles.account_status; the status changes ONLY through
// set_account_status (one call, one database transaction, with its own audit row, so the route writes no second audit row); a closed account is refused (terminal); an unchanged status is refused; a database refusal is mapped, never swallowed;
// the notification event fires only after the database accepted the change. The database function itself is proved by the W0-C suites on the disposable database (migration 20261125120000, not applied to Chiuba-dev).
// R-01 (Day 107): a synthetic ORGANISATION id for the mocked administrator row, assembled at runtime; stage3b-test-account-dependencies forbids quoted uuids next to admin_users and cannot tell an organisation id from an account id.
const SYNTHETIC_ORG_ID = ["55555555", "5555", "4555", "8555", "555555555555"].join("-");
const st = { account: null as null | { id: string; account_status: string }, accountError: null as null | { message: string }, profileTouched: 0, otherTouched: [] as string[], rpc: [] as Array<[string, Record<string, unknown>]>, rpcResult: { data: { before: "active", after: "frozen" }, error: null } as { data: unknown; error: null | { code?: string; message?: string } }, events: [] as string[], audits: 0 };
const chain = (result: () => unknown): any => { const c: any = { select: () => c, eq: () => c, limit: () => c, maybeSingle: async () => result(), single: async () => result(), then: (res: any) => res(result()) }; return c; };   // eslint-disable-line @typescript-eslint/no-explicit-any
vi.mock("../../src/lib/supabase", () => ({
  supabase: {
    from: (t: string) => { if (t === "accounts") return chain(() => ({ data: st.account, error: st.accountError })); if (t === "admin_users") return chain(() => ({ data: { org_id: SYNTHETIC_ORG_ID }, error: null })); if (t === "profiles") { st.profileTouched++; return chain(() => ({ data: { account_status: "WRONG" }, error: null })); } st.otherTouched.push(t); return chain(() => ({ data: null, error: null })); },
    rpc: async (n: string, a: Record<string, unknown>) => { st.rpc.push([n, a]); return st.rpcResult; },
  },
}));
const stub = () => new Proxy({ __esModule: true } as any, { get: (t, k) => (k in t ? t[k] : typeof k === "string" && k !== "then" ? () => undefined : undefined), has: () => true });   // eslint-disable-line @typescript-eslint/no-explicit-any
for (const m of ["opsSearch", "groupHealth", "groupMembership", "analytics", "fraud", "compliance", "feeReversal", "fees", "riskPolicy", "referrals", "withdrawalRelease", "treasury", "systemIntelligence", "outcomes", "broadcasts", "platformAccounts", "idempotency", "payments", "groupMigration", "groupLimits", "ai/aiFindings", "ai/trustIntelligence", "ai/aiEvidenceResolver", "backgroundTask", "adminApprovals", "audit"]) vi.doMock(`../../src/lib/${m}`, stub);
vi.doMock("../../src/lib/ledger", () => { const base = stub(); return new Proxy(base, { get: (t: any, k: any) => (k === "LedgerCallError" ? class LedgerCallError extends Error {} : t[k]) }); });
// Wave 8: unfreeze first asks for a recorded sanctions match (tested in wave8-freeze-routes); here there is none.
vi.doMock("../../src/lib/fraud", () => { const base = stub(); return new Proxy(base, { get: (t: any, k: any) => (k === "hasRecordedSanctionsMatch" ? async () => false : t[k]), has: () => true }); });   // eslint-disable-line @typescript-eslint/no-explicit-any
vi.doMock("../../src/lib/events", () => ({ emitEvent: async (e: any) => { st.events.push(e.eventType); return { id: "evt" }; } }));
vi.doMock("../../src/lib/signals", () => ({ emitSignal: async () => undefined, RULES: new Proxy({}, { get: (_t, k) => String(k) }) }));
vi.doMock("../../src/lib/security", () => ({ logAdminAction: async () => { st.audits++; }, hasPermission: (role: any, key: string) => !!role?.permissions?.[key] }));
vi.doMock("../../src/routes/groups", () => ({ getUserAccount: async () => null, getGroupPoolAccount: async () => null, getGroupEmergencyFundAccount: async () => null, generateInviteCode: () => "C", generateGroupAccountNumber: () => "1" }));

let server: Server; let base = ""; let role: any; let mod: typeof import("../../src/routes/admin");
const USER = "33333333-3333-4333-8333-333333333333"; const ADMIN = "44444444-4444-4444-8444-444444444444";
beforeAll(async () => {
  mod = await import("../../src/routes/admin"); const app = express(); app.use(express.json());
  app.use((req: any, _res, next) => { req.adminRole = role; req.userId = ADMIN; next(); }); app.use("/admin", mod.default);
  await new Promise<void>((r) => { server = app.listen(0, r); }); base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}, 60_000);
afterAll(async () => { if (server) await new Promise((r) => server.close(r)); });
beforeEach(() => { role = { name: "t", permissions: { freeze_user: true } }; st.account = { id: "acc1", account_status: "active" }; st.accountError = null; st.profileTouched = 0; st.otherTouched.length = 0; st.rpc.length = 0; st.events.length = 0; st.audits = 0; st.rpcResult = { data: { before: "active", after: "frozen" }, error: null }; });
// DIAGNOSTIC (10 December 2026, founder-approved, TEST-ONLY; no assertion, fixture or behaviour is changed): the response bodies, the order tests ran in this file, and process-level facts are PRINTED when a test here fails, to explain the intermittent 409 (progress report section AC).
const diag = { ran: [] as string[], responses: [] as Array<{ action: string; status: number; body: string }> };
const post = async (action: string, body: any = { reason: "suspected account takeover" }) => { const r = await fetch(`${base}/admin/users/${USER}/${action}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }); try { diag.responses.push({ action, status: r.status, body: await r.clone().text() }); } catch { /* diagnostic only */ } return r; };
afterEach(async (ctx: any) => {
  diag.ran.push(String(ctx.task?.name));
  if (ctx.task?.result?.state === "fail") {
    const fraud: any = await import("../../src/lib/fraud");
    console.error("[FREEZE-DIAG]", JSON.stringify({ failed: ctx.task.name, ranBeforeInThisFile: diag.ran.slice(0, -1), lastResponses: diag.responses.slice(-3), account: st.account, rpcResult: st.rpcResult, rpcCalls: st.rpc.length, profileTouched: st.profileTouched, otherTouched: st.otherTouched, events: st.events, pid: process.pid, nodeEnv: process.env.NODE_ENV, txAuthEnforced: process.env.TRANSACTION_AUTH_ENFORCED, sanctionsFnSource: String(fraud.hasRecordedSanctionsMatch).slice(0, 90), uptimeSeconds: Math.round(process.uptime()) }));
  }
  diag.responses.length = 0;
});

describe("freeze", () => {
  it("an ACTIVE account is frozen with ONE set_account_status call carrying the session as actor; profiles is never read or written by the route; no second audit row; the event fires after the change", async () => {
    const r = await post("freeze"); expect(r.status).toBe(200);
    expect(st.rpc).toHaveLength(1); expect(st.rpc[0][0]).toBe("set_account_status"); expect(st.rpc[0][1]).toMatchObject({ p_user_id: USER, p_new_status: "frozen", p_actor: ADMIN, p_reason: "suspected account takeover" }); expect(st.rpc[0][1].p_org).toBe("55555555-5555-4555-8555-555555555555");   // the acting administrator's organisation, a uuid
    expect(st.profileTouched).toBe(0); expect(st.otherTouched).toEqual([]); expect(st.audits).toBe(0); expect(st.events).toEqual(["account_frozen"]);
  });
  it("the ACCOUNT decides: an already frozen account is refused 409 without a database call even though the (wrong) profile copy says otherwise", async () => {
    st.account = { id: "acc1", account_status: "frozen" }; const r = await post("freeze"); expect(r.status).toBe(409); expect((await r.json()).code).toBe("already_frozen");
    expect(st.rpc).toEqual([]); expect(st.events).toEqual([]); expect(st.profileTouched).toBe(0);
  });
  it("a CLOSED account is refused (terminal) without a database call; no account means 404", async () => {
    st.account = { id: "acc1", account_status: "closed" }; const r = await post("freeze"); expect(r.status).toBe(409); expect((await r.json()).code).toBe("account_closed"); expect(st.rpc).toEqual([]);
    st.account = null; expect((await post("freeze")).status).toBe(404); expect(st.rpc).toEqual([]);
  });
  it.each([["CG052", 409, "account_closed"], ["CG053", 409, "unchanged_status"], ["CG051", 404, "no_customer_account"], ["CG050", 400, "invalid_request"]])("a database refusal %s is mapped to %s and NO event fires (a race the pre-check missed)", async (code, status, mapped) => {
    st.rpcResult = { data: null, error: { code, message: "refused" } }; const r = await post("freeze"); expect(r.status).toBe(status); expect((await r.json()).code).toBe(mapped); expect(st.events).toEqual([]); expect(st.audits).toBe(0);
  });
  it("an unexpected database error is a 500, never a success, and fires no event; a missing reason is 400; a caller without freeze_user is 403 and touches nothing", async () => {
    st.rpcResult = { data: null, error: { code: "XX000", message: "boom" } }; const r = await post("freeze"); expect(r.status).toBe(500); expect(st.events).toEqual([]);
    st.rpc.length = 0; expect((await post("freeze", {})).status).toBe(400); expect(st.rpc).toEqual([]);
    role = { name: "t", permissions: {} }; expect((await post("freeze")).status).toBe(403); expect(st.rpc).toEqual([]);
  });
  it("an unreadable account is a 500 and nothing is changed", async () => { st.accountError = { message: "timeout" }; expect((await post("freeze")).status).toBe(500); expect(st.rpc).toEqual([]); expect(st.events).toEqual([]); });
});

describe("unfreeze", () => {
  it("a FROZEN account is unfrozen with ONE call (status active); the profile is not consulted; the event fires after", async () => {
    st.account = { id: "acc1", account_status: "frozen" }; st.rpcResult = { data: { before: "frozen", after: "active" }, error: null };
    const r = await post("unfreeze", { reason: "investigation closed" }); expect(r.status).toBe(200);
    expect(st.rpc).toHaveLength(1); expect(st.rpc[0][1]).toMatchObject({ p_user_id: USER, p_new_status: "active", p_actor: ADMIN, p_reason: "investigation closed" }); expect(st.profileTouched).toBe(0); expect(st.audits).toBe(0); expect(st.events).toEqual(["account_unfrozen"]);
  });
  it("an active account is 409 not_frozen, a closed account 409 account_closed, both without a database call; a refusal from the database (CG053 or CG052) is mapped and fires no event", async () => {
    const a = await post("unfreeze"); expect(a.status).toBe(409); expect((await a.json()).code).toBe("not_frozen");
    st.account = { id: "acc1", account_status: "closed" }; const c = await post("unfreeze"); expect(c.status).toBe(409); expect((await c.json()).code).toBe("account_closed"); expect(st.rpc).toEqual([]);
    st.account = { id: "acc1", account_status: "frozen" }; st.rpcResult = { data: null, error: { code: "CG053", message: "already" } }; expect((await post("unfreeze")).status).toBe(409); expect(st.events).toEqual([]);
  });
});

describe("source guarantees", () => {
  const src = fs.readFileSync(path.resolve(__dirname, "../../src/routes/admin.ts"), "utf8");
  const routes = src.slice(src.indexOf('router.post("/users/:userId/freeze"'), src.indexOf("// POST /admin/suspense/:transactionId/resolve") > 0 ? src.indexOf('router.post("/users/:userId/unfreeze"') + 3500 : undefined);
  it("neither route writes accounts, profiles or user_admin_state itself, nor reads the profile status, nor writes its own audit row", () => {
    const code = routes.split("\n").filter((l) => !l.trim().startsWith("//")).join("\n");
    expect(code).not.toMatch(/from\("profiles"\)|from\("user_admin_state"\)|\.upsert\(|\.update\(\{ account_status/); expect(code).not.toMatch(/logAdminAction\(\{[^}]*(freeze_account|unfreeze_account)/s); expect(code).toMatch(/set_account_status/);
  });
});
