import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest";
import express from "express";
import crypto from "node:crypto";
import type { Server } from "http";
import type { AddressInfo } from "net";

// SYNTHETIC end-to-end lost-phone recovery: the REAL customer router, staff router, policy, email rules and the app's device-signing code, sharing one in-memory database.
// SIMULATED: the database functions (a small stand-in of their rules; the SQL is NOT executed), Supabase Auth, SMS (mock code), the email itself (read from the staff screen's draft) and audit storage.
process.env.OTP_MOCK_MODE = "true"; process.env.APP_ENV = "development"; process.env.NODE_ENV = "test"; process.env.SUPABASE_SERVICE_ROLE_KEY ??= "test-only-challenge-secret";
const h = vi.hoisted(() => ({ db: null as unknown as import("../helpers/memDb").MemDb, user: null as any, audit: "recorded", phoneChanges: [] as any[], during: async () => {}, events: [] as string[] }));
vi.mock("../../src/lib/supabase", async () => {
  const { MemDb } = await import("../helpers/memDb"); h.db = new MemDb();
  const kase = () => h.db.rows("account_recovery_cases")[0] as any;
  const rpc = async (fn: string, a: any) => {
    const ok = (data: unknown) => ({ data, error: null });
    if (fn === "open_lost_number_request") {
      if (kase()) return ok({ outcome: "existing", case_id: "case-1" });
      h.db.rows("account_recovery_cases").push({ id: "case-1", user_id: a.p_user_id, kind: "lost_number", status: "pending", device_id: null, opened_by_admin: null, replacement_phone: a.p_replacement, opened_at: new Date(Date.now() - 5000).toISOString(), approvals: [], required_approvals: 2, checks: {} });
      return ok({ outcome: "opened", case_id: "case-1" });
    }
    if (fn === "decide_account_recovery_case") {
      const c = kase();
      if (c.status !== "pending") return ok({ outcome: "not_pending" });
      if (c.approvals.some((x: any) => x.reviewer === a.p_reviewer)) return ok({ outcome: "duplicate_review" });
      c.approvals.push({ reviewer: a.p_reviewer }); c.checks = { ...c.checks, ...a.p_checks };
      if (c.approvals.length < c.required_approvals) return ok({ outcome: "approved_partial" });
      c.status = "approved"; c.approval_valid_until = new Date(Date.now() + 86_400_000).toISOString(); return ok({ outcome: "approved" });
    }
    if (fn === "begin_lost_number_completion") return ok({ outcome: kase().status === "completed" ? "already_completed" : kase().status === "approved" ? "ready" : "not_approved" });
    if (fn === "finish_lost_number_completion") { if (kase().status !== "approved") return ok({ outcome: "not_completing" }); kase().status = "completed"; return ok({ outcome: "completed" }); }
    return ok(null);
  };
  const supabase = { from: (t: string) => h.db.from(t), rpc, auth: { admin: { getUserById: async () => ({ data: { user: h.user }, error: null }), updateUserById: async (_id: string, x: any) => { h.phoneChanges.push(x); await h.during(); return { error: null }; }, deleteUser: async () => ({ error: null }) } } };
  return { supabase, createAuthClient: () => supabase };
});
vi.mock("../../src/lib/auditReliable", () => ({ newAuditKey: () => "k", auditBestEffort: async () => undefined, auditViewRecord: async () => h.audit }));
vi.mock("../../src/middleware/auditIntent", () => ({ tierAIntent: () => (_q: unknown, _s: unknown, n: () => void) => n() }));
vi.mock("../../src/middleware/rateLimiter", () => ({ otpRequestLimiter: [], otpVerifyLimiter: [] }));
vi.mock("../../src/lib/recoveryNotifications", () => ({ notifyRecoveryEvent: async () => [], retryFailedRecoveryNotifications: async () => 0 }));
vi.mock("../../src/lib/compliance", () => ({ writeAuditLog: async (e: any) => { h.events.push(e.action); } }));

import customer from "../../src/routes/lostNumber";
import staff from "../../src/routes/adminRecovery";
import { APPROVED_CONTACT_CHANNELS } from "../../src/lib/recoveryPolicy";
import { __resetAttemptGuardMemory } from "../../src/lib/attemptGuard";
import { issueDeviceChallenge } from "../../src/lib/deviceBinding";
import { invalidateLostNumberRequests } from "../../src/lib/lostNumberInvalidation";
import { signDeviceProof } from "../../../src/lib/deviceProof";

const U = "11111111-aaaa-bbbb-cccc-000000000001", OLD = "+2348031230001", NEW = "+2348031230002", BVN = "12345678901";
const PHONE = "1".repeat(64), THIEF = "2".repeat(64);
const proof = (key: string) => signDeviceProof(key, issueDeviceChallenge().challenge, `lostnumber:${NEW}`);
let server: Server; let base = "";
beforeAll(async () => {
  const app = express(); app.use(express.json()); app.use("/c", customer);
  app.use("/s/:who", (req, _res, next) => { Object.assign(req, { userId: req.params.who, adminRole: { name: "t", permissions: { review_account_recovery: true } } }); next(); }, staff);
  await new Promise<void>(r => { server = app.listen(0, "127.0.0.1", () => r()); }); base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>(r => server.close(() => r())));
const ago = (d: number) => new Date(Date.now() - d * 86_400_000).toISOString();
beforeEach(() => {
  h.db.reset(); __resetAttemptGuardMemory(); h.audit = "recorded"; h.phoneChanges = []; h.events = []; h.during = async () => {}; h.user = { email: "ada@example.com", email_confirmed_at: ago(30) };
  APPROVED_CONTACT_CHANNELS.splice(0, 9, "verified_email");
  h.db.rows("users").push({ id: U, phone_number: OLD });
  h.db.rows("identity_claims").push({ user_id: U, identifier_type: "BVN", identifier_hash: crypto.createHash("sha256").update(BVN).digest("hex"), status: "active" });
  h.db.rows("events").push({ aggregate_id: U, event_type: "email_changed", payload: { verified: true }, created_at: ago(30) });
});
const post = async (path: string, body: unknown) => { const r = await fetch(base + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }); return { status: r.status, body: await r.json() as any }; };
const details = { oldPhone: OLD, replacementPhone: NEW, otp: "000000" };
const submit = (key = PHONE, bvn = BVN) => post("/c/submit", { ...details, identityType: "BVN", identityNumber: bvn, deviceProof: proof(key) });
const finish = (key = PHONE) => post("/c/complete", { ...details, deviceProof: proof(key) });
const kase = () => h.db.rows("account_recovery_cases")[0] as any;
const issue = () => post("/s/staff-1/recovery-cases/case-1/contact-code", {});
const codeIn = (r: any) => r.body.message.match(/in front of you: ([A-Z0-9]{8})/)[1] as string;
const approve = (who: string, contactCode: string, checks: Record<string, boolean> = { identity_details_match: true, ownership_proof: true }) => post(`/s/${who}/recovery-cases/case-1/decision`, { decision: "approve", reason: "checked in person at the office", checks,
  evidence: { identityMethod: "in_person_original_id", identityNotes: "Original card seen and face matched in person", contactChannel: "verified_email", contactNotes: "Customer read the emailed code from a second device", contactedAt: new Date().toISOString(), receivingDeviceId: kase().device_id, contactCode } });

describe("lost phone, start to finish", () => {
  it("request, emailed code, two different reviewers, finish on the same phone", async () => {
    const asked = await submit(); expect(asked.body.phoneReference).toBe(kase().device_id.slice(0, 8));
    const code = codeIn(await issue());
    expect((await approve("staff-1", code)).body.outcome).toBe("approved_partial");
    expect((await finish()).body.code).toBe("NOT_READY");                                                  // one approval is not enough
    expect((await approve("staff-1", code)).body.outcome).toBe("duplicate_review");
    expect((await approve("staff-2", code)).body.outcome).toBe("approved");
    expect([kase().checks["evidence_by_staff-1"].reviewer, kase().checks["evidence_by_staff-2"].reviewer]).toEqual(["staff-1", "staff-2"]);   // both records survive
    expect((await finish(THIEF)).body.code).toBe("NOT_READY");
    expect((await finish()).body.completed).toBe(true); expect(h.phoneChanges).toHaveLength(1);
    expect((await approve("staff-3", code)).status).toBeGreaterThanOrEqual(400);                           // replay after completion
  });
});
describe("lost phone, stopped", () => {
  it("wrong identity number: no case at all", async () => { await submit(PHONE, "99999999999"); expect(kase()).toBeUndefined(); });
  it("invalid email: no code", async () => { h.user = { email: "x@chiuba.local", email_confirmed_at: ago(30) }; await submit(); expect((await issue()).body.code).toBe("email_not_eligible"); });
  it("email the customer cannot open: no code to give, so no approval", async () => { await submit(); await issue(); expect((await approve("staff-1", "NOTKNOWN")).body.code).toBe("contact_confirmation_required"); expect(kase().approvals).toHaveLength(0); });
  it("identity not confirmed in person", async () => { await submit(); const code = codeIn(await issue()); expect((await approve("staff-1", code, { identity_details_match: true })).body.code).toBe("checks_required"); });
  it("an expired code", async () => { await submit(); const code = codeIn(await issue()); kase().checks.contact_code.issuedAt = ago(2.1); expect((await approve("staff-1", code)).body.code).toBe("contact_confirmation_required"); });
  it("a second phone asking blocks approval", async () => { await submit(); await submit(THIEF); expect((await issue()).body.code).toBe("competing_request"); });
  it("the old access is used after the request", async () => { await submit(); h.db.rows("auth_session_proofs").push({ user_id: U, pin_verified_at: new Date().toISOString() }); expect((await issue()).body.code).toBe("competing_request"); });
  it("audit failure: no email address or code", async () => { await submit(); h.audit = "lost"; const r = await issue(); expect(r.status).toBe(503); expect(r.body.email).toBeUndefined(); });
});

describe("a PIN use after the request invalidates it", () => {
  const use = () => invalidateLostNumberRequests(U);
  const toApproved = async () => { await submit(); const code = codeIn(await issue()); await approve("staff-1", code); await approve("staff-2", code); };
  it("a use BEFORE the request leaves it usable", async () => { await use(); await toApproved(); expect((await finish()).body.completed).toBe(true); });
  it("a use right after the request closes it, and records that it did", async () => { await submit(); await use(); expect(kase().status).toBe("expired"); expect(h.events).toContain("lost_number_request_invalidated_by_pin_use"); expect((await issue()).body.code).toBe("not_pending"); });
  it("between the two approvals", async () => { await submit(); const code = codeIn(await issue()); await approve("staff-1", code); await use(); expect((await approve("staff-2", code)).status).toBeGreaterThanOrEqual(400); expect(kase().status).toBe("expired"); expect((await finish()).body.code).toBe("NOT_READY"); });
  it("after approval, before finishing: the number never moves", async () => { await toApproved(); await use(); expect((await finish()).body.code).toBe("NOT_READY"); expect(h.phoneChanges).toHaveLength(0); });
  it("WHILE finishing: refused and the old sign-in number is put back", async () => { await toApproved(); let once = true; h.during = async () => { if (once) { once = false; await use(); } }; expect((await finish()).body.code).toBe("NOT_READY"); expect(h.phoneChanges.map(x => x.phone)).toEqual(["2348031230002", "2348031230001"]); expect(kase().status).toBe("expired"); });
  it("a PIN use and an approval at the same moment: nothing can be finished", async () => { await submit(); const code = codeIn(await issue()); await approve("staff-1", code); await Promise.all([approve("staff-2", code), use()]); expect(kase().status).toBe("expired"); expect((await finish()).body.code).toBe("NOT_READY"); });
  it("a completed recovery is not rewritten by a later use", async () => { await toApproved(); await finish(); await use(); expect(kase().status).toBe("completed"); });
});
describe("replay and competing requests", () => {
  it("a newly issued code replaces the old one", async () => { await submit(); const first = codeIn(await issue()); const second = codeIn(await issue()); expect((await approve("staff-1", first)).body.code).toBe("contact_confirmation_required"); expect((await approve("staff-1", second)).body.outcome).toBe("approved_partial"); });
  it("sending the finish request again changes nothing more", async () => { await submit(); const code = codeIn(await issue()); await approve("staff-1", code); await approve("staff-2", code); await finish(); await finish(); expect(h.phoneChanges).toHaveLength(1); });
  it("a second phone after the code was issued still blocks approval", async () => { await submit(); const code = codeIn(await issue()); await submit(THIEF); expect((await approve("staff-1", code)).body.code).toBe("competing_request"); });
  it("after a reviewer's rejection the code is useless", async () => { await submit(); const code = codeIn(await issue()); kase().status = "rejected"; expect((await approve("staff-1", code)).status).toBeGreaterThanOrEqual(400); expect((await finish()).body.code).toBe("NOT_READY"); });
});
