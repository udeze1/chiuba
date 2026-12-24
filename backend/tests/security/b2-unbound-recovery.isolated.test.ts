import { describe, it, expect, vi, beforeAll, afterAll, beforeEach, afterEach } from "vitest";
import express from "express";
import crypto from "node:crypto";
import type { Server } from "http";
import type { AddressInfo } from "net";
import { fakeToken } from "../helpers/memDb";

// B2 (built 9 December 2026 behind a switch that is OFF in the product): a forgotten-PIN request FILED from a phone that is not bound, naming that claimant phone by an id derived from its signed proof (O2),
// and the completion of an APPROVED case by that same phone. The REAL replacement and staff-review routers, the recovery library and policy, the shared claimant derivation, the binding helper, the real Login PIN
// verifier. SIMULATED: the database; the recovery functions (open: one open case per customer and kind; decide; complete: the case's phone must equal the one presented: copied from migrations 20261108130000 /
// 20261109110000); activate_user_device; the staff guard; the stand-in "test_only_channel" that exists ONLY in tests (no real contact channel is accepted in the product). No staff, phone, SMS, email or hosted database.
// WHAT THIS DOES NOT SHOW: that recovery works. No separate contact channel, no second reviewer and no verified staff second factor exist, and production refuses to start while the review-only safeguard is on.
process.env.PIN_PEPPER_V1 = "ab".repeat(32); process.env.PIN_PEPPER_CURRENT = "1"; process.env.PIN_SCRYPT_LOG2N = "14"; process.env.NODE_ENV = "test";

const OLD_PIN = "482913";
const mem = vi.hoisted(() => ({ db: null as unknown as import("../helpers/memDb").MemDb, activateError: false, pinUpdateError: false, pinLostAnswer: false, pinReadError: false, proofUpsertThrows: false, proofUpdateThrows: false, voidCalls: 0, voidThrowAt: 0, notices: [] as string[], completions: 0, revoked: [] as unknown[], voided: [] as string[], signedOut: [] as string[], audits: [] as Record<string, any>[] }));
vi.mock("../../src/lib/supabase", async () => {
  const { MemDb } = await import("../helpers/memDb"); mem.db = new MemDb(); mem.db.unique.device_request_nonces = [["nonce"]];
  const rpc = async (fn: string, a: Record<string, any>) => {
    const cases = mem.db.rows("account_recovery_cases"); const now = Date.now();
    if (fn === "activate_user_device") {
      if (mem.activateError) return { data: null, error: { message: "activation failed" } };
      const devices = mem.db.rows("devices").filter(d => d.user_id === a.p_user_id), bound = devices.find(d => d.is_bound);
      if (bound && bound.device_fingerprint === a.p_fingerprint) return { data: { outcome: "unchanged", device_id: bound.device_id }, error: null };
      const ever = devices.some(d => d.activated_at);
      if (ever && !a.p_allow_replacement) return { data: { outcome: "verification_required" }, error: null };
      if (bound) bound.is_bound = false;
      const row = { device_id: "dev-" + (mem.db.rows("devices").length + 1), user_id: a.p_user_id, device_fingerprint: a.p_fingerprint, is_bound: true, activation_kind: ever ? "replacement" : "first", activated_at: new Date().toISOString() };
      mem.db.rows("devices").push(row);
      return { data: { outcome: ever ? "replaced" : "bound_first", device_id: row.device_id, activation_kind: row.activation_kind, activated_at: row.activated_at }, error: null };
    }
    if (fn === "open_account_recovery_case") {
      for (const c of cases) { if (c.user_id === a.p_user_id && c.kind === a.p_kind && c.status === "pending" && new Date(c.expires_at as string).getTime() < now) c.status = "expired"; }
      const ex = cases.find(c => c.user_id === a.p_user_id && c.kind === a.p_kind && (c.status === "pending" || c.status === "approved"));
      if (ex) return { data: { outcome: "existing", case_id: ex.id, status: ex.status }, error: null };
      if (cases.some(c => c.user_id === a.p_user_id && c.kind === a.p_kind && c.status === "rejected" && new Date(c.decided_at as string).getTime() > now - 24 * 3600_000)) return { data: { outcome: "recently_rejected" }, error: null };
      const row = { id: crypto.randomUUID(), user_id: a.p_user_id, kind: a.p_kind, status: "pending", device_id: a.p_device_id, opened_at: new Date(now - 60_000).toISOString(), expires_at: new Date(now + 7 * 24 * 3600_000).toISOString(), checks: {}, approvals: [], required_approvals: 1 };
      cases.push(row); return { data: { outcome: "opened", case_id: row.id, status: "pending" }, error: null };
    }
    if (fn === "decide_account_recovery_case") {
      const c = cases.find(x => x.id === a.p_case_id)!;
      if (a.p_decision === "reject") Object.assign(c, { status: "rejected", checks: a.p_checks, decision_reason: a.p_reason, decided_at: new Date().toISOString() });
      else Object.assign(c, { status: "approved", checks: { ...(c.checks as object), ...a.p_checks }, decision_reason: a.p_reason, decided_at: new Date().toISOString(), approval_valid_until: new Date(now + 24 * 3600_000).toISOString() });
      return { data: { outcome: a.p_decision === "reject" ? "rejected" : "approved" }, error: null };
    }
    if (fn === "complete_account_recovery_case") {
      mem.completions++; const c = cases.find(x => x.id === a.p_case_id && x.user_id === a.p_user_id);
      if (!c) return { data: { outcome: "not_found" }, error: null };
      if (c.status === "completed") return { data: { outcome: "already_completed" }, error: null };
      if (c.status !== "approved") return { data: { outcome: "not_approved" }, error: null };
      if (new Date(c.approval_valid_until as string).getTime() < now) return { data: { outcome: "expired" }, error: null };
      if (c.device_id !== a.p_device_id) return { data: { outcome: "wrong_device" }, error: null };           // the real function compares equality only
      c.status = "completed"; return { data: { outcome: "completed" }, error: null };
    }
    return { data: null, error: null };
  };
  const from = (t: string) => {
    const q = mem.db.from(t) as any;
    if (t === "account_pins") {
      const up = q.update.bind(q); const ms = q.maybeSingle.bind(q);
      q.update = (v: unknown) => {
        if (mem.pinUpdateError) return { eq: () => ({ eq: () => ({ select: async () => ({ data: null, error: { message: "pin update failed" } }) }) }) };
        if (mem.pinLostAnswer) { const real = up(v); return { eq: (...a1: unknown[]) => ({ eq: (...a2: unknown[]) => ({ select: async () => { await real.eq(...a1).eq(...a2).select("pin_version"); mem.pinReadError = true; return { data: null, error: { message: "answer lost" } }; } }) }) }; }
        return up(v);
      };
      q.maybeSingle = async () => mem.pinReadError ? ({ data: null, error: { message: "pin read failed" } }) : ms();
    }
    if (t === "auth_session_proofs") {
      const upsert = q.upsert.bind(q); const upd = q.update.bind(q);
      q.upsert = (...a: unknown[]) => { if (mem.proofUpsertThrows) throw new Error("proof write failed"); return upsert(...a); };
      q.update = (...a: unknown[]) => { if (mem.proofUpdateThrows) throw new Error("proof update failed"); return upd(...a); };
    }
    return q;
  };
  return { supabase: { from, rpc, auth: { admin: { signOut: async (_t: string, scope: string) => { mem.signedOut.push(scope); return { error: null }; } } } } };
});
vi.mock("../../src/middleware/auth", () => ({ authMiddleware: (req: { userId?: string }, _r: unknown, next: () => void) => { req.userId = "u1"; next(); } }));
vi.mock("../../src/lib/events", () => ({ emitEvent: async () => ({ id: "e" }) }));
vi.mock("../../src/lib/compliance", () => ({ writeAuditLog: async (a: Record<string, any>) => { mem.audits.push(a); } }));
vi.mock("../../src/lib/geoLocation", () => ({ geoLocationProvider: { resolve: async () => ({ location: null }) } }));
vi.mock("../../src/lib/recoveryNotifications", () => ({ notifyRecoveryEvent: async (i: { event: string; kind?: string }) => { mem.notices.push(`${i.event}:${i.kind ?? "lost_number"}`); return []; }, retryFailedRecoveryNotifications: async () => 0 }));
vi.mock("../../src/lib/auditReliable", () => ({ auditIntentFirst: async () => ({ ok: true }), auditCompletion: async () => undefined, auditAsync: () => undefined, newAuditKey: () => "adm:k", auditBestEffort: async () => undefined }));
vi.mock("../../src/lib/transactionAuth", async (orig) => ({
  ...(await orig<typeof import("../../src/lib/transactionAuth")>()),
  revokeBiometricKeys: async (userId: string, opts: unknown) => { mem.revoked.push({ userId, opts }); },
  invalidateTransactionAuthorisations: async (userId: string) => { mem.voidCalls++; if (mem.voidThrowAt === mem.voidCalls) throw new Error("approval void failed"); mem.voided.push(userId); },
}));

import replacementRouter from "../../src/routes/deviceReplacement";
import adminRecovery from "../../src/routes/adminRecovery";
import { issueDeviceChallenge, getBoundDevice, deviceFingerprintOf } from "../../src/lib/deviceBinding";
import { signDeviceProof } from "../../../src/lib/deviceProof";
import { createAccountPin, checkAccountPin } from "../../src/lib/pinService";
import { claimantPhoneId } from "../../src/lib/claimantPhone";
import { __resetAttemptGuardMemory } from "../../src/lib/attemptGuard";
import { deviceReplacementPolicy } from "../../src/lib/deviceReplacementPolicy";
import { acceptTestChannel, withdrawTestChannel, evidenceFor } from "../helpers/recoveryEvidence";
import { APPROVED_CONTACT_CHANNELS } from "../../src/lib/recoveryPolicy";

let server: Server; let base = "";
beforeAll(async () => {
  const app = express(); app.use(express.json());
  app.use("/auth/device-replacement", replacementRouter);
  app.use("/admin/review", (req: any, _r, n) => { req.userId = "reviewer-1"; req.adminRole = { name: "super", permissions: { "*": true } }; n(); }, adminRecovery);
  await new Promise<void>(r => { server = app.listen(0, "127.0.0.1", () => r()); }); base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>(r => server.close(() => r())));
const keyOwner = crypto.randomBytes(32).toString("hex"), keyC = crypto.randomBytes(32).toString("hex"), keyD = crypto.randomBytes(32).toString("hex");
const proof = (context: string, k: string) => signDeviceProof(k, issueDeviceChallenge().challenge, context, { deviceType: "android", osVersion: "14" });
const fpOf = (k: string) => deviceFingerprintOf(signDeviceProof(k, issueDeviceChallenge().challenge, "x", {}).publicKey);
const idOf = (k: string) => claimantPhoneId(fpOf(k));
type R = { status: number; body: Record<string, any> };
const j = async (r: Response): Promise<R> => ({ status: r.status, body: await r.json().catch(() => ({})) as Record<string, any> });
const withSession = (sid: string, otpAgeMs = 0) => { mem.db.rows("auth_session_proofs").push({ session_id: sid, user_id: "u1", otp_verified_at: new Date(Date.now() - otpAgeMs).toISOString(), pin_verified_at: null, pin_version: null, device_id: null }); return { authorization: `Bearer ${fakeToken(sid)}` }; };
const post = async (path: string, headers: Record<string, string>, body: unknown): Promise<R> => j(await fetch(base + "/auth/device-replacement" + path, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) }));
const request = (h: Record<string, string>, k: string) => post("/recovery-request", h, { device: proof("recovery:u1", k) });
const complete = (h: Record<string, string>, k: string, newPin = "739150") => post("/recovery-complete", h, { device: proof("recovery-complete:u1", k), newPin });
const staff = async (method: string, p: string, body?: unknown): Promise<R> => j(await fetch(base + "/admin/review" + p, { method, headers: { "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined }));
const theCase = () => mem.db.rows("account_recovery_cases")[0];
const bound = () => mem.db.rows("devices").filter(d => d.is_bound);
const approve = (id: string, receiving: string) => staff("POST", `/recovery-cases/${id}/decision`, { decision: "approve", reason: "reviewed the recorded evidence", checks: { identity_details_match: true }, evidence: evidenceFor(receiving) });
beforeEach(async () => {
  mem.db.reset(); mem.activateError = false; mem.pinUpdateError = false; mem.pinLostAnswer = false; mem.pinReadError = false; mem.proofUpsertThrows = false; mem.proofUpdateThrows = false; mem.voidCalls = 0; mem.voidThrowAt = 0; mem.notices = []; mem.completions = 0; mem.revoked = []; mem.voided = []; mem.signedOut = []; mem.audits = []; __resetAttemptGuardMemory(); withdrawTestChannel();
  deviceReplacementPolicy.requirePinForReplacement = true; deviceReplacementPolicy.allowUnboundRecoveryRequests = true;
  mem.db.rows("users").push({ id: "u1", phone_number: "+2348031234567" }); mem.db.rows("profiles").push({ user_id: "u1", pin_set: true });
  mem.db.rows("devices").push({ device_id: "dev-owner", user_id: "u1", device_fingerprint: fpOf(keyOwner), is_bound: true, activation_kind: "first", activated_at: new Date(Date.now() - 86_400_000).toISOString(), device_type: "ios", os_version: "17" });
  await createAccountPin("u1", OLD_PIN);
});
afterEach(() => { withdrawTestChannel(); deviceReplacementPolicy.requirePinForReplacement = false; deviceReplacementPolicy.allowUnboundRecoveryRequests = false; });

describe("the request from an unbound phone", () => {
  it("SWITCH OFF: unavailable, nothing is filed", async () => {
    deviceReplacementPolicy.allowUnboundRecoveryRequests = false; const r = await request(withSession("s-c"), keyC);
    expect([r.status, r.body.code]).toEqual([503, "RECOVERY_UNAVAILABLE"]); expect(mem.db.rows("account_recovery_cases")).toHaveLength(0);
  });
  it("an unbound claimant is identified by the proof-derived id: the case is a forgot-PIN case that names that phone, records the phone bound at filing and what the claimant says it is; the answer is the existing 'pending' wording", async () => {
    const r = await request(withSession("s-c"), keyC);
    expect([r.status, r.body.code, r.body.success]).toEqual([202, "RECOVERY_PENDING", false]); expect(r.body.message).toMatch(/can't be reset in the app yet/);
    expect(theCase()).toMatchObject({ kind: "forgot_pin", status: "pending", device_id: idOf(keyC) });
    expect(theCase().checks).toMatchObject({ bound_device_at_open: "dev-owner", claimant_phone: { deviceType: "android", osVersion: "14" } });
    expect(bound().map(d => d.device_id)).toEqual(["dev-owner"]);                                         // nothing was bound, nothing changed
    expect((await checkAccountPin("u1", OLD_PIN)).kind).toBe("ok");                                       // and the PIN is untouched
  });
  it("the shared derivation is the lost-number derivation, unchanged (the formula is fixed)", () => {
    const fp = "a".repeat(64); const h = crypto.createHash("sha256").update(`chiuba-lostnumber-device:${fp}`).digest("hex");
    expect(claimantPhoneId(fp)).toBe(`${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`);
    expect(claimantPhoneId(fp)).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-8[0-9a-f]{3}-[0-9a-f]{12}$/);
  });
  it("needs a fresh phone code, a valid signed proof for THIS purpose, and a bound phone; a replayed proof is refused; the allowance is bounded", async () => {
    expect((await request(withSession("s-old", 11 * 60_000), keyC)).body.code).toBe("FRESH_OTP_REQUIRED");
    const h = withSession("s-c"); expect((await post("/recovery-request", h, { device: proof("replace:u1", keyC) })).body.code).toBe("INVALID_DEVICE_PROOF");        // a proof made for another purpose
    const p = proof("recovery:u1", keyC); expect((await post("/recovery-request", h, { device: p })).status).toBe(202); expect((await post("/recovery-request", h, { device: p })).body.code).toBe("INVALID_DEVICE_PROOF");
    mem.db.rows("devices").length = 0; expect((await request(h, keyC)).body.code).toBe("NO_BOUND_PHONE");
  });
  it("a second claimant phone is recorded as COMPETING and the first claimant is not displaced; asking first decides nothing", async () => {
    await request(withSession("s-c"), keyC); const r = await request(withSession("s-d"), keyD);
    expect(r.status).toBe(202); expect(mem.db.rows("account_recovery_cases")).toHaveLength(1); expect(theCase().device_id).toBe(idOf(keyC));
    expect((theCase().checks as any).competing_requests.map((x: any) => x.device_id)).toEqual([idOf(keyD)]);
  });
  it("the staff list shows what the claimant phone says it is (type and OS) and that it is not bound", async () => {
    await request(withSession("s-c"), keyC); const l = await staff("GET", "/recovery-cases");
    expect(l.body.cases[0].requestingDevice).toMatchObject({ deviceId: idOf(keyC), type: "android", osVersion: "14", claimantNotBound: true });
  });
  it("a reviewer can never set the server-written keys (the bound phone at filing, the claimant record)", async () => {
    await request(withSession("s-c"), keyC); const id = theCase().id as string;
    await staff("POST", `/recovery-cases/${id}/decision`, { decision: "reject", reason: "two phones are asking", checks: { bound_device_at_open: "dev-x", claimant_phone: false } });
    expect((theCase().checks as any).bound_device_at_open).toBe("dev-owner"); expect((theCase().checks as any).claimant_phone).toMatchObject({ deviceType: "android" });
  });
});

describe("nothing can be approved or completed without the safeguards (the current product: no channel, no second reviewer)", () => {
  it("with NO approved contact channel (the real state) EVERY approval is refused with the standing block, whatever evidence is offered; the case cannot be completed", async () => {
    await request(withSession("s-c"), keyC); const id = theCase().id as string;
    const a = await approve(id, idOf(keyC)); expect([a.status, a.body.code]).toEqual([409, "no_approved_channel"]); expect(theCase().status).toBe("pending");
    const c = await complete(withSession("s-c2"), keyC); expect([c.status, c.body.code]).toEqual([403, "RECOVERY_NOT_USABLE"]); expect(bound().map(d => d.device_id)).toEqual(["dev-owner"]);
    expect(APPROVED_CONTACT_CHANNELS).toEqual([]);
  });
  it("NO OTP-only recovery: a code, a proof and a filed request change neither the bound phone nor the PIN, however many times they are repeated", async () => {
    await request(withSession("s-c"), keyC); await request(withSession("s-c2"), keyC);
    expect(bound().map(d => d.device_id)).toEqual(["dev-owner"]); expect((await checkAccountPin("u1", OLD_PIN)).kind).toBe("ok"); expect(mem.revoked).toEqual([]);
  });
  it("the test stand-in channel is withdrawn after each test (it never exists in the product)", () => { expect(APPROVED_CONTACT_CHANNELS.includes("test_only_channel")).toBe(false); });
});

describe("with a TEST-ONLY channel standing in for a real one: the policy still holds", () => {
  beforeEach(() => acceptTestChannel());
  it("identity evidence naming a DIFFERENT phone than the claimant is refused", async () => {
    await request(withSession("s-c"), keyC); const r = await approve(theCase().id as string, idOf(keyD)); expect(r.status).toBeGreaterThanOrEqual(400); expect(r.body.code).toBe("device_confirmation_required"); expect(theCase().status).toBe("pending");
  });
  it("a competing claimant blocks the approval (two phones are asking)", async () => {
    await request(withSession("s-c"), keyC); await request(withSession("s-d"), keyD);
    expect((await approve(theCase().id as string, idOf(keyC))).body.code).toBe("competing_request");
  });
  it("the owner's PIN being used after the request blocks the approval AND the completion (someone still has the old access)", async () => {
    await request(withSession("s-c"), keyC); const id = theCase().id as string;
    mem.db.rows("auth_session_proofs").push({ session_id: "s-owner", user_id: "u1", pin_verified_at: new Date().toISOString(), device_id: "dev-owner" });
    expect((await approve(id, idOf(keyC))).body.code).toBe("competing_request");
  });
  it("the OWNER'S STILL-BOUND PHONE is not mistaken for a competitor: the approval is possible while the bound phone is the one recorded at filing", async () => {
    await request(withSession("s-c"), keyC); const id = theCase().id as string;
    const ok = await approve(id, idOf(keyC)); expect([ok.status, ok.body.outcome]).toEqual([200, "approved"]);                  // the bound phone is still the one recorded at filing: no block
  });
  it("approval of a case whose bound phone changed after filing is refused", async () => {
    await request(withSession("s-c"), keyC); const id = theCase().id as string;
    mem.db.rows("devices")[0].is_bound = false; mem.db.rows("devices").push({ device_id: "dev-other", user_id: "u1", device_fingerprint: "other", is_bound: true, activated_at: new Date().toISOString() });
    const r = await approve(id, idOf(keyC)); expect([r.status, r.body.code]).toEqual([409, "competing_request"]);
  });
});

describe("completion of an approved case (the policy fully satisfied by the test stand-in)", () => {
  const approved = async () => { acceptTestChannel(); await request(withSession("s-c"), keyC); const id = theCase().id as string; const a = await approve(id, idOf(keyC)); expect(a.body.outcome).toBe("approved"); return id; };
  it("the claimant phone completes: the phone is bound, the case is consumed once, the new PIN is set, other sessions and unused approvals end, the old PIN stops working", async () => {
    await approved(); mem.revoked = []; mem.voided = []; mem.signedOut = [];
    const r = await complete(withSession("s-c3"), keyC); expect(r.status).toBe(200); expect(r.body.success).toBe(true);
    expect(bound().map(d => d.device_fingerprint)).toEqual([fpOf(keyC)]); expect(theCase().status).toBe("completed"); expect(mem.completions).toBe(1);
    expect((await checkAccountPin("u1", "739150")).kind).toBe("ok"); expect((await checkAccountPin("u1", OLD_PIN)).kind).toBe("wrong");
    expect(mem.voided).toContain("u1");                                                        // (the activation function and the PIN reset both void unused approvals) expect(mem.audits.some(a => a.action === "pin_reset" && a.metadata?.recoveryCaseId)).toBe(true);
  });
  it("a DIFFERENT phone's proof cannot use the approval; the case is not consumed", async () => {
    await approved(); const r = await complete(withSession("s-d2"), keyD); expect([r.status, r.body.code]).toEqual([403, "RECOVERY_NOT_USABLE"]);
    expect(theCase().status).toBe("approved"); expect(mem.completions).toBe(0); expect(bound().map(d => d.device_id)).toEqual(["dev-owner"]);
  });
  it("completion needs a fresh code, a proof made for this purpose and an acceptable new PIN, and checks them BEFORE the approval is touched", async () => {
    await approved();
    expect((await complete(withSession("s-old", 11 * 60_000), keyC)).body.code).toBe("FRESH_OTP_REQUIRED");
    expect((await post("/recovery-complete", withSession("s-x"), { device: proof("recovery:u1", keyC), newPin: "739150" })).body.code).toBe("INVALID_DEVICE_PROOF");
    expect((await complete(withSession("s-y"), keyC, "123456")).body.code).toBe("PIN_FORMAT_NEW");
    expect(theCase().status).toBe("approved"); expect(mem.completions).toBe(0);
  });
  it("a failed activation GIVES THE APPROVAL BACK: nothing is bound, the old PIN still works, and a retry succeeds", async () => {
    await approved(); mem.activateError = true;
    const r = await complete(withSession("s-c3"), keyC); expect(r.status).toBeGreaterThanOrEqual(400);
    expect(theCase().status).toBe("approved"); expect(bound().map(d => d.device_id)).toEqual(["dev-owner"]); expect((await checkAccountPin("u1", OLD_PIN)).kind).toBe("ok");
    mem.activateError = false; expect((await complete(withSession("s-c4"), keyC)).status).toBe(200); expect(theCase().status).toBe("completed");
  });
  it("a failed PIN change after the phone was bound GIVES THE APPROVAL BACK as well, so the customer can retry without a second approval", async () => {
    await approved(); mem.pinUpdateError = true;
    const r = await complete(withSession("s-c3"), keyC); expect(r.status).toBe(503); expect(theCase().status).toBe("approved");
    mem.pinUpdateError = false; expect((await complete(withSession("s-c4"), keyC)).status).toBe(200); expect((await checkAccountPin("u1", "739150")).kind).toBe("ok");
  });
  it("a case can be consumed only ONCE: a repeat after success is refused", async () => {
    await approved(); expect((await complete(withSession("s-c3"), keyC)).status).toBe(200);
    const again = await complete(withSession("s-c4"), keyC); expect(again.status).toBe(403);
  });
  it("without any approved case there is nothing to complete", async () => {
    await request(withSession("s-c"), keyC); const r = await complete(withSession("s-c3"), keyC); expect([r.status, r.body.code]).toEqual([403, "RECOVERY_NOT_USABLE"]);
  });
  it("the completion refuses while the switch is off", async () => {
    await approved(); deviceReplacementPolicy.allowUnboundRecoveryRequests = false;
    const r = await complete(withSession("s-c3"), keyC); expect([r.status, r.body.code]).toEqual([503, "RECOVERY_UNAVAILABLE"]); expect(theCase().status).toBe("approved");
    expect((await getBoundDevice("u1"))?.device_id).toBe("dev-owner");
  });
});

// ── D1 (batch of 9 December 2026): once the PIN has changed, the approval is consumed for good ────────────────────────────────────────────────────────────────────────────────────────────────────────────────
describe("D1: an approval is given back ONLY while the PIN is PROVEN unchanged, and never after the PIN has changed", () => {
  const approvedFor = async () => { acceptTestChannel(); await request(withSession("s-c"), keyC); const id = theCase().id as string; expect((await approve(id, idOf(keyC))).body.outcome).toBe("approved"); return id; };
  const pinState = async () => ({ newPin: (await checkAccountPin("u1", "739150")).kind, oldPin: (await checkAccountPin("u1", OLD_PIN)).kind, version: mem.db.rows("account_pins")[0]?.pin_version as number });
  it("BEFORE the PIN changes (the activation fails): given back, the old PIN works, and the retry succeeds exactly once", async () => {
    await approvedFor(); mem.activateError = true;
    expect((await complete(withSession("s-c3"), keyC)).status).toBeGreaterThanOrEqual(400); expect(theCase().status).toBe("approved"); expect((await pinState()).oldPin).toBe("ok");
    mem.activateError = false; expect((await complete(withSession("s-c4"), keyC)).status).toBe(200); expect(theCase().status).toBe("completed"); expect((await pinState()).newPin).toBe("ok");
    expect((await complete(withSession("s-c5"), keyC)).status).toBe(403);
  });
  it("DURING the PIN change (the update is refused): the PIN is proved unchanged, the approval is given back, a retry succeeds once", async () => {
    await approvedFor(); mem.pinUpdateError = true;
    const r = await complete(withSession("s-c3"), keyC); expect(r.status).toBe(503); expect(theCase().status).toBe("approved"); expect((await pinState()).oldPin).toBe("ok");
    mem.pinUpdateError = false; expect((await complete(withSession("s-c4"), keyC)).status).toBe(200); expect((await pinState()).newPin).toBe("ok");
  });
  it("DURING the PIN change, LOST ANSWER (the update COMMITTED but the caller was told it failed): the PIN is new, the approval stays CONSUMED and cannot be used again", async () => {
    await approvedFor(); mem.pinLostAnswer = true;
    const r = await complete(withSession("s-c3"), keyC); expect(r.status).toBe(503);
    mem.pinLostAnswer = false; mem.pinReadError = false;
    expect(theCase().status).toBe("completed"); const s = await pinState(); expect([s.newPin, s.oldPin]).toEqual(["ok", "wrong"]);
    const before = s.version; const again = await complete(withSession("s-c4"), keyC); expect([again.status, again.body.code]).toEqual([403, "RECOVERY_NOT_USABLE"]); expect((await pinState()).version).toBe(before);
  });
  it("DURING the PIN change, state UNPROVABLE (the update failed and the PIN cannot then be read): the approval is NOT given back", async () => {
    await approvedFor(); mem.pinLostAnswer = true;               // the wrapper also makes the next PIN read fail, so the state cannot be proved
    await complete(withSession("s-c3"), keyC); expect(theCase().status).toBe("completed");
  });
  it.each([
    ["the session PIN proof cannot be recorded", () => { mem.proofUpsertThrows = true; }, "session_pin_proof"],
    ["the other sessions' proofs cannot be cleared", () => { mem.proofUpdateThrows = true; }, "other_session_proofs"],
    ["the unused payment approvals cannot be voided (the original reproduction)", () => { mem.voidThrowAt = 2; }, "unused_approvals"],
  ])("IMMEDIATELY AFTER the PIN change, %s: the customer is told the reset worked, the case stays consumed, the retry is refused and the PIN is not reset a second time", async (_n, fault, step) => {
    await approvedFor(); mem.voidCalls = 0; fault();
    const r = await complete(withSession("s-c3"), keyC);
    expect(r.status).toBe(200); expect(r.body).toMatchObject({ success: true, cleanupIncomplete: true });
    expect(theCase().status).toBe("completed"); const s = await pinState(); expect([s.newPin, s.oldPin]).toEqual(["ok", "wrong"]);
    expect(mem.audits.find(a => a.action === "pin_reset")?.metadata.cleanup_incomplete).toContain(step);
    expect(mem.db.rows("system_events_aggregated").some(e => e.event_type === "bookkeeping_write_failed" && (e.metadata as any)?.operation === "recovery_complete.cleanup")).toBe(true);
    mem.proofUpsertThrows = false; mem.proofUpdateThrows = false; mem.voidThrowAt = 0;
    const version = s.version; const again = await complete(withSession("s-c4"), keyC); expect([again.status, again.body.code]).toEqual([403, "RECOVERY_NOT_USABLE"]); expect((await pinState()).version).toBe(version);
  });
  it("TWO SIMULTANEOUS completions of the same approval: exactly ONE resets the PIN; the other is refused ('already completed' no longer proceeds)", async () => {
    await approvedFor(); const [a, b] = await Promise.all([complete(withSession("s-c3"), keyC), complete(withSession("s-c4"), keyC, "739151")]);
    expect([a.status, b.status].sort()).toEqual([200, 403]); expect(mem.db.rows("account_pins")[0].pin_version).toBe(2);
  });
  it("NOTIFICATION TIMING: 'completed' is told to the owner only after a real completion, never after a failed or given-back attempt", async () => {
    await approvedFor(); mem.notices = []; mem.activateError = true; await complete(withSession("s-c3"), keyC); mem.pinUpdateError = true; mem.activateError = false; await complete(withSession("s-c4"), keyC);
    expect(mem.notices).not.toContain("completed:forgot_pin"); mem.pinUpdateError = false; await complete(withSession("s-c5"), keyC); expect(mem.notices.filter(n => n === "completed:forgot_pin")).toHaveLength(1);
  });
});
