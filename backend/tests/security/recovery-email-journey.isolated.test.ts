import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest";
import express from "express";
import type { Server } from "http";
import type { AddressInfo } from "net";

// Forgotten-PIN recovery by previously verified email: the REAL staff routes, policy and email-channel rules. SIMULATED: database (in memory), Supabase Auth, audit store, the decision function (SQL not executed), rate limiter.
// Device signature, PIN replacement, session ending, expiry and one-use consumption are covered by recovery-policy and pin-takeover-chain tests; no email is sent anywhere.
const h = vi.hoisted(() => ({ db: null as unknown as import("../helpers/memDb").MemDb, user: null as any, audit: "recorded", allowed: true, rpc: [] as any[], bound: "dev-1" }));
vi.mock("../../src/lib/supabase", async () => {
  const { MemDb } = await import("../helpers/memDb"); h.db = new MemDb();
  const supabase = { from: (t: string) => h.db.from(t), auth: { admin: { getUserById: async () => ({ data: { user: h.user }, error: null }) } }, rpc: async (_f: string, a: any) => { h.rpc.push(a); return { data: { outcome: "approved" }, error: null }; } };
  return { supabase, createAuthClient: () => supabase };
});
vi.mock("../../src/lib/auditReliable", () => ({ newAuditKey: () => "k", auditBestEffort: async () => undefined, auditViewRecord: async () => h.audit }));
vi.mock("../../src/middleware/auditIntent", () => ({ tierAIntent: () => (_q: unknown, _s: unknown, n: () => void) => n() }));
vi.mock("../../src/lib/attemptGuard", () => ({ consumeAllowance: async () => ({ allowed: h.allowed, retryAfterSeconds: 60 }) }));
vi.mock("../../src/lib/deviceBinding", () => ({ getBoundDevice: async () => ({ device_id: h.bound }) }));
vi.mock("../../src/lib/recoveryNotifications", () => ({ notifyRecoveryEvent: async () => undefined, retryFailedRecoveryNotifications: async () => 0 }));

import router from "../../src/routes/adminRecovery";
import { APPROVED_CONTACT_CHANNELS } from "../../src/lib/recoveryPolicy";
import { restoredWithinGrace } from "../../src/lib/lockoutProtection";

let server: Server; let base = ""; let perms: Record<string, boolean>;
beforeAll(async () => {
  const app = express(); app.use(express.json());
  app.use("/r", (req, _res, next) => { Object.assign(req, { userId: "staff-1", adminRole: { name: "t", permissions: perms } }); next(); }, router);
  await new Promise<void>(r => { server = app.listen(0, "127.0.0.1", () => r()); }); base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>(r => server.close(() => r())));

const ago = (d: number) => new Date(Date.now() - d * 86_400_000).toISOString();
const kase = () => h.db.rows("account_recovery_cases")[0] as any;
beforeEach(() => {
  h.db.reset(); h.audit = "recorded"; h.allowed = true; h.rpc = []; h.bound = "dev-1"; perms = { review_account_recovery: true };
  APPROVED_CONTACT_CHANNELS.splice(0, 9, "verified_email");
  h.user = { email: "ada@example.com", email_confirmed_at: ago(30) };
  h.db.rows("events").push({ id: "e", aggregate_id: "u1", event_type: "email_changed", payload: { verified: true }, created_at: ago(30) });
  h.db.rows("account_recovery_cases").push({ id: "c1", user_id: "u1", kind: "forgot_pin", status: "pending", device_id: "dev-1", opened_at: ago(0.1), checks: {} });
});
const post = async (path: string, body: unknown = {}) => { const r = await fetch(base + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }); return { status: r.status, body: await r.json() as any }; };
const issue = () => post("/r/recovery-cases/c1/contact-code");
const codeOf = (m: string) => m.match(/in front of you: ([A-Z0-9]{8})/)![1];
const approve = (contactCode: unknown, over: Record<string, unknown> = {}, checks: Record<string, boolean> = { identity_details_match: true }) => post("/r/recovery-cases/c1/decision", { decision: "approve", reason: "identity checked in person", checks,
  evidence: { identityMethod: "in_person_original_id", identityNotes: "Original card seen at the office, face matched", contactChannel: "verified_email", contactNotes: "Customer read the emailed code from a second device", contactedAt: new Date().toISOString(), receivingDeviceId: "dev-1", contactCode, ...over } });

describe("successful recovery", () => {
  it("issues a code to the old verified email and approves only with it", async () => {
    const r = await issue(); expect(r.status).toBe(200); expect(r.body.email).toBe("ada@example.com"); expect(r.body.message).toMatch(/dev-1/);
    expect(JSON.stringify(kase().checks)).not.toContain(codeOf(r.body.message));                 // only a hash is stored
    expect((await approve(codeOf(r.body.message).toLowerCase())).status).toBe(200); expect(h.rpc).toHaveLength(1);
    expect(h.rpc[0].p_checks.policy_evidence).not.toHaveProperty("contactCode");
  });
});
describe("refused", () => {
  it.each([["no email", null], ["a generated address", { email: "234@chiuba.local", email_confirmed_at: ago(30) }], ["unconfirmed", { email: "a@b.com" }]])("invalid email: %s", async (_n, user) => { h.user = user ?? { email: null }; expect((await issue()).body.code).toBe("email_not_eligible"); });
  it("email verified under 7 days before the request", async () => { h.db.rows("events")[0].created_at = ago(6); expect((await issue()).body.code).toBe("email_not_eligible"); });
  it("no record of when it was verified", async () => { h.db.rows("events").length = 0; expect((await issue()).body.code).toBe("email_not_eligible"); });
  it("channel unavailable (the default, and always in production)", async () => { APPROVED_CONTACT_CHANNELS.splice(0, 9); expect((await issue()).body.code).toBe("no_approved_channel"); expect((await approve("AAAAAAAA")).status).toBeGreaterThanOrEqual(400); expect(h.rpc).toHaveLength(0); });
  it("a stolen phone without the email: no code, or a guessed code", async () => { expect((await approve("")).status).toBeGreaterThanOrEqual(400); await issue(); expect((await approve("ABCDEFGH")).body.code).toBe("contact_confirmation_required"); expect(h.rpc).toHaveLength(0); });
  it("a code from another request or phone cannot be replayed", async () => { const code = codeOf((await issue()).body.message); kase().device_id = "dev-2"; h.bound = "dev-2"; expect((await approve(code, { receivingDeviceId: "dev-2" })).body.code).toBe("contact_confirmation_required"); });
  it("a competing phone blocks both the code and approval", async () => { kase().checks = { competing_requests: [{ device_id: "dev-9", at: ago(0) }] }; expect((await issue()).body.code).toBe("competing_request"); expect((await approve("ABCDEFGH")).body.code).toBe("competing_request"); });
  it("the account moved to another phone", async () => { h.bound = "dev-9"; expect((await issue()).body.code).toBe("competing_request"); });
  it("wrong identity: the identity check is not attested or evidenced", async () => { const code = codeOf((await issue()).body.message); expect((await approve(code, {}, {})).body.code).toBe("checks_required"); expect((await approve(code, { identityMethod: "photo_by_message" })).body.code).toBe("identity_evidence_required"); });
  it("a closed or expired request gets no code", async () => { kase().status = "expired"; expect((await issue()).body.code).toBe("not_pending"); });
  it("audit failure: nothing is revealed or issued", async () => { h.audit = "fallback"; const r = await issue(); expect(r.status).toBe(503); expect(r.body.email).toBeUndefined(); expect(kase().checks.contact_code).toBeUndefined(); });
  it("abuse: rate limited", async () => { h.allowed = false; expect((await issue()).status).toBe(429); });
  it("needs the recovery permission, and never for yourself", async () => { perms = {}; expect((await issue()).status).toBe(403); perms = { review_account_recovery: true }; kase().user_id = "staff-1"; expect((await issue()).body.code).toBe("self_review_forbidden"); });
});
describe("on time after a verified lockout", () => {
  const done = (over: Record<string, unknown> = {}) => Object.assign(kase(), { status: "completed", opened_at: ago(8), completed_at: ago(2), checks: { policy_evidence: {} }, ...over });
  const check = () => restoredWithinGrace("u1", ago(5));
  it("inside the restarted 3 days: yes, with the dates as evidence", async () => { done(); expect(await check()).toMatchObject({ lockedFrom: kase().opened_at, restoredAt: kase().completed_at }); });
  it.each([["after the restarted grace", { completed_at: ago(3.1) }], ["unverified", { checks: {} }], ["not completed", { status: "approved" }], ["locked only after grace had ended", { opened_at: ago(4) }]])("no: %s", async (_n, over) => { done(over); expect(await check()).toBeNull(); });
});
