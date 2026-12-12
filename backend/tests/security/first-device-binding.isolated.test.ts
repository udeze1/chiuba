import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest";
import fs from "node:fs";
import path from "node:path";
import express from "express";
import crypto from "node:crypto";
import type { Server } from "http";
import type { AddressInfo } from "net";
import { fakeToken } from "../helpers/memDb";

// Step 2.2 (FG-33): a password sign-in, or a session that only knows the password, can never claim an account's first device. The REAL auth router, REAL device-proof signing and verification and the
// REAL binding helper. SIMULATED: the database, Supabase password sign-in, and activate_user_device (its decision order is copied from migration 20261004120000). No phone or SMS.
process.env.PIN_PEPPER_V1 = "ab".repeat(32); process.env.PIN_PEPPER_CURRENT = "1"; process.env.PIN_SCRYPT_LOG2N = "14";
process.env.OTP_MOCK_MODE = "true"; process.env.APP_ENV = "development"; process.env.NODE_ENV = "test";

const mem = vi.hoisted(() => ({ db: null as unknown as import("../helpers/memDb").MemDb, activations: [] as Record<string, unknown>[], tracked: 0, signedOut: 0 }));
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
    if (bound) bound.is_bound = false;
    const row = { device_id: "dev-new", user_id: a.p_user_id, device_fingerprint: a.p_fingerprint, is_bound: true, activation_kind: ever ? "replacement" : "first", activated_at: new Date().toISOString() };
    mem.db.rows("devices").push(row); return { data: { outcome: ever ? "replaced" : "bound_first", device_id: row.device_id, activation_kind: row.activation_kind, activated_at: row.activated_at }, error: null };
  };
  const signInWithPassword = async () => ({ data: { session: { access_token: fakeToken("s-pw"), refresh_token: "r", expires_at: Math.floor(Date.now() / 1000) + 3600 }, user: { id: "u1" } }, error: null });
  return { supabase: { from: (t: string) => mem.db.from(t), rpc, auth: { admin: { signOut: async () => { mem.signedOut++; return { error: null }; } } } }, createAuthClient: () => ({ auth: { signInWithPassword } }) };
});
vi.mock("../../src/middleware/auth", () => ({ authMiddleware: (req: { headers: Record<string, string>; userId?: string }, _r: unknown, next: () => void) => { req.userId = "u1"; next(); } }));
vi.mock("../../src/lib/deviceTracking", async (orig) => ({ ...(await orig<typeof import("../../src/lib/deviceTracking")>()), trackLoginDeviceAndSession: async () => { mem.tracked++; } }));
vi.mock("../../src/lib/events", () => ({ emitEvent: async () => ({ id: "e" }) }));
vi.mock("../../src/lib/compliance", () => ({ writeAuditLog: async () => undefined, recordConsents: async () => undefined }));

import authRouter from "../../src/routes/auth";
import { issueDeviceChallenge } from "../../src/lib/deviceBinding";
import { signDeviceProof } from "../../../src/lib/deviceProof";
import { recordOtpProof } from "../../src/lib/pinService";
import { __resetAttemptGuardMemory } from "../../src/lib/attemptGuard";

let server: Server; let base = "";
beforeAll(async () => { const app = express(); app.use(express.json()); app.use("/auth", authRouter); await new Promise<void>(r => { server = app.listen(0, "127.0.0.1", () => r()); }); base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`; });
afterAll(() => new Promise<void>(r => server.close(() => r())));
const EMAIL = "a@example.test";
const keyA = crypto.randomBytes(32).toString("hex"), keyB = crypto.randomBytes(32).toString("hex");
const proof = (context: string, k = keyA) => signDeviceProof(k, issueDeviceChallenge().challenge, context, { deviceType: "ios", osVersion: "17.0" });
const post = async (p: string, body: unknown, sid?: string) => { const r = await fetch(base + p, { method: "POST", headers: { "content-type": "application/json", ...(sid ? { authorization: `Bearer ${fakeToken(sid)}` } : {}) }, body: JSON.stringify(body) }); return { status: r.status, body: await r.json().catch(() => ({})) as Record<string, any> }; };
const login = (k?: string) => post("/auth/login", { email: EMAIL, password: "pw", ...(k ? { device: proof(`login:${EMAIL}`, k) } : {}) });
const bind = (sid: string, k = keyA) => post("/auth/device/bind", proof("bind:u1", k), sid);
const account = (pinSet: boolean) => mem.db.rows("profiles").push({ user_id: "u1", pin_set: pinSet });
const boundDevices = () => mem.db.rows("devices").filter(d => d.is_bound).length;
beforeEach(() => { mem.db.reset(); mem.activations = []; mem.tracked = 0; mem.signedOut = 0; __resetAttemptGuardMemory(); mem.db.rows("users").push({ id: "u1", email: EMAIL }); });

describe("password sign-in", () => {
  it("never-bound account with a valid device proof: signs in, binds NOTHING, new-location tracking still runs", async () => {
    account(true); const r = await login(keyA);
    expect(r.status).toBe(200); expect(mem.activations).toHaveLength(0); expect(boundDevices()).toBe(0); expect(mem.tracked).toBe(1);
  });
  it("never-bound account without a proof (the staff dashboard): unchanged, recorded once as before", async () => { account(true); expect((await login()).status).toBe(200); expect(mem.activations).toHaveLength(0); expect(mem.tracked).toBe(1); });
  it("the account's own bound phone: unchanged", async () => {
    account(true); await recordOtpProof("s-o", "u1"); expect((await bind("s-o")).body.outcome).toBe("bound_first");
    const r = await login(keyA); expect(r.status).toBe(200); expect(boundDevices()).toBe(1);
  });
  it("a different phone, or a removed device history: refused until a phone code, session ended", async () => {
    account(true); await recordOtpProof("s-o", "u1"); await bind("s-o");
    const other = await login(keyB); expect([other.status, other.body.code]).toEqual([403, "NEW_DEVICE_VERIFICATION_REQUIRED"]); expect(mem.signedOut).toBe(1);
    mem.db.rows("devices")[0].is_bound = false; __resetAttemptGuardMemory();
    expect((await login(keyB)).body.code).toBe("NEW_DEVICE_VERIFICATION_REQUIRED"); expect(boundDevices()).toBe(0);
  });
  it("a bound account still requires a device proof", async () => { account(true); await recordOtpProof("s-o", "u1"); await bind("s-o"); expect((await login()).body.code).toBe("DEVICE_CREDENTIAL_REQUIRED"); });
});

describe("the password session cannot take the first device by the other door either (/auth/device/bind)", () => {
  it.each([[true], [false]])("pin_set=%s: a session with no phone code is refused", async (pinSet) => {
    account(pinSet); await login(keyA);
    const r = await bind("s-pw"); expect([r.status, r.body.code]).toEqual([403, "NEW_DEVICE_VERIFICATION_REQUIRED"]); expect(boundDevices()).toBe(0);
  });
  it("another customer's code proof on the same session id does not count", async () => { account(true); await recordOtpProof("s-x", "someone-else"); expect((await bind("s-x")).status).toBe(403); });
  it("FG-33: an unfinished account with NO session record is refused (absence of a record is not proof of a phone code)", async () => {
    account(false); const r = await bind("s-new"); expect([r.status, r.body.code]).toEqual([403, "NEW_DEVICE_VERIFICATION_REQUIRED"]); expect(boundDevices()).toBe(0); expect(mem.activations).toHaveLength(0);
  });
  it("FG-33: an unfinished account with an UNKNOWN origin (no session id in the token) is refused", async () => {
    account(false); const r = await post("/auth/device/bind", proof("bind:u1"), undefined); expect([r.status, r.body.code]).toEqual([403, "NEW_DEVICE_VERIFICATION_REQUIRED"]); expect(boundDevices()).toBe(0);
  });
  it("FG-33: an unfinished account whose session is recorded as a PASSWORD session is refused", async () => {
    account(false); await login(keyA); const r = await bind("s-pw"); expect([r.status, r.body.code]).toEqual([403, "NEW_DEVICE_VERIFICATION_REQUIRED"]); expect(boundDevices()).toBe(0);
  });
  it("FG-33: an unfinished account whose record has an invalid (empty) verification is refused", async () => {
    account(false); await recordOtpProof("s-bad", "u1"); mem.db.rows("auth_session_proofs")[0].otp_verified_at = null;
    expect((await bind("s-bad")).status).toBe(403); expect(boundDevices()).toBe(0);
  });
  it("FG-33: another customer's record on the same session id does not count for an unfinished account either", async () => {
    account(false); await recordOtpProof("s-y", "someone-else"); expect((await bind("s-y")).status).toBe(403); expect(boundDevices()).toBe(0);
  });
  it("FG-33: a failed record lookup refuses (never assumes safe)", async () => {
    account(false); const real = mem.db.from.bind(mem.db); const spy = vi.spyOn(mem.db, "from").mockImplementation((t: string) => { if (t === "auth_session_proofs") throw new Error("lookup failed"); return real(t); });
    const r = await bind("s-err"); spy.mockRestore(); expect(r.status).toBeGreaterThanOrEqual(400); expect(boundDevices()).toBe(0);
  });
  it("FG-33: legitimate onboarding: a session recorded with a phone code binds the first phone", async () => {
    account(false); await recordOtpProof("s-ok", "u1"); expect((await bind("s-ok")).body.outcome).toBe("bound_first"); expect(boundDevices()).toBe(1);
  });
  it("onboarding: a session that began with a code may bind even long afterwards", async () => {
    account(false); await recordOtpProof("s-on", "u1"); mem.db.rows("auth_session_proofs")[0].otp_verified_at = new Date(Date.now() - 2 * 86400_000).toISOString();
    expect((await bind("s-on")).body.outcome).toBe("bound_first");
  });
  it("finished account: the code must be fresh", async () => {
    account(true); await recordOtpProof("s-late", "u1"); mem.db.rows("auth_session_proofs")[0].otp_verified_at = new Date(Date.now() - 11 * 60_000).toISOString();
    expect((await bind("s-late")).status).toBe(403); await recordOtpProof("s-late", "u1"); expect((await bind("s-late")).body.outcome).toBe("bound_first");
  });
  it("repeating the bind on the same phone is harmless", async () => { account(true); await recordOtpProof("s-o", "u1"); await bind("s-o"); expect((await bind("s-o")).body.outcome).toBe("unchanged"); expect(boundDevices()).toBe(1); });
});

describe("FG-33: the phone-code record for a brand-new customer is written when the account is created", () => {
  it("verify-identity records the session's phone code right after the account is provisioned, and only on that path (source check; the full sign-up is covered in the onboarding tests)", () => {
    const src = fs.readFileSync(path.join(__dirname, "../../src/routes/auth.ts"), "utf8").replace(/\r\n/g, "\n");
    const call = "await recordOtpProof(sessionIdOf(req.headers.authorization), userId);";
    expect(src.split(call).length - 1).toBe(1);
    const at = src.indexOf(call), before = src.slice(Math.max(0, at - 400), at);
    expect(before).toContain("({ accountNumber, referralCode } = accountResult);");
    expect(src).not.toContain("sessionRecordedWithoutPhoneCode(req.userId");
  });
});
