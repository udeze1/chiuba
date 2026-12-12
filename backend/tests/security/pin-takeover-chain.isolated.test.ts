import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest";
import { pinResetSafeguard } from "../../src/lib/recoveryPolicy";
// The temporary review-only safeguard (FG-37) is switched OFF here so the retained self-service logic keeps being tested. Its live behaviour is tested in pin-takeover-chain ("TEMPORARY SAFEGUARD").
beforeEach(() => { pinResetSafeguard.reviewOnly = false; });
import { verifiedUnderPolicy } from "../helpers/recoveryEvidence";
import express from "express";
import crypto from "crypto";
import type { Server } from "http";
import type { AddressInfo } from "net";
import { fakeToken } from "../helpers/memDb";

// FG-33 / FG-34 / FG-36: the account-takeover chain against the REAL device guards (bound device, session, per-request signature with a real P-256 key), the REAL Login PIN gate,
// the REAL PIN and Transaction PIN routes. SIMULATED: the database (in memory), the device-activation and recovery database functions (rows are seeded; see
// device-binding and admin-recovery-review tests), phone codes (a proof row stands for "a code was accepted"). Nothing here involves a real phone or real SMS.
process.env.PIN_PEPPER_V1 = "ab".repeat(32); process.env.PIN_PEPPER_CURRENT = "1"; process.env.PIN_SCRYPT_LOG2N = "14";

const mem = vi.hoisted(() => ({ db: null as unknown as import("../helpers/memDb").MemDb }));
vi.mock("../../src/lib/supabase", async () => {
  const { MemDb } = await import("../helpers/memDb");
  mem.db = new MemDb(); mem.db.unique.account_pins = [["user_id"]]; mem.db.unique.device_request_nonces = [["nonce"]];
  return { createAuthClient: () => ({}), supabase: { from: (t: string) => mem.db.from(t), auth: { admin: {} }, rpc: async (fn: string, a: Record<string, unknown>) => {
    const cases = mem.db.rows("account_recovery_cases");
    if (fn === "open_account_recovery_case") {
      const ex = cases.find(c => c.user_id === a.p_user_id && c.kind === a.p_kind && (c.status === "pending" || c.status === "approved"));
      if (ex) return { data: { outcome: "existing", case_id: ex.id, status: ex.status }, error: null };
      const row = { id: crypto.randomUUID(), user_id: a.p_user_id, kind: a.p_kind, status: "pending", device_id: a.p_device_id };
      cases.push(row); return { data: { outcome: "opened", case_id: row.id, status: "pending" }, error: null };
    }
    if (fn === "complete_account_recovery_case") {
      const c = cases.find(x => x.id === a.p_case_id);
      if (!c || c.status !== "approved") return { data: { outcome: "not_approved" }, error: null };
      if (c.device_id !== a.p_device_id) return { data: { outcome: "wrong_device" }, error: null };
      c.status = "completed"; return { data: { outcome: "completed" }, error: null };
    }
    return { data: null, error: null };
  } } };
});
vi.mock("../../src/middleware/auth", () => ({ authMiddleware: (req: { headers: Record<string, string>; userId?: string }, _r: unknown, next: () => void) => { req.userId = "u1"; next(); } }));
vi.mock("../../src/lib/events", () => ({ emitEvent: async () => ({ id: "e" }) }));
vi.mock("../../src/lib/compliance", () => ({ writeAuditLog: async () => undefined, recordConsents: async () => undefined }));

import authPin from "../../src/routes/authPin";
import transactionPin from "../../src/routes/transactionPin";
import { requireBoundDevice } from "../../src/middleware/requireBoundDevice";
import { requireDeviceSignature } from "../../src/middleware/requireDeviceSignature";
import { requirePinVerified } from "../../src/middleware/requirePinVerified";
import { requireTransactionAuthorisation } from "../../src/middleware/requireTransactionAuthorisation";
import { recordOtpProof, createAccountPin, markPinVerified } from "../../src/lib/pinService";
import { __resetAttemptGuardMemory } from "../../src/lib/attemptGuard";
import { signedHeaders } from "../helpers/deviceSigning";
import fs from "node:fs";
import path from "node:path";
import { createTransactionPin } from "../../src/lib/transactionPin";
import { requiresDeviceSignature } from "../../../src/lib/requestSigningPolicy";

const keyPair = () => { const e = crypto.createECDH("prime256v1"); e.generateKeys(); return { priv: e.getPrivateKey("hex").padStart(64, "0"), pub: e.getPublicKey("hex", "uncompressed") }; };
const attacker = keyPair(), owner = keyPair();
const MIN = 60_000, ago = (ms: number) => new Date(Date.now() - ms).toISOString();

let server: Server; let base = "";
beforeAll(async () => {
  const app = express(); app.use(express.json({ verify: (req, _res, buf) => { (req as unknown as { rawBody: Buffer }).rawBody = buf; } }));
  app.use("/auth/pin", authPin); app.use("/auth/tx-pin", transactionPin);
  const asUser = (q: express.Request, _r: express.Response, n: express.NextFunction) => { (q as unknown as { userId: string }).userId = "u1"; n(); };
  app.post("/contribute", asUser, requireBoundDevice, requirePinVerified, requireDeviceSignature, (_q, r) => { r.json({ moved: true }); });
  app.post("/withdraw", asUser, requireBoundDevice, requirePinVerified, requireDeviceSignature, requireTransactionAuthorisation("withdraw"), (_q, r) => { r.json({ moved: true }); });
  app.post("/signed-only", asUser, requireDeviceSignature, (_q, r) => { r.json({ ok: true }); });
  await new Promise<void>(r => { server = app.listen(0, "127.0.0.1", () => r()); }); base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>(r => server.close(() => r())));
beforeEach(() => { mem.db.reset(); __resetAttemptGuardMemory(); mem.db.rows("profiles").push({ user_id: "u1", pin_set: true }); });

const bind = (deviceId: string, key: { pub: string }, activatedAt: string, kind: "first" | "replacement") => {
  for (const d of mem.db.rows("devices")) d.is_bound = false;
  mem.db.rows("devices").push({ device_id: deviceId, user_id: "u1", is_bound: true, public_key: key.pub, device_fingerprint: deviceId, activated_at: activatedAt, activation_kind: kind });
};
/** A phone-code sign-in on a device: a session row on that device and a fresh code proof. */
const codeSignIn = async (sid: string, deviceId: string) => { mem.db.rows("sessions").push({ session_id: sid, user_id: "u1", device_id: deviceId, is_active: true }); await recordOtpProof(sid, "u1"); };
const call = async (path: string, body: unknown, sid: string, key: { priv: string } | null) => {
  const text = JSON.stringify(body);
  const r = await fetch(base + path, { method: "POST", body: text, headers: { "content-type": "application/json", authorization: `Bearer ${fakeToken(sid)}`, ...(key ? signedHeaders(key.priv, "POST", path, text) : {}) } });
  return { status: r.status, body: await r.json().catch(() => ({})) as Record<string, unknown> };
};
const pins = () => mem.db.rows("account_pins").length;

describe("FG-34: phone control alone no longer creates credentials for an account with no server PIN", () => {
  for (const kind of ["first", "replacement"] as const) {
    it(`SIM-swapper on a new phone (${kind} activation): enrol, reset, Transaction PIN and payments are all refused`, async () => {
      bind("dev-attacker", attacker, ago(0), kind); await codeSignIn("s-a", "dev-attacker");
      const enrol = await call("/auth/pin/enroll", { pin: "482915" }, "s-a", attacker);
      expect([enrol.status, enrol.body.code]).toEqual([403, "RECOVERY_PENDING"]);
      expect((await call("/auth/pin/reset", { newPin: "482915" }, "s-a", attacker)).body.code).toBe("RECOVERY_PENDING");
      expect((await call("/auth/tx-pin/create", { pin: "8264" }, "s-a", attacker)).body.code).toBe("PIN_ENROLMENT_REQUIRED");
      expect((await call("/withdraw", { amount: 1000 }, "s-a", attacker)).status).toBe(403);
      expect((await call("/contribute", {}, "s-a", attacker)).body.code).toBe("PIN_ENROLMENT_REQUIRED");
      expect(pins()).toBe(0); expect(mem.db.rows("account_transaction_pins")).toHaveLength(0);
      expect(mem.db.rows("account_recovery_cases")).toHaveLength(1);
    });
  }
  it("FG-36: signing in a SECOND time with another code on the same new phone does not make it trusted", async () => {
    bind("dev-attacker", attacker, ago(60 * MIN), "replacement"); await codeSignIn("s-b", "dev-attacker");        // device is now an hour old
    expect((await call("/auth/pin/reset", { newPin: "482915" }, "s-b", attacker)).body.code).toBe("RECOVERY_PENDING");
    expect(pins()).toBe(0);
  });
  it("FG-36: the same holds for an account that HAS a server PIN: the second-code reset no longer replaces it", async () => {
    await createAccountPin("u1", "739150"); const before = mem.db.rows("account_pins")[0].verifier;
    bind("dev-attacker", attacker, ago(60 * MIN), "replacement"); await codeSignIn("s-b", "dev-attacker");
    expect((await call("/auth/pin/reset", { newPin: "482915" }, "s-b", attacker)).body.code).toBe("RECOVERY_PENDING");
    expect(mem.db.rows("account_pins")[0].verifier).toBe(before);
  });
  it("the genuine customer on a phone where the PIN has been proven before can still reset it with a fresh code", async () => {
    await createAccountPin("u1", "739150"); bind("dev-owner", owner, ago(60 * MIN), "first");
    await codeSignIn("s-old", "dev-owner"); await markPinVerified("s-old", "u1", 1);
    await codeSignIn("s-new", "dev-owner");
    expect((await call("/auth/pin/reset", { newPin: "482915" }, "s-new", owner)).status).toBe(200);
  });
});

describe("FG-34: the authorised recovery route", () => {
  const approve = (deviceId: string) => { const c = mem.db.rows("account_recovery_cases")[0]; Object.assign(c, { status: "approved", approval_valid_until: new Date(Date.now() + 3_600_000).toISOString() }); verifiedUnderPolicy(c, deviceId); };
  it("after approval the PIN is created once, on the approved phone", async () => {
    bind("dev-owner", owner, ago(0), "replacement"); await codeSignIn("s-o", "dev-owner");
    await call("/auth/pin/enroll", { pin: "482915" }, "s-o", owner); approve("dev-owner");
    expect((await call("/auth/pin/enroll", { pin: "482915" }, "s-o", owner)).status).toBe(200);
    expect((await call("/contribute", {}, "s-o", owner)).body.moved).toBe(true);
    expect((await call("/auth/pin/enroll", { pin: "111999" }, "s-o", owner)).body.code).toBe("PIN_ALREADY_ENROLLED");
    expect(pins()).toBe(1);
  });
  it("an approval for another phone cannot be used", async () => {
    bind("dev-attacker", attacker, ago(0), "replacement"); await codeSignIn("s-a", "dev-attacker");
    await call("/auth/pin/enroll", { pin: "482915" }, "s-a", attacker); approve("dev-owner");
    expect((await call("/auth/pin/enroll", { pin: "482915" }, "s-a", attacker)).body.code).toBe("RECOVERY_NOT_USABLE");
    expect(pins()).toBe(0);
  });
});

describe("P1: a Login PIN reset must be signed by the bound phone (protects against a stolen session token, NOT a stolen phone)", () => {
  const setUp = async () => { await createAccountPin("u1", "739150"); bind("dev-owner", owner, ago(60 * MIN), "first"); await codeSignIn("s-old", "dev-owner"); await markPinVerified("s-old", "u1", 1); await codeSignIn("s-new", "dev-owner"); };
  const stored = () => mem.db.rows("account_pins")[0].verifier;
  it("unsigned: refused and the PIN is unchanged", async () => {
    await setUp(); const before = stored(); const r = await call("/auth/pin/reset", { newPin: "482915" }, "s-new", null);
    expect([r.status, r.body.code]).toEqual([403, "DEVICE_SIGNATURE_REQUIRED"]); expect(stored()).toBe(before);
  });
  it("signed with another phone's key: refused", async () => {
    await setUp(); const before = stored(); const r = await call("/auth/pin/reset", { newPin: "482915" }, "s-new", attacker);
    expect(r.status).toBe(403); expect(stored()).toBe(before);
  });
  it("the same signed request a second time: refused as a replay", async () => {
    await setUp(); const text = JSON.stringify({ newPin: "482915" });
    const headers = { "content-type": "application/json", authorization: `Bearer ${fakeToken("s-new")}`, ...signedHeaders(owner.priv, "POST", "/auth/pin/reset", text) };
    const send = async () => { const r = await fetch(base + "/auth/pin/reset", { method: "POST", headers, body: text }); return { status: r.status, body: await r.json() as Record<string, unknown> }; };
    expect((await send()).status).toBe(200); const again = await send(); expect([again.status, again.body.code]).toEqual([403, "DEVICE_SIGNATURE_REPLAY"]);
  });
  it("the app signs the reset request", () => {
    expect(requiresDeviceSignature("POST", "/auth/pin/reset")).toBe(true);
  });
});

describe("TEMPORARY SAFEGUARD (FG-37, founder decision 1): every forgotten-PIN reset goes to review", () => {
  beforeEach(() => { pinResetSafeguard.reviewOnly = true; });
  const stolenProvenPhone = async () => { await createAccountPin("u1", "739150"); await createTransactionPin("u1", "8264"); bind("dev-owner", owner, ago(60 * MIN), "first"); await codeSignIn("s-old", "dev-owner"); await markPinVerified("s-old", "u1", 1, "739150"); await codeSignIn("s-thief", "dev-owner"); };
  const pins = () => [mem.db.rows("account_pins")[0].verifier, mem.db.rows("account_transaction_pins")[0].verifier];
  it("SOURCE GUARD: the safeguard is on in the product", () => { expect(fs.readFileSync(path.resolve(__dirname, "../../src/lib/pinResetSafeguard.ts"), "utf8")).toMatch(/pinResetSafeguard = \{ reviewOnly: true \}/); });
  it("a previously used phone with its code cannot reset the Login PIN, cannot contribute, and cannot reach the Transaction PIN", async () => {
    await stolenProvenPhone(); const before = pins();
    const a = await call("/auth/pin/reset", { newPin: "482915" }, "s-thief", owner);
    expect([a.status, a.body.code]).toEqual([202, "RECOVERY_PENDING"]); expect(String(a.body.message)).toMatch(/can't be reset in the app yet/);
    expect((await call("/contribute", {}, "s-thief", owner)).body.code).toBe("PIN_VERIFICATION_REQUIRED");
    expect((await call("/auth/tx-pin/reset", { loginPin: "482915", newPin: "5937" }, "s-thief", owner)).body.code).toBe("PIN_VERIFICATION_REQUIRED");
    expect(pins()).toEqual(before);
  });
  it("even with the Login PIN verified, a forgotten Transaction PIN goes to review and nothing changes", async () => {
    await stolenProvenPhone(); const before = pins(); await markPinVerified("s-thief", "u1", 1, "739150");
    const r = await call("/auth/tx-pin/reset", { loginPin: "739150", newPin: "5937" }, "s-thief", owner);
    expect([r.status, r.body.code]).toEqual([202, "RECOVERY_PENDING"]); expect(pins()).toEqual(before);
  });
  it("the genuine customer who knows the PIN is not affected: changing it still works", async () => {
    await stolenProvenPhone();
    expect((await call("/auth/pin/change", { currentPin: "739150", newPin: "482915" }, "s-old", owner)).status).toBe(200);
  });
});

describe("FG-33: the real device guards have no pass-through", () => {
  it("never bound: both guards refuse", async () => {
    await codeSignIn("s-n", "none");
    expect((await call("/contribute", {}, "s-n", owner)).body.code).toBe("DEVICE_NOT_VERIFIED");
    expect((await call("/signed-only", {}, "s-n", owner)).body.code).toBe("DEVICE_NOT_VERIFIED");
    expect((await call("/auth/pin/verify", { pin: "739150" }, "s-n", owner)).body.code).toBe("DEVICE_NOT_VERIFIED");
  });
  it("removed device: refused", async () => {
    bind("dev-owner", owner, ago(60 * MIN), "first"); mem.db.rows("devices")[0].is_bound = false; await codeSignIn("s-r", "dev-owner");
    expect((await call("/contribute", {}, "s-r", owner)).body.code).toBe("DEVICE_NOT_VERIFIED");
  });
  it("bound: needs that device's session AND its signature", async () => {
    await createAccountPin("u1", "739150"); bind("dev-owner", owner, ago(60 * MIN), "replacement");
    await codeSignIn("s-o", "dev-owner"); await markPinVerified("s-o", "u1", 1);
    expect((await call("/contribute", {}, "s-o", owner)).body.moved).toBe(true);                           // contributions stay available on a replaced device
    expect((await call("/contribute", {}, "s-o", null)).body.code).toBe("DEVICE_SIGNATURE_REQUIRED");
    expect((await call("/contribute", {}, "s-o", attacker)).status).toBe(403);
    await codeSignIn("s-other", "dev-elsewhere");
    expect((await call("/contribute", {}, "s-other", owner)).body.code).toBe("DEVICE_NOT_VERIFIED");
  });
});
