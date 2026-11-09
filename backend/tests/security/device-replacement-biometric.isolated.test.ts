import { describe, it, expect, vi, beforeEach } from "vitest";

// When a REPLACEMENT phone is bound, the previous phone's biometric approval key must be revoked and anything already authorised voided. The database functions themselves are verified on a
// real PostgreSQL in transaction-auth.live.test.ts; this proves the device-binding code calls them, with the NEW device kept and the right reason, only on a replacement.
// SIMULATED: the activation RPC answer, the auth-session revocation and the event bus.
const h = vi.hoisted(() => ({ rpcResult: null as unknown, revoked: [] as unknown[], invalidated: [] as string[], rpcCalls: [] as string[] }));
vi.mock("../../src/lib/supabase", () => ({
  supabase: { rpc: async (fn: string) => { h.rpcCalls.push(fn); return { data: h.rpcResult, error: null }; }, from: () => ({}), auth: { admin: { signOut: async () => ({ error: null }) } } },
  createAuthClient: () => ({}),
}));
vi.mock("../../src/lib/events", () => ({ emitEvent: async () => undefined }));
vi.mock("../../src/lib/geoLocation", () => ({ geoLocationProvider: { resolve: async () => ({ location: null }) } }));
vi.mock("../../src/lib/backgroundTask", () => ({ runInBackground: () => undefined }));
vi.mock("../../src/lib/transactionAuth", () => ({
  revokeBiometricKeys: async (userId: string, opts: unknown) => { h.revoked.push({ userId, opts }); },
  invalidateTransactionAuthorisations: async (userId: string) => { h.invalidated.push(userId); },
}));

import { activateDevice } from "../../src/lib/deviceBinding";

const proof = { publicKey: "04" + "a".repeat(128), deviceType: "ios", osVersion: "17" } as never;
const activate = () => activateDevice({ userId: "u1", proof, fingerprint: "fp", allowReplacement: true, accessToken: null });
beforeEach(() => { h.revoked = []; h.invalidated = []; h.rpcCalls = []; });

describe("device replacement and biometric approval keys", () => {
  it("a replaced phone loses its biometric key (the new device is kept) and pending authorisations are voided", async () => {
    h.rpcResult = { outcome: "replaced", device_id: "new-device", activation_kind: "replacement", previous_device_id: "old-device", activated_at: "2026-11-09T10:00:00Z" };
    expect((await activate()).outcome).toBe("replaced");
    expect(h.revoked).toEqual([{ userId: "u1", opts: { exceptDeviceId: "new-device", reason: "device_replaced" } }]);
    expect(h.invalidated).toEqual(["u1"]);
  });
  it("a first binding or a re-recognised device does not touch keys or authorisations", async () => {
    for (const outcome of ["bound_first", "unchanged"]) {
      h.rpcResult = { outcome, device_id: "d1", activation_kind: "first" };
      await activate();
    }
    expect(h.revoked).toEqual([]); expect(h.invalidated).toEqual([]);
  });
  it("a refused replacement (verification required) revokes nothing", async () => {
    h.rpcResult = { outcome: "verification_required" };
    await activate();
    expect(h.revoked).toEqual([]); expect(h.invalidated).toEqual([]);
  });
});
