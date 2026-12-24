import { describe, it, expect, vi, beforeAll, afterAll, beforeEach, afterEach } from "vitest";
import express from "express";
import crypto from "node:crypto";
import type { Server } from "http";
import type { AddressInfo } from "net";
import { fakeToken } from "../helpers/memDb";

// G1 Option B (built 9 December 2026 behind a switch that is OFF in the product). With the switch ON, as set here, a phone code ALONE never replaces a phone the account has had: the code step issues an
// UNBOUND session and answers "replacement pending", and the replacement completes only through POST /auth/device-replacement/replace (the Login PIN proved from the new phone).
// REAL: the auth router (both code sign-in branches), the replacement router, device-proof signing and verification, the binding helper, the real Login PIN verifier (scrypt), the real attempt-guard reserve logic.
// SIMULATED: the database; activate_user_device (decision order copied from migration 20261004120000, including its session row and "other sessions end" steps); the Supabase Auth admin client; the biometric
// and approval revocations (recorded); the phone-code provider; the clock. No phone, SMS or hosted database. Evidence class: SIMULATED ONLY. In particular the atomic reserve across processes is a database function
// that is NOT exercised here (a single process is used), and concurrency here proves the logic, not the hosted database.
process.env.PIN_PEPPER_V1 = "ab".repeat(32); process.env.PIN_PEPPER_CURRENT = "1"; process.env.PIN_SCRYPT_LOG2N = "14";
process.env.OTP_MOCK_MODE = "true"; process.env.APP_ENV = "development"; process.env.NODE_ENV = "test";

const PHONE_LOCAL = "08012345678", PHONE_E164 = "+2348012345678", PHONE_BARE = "2348012345678", PIN = "482913";
const mem = vi.hoisted(() => ({
  db: null as unknown as import("../helpers/memDb").MemDb, activations: [] as Record<string, unknown>[], signedOut: [] as string[], revoked: [] as unknown[], voided: [] as string[], seq: 0,
  activateError: false, pinReadHook: null as null | ((n: number) => void), pinReads: 0, pinSelectError: false, events: [] as Record<string, any>[],
}));
vi.mock("../../src/lib/supabase", async () => {
  const { MemDb, fakeToken } = await import("../helpers/memDb");
  mem.db = new MemDb(); mem.db.unique.device_request_nonces = [["nonce"]];
  const rpc = async (fn: string, a: Record<string, any>) => {
    if (fn !== "activate_user_device") return { data: null, error: null };
    mem.activations.push(a);
    if (mem.activateError) return { data: null, error: { message: "activation failed" } };
    const devices = mem.db.rows("devices").filter(d => d.user_id === a.p_user_id), bound = devices.find(d => d.is_bound);
    let out: Record<string, unknown>;
    if (bound && bound.device_fingerprint === a.p_fingerprint) out = { outcome: "unchanged", device_id: bound.device_id, activation_kind: bound.activation_kind, activated_at: bound.activated_at };
    else {
      const ever = devices.some(d => d.activated_at);
      if (ever && !a.p_allow_replacement) return { data: { outcome: "verification_required" }, error: null };
      if (bound) bound.is_bound = false;
      const existing = devices.find(d => d.device_fingerprint === a.p_fingerprint);
      const row = existing ?? { device_id: "dev-" + (mem.db.rows("devices").length + 1), user_id: a.p_user_id, device_fingerprint: a.p_fingerprint };
      Object.assign(row, { is_bound: true, activation_kind: ever ? "replacement" : "first", activated_at: new Date().toISOString() });
      if (!existing) mem.db.rows("devices").push(row);
      if (ever) mem.db.rows("sessions").filter(s => s.user_id === a.p_user_id && s.is_active && s.device_id !== row.device_id && s.session_id !== a.p_session_id).forEach(s => { s.is_active = false; });
      out = { outcome: ever ? "replaced" : "bound_first", device_id: row.device_id, activation_kind: row.activation_kind, activated_at: row.activated_at, previous_device_id: bound?.device_id ?? null };
    }
    if (a.p_session_id) { const s = mem.db.rows("sessions").find(x => x.session_id === a.p_session_id); if (s) { s.device_id = out.device_id; } else mem.db.rows("sessions").push({ session_id: a.p_session_id, user_id: a.p_user_id, device_id: out.device_id, is_active: true }); }
    return { data: out, error: null };
  };
  const signIn = async () => ({ data: { session: { access_token: fakeToken("s-otp-" + (++mem.seq)), refresh_token: "r", expires_at: Math.floor(Date.now() / 1000) + 3600 }, user: { id: "u1" } }, error: null });
  const admin = {
    signOut: async (_t: string, scope: string) => { mem.signedOut.push(scope); return { error: null }; },
    createUser: async () => ({ data: { user: null }, error: { message: "A user with this phone is already registered" } }),
    listUsers: async () => ({ data: { users: [{ id: "u1", phone: PHONE_BARE, email: `${PHONE_BARE}@chiuba.local` }] }, error: null }),
    updateUserById: async () => ({ error: null }),
    getUserById: async () => ({ data: { user: { id: "u1", email: `${PHONE_BARE}@chiuba.local`, phone: PHONE_BARE } }, error: null }),
  };
  const from = (t: string) => {
    const q = mem.db.from(t) as any;
    if (t === "account_pins") {
      const ms = q.maybeSingle.bind(q);
      q.maybeSingle = async () => { if (mem.pinSelectError) return { data: null, error: { message: "pin lookup failed" } }; mem.pinReads++; mem.pinReadHook?.(mem.pinReads); return ms(); };
    }
    return q;
  };
  return { supabase: { from, rpc, auth: { admin } }, createAuthClient: () => ({ auth: { signInWithPassword: signIn } }) };
});
vi.mock("../../src/lib/otpProvider", () => ({
  otpProvider: {
    sendPhoneOtp: async () => ({ success: true }),
    verifyPhoneOtp: async (_p: string, otp: string) => otp === "654321" ? ({ success: true, userId: "u1", token: fakeToken("s-real-" + (++mem.seq)), refreshToken: "r" }) : ({ success: false }),
  },
}));
vi.mock("../../src/middleware/auth", () => ({ authMiddleware: (req: { userId?: string }, _r: unknown, next: () => void) => { req.userId = "u1"; next(); } }));
vi.mock("../../src/middleware/rateLimiter", async (orig) => ({ ...(await orig<typeof import("../../src/middleware/rateLimiter")>()), otpVerifyLimiter: [] }));
vi.mock("../../src/lib/deviceTracking", async (orig) => ({ ...(await orig<typeof import("../../src/lib/deviceTracking")>()), trackLoginDeviceAndSession: async () => undefined }));
vi.mock("../../src/lib/events", () => ({ emitEvent: async (e: Record<string, any>) => { mem.events.push(e); return { id: "e" }; } }));
vi.mock("../../src/lib/compliance", () => ({ writeAuditLog: async () => undefined, recordConsents: async () => undefined }));
vi.mock("../../src/lib/geoLocation", () => ({ geoLocationProvider: { resolve: async () => ({ location: null }) } }));
vi.mock("../../src/lib/transactionAuth", async (orig) => ({
  ...(await orig<typeof import("../../src/lib/transactionAuth")>()),
  revokeBiometricKeys: async (userId: string, opts: unknown) => { mem.revoked.push({ userId, opts }); },
  invalidateTransactionAuthorisations: async (userId: string) => { mem.voided.push(userId); },
}));

import authRouter from "../../src/routes/auth";
import replacementRouter from "../../src/routes/deviceReplacement";
import { issueDeviceChallenge, getBoundDevice, getNewDeviceRestriction } from "../../src/lib/deviceBinding";
import { signDeviceProof } from "../../../src/lib/deviceProof";
import { createAccountPin, checkAccountPin } from "../../src/lib/pinService";
import { __resetAttemptGuardMemory } from "../../src/lib/attemptGuard";
import { deviceReplacementPolicy } from "../../src/lib/deviceReplacementPolicy";

let server: Server; let base = "";
beforeAll(async () => { const app = express(); app.use(express.json()); app.use("/auth/device-replacement", replacementRouter); app.use("/auth", authRouter); await new Promise<void>(r => { server = app.listen(0, "127.0.0.1", () => r()); }); base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`; });
afterAll(() => new Promise<void>(r => server.close(() => r())));
const keyA = crypto.randomBytes(32).toString("hex"), keyB = crypto.randomBytes(32).toString("hex"), keyC = crypto.randomBytes(32).toString("hex");
const proof = (context: string, k: string) => signDeviceProof(k, issueDeviceChallenge().challenge, context, { deviceType: "ios", osVersion: "17.0" });
type R = { status: number; body: Record<string, any> };
const j = async (r: Response): Promise<R> => ({ status: r.status, body: await r.json().catch(() => ({})) as Record<string, any> });
const codeSignIn = async (k: string, branch: "mock" | "real" = "mock", devicePart = true): Promise<R> => j(await fetch(base + "/auth/verify-otp", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ phone: PHONE_LOCAL, otp: branch === "mock" ? "000000" : "654321", ...(devicePart ? { device: proof(`otp:${PHONE_E164}`, k) } : {}) }) }));
const replace = async (token: string, pin: string, k: string, device?: unknown): Promise<R> => j(await fetch(base + "/auth/device-replacement/replace", { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, body: JSON.stringify({ pin, device: device ?? proof("replace:u1", k) }) }));
const status = async (token: string): Promise<R> => j(await fetch(base + "/auth/onboarding-status", { headers: { authorization: `Bearer ${token}` } }));
const bound = () => mem.db.rows("devices").filter(d => d.is_bound);
const ownerBound = async () => { const r = await codeSignIn(keyA); expect(r.body.deviceActivation).toBe("bound_first"); return r.body.token as string; };
const setUp = async (pinState: "pin" | "legacy" | "never" = "pin") => {
  mem.db.rows("users").push({ id: "u1", email: `${PHONE_BARE}@chiuba.local`, phone_number: PHONE_E164 });
  mem.db.rows("profiles").push({ user_id: "u1", pin_set: pinState !== "never" });
  if (pinState === "pin") await createAccountPin("u1", PIN);
};
beforeEach(() => {
  mem.db.reset(); mem.activations = []; mem.signedOut = []; mem.revoked = []; mem.voided = []; mem.seq = 0; mem.activateError = false; mem.pinReadHook = null; mem.pinReads = 0; mem.pinSelectError = false; mem.events = [];
  __resetAttemptGuardMemory(); deviceReplacementPolicy.requirePinForReplacement = true; deviceReplacementPolicy.allowUnboundRecoveryRequests = false;
});
afterEach(() => { deviceReplacementPolicy.requirePinForReplacement = false; deviceReplacementPolicy.allowUnboundRecoveryRequests = false; process.env.PIN_PEPPER_V1 = "ab".repeat(32); });

describe("the code step (both sign-in branches): a code alone never replaces a phone the account has had", () => {
  it.each([["mock"], ["real"]] as const)("%s branch: the first phone is still bound by its code (nothing is being replaced)", async (branch) => {
    await setUp(); const r = await codeSignIn(keyA, branch); expect([r.status, r.body.deviceActivation]).toEqual([200, "bound_first"]); expect(bound()).toHaveLength(1);
  });
  it.each([["mock"], ["real"]] as const)("%s branch: a second phone with only a code gets an UNBOUND session and 'replacement pending'; nothing about the owner changes", async (branch) => {
    await setUp(); const ownerToken = await ownerBound(); const ownerDevice = bound()[0].device_id; mem.revoked = []; mem.voided = []; mem.signedOut = [];
    const r = await codeSignIn(keyB, branch);
    expect(r.status).toBe(200); expect(r.body).toMatchObject({ deviceActivation: "replacement_pending", deviceReplacement: "pending", deviceReplacementPath: "pin" });
    expect(bound().map(d => d.device_id)).toEqual([ownerDevice]);
    expect(mem.revoked).toEqual([]); expect(mem.voided).toEqual([]); expect(mem.signedOut).not.toContain("others");
    expect(mem.db.rows("sessions").filter(s => s.is_active).map(s => s.device_id)).toEqual([ownerDevice]);    // the owner's session is intact; the new session has NO session row
    expect(mem.db.rows("sessions").some(s => String(s.session_id).startsWith("s-real-") || String(s.session_id).startsWith("s-otp-2"))).toBe(false);
    expect(ownerToken).toBeTruthy();
  });
  it("the new phone's session is server-derived 'pending' and survives an app kill and restart (the answer comes from the server, not the app)", async () => {
    await setUp(); await ownerBound(); const r = await codeSignIn(keyB);
    const s1 = await status(r.body.token); const s2 = await status(r.body.token);
    expect(s1.body).toMatchObject({ deviceReplacementPending: true, deviceReplacementPath: "pin" }); expect(s2.body).toMatchObject({ deviceReplacementPending: true });
  });
  it("an account that had a device which was later removed is still protected (a phone code alone cannot bind a new phone to it)", async () => {
    await setUp(); await ownerBound(); mem.db.rows("devices")[0].is_bound = false;
    const r = await codeSignIn(keyB); expect(r.body.deviceActivation).toBe("replacement_pending"); expect(bound()).toHaveLength(0);
  });
  it("SWITCH OFF preserves today's behaviour exactly: the code replaces the phone and the replacement route says unavailable", async () => {
    deviceReplacementPolicy.requirePinForReplacement = false; await setUp(); await ownerBound();
    const r = await codeSignIn(keyB); expect(r.body.deviceActivation).toBe("replaced"); expect(r.body.deviceReplacement).toBeUndefined();
    const s = await status(r.body.token); expect(s.body.deviceReplacementPending).toBe(false);
    const rep = await replace(r.body.token, PIN, keyB); expect([rep.status, rep.body.code]).toEqual([503, "DEVICE_REPLACEMENT_UNAVAILABLE"]);
  });
});

describe("the replacement: the Login PIN proved from the new phone", () => {
  it("a correct PIN replaces the bound phone ONCE, with every existing side effect, applies the 24-hour restriction and records the PIN as proved for this session", async () => {
    await setUp(); await ownerBound(); mem.revoked = []; mem.voided = []; mem.signedOut = [];
    const pending = await codeSignIn(keyB); const r = await replace(pending.body.token, PIN, keyB);
    expect(r.status).toBe(200); expect(r.body).toMatchObject({ success: true, outcome: "replaced" }); expect(typeof r.body.newDeviceRestrictedUntil).toBe("string");
    expect(bound()).toHaveLength(1); expect(bound()[0].activation_kind).toBe("replacement");
    expect(mem.revoked).toHaveLength(1); expect((mem.revoked[0] as { opts: { reason: string } }).opts.reason).toBe("device_replaced"); expect(mem.voided).toEqual(["u1"]); expect(mem.signedOut).toContain("others");
    expect(await getNewDeviceRestriction("u1")).not.toBeNull();
    const sid = JSON.parse(Buffer.from(String(pending.body.token).split(".")[1], "base64url").toString()).session_id as string;
    const proofRow = mem.db.rows("auth_session_proofs").find(p => p.session_id === sid)!; expect(!!proofRow.pin_verified_at).toBe(true); expect(proofRow.device_id).toBe(bound()[0].device_id);
    expect((await status(pending.body.token)).body.deviceReplacementPending).toBe(false);
  });
  it("a wrong PIN changes NOTHING: the bound phone, every session, the biometric key, unused approvals, the restriction state and the proof nonce are as before", async () => {
    await setUp(); await ownerBound(); const ownerDevice = bound()[0].device_id; mem.revoked = []; mem.voided = []; mem.signedOut = [];
    const pending = await codeSignIn(keyB); const nonces = mem.db.rows("device_request_nonces").length; mem.activations = [];
    const r = await replace(pending.body.token, "111222", keyB);
    expect([r.status, r.body.code]).toEqual([401, "PIN_INCORRECT"]);
    expect(bound().map(d => d.device_id)).toEqual([ownerDevice]); expect(mem.revoked).toEqual([]); expect(mem.voided).toEqual([]); expect(mem.signedOut).not.toContain("others");
    expect(mem.db.rows("sessions").filter(s => s.is_active && s.device_id === ownerDevice)).toHaveLength(1);
    expect(mem.db.rows("device_request_nonces").length).toBe(nonces);                  // the replacement proof's nonce was NOT consumed
    expect(mem.activations.filter(a => a.p_allow_replacement === true)).toHaveLength(0);
  });
  it("the same signed proof still works after a wrong PIN (nothing was consumed) and is single-use after success: a replay is refused", async () => {
    await setUp(); await ownerBound(); const pending = await codeSignIn(keyB); const p = proof("replace:u1", keyB);
    expect((await replace(pending.body.token, "111222", keyB, p)).status).toBe(401);
    expect((await replace(pending.body.token, PIN, keyB, p)).status).toBe(200);
    const again = await replace(pending.body.token, PIN, keyB, p); expect(again.status).toBe(400); expect(again.body.code).toBe("INVALID_DEVICE_PROOF");
  });
  it("an expired code (older than 10 minutes) is refused and nothing changes", async () => {
    await setUp(); await ownerBound(); const pending = await codeSignIn(keyB);
    const sid = JSON.parse(Buffer.from(String(pending.body.token).split(".")[1], "base64url").toString()).session_id as string;
    mem.db.rows("auth_session_proofs").find(p => p.session_id === sid)!.otp_verified_at = new Date(Date.now() - 11 * 60_000).toISOString();
    const r = await replace(pending.body.token, PIN, keyB); expect([r.status, r.body.code]).toEqual([403, "FRESH_OTP_REQUIRED"]); expect(bound()).toHaveLength(1);
    expect((await status(pending.body.token)).body.deviceReplacementPending).toBe(false);                 // a stale session is simply not pending: it opens nothing
  });
  it("the CURRENT Login PIN is the one checked: after the PIN is changed the old PIN is refused and the new one works", async () => {
    await setUp(); await ownerBound(); const pending = await codeSignIn(keyB);
    mem.db.rows("account_pins").length = 0; await createAccountPin("u1", "739150");
    expect((await replace(pending.body.token, PIN, keyB)).status).toBe(401);
    expect((await replace(pending.body.token, "739150", keyB)).status).toBe(200);
  });
  it("a PIN changed WHILE the request runs (after it was proved, before the phone is bound) refuses and binds nothing", async () => {
    await setUp(); await ownerBound(); const pending = await codeSignIn(keyB); mem.pinReads = 0; mem.activations = [];
    mem.pinReadHook = (n) => { if (n === 4) mem.db.rows("account_pins")[0].pin_version = 2; };           // read 1 = the code-freshness state, 2 = the account state, 3 = the PIN check, 4 = the re-check
    const r = await replace(pending.body.token, PIN, keyB); expect([r.status, r.body.code]).toEqual([409, "PIN_CHANGED"]); expect(bound()).toHaveLength(1);
    expect(mem.activations.filter(a => a.p_allow_replacement === true)).toHaveLength(0);
  });
  it("a PIN-record read failure refuses (503) and binds nothing; a missing PIN secret refuses and binds nothing", async () => {
    await setUp(); await ownerBound(); const pending = await codeSignIn(keyB);
    mem.pinSelectError = true; const a = await replace(pending.body.token, PIN, keyB); expect(a.status).toBe(503); mem.pinSelectError = false;
    delete process.env.PIN_PEPPER_V1; const b = await replace(pending.body.token, PIN, keyB); expect(b.status).toBe(503);
    expect(bound()).toHaveLength(1); expect(mem.revoked).toEqual([]);
  });
  it("an activation failure leaves the previous phone, sessions, biometric key and approvals intact", async () => {
    await setUp(); await ownerBound(); const ownerDevice = bound()[0].device_id; mem.revoked = []; mem.voided = []; mem.signedOut = [];
    const pending = await codeSignIn(keyB); mem.activateError = true;
    const r = await replace(pending.body.token, PIN, keyB); expect(r.status).toBe(503);
    expect(bound().map(d => d.device_id)).toEqual([ownerDevice]); expect(mem.revoked).toEqual([]); expect(mem.voided).toEqual([]); expect(mem.signedOut).not.toContain("others");
  });
});

describe("attempt limits and lock-out protection", () => {
  it("five wrong PINs from the new phone lock the REPLACEMENT (even a correct PIN is then refused), and the owner's own PIN and normal PIN lock are untouched", async () => {
    await setUp(); await ownerBound(); const pending = await codeSignIn(keyB);
    const codes: string[] = []; for (let i = 0; i < 5; i++) codes.push((await replace(pending.body.token, "111222", keyB)).body.code);
    expect(codes.slice(0, 4)).toEqual(Array(4).fill("PIN_INCORRECT")); expect(codes[4]).toBe("PIN_LOCKED");
    const after = await replace(pending.body.token, PIN, keyB); expect([after.status, after.body.code]).toEqual([429, "PIN_LOCKED"]); expect(bound()).toHaveLength(1);
    const owner = await checkAccountPin("u1", PIN); expect(owner.kind).toBe("ok");                       // the owner's normal PIN check still works: the attacker's guesses were charged elsewhere
    expect(mem.events.some(e => e.eventType === "pin_locked" && e.payload?.scope === "device_replacement")).toBe(true);
  });
  it("KEY ROTATION does not bypass the ceiling: a brand-new device key after five wrong attempts is refused at once", async () => {
    await setUp(); await ownerBound(); const pending = await codeSignIn(keyB);
    for (let i = 0; i < 5; i++) await replace(pending.body.token, "111222", keyB);
    const rotated = await replace(pending.body.token, PIN, keyC); expect([rotated.status, rotated.body.code]).toEqual([429, "PIN_LOCKED"]); expect(bound()).toHaveLength(1);
  });
  it("accepted residual risk, made explicit: an attacker who exhausts the budget also blocks a genuine new phone's replacement until the window ends; the owner's existing phone is unaffected", async () => {
    await setUp(); const ownerToken = await ownerBound(); const pendingAttacker = await codeSignIn(keyB);
    for (let i = 0; i < 5; i++) await replace(pendingAttacker.body.token, "111222", keyB);
    const pendingGenuine = await codeSignIn(keyC); const genuine = await replace(pendingGenuine.body.token, PIN, keyC);
    expect([genuine.status, genuine.body.code]).toEqual([429, "PIN_LOCKED"]);                            // the cost of the protection (bounded by the window)
    expect(typeof genuine.body.retryAfterSeconds).toBe("number");
    expect(bound()[0].device_fingerprint).toBeTruthy(); expect(ownerToken).toBeTruthy();
  });
  it("CONCURRENT wrong attempts cannot exceed the atomic budget: of twelve simultaneous wrong PINs at most five are judged, the rest are refused unjudged", async () => {
    await setUp(); await ownerBound(); const pending = await codeSignIn(keyB);
    const rs = await Promise.all(Array.from({ length: 12 }, () => replace(pending.body.token, "111222", keyB)));
    const judged = rs.filter(r => r.body.code === "PIN_INCORRECT").length; const lockedNow = rs.filter(r => r.body.code === "PIN_LOCKED").length;
    expect(judged).toBeLessThanOrEqual(5); expect(judged + lockedNow).toBe(12); expect(bound()).toHaveLength(1);
  });
  it("the first correct PIN clears the replacement counters, so a later genuine replacement is not penalised for earlier typos", async () => {
    await setUp(); await ownerBound(); const pending = await codeSignIn(keyB);
    for (let i = 0; i < 3; i++) await replace(pending.body.token, "111222", keyB);
    expect((await replace(pending.body.token, PIN, keyB)).status).toBe(200);
  });
});

describe("simultaneous replacements and account states", () => {
  it("two phones that both prove the PIN at the same time end with exactly ONE bound phone and no partial state (the activation is serialised)", async () => {
    await setUp(); await ownerBound(); const p1 = await codeSignIn(keyB); const p2 = await codeSignIn(keyC);
    const [a, b] = await Promise.all([replace(p1.body.token, PIN, keyB), replace(p2.body.token, PIN, keyC)]);
    expect([a.status, b.status]).toEqual([200, 200]); expect(bound()).toHaveLength(1);
    expect(mem.db.rows("devices").filter(d => d.is_bound && d.activation_kind === "replacement")).toHaveLength(1);
  });
  it("a LEGACY account (PIN flag set, no server PIN) gets path 'recovery': the new phone is NOT bound and the replacement says a review is needed", async () => {
    await setUp("legacy"); await ownerBound(); const pending = await codeSignIn(keyB);
    expect(pending.body).toMatchObject({ deviceReplacement: "pending", deviceReplacementPath: "recovery" });
    const r = await replace(pending.body.token, PIN, keyB); expect([r.status, r.body.code]).toEqual([403, "RECOVERY_REQUIRED"]); expect(bound()).toHaveLength(1);
  });
  it("an account that NEVER set a PIN is not interchangeable with the others: a code alone does not replace its phone either, the replacement is 'not available', and the owner keeps access", async () => {
    await setUp("never"); const first = await codeSignIn(keyA); expect(first.body.deviceActivation).toBe("bound_first");
    const pending = await codeSignIn(keyB); expect(pending.body).toMatchObject({ deviceReplacement: "pending", deviceReplacementPath: "unavailable" });
    const r = await replace(pending.body.token, PIN, keyB); expect([r.status, r.body.code]).toEqual([403, "REPLACEMENT_NOT_AVAILABLE"]); expect(bound()).toHaveLength(1);
  });
  it("a state lookup failure at the code step fails closed (an error, no token, nothing bound): it never falls back to allowing the replacement", async () => {
    await setUp(); await ownerBound(); mem.pinSelectError = true;
    const r = await codeSignIn(keyB); expect(r.status).toBe(500); expect(r.body.token).toBeUndefined(); expect(bound()).toHaveLength(1);
  });
});

describe("the defect the earlier test recorded, with the switch on", () => {
  it("INVARIANT HOLDS WITH THE SWITCH ON: a phone code alone does not replace the bound phone (the original G1 expected-fail test stays as it is, because the switch is OFF in the product)", async () => {
    await setUp(); await ownerBound(); const ownerFp = bound()[0].device_fingerprint;
    const swapper = await codeSignIn(keyB); expect(swapper.body.deviceActivation).not.toBe("replaced"); expect(bound()[0].device_fingerprint).toBe(ownerFp);
    expect((await getBoundDevice("u1"))?.device_fingerprint).toBe(ownerFp);
  });
});
