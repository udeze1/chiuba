import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest";
import express from "express";
import type { Server } from "http";
import type { AddressInfo } from "net";

// Wave 8: the REAL emergency-freeze and unfreeze routes of routes/admin.ts. SIMULATED: the database (in memory), the database functions (their SQL is NOT executed here) and the alert hand-off.
const h = vi.hoisted(() => ({ db: null as unknown as import("../helpers/memDb").MemDb, rpcs: [] as string[], rpcError: null as null | { code: string; message: string }, reached: true, matched: false as boolean | null }));
vi.mock("../../src/lib/supabase", async () => {
  const { MemDb } = await import("../helpers/memDb"); h.db = new MemDb();
  const supabase = { from: (t: string) => h.db.from(t), auth: { admin: {} }, rpc: async (fn: string) => { h.rpcs.push(fn); return h.rpcError ? { data: null, error: h.rpcError } : { data: { freeze_id: "f1" }, error: null }; } };
  return { supabase, createAuthClient: () => supabase };
});
vi.mock("../../src/lib/opsAlerts", () => ({ alertOpsAdmins: async () => ({ reachedAnyone: h.reached }) }));
vi.mock("../../src/lib/fraud", async (orig) => ({ ...(await orig<typeof import("../../src/lib/fraud")>()), hasRecordedSanctionsMatch: async () => h.matched }));
vi.mock("../../src/lib/events", async (orig) => ({ ...(await orig<typeof import("../../src/lib/events")>()), emitEvent: async () => ({ id: "e" }) }));

import admin from "../../src/routes/admin";

let server: Server; let base = ""; let perms: Record<string, boolean> = { freeze_user: true };
beforeAll(async () => {
  const app = express(); app.use(express.json());
  app.use("/admin", (req, _res, next) => { Object.assign(req, { userId: "staff-1", adminRole: { name: "ops", permissions: perms } }); next(); }, admin);
  await new Promise<void>(r => { server = app.listen(0, "127.0.0.1", () => r()); }); base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>(r => server.close(() => r())));
beforeEach(() => {
  h.db.reset(); h.rpcs = []; h.rpcError = null; h.reached = true; h.matched = false; perms = { freeze_user: true };
  h.db.rows("accounts").push({ id: "a1", owner_id: "u1", owner_type: "user", account_type: "user_main", account_status: "frozen" });
  h.db.rows("admin_users").push({ user_id: "staff-1", org_id: "o1", is_active: true });
});
const post = async (path: string, body: unknown) => { const r = await fetch(base + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }); return { status: r.status, body: await r.json() as Record<string, unknown> }; };
const freeze = (over: Record<string, unknown> = {}) => post("/admin/users/u1/emergency-freeze", { kind: "fraud", reason: "account takeover reported", evidence: "customer phoned support", ...over });

describe("emergency freeze", () => {
  it("freezes through the one database function and says delivery is not proven", async () => { const r = await freeze(); expect(r.body).toMatchObject({ frozen: true, alertAccepted: true }); expect(r.body.warning).toMatch(/not proven/); expect(h.rpcs).toEqual(["emergency_freeze_account"]); });
  it("alert fails: the freeze stands and the operator is told", async () => { h.reached = false; expect((await freeze()).body).toMatchObject({ frozen: true, alertAccepted: false }); });
  it.each([["PGRST202", 503], ["XX000", 500]])("function error %s: says NOT frozen", async (code, status) => { h.rpcError = { code, message: "x" }; const r = await freeze(); expect(r.status).toBe(status); expect(r.body.frozen).toBe(false); });
  it.each([{ kind: "other" }, { reason: "short" }, { evidence: "" }])("needs kind, reason and evidence (%o)", async (over) => { expect((await freeze(over)).status).toBe(400); expect(h.rpcs).toEqual([]); });
  it("needs the freeze permission", async () => { perms = {}; expect((await freeze()).status).toBe(403); expect(h.rpcs).toEqual([]); });
});
describe("unfreeze never lifts a sanctions hold", () => {
  const unfreeze = () => post("/admin/users/u1/unfreeze", { reason: "checked" });
  it("ordinary freeze: released as before", async () => { expect((await unfreeze()).status).toBe(200); expect(h.rpcs).toContain("set_account_status"); });
  it.each([["a recorded match", true], ["an unreadable record", null]])("refused for %s", async (_n, v) => { h.matched = v as boolean | null; expect((await unfreeze()).body.code).toBe("sanctions_hold"); expect(h.rpcs).toEqual([]); });
  it("refused for a sanctions emergency freeze", async () => { h.db.rows("emergency_account_freezes").push({ id: "f", user_id: "u1", kind: "sanctions" }); expect((await unfreeze()).body.code).toBe("sanctions_hold"); });
});
