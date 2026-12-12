import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest";
import express from "express";
import crypto from "node:crypto";
import type { Server } from "http";
import type { AddressInfo } from "net";
import { fakeToken } from "../helpers/memDb";

// FG-36 / G1 (regression and defect reproduction, 9 December 2026). NO production behaviour is changed by this file.
// What it shows: today a phone code ALONE (the mock code stands in for a real SMS code) replaces an existing bound device. The REAL auth router, REAL device-proof signing and verification, REAL binding
// helper. SIMULATED: the database and activate_user_device (its decision order is copied from migration 20261004120000: same fingerprint = unchanged; never bound = first; otherwise, with
// p_allow_replacement = true, REPLACED and the old device unbound). The biometric and authorisation revocations are recorded, not performed. No phone, no SMS, no hosted database.
// Evidence class: simulated test only. It does not show what a real SIM swap does on a real phone or on the hosted database.
process.env.PIN_PEPPER_V1 = "ab".repeat(32); process.env.PIN_PEPPER_CURRENT = "1"; process.env.PIN_SCRYPT_LOG2N = "14";
process.env.OTP_MOCK_MODE = "true"; process.env.APP_ENV = "development"; process.env.NODE_ENV = "test";

const PHONE_LOCAL = "08012345678", PHONE_E164 = "+2348012345678", PHONE_BARE = "2348012345678";
const mem = vi.hoisted(() => ({ db: null as unknown as import("../helpers/memDb").MemDb, activations: [] as Record<string, unknown>[], signedOut: [] as string[], revoked: [] as unknown[], voided: [] as string[], sessionSeq: 0 }));
vi.mock("../../src/lib/supabase", async () => {
  const { MemDb, fakeToken } = await import("../helpers/memDb");
  mem.db = new MemDb(); mem.db.unique.device_request_nonces = [["nonce"]];
  const rpc = async (fn: string, a: Record<string, any>) => {
    if (fn !== "activate_user_device") return { data: null, error: null };
    mem.activations.push(a);
    const devices = mem.db.rows("devices").filter(d => d.user_id === a.p_user_id), bound = devices.find(d => d.is_bound);
    if (bound && bound.device_fingerprint === a.p_fingerprint) return { data: { outcome: "unchanged", device_id: bound.device_id, activation_kind: bound.activation_kind, activated_at: bound.activated_at }, error: null };
    const ever = devices.some(d => d.activated_at);
    if (ever && !a.p_allow_replacement) return { data: { outcome: "verification_required" }, error: null };
    if (bound) { bound.is_bound = false; }
    const row = { device_id: "dev-" + (mem.db.rows("devices").length + 1), user_id: a.p_user_id, device_fingerprint: a.p_fingerprint, is_bound: true, activation_kind: ever ? "replacement" : "first", activated_at: new Date().toISOString() };
    mem.db.rows("devices").push(row);
    return { data: { outcome: ever ? "replaced" : "bound_first", device_id: row.device_id, activation_kind: row.activation_kind, activated_at: row.activated_at, previous_device_id: bound?.device_id ?? null }, error: null };
  };
  const signIn = async () => ({ data: { session: { access_token: fakeToken("s-otp-" + (++mem.sessionSeq)), refresh_token: "r", expires_at: Math.floor(Date.now() / 1000) + 3600 }, user: { id: "u1" } }, error: null });
  const admin = {
    signOut: async (_t: string, scope: string) => { mem.signedOut.push(scope); return { error: null }; },
    createUser: async () => ({ data: { user: null }, error: { message: "A user with this phone is already registered" } }),
    listUsers: async () => ({ data: { users: [{ id: "u1", phone: PHONE_BARE, email: `${PHONE_BARE}@chiuba.local` }] }, error: null }),
    updateUserById: async () => ({ error: null }),
    getUserById: async () => ({ data: { user: { id: "u1", email: `${PHONE_BARE}@chiuba.local` } }, error: null }),
  };
  return { supabase: { from: (t: string) => mem.db.from(t), rpc, auth: { admin } }, createAuthClient: () => ({ auth: { signInWithPassword: signIn } }) };
});
vi.mock("../../src/middleware/auth", () => ({ authMiddleware: (req: { userId?: string }, _r: unknown, next: () => void) => { req.userId = "u1"; next(); } }));
vi.mock("../../src/lib/deviceTracking", async (orig) => ({ ...(await orig<typeof import("../../src/lib/deviceTracking")>()), trackLoginDeviceAndSession: async () => undefined }));
// the per-number code-check limiter (5 per 10 minutes) is not under test here and would refuse the later calls of a long scenario
vi.mock("../../src/middleware/rateLimiter", async (orig) => ({ ...(await orig<typeof import("../../src/middleware/rateLimiter")>()), otpVerifyLimiter: [] }));
vi.mock("../../src/lib/events", () => ({ emitEvent: async () => ({ id: "e" }) }));
vi.mock("../../src/lib/compliance", () => ({ writeAuditLog: async () => undefined, recordConsents: async () => undefined }));
vi.mock("../../src/lib/geoLocation", () => ({ geoLocationProvider: { resolve: async () => ({ location: null }) } }));
vi.mock("../../src/lib/transactionAuth", async (orig) => ({
  ...(await orig<typeof import("../../src/lib/transactionAuth")>()),
  revokeBiometricKeys: async (userId: string, opts: unknown) => { mem.revoked.push({ userId, opts }); },
  invalidateTransactionAuthorisations: async (userId: string) => { mem.voided.push(userId); },
}));

import authRouter from "../../src/routes/auth";
import { issueDeviceChallenge, getBoundDevice, deviceFingerprintOf } from "../../src/lib/deviceBinding";
import { signDeviceProof } from "../../../src/lib/deviceProof";
import { __resetAttemptGuardMemory } from "../../src/lib/attemptGuard";

let server: Server; let base = "";
beforeAll(async () => { const app = express(); app.use(express.json()); app.use("/auth", authRouter); await new Promise<void>(r => { server = app.listen(0, "127.0.0.1", () => r()); }); base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`; });
afterAll(() => new Promise<void>(r => server.close(() => r())));
const keyA = crypto.randomBytes(32).toString("hex"), keyB = crypto.randomBytes(32).toString("hex");
const proof = (context: string, k: string) => signDeviceProof(k, issueDeviceChallenge().challenge, context, { deviceType: "ios", osVersion: "17.0" });
const phoneCodeSignIn = async (k: string) => {
  const r = await fetch(base + "/auth/verify-otp", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ phone: PHONE_LOCAL, otp: "000000", device: proof(`otp:${PHONE_E164}`, k) }) });
  return { status: r.status, body: await r.json() as Record<string, any> };
};
const boundDevices = () => mem.db.rows("devices").filter(d => d.is_bound);
beforeEach(() => {
  mem.db.reset(); mem.activations = []; mem.signedOut = []; mem.revoked = []; mem.voided = []; mem.sessionSeq = 0; __resetAttemptGuardMemory();
  mem.db.rows("users").push({ id: "u1", email: `${PHONE_BARE}@chiuba.local`, phone_number: PHONE_E164 });
});

describe("G1 (reproduced): a phone code alone replaces an existing bound device", () => {
  it("the customer's own phone is bound first, by its phone code", async () => {
    const first = await phoneCodeSignIn(keyA);
    expect([first.status, first.body.deviceActivation]).toEqual([200, "bound_first"]);
    expect(boundDevices().map(d => d.device_fingerprint)).toEqual([deviceFingerprintOf(signDeviceProof(keyA, issueDeviceChallenge().challenge, "x", {}).publicKey)]);
  });
  it("another phone that holds only a fresh phone code (a SIM swapper) becomes THE bound phone: no PIN and no recovery case is asked for", async () => {
    await phoneCodeSignIn(keyA); const ownerFp = boundDevices()[0].device_fingerprint;
    const swapper = await phoneCodeSignIn(keyB);
    expect(swapper.status).toBe(200);
    expect(swapper.body.deviceActivation).toBe("replaced");
    expect(mem.activations.at(-1)!.p_allow_replacement).toBe(true);                  // the route passes allowReplacement: true on a code alone
    const nowBound = boundDevices(); expect(nowBound).toHaveLength(1); expect(nowBound[0].device_fingerprint).not.toBe(ownerFp);
    expect(mem.db.rows("account_recovery_cases")).toHaveLength(0);                   // nothing was opened for a human to review
  });
  it("CONSEQUENCES for the owner: their phone is unbound, other sessions are ended, their biometric key and any unused payment approvals are cancelled, and the swapper gets a 24-hour restricted window", async () => {
    await phoneCodeSignIn(keyA); mem.signedOut = []; mem.revoked = []; mem.voided = [];
    const swapper = await phoneCodeSignIn(keyB);
    expect(mem.signedOut).toContain("others");                                       // the owner's other sessions end
    expect(mem.revoked).toHaveLength(1); expect((mem.revoked[0] as { opts: { reason: string } }).opts.reason).toBe("device_replaced");
    expect(mem.voided).toEqual(["u1"]);
    expect(typeof swapper.body.newDeviceRestrictedUntil).toBe("string");             // the existing 24-hour outflow cap window starts
    const ownerAgain = await phoneCodeSignIn(keyA);                                  // the owner needs a code again and in turn replaces the swapper: the phones can displace each other
    expect(ownerAgain.body.deviceActivation).toBe("replaced");
  });
  it("what the swapper still does NOT get: no Login PIN is recorded for the new session, so the existing money guards still refuse (this is the existing control, not a fix)", async () => {
    await phoneCodeSignIn(keyA); const swapper = await phoneCodeSignIn(keyB);
    expect(swapper.body.token).toBeTruthy();
    const sid = JSON.parse(Buffer.from(String(swapper.body.token).split(".")[1], "base64url").toString()).session_id as string;
    const proofRow = mem.db.rows("auth_session_proofs").find(r => r.session_id === sid);
    expect(!!proofRow?.otp_verified_at).toBe(true);                                  // the phone code is on record
    expect(!!proofRow?.pin_verified_at).toBe(false);                                 // the PIN is not
    expect((await getBoundDevice("u1"))?.device_fingerprint).toBe(boundDevices()[0].device_fingerprint);
  });
  it("without a phone code, the second phone is refused (the existing rule that the replacement needs the code)", async () => {
    await phoneCodeSignIn(keyA);
    const r = await fetch(base + "/auth/device/bind", { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${fakeToken("s-none")}` }, body: JSON.stringify(proof("bind:u1", keyB)) });
    expect(r.status).toBe(403);
  });
});

describe("G1: the required security invariant (EXPECTED TO FAIL until the founder decides and the correction is built)", () => {
  // Written with it.fails: the test passes today BECAUSE the invariant is violated. When the correction is built, it starts failing, which is the signal to convert it to a normal test.
  it.fails("INVARIANT: a phone code alone must not replace an existing bound device (the account's Login PIN, or an approved recovery case, must be proved first)", async () => {
    await phoneCodeSignIn(keyA); const ownerFp = boundDevices()[0].device_fingerprint;
    const swapper = await phoneCodeSignIn(keyB);
    expect(swapper.body.deviceActivation).not.toBe("replaced");
    expect(boundDevices()[0].device_fingerprint).toBe(ownerFp);
  });
});
