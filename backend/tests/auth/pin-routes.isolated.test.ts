import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest";
import { pinResetSafeguard } from "../../src/lib/recoveryPolicy";
// The temporary review-only safeguard (FG-37) is switched OFF here so the retained self-service logic keeps being tested. Its live behaviour is tested in pin-takeover-chain ("TEMPORARY SAFEGUARD").
beforeEach(() => { pinResetSafeguard.reviewOnly = false; });
import { verifiedUnderPolicy } from "../helpers/recoveryEvidence";
import express from "express";
import type { Server } from "http";
import type { AddressInfo } from "net";
import { MemDb, fakeToken } from "../helpers/memDb";

// ACCOUNT-LEVEL SERVER-SIDE PIN: the real /auth/pin/* routes, the real fail-closed gate (requirePinVerified), the real scrypt verifier and the real lockout, against an in-memory
// database that behaves like account_pins / auth_session_proofs. SIMULATED: no hosted project, no phone. What it cannot show: real network behaviour, real device keys, SMS.
process.env.OTP_MOCK_MODE = "true"; process.env.APP_ENV = "development"; process.env.NODE_ENV = "test";
process.env.PIN_PEPPER_V1 = "ab".repeat(32); process.env.PIN_PEPPER_CURRENT = "1"; process.env.PIN_SCRYPT_LOG2N = "14";

const h = vi.hoisted(() => ({ events: [] as { eventType: string }[], audits: [] as { action: string; metadata?: Record<string, unknown> }[], device: { device_id: "dev-1", activated_at: "2026-01-01T00:00:00.000Z" } as { device_id: string; activated_at: string } | null }));
const mem = vi.hoisted(() => ({ db: null as unknown as import("../helpers/memDb").MemDb }));

vi.mock("../../src/lib/supabase", async () => {
  const { MemDb } = await import("../helpers/memDb");
  mem.db = new MemDb(); mem.db.unique.account_pins = [["user_id"]];
  return { supabase: { from: (t: string) => mem.db.from(t), rpc: async (fn: string, a: Record<string, unknown>) => {
      // stands in for the recovery functions of migration 20261108130000 (their real behaviour is verified against the database separately)
      const cases = mem.db.rows("account_recovery_cases");
      if (fn === "open_account_recovery_case") {
        const ex = cases.find(c => c.user_id === a.p_user_id && c.kind === a.p_kind && (c.status === "pending" || c.status === "approved"));
        if (ex) return { data: { outcome: "existing", case_id: ex.id, status: ex.status }, error: null };
        if (cases.some(c => c.user_id === a.p_user_id && c.status === "rejected" && Date.now() - new Date(String(c.decided_at)).getTime() < 86_400_000)) return { data: { outcome: "recently_rejected" }, error: null };
        const row = { id: crypto.randomUUID(), user_id: a.p_user_id, kind: a.p_kind, status: "pending", device_id: a.p_device_id, session_id: a.p_session_id, device_established_in_session: a.p_established };
        cases.push(row); return { data: { outcome: "opened", case_id: row.id, status: "pending" }, error: null };
      }
      if (fn === "complete_account_recovery_case") {
        const c = cases.find(x => x.id === a.p_case_id && x.user_id === a.p_user_id);
        if (!c) return { data: { outcome: "not_found" }, error: null };
        if (c.status === "completed") return { data: { outcome: "already_completed" }, error: null };
        if (c.status !== "approved") return { data: { outcome: "not_approved" }, error: null };
        if (new Date(String(c.approval_valid_until)).getTime() < Date.now()) { c.status = "expired"; return { data: { outcome: "expired" }, error: null }; }
        if (c.device_id !== a.p_device_id) return { data: { outcome: "wrong_device" }, error: null };
        c.status = "completed"; return { data: { outcome: "completed" }, error: null };
      }
      return { data: null, error: null };
    }, auth: { admin: {} } }, createAuthClient: () => ({}) };
});
vi.mock("../../src/middleware/auth", () => ({ authMiddleware: (req: { headers: Record<string, string>; userId?: string }, _r: unknown, next: () => void) => { req.userId = req.headers["x-user"] ?? "u1"; next(); } }));
vi.mock("../../src/middleware/requireBoundDevice", () => ({ requireBoundDevice: (_q: unknown, res: { status: (n: number) => { json: (b: unknown) => void } }, next: () => void) => (h.device ? next() : res.status(403).json({ code: "DEVICE_NOT_BOUND" })) }));
vi.mock("../../src/middleware/requireDeviceSignature", () => ({ requireDeviceSignature: (_q: unknown, _r: unknown, next: () => void) => next() }));
vi.mock("../../src/lib/deviceBinding", async (orig) => ({ ...(await orig<typeof import("../../src/lib/deviceBinding")>()), getBoundDevice: async () => h.device }));
vi.mock("../../src/lib/events", () => ({ emitEvent: async (e: { eventType: string }) => { h.events.push(e); } }));
vi.mock("../../src/lib/compliance", () => ({ writeAuditLog: async (a: { action: string }) => { h.audits.push(a); }, recordConsents: async () => undefined }));

import authPin from "../../src/routes/authPin";
import { requirePinVerified } from "../../src/middleware/requirePinVerified";
import { recordOtpProof, createAccountPin, markPinVerified } from "../../src/lib/pinService";
import { __resetAttemptGuardMemory } from "../../src/lib/attemptGuard";
import { wasDeviceEstablishedInSession, DEVICE_ESTABLISHED_TOLERANCE_MS } from "../../src/lib/accountRecovery";

let server: Server; let base = "";
beforeAll(async () => {
  const app = express(); app.use(express.json());
  app.use("/auth/pin", authPin);
  app.post("/money", (q, r, n) => { (q as { userId?: string }).userId = q.headers["x-user"] as string ?? "u1"; n(); }, requirePinVerified, (_q, r) => { r.json({ moved: true }); });   // stands in for the 8 money routes
  await new Promise<void>(r => { server = app.listen(0, "127.0.0.1", () => r()); }); base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>(r => server.close(() => r())));
beforeEach(() => {
  mem.db.reset(); h.events = []; h.audits = []; h.device = { device_id: "dev-1", activated_at: "2026-01-01T00:00:00.000Z" }; __resetAttemptGuardMemory();
  process.env.PIN_PEPPER_V1 = "ab".repeat(32); process.env.PIN_PEPPER_CURRENT = "1";
  mem.db.rows("profiles").push({ user_id: "u1", pin_set: true });
});
const S1 = "sess-1", S2 = "sess-2";
const call = async (path: string, body: unknown, sid = S1, user = "u1") => {
  const r = await fetch(base + path, { method: "POST", headers: { "content-type": "application/json", "x-user": user, authorization: `Bearer ${fakeToken(sid)}` }, body: JSON.stringify(body) });
  return { status: r.status, retry: r.headers.get("retry-after"), body: await r.json().catch(() => ({})) as Record<string, unknown> };
};
const money = (sid = S1, user = "u1") => call("/money", {}, sid, user);
/** The recovery case is approved for the phone that asked (stands in for the staff decision). */
const approveRecovery = () => { const c = mem.db.rows("account_recovery_cases")[0]; Object.assign(c, { status: "approved", approval_valid_until: new Date(Date.now() + 3_600_000).toISOString() }); verifiedUnderPolicy(c, "dev-1"); };
/** This phone has had the customer's Login PIN proven on it before (what makes it "theirs" for a code-confirmed reset). */
const provenBefore = async () => { await recordOtpProof("sess-earlier", "u1"); await markPinVerified("sess-earlier", "u1", 1); };
const enrol = async (pin = "1234") => { await createAccountPin("u1", pin); };

describe("the gate fails closed (every money route is chained to it)", () => {
  it("an account with NO server-side PIN cannot move money (no pass-through)", async () => {
    await recordOtpProof(S1, "u1");
    const r = await money(); expect([r.status, r.body.code]).toEqual([403, "PIN_ENROLMENT_REQUIRED"]);
  });
  it("a PIN exists but was not verified in this session -> refused", async () => {
    await enrol(); await recordOtpProof(S1, "u1");
    const r = await money(); expect([r.status, r.body.code]).toEqual([403, "PIN_VERIFICATION_REQUIRED"]);
  });
  it("verified in this session -> allowed; a different session of the same customer is still refused (bound to the exact session)", async () => {
    await enrol(); await recordOtpProof(S1, "u1"); await recordOtpProof(S2, "u1");
    expect((await call("/auth/pin/verify", { pin: "1234" }, S1)).status).toBe(200);
    expect((await money(S1)).body.moved).toBe(true);
    expect((await money(S2)).body.code).toBe("PIN_VERIFICATION_REQUIRED");
  });
  it("another customer cannot ride on someone else's verified session id", async () => {
    await enrol(); await recordOtpProof(S1, "u1"); await call("/auth/pin/verify", { pin: "1234" }, S1);
    await createAccountPin("u2", "5678");
    const r = await money(S1, "u2"); expect(r.body.code).toBe("PIN_VERIFICATION_REQUIRED");
  });
  it("verification is tied to the bound device: if the bound device changes, the session must verify again", async () => {
    await enrol(); await recordOtpProof(S1, "u1"); await call("/auth/pin/verify", { pin: "1234" }, S1);
    expect((await money()).status).toBe(200);
    h.device = { device_id: "dev-2", activated_at: "2026-01-01T00:00:00.000Z" };
    expect((await money()).body.code).toBe("PIN_VERIFICATION_REQUIRED");
  });
  it("no pepper configured -> 503 (never a silent pass), for the gate and the routes", async () => {
    await enrol(); await recordOtpProof(S1, "u1"); await call("/auth/pin/verify", { pin: "1234" }, S1);
    delete process.env.PIN_PEPPER_V1;
    expect((await money()).status).toBe(503);
    expect((await call("/auth/pin/enroll", { pin: "1234" })).status).toBe(503);
  });
});

describe("legacy migration (controlled)", () => {
  it("FG-34: an older account with no server PIN is NOT enrolled from a device alone; after an approved recovery it is enrolled once and never overwritten", async () => {
    await recordOtpProof(S1, "u1");
    const first = await call("/auth/pin/enroll", { pin: "2468" }); expect([first.status, first.body.code]).toEqual([403, "RECOVERY_PENDING"]);
    expect((await money()).body.code).toBe("PIN_ENROLMENT_REQUIRED");
    approveRecovery();
    expect((await call("/auth/pin/enroll", { pin: "2468" })).status).toBe(200);
    expect(h.audits.map(a => a.action)).toContain("pin_enrolled_after_recovery");
    expect((await money()).body.moved).toBe(true);
    const again = await call("/auth/pin/enroll", { pin: "9999" }); expect([again.status, again.body.code]).toEqual([409, "PIN_ALREADY_ENROLLED"]);
    expect((await call("/auth/pin/verify", { pin: "2468" }, S1)).status).toBe(200);          // still the original PIN
    expect((await call("/auth/pin/verify", { pin: "9999" }, S1)).status).toBe(401);
  });
  it("refused when onboarding was never completed (no silent enrolment of an unfinished account)", async () => {
    mem.db.rows("profiles")[0].pin_set = false;
    const r = await call("/auth/pin/enroll", { pin: "2468" }); expect([r.status, r.body.code]).toEqual([409, "ONBOARDING_INCOMPLETE"]);
  });
  it("refused without a bound device", async () => { h.device = null; expect((await call("/auth/pin/enroll", { pin: "2468" })).status).toBe(403); });
  it("a customer on a new phone with no server PIN yet is told to enrol, not waved through", async () => {
    await recordOtpProof(S1, "u1");
    const r = await call("/auth/pin/verify", { pin: "2468" }); expect([r.status, r.body.code]).toEqual([409, "PIN_ENROLMENT_REQUIRED"]);
  });
});

describe("one account, one PIN, across devices", () => {
  it("the same PIN works in any session (new phone: number, code, existing PIN)", async () => {
    await enrol("1234"); await recordOtpProof(S1, "u1"); await recordOtpProof(S2, "u1");
    expect((await call("/auth/pin/verify", { pin: "1234" }, S1)).status).toBe(200);
    expect((await call("/auth/pin/verify", { pin: "1234" }, S2)).status).toBe(200);
  });
  it("a PIN changed on one device becomes the PIN everywhere, and the other session must verify again", async () => {
    await enrol("1234"); await recordOtpProof(S1, "u1"); await recordOtpProof(S2, "u1");
    await call("/auth/pin/verify", { pin: "1234" }, S1); await call("/auth/pin/verify", { pin: "1234" }, S2);
    const c = await call("/auth/pin/change", { currentPin: "1234", newPin: "482915" }, S1); expect(c.status).toBe(200); expect(c.body.pinVersion).toBe(2);
    expect((await money(S1)).body.moved).toBe(true);                                         // the session that changed it stays verified
    expect(mem.db.rows("auth_session_proofs").find(p => p.session_id === S2)!.pin_verified_at).toBeNull();   // explicitly cleared, not only out-of-date by version
    expect((await money(S2)).body.code).toBe("PIN_VERIFICATION_REQUIRED");                  // the other session is cut off
    expect((await call("/auth/pin/verify", { pin: "1234" }, S2)).status).toBe(401);           // old PIN is dead
    expect((await call("/auth/pin/verify", { pin: "482915" }, S2)).status).toBe(200);
    expect(h.audits.map(a => a.action)).toContain("pin_changed"); expect(h.events.map(e => e.eventType)).toContain("pin_changed");
  });
  it("change needs the CURRENT PIN and a different new PIN", async () => {
    await enrol("1234");
    expect((await call("/auth/pin/change", { currentPin: "0000", newPin: "482915" })).status).toBe(401);
    expect((await call("/auth/pin/change", { currentPin: "1234", newPin: "1234" })).body.code).toBe("PIN_FORMAT_NEW");                 // a NEW Login PIN is always 6 digits, even if it equals the old 4-digit one
    expect((await call("/auth/pin/change", { currentPin: "1234", newPin: "43" })).body.code).toBe("PIN_FORMAT_NEW");
  });
});

describe("lockout: atomic, per account, shared across sessions and devices", () => {
  it("5 wrong PINs lock the account; the CORRECT PIN is then refused with a retry time; the customer is notified once", async () => {
    await enrol(); await recordOtpProof(S1, "u1");
    for (let i = 0; i < 4; i++) expect((await call("/auth/pin/verify", { pin: "0000" })).status).toBe(401);
    const fifth = await call("/auth/pin/verify", { pin: "0000" }); expect([fifth.status, fifth.body.code]).toEqual([429, "PIN_LOCKED"]); expect(Number(fifth.retry)).toBeGreaterThan(0);
    const right = await call("/auth/pin/verify", { pin: "1234" }); expect(right.status).toBe(429);
    expect(h.events.filter(e => e.eventType === "pin_locked")).toHaveLength(1); expect(h.audits.filter(a => a.action === "pin_locked")).toHaveLength(1);
  });
  it("a NEW code-authenticated session (new OTP, even a new device) does not reset the counter", async () => {
    await enrol(); await recordOtpProof(S1, "u1");
    for (let i = 0; i < 5; i++) await call("/auth/pin/verify", { pin: "0000" });
    await recordOtpProof(S2, "u1");                                                          // sign in again with a fresh code
    expect((await call("/auth/pin/verify", { pin: "1234" }, S2)).status).toBe(429);
  });
  it("guesses on different sessions add up against the same account", async () => {
    await enrol(); await recordOtpProof(S1, "u1"); await recordOtpProof(S2, "u1");
    await call("/auth/pin/verify", { pin: "0000" }, S1); await call("/auth/pin/verify", { pin: "0001" }, S2); await call("/auth/pin/verify", { pin: "0002" }, S1); await call("/auth/pin/verify", { pin: "0003" }, S2);
    expect((await call("/auth/pin/verify", { pin: "0004" }, S1)).status).toBe(429);
  });
  it("a correct PIN clears the count (4 wrong, 1 right, 4 wrong is not locked)", async () => {
    await enrol(); await recordOtpProof(S1, "u1");
    for (let i = 0; i < 4; i++) await call("/auth/pin/verify", { pin: "0000" });
    expect((await call("/auth/pin/verify", { pin: "1234" })).status).toBe(200);
    for (let i = 0; i < 4; i++) expect((await call("/auth/pin/verify", { pin: "0000" })).status).toBe(401);
  });
  it("one customer's lock does not affect another", async () => {
    await enrol(); await createAccountPin("u2", "5678"); await recordOtpProof(S1, "u1"); await recordOtpProof("sess-u2", "u2");
    for (let i = 0; i < 5; i++) await call("/auth/pin/verify", { pin: "0000" });
    expect((await call("/auth/pin/verify", { pin: "5678" }, "sess-u2", "u2")).status).toBe(200);
  });
  it("a locked account can still recover by itself on its own phone: a fresh phone code allows a reset, which also clears the lock", async () => {
    await enrol(); await provenBefore(); await recordOtpProof(S1, "u1");
    for (let i = 0; i < 5; i++) await call("/auth/pin/verify", { pin: "0000" });
    expect((await call("/auth/pin/verify", { pin: "1234" })).status).toBe(429);
    await recordOtpProof(S2, "u1");
    expect((await call("/auth/pin/reset", { newPin: "739150" }, S2)).status).toBe(200);
    expect((await call("/auth/pin/verify", { pin: "739150" }, S2)).status).toBe(200);
  });
});

describe("forgotten PIN (reset) needs a fresh phone code on this session", () => {
  it("refused without one, and refused when the code is older than 10 minutes", async () => {
    await enrol();
    expect((await call("/auth/pin/reset", { newPin: "739150" })).body.code).toBe("FRESH_OTP_REQUIRED");
    await recordOtpProof(S1, "u1"); mem.db.rows("auth_session_proofs")[0].otp_verified_at = new Date(Date.now() - 11 * 60_000).toISOString();
    expect((await call("/auth/pin/reset", { newPin: "739150" })).body.code).toBe("FRESH_OTP_REQUIRED");
  });
  it("with a fresh code it replaces the PIN, ends every other session's verification and alerts the owner", async () => {
    await enrol(); await recordOtpProof(S1, "u1"); await recordOtpProof(S2, "u1"); await call("/auth/pin/verify", { pin: "1234" }, S2);
    const r = await call("/auth/pin/reset", { newPin: "739150" }, S1); expect(r.status).toBe(200); expect(r.body.pinVersion).toBe(2);
    expect((await money(S2)).body.code).toBe("PIN_VERIFICATION_REQUIRED"); expect((await money(S1)).body.moved).toBe(true);
    expect(h.audits.map(a => a.action)).toContain("pin_reset"); expect(h.events.map(e => e.eventType)).toContain("pin_changed");
  });
  it("a legacy account with no server PIN goes through the recovery review; a phone code alone does not set a PIN", async () => {
    await recordOtpProof(S1, "u1");
    expect((await call("/auth/pin/reset", { newPin: "739150" })).body.code).toBe("RECOVERY_PENDING");
    approveRecovery();
    expect((await call("/auth/pin/reset", { newPin: "739150" })).status).toBe(200);
    expect((await call("/auth/pin/verify", { pin: "739150" })).status).toBe(200);
  });
});

describe("forgotten PIN on a device created by THIS phone code needs approval (no OTP-only takeover)", () => {
  const establish = () => { h.device = { device_id: "dev-1", activated_at: new Date().toISOString() }; };           // the bound device was created/replaced by this sign-in
  const approve = (valid = true) => { const c = mem.db.rows("account_recovery_cases")[0]; c.status = "approved"; c.approval_valid_until = new Date(Date.now() + (valid ? 3600_000 : -1000)).toISOString(); verifiedUnderPolicy(c, String(c.device_id ?? "dev-1")); return c; };
  it("OTP alone does NOT reset the PIN: the answer is 202 RECOVERY_PENDING, a case is opened, the old PIN still works and the new one does not", async () => {
    await enrol("1234"); establish(); await recordOtpProof(S1, "u1");
    const r = await call("/auth/pin/reset", { newPin: "739150" }); expect([r.status, r.body.code]).toEqual([202, "RECOVERY_PENDING"]);
    expect(mem.db.rows("account_recovery_cases")).toHaveLength(1); expect(mem.db.rows("account_recovery_cases")[0]).toMatchObject({ user_id: "u1", kind: "forgot_pin", status: "pending", device_established_in_session: true });
    expect((await call("/auth/pin/verify", { pin: "1234" })).status).toBe(200); expect((await call("/auth/pin/verify", { pin: "739150" })).status).toBe(401);
    expect(h.audits.map(a => a.action)).not.toContain("pin_reset"); expect(h.events.map(e => e.eventType)).not.toContain("pin_changed");
  });
  it("asking again does not open a second case (idempotent) and still changes nothing", async () => {
    await enrol("1234"); establish(); await recordOtpProof(S1, "u1");
    const a = await call("/auth/pin/reset", { newPin: "739150" }), b = await call("/auth/pin/reset", { newPin: "814273" });
    expect(b.body.caseId).toBe(a.body.caseId); expect(mem.db.rows("account_recovery_cases")).toHaveLength(1); expect((await call("/auth/pin/verify", { pin: "1234" })).status).toBe(200);
  });
  it("the same applies to an account that has no server PIN yet (legacy): no OTP-only fallback", async () => {
    establish(); await recordOtpProof(S1, "u1");
    expect((await call("/auth/pin/reset", { newPin: "739150" })).body.code).toBe("RECOVERY_PENDING"); expect(mem.db.rows("account_pins")).toHaveLength(0);
  });
  it("once a reviewer has approved, the reset works exactly ONCE, on the requesting device, and ends other sessions; the approval cannot be reused", async () => {
    await enrol("1234"); establish(); await recordOtpProof(S1, "u1"); await recordOtpProof(S2, "u1");
    await call("/auth/pin/reset", { newPin: "739150" }); approve();
    const ok = await call("/auth/pin/reset", { newPin: "739150" }); expect([ok.status, ok.body.success]).toEqual([200, true]); expect(ok.body.pinVersion).toBe(2);
    expect(mem.db.rows("account_recovery_cases")[0].status).toBe("completed");
    expect((await call("/auth/pin/verify", { pin: "739150" })).status).toBe(200); expect((await call("/auth/pin/verify", { pin: "1234" })).status).toBe(401);
    expect(h.audits.map(a => a.action)).toContain("pin_reset"); expect((h.audits.find(a => a.action === "pin_reset")!.metadata as { recoveryCaseId?: string }).recoveryCaseId).toBe(mem.db.rows("account_recovery_cases")[0].id);
    const again = await call("/auth/pin/reset", { newPin: "926381" }); expect(again.body.code).toBe("RECOVERY_PENDING");                 // a NEW case, not the old approval
    expect((await call("/auth/pin/verify", { pin: "739150" })).status).toBe(200);
  });
  it("an approval is refused when it has expired, or when the request comes from a different device", async () => {
    await enrol("1234"); establish(); await recordOtpProof(S1, "u1"); await call("/auth/pin/reset", { newPin: "739150" });
    approve(false); const late = await call("/auth/pin/reset", { newPin: "739150" }); expect(late.body.code).toBe("RECOVERY_PENDING");       // lapsed approval -> a new pending case, no reset
    expect((await call("/auth/pin/verify", { pin: "1234" })).status).toBe(200);
    mem.db.reset(); mem.db.rows("profiles").push({ user_id: "u1", pin_set: true }); await enrol("1234"); await recordOtpProof(S1, "u1");
    establish(); await call("/auth/pin/reset", { newPin: "739150" }); approve(); verifiedUnderPolicy(mem.db.rows("account_recovery_cases")[0], "some-other-device");
    const wrong = await call("/auth/pin/reset", { newPin: "739150" }); expect([wrong.status, wrong.body.code]).toEqual([403, "RECOVERY_NOT_USABLE"]); expect(wrong.body.reason).toBe("wrong_device");
    expect((await call("/auth/pin/verify", { pin: "1234" })).status).toBe(200);
  });
  it("a rejected request cannot be resubmitted straight away", async () => {
    await enrol("1234"); establish(); await recordOtpProof(S1, "u1"); await call("/auth/pin/reset", { newPin: "739150" });
    const c = mem.db.rows("account_recovery_cases")[0]; c.status = "rejected"; c.decided_at = new Date().toISOString();
    const r = await call("/auth/pin/reset", { newPin: "739150" }); expect([r.status, r.body.code]).toEqual([403, "RECOVERY_REJECTED"]);
  });
  it("a phone on which the PIN has been proven before keeps the normal code-confirmed reset", async () => {
    await enrol("1234"); await provenBefore(); await recordOtpProof(S1, "u1");
    expect((await call("/auth/pin/reset", { newPin: "739150" })).status).toBe(200); expect(mem.db.rows("account_recovery_cases")).toHaveLength(0);
  });
  it("FG-36: an OLD binding on which the PIN was never proven is not trusted (a second code on a new phone)", async () => {
    await enrol("1234"); await recordOtpProof(S1, "u1");                                                                   // the test device was activated long before this session
    expect((await call("/auth/pin/reset", { newPin: "739150" })).body.code).toBe("RECOVERY_PENDING");
    expect((await call("/auth/pin/verify", { pin: "1234" })).status).toBe(200);
  });
  it("an unrecognisable device age fails closed (treated as new), and the boundary of the tolerance is exact", () => {
    const now = Date.now(), iso = (t: number) => new Date(t).toISOString();
    expect(wasDeviceEstablishedInSession(null, iso(now))).toBe(true); expect(wasDeviceEstablishedInSession(iso(now), null)).toBe(true); expect(wasDeviceEstablishedInSession("not a date", iso(now))).toBe(true);
    expect(wasDeviceEstablishedInSession(iso(now), iso(now))).toBe(true);                                                   // bound by this sign-in
    expect(wasDeviceEstablishedInSession(iso(now - DEVICE_ESTABLISHED_TOLERANCE_MS), iso(now))).toBe(true);                // just inside the tolerance (bound a moment before the proof row)
    expect(wasDeviceEstablishedInSession(iso(now - DEVICE_ESTABLISHED_TOLERANCE_MS - 1), iso(now))).toBe(false);           // clearly earlier -> established before
    expect(wasDeviceEstablishedInSession(iso(now - 30 * 86_400_000), iso(now))).toBe(false);
  });
});

describe("PIN secrecy", () => {
  it("no PIN reaches a response, the console or the stored record", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => undefined); const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    await recordOtpProof(S1, "u1");
    const outs = [await call("/auth/pin/enroll", { pin: "8642" }), await call("/auth/pin/verify", { pin: "8641" }), await call("/auth/pin/change", { currentPin: "8642", newPin: "864315" })];
    for (const o of outs) expect(JSON.stringify(o.body)).not.toMatch(/864[123]/);
    for (const c of [...err.mock.calls, ...log.mock.calls]) expect(JSON.stringify(c)).not.toMatch(/864[123]/);
    expect(JSON.stringify(mem.db.rows("account_pins"))).not.toMatch(/864[123]/);
    err.mockRestore(); log.mockRestore();
  });
  it("a malformed PIN is rejected before any lookup and does not count against the account", async () => {
    await enrol(); await recordOtpProof(S1, "u1");
    for (let i = 0; i < 8; i++) expect((await call("/auth/pin/verify", { pin: "12" })).body.code).toBe("PIN_FORMAT");
    expect((await call("/auth/pin/verify", { pin: "1234" })).status).toBe(200);
  });
  it("markPinVerified for a session that has no proof row creates one (set-pin during onboarding)", async () => {
    await createAccountPin("u1", "1234"); await markPinVerified(S1, "u1", 1);
    expect((await money()).body.moved).toBe(true);
  });
});

// Source guard: the eight money routes are chained session -> device -> server-verified PIN -> device signature. (The live request-signing test pins the route list; this runs everywhere.)
import fs from "node:fs";
import path from "node:path";
describe("every money route is behind the server-verified PIN", () => {
  const read = (p: string) => fs.readFileSync(path.join(__dirname, "..", "..", "src", "routes", p), "utf8");
  const routes: [string, RegExp][] = [
    ["wallet.ts", /router\.post\("\/(deposit|transfer|withdraw)",[^\n]*requireBoundDevice, requirePinVerified, requireDeviceSignature/g],
    ["utilities.ts", /router\.post\("\/(airtime|data|bill)",[^\n]*requireBoundDevice, requirePinVerified, requireDeviceSignature/g],
    ["groups.ts", /router\.post\("\/(contribute|:groupId\/emergency-fund\/repay)",[^\n]*requireBoundDevice, requirePinVerified, requireDeviceSignature/g],
  ];
  it.each(routes)("%s", (file, re) => { expect((read(file).match(re) ?? []).length).toBe(file === "groups.ts" ? 2 : file === "utilities.ts" ? 3 : 3); });
  it("creating a scheduled airtime payment (a future debit run by the system) needs the same gates as paying now", () => {
    expect(read("utilities.ts")).toMatch(/router\.post\("\/airtime\/schedule",[^\n]*requireBoundDevice, requirePinVerified, requireDeviceSignature/);
  });
  it("no money route is left with the device gate but without the PIN gate", () => {
    for (const f of ["wallet.ts", "utilities.ts", "groups.ts"]) expect(read(f)).not.toMatch(/requireBoundDevice, requireDeviceSignature/);
  });
});

// ── Two-PIN phase: the Login PIN is 6 digits; a legacy 4-digit PIN keeps working until its owner upgrades (nothing is ever reinterpreted) ─────────────────────────────────────────────
describe("Login PIN: 6 digits for new PINs, legacy 4-digit PINs keep working and can be upgraded safely", () => {
  it("a legacy 4-digit account verifies with its 4-digit PIN, is told to upgrade, and is NOT locked out or changed", async () => {
    await enrol("1234"); await recordOtpProof(S1, "u1");
    const r = await call("/auth/pin/verify", { pin: "1234" }); expect([r.status, r.body.pinLength, r.body.upgradeRequired]).toEqual([200, 4, true]);
    expect(mem.db.rows("account_pins")[0].pin_length).toBe(4);
  });
  it("a 6-digit PIN is never matched against a legacy 4-digit record, nor a 4-digit PIN against a 6-digit record (length is exact, no prefix/suffix reading)", async () => {
    await enrol("1234"); await recordOtpProof(S1, "u1");
    expect((await call("/auth/pin/verify", { pin: "123400" })).status).toBe(401);
    expect((await call("/auth/pin/verify", { pin: "001234" })).status).toBe(401);
    mem.db.reset(); mem.db.rows("profiles").push({ user_id: "u1", pin_set: true });
    await enrol("482915"); await recordOtpProof(S1, "u1");
    expect((await call("/auth/pin/verify", { pin: "4829" })).status).toBe(401);
    expect((await call("/auth/pin/verify", { pin: "1529" })).status).toBe(401);
    const ok = await call("/auth/pin/verify", { pin: "482915" }); expect([ok.status, ok.body.pinLength, ok.body.upgradeRequired]).toEqual([200, 6, false]);
  });
  it("upgrade needs the CURRENT PIN, then stores the new 6-digit PIN; the old PIN stops working, other sessions must verify again, nothing is derived from the old PIN", async () => {
    await enrol("1234"); await recordOtpProof(S1, "u1"); await recordOtpProof(S2, "u1");
    await call("/auth/pin/verify", { pin: "1234" }, S1); await call("/auth/pin/verify", { pin: "1234" }, S2);
    expect((await call("/auth/pin/upgrade", { currentPin: "0000", newPin: "482915" })).status).toBe(401);                         // wrong current PIN: nothing changes
    expect(mem.db.rows("account_pins")[0].pin_length).toBe(4);
    const up = await call("/auth/pin/upgrade", { currentPin: "1234", newPin: "482915" }, S1); expect([up.status, up.body.pinLength, up.body.pinVersion]).toEqual([200, 6, 2]);
    expect(mem.db.rows("account_pins")[0].pin_length).toBe(6);
    expect((await call("/auth/pin/verify", { pin: "1234" }, S2)).status).toBe(401);                                              // the legacy PIN is dead
    expect((await call("/auth/pin/verify", { pin: "482915" }, S2)).status).toBe(200);
    expect(h.audits.map(a => a.action)).toContain("login_pin_upgraded");
    expect(JSON.stringify(h.audits)).not.toMatch(/1234|482915/);                                                                   // no PIN in audit records
  });
  it("upgrade refuses a weak or 4-digit new PIN, and refuses an account that is already 6 digits", async () => {
    await enrol("1234"); await recordOtpProof(S1, "u1");
    for (const bad of ["123456", "111111", "9876", "12ab56"]) expect((await call("/auth/pin/upgrade", { currentPin: "1234", newPin: bad })).body.code).toBe("PIN_FORMAT_NEW");
    expect((await call("/auth/pin/upgrade", { currentPin: "1234", newPin: "482915" })).status).toBe(200);
    const again = await call("/auth/pin/upgrade", { currentPin: "482915", newPin: "739150" }); expect([again.status, again.body.code]).toEqual([409, "PIN_ALREADY_SIX_DIGITS"]);
  });
  it("upgrade shares the Login PIN lockout: five wrong current PINs lock it (no way to guess the old PIN through the upgrade route)", async () => {
    await enrol("1234"); await recordOtpProof(S1, "u1");
    for (let i = 0; i < 4; i++) expect((await call("/auth/pin/upgrade", { currentPin: "0000", newPin: "482915" })).status).toBe(401);
    const fifth = await call("/auth/pin/upgrade", { currentPin: "0000", newPin: "482915" }); expect([fifth.status, fifth.body.code]).toEqual([429, "PIN_LOCKED"]);
    expect((await call("/auth/pin/upgrade", { currentPin: "1234", newPin: "482915" })).status).toBe(429);
  });
  it("a legacy 4-digit PIN enrolled after an approved recovery is offered the upgrade; a fresh 6-digit PIN records length 6", async () => {
    await recordOtpProof(S1, "u1"); await call("/auth/pin/enroll", { pin: "2468" }); approveRecovery();
    const r = await call("/auth/pin/enroll", { pin: "2468" }); expect([r.status, r.body.pinLength, r.body.upgradeRequired]).toEqual([200, 4, true]);
    mem.db.reset(); mem.db.rows("profiles").push({ user_id: "u1", pin_set: true });
    await recordOtpProof(S1, "u1"); await call("/auth/pin/enroll", { pin: "482915" }); approveRecovery();
    const r6 = await call("/auth/pin/enroll", { pin: "482915" }); expect([r6.status, r6.body.pinLength, r6.body.upgradeRequired]).toEqual([200, 6, false]);
  });
  it("a forgotten-PIN reset and a PIN change both require a 6-digit new PIN", async () => {
    await enrol("1234"); await recordOtpProof(S1, "u1");
    expect((await call("/auth/pin/reset", { newPin: "7777" })).body.code).toBe("PIN_FORMAT_NEW");
    expect((await call("/auth/pin/change", { currentPin: "1234", newPin: "7777" })).body.code).toBe("PIN_FORMAT_NEW");
  });
});
