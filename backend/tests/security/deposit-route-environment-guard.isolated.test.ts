import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest";
import express from "express";
import type { Server } from "http";
import type { AddressInfo } from "net";

// OW-80 (Day 14): POST /wallet/deposit exists ONLY when APP_ENV is "development" AND VFD_MOCK_MODE is "true" AND NODE_ENV is "development" or "test". Every other combination answers 404 BEFORE anything else runs:
// no database call, no transaction row, no ledger entry, no balance. Isolated: the database client is a counting stub and the middleware behind the guard are pass-throughs, so a request that gets PAST the guard is visible
// (it reaches the route's own validation and answers 400 for a missing key, or touches the database stub), while a refused one touches nothing.
const { dbCalls, chain, pass } = vi.hoisted(() => {
  const dbCalls: string[] = [];
  const chain: any = new Proxy(function () {}, { get: (_t, prop) => { if (prop === "then") return undefined; dbCalls.push(String(prop)); return chain; }, apply: () => { dbCalls.push("(call)"); return chain; } });
  const pass = (_q: any, _s: any, next: () => void) => next();
  return { dbCalls, chain, pass };
});
vi.mock("../../src/lib/supabase", () => ({ supabase: chain }));
vi.mock("../../src/middleware/auditMoneyMovement", () => ({ auditMoneyMovement: () => pass }));
vi.mock("../../src/middleware/maintenanceGate", () => ({ blockDuringMaintenance: pass }));
vi.mock("../../src/middleware/requireBoundDevice", () => ({ requireBoundDevice: pass }));
vi.mock("../../src/middleware/requirePinVerified", () => ({ requirePinVerified: pass }));
vi.mock("../../src/middleware/requireDeviceSignature", () => ({ requireDeviceSignature: pass }));
vi.mock("../../src/middleware/auth", async (orig) => ({ ...(await orig<typeof import("../../src/middleware/auth")>()), authMiddleware: (req: any, _res: any, next: () => void) => { req.userId = "user-1"; next(); } }));

import { isMockFundingEnabled } from "../../src/lib/mockFunding";
import walletRoutes from "../../src/routes/wallet";

let server: Server; let base = "";
beforeAll(async () => {
  const app = express(); app.use(express.json());
  app.use((req: any, _res, next) => { req.userId = "user-1"; next(); });
  app.use("/wallet", walletRoutes);
  await new Promise<void>(r => { server = app.listen(0, r); }); base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  vi.spyOn(console, "warn").mockImplementation(() => {}); vi.spyOn(console, "error").mockImplementation(() => {});
});
afterAll(async () => { if (server) await new Promise(r => server.close(r)); });
beforeEach(() => { dbCalls.length = 0; });

type Env = { APP_ENV?: string; VFD_MOCK_MODE?: string; NODE_ENV?: string };
const setEnv = (e: Env) => { for (const k of ["APP_ENV", "VFD_MOCK_MODE", "NODE_ENV"] as const) { if (e[k] === undefined) delete process.env[k]; else process.env[k] = e[k]; } };
const deposit = async (idempotencyKey?: string) => {
  const r = await fetch(`${base}/wallet/deposit`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ amount: 5000, ...(idempotencyKey ? { idempotencyKey } : {}) }) });
  return { status: r.status, body: await r.json().catch(() => ({})) as Record<string, any> };
};
const OPEN: Env = { APP_ENV: "development", VFD_MOCK_MODE: "true", NODE_ENV: "test" };

describe("the pure rule", () => {
  it.each([
    ["all three satisfied (NODE_ENV test)", OPEN, true],
    ["all three satisfied (NODE_ENV development)", { ...OPEN, NODE_ENV: "development" }, true],
    ["APP_ENV missing", { ...OPEN, APP_ENV: undefined }, false],
    ["APP_ENV production", { ...OPEN, APP_ENV: "production" }, false],
    ["APP_ENV staging", { ...OPEN, APP_ENV: "staging" }, false],
    ["APP_ENV sandbox", { ...OPEN, APP_ENV: "sandbox" }, false],
    ["APP_ENV with different case", { ...OPEN, APP_ENV: "Development" }, false],
    ["APP_ENV with trailing space", { ...OPEN, APP_ENV: "development " }, false],
    ["VFD_MOCK_MODE missing", { ...OPEN, VFD_MOCK_MODE: undefined }, false],
    ["VFD_MOCK_MODE false", { ...OPEN, VFD_MOCK_MODE: "false" }, false],
    ["VFD_MOCK_MODE 1", { ...OPEN, VFD_MOCK_MODE: "1" }, false],
    ["VFD_MOCK_MODE TRUE", { ...OPEN, VFD_MOCK_MODE: "TRUE" }, false],
    ["NODE_ENV production", { ...OPEN, NODE_ENV: "production" }, false],
    ["NODE_ENV missing", { ...OPEN, NODE_ENV: undefined }, false],
    ["NODE_ENV prod (unexpected)", { ...OPEN, NODE_ENV: "prod" }, false],
    ["NODE_ENV staging (unexpected)", { ...OPEN, NODE_ENV: "staging" }, false],
    ["NODE_ENV Production (case)", { ...OPEN, NODE_ENV: "Production" }, false],
    ["everything missing", {}, false],
    ["production with mock mode on", { APP_ENV: "production", VFD_MOCK_MODE: "true", NODE_ENV: "production" }, false],
  ] as Array<[string, Env, boolean]>)("%s -> %s", (_label, env, expected) => { expect(isMockFundingEnabled(env as NodeJS.ProcessEnv)).toBe(expected); });
});

describe("the route: closed unless every condition holds", () => {
  const CLOSED: Array<[string, Env]> = [
    ["APP_ENV missing", { ...OPEN, APP_ENV: undefined }], ["APP_ENV production", { ...OPEN, APP_ENV: "production" }], ["APP_ENV staging", { ...OPEN, APP_ENV: "staging" }],
    ["VFD_MOCK_MODE false", { ...OPEN, VFD_MOCK_MODE: "false" }], ["VFD_MOCK_MODE missing", { ...OPEN, VFD_MOCK_MODE: undefined }],
    ["NODE_ENV production", { ...OPEN, NODE_ENV: "production" }], ["NODE_ENV missing", { ...OPEN, NODE_ENV: undefined }], ["NODE_ENV unexpected value", { ...OPEN, NODE_ENV: "prod" }],
    ["production with mock mode", { APP_ENV: "production", VFD_MOCK_MODE: "true", NODE_ENV: "production" }],
  ];
  it.each(CLOSED)("%s: 404, nothing runs, no database call, no balance or ledger entry can be created", async (_label, env) => {
    setEnv(env);
    for (const key of [undefined, "idem-valid-key-123"]) {   // with or without an otherwise valid key and body
      const r = await deposit(key);
      expect(r.status).toBe(404); expect(r.body.error).toBe("Not found");
      expect(dbCalls, "the guard stops the request before the database").toEqual([]);
    }
  });
  it("all conditions satisfied: the route is reachable (it gets past the guard and applies its own key rule: 400 without a key; with a key it begins its database work)", async () => {
    setEnv(OPEN);
    const noKey = await deposit(); expect(noKey.status).toBe(400); expect(noKey.body.code).toBe("IDEMPOTENCY_KEY_INVALID");
    await deposit("idem-valid-key-123"); expect(dbCalls.length, "a valid request in an allowed environment proceeds to the database").toBeGreaterThan(0);
  });
});
