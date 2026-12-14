import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest";
import express from "express";
import crypto from "node:crypto";
import type { Server } from "http";
import type { AddressInfo } from "net";

// FG-37 / G4 (regression and defect reproduction, 9 December 2026). NO production behaviour is changed by this file.
// What it shows: while two phones compete for one account's recovery, NO approval is possible, the only staff action left is to reject, and the database rule that follows a rejection (24 hours, per
// customer and kind, not per phone) then blocks the genuine customer's own request. REAL: the staff review routes, the recovery library and the recovery policy. SIMULATED: the database and the
// recovery functions: open_account_recovery_case copies the decision order of migrations 20261108130000 / 20261109110000 (expire lapsed cases; one open case per customer and kind returns "existing";
// a rejection within the last 24 hours for that customer, kind AND REQUESTING PHONE returns "recently_rejected" (W37, founder-approved narrow G4 correction, proposed migration 20261212110000_recovery_rejection_per_phone.sql; the real SQL is tested in g4-rejection-per-phone-migration); otherwise open with a 7-day expiry); the decision function follows the same migration. No staff, phone or hosted database.
// Evidence class: simulated test only.
const mem = vi.hoisted(() => ({ db: null as unknown as import("../helpers/memDb").MemDb, decided: [] as Record<string, any>[] }));
vi.mock("../../src/lib/supabase", async () => {
  const { MemDb } = await import("../helpers/memDb"); mem.db = new MemDb();
  return { supabase: { from: (t: string) => mem.db.from(t), rpc: async (fn: string, a: Record<string, any>) => {
    const cases = mem.db.rows("account_recovery_cases"); const now = Date.now();
    if (fn === "open_account_recovery_case") {
      for (const c of cases) {
        if (c.user_id === a.p_user_id && c.kind === a.p_kind && c.status === "pending" && new Date(c.expires_at as string).getTime() < now) c.status = "expired";
        if (c.user_id === a.p_user_id && c.kind === a.p_kind && c.status === "approved" && c.approval_valid_until && new Date(c.approval_valid_until as string).getTime() < now) c.status = "expired";
      }
      const ex = cases.find(c => c.user_id === a.p_user_id && c.kind === a.p_kind && (c.status === "pending" || c.status === "approved"));
      if (ex) return { data: { outcome: "existing", case_id: ex.id, status: ex.status }, error: null };
      if (cases.some(c => c.user_id === a.p_user_id && c.kind === a.p_kind && c.status === "rejected" && (c.device_id ?? null) === (a.p_device_id ?? null) && new Date(c.decided_at as string).getTime() > now - 24 * 3600_000)) return { data: { outcome: "recently_rejected" }, error: null };
      const row = { id: crypto.randomUUID(), user_id: a.p_user_id, kind: a.p_kind, status: "pending", device_id: a.p_device_id, opened_at: new Date(now - 60_000).toISOString(), expires_at: new Date(now + 7 * 24 * 3600_000).toISOString(), checks: {}, approvals: [], required_approvals: a.p_kind === "lost_number" ? 2 : 1 };
      cases.push(row); return { data: { outcome: "opened", case_id: row.id, status: "pending" }, error: null };
    }
    if (fn === "decide_account_recovery_case") {
      mem.decided.push(a); const c = cases.find(x => x.id === a.p_case_id)!;
      if (a.p_decision === "reject") Object.assign(c, { status: "rejected", checks: a.p_checks, decision_reason: a.p_reason, decided_at: new Date().toISOString() });
      else Object.assign(c, { status: "approved", checks: { ...(c.checks as object), ...a.p_checks }, decision_reason: a.p_reason, decided_at: new Date().toISOString() });
      return { data: { outcome: a.p_decision === "reject" ? "rejected" : "approved" }, error: null };
    }
    return { data: null, error: null };
  } } };
});
vi.mock("../../src/lib/recoveryNotifications", () => ({ notifyRecoveryEvent: async () => [], retryFailedRecoveryNotifications: async () => 0 }));
vi.mock("../../src/lib/auditReliable", () => ({ auditIntentFirst: async () => ({ ok: true }), auditCompletion: async () => undefined, auditAsync: () => undefined, newAuditKey: () => "adm:k", auditBestEffort: async () => undefined }));

import router from "../../src/routes/adminRecovery";
import { openRecoveryCase } from "../../src/lib/accountRecovery";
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
const device = (id: string, bound: boolean) => mem.db.rows("devices").push({ device_id: id, user_id: "u1", is_bound: bound, device_type: `phone-${id}`, os_version: "17", activation_kind: "replacement", activated_at: new Date().toISOString(), public_key: "K", device_fingerprint: "F" });
const ask = (dev: string, kind: "forgot_pin" | "forgot_transaction_pin" = "forgot_pin") => openRecoveryCase({ userId: "u1", kind, sessionId: null, deviceId: dev, established: true });
const CHECKS = { identity_details_match: true, ownership_proof: true };
const approve = (id: string, evidenceFrom: string) => call("POST", `/recovery-cases/${id}/decision`, { decision: "approve", reason: "reviewed the recorded evidence", checks: CHECKS, evidence: evidenceFor(evidenceFrom) });
const reject = (id: string) => call("POST", `/recovery-cases/${id}/decision`, { decision: "reject", reason: "two phones are asking; cannot tell who is genuine", checks: {} });
const cases = () => mem.db.rows("account_recovery_cases");
beforeEach(() => { mem.db.reset(); mem.decided = []; acceptTestChannel(); device("dev-A", false); device("dev-B", true); mem.db.rows("users").push({ id: "u1", phone_number: "+2348031234567" }); });
// dev-B = the phone established by a swapper's phone code (it is the bound phone now); dev-A = the genuine customer's own phone.

describe("G4 (reproduced): a competing request blocks every approval", () => {
  it("the swapper asks first; the genuine customer's phone then asks: the case belongs to the swapper's phone and the genuine phone is only recorded as a competitor", async () => {
    const first = await ask("dev-B"); expect(first.outcome).toBe("opened");
    const second = await ask("dev-A"); expect(second.outcome).toBe("existing");
    expect((cases()[0].checks as any).competing_requests).toHaveLength(1);
    expect(cases()).toHaveLength(1); expect(cases()[0].device_id).toBe("dev-B");
  });
  it("NO approval is possible for either phone, however complete the evidence (even the genuine phone's own evidence is refused)", async () => {
    const id = (await ask("dev-B") as { caseId: string }).caseId; await ask("dev-A");
    for (const phone of ["dev-A", "dev-B"]) { const r = await approve(id, phone); expect(r.status).toBe(409); expect(r.body.code).toBe("competing_request"); }
    expect(mem.decided).toHaveLength(0); expect(cases()[0].status).toBe("pending");
  });
  it("several competing phones: every distinct phone is recorded once, and the block stays", async () => {
    device("dev-C", false); device("dev-D", false);
    const id = (await ask("dev-B") as { caseId: string }).caseId; await ask("dev-A"); await ask("dev-C"); await ask("dev-D"); await ask("dev-A");
    expect((cases()[0].checks as any).competing_requests.map((x: any) => x.device_id).sort()).toEqual(["dev-A", "dev-C", "dev-D"]);
    expect((await approve(id, "dev-B")).body.code).toBe("competing_request");
  });
  it("the only staff action left is to reject; the case is then closed", async () => {
    const id = (await ask("dev-B") as { caseId: string }).caseId; await ask("dev-A");
    const r = await reject(id); expect(r.status).toBe(200); expect(cases()[0].status).toBe("rejected");
  });
});

describe("G4 (corrected, W37): the cooldown after a rejection is per requesting phone, so it no longer blocks the genuine customer's other phone", () => {
  it("after the swapper's request is rejected, the SWAPPER'S phone is still held for 24 hours but the genuine phone's own new request is accepted", async () => {
    const id = (await ask("dev-B") as { caseId: string }).caseId; await ask("dev-A"); await reject(id);
    expect((await ask("dev-B")).outcome).toBe("recently_rejected");                      // the rejected phone stays on cooldown
    expect((await ask("dev-A")).outcome).toBe("opened");                                 // a different phone is not blocked by it
  });
  it("a different kind of recovery is not blocked (the cooldown is per kind)", async () => {
    const id = (await ask("dev-B") as { caseId: string }).caseId; await reject(id);
    expect((await ask("dev-A", "forgot_transaction_pin")).outcome).toBe("opened");
  });
  it("after 24 hours the rejected phone can ask again; the cooldown ends", async () => {
    const id = (await ask("dev-B") as { caseId: string }).caseId; await reject(id);
    cases()[0].decided_at = new Date(Date.now() - 25 * 3600_000).toISOString();
    expect((await ask("dev-B")).outcome).toBe("opened");
  });
  it("a swapper who keeps the SIM can still ask first every time, but each rejection now frees the genuine phone to open its own case (previously three rounds ended with no recovery for the genuine customer)", async () => {
    for (let round = 0; round < 3; round++) {
      const opened = await ask("dev-B"); expect(opened.outcome).toBe("opened");
      expect((await ask("dev-A")).outcome).toBe("existing");                             // the genuine phone only competes while the swapper's case is open
      await reject((opened as { caseId: string }).caseId);
      const genuine = await ask("dev-A"); expect(genuine.outcome).toBe("opened");        // free again right after the rejection
      cases().filter(c => c.status === "pending").forEach(c => { c.status = "expired"; });   // the genuine case is left for the review, expired here only so the next round starts clean
      cases().forEach(c => { c.decided_at = new Date(Date.now() - 25 * 3600_000).toISOString(); });
    }
  });
  it("if staff do nothing, a stuck competing case frees itself only when it expires after 7 days", async () => {
    const id = (await ask("dev-B") as { caseId: string }).caseId; await ask("dev-A");
    expect((await ask("dev-A")).outcome).toBe("existing");
    cases().find(c => c.id === id)!.expires_at = new Date(Date.now() - 1000).toISOString();
    expect((await ask("dev-A")).outcome).toBe("opened");
  });
});

describe("G4: the invariant, and the policy questions that stay open", () => {
  it("INVARIANT: rejecting one phone's request must not block a DIFFERENT phone's new request for the same account", async () => {
    const id = (await ask("dev-B") as { caseId: string }).caseId; await reject(id);
    expect((await ask("dev-A")).outcome).not.toBe("recently_rejected");
  });
  it.todo("POLICY (founder decision needed): staff need a recorded way to resolve two competing phones (for example by an in-person identity check naming the receiving phone) instead of only rejecting");
  it.todo("POLICY (founder decision needed): the maximum time a genuine customer may be blocked by a competing request, and who is told");
});
