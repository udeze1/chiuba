import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest";
import express from "express";
import type { Server } from "http";
import type { AddressInfo } from "net";

// Onboarding Stage F4. Two layers:
//  1. the OTP limiters as middleware (memory store here; the policy: who is counted against what, malformed requests, retry message),
//  2. the shared store (a fake `rate_limit_hit` that behaves like the SQL function, shared by several store objects = several backend instances / a restart).
// The SQL function itself is proven against a real PostgreSQL engine with parallel sessions in localdb/rate-limit-atomic.localdb.test.ts.
const fakeDb = vi.hoisted(() => ({ rows: new Map<string, { hits: number; endsAt: number }>(), down: false, now: () => Date.now() }));
vi.mock("../../src/lib/supabase", () => ({
  supabase: {
    rpc: async (fn: string, args: { p_bucket: string; p_window_ms?: number }) => {
      if (fakeDb.down) return { data: null, error: { message: "connection refused" } };
      const t = fakeDb.now();
      if (fn === "rate_limit_hit") {
        const cur = fakeDb.rows.get(args.p_bucket);
        const next = !cur || cur.endsAt <= t ? { hits: 1, endsAt: t + args.p_window_ms! } : { hits: cur.hits + 1, endsAt: cur.endsAt };
        fakeDb.rows.set(args.p_bucket, next);
        return { data: [{ total_hits: next.hits, reset_at: new Date(next.endsAt).toISOString() }], error: null };
      }
      if (fn === "rate_limit_reset") fakeDb.rows.delete(args.p_bucket);
      return { data: null, error: null };
    },
  },
}));

import { otpRequestLimiter, otpVerifyLimiter } from "../../src/middleware/rateLimiter";
import { PostgresRateLimitStore } from "../../src/lib/rateLimitStore";

let server: Server; let base = "";
beforeAll(async () => {
  const app = express(); app.set("trust proxy", true); app.use(express.json());
  app.post("/req", ...otpRequestLimiter, (_q, r) => { r.json({ ok: true }); });
  app.post("/ver", ...otpVerifyLimiter, (_q, r) => { r.json({ ok: true }); });
  await new Promise<void>(r => { server = app.listen(0, "127.0.0.1", () => r()); }); base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>(r => server.close(() => r())));
const hit = async (path: string, body: unknown, ip: string) => { const r = await fetch(base + path, { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": ip }, body: JSON.stringify(body) }); return { status: r.status, retry: r.headers.get("retry-after"), body: await r.json() as Record<string, unknown> }; };
let n = 0; const phone = () => `0803${String(5000000 + ++n)}`;

describe("OTP limiter policy", () => {
  it("allows 3 code requests per number from one source, then blocks with a usable retry time", async () => {
    const p = phone(); const out = [];
    for (let i = 0; i < 4; i++) out.push(await hit("/req", { phone: p }, "10.0.0.1"));
    expect(out.map(o => o.status)).toEqual([200, 200, 200, 429]);
    expect(Number(out[3].retry)).toBeGreaterThan(0); expect(Number(out[3].retry)).toBeLessThanOrEqual(600);
    expect(out[3].body.retryAfterSeconds).toBe(Number(out[3].retry)); expect(String(out[3].body.error)).toMatch(/try again in about \d+ minute/);
  });
  it("a stranger spamming a victim's number from their own source does NOT lock the victim out from the victim's own source", async () => {
    const p = phone();
    for (let i = 0; i < 4; i++) await hit("/req", { phone: p }, "66.6.6.6");              // attacker burns their own allowance for this number
    expect((await hit("/req", { phone: p }, "10.0.0.2")).status).toBe(200);                 // the victim, elsewhere, still gets a code
  });
  it("the same number in any spelling is one number for the limit", async () => {
    const local = phone(); const plus = `+234${local.slice(1)}`; const bare = `234${local.slice(1)}`;
    expect((await Promise.all([local, plus, bare, local].map((p, i) => hit("/req", { phone: p }, "10.0.0.3").then(r => ({ i, s: r.status }))))).filter(x => x.s === 200).length).toBe(3);
  });
  it("malformed requests never use any customer's allowance", async () => {
    const p = phone();
    for (let i = 0; i < 6; i++) await hit("/req", { phone: `${p}x` }, "10.0.0.4");           // not a valid number (letters) from the same source
    for (let i = 0; i < 6; i++) await hit("/req", { phone: "+14155550123" }, "10.0.0.4");      // another country
    for (let i = 0; i < 6; i++) await hit("/req", {}, "10.0.0.4");
    expect((await hit("/req", { phone: p }, "10.0.0.4")).status).toBe(200);
  });
  it("the per-number ceiling caps abuse from many sources (10 code requests per hour in total)", async () => {
    const p = phone(); let ok = 0;
    for (let i = 0; i < 14; i++) if ((await hit("/req", { phone: p }, `20.0.0.${i + 1}`)).status === 200) ok++;
    expect(ok).toBe(10);
  });
  it("the verify ceiling caps online guessing of a code to 20 per 10 minutes per number, across any number of sources", async () => {
    const p = phone(); let ok = 0;
    for (let i = 0; i < 30; i++) if ((await hit("/ver", { phone: p, otp: "123456" }, `30.0.0.${i + 1}`)).status === 200) ok++;
    expect(ok).toBe(20);
  });
  it("email OTP is limited per address too (it shares these limiters)", async () => {
    const e = `user${++n}@example.com`; const s = [];
    for (let i = 0; i < 4; i++) s.push((await hit("/req", { email: e }, "10.0.0.5")).status);
    expect(s).toEqual([200, 200, 200, 429]);
  });
});

describe("shared store: restarts and several instances", () => {
  beforeEach(() => { fakeDb.rows.clear(); fakeDb.down = false; fakeDb.now = () => Date.now(); });
  const mk = (prefix = "t:") => { const s = new PostgresRateLimitStore(prefix); s.init({ windowMs: 600_000 } as never); return s; };
  it("two backend instances count together", async () => {
    const a = mk(), b = mk(); await a.increment("k"); await b.increment("k"); const third = await a.increment("k");
    expect(third.totalHits).toBe(3);
  });
  it("a restart (a brand-new store object) does not reset the count", async () => {
    const before = mk(); for (let i = 0; i < 3; i++) await before.increment("k");
    const afterRestart = mk(); expect((await afterRestart.increment("k")).totalHits).toBe(4);
  });
  it("the window ends: a new window starts after it elapses", async () => {
    const s = mk(); const t0 = Date.now(); fakeDb.now = () => t0; await s.increment("k"); await s.increment("k");
    fakeDb.now = () => t0 + 600_001; expect((await s.increment("k")).totalHits).toBe(1);
  });
  it("buckets are hashed: no phone number or address reaches the counters table", async () => {
    const s = mk(); await s.increment("+2348031234567|10.1.1.1");
    for (const k of fakeDb.rows.keys()) { expect(k).not.toContain("2348031234567"); expect(k).not.toContain("10.1.1.1"); expect(k.startsWith("t:")).toBe(true); }
  });
  it("different prefixes never share a count", async () => { const a = mk("a:"), b = mk("b:"); await a.increment("k"); expect((await b.increment("k")).totalHits).toBe(1); });
  it("if the database is unreachable the limit stays ON in memory (degraded, never open), and recovers", async () => {
    const s = mk(); fakeDb.down = true; const e = vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect((await s.increment("k")).totalHits).toBe(1); expect((await s.increment("k")).totalHits).toBe(2);
    fakeDb.down = false; expect((await s.increment("k")).totalHits).toBe(1); e.mockRestore();
  });
  it("concurrent hits are each counted once", async () => {
    const s = mk(); const r = await Promise.all(Array.from({ length: 25 }, () => s.increment("k"))); expect(Math.max(...r.map(x => x.totalHits))).toBe(25);
    expect(new Set(r.map(x => x.totalHits)).size).toBe(25);
  });
});

describe("development bypass cannot leak into production", () => {
  it("RATE_LIMIT_DEV_BYPASS is ignored when NODE_ENV=production (existing guarantee, unchanged by the new limiters)", async () => {
    vi.stubEnv("RATE_LIMIT_DEV_BYPASS", "true"); vi.stubEnv("NODE_ENV", "production");
    const p = phone(); const s = []; for (let i = 0; i < 4; i++) s.push((await hit("/req", { phone: p }, "10.0.0.9")).status);
    vi.unstubAllEnvs(); expect(s).toEqual([200, 200, 200, 429]);
  });
});
