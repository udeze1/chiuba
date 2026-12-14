import { describe, it, expect, vi, beforeEach } from "vitest";
import fs from "node:fs";
import path from "node:path";

// FG-40 (founder, 7 December 2026): a Login PIN proof is good for 15 minutes for contributions, first Transaction PIN setup and biometric enabling. The REAL middleware; SIMULATED: the stored proof.
const h = vi.hoisted(() => ({ proof: null as null | Record<string, unknown>, throws: false }));
vi.mock("../../src/lib/pinService", () => ({
  sessionIdOf: (a?: string) => (a ? "s1" : null),
  getProof: async () => { if (h.throws) throw new Error("lookup failed"); return h.proof; },
}));
import { requireRecentPin, RECENT_PIN_MS } from "../../src/middleware/requireRecentPin";

const run = async (authorization: string | null = "Bearer x", userId = "u1") => {
  let status = 0; let body: Record<string, unknown> = {}; let passed = false;
  const res = { status: (n: number) => { status = n; return { json: (b: Record<string, unknown>) => { body = b; } }; } };
  await requireRecentPin({ headers: authorization ? { authorization } : {}, userId } as never, res as never, () => { passed = true; });
  return { passed, status, code: body.code };
};
const aged = (ms: number) => ({ user_id: "u1", pin_verified_at: new Date(Date.now() - ms).toISOString() });
const REFUSED = { passed: false, status: 403, code: "PIN_VERIFICATION_REQUIRED" };
beforeEach(() => { h.proof = null; h.throws = false; });

describe("age of the proof", () => {
  it("the window is fifteen minutes", () => expect(RECENT_PIN_MS).toBe(15 * 60_000));
  it.each([0, 60_000, 14 * 60_000, 15 * 60_000 - 2000])("%i ms old passes", async (ms) => { h.proof = aged(ms); expect((await run()).passed).toBe(true); });
  it.each([15 * 60_000 + 2000, 60 * 60_000, 20 * 86400_000])("%i ms old is refused", async (ms) => { h.proof = aged(ms); expect(await run()).toEqual(REFUSED); });
});
describe("future timestamps", () => {
  it("a few seconds ahead (server clocks differ) passes", async () => { h.proof = aged(-30_000); expect((await run()).passed).toBe(true); });
  it.each([-2 * 60_000, -86400_000, -365 * 86400_000])("%i ms (further in the future) is refused", async (ms) => { h.proof = aged(ms); expect(await run()).toEqual(REFUSED); });
});
describe("bad or missing records are refused", () => {
  it.each([
    ["no record", null], ["no PIN time", { user_id: "u1", pin_verified_at: null }], ["an unreadable time", { user_id: "u1", pin_verified_at: "not-a-date" }],
    ["an empty time", { user_id: "u1", pin_verified_at: "" }], ["another customer's record", { user_id: "u2", pin_verified_at: new Date().toISOString() }],
  ])("%s", async (_n, proof) => { h.proof = proof; expect(await run()).toEqual(REFUSED); });
  it("no session", async () => { h.proof = aged(0); expect(await run(null)).toEqual(REFUSED); });
  it("a lookup that throws blocks with 'unavailable'", async () => { h.throws = true; expect(await run()).toEqual({ passed: false, status: 503, code: "PIN_UNAVAILABLE" }); });
  it("parallel requests with a stale proof are all refused", async () => { h.proof = aged(3600_000); expect((await Promise.all(Array.from({ length: 8 }, () => run()))).every(r => !r.passed)).toBe(true); });
});
describe("SOURCE GUARDS: where it is applied, and the return to the interrupted screen", () => {
  const read = (p: string) => fs.readFileSync(path.resolve(__dirname, "../../..", p), "utf8");
  it("contributions, after the PIN and signature checks and before the handler", () => {
    expect(read("backend/src/routes/groups.ts")).toMatch(/router\.post\("\/contribute",[^\n]*requireBoundDevice, requirePinVerified, requireDeviceSignature, requireRecentPin, async/);
  });
  it("first Transaction PIN and biometric enabling, not reset or change", () => {
    const t = read("backend/src/routes/transactionPin.ts");
    expect(t).toMatch(/router\.post\("\/create", \.\.\.signedGuards, requireRecentPin,/); expect(t).toMatch(/router\.post\("\/biometric\/enable", \.\.\.signedGuards, requireRecentPin,/);
    expect(t).not.toMatch(/router\.post\("\/(reset|change)", \.\.\.signedGuards, requireRecentPin/);
  });
  it("the app opens the PIN screen over the current one and goes back to it", () => {
    expect(read("App.tsx")).toMatch(/\("EnterPin", \{ returnToPrevious: true \}\)/);
    expect(read("src/screens/onboarding/EnterPinScreen.tsx")).toMatch(/returnToPrevious && navigation\.canGoBack\(\)\) \{ navigation\.goBack\(\); return; \}/);
  });
});
