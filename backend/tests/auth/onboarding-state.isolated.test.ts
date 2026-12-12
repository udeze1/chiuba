import { describe, it, expect, vi, beforeAll, afterAll, beforeEach, afterEach } from "vitest";
// Founder decision 2026-12-01: LIVE mode needs durable history. These tests exercise live-mode ROUTE behaviour, so the default store is a durable-CAPABLE wrapper over the in-memory default store (no hosted table involved).
process.env.KYC_PROVIDER_HISTORY = "durable";
vi.mock("../../src/lib/kyc/providerCallStoreDb", async () => { const d = (await vi.importActual<any>("../../src/lib/kyc/providerCall")).defaultProviderCallStore; const s = { durable: true, checkReady: async () => undefined, recordAttempt: (a: any) => d.recordAttempt(a), attemptsFor: (o: any, k: any) => d.attemptsFor(o, k), latestForSubject: (u: any, o: any) => d.latestForSubject(u, o) }; return { resolveProviderCallStore: () => s, SupabaseProviderCallStore: class {} }; });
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
process.env.CHIUBA_ORG_ID = "00000000-0000-4000-8000-0000000000aa"; process.env.PIN_PEPPER_V1 = "ab".repeat(32); process.env.PIN_PEPPER_CURRENT = "1"; process.env.PIN_SCRYPT_LOG2N = "14";   // test-only secret, cheap cost

type Profile = { user_id: string; pin_set: boolean; onboarding_completed: boolean; referral_code: string };
type Iv = { bvn_verified: boolean; nin_verified: boolean; selfie_verified: boolean };
const db = vi.hoisted(() => ({
  createDuplicate: false,
  eventsLookupFails: false,
  emitDuplicate: false,
  kyc: null as null | { kyc_tier: number; kyc_status: string }, decisionKeys: new Map<string, { changed: boolean }>(), decisionMode: "function" as "function" | "missing" | "fail" | "diverged", decisionCalls: 0, kycWriteFails: false, evidenceFails: false, emitted: [] as string[], rewardCalls: 0, hashWrites: 0,
  profile: null as Profile | null, iv: null as Iv | null,
  rpcCreate: 0, ivUpsertFails: false, claims: new Map<string, string>(), claimMode: "real" as "real" | "error", openConflicts: [] as string[], pin: null as null | { verifier: string; pepper_version: number; pin_version: number; pin_length: number }, passwords: [] as string[], consentRecorded: 0,
}));
// F5-7: the Tier 1 grant trusts a stored screening row in production only when its provider is a REGISTERED live provider; this id stands for one in these tests.
import { LIVE_SANCTIONS_PROVIDERS } from "../../src/lib/sanctions";
(LIVE_SANCTIONS_PROVIDERS as Record<string, unknown>).test_live_provider = { screenIndividual: async () => { throw new Error("not used"); } };
const USER = "u-onb-1";
const kyc = vi.hoisted(() => ({ mode: "ok" as "ok" | "fail" | "throw" | "no_name" | "no_ref" | "garbage", calls: 0, live: "ok" as "ok" | "throw" | "garbage" | "string_score" | "no_match_score" | "fail", liveCalls: 0, delayMs: 0 }));
const screen = vi.hoisted(() => ({
  cleared: true, rowMissing: false,
  // P2 (A1 route verification): with real=true the REAL sanctions orchestrator runs inside the REAL route; provider answers what screen.provider returns (or throws), rows it writes are captured, and the liveness step reads the latest captured row.
  real: false, provider: null as null | (() => Promise<unknown>), inserts: [] as Array<{ result?: string; provider?: string }>, audits: [] as Array<{ action: string; metadata?: unknown }>,
  rowProvider: undefined as undefined | string | null,   // non-real mode: the provider label the stored row carries (tests the Tier 1 gate)
}));   // what the (mock) BVN/NIN provider answers: success, a refusal, or an outage

vi.mock("../../src/middleware/auth", () => ({
  authMiddleware: (req: { headers: Record<string, string | undefined>; userId?: string }, res: { status: (n: number) => { json: (b: unknown) => void } }, next: () => void) => {
    if (!req.headers["x-user"]) { res.status(401).json({ error: "Unauthorized" }); return; } req.userId = req.headers["x-user"]; next();
  },
}));
// FG-33: the phone-binding facts these routes depend on. The real guard is exercised in security/pin-takeover-chain.isolated.test.ts.
const phone = vi.hoisted(() => ({ bound: true, everBound: true, otpFresh: false, activations: 0 }));
vi.mock("../../src/middleware/requireBoundDevice", () => ({ requireBoundDevice: (_q: unknown, res: { status: (n: number) => { json: (b: unknown) => void } }, next: () => void) => (phone.bound ? next() : res.status(403).json({ code: "DEVICE_NOT_VERIFIED" })) }));
vi.mock("../../src/lib/deviceBinding", async (orig) => ({ ...(await orig<typeof import("../../src/lib/deviceBinding")>()),
  parseDeviceProof: () => ({ publicKey: "k", challenge: "c", signature: "s" }), verifyDeviceProof: () => ({ ok: true, fingerprint: "f" }), consumeChallengeNonce: async () => "ok",
  hasEverBoundDevice: async () => phone.everBound, getNewDeviceRestriction: async () => null,
  activateDevice: async () => { phone.activations++; return { outcome: "bound_first" }; } }));
vi.mock("../../src/lib/supabase", () => {
  const builder = (table: string) => {
    let op: "select" | "insert" | "update" | "upsert" | "delete" = "select"; let payload: Record<string, unknown> = {}; const filters: Record<string, unknown> = {};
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
      if (table === "auth_session_proofs" && op === "select") return { data: phone.otpFresh ? { session_id: filters.session_id, user_id: "bind-user", otp_verified_at: new Date().toISOString() } : null, error: null };
      if (table === "kyc_profiles") {
        if (op === "upsert" || op === "update") { if (db.kycWriteFails) return { data: null, error: { message: "kyc write failed" } }; db.kyc = { ...(db.kyc ?? { kyc_tier: 0, kyc_status: "not_started" }), ...(payload as object) } as { kyc_tier: number; kyc_status: string }; return { data: null, error: null }; }
        return { data: db.kyc ? { ...db.kyc } : null, error: null };
      }
      if (table === "events") { if (db.eventsLookupFails) return { data: null, error: { message: "events lookup unavailable" } }; const rows = db.emitted.filter(e => e === filters.event_type).map(e => ({ id: e })); return { data: rows, error: null }; }
      if (table === "bvn_checks" || table === "nin_checks") { if (op === "insert") { if (db.evidenceFails) return { data: null, error: { message: "evidence write failed" } }; db.hashWrites++; } return { data: [], error: null }; }
      if (table === "accounts") return { data: { account_number: "0123456789" }, error: null };
      if (table === "sanctions_checks") {
        if (op === "insert") { screen.inserts.push(payload as { result?: string; provider?: string }); return { data: null, error: null }; }
        if (screen.real) { const last = screen.inserts[screen.inserts.length - 1]; return { data: last ? { result: last.result, provider: last.provider } : null, error: null }; }
        return { data: screen.rowMissing ? null : { result: screen.cleared ? "clear" : "match", provider: screen.rowProvider === undefined ? "test_live_provider" : screen.rowProvider }, error: null };
      }
      return { data: null, error: null };
    };
    const b: Record<string, unknown> = {};
    b.select = () => b;
    b.insert = (p: Record<string, unknown>) => { op = "insert"; payload = p; return b; };
    b.update = (p: Record<string, unknown>) => { op = "update"; payload = p; return b; };
    b.upsert = (p: Record<string, unknown>) => { op = "upsert"; payload = p; return b; };
    for (const m of ["delete", "neq", "in", "limit", "order", "or", "is", "gt", "lt", "gte", "lte"]) b[m] = () => b;
    b.eq = (c: string, v: unknown) => { filters[c] = v; return b; };
    b.maybeSingle = async () => run(); b.single = b.maybeSingle; b.then = (res: (v: unknown) => unknown) => Promise.resolve(run()).then(res);
    return b;
  };
  return {
    supabase: {
      from: (t: string) => builder(t),
      rpc: async (fn: string, a?: { p_user_id: string; p_type: string; p_hash: string }) => {
        (db as unknown as { rpcLog?: Array<{ fn: string; a: unknown }> }).rpcLog?.push({ fn, a });
        if (fn === "claim_identity" && a) {            // mirrors claim_identity() in migration 20261108140000: one owner per (type, hash), idempotent for the owner, conflict for anyone else
          if (db.claimMode === "error") return { data: null, error: { message: "database unavailable" } };
          const key = a.p_type + ":" + a.p_hash; const owner = db.claims.get(key);
          if (!owner) { db.claims.set(key, a.p_user_id); return { data: { outcome: "claimed" }, error: null }; }
          if (owner === a.p_user_id) return { data: { outcome: "already_yours" }, error: null };
          db.openConflicts.push(a.p_user_id); return { data: { outcome: "conflict", kind: "already_claimed" }, error: null };
        }
        if (fn === "claim_identity_dual" && a) {          // Stage 3 Batch 5 (keyed mode): behaves as the real function for a number nobody holds
          const d = a as unknown as { p_user_id: string; p_type: string; p_hash: string };
          const key = d.p_type + ":" + d.p_hash; const owner = db.claims.get(key); if (!owner) { db.claims.set(key, d.p_user_id); return { data: { outcome: "claimed" }, error: null }; }
          return { data: { outcome: owner === d.p_user_id ? "already_yours" : "conflict" }, error: null };
        }
        if (fn === "record_identity_evidence") {      // Stage 3 Batch 5: the evidence row and the profile hash are written together by this one database function
          if (db.evidenceFails) return { data: null, error: { message: "evidence write failed" } }; db.hashWrites++;
          { const ev = a as unknown as { p_type: string; p_hash: string }; if (db.profile) db.profile = { ...db.profile, [ev.p_type === "BVN" ? "bvn_hash" : "nin_hash"]: ev.p_hash }; }
          return { data: { outcome: "recorded" }, error: null };
        }
        if (fn === "apply_kyc_decision") {
          const p = a as unknown as { p_action: string; p_idempotency_key: string; p_tier: number | null }; db.decisionCalls++;
          if (db.decisionMode === "missing") return { data: null, error: { code: "PGRST202", message: "Could not find the function public.apply_kyc_decision" } };
          if (db.decisionMode === "fail") return { data: null, error: { code: "57014", message: "statement timeout" } };
          if (db.decisionMode === "diverged") return { data: { replayed: false, changed: false, outcome: "diverged_needs_sync" }, error: null };
          const prev = db.decisionKeys.get(p.p_idempotency_key); if (prev) return { data: { replayed: true, action: p.p_action }, error: null };
          db.kyc = db.kyc ?? { kyc_tier: 0, kyc_status: "not_started" };
          if (p.p_action === "verify_cleared") { if (db.kyc.kyc_tier >= 1) return { data: { replayed: false, changed: false, outcome: "already_verified", tier_after: db.kyc.kyc_tier, status_after: db.kyc.kyc_status }, error: null }; db.kyc = { kyc_tier: 1, kyc_status: "tier1_verified" }; }
          else if (p.p_action === "sanctions_hold") db.kyc = { ...db.kyc, kyc_status: "sanctions_review" };
          db.decisionKeys.set(p.p_idempotency_key, { changed: true });
          return { data: { replayed: false, changed: true, outcome: "applied", action: p.p_action, tier_after: db.kyc.kyc_tier, status_after: db.kyc.kyc_status }, error: null };
        }
        if (fn === "create_user_onboarding" && db.createDuplicate) return { data: null, error: { code: "23505", message: 'duplicate key value violates unique constraint "users_pkey"' } };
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
    kyc.calls++; if (kyc.delayMs) await new Promise(r => setTimeout(r, kyc.delayMs));
    if (kyc.mode === "throw") throw new Error("VFD KYC live mode not yet configured (internal detail)");
    if (kyc.mode === "fail") return { success: false, verifiedFullName: null, providerReference: "ref-fail", message: "We couldn't match those details. Please check the number and try again." };
    if (kyc.mode === "no_name") return { success: true, verifiedFullName: "", providerReference: "ref-ok" };
    if (kyc.mode === "no_ref") return { success: true, verifiedFullName: "Test Customer", providerReference: "" };
    if (kyc.mode === "garbage") return "success" as unknown;
    return { success: true, verifiedFullName: "Test Customer", providerReference: "ref-ok" };
  };
  return { getKYCProvider: () => ({ verifyBVN: verify, verifyNIN: verify, verifyLiveness: async () => {
    kyc.liveCalls++;
    if (kyc.live === "throw") throw new Error("socket hang up ETIMEDOUT (internal detail)");
    if (kyc.live === "garbage") return null as unknown;
    if (kyc.live === "string_score") return { success: true, livenessScore: "0.97", matchScore: 0.95, providerReference: "live-ok" } as unknown;
    if (kyc.live === "no_match_score") return { success: true, livenessScore: 0.97, matchScore: null, providerReference: "live-ok" };
    if (kyc.live === "fail") return { success: false, livenessScore: 0.1, matchScore: 0.1, providerReference: "live-fail" };
    return { success: true, livenessScore: 0.97, matchScore: 0.95, providerReference: "live-ok" };
  } }) };
});
vi.mock("../../src/lib/compliance", () => ({ recordConsents: async () => { db.consentRecorded++; }, writeAuditLog: async (a: { action: string; metadata?: unknown }) => { screen.audits.push(a); }, generateStr: async () => undefined }));
vi.mock("../../src/lib/fraud", async (orig) => ({ ...(await orig<typeof import("../../src/lib/fraud")>()), recomputeRiskProfile: async () => undefined }));
vi.mock("../../src/lib/systemIntelligence", () => ({ ingestSystemEvent: async () => undefined }));
vi.mock("../../src/lib/sanctions", async (orig) => ({ ...(await orig<typeof import("../../src/lib/sanctions")>()), getSanctionsProvider: () => ({ screenIndividual: async () => { if (!screen.provider) throw new Error("no provider stub set"); return screen.provider(); } }) }));
vi.mock("../../src/lib/events", () => ({ emitEvent: async (e: { eventType: string }) => { if (db.emitDuplicate && e.eventType === "identity_verification_completed") throw new Error("duplicate key value violates unique constraint \"events_identity_once_per_user\""); db.emitted.push(e.eventType); return { id: e.eventType }; } }));
vi.mock("../../src/lib/sanctionsScreening", async (orig) => {
  const real = await orig<typeof import("../../src/lib/sanctionsScreening")>();
  return { ...real, runSanctionsScreening: (...a: Parameters<typeof real.runSanctionsScreening>) => (screen.real ? real.runSanctionsScreening(...a) : Promise.resolve({ cleared: screen.cleared })) };
});
vi.mock("../../src/lib/referrals", () => ({ linkReferralOnSignup: async () => undefined, creditReferralRewardIfEligible: async () => { db.rewardCalls++; } }));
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
beforeEach(() => { caller++; screen.rowMissing = false; db.emitDuplicate = false; db.eventsLookupFails = false; db.createDuplicate = false; kyc.calls = 0; kyc.liveCalls = 0; kyc.mode = "ok"; kyc.live = "ok"; kyc.delayMs = 0; screen.cleared = true; screen.real = false; screen.provider = null; screen.inserts = []; screen.audits = []; screen.rowProvider = undefined; process.env.CHIUBA_ORG_ID = "00000000-0000-4000-8000-0000000000aa"; db.kyc = null; db.decisionKeys = new Map(); db.decisionMode = "function"; db.decisionCalls = 0; db.kycWriteFails = false; db.evidenceFails = false; db.emitted = []; db.rewardCalls = 0; db.hashWrites = 0; kyc.mode = "ok"; db.profile = null; db.iv = null; db.pin = null; db.claims = new Map(); db.claimMode = "real"; db.openConflicts = []; db.rpcCreate = 0; db.ivUpsertFails = false; db.passwords = []; db.consentRecorded = 0; });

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
    await verifyIdentity(); await liveness(); const again = await verifyIdentity();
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
    const src = require("node:fs").readFileSync(require("node:path").join(__dirname, "..", "..", "src", "routes", "auth.ts"), "utf8").replace(/\r\n/g, "\n");
    const iClaim = src.indexOf("claimIdentity(userId"), iConsent = src.indexOf("recordConsents({"), iIv = src.indexOf('from("identity_verification").upsert(');
    expect(iClaim).toBeGreaterThan(-1); expect(iClaim).toBeLessThan(iConsent); expect(iIv, "the first identity_verification upsert must be found, or this ordering check proves nothing").toBeGreaterThan(-1); expect(iClaim).toBeLessThan(iIv);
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

// ── Stage 2 (FI-013, FI-026, OW-69): the self-serve route makes ONE atomic KYC decision and nothing after a failed step reports success, emits an identity event or starts a reward ──
const count = (e: string) => db.emitted.filter(x => x === e).length;
const seedHalfDone = () => { db.profile = { user_id: USER, pin_set: false, onboarding_completed: false, referral_code: "CHB-TEST1" }; db.iv = { bvn_verified: true, nin_verified: false, selfie_verified: false }; };
describe("Stage 2: atomic KYC decision at the self-serve route (sites S1 and S2)", () => {
  it("success: one decision, tier 1 recorded, each identity event once, one reward trigger, evidence written once", async () => {
    const r = await verifyIdentity(); expect(r.status).toBe(201);
    // Stage 4 (KYC-12): the identity step grants NOTHING: no decision, no tier, no completed event, no reward.
    expect(db.decisionCalls).toBe(0); expect(db.kyc).toBeNull(); expect(count("identity_verification_completed")).toBe(0); expect(db.rewardCalls).toBe(0);
    expect((await liveness()).status).toBe(200);
    expect(db.decisionCalls).toBe(1); expect(db.kyc).toEqual({ kyc_tier: 1, kyc_status: "tier1_verified" });
    expect([count("kyc_submitted"), count("identity_verification_completed"), count("account_created")]).toEqual([1, 1, 1]);
    expect(db.rewardCalls).toBe(1); expect(db.hashWrites).toBe(1);
  });
  it("repeating the step: 'already verified', no second decision, no second event, no second reward", async () => {
    await verifyIdentity(); await liveness(); const r = await verifyIdentity();
    expect(r.status).toBe(200); expect(r.body.alreadyVerified).toBe(true);
    expect(db.decisionCalls).toBe(1); expect(count("identity_verification_completed")).toBe(1); expect(db.rewardCalls).toBe(1);
  });
  it("a failed decision: 500 KYC_DECISION_FAILED, tier not granted, no completed event, no reward; the retry finishes WITHOUT a second provider call or account and grants the tier once", async () => {
    db.decisionMode = "fail"; expect((await verifyIdentity()).status).toBe(201); const r1 = await liveness();   // Stage 4: the decision is made at the liveness step
    expect(r1.status).toBe(500); expect(r1.body.code).toBe("KYC_DECISION_FAILED");
    expect(db.kyc?.kyc_tier ?? 0).toBe(0); expect(count("identity_verification_completed")).toBe(0); expect(db.rewardCalls).toBe(0); expect(kyc.calls).toBe(1);
    db.decisionMode = "function"; const r2 = await liveness();
    expect(r2.status).toBe(200); expect(kyc.calls).toBe(1); expect(db.rpcCreate).toBe(1);
    expect(db.kyc).toEqual({ kyc_tier: 1, kyc_status: "tier1_verified" }); expect(count("identity_verification_completed")).toBe(1); expect(db.rewardCalls).toBe(1);
  });
  it("a divergence between the record and the copy: 409 IDENTITY_UNDER_REVIEW, no completed event, no reward", async () => {
    db.decisionMode = "diverged"; await verifyIdentity(); const r = await liveness();
    expect(r.status).toBe(409); expect(r.body.code).toBe("IDENTITY_UNDER_REVIEW"); expect(count("identity_verification_completed")).toBe(0); expect(db.rewardCalls).toBe(0);
  });
  it("a sanctions hold: status only, tier untouched, no completed event, no reward, and the customer still gets the normal answer", async () => {
    screen.cleared = false; const r = await verifyIdentity();
    expect(r.status).toBe(201); expect(db.kyc).toEqual({ kyc_tier: 0, kyc_status: "sanctions_review" });
    expect(count("identity_verification_completed")).toBe(0); expect(db.rewardCalls).toBe(0);
  });
  it("evidence cannot be recorded: 500 IDENTITY_NOT_SAVED before the verification flag and the decision; the retry completes", async () => {
    db.evidenceFails = true; const r1 = await verifyIdentity();
    expect(r1.status).toBe(500); expect(r1.body.code).toBe("IDENTITY_NOT_SAVED"); expect(db.decisionCalls).toBe(0); expect(db.iv?.bvn_verified).toBe(false);
    db.evidenceFails = false; const r2 = await verifyIdentity(); expect(r2.status).toBe(201); await liveness(); expect(db.kyc?.kyc_tier).toBe(1);
  });
  it("crash gap: the decision committed but the event was never emitted; the next call emits it exactly once and never rewards twice", async () => {
    await verifyIdentity(); await liveness(); db.emitted = db.emitted.filter(e => e !== "identity_verification_completed"); db.rewardCalls = 0;
    const r = await verifyIdentity(); expect(r.status).toBe(200);
    expect(count("identity_verification_completed")).toBe(1); expect(db.rewardCalls).toBe(1);
    await verifyIdentity(); expect(count("identity_verification_completed")).toBe(1); expect(db.rewardCalls).toBe(1);
  });
  it("A-11: with the database function unavailable there is no fallback write: 500, no tier, no event, no reward, no direct table write", async () => {
    db.decisionMode = "missing"; await verifyIdentity(); const r = await liveness();
    expect(r.status).toBe(500); expect(r.body.code).toBe("KYC_DECISION_FAILED");
    expect(db.kyc).toBeNull(); expect(count("identity_verification_completed")).toBe(0); expect(db.rewardCalls).toBe(0);
  });
  it("an organisation id that is not a uuid is a loud failure and nothing is granted", async () => {
    process.env.CHIUBA_ORG_ID = "chiuba-main"; await verifyIdentity(); const r = await liveness();
    expect(r.status).toBe(500); expect(db.kyc?.kyc_tier ?? 0).toBe(0); expect(count("identity_verification_completed")).toBe(0);
  });
  it("two simultaneous requests for a half-finished customer grant the tier once and announce it once", async () => {
    seedHalfDone(); const [a, b] = await Promise.all([verifyIdentity(), verifyIdentity()]);
    expect([a.status, b.status].every(s => s === 200 || s === 201)).toBe(true); expect(db.decisionKeys.size).toBe(0); await Promise.all([liveness(), liveness()]);
    expect(db.decisionKeys.size).toBe(1); expect(db.kyc?.kyc_tier).toBe(1); expect(count("identity_verification_completed")).toBe(1); expect(db.rewardCalls).toBe(1);
  });
});

describe("A-11 (supersedes D-S2-1's development exception): no non-atomic path exists in ANY environment", () => {
  for (const env of ["development", "production", "staging", undefined] as const) {
    it(`APP_ENV=${String(env)} with the database function missing: a loud 500, no decision, no event, no reward, nothing written`, async () => {
      const before = process.env.APP_ENV; if (env === undefined) delete process.env.APP_ENV; else process.env.APP_ENV = env;
      try {
        db.decisionMode = "missing"; await verifyIdentity(); const r = await liveness();
        expect(r.status).toBe(500); expect(r.body.code).toBe("KYC_DECISION_FAILED");
        expect(db.kyc).toBeNull(); expect(count("identity_verification_completed")).toBe(0); expect(db.rewardCalls).toBe(0);
      } finally { if (before === undefined) delete process.env.APP_ENV; else process.env.APP_ENV = before; }
    });
  }
  it("NODE_ENV=production overrides even APP_ENV=development", async () => {
    const before = process.env.NODE_ENV; process.env.NODE_ENV = "production";
    try { db.decisionMode = "missing"; await verifyIdentity(); const r = await liveness(); expect(r.status).toBe(500); expect(db.kyc?.kyc_tier ?? 0).toBe(0); }
    finally { process.env.NODE_ENV = before; }
  });
  it("with the function INSTALLED the environment does not matter: production still decides atomically", async () => {
    const before = process.env.APP_ENV; process.env.APP_ENV = "production";
    try { expect((await verifyIdentity()).status).toBe(201); expect((await liveness()).status).toBe(200); expect(db.kyc?.kyc_tier).toBe(1); expect(db.decisionCalls).toBe(1); } finally { process.env.APP_ENV = before; }
  });
});

describe("FI-026: a database uniqueness rule refusing a second identity event is the intended outcome", () => {
  it("the refused duplicate is not an error: the request succeeds, no second event, no reward", async () => {
    db.emitDuplicate = true; await verifyIdentity(); const r = await liveness();
    expect(r.status).toBe(200); expect(db.kyc?.kyc_tier).toBe(1); expect(count("identity_verification_completed")).toBe(0); expect(db.rewardCalls).toBe(0);
  });
});

describe("Stage 2 completion: event lookup unavailable, and the sanctions-hold repeat", () => {
  it("lookup unavailable: the customer still succeeds with the decision recorded, NO identity event and NO reward is created by guesswork; the next call emits the completed event exactly once", async () => {
    db.eventsLookupFails = true; await verifyIdentity(); const r1 = await liveness();
    expect(r1.status).toBe(200); expect(db.kyc?.kyc_tier).toBe(1); expect(count("identity_verification_completed")).toBe(0); expect(count("kyc_submitted")).toBe(0); expect(db.rewardCalls).toBe(0);
    db.eventsLookupFails = false; const r2 = await verifyIdentity();
    expect(r2.status).toBe(200); expect(count("identity_verification_completed")).toBe(1); expect(db.rewardCalls).toBe(1);
    await verifyIdentity(); expect(count("identity_verification_completed")).toBe(1); expect(db.rewardCalls).toBe(1);
  });
  it("a customer held for sanctions review who repeats the step gets the normal answer: no event, no reward, no tip-off", async () => {
    screen.cleared = false; const r1 = await verifyIdentity(); expect(r1.status).toBe(201);
    const r2 = await verifyIdentity(); expect(r2.status).toBe(200); expect(r2.body.alreadyVerified).toBe(true);
    expect(db.kyc).toEqual({ kyc_tier: 0, kyc_status: "sanctions_review" }); expect(count("identity_verification_completed")).toBe(0); expect(db.rewardCalls).toBe(0);
  });
});

describe("A-9 finding: a simultaneous first-time request that loses the account-creation race", () => {
  it("answers 409 with a plain retry message (no database constraint name), writes no decision, emits no event, starts no reward", async () => {
    db.createDuplicate = true; const r = await verifyIdentity();
    expect(r.status).toBe(409); expect(JSON.stringify(r.body)).not.toMatch(/users_pkey|duplicate key|constraint/i);
    expect(db.kyc).toBeNull(); expect(count("kyc_submitted")).toBe(0); expect(count("identity_verification_completed")).toBe(0); expect(db.rewardCalls).toBe(0);
    db.createDuplicate = false; const r2 = await verifyIdentity(); expect(r2.status).toBe(201);
  });
});

describe("A-9 findings: held customers are not told they are verified; account_created is once per customer", () => {
  it("a sanctions-held first verification answers with neutral wording, no verified name, no identity event and no reward", async () => {
    screen.cleared = false; const r = await verifyIdentity();
    expect(r.status).toBe(201); expect(r.body.success).toBe(true);
    expect(String(r.body.message)).not.toMatch(/verified/i); expect(r.body.verifiedFullName).toBeNull();
    expect(count("identity_verification_completed")).toBe(0); expect(db.rewardCalls).toBe(0);
  });
  it("a cleared first verification keeps the normal wording", async () => {
    const r = await verifyIdentity(); expect(r.status).toBe(201); expect(r.body.message).toBe("Identity verified and account created"); expect(count("account_created")).toBe(1);
  });
  it("a second completed call (resume or repeat) does not emit a second account_created", async () => {
    await verifyIdentity(); await verifyIdentity(); expect(count("account_created")).toBe(1);
  });
});

describe("A-9 finding: a repeat call from a held customer is not told 'already verified'", () => {
  it("answers 200 with neutral wording while the hold stands", async () => {
    screen.cleared = false; await verifyIdentity(); const r = await verifyIdentity();
    expect(r.status).toBe(200); expect(String(r.body.message)).not.toMatch(/verified/i);
    expect(db.kyc).toEqual({ kyc_tier: 0, kyc_status: "sanctions_review" }); expect(db.rewardCalls).toBe(0);
  });
  it("a verified customer's repeat keeps the existing wording", async () => {
    await verifyIdentity(); await liveness(); const r = await verifyIdentity(); expect(r.body.message).toBe("Identity already verified for this account");
  });
});

describe("Stage 3 Batch 5: keyed identity hashing (dormant by default, active only when a key is configured)", () => {
  const NUMBER = "12345678901";
  it("with NO key configured the legacy path is used: claim_identity with the unkeyed hash, evidence at version 1 (today's behaviour, unchanged)", async () => {
    const log: Array<{ fn: string; a: Record<string, unknown> }> = []; (db as unknown as { rpcLog: unknown }).rpcLog = log;
    delete process.env.IDENTITY_HASH_ACTIVE_VERSION; delete process.env.IDENTITY_HASH_PEPPER_V2; (await import("../../src/lib/identityHash")).resetKeyringForTests();
    try { const r = await verifyIdentity(); expect(r.status).toBe(201); } finally { (db as unknown as { rpcLog?: unknown }).rpcLog = undefined; }
    const legacy = require("node:crypto").createHash("sha256").update(NUMBER).digest("hex");
    expect(log.some(x => x.fn === "claim_identity" && x.a.p_hash === legacy)).toBe(true); expect(log.some(x => x.fn === "claim_identity_dual")).toBe(false);
    const ev = log.find(x => x.fn === "record_identity_evidence"); expect(ev?.a.p_version).toBe(1); expect(ev?.a.p_hash).toBe(legacy);
  });
  it("with a key active the dual claim carries BOTH hashes and the version, evidence is recorded at the keyed version, and the raw number never leaves the route", async () => {
    const log: Array<{ fn: string; a: Record<string, unknown> }> = []; (db as unknown as { rpcLog: unknown }).rpcLog = log;
    process.env.IDENTITY_HASH_ACTIVE_VERSION = "2"; process.env.IDENTITY_HASH_PEPPER_V2 = Buffer.alloc(32, 0x33).toString("hex"); const m = await import("../../src/lib/identityHash"); m.resetKeyringForTests();
    try { const r = await verifyIdentity(); expect(r.status).toBe(201); } finally { delete process.env.IDENTITY_HASH_ACTIVE_VERSION; delete process.env.IDENTITY_HASH_PEPPER_V2; m.resetKeyringForTests(); (db as unknown as { rpcLog?: unknown }).rpcLog = undefined; }
    const legacy = require("node:crypto").createHash("sha256").update(NUMBER).digest("hex");
    const keyed = require("node:crypto").createHmac("sha256", Buffer.alloc(32, 0x33)).update("BVN:" + NUMBER).digest("hex");
    const dual = log.find(x => x.fn === "claim_identity_dual"); expect(dual?.a).toMatchObject({ p_hash: keyed, p_legacy_hash: legacy, p_version: 2, p_type: "BVN" });
    expect(log.some(x => x.fn === "claim_identity")).toBe(false);
    const ev = log.find(x => x.fn === "record_identity_evidence"); expect(ev?.a).toMatchObject({ p_hash: keyed, p_version: 2 });
    expect(JSON.stringify(log)).not.toContain(NUMBER);
  });
});

describe("Stage 3 Batch 5: a misconfigured key never downgrades to the legacy hash at the route", () => {
  it("an active version with an unusable key answers 503 IDENTITY_UNAVAILABLE and makes NO claim and NO evidence write", async () => {
    const log: Array<{ fn: string; a: Record<string, unknown> }> = []; (db as unknown as { rpcLog: unknown }).rpcLog = log;
    process.env.IDENTITY_HASH_ACTIVE_VERSION = "2"; process.env.IDENTITY_HASH_PEPPER_V2 = "not-a-valid-key"; const m = await import("../../src/lib/identityHash"); m.resetKeyringForTests();
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try { const r = await verifyIdentity(); expect(r.status).toBe(503); expect(r.body.code).toBe("IDENTITY_UNAVAILABLE"); }
    finally { spy.mockRestore(); delete process.env.IDENTITY_HASH_ACTIVE_VERSION; delete process.env.IDENTITY_HASH_PEPPER_V2; m.resetKeyringForTests(); (db as unknown as { rpcLog?: unknown }).rpcLog = undefined; }
    expect(log.some(x => ["claim_identity", "claim_identity_dual", "record_identity_evidence"].includes(x.fn))).toBe(false);
  });
});

describe("Stage 3 Batch 7 (preparation): the raw BVN/NIN never reaches a log or a database call, in either hashing mode", () => {
  it.each([["key-less", false], ["keyed", true]])("%s: no console output and no database/RPC argument contains the presented number", async (_label, keyed) => {
    const NUMBER = "12345678901";
    const out: string[] = []; const spies = (["log", "info", "warn", "error", "debug"] as const).map(m => vi.spyOn(console, m).mockImplementation((...a: unknown[]) => { out.push(a.map(x => { try { return typeof x === "string" ? x : JSON.stringify(x); } catch { return String(x); } }).join(" ")); }));
    const log: Array<{ fn: string; a: unknown }> = []; (db as unknown as { rpcLog: unknown }).rpcLog = log;
    const m = await import("../../src/lib/identityHash");
    if (keyed) { process.env.IDENTITY_HASH_ACTIVE_VERSION = "2"; process.env.IDENTITY_HASH_PEPPER_V2 = Buffer.alloc(32, 0x44).toString("hex"); m.resetKeyringForTests(); }
    try { await verifyIdentity(); await verifyIdentity(); } finally { spies.forEach(s => s.mockRestore()); delete process.env.IDENTITY_HASH_ACTIVE_VERSION; delete process.env.IDENTITY_HASH_PEPPER_V2; m.resetKeyringForTests(); (db as unknown as { rpcLog?: unknown }).rpcLog = undefined; }
    expect(out.join("\n")).not.toContain(NUMBER); expect(JSON.stringify(log)).not.toContain(NUMBER);
  });
});

describe("Stage 4: tier follows verified identity AND a passed selfie (KYC-03, KYC-06, KYC-12)", () => {
  it("a customer who has not done the selfie has no tier and no reward after the identity step", async () => {
    await verifyIdentity(); expect(db.kyc).toBeNull(); expect(db.rewardCalls).toBe(0); expect(count("identity_verification_completed")).toBe(0);
  });
  it("a screening that never ran (identity step stopped early) sends the customer back: no tier at the liveness step", async () => {
    await verifyIdentity(); screen.rowMissing = true; const r = await liveness();
    expect([r.status, r.body.code]).toEqual([409, "IDENTITY_REQUIRED"]); expect(db.kyc).toBeNull(); expect(db.rewardCalls).toBe(0);
  });
  it("a sanctions-held customer who passes the selfie gets no tier, no event, no reward and the normal success answer", async () => {
    screen.cleared = false; await verifyIdentity(); const r = await liveness();
    expect(r.status).toBe(200); expect(db.kyc).toEqual({ kyc_tier: 0, kyc_status: "sanctions_review" }); expect(db.rewardCalls).toBe(0); expect(count("identity_verification_completed")).toBe(0);
  });
  it("live mode with no thresholds configured fails closed: 503, the selfie flag is not set, no tier", async () => {
    const before = process.env.VFD_MOCK_MODE; process.env.VFD_MOCK_MODE = "false"; delete process.env.LIVENESS_MIN_SCORE; delete process.env.IMAGE_MATCH_MIN_SCORE;
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try { await verifyIdentity(); const r = await liveness(); expect([r.status, r.body.code]).toEqual([503, "LIVENESS_UNAVAILABLE"]); expect(db.iv?.selfie_verified).toBe(false); expect(db.kyc).toBeNull(); }
    finally { spy.mockRestore(); process.env.VFD_MOCK_MODE = before; }
  });
  it("both onboarding paths (BVN or NIN) reach tier 1 only after the selfie", async () => {
    await verifyIdentity("NIN"); expect(db.kyc).toBeNull(); expect((await liveness()).status).toBe(200); expect(db.kyc?.kyc_tier).toBe(1);
  });
});

describe("Stage 4 (KYC-02, D-K3): a verified name and date of birth cannot be changed by an ordinary profile edit", () => {
  const patch = (body: Record<string, unknown>) => call("PATCH", "/auth/profile", body);
  const seedName = (dob: string | null = null) => { Object.assign(db.profile as object, { full_name: "Test Customer", date_of_birth: dob }); };
  it("before verification the name is still editable (ordinary onboarding profile)", async () => {
    await verifyIdentity(); db.iv = { ...(db.iv as Iv), bvn_verified: false, nin_verified: false }; seedName();
    expect((await patch({ fullName: "Another Name" })).status).toBe(200);
  });
  it("after a BVN or NIN is verified, a different name or date of birth is refused 403 VERIFIED_IDENTITY_LOCKED and nothing is written", async () => {
    for (const type of ["BVN", "NIN"]) {
      db.profile = null; db.iv = null; db.kyc = null; await verifyIdentity(type); seedName("1990-01-01");
      const a = await patch({ fullName: "Someone Else" }); expect([a.status, a.body.code]).toEqual([403, "VERIFIED_IDENTITY_LOCKED"]);
      const b = await patch({ dateOfBirth: "1991-02-02" }); expect([b.status, b.body.code]).toEqual([403, "VERIFIED_IDENTITY_LOCKED"]);
      expect((db.profile as unknown as { full_name: string }).full_name).toBe("Test Customer");
    }
  });
  it("repeating the stored values is accepted (the app sends the whole form) and other fields still change", async () => {
    await verifyIdentity(); seedName("1990-01-01");
    expect((await patch({ fullName: "Test Customer", dateOfBirth: "1990-01-01" })).status).toBe(200);
    expect((await patch({ fullName: "Test Customer", gender: "female" })).status).toBe(200); expect((db.profile as unknown as { gender: string }).gender).toBe("female");
  });
  it("an empty name is still refused", async () => { await verifyIdentity(); seedName(); expect((await patch({ fullName: "  " })).status).toBe(400); });
});

// ───────────── Priority 2: A1 verified THROUGH THE REAL ROUTES (real auth router + real sanctions orchestrator; stub database and stub provider) ─────────────
// What this proves: the real request path (verify-identity -> sanctions screening -> verify-liveness Tier 1 grant) obeys the fail-closed rules and records the right rows and audit entries.
// What it does not prove: the hosted database, real tokens, the mobile app, or any real provider (none exists). Hosted verification is a separate step.
const okRes = (result: string, extra: Record<string, unknown> = {}) => ({ success: true, result, riskLevel: result === "match" ? "critical" : "low", matches: result === "match" ? [{ listName: "L", matchedName: "N", matchScore: 99 }] : [], providerReference: "R1", ...extra });
const LIVE = { mode: "live", providerId: "test_live_provider" };
const A1_BAD: Array<[string, () => Promise<unknown>]> = [
  ["provider error result", async () => ({ success: false, result: "error", riskLevel: "low", matches: [], providerReference: null, message: "x" })],
  ["error result flagged success", async () => okRes("error", LIVE)],
  ["pending", async () => okRes("pending", LIVE)],
  ["ambiguous", async () => okRes("ambiguous", LIVE)],
  ["unreadable (null)", async () => null],
  ["malformed (empty object)", async () => ({})],
  ["malformed (string)", async () => "no_match"],
  ["thrown provider error", async () => { throw new Error("provider down (internal detail)"); }],
];
const sanctionsRows = () => screen.inserts.filter(i => i.result !== undefined);
const audit = (a: string) => screen.audits.filter(x => x.action === a).length;

describe("A1 through the real routes: development/test (mock provider allowed)", () => {
  it("a successful no_match proceeds: not held, one labelled row, no sanctions audit error, and the liveness step then grants Tier 1", async () => {
    screen.real = true; screen.provider = async () => okRes("no_match", { mode: "mock" });
    const id = await verifyIdentity(); expect(id.status).toBe(201); expect(db.kyc?.kyc_status ?? "not_started").not.toBe("sanctions_review");
    expect(sanctionsRows()).toEqual([expect.objectContaining({ provider: "mock_sanctions_fixture", result: "no_match", risk_level: "low" })]); expect(audit("sanctions_screening_error")).toBe(0); expect(audit("sanctions_screening_cleared")).toBe(1);
    expect((await liveness()).status).toBe(200); expect(db.kyc?.kyc_tier).toBe(1);
  });
  it("a match holds: sanctions_review, no tier at the liveness step, a matched audit entry, and the customer is told nothing about sanctions", async () => {
    screen.real = true; screen.provider = async () => okRes("match", { mode: "mock" });
    const id = await verifyIdentity(); expect(id.status).toBe(201); expect(JSON.stringify(id.body).toLowerCase()).not.toContain("sanction");
    expect(db.kyc).toEqual({ kyc_tier: 0, kyc_status: "sanctions_review" }); expect(audit("sanctions_screening_matched")).toBe(1);
    const lv = await liveness(); expect(lv.status).toBe(200); expect(db.kyc?.kyc_tier).toBe(0); expect(db.rewardCalls).toBe(0); expect(count("identity_verification_completed")).toBe(0);
  });
  for (const [name, provider] of A1_BAD) {
    it(`${name}: S56-08 an OUTAGE is not a match: 503 retryable, NO sanctions hold, no screening row, an error audit entry, no tier, no event, no reward, neutral customer answer`, async () => {
      screen.real = true; screen.provider = provider; vi.spyOn(console, "error").mockImplementation(() => undefined);
      const id = await verifyIdentity(); expect([id.status, id.body.code]).toEqual([503, "IDENTITY_UNAVAILABLE"]); expect(JSON.stringify(id.body).toLowerCase()).not.toContain("sanction");
      expect(db.kyc?.kyc_status ?? "not_started").not.toBe("sanctions_review"); expect(sanctionsRows()).toEqual([]); expect(audit("sanctions_screening_error")).toBe(1); expect(audit("sanctions_screening_cleared")).toBe(0); expect(audit("sanctions_screening_matched")).toBe(0);
      const lv = await liveness(); expect([lv.status, lv.body.code]).toEqual([409, "IDENTITY_REQUIRED"]); expect(db.kyc?.kyc_tier ?? 0).toBe(0); expect(db.rewardCalls).toBe(0); expect(count("identity_verification_completed")).toBe(0);
    });
  }
});

describe("A1 through the real routes: PRODUCTION (only a registered live provider can clear)", () => {
  const prodEnv = () => { vi.stubEnv("NODE_ENV", "production"); vi.stubEnv("APP_ENV", "production"); };
  afterEach(() => { vi.unstubAllEnvs(); });
  it("a mock-mode no_match cannot clear in production: held, no row, no tier", async () => {
    prodEnv(); screen.real = true; screen.provider = async () => okRes("no_match", { mode: "mock" }); vi.spyOn(console, "error").mockImplementation(() => undefined);
    const id = await verifyIdentity(); expect([id.status, id.body.code]).toEqual([503, "IDENTITY_UNAVAILABLE"]); expect(db.kyc?.kyc_status ?? "not_started").not.toBe("sanctions_review"); expect(sanctionsRows()).toEqual([]);
    expect(screen.audits.some(a => a.action === "sanctions_screening_error" && (a.metadata as { reason?: string })?.reason === "not_a_registered_live_provider")).toBe(true);
    await liveness(); expect(db.kyc?.kyc_tier ?? 0).toBe(0);
  });
  it("a valid live no_match from the registered provider clears end to end: not held, a row labelled with the provider id, Tier 1 granted", async () => {
    prodEnv(); screen.real = true; screen.provider = async () => okRes("no_match", LIVE);
    const id = await verifyIdentity(); expect(id.status).toBe(201); expect(db.kyc?.kyc_status ?? "not_started").not.toBe("sanctions_review"); expect(sanctionsRows()[0]?.provider).toBe("test_live_provider");
    expect((await liveness()).status).toBe(200); expect(db.kyc?.kyc_tier).toBe(1);
  });
  for (const [name, provider] of A1_BAD) {
    it(`production, ${name}: cannot clear and is a retryable outage, not a sanctions hold`, async () => {
      prodEnv(); screen.real = true; screen.provider = provider; vi.spyOn(console, "error").mockImplementation(() => undefined);
      const id = await verifyIdentity(); expect([id.status, id.body.code]).toEqual([503, "IDENTITY_UNAVAILABLE"]); expect(db.kyc?.kyc_status ?? "not_started").not.toBe("sanctions_review"); expect(sanctionsRows()).toEqual([]); await liveness(); expect(db.kyc?.kyc_tier ?? 0).toBe(0);
    });
  }
  // The Tier 1 grant at the liveness step trusts the STORED row: in production its provider label must be a registered live provider (identity step cleared by the stub; the stored row is varied).
  for (const label of ["mock_sanctions_fixture", null, "chiuba_sanctions_gateway", "unverified_provider", "nobody"] as const) {
    it(`production: a stored no_match row labelled ${JSON.stringify(label)} cannot grant Tier 1 (409 IDENTITY_REQUIRED, no tier, no event, no reward)`, async () => {
      prodEnv(); await verifyIdentity(); screen.rowProvider = label;
      const lv = await liveness(); expect([lv.status, lv.body.code]).toEqual([409, "IDENTITY_REQUIRED"]); expect(db.kyc?.kyc_tier ?? 0).toBe(0); expect(db.rewardCalls).toBe(0); expect(count("identity_verification_completed")).toBe(0);
    });
  }
  it("production: a stored row from the registered live provider grants Tier 1", async () => {
    prodEnv(); await verifyIdentity(); screen.rowProvider = "test_live_provider"; expect((await liveness()).status).toBe(200); expect(db.kyc?.kyc_tier).toBe(1);
  });
  it("outside production the same mock-labelled stored row still grants Tier 1 (development workflow preserved)", async () => {
    await verifyIdentity(); screen.rowProvider = "mock_sanctions_fixture"; expect((await liveness()).status).toBe(200); expect(db.kyc?.kyc_tier).toBe(1);
  });
});

// ───────────── Priority 3: the A2 adapter through the real routes (identity lookup and liveness are validated; nothing clears on a doubtful answer) ─────────────
describe("A2 adapter through the real routes: identity lookup", () => {
  const spyErr = () => vi.spyOn(console, "error").mockImplementation(() => undefined);
  for (const mode of ["no_name", "no_ref", "garbage", "throw"] as const) {
    it(`provider answer "${mode}" is not a verification: 500 IDENTITY_UNAVAILABLE, nothing created, no consent, no hash, no tier`, async () => {
      spyErr(); kyc.mode = mode; const r = await verifyIdentity();
      expect([r.status, r.body.code]).toEqual([500, "IDENTITY_UNAVAILABLE"]); expect(JSON.stringify(r.body)).not.toMatch(/internal detail|VFD|configured/i);
      expect(db.rpcCreate).toBe(0); expect(db.consentRecorded).toBe(0); expect(db.hashWrites).toBe(0); expect(db.kyc).toBeNull(); expect(db.decisionCalls).toBe(0);
    });
  }
  it("a definitive negative (provider says no) is still the customer-facing 422 with the provider's safe message, nothing created", async () => {
    kyc.mode = "fail"; const r = await verifyIdentity(); expect(r.status).toBe(422); expect(String(r.body.error)).toMatch(/couldn't match/); expect(db.rpcCreate).toBe(0);
  });
  it("Chiuba-side input validation (not 11 digits) is refused BEFORE any provider call: 422, zero provider calls", async () => {
    const r = await call("POST", "/auth/verify-identity", { type: "BVN", value: "123" }); expect(r.status).toBeGreaterThanOrEqual(400); expect(r.status).toBeLessThan(500); expect(kyc.calls).toBe(0);
  });
  it("a valid affirmative answer still verifies (existing behaviour preserved)", async () => {
    const r = await verifyIdentity(); expect(r.status).toBe(201); expect(kyc.calls).toBe(1);
  });
});

describe("A2 adapter through the real routes: liveness and image match", () => {
  const spyErr = () => vi.spyOn(console, "error").mockImplementation(() => undefined);
  for (const live of ["throw", "garbage", "string_score"] as const) {
    it(`provider answer "${live}" is not usable: 503 LIVENESS_UNAVAILABLE, the selfie flag stays false, no tier, no event, no reward`, async () => {
      spyErr(); await verifyIdentity(); kyc.live = live; const r = await liveness();
      expect([r.status, r.body.code]).toEqual([503, "LIVENESS_UNAVAILABLE"]); expect(JSON.stringify(r.body)).not.toMatch(/internal detail|ETIMEDOUT|socket/i);
      expect(db.iv?.selfie_verified).toBe(false); expect(db.kyc?.kyc_tier ?? 0).toBe(0); expect(db.rewardCalls).toBe(0); expect(count("identity_verification_completed")).toBe(0);
    });
  }
  it("a definitive provider failure is the customer-facing 422 (not available, not a pass), no tier", async () => {
    await verifyIdentity(); kyc.live = "fail"; const r = await liveness(); expect([r.status, r.body.code]).toEqual([422, "LIVENESS_NOT_PASSED"]); expect(db.kyc?.kyc_tier ?? 0).toBe(0);
  });
  it("live mode: a pass with NO match score does not clear (image match is its own operation and its half is missing): 422, no tier", async () => {
    const before = process.env.VFD_MOCK_MODE; process.env.VFD_MOCK_MODE = "false"; process.env.LIVENESS_MIN_SCORE = "0.5"; process.env.IMAGE_MATCH_MIN_SCORE = "0.5"; spyErr();
    try { await verifyIdentity(); kyc.live = "no_match_score"; const r = await liveness(); expect(r.status).toBe(422); expect(db.iv?.selfie_verified).toBe(false); expect(db.kyc?.kyc_tier ?? 0).toBe(0); }
    finally { process.env.VFD_MOCK_MODE = before; delete process.env.LIVENESS_MIN_SCORE; delete process.env.IMAGE_MATCH_MIN_SCORE; }
  });
  it("one provider call per selfie: the adapter never makes an extra call to supply a missing half", async () => {
    await verifyIdentity(); kyc.live = "no_match_score"; await liveness(); expect(kyc.liveCalls).toBe(1);
  });
});

// ───────────── Priority 5: the reliability layer through the real routes ─────────────
describe("provider reliability through the real routes", () => {
  it("a provider that answers after the timeout is cut off: 500 IDENTITY_UNAVAILABLE, exactly one provider call, nothing created", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined); const before = process.env.KYC_PROVIDER_TIMEOUT_MS; process.env.KYC_PROVIDER_TIMEOUT_MS = "1000"; kyc.delayMs = 1500;
    try { const r = await verifyIdentity(); expect([r.status, r.body.code]).toEqual([500, "IDENTITY_UNAVAILABLE"]); expect(kyc.calls).toBe(1); expect(db.rpcCreate).toBe(0); expect(db.consentRecorded).toBe(0); expect(db.kyc).toBeNull(); }
    finally { if (before === undefined) delete process.env.KYC_PROVIDER_TIMEOUT_MS; else process.env.KYC_PROVIDER_TIMEOUT_MS = before; await new Promise(r => setTimeout(r, 600)); }
  });
  it("a double tap (two simultaneous identical requests) makes ONE provider lookup, not two", async () => {
    kyc.delayMs = 150; const [a, b] = await Promise.all([verifyIdentity(), verifyIdentity()]);
    expect(kyc.calls).toBe(1); expect([a.status, b.status].every(st => st < 500)).toBe(true);
  });
});

// ───────────── Task 3 (S56-08): a provider outage is NOT a sanctions match ─────────────
describe("S56-08: outage versus genuine potential match, through the real routes", () => {
  it("an outage then recovery: the first attempt is a retryable 503 with NO hold; the retry (same customer) finishes the step with ONE paid lookup in total, clears, and Tier 1 follows", async () => {
    screen.real = true; vi.spyOn(console, "error").mockImplementation(() => undefined);
    screen.provider = async () => { throw new Error("provider down"); }; const first = await verifyIdentity(); expect([first.status, first.body.code]).toEqual([503, "IDENTITY_UNAVAILABLE"]);
    expect(db.kyc?.kyc_status ?? "not_started").not.toBe("sanctions_review"); expect(kyc.calls).toBe(1);
    screen.provider = async () => okRes("no_match", { mode: "mock" }); const again = await verifyIdentity(); expect(again.status).toBeLessThan(300); expect(kyc.calls).toBe(1);   // no second paid identity lookup
    expect(sanctionsRows()).toHaveLength(1); expect(db.kyc?.kyc_status ?? "not_started").not.toBe("sanctions_review"); expect((await liveness()).status).toBe(200); expect(db.kyc?.kyc_tier).toBe(1);
  });
  it("a GENUINE match keeps the hold, and a match whose details are malformed or contradictory is still a match (never downgraded to an outage)", async () => {
    screen.real = true;
    for (const answer of [okRes("match", { mode: "mock" }), { result: "match" }, { success: false, result: "match" }, okRes("match", { mode: "mock", matches: [] })]) {
      db.kyc = null; screen.audits = []; screen.inserts = []; screen.provider = async () => answer;
      const r = await verifyIdentity(); expect(r.status, JSON.stringify(answer)).toBe(201); expect(db.kyc).toEqual({ kyc_tier: 0, kyc_status: "sanctions_review" }); expect(audit("sanctions_screening_matched")).toBe(1); expect(audit("sanctions_screening_error")).toBe(0);
      db.profile = null; db.iv = null; db.claims.clear(); db.decisionKeys.clear(); caller++;
    }
  });
  it("the customer is never told about screening, in an outage or a hold", async () => {
    screen.real = true; vi.spyOn(console, "error").mockImplementation(() => undefined);
    screen.provider = async () => { throw new Error("down"); }; const out = await verifyIdentity(); expect(JSON.stringify(out.body).toLowerCase()).not.toMatch(/sanction|screen|watch|list|match/);
  });
  it("an outage does not touch risk handling: no risk recomputation and no screening row, so the latest sanctions result and the identity risk are unchanged", async () => {
    screen.real = true; screen.provider = async () => null; vi.spyOn(console, "error").mockImplementation(() => undefined); await verifyIdentity(); expect(sanctionsRows()).toEqual([]);
  });
});

describe("FG-33 / FG-34: onboarding and first device binding", () => {
  beforeEach(() => { phone.bound = true; phone.everBound = true; phone.otpFresh = false; phone.activations = 0; });
  afterEach(() => { phone.bound = true; phone.everBound = true; });
  const verified = async () => { await verifyIdentity(); await liveness(); };

  it("onboarding cannot finish on an unbound phone", async () => {
    await verified(); phone.bound = false;
    const r = await setPin(); expect([r.status, r.body.code]).toEqual([403, "DEVICE_NOT_VERIFIED"]);
    expect(db.pin).toBeFalsy(); expect(db.profile?.pin_set).toBe(false);
  });
  it("an account already marked as having a PIN but holding no server record cannot create one through onboarding", async () => {
    await verified(); db.profile = { ...db.profile!, pin_set: true };
    const r = await setPin(); expect([r.status, r.body.code]).toEqual([403, "RECOVERY_REQUIRED"]);
    expect(db.pin).toBeFalsy();
  });
  const bind = () => new Promise<{ status: number; code?: string }>((resolve, reject) => {
    const token = "x." + Buffer.from(JSON.stringify({ session_id: "sess-bind" })).toString("base64url") + ".y";
    const buf = Buffer.from("{}");
    const req = http.request({ host: "127.0.0.1", port, path: "/auth/device/bind", method: "POST", headers: { "content-type": "application/json", "content-length": String(buf.length), "x-user": "bind-user", authorization: "Bearer " + token } },
      res => { let d = ""; res.on("data", c => (d += c)); res.on("end", () => resolve({ status: res.statusCode ?? 0, code: JSON.parse(d || "{}").code })); });
    req.on("error", reject); req.end(buf);
  });
  it("a LATE first binding (finished account, never had a device) needs a fresh phone code; a session alone cannot claim it", async () => {
    await verified(); db.profile = { ...db.profile!, pin_set: true }; phone.everBound = false;
    expect(await bind()).toEqual({ status: 403, code: "NEW_DEVICE_VERIFICATION_REQUIRED" }); expect(phone.activations).toBe(0);
    phone.otpFresh = true; expect((await bind()).status).toBe(200); expect(phone.activations).toBe(1);
  });
  it("a new sign-up binds only with a session recorded as started with a phone code (FG-33), and an account that has had a device is unaffected", async () => {
    await verified(); phone.everBound = false;                       // pin_set is false: onboarding not finished
    expect(await bind()).toEqual({ status: 403, code: "NEW_DEVICE_VERIFICATION_REQUIRED" }); phone.otpFresh = true;   // no record: refused; with the phone-code record: binds
    expect((await bind()).status).toBe(200); phone.otpFresh = false;
    db.profile = { ...db.profile!, pin_set: true }; phone.everBound = true; expect((await bind()).status).toBe(200);
  });
});
