import { describe, it, expect, vi, beforeEach } from "vitest";
import fs from "node:fs";
import path from "node:path";

// Evidence class: SIMULATED (in-memory tables, a faked SMS provider). Referral invitations are real SMS to a number the caller typed: a failed send must not be reported as sent or recorded, and the route must be bounded per user.
const m = vi.hoisted(() => ({ db: null as unknown as import("../helpers/memDb").MemDb, sms: { result: { success: true, providerReference: "X", status: "sent", failedReason: null } as Record<string, unknown>, throws: false, calls: [] as unknown[] }, events: [] as unknown[] }));
vi.mock("../../src/lib/supabase", async () => { const { MemDb } = await import("../helpers/memDb"); m.db = new MemDb(); const supabase = { from: (t: string) => m.db.from(t), rpc: async () => ({ data: null, error: null }), auth: { admin: {} } }; return { supabase, createAuthClient: () => supabase }; });
vi.mock("../../src/lib/notificationProviders", () => ({ notificationProviders: { sendSMS: async (p: unknown) => { m.sms.calls.push(p); if (m.sms.throws) throw new Error("TERMII_API_KEY is not set"); return m.sms.result; } } }));
vi.mock("../../src/lib/events", async (orig) => ({ ...(await orig<typeof import("../../src/lib/events")>()), emitEvent: async (e: unknown) => { m.events.push(e); return { id: "e" }; } }));
import { sendReferralInvitation } from "../../src/lib/referrals";

beforeEach(() => { m.db.reset(); m.sms.calls.length = 0; m.sms.throws = false; m.sms.result = { success: true, providerReference: "X", status: "sent", failedReason: null }; m.events.length = 0; m.db.rows("profiles").push({ user_id: "u1", referral_code: "ABC123", full_name: "Ada Obi" }); });

describe("referral invitation SMS", () => {
  it("a sent invitation is recorded once and reported as sent", async () => {
    const r = await sendReferralInvitation("u1", "08012345678"); expect(r).toEqual({ success: true }); expect(m.sms.calls).toHaveLength(1); expect(m.db.rows("referrals")).toHaveLength(1); expect(String((m.sms.calls[0] as { message: string }).message)).toContain("ABC123");
  });
  it("a provider refusal or timeout (success:false) is NOT reported as sent: nothing is recorded or emitted", async () => {
    m.sms.result = { success: false, providerReference: null, status: "failed", failedReason: "Termii SMS send timed out after 4000 ms" };
    const r = await sendReferralInvitation("u1", "08012345678"); expect(r).toMatchObject({ success: false, providerFailure: true }); expect(m.db.rows("referrals")).toHaveLength(0); expect(m.events).toHaveLength(0);
  });
  it("a provider that THROWS is handled the same way", async () => {
    m.sms.throws = true; const r = await sendReferralInvitation("u1", "08012345678"); expect(r).toMatchObject({ success: false, providerFailure: true }); expect(m.db.rows("referrals")).toHaveLength(0);
  });
  it("an invalid number sends nothing", async () => {
    const r = await sendReferralInvitation("u1", "123"); expect(r.success).toBe(false); expect(m.sms.calls).toHaveLength(0);
  });
  it("the route is bounded per user and answers a failed send as 502, not 201", () => {
    const route = fs.readFileSync(path.join(__dirname, "../../src/routes/referrals.ts"), "utf8");
    expect(route).toMatch(/router\.post\("\/invite", referralInviteLimiter,/); expect(route).toMatch(/providerFailure \? 502 : 400/);
  });
});

// ── The hourly limit: 10 invitations per user, counted in the SHARED store (Postgres rate_limit_hit), not in process memory ──
import express from "express";
import type { AddressInfo } from "node:net";
import { referralInviteLimiter } from "../../src/middleware/rateLimiter";
import { PostgresRateLimitStore, sharedStore } from "../../src/lib/rateLimitStore";

describe("referral invitation limit (10 per user per hour)", () => {
  it("the limiter is wired to the shared Postgres store with the 10 / hour values", () => {
    const src = fs.readFileSync(path.join(__dirname, "../../src/middleware/rateLimiter.ts"), "utf8");
    const block = src.slice(src.indexOf("export const referralInviteLimiter"), src.indexOf("// ── Statement generation"));
    expect(block).toContain('store:        sharedStore("referral-invite:")');
    expect(block).toMatch(/windowMs:\s+60 \* 60 \* 1000/); expect(block).toMatch(/max:\s+10,/); expect(block).toContain("keyGenerator: userKey");
  });
  it("under a test runner the store is the in-memory default; elsewhere it is the Postgres store with the referral prefix", () => {
    expect(sharedStore("referral-invite:")).toBeUndefined();
    const saved = { v: process.env.VITEST, n: process.env.NODE_ENV }; delete process.env.VITEST; process.env.NODE_ENV = "staging";
    try { const s = sharedStore("referral-invite:"); expect(s).toBeInstanceOf(PostgresRateLimitStore); expect((s as PostgresRateLimitStore).prefix).toBe("referral-invite:"); }
    finally { if (saved.v !== undefined) process.env.VITEST = saved.v; process.env.NODE_ENV = saved.n; }
  });
  it("over real HTTP: invitations 1 to 10 pass, the 11th is refused with 429, and another user is unaffected", async () => {
    const app = express(); app.use((req, _res, next) => { (req as unknown as { userId: string }).userId = String(req.headers["x-user"]); next(); });
    app.post("/invite", referralInviteLimiter, (_req, res) => { res.status(201).json({ ok: true }); });
    const srv = app.listen(0); const base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}/invite`;
    try {
      const codes: number[] = []; for (let i = 0; i < 11; i++) codes.push((await fetch(base, { method: "POST", headers: { "x-user": "limit-user-A" } })).status);
      expect(codes.slice(0, 10).every(c => c === 201)).toBe(true); expect(codes[10]).toBe(429);
      expect((await fetch(base, { method: "POST", headers: { "x-user": "limit-user-B" } })).status).toBe(201);
    } finally { await new Promise(r => srv.close(r)); }
  });
});
