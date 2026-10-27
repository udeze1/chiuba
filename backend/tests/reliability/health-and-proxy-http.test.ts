import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import express from "express";
import rateLimit from "express-rate-limit";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";

// Real HTTP against real Express. (1) The health routes: answer within a bound, never leak the database's error text, and the
// liveness route never touches the database. (2) The proxy problem: behind a load balancer every customer arrives from one address,
// so per-IP rate limits become one shared bucket unless Express is told to trust the proxy. No database, no network beyond localhost.

import { registerHealthRoutes } from "../../src/lib/healthRoutes";
import { parseTrustProxy } from "../../src/lib/trustProxy";

let server: Server | undefined;
const listen = (app: express.Express) => new Promise<string>(resolve => {
  server = app.listen(0, "127.0.0.1", () => resolve(`http://127.0.0.1:${(server!.address() as AddressInfo).port}`));
});
afterEach(async () => { await new Promise<void>(r => (server ? server.close(() => r()) : r())); server = undefined; vi.restoreAllMocks(); });
beforeEach(() => { vi.spyOn(console, "error").mockImplementation(() => undefined); vi.spyOn(console, "warn").mockImplementation(() => undefined); });

const SECRET_DB_TEXT = "password authentication failed for user \"postgres\" at db.example.internal:5432";

function healthApp(dbCheck: () => PromiseLike<{ error: { message: string } | null }>, timeoutMs = 150, isDraining?: () => boolean) {
  const app = express();
  const logged: Array<{ message: string; context: Record<string, unknown> }> = [];
  registerHealthRoutes(app, { dbCheck, provider: () => ({ name: "vfd", mock: true }), version: () => "abc123", logError: (message, context) => logged.push({ message, context }), timeoutMs, isDraining });
  return { app, logged };
}

describe("GET /health and /health/live over HTTP", () => {
  it("/health is 200 with the expected fields when the database answers", async () => {
    const { app } = healthApp(async () => ({ error: null }));
    const res = await fetch(`${await listen(app)}/health`);
    const body = await res.json() as any;
    expect(res.status).toBe(200);
    expect(body).toMatchObject({ status: "ok", service: "chiuba-backend", paymentMode: "mock", version: "abc123", db: { status: "ok" } });
    expect(typeof body.db.latencyMs).toBe("number");
  });

  it("/health is 503 when the database errors, and the response does NOT contain the database's error text; the log does", async () => {
    const { app, logged } = healthApp(async () => ({ error: { message: SECRET_DB_TEXT } }));
    const res = await fetch(`${await listen(app)}/health`);
    const text = await res.text();
    expect(res.status).toBe(503);
    expect(JSON.parse(text)).toMatchObject({ status: "degraded", db: { status: "error" } });
    expect(text).not.toContain("password");
    expect(text).not.toContain("db.example.internal");
    expect(logged).toHaveLength(1);
    expect(logged[0].context.detail).toBe(SECRET_DB_TEXT);
  });

  it("/health is 503 'timeout' within the bound when the database HANGS (it does not hang with it)", async () => {
    const { app } = healthApp(() => new Promise(() => undefined), 120);
    const started = Date.now();
    const res = await fetch(`${await listen(app)}/health`);
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ db: { status: "timeout" } });
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it("/health is 503 (not a crash) when the database check throws", async () => {
    const { app } = healthApp(async () => { throw new Error("fetch failed"); });
    expect((await fetch(`${await listen(app)}/health`)).status).toBe(503);
  });

  it("/health/live is 200 and never calls the database, even when the database is down", async () => {
    const dbCheck = vi.fn(async () => ({ error: { message: "down" } }));
    const { app } = healthApp(dbCheck);
    const base = await listen(app);
    const res = await fetch(`${base}/health/live`);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ status: "alive" });
    expect(dbCheck).not.toHaveBeenCalled();
    expect((await fetch(`${base}/health`)).status).toBe(503);    // while readiness correctly reports the outage
  });
});

describe("GET /health while the process is draining (shutdown has begun)", () => {
  it("answers 503 \"draining\" WITHOUT touching the database, so the load balancer / monitor stops routing here", async () => {
    const dbCheck = vi.fn(async () => ({ error: null }));
    const { app } = healthApp(dbCheck, 150, () => true);
    const res = await fetch(`${await listen(app)}/health`);
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ status: "draining", service: "chiuba-backend" });
    expect(dbCheck).not.toHaveBeenCalled();
  });

  it("/health/live stays 200 while draining (the host must not kill a process that is finishing work early)", async () => {
    const { app } = healthApp(async () => ({ error: null }), 150, () => true);
    const res = await fetch(`${await listen(app)}/health/live`);
    expect(res.status).toBe(200);
  });

  it("flips from 200 to 503 the moment draining starts", async () => {
    let draining = false;
    const { app } = healthApp(async () => ({ error: null }), 150, () => draining);
    const base = await listen(app);
    expect((await fetch(`${base}/health`)).status).toBe(200);
    draining = true;
    expect((await fetch(`${base}/health`)).status).toBe(503);
  });
});

describe("rate limits behind a load balancer", () => {
  /** An app with the same kind of per-IP limiter the server uses on /auth (default key = req.ip), max 2 per window. */
  function limitedApp(trustProxyEnv: string | undefined) {
    const app = express();
    const t = parseTrustProxy(trustProxyEnv);
    if (t.ok && t.value !== undefined) app.set("trust proxy", t.value);
    app.use(rateLimit({ windowMs: 60_000, max: 2, standardHeaders: true, legacyHeaders: false, validate: false }));
    app.get("/auth/login", (_req, res) => res.json({ ok: true }));
    return app;
  }
  const hit = async (base: string, clientIp: string) => (await fetch(`${base}/auth/login`, { headers: { "X-Forwarded-For": clientIp } })).status;

  it("WITHOUT trust proxy, three different customers behind one load balancer share ONE bucket: the third is locked out (the problem)", async () => {
    const base = await listen(limitedApp(undefined));
    expect(await hit(base, "41.58.0.1")).toBe(200);
    expect(await hit(base, "41.58.0.2")).toBe(200);
    expect(await hit(base, "41.58.0.3")).toBe(429);          // a customer who never made a request before is refused
  });

  it("WITH TRUST_PROXY=1, each customer has their own bucket (the fix)", async () => {
    const base = await listen(limitedApp("1"));
    for (const ip of ["41.58.0.1", "41.58.0.2", "41.58.0.3", "41.58.0.4"]) expect(await hit(base, ip)).toBe(200);
    // and the limit still works per customer
    expect(await hit(base, "41.58.0.1")).toBe(200);
    expect(await hit(base, "41.58.0.1")).toBe(429);
    expect(await hit(base, "41.58.0.2")).toBe(200);
  });

  it("with TRUST_PROXY=1 a caller cannot dodge the limit by prepending fake addresses: only the last hop is believed", async () => {
    const base = await listen(limitedApp("1"));
    const statuses: number[] = [];
    for (const fake of ["1.1.1.1", "2.2.2.2", "3.3.3.3"]) {
      // the real client (41.58.0.9) is appended by the load balancer; the caller's own fake values come first
      statuses.push((await fetch(`${base}/auth/login`, { headers: { "X-Forwarded-For": `${fake}, 41.58.0.9` } })).status);
    }
    expect(statuses).toEqual([200, 200, 429]);
  });
});
