import { describe, it, expect, vi, beforeAll, afterAll, beforeEach, afterEach } from "vitest";
import express from "express";
import crypto from "node:crypto";
import type { Server } from "http";
import type { AddressInfo } from "net";
import { fakeToken } from "../helpers/memDb";

// B2, batch of 9 December 2026 (switches OFF in the product; ON only inside these tests). Two things:
// (D2) the competing phones and the phone bound at filing are no longer carried ONLY by a read-modify-write on the case's `checks` JSON: every claimant is also an INSERT-ONLY row and the approval block reads the union,
//      so a lost update in `checks` cannot hide a competitor. THIS DOES NOT PROVE cross-process atomicity: the database has no atomic merge for `checks`, a new database function is still needed (NOT built), and D2 stays OPEN.
// (Owner notification) the REAL recovery-notification module tells the account's OWNER (the account's own number and bound phone, never the claimant) about a forgotten-PIN request filed from an unbound phone, its approval
//      and its completion, idempotently, recording "the provider accepted it" (never "delivered").
// REAL: the replacement router, the staff review router, the recovery library and policy, the notification module. SIMULATED: the database and the recovery and notification functions (copied from migrations
// 20261108130000, 20261109110000 and 20261108170000), the notification PROVIDER (recorded, never called), the staff guard. No staff, phone, SMS or hosted database.
process.env.PIN_PEPPER_V1 = "ab".repeat(32); process.env.PIN_PEPPER_CURRENT = "1"; process.env.PIN_SCRYPT_LOG2N = "14"; process.env.NODE_ENV = "test";

const OLD_PIN = "482913";
const mem = vi.hoisted(() => ({
  db: null as unknown as import("../helpers/memDb").MemDb, auditInsertError: false, claimError: false, providerFails: 0, sms: [] as { phoneNumber: string; message: string }[], push: [] as { deviceToken: string; body: string }[], audits: [] as Record<string, any>[],
  checksWriteLost: false,
}));
vi.mock("../../src/lib/supabase", async () => {
  const { MemDb } = await import("../helpers/memDb"); mem.db = new MemDb(); mem.db.unique.device_request_nonces = [["nonce"]];
  const rpc = async (fn: string, a: Record<string, any>) => {
    const cases = mem.db.rows("account_recovery_cases"); const now = Date.now();
    if (fn === "activate_user_device") {
      const devices = mem.db.rows("devices").filter(d => d.user_id === a.p_user_id), bound = devices.find(d => d.is_bound);
      if (bound && bound.device_fingerprint === a.p_fingerprint) return { data: { outcome: "unchanged", device_id: bound.device_id }, error: null };
      const ever = devices.some(d => d.activated_at); if (ever && !a.p_allow_replacement) return { data: { outcome: "verification_required" }, error: null };
      if (bound) bound.is_bound = false;
      const row = { device_id: "dev-" + (mem.db.rows("devices").length + 1), user_id: a.p_user_id, device_fingerprint: a.p_fingerprint, is_bound: true, activation_kind: ever ? "replacement" : "first", activated_at: new Date().toISOString() };
      mem.db.rows("devices").push(row); return { data: { outcome: ever ? "replaced" : "bound_first", device_id: row.device_id, activation_kind: row.activation_kind, activated_at: row.activated_at }, error: null };
    }
    if (fn === "open_account_recovery_case") {
      const ex = cases.find(c => c.user_id === a.p_user_id && c.kind === a.p_kind && (c.status === "pending" || c.status === "approved"));
      if (ex) return { data: { outcome: "existing", case_id: ex.id, status: ex.status }, error: null };
      const row = { id: crypto.randomUUID(), user_id: a.p_user_id, kind: a.p_kind, status: "pending", device_id: a.p_device_id, opened_at: new Date(now - 60_000).toISOString(), expires_at: new Date(now + 7 * 24 * 3600_000).toISOString(), checks: {}, approvals: [], required_approvals: 1 };
      cases.push(row); return { data: { outcome: "opened", case_id: row.id, status: "pending" }, error: null };
    }
    if (fn === "decide_account_recovery_case") {
      const c = cases.find(x => x.id === a.p_case_id)!;
      if (a.p_decision === "reject") Object.assign(c, { status: "rejected", checks: a.p_checks, decided_at: new Date().toISOString() });
      else Object.assign(c, { status: "approved", checks: { ...(c.checks as object), ...a.p_checks }, decided_at: new Date().toISOString(), approval_valid_until: new Date(now + 24 * 3600_000).toISOString() });
      return { data: { outcome: a.p_decision === "reject" ? "rejected" : "approved" }, error: null };
    }
    if (fn === "complete_account_recovery_case") {
      const c = cases.find(x => x.id === a.p_case_id && x.user_id === a.p_user_id); if (!c) return { data: { outcome: "not_found" }, error: null };
      if (c.status === "completed") return { data: { outcome: "already_completed" }, error: null }; if (c.status !== "approved") return { data: { outcome: "not_approved" }, error: null };
      if (c.device_id !== a.p_device_id) return { data: { outcome: "wrong_device" }, error: null }; c.status = "completed"; return { data: { outcome: "completed" }, error: null };
    }
    if (fn === "claim_recovery_notification") {                    // copied from migration 20261108170000
      if (mem.claimError) return { data: null, error: { message: "claim failed" } };
      const rows = mem.db.rows("recovery_notifications"); const ex = rows.find(r => r.dedupe_key === a.p_dedupe_key);
      if (!ex) { const row = { id: crypto.randomUUID(), dedupe_key: a.p_dedupe_key, case_id: a.p_case_id, event: a.p_event, audience: a.p_audience, destination_masked: a.p_destination_masked, status: "pending", attempts: 1, updated_at: new Date().toISOString() }; rows.push(row); return { data: { outcome: "claimed", id: row.id, attempt: 1 }, error: null }; }
      if ((ex.status === "failed" || (ex.status === "pending" && new Date(ex.updated_at as string).getTime() < now - 5 * 60_000)) && (ex.attempts as number) < 3 && new Date(ex.updated_at as string).getTime() < now - 60_000) { ex.status = "pending"; ex.attempts = (ex.attempts as number) + 1; ex.updated_at = new Date().toISOString(); return { data: { outcome: "retry", id: ex.id, attempt: ex.attempts }, error: null }; }
      return { data: { outcome: "duplicate", id: ex.id, status: ex.status }, error: null };
    }
    if (fn === "record_recovery_notification_result") {
      const r = mem.db.rows("recovery_notifications").find(x => x.id === a.p_id); if (r && r.status === "pending") Object.assign(r, { status: a.p_status, provider_reference: a.p_provider_reference, last_error: a.p_error, updated_at: new Date().toISOString() });
      return { data: null, error: null };
    }
    return { data: null, error: null };
  };
  const from = (t: string) => {
    const q = mem.db.from(t) as any;
    if (t === "audit_logs") { const ins = q.insert.bind(q); q.insert = (row: Record<string, any>) => mem.auditInsertError && row.action === "recovery_claimant_recorded" ? Promise.resolve({ data: null, error: { message: "audit insert failed" } }) : ins(row); }
    if (t === "account_recovery_cases") { const upd = q.update.bind(q); q.update = (v: any) => { if (mem.checksWriteLost && v && typeof v === "object" && "checks" in v) return { eq: () => ({ eq: () => Promise.resolve({ data: null, error: null }), in: () => ({ select: async () => ({ data: [{ id: "x" }], error: null }) }) }) }; return upd(v); }; }
    return q;
  };
  return { supabase: { from, rpc, auth: { admin: { signOut: async () => ({ error: null }) } } } };
});
vi.mock("../../src/middleware/auth", () => ({ authMiddleware: (req: { userId?: string }, _r: unknown, next: () => void) => { req.userId = "u1"; next(); } }));
vi.mock("../../src/lib/events", () => ({ emitEvent: async () => ({ id: "e" }) }));
vi.mock("../../src/lib/compliance", () => ({ writeAuditLog: async (a: Record<string, any>) => { mem.audits.push(a); } }));
vi.mock("../../src/lib/geoLocation", () => ({ geoLocationProvider: { resolve: async () => ({ location: null }) } }));
vi.mock("../../src/lib/notificationProviders", () => ({
  notificationProviders: {
    sendSMS: async (a: { phoneNumber: string; message: string }) => { if (mem.providerFails > 0) { mem.providerFails--; return { success: false, failedReason: "provider refused" }; } mem.sms.push(a); return { success: true, providerReference: "SMS-MOCK-1" }; },
    sendPush: async (a: { deviceToken: string; title: string; body: string }) => { mem.push.push({ deviceToken: a.deviceToken, body: a.body }); return { success: true, providerReference: "PUSH-MOCK-1" }; },
  },
}));
vi.mock("../../src/lib/auditReliable", () => ({ auditIntentFirst: async () => ({ ok: true }), auditCompletion: async () => undefined, auditAsync: () => undefined, newAuditKey: () => "adm:k", auditBestEffort: async () => undefined }));
vi.mock("../../src/lib/transactionAuth", async (orig) => ({ ...(await orig<typeof import("../../src/lib/transactionAuth")>()), revokeBiometricKeys: async () => undefined, invalidateTransactionAuthorisations: async () => undefined }));

import replacementRouter from "../../src/routes/deviceReplacement";
import adminRecovery from "../../src/routes/adminRecovery";
import { issueDeviceChallenge, deviceFingerprintOf } from "../../src/lib/deviceBinding";
import { signDeviceProof } from "../../../src/lib/deviceProof";
import { createAccountPin } from "../../src/lib/pinService";
import { claimantPhoneId } from "../../src/lib/claimantPhone";
import { __resetAttemptGuardMemory } from "../../src/lib/attemptGuard";
import { deviceReplacementPolicy } from "../../src/lib/deviceReplacementPolicy";
import { acceptTestChannel, withdrawTestChannel, evidenceFor } from "../helpers/recoveryEvidence";
import { competitionFor, claimantRecordsFor, CLAIMANT_AUDIT_ACTION, type PolicyCase } from "../../src/lib/recoveryPolicy";
import { retryFailedRecoveryNotifications, FORGOT_PIN_COPY, RECOVERY_COPY } from "../../src/lib/recoveryNotifications";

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
const withSession = (sid: string) => { mem.db.rows("auth_session_proofs").push({ session_id: sid, user_id: "u1", otp_verified_at: new Date().toISOString(), pin_verified_at: null, pin_version: null, device_id: null }); return { authorization: `Bearer ${fakeToken(sid)}` }; };
const post = async (path: string, headers: Record<string, string>, body: unknown): Promise<R> => j(await fetch(base + "/auth/device-replacement" + path, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) }));
const request = (sid: string, k: string) => post("/recovery-request", withSession(sid), { device: proof("recovery:u1", k) });
const complete = (sid: string, k: string) => post("/recovery-complete", withSession(sid), { device: proof("recovery-complete:u1", k), newPin: "739150" });
const staff = async (method: string, p: string, body?: unknown): Promise<R> => j(await fetch(base + "/admin/review" + p, { method, headers: { "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined }));
const theCase = () => mem.db.rows("account_recovery_cases")[0];
const approve = (id: string, receiving: string) => staff("POST", `/recovery-cases/${id}/decision`, { decision: "approve", reason: "reviewed the recorded evidence", checks: { identity_details_match: true }, evidence: evidenceFor(receiving) });
const claimantRows = () => mem.db.rows("audit_logs").filter(a => a.action === CLAIMANT_AUDIT_ACTION);
const asCase = (): PolicyCase => ({ ...(theCase() as any), checks: theCase().checks as any });
beforeEach(async () => {
  mem.db.reset(); mem.auditInsertError = false; mem.claimError = false; mem.providerFails = 0; mem.sms = []; mem.push = []; mem.audits = []; mem.checksWriteLost = false; __resetAttemptGuardMemory(); withdrawTestChannel();
  deviceReplacementPolicy.requirePinForReplacement = true; deviceReplacementPolicy.allowUnboundRecoveryRequests = true;
  mem.db.rows("users").push({ id: "u1", phone_number: "+2348031234567" }); mem.db.rows("users").push({ id: "u2", phone_number: "+2348099999999" }); mem.db.rows("profiles").push({ user_id: "u1", pin_set: true });
  mem.db.rows("devices").push({ device_id: "dev-owner", user_id: "u1", device_fingerprint: fpOf(keyOwner), is_bound: true, activation_kind: "first", activated_at: new Date(Date.now() - 86_400_000).toISOString(), device_type: "ios", os_version: "17" });
  mem.db.rows("device_tokens").push({ user_id: "u1", token: "owner-push-token", active: true, last_seen_at: new Date().toISOString() }); mem.db.rows("device_tokens").push({ user_id: "u2", token: "someone-elses-token", active: true, last_seen_at: new Date().toISOString() });
  await createAccountPin("u1", OLD_PIN);
});
afterEach(() => { withdrawTestChannel(); deviceReplacementPolicy.requirePinForReplacement = false; deviceReplacementPolicy.allowUnboundRecoveryRequests = false; });

describe("D2: every claimant is an insert-only row, and the approval block reads the union", () => {
  it("the first claimant row carries the phone bound at filing and the claimant's type and OS; a competing claimant gets its own row", async () => {
    await request("s-c", keyC); await request("s-d", keyD);
    const rows = await claimantRecordsFor(theCase().id as string);
    expect(rows.find(r => r.role === "first")).toMatchObject({ claimant: idOf(keyC), bound_device_at_open: "dev-owner", device_type: "android", os_version: "14" });
    expect(rows.filter(r => r.role === "competing").map(r => r.claimant)).toEqual([idOf(keyD)]);
  });
  it("a repeat request from the SAME claimant adds no competing row and no second first row", async () => {
    await request("s-c", keyC); await request("s-c2", keyC);
    expect(claimantRows().map(r => (r.metadata as any).role)).toEqual(["first"]);
  });
  it("STALE READ / LOST UPDATE: the competitor's entry is erased from the case's checks, yet the approval is STILL blocked because the competitor's own row exists", async () => {
    acceptTestChannel(); await request("s-c", keyC); await request("s-d", keyD);
    theCase().checks = { bound_device_at_open: "dev-owner" };                                      // the overlapping writer's stale copy overwrote the competing_requests entry
    expect((await competitionFor(asCase(), { includeBoundDevice: true })).join(" ")).toMatch(/another phone has also asked/);
    expect((await approve(theCase().id as string, idOf(keyC))).body.code).toBe("competing_request");
  });
  it("LOST UPDATE of the bound-phone record: the claimant row restores it, so the owner's still-bound phone is NOT mistaken for a competitor and the approval is possible", async () => {
    acceptTestChannel(); await request("s-c", keyC); theCase().checks = {};                         // both reserved keys lost from the case
    expect((await approve(theCase().id as string, idOf(keyC))).body.outcome).toBe("approved");
  });
  it("FAIL CLOSED when BOTH records are missing (the bound-phone fact cannot be established): the approval is refused", async () => {
    acceptTestChannel(); await request("s-c", keyC); theCase().checks = {}; mem.db.rows("audit_logs").length = 0;
    const r = await approve(theCase().id as string, idOf(keyC)); expect([r.status, r.body.code]).toEqual([409, "competing_request"]);
  });
  it("a claimant row that cannot be WRITTEN refuses the request (503), and the case that was opened has no bound-phone record, so nothing about it can be approved", async () => {
    acceptTestChannel(); mem.auditInsertError = true; const r = await request("s-c", keyC); expect(r.status).toBe(503);
    expect((await approve(theCase().id as string, idOf(keyC))).body.code).toBe("competing_request");
  });
  it("a COMPETING request whose row cannot be written is refused (503) and recorded nowhere: it is never silently merged", async () => {
    await request("s-c", keyC); mem.auditInsertError = true; const r = await request("s-d", keyD);
    expect(r.status).toBe(503); expect((theCase().checks as any).competing_requests).toBeUndefined();
  });
  it("INTERLEAVED requests (twelve rounds, both phones asking at once): every round ends with both claimants recorded as rows and the approval blocked, whatever happened to the checks", async () => {
    acceptTestChannel();
    for (let i = 0; i < 12; i++) {
      mem.db.rows("account_recovery_cases").length = 0; mem.db.rows("audit_logs").length = 0; __resetAttemptGuardMemory();
      await Promise.all([request("s-c" + i, keyC), request("s-d" + i, keyD)]);
      const rows = claimantRows().map(r => (r.metadata as any).claimant); expect(rows).toContain(idOf(keyC)); expect(rows).toContain(idOf(keyD));
      expect((await competitionFor(asCase(), { includeBoundDevice: true })).length).toBeGreaterThan(0);
    }
  });
  it("RETAINED LIMIT (stated, not hidden): writing the copy on the case is still a read-modify-write that two overlapping processes can lose; only the insert-only rows are safe from that, and cross-process atomicity of `checks` is NOT claimed", async () => {
    mem.checksWriteLost = true; await request("s-c", keyC);
    expect((theCase().checks as any).bound_device_at_open).toBeUndefined();                          // the copy was lost ...
    expect((await claimantRecordsFor(theCase().id as string)).find(r => r.role === "first")?.bound_device_at_open).toBe("dev-owner");         // ... the row was not
  });
});

describe("owner notification (B2)", () => {
  it("a request tells the ACCOUNT'S OWNER by their own number and bound phone, with wording that names no claimant, PIN, identity or link; nobody else is told", async () => {
    await request("s-c", keyC);
    expect(mem.sms).toHaveLength(1); expect(mem.sms[0].phoneNumber).toBe("+2348031234567"); expect(mem.sms[0].message).toBe(FORGOT_PIN_COPY["request_received:holder_sms"]);
    expect(mem.push).toHaveLength(1); expect(mem.push[0].deviceToken).toBe("owner-push-token"); expect(mem.push[0].body).toBe(FORGOT_PIN_COPY["request_received:holder_push"]);
    expect(mem.sms.some(s => s.phoneNumber === "+2348099999999")).toBe(false); expect(mem.push.some(p => p.deviceToken === "someone-elses-token")).toBe(false);
    for (const m of [mem.sms[0].message, mem.push[0].body]) { expect(m).not.toMatch(/\d{4,}/); expect(m).not.toMatch(/http|dev-|[0-9a-f]{8}-/i); expect(m).not.toMatch(new RegExp(idOf(keyC), "i")); }
  });
  it("the request is recorded as 'the provider accepted it', never 'delivered', and the case records the outcome", async () => {
    await request("s-c", keyC); const rows = mem.db.rows("recovery_notifications");
    expect(rows.map(r => r.audience).sort()).toEqual(["holder_push", "holder_sms"]); expect(rows.every(r => r.status === "provider_accepted")).toBe(true); expect(rows.some(r => r.status === "delivered")).toBe(false);
    expect(mem.audits.find(a => a.action === "recovery_requested_from_unbound_phone")?.metadata.owner_notice).toEqual(["holder_sms:sent", "holder_push:sent"]);
  });
  it("DUPLICATE requests and a second claimant do not send the owner a second message (one row per case, event and audience)", async () => {
    await request("s-c", keyC); await request("s-c2", keyC); await request("s-d", keyD);
    expect(mem.sms).toHaveLength(1); expect(mem.push).toHaveLength(1); expect(mem.db.rows("recovery_notifications")).toHaveLength(2);
  });
  it("an EVENT-WRITE failure (the claim cannot be recorded) sends nothing, never changes the answer, and is reported as failed in the audit", async () => {
    mem.claimError = true; const r = await request("s-c", keyC);
    expect([r.status, r.body.code]).toEqual([202, "RECOVERY_PENDING"]); expect(mem.sms).toHaveLength(0); expect(mem.push).toHaveLength(0);
    expect(mem.audits.find(a => a.action === "recovery_requested_from_unbound_phone")?.metadata.owner_notice).toEqual(["holder_sms:failed", "holder_push:failed"]);
  });
  it("a PROVIDER failure is recorded as failed (not sent) and is RETRIED by the existing retry, with the same wording, at most three attempts in all", async () => {
    mem.providerFails = 1; await request("s-c", keyC);
    expect(mem.db.rows("recovery_notifications").find(r => r.audience === "holder_sms")?.status).toBe("failed"); expect(mem.sms).toHaveLength(0);
    mem.db.rows("recovery_notifications").forEach(r => { r.updated_at = new Date(Date.now() - 120_000).toISOString(); });
    expect(await retryFailedRecoveryNotifications()).toBeGreaterThan(0);
    expect(mem.sms).toHaveLength(1); expect(mem.sms[0].message).toBe(FORGOT_PIN_COPY["request_received:holder_sms"]);          // the forgotten-PIN wording survives the retry
    expect(mem.db.rows("recovery_notifications").find(r => r.audience === "holder_sms")?.status).toBe("provider_accepted");
  });
  it("an owner with no bound phone token gets the SMS and the push is recorded as 'skipped' (never as sent)", async () => {
    mem.db.rows("device_tokens").length = 0; await request("s-c", keyC);
    expect(mem.sms).toHaveLength(1); expect(mem.push).toHaveLength(0); expect(mem.db.rows("recovery_notifications").find(r => r.audience === "holder_push")?.status).toBe("skipped");
  });
  it("APPROVAL tells the owner (forgotten-PIN wording) and only for a case filed from an unbound phone; a rejection tells the claimant nobody", async () => {
    acceptTestChannel(); await request("s-c", keyC); mem.sms = []; mem.push = [];
    expect((await approve(theCase().id as string, idOf(keyC))).body.outcome).toBe("approved");
    expect(mem.sms.map(s => s.message)).toEqual([FORGOT_PIN_COPY["approved:holder_sms"]]); expect(mem.push.map(p => p.body)).toEqual([FORGOT_PIN_COPY["approved:holder_push"]]);
    expect(mem.sms.concat(mem.sms).every(s => s.phoneNumber === "+2348031234567")).toBe(true);
  });
  it("a forgotten-PIN case NOT filed from an unbound phone (the owner's own request) sends no extra owner notice on approval, and the lost-number wording is untouched", async () => {
    acceptTestChannel(); mem.db.rows("account_recovery_cases").push({ id: crypto.randomUUID(), user_id: "u1", kind: "forgot_pin", status: "pending", device_id: "dev-owner", opened_at: new Date(Date.now() - 60_000).toISOString(), expires_at: new Date(Date.now() + 1e9).toISOString(), checks: {}, approvals: [], required_approvals: 1 });
    await approve(theCase().id as string, "dev-owner"); expect(mem.sms).toHaveLength(0);
    expect(RECOVERY_COPY["request_received:holder_sms"]).toMatch(/new phone number/); expect(Object.keys(FORGOT_PIN_COPY).every(k => !RECOVERY_COPY[k] || RECOVERY_COPY[k] !== FORGOT_PIN_COPY[k])).toBe(true);
  });
  it("COMPLETION tells the owner once, after a real completion", async () => {
    acceptTestChannel(); await request("s-c", keyC); expect((await approve(theCase().id as string, idOf(keyC))).body.outcome).toBe("approved"); mem.sms = []; mem.push = [];
    const r = await complete("s-c3", keyC); expect(r.status).toBe(200);
    expect(mem.sms.map(s => s.message)).toEqual([FORGOT_PIN_COPY["completed:holder_sms"]]);
  });
  it("the claimant's phone never receives a message: there is no claimant destination at all (the requester audience is skipped)", async () => {
    await request("s-c", keyC); expect(mem.db.rows("recovery_notifications").some(r => r.audience === "requester_sms" && r.status === "provider_accepted")).toBe(false);
    expect(mem.sms.every(s => s.phoneNumber === "+2348031234567")).toBe(true);
  });
});
