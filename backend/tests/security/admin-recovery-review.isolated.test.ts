import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest";
import { acceptTestChannel, evidenceFor } from "../helpers/recoveryEvidence";
import express from "express";
import type { Server } from "http";
import type { AddressInfo } from "net";
import fs from "node:fs";
import path from "node:path";
import { MemDb } from "../helpers/memDb";

// STAFF REVIEW of account-recovery cases and BVN/NIN conflicts (routes/adminRecovery.ts). The real router, a stand-in for the admin guard (the real guard has its own tests), an in-memory
// database, and a recording stand-in for the decision functions (their real behaviour was verified in PostgreSQL: local rehearsal database and Chiuba-dev, see the ledger).
// SIMULATED: no real staff login. What it proves: who may call what, what is required before an approval is even sent to the database, what a reviewer can see, and that nothing financial is reachable.
const h = vi.hoisted(() => ({ notes: [] as Record<string, unknown>[], notifyThrows: false, rpcCalls: [] as { fn: string; args: Record<string, unknown> }[], rpcAnswer: { outcome: "approved" } as Record<string, unknown>, actions: [] as Record<string, unknown>[] }));
const mem = vi.hoisted(() => ({ db: null as unknown as import("../helpers/memDb").MemDb }));
vi.mock("../../src/lib/supabase", async () => {
  const { MemDb } = await import("../helpers/memDb"); mem.db = new MemDb();
  return { supabase: { from: (t: string) => mem.db.from(t), rpc: async (fn: string, args: Record<string, unknown>) => { h.rpcCalls.push({ fn, args }); return { data: h.rpcAnswer, error: null }; } } };
});
vi.mock("../../src/lib/recoveryNotifications", () => ({ notifyRecoveryEvent: async (i: Record<string, unknown>) => { h.notes.push(i); if (h.notifyThrows) throw new Error("sms down"); return []; }, retryFailedRecoveryNotifications: async () => 2 }));
vi.mock("../../src/lib/security", async (orig) => ({ ...(await orig<typeof import("../../src/lib/security")>()), logAdminAction: async (a: Record<string, unknown>) => { h.actions.push(a); } }));
vi.mock("../../src/lib/auditReliable", () => ({
  auditIntentFirst: async () => ({ ok: true }), auditCompletion: async () => undefined, auditAsync: () => undefined, newAuditKey: () => "adm:test-key",
  auditBestEffort: async (a: Record<string, unknown>) => { h.actions.push(a); },
}));

import router, { RECOVERY_PERMISSION, IDENTITY_PERMISSION, REQUIRED_APPROVAL_CHECKS } from "../../src/routes/adminRecovery";

let server: Server; let base = "";
beforeAll(async () => {
  const app = express(); app.use(express.json());
  app.use((req, _res, next) => {            // stand-in for authMiddleware + requireAdmin
    const perms = String(req.headers["x-perms"] ?? ""); req.userId = String(req.headers["x-user"] ?? "admin-1");
    req.adminRole = perms === "*" ? { name: "super", permissions: { "*": true } } : perms ? { name: "r", permissions: Object.fromEntries(perms.split(",").map(p => [p, true])) } : { name: "none", permissions: {} };
    next();
  });
  app.use("/admin/review", router);
  await new Promise<void>(r => { server = app.listen(0, "127.0.0.1", () => r()); }); base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>(r => server.close(() => r())));
beforeEach(() => { mem.db.reset(); h.notes = []; h.notifyThrows = false; h.rpcCalls = []; h.actions = []; h.rpcAnswer = { outcome: "approved" }; acceptTestChannel(); });     // stand-in channel: see helpers/recoveryEvidence.ts
const req = async (method: string, p: string, perms: string, body?: unknown, user = "admin-1") => {
  const b = body as { decision?: string; evidence?: unknown } | undefined;
  if (b?.decision === "approve" && !("evidence" in b)) body = { ...b, evidence: evidenceFor("dev-req") };     // approvals in this file carry policy evidence unless a test says otherwise
  const r = await fetch(base + "/admin/review" + p, { method, headers: { "content-type": "application/json", "x-perms": perms, "x-user": user }, body: body === undefined || method === "GET" ? undefined : JSON.stringify(body) });
  return { status: r.status, body: await r.json().catch(() => ({})) as Record<string, unknown> };
};
const GOOD = { forgot_pin: { identity_details_match: true }, lost_number: { identity_details_match: true, ownership_proof: true } };     // recovery policy: no photo comparison
const seedCase = (kind: "forgot_pin" | "lost_number" = "forgot_pin") => { mem.db.rows("account_recovery_cases").push({ id: "case-1", device_id: "dev-req", kind, user_id: "11111111-aaaa-bbbb-cccc-000000000001", status: "pending", opened_at: "2026-11-08T10:00:00Z", expires_at: "2026-11-15T10:00:00Z", device_established_in_session: true, required_approvals: kind === "lost_number" ? 2 : 1, approvals: [], approval_valid_until: null, completion_state: null, applied_at: null, replacement_phone: null, checks: {} }); mem.db.rows("users").push({ id: "11111111-aaaa-bbbb-cccc-000000000001", phone_number: "+2348031234567" }); };

describe("permissions: two narrow keys, nothing else grants access", () => {
  it.each([["GET", "/recovery-cases"], ["POST", "/recovery-cases/case-1/decision"], ["POST", "/recovery-cases"], ["GET", "/identity-conflicts"], ["POST", "/identity-conflicts/c1/resolve"]])("%s %s without the permission is refused and reaches nothing", async (m, p) => {
    for (const perms of ["", "freeze_user,review_kyc,reverse_transactions,release_withdrawal,manage_system"]) {
      const r = await req(m, p, perms, { decision: "approve", reason: "a perfectly good reason", checks: GOOD.forgot_pin, outcome: "keep_existing", userId: "11111111-aaaa-bbbb-cccc-000000000002", note: "support request 123" });
      expect(r.status).toBe(403);
    }
    expect(h.rpcCalls).toEqual([]);
  });
  it("the recovery key does not open identity review, and the identity key does not open recovery", async () => {
    expect((await req("GET", "/identity-conflicts", RECOVERY_PERMISSION)).status).toBe(403); expect((await req("GET", "/recovery-cases", IDENTITY_PERMISSION)).status).toBe(403);
  });
  it("a super-admin wildcard role passes", async () => { expect((await req("GET", "/recovery-cases", "*")).status).toBe(200); });
});

describe("a decision must be justified and attested before it reaches the database", () => {
  it("rejects a missing/short reason and an unknown decision", async () => {
    seedCase();
    expect((await req("POST", "/recovery-cases/case-1/decision", RECOVERY_PERMISSION, { decision: "approve", reason: "short", checks: GOOD.forgot_pin })).status).toBe(400);
    expect((await req("POST", "/recovery-cases/case-1/decision", RECOVERY_PERMISSION, { decision: "maybe", reason: "a perfectly good reason" })).status).toBe(400);
    expect(h.rpcCalls).toEqual([]);
  });
  it("an approval without every verification check confirmed is refused and names what is missing (rejection needs only a reason)", async () => {
    seedCase();
    const r = await req("POST", "/recovery-cases/case-1/decision", RECOVERY_PERMISSION, { decision: "approve", reason: "looks fine to me okay", checks: {} });
    expect(r.status).toBe(400); expect(r.body.missing).toEqual(["identity_details_match"]); expect(h.rpcCalls).toEqual([]);
    h.rpcAnswer = { outcome: "rejected" };
    expect((await req("POST", "/recovery-cases/case-1/decision", RECOVERY_PERMISSION, { decision: "reject", reason: "could not verify the caller" })).status).toBe(200);
  });
  it("a lost-number approval additionally needs proof of ownership", async () => {
    seedCase("lost_number");
    const r = await req("POST", "/recovery-cases/case-1/decision", RECOVERY_PERMISSION, { decision: "approve", reason: "documents checked in person", checks: GOOD.forgot_pin });
    expect(r.status).toBe(400); expect(r.body.missing).toEqual(["ownership_proof"]);
    expect(REQUIRED_APPROVAL_CHECKS.lost_number).toEqual([...REQUIRED_APPROVAL_CHECKS.forgot_pin, "ownership_proof"]);
  });
  it("a valid approval passes the REVIEWER'S OWN user id, reason and attested checks to the decision function, and is written to the admin audit trail", async () => {
    seedCase();
    const r = await req("POST", "/recovery-cases/case-1/decision", RECOVERY_PERMISSION, { decision: "approve", reason: "identity confirmed by call-back", checks: { ...GOOD.forgot_pin, junk: "x", "BAD KEY": true } }, "reviewer-9");
    expect([r.status, r.body.outcome]).toEqual([200, "approved"]);
    expect(h.rpcCalls[0]).toEqual({ fn: "decide_account_recovery_case", args: { p_case_id: "case-1", p_reviewer: "reviewer-9", p_decision: "approve", p_reason: "identity confirmed by call-back", p_checks: { ...GOOD.forgot_pin, policy_evidence: expect.objectContaining({ reviewer: "reviewer-9", receivingDeviceId: "dev-req", identityMethod: "in_person_original_id" }), "evidence_by_reviewer-9": expect.objectContaining({ reviewer: "reviewer-9", receivingDeviceId: "dev-req", identityMethod: "in_person_original_id" }) } } });   // only well-formed booleans and the server-written evidence
    expect(h.actions).toHaveLength(1); expect(h.actions[0]).toMatchObject({ actorId: "reviewer-9", actionType: "account_recovery_approve", targetEntityType: "account_recovery_case", targetEntityId: "case-1" });
  });
  it.each([
    ["self_review_forbidden", 403], ["opener_cannot_review", 403], ["duplicate_review", 409], ["not_pending", 409], ["expired", 409], ["not_found", 404],
  ])("the database refusing with '%s' is reported as %i and is not treated as success", async (outcome, status) => {
    seedCase(); h.rpcAnswer = { outcome };
    const r = await req("POST", "/recovery-cases/case-1/decision", RECOVERY_PERMISSION, { decision: "approve", reason: "identity confirmed by call-back", checks: GOOD.forgot_pin });
    expect([r.status, r.body.success]).toEqual([status, false]);
  });
  it("two reviewers: reviewer B's approval and evidence cannot erase, overwrite or replace reviewer A's evidence", async () => {
    // The route sends each approval's checks to the decision function, which keeps the case's stored checks and adds the new ones (SQL: `checks = checks || p_checks`, migration 20261108130000, line 109).
    // That merge is applied here to the recorded calls exactly as the database documents it: a key sent again replaces its value, every other key survives. SIMULATED: the real merge was verified in PostgreSQL earlier; it is not exercised here.
    seedCase("lost_number"); h.rpcAnswer = { outcome: "approved_partial" };
    const A = await req("POST", "/recovery-cases/case-1/decision", RECOVERY_PERMISSION, { decision: "approve", reason: "documents checked in person", checks: GOOD.lost_number, evidence: { ...evidenceFor("dev-req"), identityNotes: "A sighted the original identity document" } }, "reviewer-9");
    expect([A.status, A.body.outcome]).toEqual([200, "approved_partial"]);
    // B tries to tamper: a forged evidence_by key for A in the checks, and evidence that names A as the reviewer.
    const B = await req("POST", "/recovery-cases/case-1/decision", RECOVERY_PERMISSION, { decision: "approve", reason: "second review done independently", checks: { ...GOOD.lost_number, "evidence_by_reviewer-9": true, policy_evidence: true }, evidence: { ...evidenceFor("dev-req"), reviewer: "reviewer-9", identityNotes: "B compared the document with the caller" } }, "reviewer-8");
    expect([B.status, B.body.outcome]).toEqual([200, "approved_partial"]);
    expect(h.rpcCalls).toHaveLength(2);
    const [callA, callB] = h.rpcCalls.map(c => c.args);
    expect([callA.p_reviewer, callB.p_reviewer]).toEqual(["reviewer-9", "reviewer-8"]);
    const sentA = callA.p_checks as Record<string, any>, sentB = callB.p_checks as Record<string, any>;
    expect(Object.keys(sentA).filter(k => k.startsWith("evidence_by_"))).toEqual(["evidence_by_reviewer-9"]);
    expect(Object.keys(sentB).filter(k => k.startsWith("evidence_by_"))).toEqual(["evidence_by_reviewer-8"]);     // B's call carries only B's own key: nothing addressed to A's entry
    expect(sentB["evidence_by_reviewer-8"].reviewer).toBe("reviewer-8"); expect(sentB.policy_evidence.reviewer).toBe("reviewer-8");     // the reviewer is the signed-in staff member, whatever the body claimed
    const stored = { ...sentA, ...sentB };                                                                       // what the database holds after both approvals
    expect(stored["evidence_by_reviewer-9"]).toEqual(sentA["evidence_by_reviewer-9"]);                         // A's evidence survives, unchanged
    expect(stored["evidence_by_reviewer-9"]).toMatchObject({ reviewer: "reviewer-9", identityNotes: "A sighted the original identity document", receivingDeviceId: "dev-req", identityMethod: "in_person_original_id" });
    expect(stored["evidence_by_reviewer-8"]).toMatchObject({ reviewer: "reviewer-8", identityNotes: "B compared the document with the caller" });
    expect(stored.policy_evidence.reviewer).toBe("reviewer-8");                                                  // policy_evidence is the latest approval, by design; A's own entry is what is kept
    expect(stored["evidence_by_reviewer-9"]).not.toEqual(stored["evidence_by_reviewer-8"]);
  });
  it("a first of two approvals is reported as partial, not as approved", async () => {
    seedCase("lost_number"); h.rpcAnswer = { outcome: "approved_partial" };
    const r = await req("POST", "/recovery-cases/case-1/decision", RECOVERY_PERMISSION, { decision: "approve", reason: "documents checked in person", checks: GOOD.lost_number }); expect(r.body.outcome).toBe("approved_partial");
  });
});

describe("customers are told about decisions (lost-number cases only), and a messaging failure never changes a decision", () => {
  it("final approval -> 'approved'; rejection -> 'rejected'; a first of two approvals and a forgot-PIN case tell nobody", async () => {
    seedCase("lost_number"); mem.db.rows("account_recovery_cases")[0].replacement_phone = "+2348031230002";
    h.rpcAnswer = { outcome: "approved_partial" }; await req("POST", "/recovery-cases/case-1/decision", RECOVERY_PERMISSION, { decision: "approve", reason: "documents checked in person", checks: GOOD.lost_number }); expect(h.notes).toEqual([]);
    h.rpcAnswer = { outcome: "approved" }; await req("POST", "/recovery-cases/case-1/decision", RECOVERY_PERMISSION, { decision: "approve", reason: "documents checked in person", checks: GOOD.lost_number });
    expect(h.notes).toEqual([{ event: "approved", caseId: "case-1", userId: "11111111-aaaa-bbbb-cccc-000000000001", replacementPhone: "+2348031230002" }]);
    h.notes = []; h.rpcAnswer = { outcome: "rejected" }; await req("POST", "/recovery-cases/case-1/decision", RECOVERY_PERMISSION, { decision: "reject", reason: "could not verify the caller" }); expect(h.notes.map(n => n.event)).toEqual(["rejected"]);
    h.notes = []; mem.db.reset(); seedCase("forgot_pin"); h.rpcAnswer = { outcome: "approved" }; await req("POST", "/recovery-cases/case-1/decision", RECOVERY_PERMISSION, { decision: "approve", reason: "identity confirmed by call-back", checks: GOOD.forgot_pin }); expect(h.notes).toEqual([]);
  });
  it("a refused decision (self-review, replay) sends nothing; a failing message does not change the 200 the reviewer gets", async () => {
    seedCase("lost_number"); h.rpcAnswer = { outcome: "self_review_forbidden" }; await req("POST", "/recovery-cases/case-1/decision", RECOVERY_PERMISSION, { decision: "approve", reason: "documents checked in person", checks: GOOD.lost_number }); expect(h.notes).toEqual([]);
    h.rpcAnswer = { outcome: "approved" }; h.notifyThrows = true;
    const r = await req("POST", "/recovery-cases/case-1/decision", RECOVERY_PERMISSION, { decision: "approve", reason: "documents checked in person", checks: GOOD.lost_number }); expect([r.status, r.body.outcome]).toEqual([200, "approved"]);
  });
  it("failed messages can be listed and retried only with the recovery permission", async () => {
    expect((await req("POST", "/recovery-notifications/retry", "freeze_user")).status).toBe(403); expect((await req("GET", "/recovery-notifications", "")).status).toBe(403);
    const r = await req("POST", "/recovery-notifications/retry", RECOVERY_PERMISSION); expect([r.status, r.body.attempted]).toEqual([200, 2]);
  });
});

describe("staff-opened lost-number cases", () => {
  it("cannot be opened for the staff member's own account, needs a note, and records who opened it", async () => {
    expect((await req("POST", "/recovery-cases", RECOVERY_PERMISSION, { userId: "11111111-aaaa-bbbb-cccc-000000000001", note: "support request 123" }, "11111111-aaaa-bbbb-cccc-000000000001")).status).toBe(403);
    expect((await req("POST", "/recovery-cases", RECOVERY_PERMISSION, { userId: "11111111-aaaa-bbbb-cccc-000000000001", note: "x" })).status).toBe(400);
    mem.db.rows("users").push({ id: "11111111-aaaa-bbbb-cccc-000000000001" }); h.rpcAnswer = { outcome: "opened", case_id: "case-9" };
    const r = await req("POST", "/recovery-cases", RECOVERY_PERMISSION, { userId: "11111111-aaaa-bbbb-cccc-000000000001", note: "support request 123" }, "opener-1");
    expect(r.status).toBe(201); expect(h.rpcCalls[0].args).toMatchObject({ p_kind: "lost_number", p_admin: "opener-1" });
  });
});

describe("what a reviewer can see", () => {
  it("a masked phone, a short reference and timing; no identity numbers, hashes, full phone, or anything about another account", async () => {
    seedCase(); mem.db.rows("identity_conflict_cases").push({ id: "k1", identifier_type: "BVN", identifier_hash: "f".repeat(64), claimant_user_id: "11111111-aaaa-bbbb-cccc-000000000001", kind: "already_claimed", status: "open", opened_at: "2026-11-08T10:00:00Z", resolved_by: null });
    const rec = await req("GET", "/recovery-cases", RECOVERY_PERMISSION), idc = await req("GET", "/identity-conflicts", IDENTITY_PERMISSION);
    const all = JSON.stringify([rec.body, idc.body]);
    expect(all).toMatch(/\+234•+4567/); expect(all).not.toContain("+2348031234567"); expect(all).not.toMatch(/f{20}|hash|bvn_hash|nin_hash|existing_user|holder|other_account/i);
    expect(Object.keys((rec.body.cases as Record<string, unknown>[])[0]).sort()).toEqual(["appliedAt", "approvalBlocks", "approvalValidUntil", "approvals", "competingRequests", "completionState", "customerPhone", "customerRef", "decidedAt", "decisionReason", "deviceEstablishedInSession", "evidence", "expiresAt", "id", "identityNumberMatches", "kind", "numberChangeApplied", "openedAt", "replacementPhone", "requestingDevice", "requiredApprovals", "status"]);
    expect(Object.keys((idc.body.cases as Record<string, unknown>[])[0]).sort()).toEqual(["customerPhone", "customerRef", "id", "identifierType", "kind", "openedAt"]);
  });
});

describe("identity-conflict evidence (one case at a time, minimum necessary)", () => {
  const U1 = "aaaaaaaa-0000-0000-0000-000000000001", U2 = "bbbbbbbb-0000-0000-0000-000000000002", HASH = "e".repeat(64);
  const seed = () => {
    mem.db.rows("identity_conflict_cases").push({ id: "k1", identifier_type: "BVN", identifier_hash: HASH, claimant_user_id: U1, kind: "held_legacy_duplicate", status: "open", opened_at: "2026-11-08T10:00:00Z" }, { id: "k2", identifier_type: "BVN", identifier_hash: HASH, claimant_user_id: U2, kind: "held_legacy_duplicate", status: "open", opened_at: "2026-11-08T10:00:00Z" });
    mem.db.rows("identity_claims").push({ identifier_type: "BVN", identifier_hash: HASH, user_id: null, status: "held_for_review" });
    mem.db.rows("profiles").push({ user_id: U1, full_name: "MOCK VERIFIED USER", created_at: "2026-07-19T10:00:00Z", onboarding_completed: false, pin_set: false, kyc_tier: 1, kyc_status: "tier1_verified", account_status: "active" }, { user_id: U2, full_name: "Ngozi Okafor", created_at: "2026-09-01T10:00:00Z", onboarding_completed: true, pin_set: true, kyc_tier: 2, kyc_status: "verified", account_status: "active" });
    mem.db.rows("users").push({ id: U1, phone_number: "+2348011112222", last_login_at: null }, { id: U2, phone_number: "+2348033334444", last_login_at: "2026-11-01T10:00:00Z" });
    mem.db.rows("identity_verification").push({ user_id: U1, provider: "vfd" }, { user_id: U2, provider: "vfd" });
    mem.db.rows("bvn_checks").push({ user_id: U1, provider: "vfd", match_score: null, checked_at: "2026-07-19T10:00:00Z" }, { user_id: U2, provider: "vfd", match_score: 0.93, checked_at: "2026-09-01T10:00:00Z" });
    mem.db.rows("accounts").push({ owner_id: U1, owner_type: "user", balance: 39950 }); mem.db.rows("transactions").push({ id: "t1", initiated_by: U1 });
  };
  it("shows the facts that distinguish test data from a genuine customer, and flags financial history so nothing is moved or deleted", async () => {
    seed(); const a = (await req("GET", "/identity-conflicts/k1", IDENTITY_PERMISSION)).body.evidence as Record<string, any>, b = (await req("GET", "/identity-conflicts/k2", IDENTITY_PERMISSION)).body.evidence as Record<string, any>;
    expect(a.claimant.verifiedNameIsMockProviderOutput).toBe(true); expect(a.claimant.providerMatchScorePresent).toBe(false); expect(a.provenanceHint).toMatch(/mock identity provider/); expect(a.claimant.hasFinancialHistory).toBe(true); expect(a.caution).toMatch(/never delete, merge or move/);
    expect(b.claimant.verifiedNameIsMockProviderOutput).toBe(false); expect(b.provenanceHint).toMatch(/genuine customer until shown otherwise/); expect(b.caution).toBeNull();
    expect([a.identifierState, a.otherOpenCasesForSameIdentifier]).toEqual(["held, no owner", 1]);
  });
  it("never returns the identifier, its hash, the full phone number, the real name, or anything identifying another account", async () => {
    seed(); const r = await req("GET", "/identity-conflicts/k2", IDENTITY_PERMISSION); const all = JSON.stringify(r.body);
    expect(all).not.toContain(HASH.slice(0, 20)); expect(all).not.toContain("Ngozi"); expect(all).not.toContain("Okafor"); expect(all).not.toContain("+2348033334444"); expect(all).not.toContain(U1); expect(all).not.toContain("hash");
  });
  it("needs the identity-review permission, and an unknown case is a plain 404", async () => {
    seed(); expect((await req("GET", "/identity-conflicts/k1", RECOVERY_PERMISSION)).status).toBe(403); expect((await req("GET", "/identity-conflicts/nope", IDENTITY_PERMISSION)).status).toBe(404);
  });
});

describe("identity-conflict resolution", () => {
  it("only the two defined outcomes, with a reason; the reviewer's own id is passed so the database can refuse self-review and replays", async () => {
    expect((await req("POST", "/identity-conflicts/k1/resolve", IDENTITY_PERMISSION, { outcome: "merge_accounts", reason: "a perfectly good reason" })).status).toBe(400);
    expect((await req("POST", "/identity-conflicts/k1/resolve", IDENTITY_PERMISSION, { outcome: "keep_existing", reason: "no" })).status).toBe(400);
    h.rpcAnswer = { outcome: "resolved" };
    // Stage 3 (Batch 2): assigning a disputed identity is disabled until an independent reviewer exists: refused in the route, and the database refuses it too.
    const assign = await req("POST", "/identity-conflicts/k1/resolve", IDENTITY_PERMISSION, { outcome: "assign_held_to_claimant", reason: "legacy duplicate verified in person" }, "rev-2");
    expect([assign.status, assign.body.code]).toEqual([403, "independent_review_required"]); expect(h.rpcCalls).toHaveLength(0);
    const ok = await req("POST", "/identity-conflicts/k1/resolve", IDENTITY_PERMISSION, { outcome: "keep_existing", reason: "legacy duplicate reviewed, no reassignment" }, "rev-2");
    expect([ok.status, ok.body.outcome]).toEqual([200, "resolved"]); expect(h.rpcCalls[0]).toMatchObject({ fn: "resolve_identity_conflict", args: { p_case_id: "k1", p_reviewer: "rev-2", p_outcome: "keep_existing" } });
    h.rpcAnswer = { outcome: "already_resolved" }; expect((await req("POST", "/identity-conflicts/k1/resolve", IDENTITY_PERMISSION, { outcome: "keep_existing", reason: "replayed resolution attempt" })).status).toBe(409);
    h.rpcAnswer = { outcome: "self_review_forbidden" }; expect((await req("POST", "/identity-conflicts/k1/resolve", IDENTITY_PERMISSION, { outcome: "keep_existing", reason: "reviewing my own case" })).status).toBe(403);
  });
});

describe("recovery permissions cannot touch customer funds (source guards)", () => {
  const src = (...p: string[]) => fs.readFileSync(path.join(__dirname, "..", "..", "src", ...p), "utf8");
  it("the two permission keys are used only in routes/adminRecovery.ts", () => {
    const hits: string[] = [];
    const walk = (dir: string) => { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const p = path.join(dir, e.name); if (e.isDirectory()) walk(p); else if (p.endsWith(".ts") && /review_account_recovery|review_identity_conflicts/.test(fs.readFileSync(p, "utf8"))) hits.push(path.relative(path.join(__dirname, "..", "..", "src"), p).replace(/\\/g, "/")); } };
    walk(path.join(__dirname, "..", "..", "src"));
    // Stage 3 Batch 2: the role CATALOG lists the permission names (a definition, not an enforcement point); enforcement must still be only in routes/adminRecovery.ts.
    expect(hits.filter(h => h !== "config/adminRoleCatalog.ts")).toEqual(["routes/adminRecovery.ts"]);
  });
  it("the review router imports no ledger, wallet, payment, treasury or transaction code and calls no money function", () => {
    const s = src("routes", "adminRecovery.ts");
    expect(s).not.toMatch(/from "\.\.\/lib\/(ledger|payments|treasury|outwardPayments|withdrawalRelease|feeReversal|payoutEngine|platformAccounts|transactions?)"/);
    expect(s).not.toMatch(/process_ledger|process_wallet|process_platform|guarded_process|debitAccount|creditAccount|transferBetweenAccounts/);
    // the identity-evidence view only READS balances / transactions (to warn that a case has financial history); it can never write to a money table
    expect(s).not.toMatch(/\.from\("(accounts|ledger_entries|transactions|account_pins|group_members|devices|profiles|users|identity_claims)"\)\s*\.(update|insert|delete|upsert)/);
    expect([...s.matchAll(/\.from\("(accounts|ledger_entries|transactions)"\)\s*\.(\w+)/g)].map(m => m[2])).toEqual(["select", "select"].slice(0, [...s.matchAll(/\.from\("(accounts|ledger_entries|transactions)"\)/g)].length));
    expect([...s.matchAll(/\.rpc\("([a-z_]+)"/g)].map(m => m[1]).sort()).toEqual(["decide_account_recovery_case", "open_account_recovery_case", "resolve_identity_conflict"].sort());
  });
  it("the review router is mounted under /admin (so the admin guard, MFA and limiter apply) and the PIN reset consumes an approval through the database function", () => {
    const idx = src("index.ts"); expect(idx).toMatch(/app\.use\("\/admin\/review", adminRecoveryRoutes\)/);
    const guards = fs.readFileSync(path.join(__dirname, "..", "..", "src", "middleware", "adminGuard.ts"), "utf8"); expect(guards).toMatch(/ADMIN_GUARDED_PATHS = \[[^\]]*"\/admin"/);
    expect(src("lib", "accountRecovery.ts")).toMatch(/rpc\("complete_account_recovery_case"/);
  });
});
