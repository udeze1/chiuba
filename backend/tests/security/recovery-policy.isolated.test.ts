import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest";
import express from "express";
import crypto from "node:crypto";
import type { Server } from "http";
import type { AddressInfo } from "net";

// Step 2.3: the approved account recovery policy at the application boundary. The REAL review routes, recovery library and policy. SIMULATED: the database and its recovery functions (one open case per
// customer and kind, as in the migrations), the staff guard. No real staff, phone, message or hosted database.
const mem = vi.hoisted(() => ({ db: null as unknown as import("../helpers/memDb").MemDb, decided: [] as Record<string, any>[], completions: 0, audits: [] as Record<string, any>[], failWrites: false }));
vi.mock("../../src/lib/supabase", async () => {
  const { MemDb } = await import("../helpers/memDb"); mem.db = new MemDb();
  const from = (t: string) => { const q = mem.db.from(t) as any; if (t === "account_recovery_cases" && mem.failWrites) q.update = () => ({ eq: () => ({ in: () => ({ select: async () => ({ data: null, error: { message: "down" } }) }) }) }); return q; };
  return { supabase: { from, rpc: async (fn: string, a: Record<string, any>) => {
    const cases = mem.db.rows("account_recovery_cases");
    if (fn === "open_account_recovery_case") {
      const ex = cases.find(c => c.user_id === a.p_user_id && c.kind === a.p_kind && (c.status === "pending" || c.status === "approved"));
      if (ex) return { data: { outcome: "existing", case_id: ex.id, status: ex.status }, error: null };
      const row = { id: crypto.randomUUID(), user_id: a.p_user_id, kind: a.p_kind, status: "pending", device_id: a.p_device_id, opened_at: new Date(Date.now() - 60_000).toISOString(), checks: {}, approvals: [], required_approvals: 1 };
      cases.push(row); return { data: { outcome: "opened", case_id: row.id, status: "pending" }, error: null };
    }
    if (fn === "decide_account_recovery_case") {
      mem.decided.push(a); const c = cases.find(x => x.id === a.p_case_id)!;
      if (a.p_decision === "reject") Object.assign(c, { status: "rejected", checks: a.p_checks, decision_reason: a.p_reason, decided_at: new Date().toISOString() });
      else Object.assign(c, { status: "approved", checks: { ...(c.checks as object), ...a.p_checks }, decision_reason: a.p_reason, decided_at: new Date().toISOString() });
      return { data: { outcome: a.p_decision === "reject" ? "rejected" : "approved" }, error: null };
    }
    if (fn === "complete_account_recovery_case") { mem.completions++; return { data: { outcome: "completed" }, error: null }; }
    return { data: null, error: null };
  } } };
});
vi.mock("../../src/lib/recoveryNotifications", () => ({ notifyRecoveryEvent: async () => [], retryFailedRecoveryNotifications: async () => 0 }));
vi.mock("../../src/lib/auditReliable", () => ({ auditIntentFirst: async () => ({ ok: true }), auditCompletion: async () => undefined, auditAsync: () => undefined, newAuditKey: () => "adm:k", auditBestEffort: async (a: Record<string, any>) => { mem.audits.push(a); } }));

import router from "../../src/routes/adminRecovery";
import { openRecoveryCase, completeRecoveryCase } from "../../src/lib/accountRecovery";
import { APPROVED_CONTACT_CHANNELS, APPROVED_IDENTITY_METHODS } from "../../src/lib/recoveryPolicy";
import { acceptTestChannel, withdrawTestChannel, evidenceFor } from "../helpers/recoveryEvidence";

let server: Server; let base = "";
beforeAll(async () => {
  const app = express(); app.use(express.json());
  app.use((req: any, _r, n) => { req.userId = "reviewer-1"; req.adminRole = { name: "super", permissions: { "*": true } }; n(); });
  app.use("/admin/review", router);
  await new Promise<void>(r => { server = app.listen(0, "127.0.0.1", () => r()); }); base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>(r => server.close(() => r())));
const call = async (method: string, p: string, body?: unknown) => { const r = await fetch(base + "/admin/review" + p, { method, headers: { "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, body: await r.json().catch(() => ({})) as Record<string, any> }; };
const device = (id: string, bound: boolean) => mem.db.rows("devices").push({ device_id: id, user_id: "u1", is_bound: bound, device_type: `phone-${id}`, os_version: "17", activation_kind: "replacement", activated_at: new Date().toISOString(), public_key: "PUBLIC-KEY-MUST-NOT-LEAK", device_fingerprint: "FINGERPRINT-MUST-NOT-LEAK" });
const open = async (dev: string | null = "dev-A", kind: "forgot_pin" | "forgot_transaction_pin" | "lost_number" = "forgot_pin") => { const o = await openRecoveryCase({ userId: "u1", kind, sessionId: null, deviceId: dev, established: true }); if (o.outcome !== "opened" && o.outcome !== "existing") throw new Error(o.outcome); return o.caseId; };
const CHECKS = { identity_details_match: true, ownership_proof: true };
const approve = (id: string, extra: Record<string, unknown> = {}) => call("POST", `/recovery-cases/${id}/decision`, { decision: "approve", reason: "reviewed the recorded evidence", checks: CHECKS, evidence: evidenceFor("dev-A"), ...extra });
const theCase = () => mem.db.rows("account_recovery_cases")[0];
beforeEach(() => { mem.db.reset(); mem.decided = []; mem.completions = 0; mem.audits = []; mem.failWrites = false; withdrawTestChannel(); device("dev-A", true); mem.db.rows("users").push({ id: "u1", phone_number: "+2348031234567" }); });

describe("the product as it stands", () => {
  it("accepts no separate contact channel, and in-person is an identity method only", () => { expect(APPROVED_CONTACT_CHANNELS).toEqual([]); expect(APPROVED_IDENTITY_METHODS).toEqual(["in_person_original_id"]); });
  it("therefore refuses EVERY approval, says why on the screen, records the attempt, and can still reject", async () => {
    const id = await open();
    const list = await call("GET", "/recovery-cases"); expect(list.body.policy.contactChannels).toEqual([]); expect(list.body.cases[0].approvalBlocks.map((b: any) => b.code)).toEqual(["no_approved_channel"]);
    for (const channel of ["sms", "phone_call", "push", "verified_email", "in_person", "test_only_channel"]) {
      const r = await approve(id, { evidence: { ...evidenceFor("dev-A"), contactChannel: channel } }); expect([r.status, r.body.code], channel).toEqual([409, "no_approved_channel"]);
    }
    expect(mem.decided).toHaveLength(0); expect(mem.audits.map(a => a.actionType)).toContain("account_recovery_approval_blocked");
    expect((await call("POST", `/recovery-cases/${id}/decision`, { decision: "reject", reason: "cannot verify this request" })).status).toBe(200);
  });
});

describe("with a stand-in channel: what an approval must carry", () => {
  beforeEach(() => acceptTestChannel());
  it.each([
    ["no evidence at all", undefined, "identity_evidence_required"],
    ["a photo comparison", { identityMethod: "photo_comparison" }, "identity_evidence_required"],
    ["an empty identity note", { identityNotes: "ok" }, "identity_evidence_required"],
    ["a note carrying an identity or phone number", { identityNotes: "checked the number 22123456789 on the card" }, "identity_evidence_required"],
    ["SMS as the channel", { contactChannel: "sms" }, "contact_confirmation_required"],
    ["an unverified new email as the channel", { contactChannel: "new_email" }, "contact_confirmation_required"],
    ["no account of the confirmation", { contactNotes: "" }, "contact_confirmation_required"],
    ["a confirmation from before the request", { contactedAt: "2020-01-01T00:00:00Z" }, "contact_confirmation_required"],
    ["a confirmation in the future", { contactedAt: new Date(Date.now() + 86400_000).toISOString() }, "contact_confirmation_required"],
    ["a different receiving phone", { receivingDeviceId: "dev-B" }, "device_confirmation_required"],
  ])("refuses %s", async (_n, change, code) => {
    const id = await open(); const r = await approve(id, { evidence: change === undefined ? undefined : { ...evidenceFor("dev-A"), ...change } });
    expect(r.body.code).toBe(code); expect(mem.decided).toHaveLength(0); expect(theCase().status).toBe("pending");
  });
  it("accepts a complete record and keeps it with the reviewer and the decision reason", async () => {
    const id = await open(); expect((await approve(id)).status).toBe(200);
    expect((theCase().checks as any).policy_evidence).toMatchObject({ reviewer: "reviewer-1", receivingDeviceId: "dev-A", identityMethod: "in_person_original_id" });
    const list = await call("GET", "/recovery-cases?status=approved"); expect(list.body.cases[0]).toMatchObject({ decisionReason: "reviewed the recorded evidence", evidence: { receivingDeviceId: "dev-A" } });
    expect(await completeRecoveryCase(id, "u1", "dev-A")).toBe("completed");
  });
  it("shows the requesting and receiving phone without any key or fingerprint", async () => {
    await open(); const r = await call("GET", "/recovery-cases");
    expect(r.body.cases[0].requestingDevice).toMatchObject({ deviceId: "dev-A", type: "phone-dev-A", currentlySignedIn: true }); expect(JSON.stringify(r.body)).not.toMatch(/MUST-NOT-LEAK/);
  });
  it("a request with no identified phone (lost number) can never be approved", async () => {
    const id = await open(null, "lost_number"); const r = await approve(id); expect(r.body.code).toBe("device_unidentified"); expect(mem.decided).toHaveLength(0);
  });
});

describe("competing requests: asking first does not decide", () => {
  beforeEach(() => acceptTestChannel());
  it("a second phone is recorded on the case, shown to the reviewer, and blocks approval", async () => {
    const id = await open("dev-A"); device("dev-B", false); expect(await open("dev-B")).toBe(id);
    const list = await call("GET", "/recovery-cases"); expect(list.body.cases[0].competingRequests.map((x: any) => x.device.deviceId)).toEqual(["dev-B"]);
    const r = await approve(id); expect([r.status, r.body.code]).toEqual([409, "competing_request"]); expect(mem.decided).toHaveLength(0);
  });
  it("the same phone asking again is not competition, and repeats are recorded once", async () => {
    const id = await open("dev-A"); await open("dev-A"); expect((theCase().checks as any).competing_requests).toBeUndefined();
    await open("dev-B"); await open("dev-B"); expect((theCase().checks as any).competing_requests).toHaveLength(1); expect(id).toBeTruthy();
  });
  it("the account now signed in on another phone blocks approval even if that phone has not asked", async () => {
    const id = await open("dev-A"); mem.db.rows("devices")[0].is_bound = false; device("dev-B", true);
    expect((await approve(id)).body.code).toBe("competing_request");
  });
  it("another open request of a different kind from another phone blocks approval", async () => {
    const id = await open("dev-A"); await open("dev-B", "forgot_transaction_pin"); expect((await approve(id)).body.code).toBe("competing_request");
  });
  it("if the second request cannot be recorded, it is refused rather than silently merged", async () => {
    await open("dev-A"); mem.failWrites = true; expect((await openRecoveryCase({ userId: "u1", kind: "forgot_pin", sessionId: null, deviceId: "dev-B", established: true })).outcome).toBe("error");
  });
  it("a reviewer cannot erase or invent server records through the checks, and rejection keeps the competing record", async () => {
    const id = await open("dev-A"); await open("dev-B");
    await call("POST", `/recovery-cases/${id}/decision`, { decision: "reject", reason: "two phones are asking", checks: { competing_requests: false, policy_evidence: true } });
    expect((theCase().checks as any).competing_requests).toHaveLength(1); expect((theCase().checks as any).policy_evidence).toBeUndefined();
  });
});

describe("checked again when the approval is used", () => {
  it("an approval without policy evidence (including any made before this change) cannot be used", async () => {
    const id = await open("dev-A"); Object.assign(theCase(), { status: "approved", checks: { identity_details_match: true, selfie_compared: true } });
    expect(await completeRecoveryCase(id, "u1", "dev-A")).toBe("verification_incomplete"); expect(mem.completions).toBe(0);
  });
  it("a competing request that arrives after approval stops completion", async () => {
    acceptTestChannel(); const id = await open("dev-A"); await approve(id); await open("dev-B");
    expect(await completeRecoveryCase(id, "u1", "dev-A")).toBe("verification_incomplete"); expect(mem.completions).toBe(0);
  });
  it("withdrawing the channel makes an unused approval unusable", async () => {
    acceptTestChannel(); const id = await open("dev-A"); await approve(id); withdrawTestChannel();
    expect(await completeRecoveryCase(id, "u1", "dev-A")).toBe("verification_incomplete");
  });
});
