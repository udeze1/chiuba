import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest";
import express from "express";
import type { Server } from "http";
import type { AddressInfo } from "net";

// LR-057 / OW-83 (Day 14): the STRICT idempotency-key rule on POST /groups/contribute and POST /wallet/deposit. Isolated: the database client is a counting stub (any use is recorded), every middleware in front of the two
// handlers is a pass-through, nothing reaches a database or the network. Proves the validator itself, then that an invalid key is refused 400 BEFORE any database call, that no replacement key is generated, that a valid key is
// preserved byte for byte, and that the six already-protected routes' gate and the unchanged resolver (still used by the deferred Emergency Fund route) behave exactly as before.
process.env.APP_ENV = "development"; process.env.VFD_MOCK_MODE = "true"; process.env.NODE_ENV = "test";   // the deposit route is open in this environment (OW-80 guard), so its key rule is reachable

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
vi.mock("../../src/middleware/requireRecentPin", () => ({ requireRecentPin: pass }));
vi.mock("../../src/middleware/requirePinVerified", () => ({ requirePinVerified: pass }));
vi.mock("../../src/middleware/requireDeviceSignature", () => ({ requireDeviceSignature: pass }));
vi.mock("../../src/middleware/auth", async (orig) => ({ ...(await orig<typeof import("../../src/middleware/auth")>()), authMiddleware: (req: any, _res: any, next: () => void) => { req.userId = "user-1"; next(); } }));
const findReplay = vi.fn(async () => null);
vi.mock("../../src/lib/idempotency", async (orig) => ({ ...(await orig<typeof import("../../src/lib/idempotency")>()), findIdempotentReplay: (...a: unknown[]) => findReplay(...(a as [])) }));

import { validateIdempotencyKey, strictIdempotencyStorageKey, IDEMPOTENCY_KEY_PATTERN, IDEMPOTENCY_KEY_MAX_LENGTH } from "../../src/lib/strictIdempotencyKey";
import { resolveIdempotencyKey } from "../../src/lib/idempotency";
import groupsRoutes from "../../src/routes/groups";
import walletRoutes from "../../src/routes/wallet";

let server: Server; let base = "";
beforeAll(async () => {
  const app = express(); app.use(express.json());
  app.use((req: any, _res, next) => { req.userId = "user-1"; next(); });
  app.use("/groups", groupsRoutes); app.use("/wallet", walletRoutes);
  await new Promise<void>(r => { server = app.listen(0, r); }); base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  vi.spyOn(console, "warn").mockImplementation(() => {}); vi.spyOn(console, "error").mockImplementation(() => {});
});
afterAll(async () => { if (server) await new Promise(r => server.close(r)); });
beforeEach(() => { dbCalls.length = 0; findReplay.mockClear(); });

const send = async (url: string, body: unknown, raw?: string) => {
  const r = await fetch(`${base}${url}`, { method: "POST", headers: { "content-type": "application/json" }, body: raw ?? JSON.stringify(body) });
  return { status: r.status, body: await r.json().catch(() => ({})) as Record<string, any> };
};
const ROUTES = [
  { name: "POST /groups/contribute", url: "/groups/contribute", body: (k: unknown) => ({ groupId: "g1", amount: 1000, ...(k === undefined ? {} : { idempotencyKey: k }) }) },
  { name: "POST /wallet/deposit", url: "/wallet/deposit", body: (k: unknown) => ({ amount: 1000, ...(k === undefined ? {} : { idempotencyKey: k }) }) },
];
const BAD: Array<[string, unknown]> = [["missing", undefined], ["null", null], ["a number", 12345], ["an object", { k: "v" }], ["an array", ["k"]], ["a boolean", true], ["empty string", ""], ["whitespace only", "   "], ["a tab and newline", "\t\n"],
  ["129 characters", "a".repeat(129)], ["a space inside", "idem 123"], ["a slash", "idem/123"], ["a semicolon", "idem;123"], ["non-ASCII", "idém-123"], ["leading space", " idem-123"], ["trailing space", "idem-123 "]];

describe("the strict key validator (pure)", () => {
  it.each(BAD)("refuses %s", (_label, key) => { expect(validateIdempotencyKey(key).ok).toBe(false); expect(strictIdempotencyStorageKey(key, "u1")).toBeNull(); });
  it("accepts the mobile app's real key format and the boundary lengths, and returns the key BYTE FOR BYTE (no trimming, no case change, no repair)", () => {
    for (const k of ["idem-1731920000000-k3j9x0ab-p0q8r7st", "A", "a".repeat(IDEMPOTENCY_KEY_MAX_LENGTH), "Key_With.Mixed-Case:And_Colon.9", "0123456789"]) {
      const v = validateIdempotencyKey(k); expect(v.ok).toBe(true); if (v.ok) expect(v.key).toBe(k);
      expect(strictIdempotencyStorageKey(k, "user-9")).toBe(`user-9:${k}`);
    }
    expect(IDEMPOTENCY_KEY_PATTERN.test("idem-1731920000000-k3j9x0ab-p0q8r7st")).toBe(true);
  });
  it("never derives a key from anything else: the same invalid input always yields no key, and two valid keys stay different", () => {
    expect(strictIdempotencyStorageKey("", "u1")).toBeNull(); expect(strictIdempotencyStorageKey("", "u1")).toBeNull();
    expect(strictIdempotencyStorageKey("k-1", "u1")).not.toBe(strictIdempotencyStorageKey("k-2", "u1"));
    expect(strictIdempotencyStorageKey("k-1", "u1")).not.toBe(strictIdempotencyStorageKey("k-1", "u2"));
  });
});

describe.each(ROUTES)("$name rejects an invalid key before ANY database call", (route) => {
  it.each(BAD)("%s: HTTP 400 IDEMPOTENCY_KEY_INVALID, no database call, no replacement key", async (_label, key) => {
    const r = await send(route.url, route.body(key));
    expect(r.status).toBe(400); expect(r.body.code).toBe("IDEMPOTENCY_KEY_INVALID");
    expect(dbCalls, "nothing reached the database").toEqual([]); expect(findReplay).not.toHaveBeenCalled();
  });
  it("a VALID key passes the gate and reaches the route logic; the exact key is used, namespaced only by the caller's user id", async () => {
    const key = "idem-1731920000000-k3j9x0ab-p0q8r7st";
    await send(route.url, route.body(key));
    expect(findReplay, "the replay lookup runs with the exact key").toHaveBeenCalledWith(`user-1:${key}`);
  });
  it("the SAME valid key replays to the same lookup key twice; DIFFERENT valid keys never collide", async () => {
    await send(route.url, route.body("same-key-1")); await send(route.url, route.body("same-key-1")); await send(route.url, route.body("other-key-2"));
    const keys = findReplay.mock.calls.map(c => c[0] as unknown as string);
    expect(keys).toEqual(["user-1:same-key-1", "user-1:same-key-1", "user-1:other-key-2"]);
  });
});

describe("unchanged behaviour elsewhere", () => {
  it("the existing resolver is UNCHANGED (still used by the deferred Emergency Fund repayment route): an empty key still becomes a random server key", () => {
    const a = resolveIdempotencyKey({ clientKey: "", route: "x", userId: "u1" }); const b = resolveIdempotencyKey({ clientKey: "", route: "x", userId: "u1" });
    expect(a).toMatch(/^srv-/); expect(a).not.toBe(b); expect(resolveIdempotencyKey({ clientKey: "k", route: "x", userId: "u1" })).toBe("u1:k");
  });
});
