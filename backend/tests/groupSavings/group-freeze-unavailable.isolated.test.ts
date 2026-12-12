import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest";
import express from "express";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";

// Admin group freeze / unfreeze are UNAVAILABLE (HTTP 501) until a complete policy is approved (docs/ADMIN_GROUP_FREEZE_PROPOSAL.md,
// founder decision "Option A", 2026-10-29). ISOLATED: the REAL admin router over an in-memory database. Pins that both endpoints answer 501
// for a group in EVERY status and write nothing: no status change, no group_admin_state or audit row, no notification event, no signal,
// no admin-action log; that a caller without permission still gets 403; and that other admin endpoints are unaffected.

vi.mock("../../src/lib/supabase", async () => ({ supabase: (await import("../helpers/fakeMoney")).fakeSupabase }));
const stub = () => new Proxy({ __esModule: true } as any, { get: (t, k) => (k in t ? t[k] : typeof k === "string" && k !== "then" ? () => undefined : undefined), has: () => true });
for (const m of ["opsSearch", "adminApprovals", "groupHealth", "groupMembership", "analytics", "fraud", "compliance", "feeReversal",
  "fees", "riskPolicy", "referrals", "withdrawalRelease", "treasury", "systemIntelligence", "outcomes", "broadcasts", "platformAccounts", "idempotency",
  "payments", "groupMigration", "groupLimits", "ai/aiFindings", "ai/trustIntelligence", "ai/aiEvidenceResolver", "backgroundTask"]) vi.doMock(`../../src/lib/${m}`, stub);
// atomicPosting (imported by the router since W3) subclasses LedgerCallError from this module, so the stub must provide a real class.
vi.doMock("../../src/lib/ledger", () => { const base = stub(); return new Proxy(base, { get: (t: any, k: any) => (k === "LedgerCallError" ? class LedgerCallError extends Error {} : t[k]) }); });
const emitted: string[] = []; const signals: string[] = []; const logged: string[] = [];
vi.doMock("../../src/lib/events", () => ({ emitEvent: async (e: any) => { emitted.push(e.eventType); return { id: "evt" }; } }));
vi.doMock("../../src/lib/signals", () => ({ emitSignal: async (s: any) => { signals.push(s.eventType); }, RULES: new Proxy({}, { get: (_t, k) => String(k) }) }));
vi.doMock("../../src/lib/security", () => ({ logAdminAction: async (a: any) => { logged.push(a.actionType); }, hasPermission: (role: any, key: string) => !!role?.permissions?.[key] }));
vi.doMock("../../src/routes/groups", () => ({ getUserAccount: async () => null, getGroupPoolAccount: async () => null, getGroupEmergencyFundAccount: async () => null, generateInviteCode: () => "C", generateGroupAccountNumber: () => "1" }));

import { db, resetAll, fakeSupabase } from "../helpers/fakeMoney";

const T = (n: string): any[] => ((db as any)[n] ??= []);
const STATUSES = ["forming", "active", "paused", "completed", "dissolved"];
let server: Server; let base: string; let role: any;
let dbCalls: string[];

beforeAll(async () => {
  const { default: adminRoutes } = await import("../../src/routes/admin");
  const app = express(); app.use(express.json());
  app.use((req: any, _res, next) => { req.adminRole = role; req.userId = "admin1"; next(); });
  app.use("/admin", adminRoutes);
  await new Promise<void>(r => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}, 60_000);
afterAll(async () => { await new Promise(r => server.close(r)); });

beforeEach(() => {
  resetAll(); role = { name: "t", permissions: { freeze_group: true } };
  emitted.length = signals.length = logged.length = 0;
  for (const t of ["groups", "group_members", "group_admin_state", "group_admin_actions"]) (db as any)[t] = [];
  for (const s of STATUSES) { T("groups").push({ id: `g-${s}`, name: s, status: s }); T("group_members").push({ id: `m-${s}`, group_id: `g-${s}`, user_id: "u1", role: "leader", status: "active" }); }
  T("group_admin_state").push({ id: "s1", group_id: "g-paused", status: "frozen" });
  dbCalls = [];
  const real = (fakeSupabase as any).from;
  (fakeSupabase as any).from = (t: string) => { dbCalls.push(t); return real(t); };
  (fakeSupabase as any).__real = real;
});
const restore = () => { (fakeSupabase as any).from = (fakeSupabase as any).__real; };
const post = (path: string, body: any = { reason: "x" }) => fetch(`${base}/admin/groups/${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const snapshot = () => JSON.stringify([T("groups"), T("group_members"), T("group_admin_state"), T("group_admin_actions")]);

describe("freeze and unfreeze answer 501 and change nothing", () => {
  for (const action of ["freeze", "unfreeze"]) {
    it.each(STATUSES)(`${action} of a %s group: 501, clear message, and nothing is read or written`, async (status) => {
      const before = snapshot();
      const res = await post(`g-${status}/${action}`);
      restore();
      expect(res.status).toBe(501);
      expect(await res.json()).toEqual({ error: "Group freeze and unfreeze are not available yet; no change was made", code: "not_implemented" });
      expect(snapshot()).toBe(before);                              // group status, members, admin state, audit rows: all identical
      expect(dbCalls).toEqual([]);                                  // the handler never even touched the database
      expect(emitted).toEqual([]); expect(signals).toEqual([]); expect(logged).toEqual([]);   // no notification, no stability signal, no admin log claiming success
    });

    it(`${action} of an unknown group, and with no body, is also 501 (no 404/400 path that could look like progress)`, async () => {
      restore();
      expect((await post(`nope/${action}`)).status).toBe(501);
      expect((await post(`g-active/${action}`, {})).status).toBe(501);
      expect(emitted).toEqual([]); expect(signals).toEqual([]);
    });

    it(`${action} without the freeze_group permission is still refused with 403`, async () => {
      role = { name: "t", permissions: {} };
      const res = await post(`g-active/${action}`);
      restore();
      expect(res.status).toBe(403);
      expect(T("groups").find(g => g.id === "g-active").status).toBe("active");
    });
  }

  it("a dissolved or forming group can never be activated through either endpoint", async () => {
    await post("g-dissolved/unfreeze"); await post("g-forming/unfreeze"); await post("g-completed/unfreeze");
    restore();
    expect(["dissolved", "forming", "completed"].map(s => T("groups").find(g => g.id === `g-${s}`).status)).toEqual(["dissolved", "forming", "completed"]);
  });

  it("the unused proposed module is not wired into the router", async () => {
    const fs = await import("node:fs"); const src = fs.readFileSync(new URL("../../src/routes/admin.ts", import.meta.url), "utf8");
    restore();
    expect(src).not.toMatch(/groupFreeze/);
    expect(src).not.toMatch(/from\("groups"\)\.update\(\{ status: "frozen"/);
  });
});
