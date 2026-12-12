import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest";
import express from "express";
import type { Server } from "http";
import type { AddressInfo } from "net";

// FAD-02 (approved: no silent alteration, state changes recorded, concurrent decisions never overwritten) applied to POST /admin/fraud/flags/:flagId/resolve. The REAL route of routes/admin.ts; SIMULATED: the database (in-memory), the audit writer, staff identity.
// Before this fix the route ignored the result of the update: a failed write still wrote an audit entry, emitted the recovery signal and answered "resolved"; and a flag that was already resolved could be "resolved" again (a second audit entry and a second positive signal).
// NOT shown: the real database, the DB trigger of the proposed FG-04 migration (which allows a status change only).
const mem = vi.hoisted(() => ({ db: null as unknown as import("../helpers/memDb").MemDb, audits: [] as { actionType: string; actorId?: string }[], perms: { resolve_fraud: true } as Record<string, boolean>, failUpdate: false, raceBeforeUpdate: false, failRead: false, events: 0 }));
vi.mock("../../src/lib/supabase", async () => {
  const { MemDb } = await import("../helpers/memDb"); mem.db = new MemDb();
  const supabase = {
    from: (t: string) => {
      const b = mem.db.from(t) as Record<string, any>;
      if (t !== "fraud_flags" && t !== "risk_flags") return b;
      const update = b.update, maybeSingle = b.maybeSingle;
      b.update = (p: Record<string, unknown>) => {
        if (mem.raceBeforeUpdate) for (const r of mem.db.rows(t)) r.status = "resolved";       // someone else resolved it between our read and our write
        const r = update(p); if (mem.failUpdate) r.then = (res: (v: unknown) => unknown) => Promise.resolve({ data: null, error: { message: "write failed" } }).then(res); return r;
      };
      b.maybeSingle = async () => (mem.failRead ? { data: null, error: { message: "read failed" } } : maybeSingle());
      return b;
    },
    rpc: async () => ({ data: null, error: null }), auth: { admin: {} },
  };
  return { supabase, createAuthClient: () => supabase };
});
vi.mock("../../src/lib/auditReliable", () => ({ auditIntentFirst: async () => ({ ok: true }), auditCompletion: async () => undefined, auditAsync: () => undefined, newAuditKey: () => "k", auditBestEffort: async (p: { actionType: string }) => { mem.audits.push(p); } }));
vi.mock("../../src/lib/events", async (orig) => ({ ...(await orig<typeof import("../../src/lib/events")>()), emitEvent: async () => { mem.events++; return { id: "e" }; } }));
import admin from "../../src/routes/admin";

let server: Server; let base = "";
beforeAll(async () => {
  const app = express(); app.use(express.json());
  app.use("/admin", (req, _res, next) => { Object.assign(req, { userId: "staff-1", adminRole: { name: "r", permissions: mem.perms } }); next(); }, admin);
  await new Promise<void>(r => { server = app.listen(0, "127.0.0.1", () => r()); }); base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>(r => server.close(() => r())));
const resolve = async (body: unknown = { reason: "reviewed" }) => { const r = await fetch(`${base}/admin/fraud/flags/f1/resolve`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }); return { status: r.status, body: await r.json() as Record<string, unknown> }; };
const flag = () => mem.db.rows("fraud_flags")[0] as Record<string, unknown>;
const seed = (status = "open") => mem.db.rows("fraud_flags").push({ id: "f1", user_id: "u1", flag_type: "velocity", status, metadata: { evidence: ["a"] } });
const resolveAudits = () => mem.audits.filter(a => a.actionType === "resolve_fraud_flag").length;
beforeEach(() => { mem.db.reset(); mem.audits.length = 0; mem.perms = { resolve_fraud: true }; mem.failUpdate = false; mem.raceBeforeUpdate = false; mem.failRead = false; mem.events = 0; });

describe("resolving a fraud flag", () => {
  it("an open flag is resolved once: status changes, the evidence is untouched, one audit entry, one event", async () => {
    seed(); const r = await resolve(); expect(r.status).toBe(200); expect(flag()).toMatchObject({ status: "resolved", metadata: { evidence: ["a"] }, flag_type: "velocity" }); expect(resolveAudits()).toBe(1); expect(mem.events).toBe(1);
  });
  it("a flag that is already resolved is refused with 409 and produces no second audit entry, event or signal", async () => {
    seed("resolved"); const r = await resolve(); expect(r.status).toBe(409); expect(r.body.code).toBe("FRAUD_FLAG_ALREADY_RESOLVED"); expect(resolveAudits()).toBe(0); expect(mem.events).toBe(0);
  });
  it("resolving twice in a row succeeds once and is refused the second time", async () => { seed(); expect((await resolve()).status).toBe(200); expect((await resolve()).status).toBe(409); expect(resolveAudits()).toBe(1); expect(mem.events).toBe(1); });
  it("a FAILED write is never reported as a resolution: 500, no audit entry, no event, the flag stays open", async () => {
    seed(); mem.failUpdate = true; const r = await resolve(); expect(r.status).toBe(500); expect(r.body.error).toMatch(/write failed/); expect(resolveAudits()).toBe(0); expect(mem.events).toBe(0); expect(flag().status).toBe("open");
  });
  it("a flag resolved by someone else between the read and the write is not 'resolved again': 409 FRAUD_FLAG_CHANGED, nothing recorded", async () => {
    seed(); mem.raceBeforeUpdate = true; const r = await resolve(); expect(r.status).toBe(409); expect(r.body.code).toBe("FRAUD_FLAG_CHANGED"); expect(resolveAudits()).toBe(0); expect(mem.events).toBe(0);
  });
  it("a failed read is an error, not 'not found'", async () => { seed(); mem.failRead = true; const r = await resolve(); expect(r.status).toBe(500); expect(r.body.error).toMatch(/read failed/); expect(flag().status).toBe("open"); });
  it("an unknown flag is 404; a missing reason is 400; a missing permission is 403 and changes nothing", async () => {
    expect((await resolve()).status).toBe(404); seed(); expect((await resolve({})).status).toBe(400); mem.perms = {}; expect((await resolve()).status).toBe(403); expect(flag().status).toBe("open");
  });
});

// The same defect existed in POST /admin/risk-flags/:flagId/resolve (a risk flag can be what holds an account): same fix, same expectations.
const resolveRisk = async (body: unknown = { reason: "reviewed" }) => { const r = await fetch(`${base}/admin/risk-flags/r1/resolve`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }); return { status: r.status, body: await r.json() as Record<string, unknown> }; };
const riskFlag = () => mem.db.rows("risk_flags")[0] as Record<string, unknown>;
const seedRisk = (status = "open") => mem.db.rows("risk_flags").push({ id: "r1", entity_type: "user", entity_id: "u1", status });
const riskAudits = () => mem.audits.filter(a => a.actionType === "resolve_risk_flag").length;
describe("resolving a risk flag", () => {
  beforeEach(() => { mem.perms = { manage_risk_flags: true }; });
  it("an open flag is resolved once, with one audit entry and one event", async () => { seedRisk(); expect((await resolveRisk()).status).toBe(200); expect(riskFlag().status).toBe("resolved"); expect(riskAudits()).toBe(1); expect(mem.events).toBe(1); });
  it("an already-resolved flag is 409 and records nothing; twice in a row works once", async () => {
    seedRisk("resolved"); const r = await resolveRisk(); expect(r.status).toBe(409); expect(r.body.code).toBe("RISK_FLAG_ALREADY_RESOLVED"); expect(riskAudits()).toBe(0); expect(mem.events).toBe(0);
    mem.db.reset(); seedRisk(); expect((await resolveRisk()).status).toBe(200); expect((await resolveRisk()).status).toBe(409); expect(riskAudits()).toBe(1);
  });
  it("a failed write is never reported as a resolution; a lost race is 409 RISK_FLAG_CHANGED; a failed read is an error", async () => {
    seedRisk(); mem.failUpdate = true; let r = await resolveRisk(); expect(r.status).toBe(500); expect(riskAudits()).toBe(0); expect(mem.events).toBe(0); expect(riskFlag().status).toBe("open"); mem.failUpdate = false;
    mem.raceBeforeUpdate = true; r = await resolveRisk(); expect(r.status).toBe(409); expect(r.body.code).toBe("RISK_FLAG_CHANGED"); expect(riskAudits()).toBe(0); mem.raceBeforeUpdate = false;
    mem.db.reset(); seedRisk(); mem.failRead = true; r = await resolveRisk(); expect(r.status).toBe(500); expect(riskFlag().status).toBe("open");
  });
  it("missing reason is 400; missing permission is 403; unknown flag is 404", async () => { expect((await resolveRisk()).status).toBe(404); seedRisk(); expect((await resolveRisk({})).status).toBe(400); mem.perms = {}; expect((await resolveRisk()).status).toBe(403); expect(riskFlag().status).toBe("open"); });
});
