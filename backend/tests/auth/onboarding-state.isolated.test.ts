import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest";
import express from "express";
import type { Server } from "http";
import type { AddressInfo } from "net";
import http from "node:http";

// ONBOARDING AS ONE JOURNEY. Two layers:
//  1. the REAL auth routes over HTTP against an in-memory database that behaves like the real tables (profiles, identity_verification, accounts): the server is the authority on
//     what is finished, enforces the order of the steps, and finishes a half-completed identity step instead of calling it "done";
//  2. the app's REAL resume logic (src/lib/onboardingStatus.ts decideResume) driven by that server's answers through simulated restarts at every point.
// This is SIMULATED (no phone, no hosted project). What it cannot show is how the screens look and feel, camera behaviour, or real network drops: those need the iPhone.
process.env.OTP_MOCK_MODE = "true"; process.env.APP_ENV = "development"; process.env.NODE_ENV = "test"; process.env.VFD_MOCK_MODE = "true";
process.env.PIN_PEPPER_V1 = "ab".repeat(32); process.env.PIN_PEPPER_CURRENT = "1"; process.env.PIN_SCRYPT_LOG2N = "14";   // test-only secret, cheap cost

type Profile = { user_id: string; pin_set: boolean; onboarding_completed: boolean; referral_code: string };
type Iv = { bvn_verified: boolean; nin_verified: boolean; selfie_verified: boolean };
const db = vi.hoisted(() => ({
  profile: null as Profile | null, iv: null as Iv | null,
  rpcCreate: 0, ivUpsertFails: false, claims: new Map<string, string>(), claimMode: "real" as "real" | "error", openConflicts: [] as string[], pin: null as null | { verifier: string; pepper_version: number; pin_version: number; pin_length: number }, passwords: [] as string[], consentRecorded: 0,
}));
const USER = "u-onb-1";
const kyc = vi.hoisted(() => ({ mode: "ok" as "ok" | "fail" | "throw" }));   // what the (mock) BVN/NIN provider answers: success, a refusal, or an outage

vi.mock("../../src/middleware/auth", () => ({
  authMiddleware: (req: { headers: Record<string, string | undefined>; userId?: string }, res: { status: (n: number) => { json: (b: unknown) => void } }, next: () => void) => {
    if (!req.headers["x-user"]) { res.status(401).json({ error: "Unauthorized" }); return; } req.userId = req.headers["x-user"]; next();
  },
}));
vi.mock("../../src/lib/supabase", () => {
  const builder = (table: string) => {
    let op: "select" | "insert" | "update" | "upsert" | "delete" = "select"; let payload: Record<string, unknown> = {};
    const run = () => {
      if (table === "profiles") {
        if (op === "update" && db.profile) { Object.assign(db.profile, payload); return { data: null, error: null }; }
        return { data: db.profile ? { ...db.profile } : null, error: null };
      }
      if (table === "identity_verification") {
        if (op === "upsert") { if (db.ivUpsertFails) return { data: null, error: { message: "connection reset" } }; db.iv = { ...(db.iv ?? { bvn_verified: false, nin_verified: false, selfie_verified: false }), ...(payload as Partial<Iv>) }; return { data: null, error: null }; }
        return { data: db.iv ? { ...db.iv } : null, error: null };
      }
      if (table === "account_pins") {
        if (op === "insert") { if (db.pin) return { data: null, error: { code: "23505", message: "duplicate" } }; db.pin = { verifier: String(payload.verifier), pepper_version: Number(payload.pepper_version), pin_version: 1, pin_length: Number(payload.pin_length ?? 4) }; return { data: null, error: null }; }
        return { data: db.pin ? { ...db.pin } : null, error: null };
      }
      if (table === "accounts") return { data: { account_number: "0123456789" }, error: null };
      return { data: null, error: null };
    };
    const b: Record<string, unknown> = {};
    b.select = () => b;
    b.insert = (p: Record<string, unknown>) => { op = "insert"; payload = p; return b; };
    b.update = (p: Record<string, unknown>) => { op = "update"; payload = p; return b; };
    b.upsert = (p: Record<string, unknown>) => { op = "upsert"; payload = p; return b; };
    for (const m of ["delete", "eq", "neq", "in", "limit", "order", "or", "is", "gt", "lt", "gte", "lte"]) b[m] = () => b;
    b.maybeSingle = async () => run(); b.single = b.maybeSingle; b.then = (res: (v: unknown) => unknown) => Promise.resolve(run()).then(res);
    return b;
  };
  return {
    supabase: {
      from: (t: string) => builder(t),
      rpc: async (fn: string, a?: { p_user_id: string; p_type: string; p_hash: string }) => {
        if (fn === "claim_identity" && a) {            // mirrors claim_identity() in migration 20261108140000: one owner per (type, hash), idempotent for the owner, conflict for anyone else
          if (db.claimMode === "error") return { data: null, error: { message: "database unavailable" } };
          const key = a.p_type + ":" + a.p_hash; const owner = db.claims.get(key);
          if (!owner) { db.claims.set(key, a.p_user_id); return { data: { outcome: "claimed" }, error: null }; }
          if (owner === a.p_user_id) return { data: { outcome: "already_yours" }, error: null };
          db.openConflicts.push(a.p_user_id); return { data: { outcome: "conflict", kind: "already_claimed" }, error: null };
        }
        if (fn === "create_user_onboarding") { db.rpcCreate++; db.profile = { user_id: USER, pin_set: false, onboarding_completed: false, referral_code: "CHB-TEST1" }; db.iv = { bvn_verified: false, nin_verified: false, selfie_verified: false }; } return { data: null, error: null }; },
      auth: { admin: {
        getUserById: async () => ({ data: { user: { id: USER, phone: "2348031230009", email: "2348031230009@chiuba.local" } }, error: null }),
        updateUserById: async (_id: string, a: { password?: string }) => { if (a.password) db.passwords.push(a.password); return { error: null }; },
        signOut: async () => ({}), createUser: async () => ({ data: { user: { id: USER } }, error: null }), listUsers: async () => ({ data: { users: [] }, error: null }) } },
    },
    createAuthClient: () => ({ auth: {} }),
  };
});
vi.mock("../../src/lib/kyc", () => {
  const verify = async () => {
    if (kyc.mode === "throw") throw new Error("VFD KYC live mode not yet configured (internal detail)");
    if (kyc.mode === "fail") return { success: false, verifiedFullName: null, providerReference: "ref-fail", message: "We couldn't match those details. Please check the number and try again." };
    return { success: true, verifiedFullName: "Test Customer", providerReference: "ref-ok" };
  };
  return { getKYCProvider: () => ({ verifyBVN: verify, verifyNIN: verify, verifyLiveness: async () => ({ success: true, livenessScore: 0.97, matchScore: 0.95, providerReference: "live-ok" }) }) };
});
vi.mock("../../src/lib/compliance", () => ({ recordConsents: async () => { db.consentRecorded++; }, writeAuditLog: async () => undefined }));
vi.mock("../../src/lib/events", () => ({ emitEvent: async () => undefined }));
vi.mock("../../src/lib/sanctionsScreening", () => ({ runSanctionsScreening: async () => ({ cleared: true }) }));
vi.mock("../../src/lib/referrals", () => ({ linkReferralOnSignup: async () => undefined, creditReferralRewardIfEligible: async () => undefined }));
vi.mock("../../src/lib/payments", () => ({ paymentProvider: { name: "mock", createVirtualAccount: async () => ({ success: true, accountNumber: "9990001112", providerReference: "VA-1" }) } }));

import authRouter from "../../src/routes/auth";
import { globalErrorHandler } from "../../src/middleware/errorHandler";
import { installGlobalJsonParser } from "../../src/lib/bodyParsers";
import { stageFromRows } from "../../src/lib/onboardingState";
import { decideResume, routeForStage, type OnboardingStatus } from "../../../src/lib/onboardingDecision";

let server: Server; let port = 0;
beforeAll(async () => { const app = express(); installGlobalJsonParser(app); app.use("/auth", authRouter); app.use(globalErrorHandler); await new Promise<void>(r => { server = app.listen(0, "127.0.0.1", () => r()); }); port = (server.address() as AddressInfo).port; });
afterAll(() => new Promise<void>(r => server.close(() => r())));
let caller = 0;   // a different caller id per test: the per-user liveness rate limit (5 per window) is real and would otherwise count across tests
beforeEach(() => { caller++; kyc.mode = "ok"; db.profile = null; db.iv = null; db.pin = null; db.claims = new Map(); db.claimMode = "real"; db.openConflicts = []; db.rpcCreate = 0; db.ivUpsertFails = false; db.passwords = []; db.consentRecorded = 0; });

function call(method: string, path: string, body?: unknown, user: string | null = `caller-${caller}`) {
  return new Promise<{ status: number; body: Record<string, unknown> }>((resolve, reject) => {
    const buf = Buffer.from(JSON.stringify(body ?? {}));
    const req = http.request({ host: "127.0.0.1", port, path, method, headers: { ...(method === "GET" ? {} : { "content-type": "application/json", "content-length": String(buf.length) }), ...(user ? { "x-user": user } : {}) } }, res => {
      let d = ""; res.on("data", c => (d += c)); res.on("end", () => { let j: Record<string, unknown> = {}; try { j = JSON.parse(d); } catch { /* */ } resolve({ status: res.statusCode ?? 0, body: j }); });
    }); req.on("error", reject); req.end(method === "GET" ? undefined : buf);
  });
}
const jpeg = () => { const b = Buffer.alloc(20_000, 7); b[0] = 0xff; b[1] = 0xd8; b[2] = 0xff; b[b.length - 2] = 0xff; b[b.length - 1] = 0xd9; return b.toString("base64"); };
const status = () => call("GET", "/auth/onboarding-status");
const verifyIdentity = (type = "BVN") => call("POST", "/auth/verify-identity", { type, value: "12345678901" });
const liveness = () => call("POST", "/auth/verify-liveness", { selfieImageBase64: jpeg() });
const setPin = (body: unknown = { pin: "482915" }) => call("POST", "/auth/set-pin", body);

describe("stage is derived from records, and each stage requires the one before", () => {
  const T = (profileExists: boolean, identityVerified: boolean, selfieVerified: boolean, pinSet: boolean) => stageFromRows({ profileExists, identityVerified, selfieVerified, pinSet });
  it("maps every combination to exactly one stage, never skipping ahead", () => {
    expect(T(false, false, false, false)).toBe("identity");
    expect(T(true, false, false, false)).toBe("identity");            // account created, identity step never finished
    expect(T(true, true, false, false)).toBe("liveness");
    expect(T(true, true, true, false)).toBe("pin");
    expect(T(true, true, true, true)).toBe("complete");
    // impossible or tampered combinations cannot jump a stage
    expect(T(true, false, true, true)).toBe("identity"); expect(T(true, false, false, true)).toBe("identity"); expect(T(true, true, false, true)).toBe("liveness"); expect(T(false, true, true, true)).toBe("identity");
  });
});

describe("server: the full journey in order, and the order is enforced", () => {
  it("walks identity -> liveness -> pin -> complete, and every later step is refused until the earlier one is recorded", async () => {
    expect((await status()).body.stage).toBe("identity");
    const early1 = await liveness(); expect([early1.status, early1.body.code]).toEqual([409, "IDENTITY_REQUIRED"]);
    const early2 = await setPin(); expect([early2.status, early2.body.code]).toEqual([409, "IDENTITY_REQUIRED"]);

    const id = await verifyIdentity(); expect(id.status).toBe(201); expect(db.rpcCreate).toBe(1); expect(db.consentRecorded).toBe(1);
    expect((await status()).body).toMatchObject({ stage: "liveness", identityVerified: true, livenessVerified: false, pinSet: false });
    const early3 = await setPin(); expect([early3.status, early3.body.code]).toEqual([409, "LIVENESS_REQUIRED"]);

    expect((await liveness()).status).toBe(200);
    expect((await status()).body).toMatchObject({ stage: "pin", livenessVerified: true });

    const pin = await setPin(); expect(pin.status).toBe(200); expect(pin.body.stage).toBe("complete");
    expect((await status()).body).toMatchObject({ stage: "complete", pinSet: true, phone: "+2348031230009" });
    expect(db.profile?.onboarding_completed).toBe(true);                     // real onboarding now marks the customer onboarded (it never did before)
  });
  it("unauthenticated callers get nothing", async () => { expect((await call("GET", "/auth/onboarding-status", undefined, null)).status).toBe(401); });
});

describe("server: duplicate and repeated submissions are harmless", () => {
  it("verifying identity twice does not create a second account and says 'already verified' only because it really is", async () => {
    await verifyIdentity(); const again = await verifyIdentity();
    expect(again.status).toBe(200); expect(again.body.alreadyVerified).toBe(true); expect(db.rpcCreate).toBe(1); expect(db.consentRecorded).toBe(1);
  });
  it("the liveness check can be repeated", async () => { await verifyIdentity(); expect((await liveness()).status).toBe(200); expect((await liveness()).status).toBe(200); });
  it("setting the PIN can be repeated with the SAME PIN (a lost response) and never gets stuck; a DIFFERENT PIN is refused and never overwrites the first", async () => {
    await verifyIdentity(); await liveness();
    for (let i = 0; i < 3; i++) expect((await setPin({ pin: "482915" })).status).toBe(200);
    const other = await setPin({ pin: "739150" }); expect([other.status, other.body.code]).toEqual([409, "PIN_ALREADY_SET"]);
    expect((await setPin({ pin: "482915" })).status).toBe(200);                 // the original PIN is still the one that works
    expect((await setPin({ pin: "12" })).body.code).toBe("PIN_FORMAT");
  });
});

describe("server: BVN/NIN failure handling", () => {
  it("malformed numbers are refused before any provider call (wrong length, letters, empty, unknown type) and create nothing", async () => {
    for (const body of [{ type: "BVN", value: "1234567890" }, { type: "NIN", value: "123456789012" }, { type: "BVN", value: "12345abc901" }, { type: "BVN", value: "" }, { type: "XYZ", value: "12345678901" }, {}]) {
      const r = await call("POST", "/auth/verify-identity", body); expect(r.status, JSON.stringify(body)).toBe(400);
    }
    expect(db.rpcCreate).toBe(0); expect(db.profile).toBeNull(); expect((await status()).body.stage).toBe("identity");
  });
  it("the provider refusing the number: 422 with its safe message, NO account, NO consent, still at identity; a retry with an accepted number then creates exactly one account", async () => {
    kyc.mode = "fail";
    for (const type of ["BVN", "NIN"]) { const r = await verifyIdentity(type); expect(r.status).toBe(422); expect(String(r.body.error)).toMatch(/couldn't match/); }
    expect(db.rpcCreate).toBe(0); expect(db.consentRecorded).toBe(0); expect(db.profile).toBeNull(); expect((await status()).body.stage).toBe("identity");
    kyc.mode = "ok"; const ok = await verifyIdentity(); expect(ok.status).toBe(201); expect(db.rpcCreate).toBe(1); expect((await status()).body.stage).toBe("liveness");
  });
  it("a provider outage: a safe message and code (no internal text), nothing created, and the customer can try again", async () => {
    kyc.mode = "throw"; const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const r = await verifyIdentity(); expect(r.status).toBe(500); expect(r.body.code).toBe("IDENTITY_UNAVAILABLE");
    expect(JSON.stringify(r.body)).not.toMatch(/VFD|configured|internal detail/i); spy.mockRestore();
    expect(db.rpcCreate).toBe(0); expect(db.consentRecorded).toBe(0);
    kyc.mode = "ok"; expect((await verifyIdentity()).status).toBe(201);
  });
  it("after a refusal the later steps stay locked (no liveness, no PIN) because the account was never verified", async () => {
    kyc.mode = "fail"; await verifyIdentity();
    expect((await liveness()).body.code).toBe("IDENTITY_REQUIRED"); expect((await setPin()).body.code).toBe("IDENTITY_REQUIRED");
  });
});

describe("server: one verified BVN / NIN belongs to one Chiuba account", () => {
  const withNumber = (user: string, type: string, value: string) => call("POST", "/auth/verify-identity", { type, value }, user);
  it("the first account to verify a BVN keeps it; the same account repeating the step is harmless", async () => {
    const a = await withNumber("acct-A", "BVN", "22222222222"); expect(a.status).toBe(201);
    const again = await withNumber("acct-A", "BVN", "22222222222"); expect([200, 201]).toContain(again.status);
    expect(db.claims.size).toBe(1); expect(db.openConflicts).toEqual([]);
  });
  it("a DIFFERENT account presenting the same BVN is refused for review: 409, no account, no verified flag, no consent, and the answer says nothing about the other holder", async () => {
    await withNumber("acct-A", "BVN", "33333333333");
    const rpcBefore = db.rpcCreate, consentsBefore = db.consentRecorded, profile = db.profile;
    db.profile = null; db.iv = null;                                           // the second customer has no records of their own yet
    const b = await withNumber("acct-B", "BVN", "33333333333");
    expect(b.status).toBe(409); expect(b.body.code).toBe("IDENTITY_UNDER_REVIEW");
    expect(db.rpcCreate).toBe(rpcBefore); expect(db.consentRecorded).toBe(consentsBefore); expect(db.profile).toBeNull(); expect(db.iv).toBeNull();
    expect(JSON.stringify(b.body)).not.toMatch(/acct-A|already|another account|someone else|duplicate|hash/i);
    expect(db.openConflicts).toEqual(["acct-B"]); expect(db.claims.get("BVN:" + require("node:crypto").createHash("sha256").update("33333333333").digest("hex"))).toBe("acct-A");   // never moved or merged
    db.profile = profile;
  });
  it("a BVN and a NIN are separate namespaces: the same eleven digits as a BVN on one account and as a NIN on another are not a conflict", async () => {
    expect((await withNumber("acct-C", "BVN", "44444444444")).status).toBe(201); db.profile = null; db.iv = null;
    expect((await withNumber("acct-E", "NIN", "44444444444")).status).toBe(201); expect(db.claims.size).toBe(2); expect(db.openConflicts).toEqual([]);
  });
  it("if the claim cannot be recorded (database unavailable) the step fails safely: 503, nothing created, and a retry works", async () => {
    db.claimMode = "error"; const r = await withNumber("acct-D", "BVN", "55555555555");
    expect([r.status, r.body.code]).toEqual([503, "IDENTITY_UNAVAILABLE"]); expect(db.rpcCreate).toBe(0); expect(db.profile).toBeNull();
    db.claimMode = "real"; expect((await withNumber("acct-D", "BVN", "55555555555")).status).toBe(201);
  });
  it("the claim happens before anything is created or marked verified (source order guard)", () => {
    const src = require("node:fs").readFileSync(require("node:path").join(__dirname, "..", "..", "src", "routes", "auth.ts"), "utf8");
    const iClaim = src.indexOf("claimIdentity(userId"), iConsent = src.indexOf("recordConsents({"), iIv = src.indexOf('from("identity_verification").upsert({\n      user_id:             userId,\n      bvn_verified');
    expect(iClaim).toBeGreaterThan(-1); expect(iClaim).toBeLessThan(iConsent); expect(iClaim).toBeLessThan(iIv > -1 ? iIv : Infinity);
  });
});

describe("server: a half-finished identity step is completed, never reported as done", () => {
  it("account exists but the verification flags were never written -> stage is identity, and verify-identity finishes it without a second account", async () => {
    db.profile = { user_id: USER, pin_set: false, onboarding_completed: false, referral_code: "CHB-OLD" }; db.iv = { bvn_verified: false, nin_verified: false, selfie_verified: false };
    expect((await status()).body.stage).toBe("identity");
    const r = await verifyIdentity(); expect(r.status).toBe(201); expect(r.body.alreadyVerified).toBeUndefined();
    expect(db.rpcCreate).toBe(0);                                              // the account was NOT created again
    expect(r.body.accountNumber).toBe("0123456789"); expect(r.body.referralCode).toBe("CHB-OLD");
    expect((await status()).body.stage).toBe("liveness");
  });
  it("a failure to save the verification is reported as a failure (and the customer is still at the identity step), then a retry succeeds", async () => {
    db.ivUpsertFails = true; const bad = await verifyIdentity();
    expect(bad.status).toBe(500); expect(bad.body.code).toBe("IDENTITY_NOT_SAVED"); expect(String(bad.body.error)).not.toMatch(/connection reset|supabase|postgres/i);
    expect((await status()).body.stage).toBe("identity");                      // the account row may exist, but the customer is NOT treated as verified
    db.ivUpsertFails = false; const retry = await verifyIdentity(); expect(retry.status).toBe(201); expect((await status()).body.stage).toBe("liveness");
    expect(db.rpcCreate).toBe(1);
  });
});

describe("server: the PIN is never derived from, stored as, or sent as a server secret, and no password is touched", () => {
  it("set-pin never writes a password at all (an admin password change would end the customer's sessions), and ignores anything the app sends", async () => {
    await verifyIdentity(); await liveness();
    await setPin({ pin: "482915", password: "chiuba-2348031230009-1234" }); await setPin({ pin: "482915" });
    expect(db.passwords).toEqual([]);
  });
  it("the old /auth/change-pin and /auth/change-phone routes are gone (replaced by /auth/pin/change and /auth/phone-change/*)", async () => {
    expect((await call("POST", "/auth/change-pin", {})).status).toBe(404); expect((await call("POST", "/auth/change-phone", {})).status).toBe(404);
  });
});

// ── the phone's side: the app's real decision logic, driven by the server's answers, restarted at every point ──────────────────────────────────────────────────────────────────────────
describe("app: where does it reopen after being closed at each point? (decideResume, real function)", () => {
  const st = (stage: OnboardingStatus["stage"]): OnboardingStatus => ({ stage, phone: "+2348031230009", identityVerified: stage !== "identity", livenessVerified: stage === "pin" || stage === "complete", pinSet: stage === "complete" });
  const session = { phone: "+2348031230009" };
  const local = (livenessFlag: boolean, hasPin: boolean) => ({ livenessFlag, hasPin });
  const step = (route: string) => ({ kind: "step", route, phone: "+2348031230009" });

  it("closed after the code was accepted (identity outstanding) -> reopens at identity, NOT liveness", () => {
    expect(decideResume({ session, status: st("identity"), sessionRejected: false, local: local(false, false) })).toEqual(step("VerifyIdentity"));
  });
  it("closed after BVN/NIN -> liveness; closed after liveness -> PIN; closed after the PIN -> normal login", () => {
    expect(decideResume({ session, status: st("liveness"), sessionRejected: false, local: local(false, false) })).toEqual(step("LivenessCheck"));
    expect(decideResume({ session, status: st("pin"), sessionRejected: false, local: local(true, false) })).toEqual(step("CreatePin"));
    expect(decideResume({ session, status: st("complete"), sessionRejected: false, local: local(true, true) })).toEqual({ kind: "ready" });
  });
  it("a local 'liveness done' flag can never skip BVN/NIN or liveness when the server says otherwise (tampered or stale flag)", () => {
    expect(decideResume({ session, status: st("identity"), sessionRejected: false, local: local(true, true) })).toEqual(step("VerifyIdentity"));
    expect(decideResume({ session, status: st("liveness"), sessionRejected: false, local: local(true, true) })).toEqual(step("LivenessCheck"));
    expect(decideResume({ session, status: st("pin"), sessionRejected: false, local: local(true, true) })).toEqual(step("CreatePin"));
  });
  it("onboarding complete on the server but no PIN on THIS phone (new or reinstalled phone) -> create a PIN for this phone only; identity and liveness are not repeated", () => {
    expect(decideResume({ session, status: st("complete"), sessionRejected: false, local: local(false, false) })).toEqual(step("CreatePin"));
  });
  it("saved session rejected by the server (expired, revoked) -> start clean at Welcome", () => {
    expect(decideResume({ session, status: null, sessionRejected: true, local: local(true, true) })).toEqual({ kind: "signed_out" });
  });
  it("no saved session -> Welcome", () => { expect(decideResume({ session: null, status: null, sessionRejected: false, local: local(true, true) })).toEqual({ kind: "signed_out" }); });
  it("server unreachable (offline, timeout): resumes from the phone's own notes, conservatively, and never lands in the app unprotected", () => {
    expect(decideResume({ session, status: null, sessionRejected: false, local: local(false, false) })).toEqual(step("VerifyIdentity"));
    expect(decideResume({ session, status: null, sessionRejected: false, local: local(true, false) })).toEqual(step("CreatePin"));
    expect(decideResume({ session, status: null, sessionRejected: false, local: local(true, true) })).toEqual({ kind: "ready" });
  });
  it("the phone number comes from the server's answer when present, else from the saved session (a missing route parameter can always be refilled)", () => {
    expect(decideResume({ session: { phone: "+2349999999999" }, status: { ...st("liveness"), phone: null }, sessionRejected: false, local: local(false, false) })).toMatchObject({ phone: "+2349999999999" });
    expect(decideResume({ session, status: { ...st("liveness"), phone: "+2348031230009" }, sessionRejected: false, local: local(false, false) })).toMatchObject({ phone: "+2348031230009" });
  });
  it("routeForStage names the screen for each outstanding stage", () => { expect(["identity", "liveness", "pin", "complete"].map(s => routeForStage(s as never))).toEqual(["VerifyIdentity", "LivenessCheck", "CreatePin", null]); });
});

describe("simulated journey: kill the app at every point, reopen, and finish; nothing is skipped and nothing is repeated", () => {
  // the "phone": local notes + a saved session; reopening = the real decideResume fed by the REAL server's /onboarding-status
  type Phone = { livenessFlag: boolean; hasPin: boolean };
  const reopen = async (phone: Phone) => { const s = (await status()).body as unknown as OnboardingStatus; return decideResume({ session: { phone: "+2348031230009" }, status: s, sessionRejected: false, local: phone }); };

  it("force-close after each stage, reopen, land on the right screen, and complete onboarding", async () => {
    const phone: Phone = { livenessFlag: false, hasPin: false };
    expect(await reopen(phone)).toMatchObject({ route: "VerifyIdentity" });                 // restart right after the code: identity is next
    await verifyIdentity();
    expect(await reopen(phone)).toMatchObject({ route: "LivenessCheck" });                  // restart after BVN/NIN
    await liveness(); phone.livenessFlag = true;
    expect(await reopen(phone)).toMatchObject({ route: "CreatePin" });                      // restart after liveness
    await setPin(); /* the app is killed before it saves the PIN locally: response applied on the server, phone has no PIN yet */
    expect(await reopen(phone)).toMatchObject({ route: "EnterPin" });                       // restart during PIN creation: the PIN already exists on the server, so the customer ENTERS it (no dead end, no second PIN)
    expect((await setPin()).status).toBe(200); phone.hasPin = true;                         // (a repeat with the same PIN also still works)
    expect(await reopen(phone)).toEqual({ kind: "ready" });                                 // restart after onboarding: normal login
  });
  it("a customer who finished onboarding on another phone signs in here without repeating identity or liveness", async () => {
    await verifyIdentity(); await liveness(); await setPin();
    expect(await reopen({ livenessFlag: false, hasPin: false })).toMatchObject({ kind: "step", route: "EnterPin" });   // a new phone enters the existing account PIN
    expect((await setPin()).status).toBe(200);
  });
  it("reinstalling mid-way (phone notes lost) never moves a customer backwards past what the server recorded", async () => {
    await verifyIdentity(); await liveness();
    expect(await reopen({ livenessFlag: false, hasPin: false })).toMatchObject({ route: "CreatePin" });
  });
});
