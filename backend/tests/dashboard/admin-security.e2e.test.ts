import crypto from "crypto";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { supabase, createAuthClient } from "../../src/lib/supabase";
import { hasSecondFactor } from "../../src/lib/adminMfa";
import { createTestUser } from "../helpers/testUser";
import { startAdminApp, createTestAdmin, deactivateTestAdmins, login, call, totp, type TestAdmin } from "../helpers/adminApp";

// End-to-end: real HTTP, the production guard chain, real Supabase Auth, real
// database. Proves who can do what, that every sensitive attempt is audited,
// that MFA is enforced when required, and that large reversals need a second
// admin. Test admins are deactivated afterwards (active admins get real alerts).

let base: string;
let stop: () => void;
const admins: TestAdmin[] = [];
let plain: TestAdmin;      // active admin, no useful permissions
let system: TestAdmin;     // manage_system + log_actions
let alice: TestAdmin;      // reverse_transactions (maker)
let bob: TestAdmin;        // reverse_transactions (checker)
let aml: TestAdmin;        // manage_aml_cases
let tokens: Record<string, string> = {};

beforeAll(async () => {
  process.env.ADMIN_REQUIRE_MFA = "false";
  process.env.ADMIN_APPROVAL_THRESHOLD_NGN = "0";
  ({ base, stop } = await startAdminApp());
  plain = await createTestAdmin("plain", {});
  system = await createTestAdmin("system", { manage_system: true, log_actions: true });
  alice = await createTestAdmin("alice", { reverse_transactions: true });
  bob = await createTestAdmin("bob", { reverse_transactions: true });
  aml = await createTestAdmin("aml", { manage_aml_cases: true });
  admins.push(plain, system, alice, bob, aml);
  for (const [k, a] of Object.entries({ plain, system, alice, bob, aml })) tokens[k] = (await login(a)).accessToken;
}, 180_000);

afterAll(async () => {
  stop();
  await deactivateTestAdmins(admins);
  delete process.env.ADMIN_REQUIRE_MFA;
  delete process.env.ADMIN_APPROVAL_THRESHOLD_NGN;
});

const auditRows = async (actorId: string, actionType: string) =>
  (await supabase.from("admin_actions").select("id, metadata, reason").eq("actor_id", actorId).eq("action_type", actionType)).data ?? [];

describe("who can reach admin routes", () => {
  it("rejects no token (401) and a non-admin user (403)", async () => {
    expect((await call(base, null)("GET", "/admin/ops/me")).status).toBe(401);
    const customer = await createTestUser("not-an-admin");
    const { accessToken } = await login(customer);
    expect((await call(base, accessToken)("GET", "/admin/ops/me")).status).toBe(403);
  }, 60_000);

  it("tells the dashboard the admin's role and permissions", async () => {
    const r = await call(base, tokens.alice)("GET", "/admin/ops/me");
    expect(r.status).toBe(200);
    expect(r.body.permissions).toEqual(["reverse_transactions"]);
    expect(r.body.superAdmin).toBe(false);
  });
});

describe("mutating job/analytics/reconciliation routes need manage_system", () => {
  it("refuses an admin without it, records the refusal, and still lets them read", async () => {
    const denied = await call(base, tokens.plain)("POST", "/scheduler/trigger/anything");
    expect(denied.status).toBe(403);
    expect(denied.body.error).toMatch(/manage_system/);
    expect((await auditRows(plain.userId, "system_operation_denied")).length).toBe(1);
    expect((await call(base, tokens.plain)("GET", "/scheduler/status")).status).toBe(200);
  });

  it("allows an admin with it and audits the outcome", async () => {
    const ok = await call(base, tokens.system)("POST", "/scheduler/trigger/anything");
    expect(ok.status).toBe(200);
    await new Promise((r) => setTimeout(r, 500)); // the audit row is written on response finish
    const rows = await auditRows(system.userId, "system_operation");
    expect(rows.length).toBe(1);
    expect(rows[0].metadata).toMatchObject({ method: "POST", path: "/scheduler/trigger/anything", status: 200 });
  });
});

describe("restricted reads", () => {
  it("the audit trail needs log_actions", async () => {
    expect((await call(base, tokens.plain)("GET", "/admin/audit")).status).toBe(403);
    expect((await call(base, tokens.system)("GET", "/admin/audit?limit=5")).status).toBe(200);
    expect((await call(base, tokens.plain)("GET", "/admin/audit/system")).status).toBe(403);
  });
  it("AML cases need manage_aml_cases (tipping-off protection)", async () => {
    expect((await call(base, tokens.plain)("GET", "/admin/aml/cases")).status).toBe(403);
    expect((await call(base, tokens.aml)("GET", "/admin/aml/cases")).status).toBe(200);
  });
  it("user search text cannot alter the query", async () => {
    const r = await call(base, tokens.plain)("GET", `/admin/users?search=${encodeURIComponent("x%,user_id.neq.0),(full_name.ilike.%")}`);
    expect(r.status).toBe(200);
    expect(r.body.users.length).toBe(0);
  });
});

describe("large reversals need a second admin (maker-checker)", () => {
  let txId: string;
  beforeAll(async () => {
    process.env.ADMIN_APPROVAL_THRESHOLD_NGN = "1000";
    const customer = await createTestUser("approval-target");
    txId = crypto.randomUUID();
    const { error } = await supabase.from("transactions").insert({ id: txId, transaction_type: "deposit", status: "success", total_amount: 5000, currency: "NGN", initiated_by: customer.userId, reference: `ZZT-APPROVAL-${Date.now()}` });
    if (error) throw new Error(error.message);
  });
  afterAll(async () => {
    process.env.ADMIN_APPROVAL_THRESHOLD_NGN = "0";
    // The synthetic deposit has no ledger entry; mark it failed so it never reads as a reconciliation incident.
    await supabase.from("transactions").update({ status: "failed", metadata: { note: "synthetic test row from the approvals test; no money moved" } }).eq("id", txId);
  });

  it("blocks the first attempt and records a request", async () => {
    const r = await call(base, tokens.alice)("POST", `/admin/transactions/${txId}/reverse`, { reason: "customer asked" });
    expect(r.status).toBe(409);
    expect(r.body).toMatchObject({ approvalRequired: true, approvalStatus: "requested" });
    expect((await auditRows(alice.userId, "approval_requested")).length).toBe(1);
  });

  it("a repeat attempt is still pending and does not create a second request", async () => {
    const r = await call(base, tokens.alice)("POST", `/admin/transactions/${txId}/reverse`, { reason: "customer asked" });
    expect(r.status).toBe(409);
    expect(r.body.approvalStatus).toBe("pending");
    expect((await auditRows(alice.userId, "approval_requested")).length).toBe(1);
  });

  it("the requester cannot approve their own request; the other admin sees and approves it", async () => {
    const list = await call(base, tokens.alice)("GET", "/admin/ops/approvals");
    const mine = list.body.pending.find((p: any) => p.targetId === txId);
    expect(mine).toBeTruthy();
    expect(mine.canDecide).toBe(false);
    expect((await call(base, tokens.alice)("POST", `/admin/ops/approvals/${mine.requestId}/approve`, { reason: "self" })).status).toBe(403);

    const bobList = await call(base, tokens.bob)("GET", "/admin/ops/approvals");
    expect(bobList.body.pending.find((p: any) => p.requestId === mine.requestId).canDecide).toBe(true);
    expect((await call(base, tokens.bob)("POST", `/admin/ops/approvals/${mine.requestId}/approve`, { reason: "verified with customer" })).status).toBe(200);
    expect((await call(base, tokens.bob)("POST", `/admin/ops/approvals/${mine.requestId}/approve`, { reason: "again" })).status).toBe(409);
  });

  it("after approval the maker's retry gets past the gate", async () => {
    const r = await call(base, tokens.alice)("POST", `/admin/transactions/${txId}/reverse`, { reason: "customer asked" });
    expect(r.body.approvalRequired).toBeUndefined();          // the gate let it through
    expect(r.status).not.toBe(409);                           // (a deposit is then refused for its own type reasons)
  });

  it("an amount below the threshold needs no approval", async () => {
    process.env.ADMIN_APPROVAL_THRESHOLD_NGN = "1000000";
    const r = await call(base, tokens.alice)("POST", `/admin/transactions/${txId}/reverse`, { reason: "small" });
    expect(r.body.approvalRequired).toBeUndefined();
    process.env.ADMIN_APPROVAL_THRESHOLD_NGN = "1000";
  });

  it("a decision needs a reason, and an admin without the permission cannot decide", async () => {
    expect((await call(base, tokens.plain)("GET", "/admin/ops/approvals")).status).toBe(403);
    expect((await call(base, tokens.bob)("POST", `/admin/ops/approvals/${crypto.randomUUID()}/approve`, {})).status).toBe(400);
    expect((await call(base, tokens.bob)("POST", `/admin/ops/approvals/${crypto.randomUUID()}/approve`, { reason: "x" })).status).toBe(404);
  });
});

describe("multi-factor authentication", () => {
  it("is enforced when required, can be enrolled, and the second factor unlocks admin routes", async () => {
    process.env.ADMIN_REQUIRE_MFA = "true";
    try {
      const first = await login(system);
      const asPassword = call(base, first.accessToken);

      // A password-only session is refused everywhere under /admin.
      const blocked = await asPassword("GET", "/admin/ops/me");
      expect(blocked.status).toBe(403);
      expect(blocked.body.mfaRequired).toBe(true);

      // ...but the MFA endpoints are reachable so the admin can enrol.
      const status = await asPassword("GET", "/admin-mfa/status");
      expect(status.body).toMatchObject({ required: true, sessionVerified: false, enrolled: false });
      const enroll = await asPassword("POST", "/admin-mfa/enroll");
      expect(enroll.status).toBe(200);
      expect(enroll.body.qrCode).toBeTruthy();
      expect(enroll.body.secret).toBeTruthy();

      // A wrong code is refused and audited.
      const wrong = await asPassword("POST", "/admin-mfa/verify", { factorId: enroll.body.factorId, code: "000000" });
      expect(wrong.status).toBe(401);
      expect((await auditRows(system.userId, "mfa_failed")).length).toBeGreaterThanOrEqual(1);

      // The right code finishes enrolment and returns a session that carries aal2.
      let verified = await asPassword("POST", "/admin-mfa/verify", { factorId: enroll.body.factorId, code: totp(enroll.body.secret) });
      if (verified.status !== 200) verified = await asPassword("POST", "/admin-mfa/verify", { factorId: enroll.body.factorId, code: totp(enroll.body.secret, Date.now() + 30_000) });
      expect(verified.status).toBe(200);
      const aal2 = call(base, verified.body.accessToken);
      const ok = await aal2("GET", "/admin/ops/me");
      expect(ok.status).toBe(200);
      expect((await aal2("GET", "/admin-mfa/status")).body).toMatchObject({ sessionVerified: true, enrolled: true });

      // The silent token refresh the dashboard does every hour must keep the second factor.
      const refreshed = await createAuthClient().auth.refreshSession({ refresh_token: verified.body.refreshToken });
      expect(hasSecondFactor(refreshed.data.session?.access_token)).toBe(true);

      // A brand-new password login is back to aal1 and is refused again until the code is entered.
      const second = await login(system);
      expect((await call(base, second.accessToken)("GET", "/admin/ops/me")).status).toBe(403);
      const st2 = await call(base, second.accessToken)("GET", "/admin-mfa/status");
      expect(st2.body.enrolled).toBe(true);
      const again = await call(base, second.accessToken)("POST", "/admin-mfa/verify", { factorId: st2.body.factors[0].id, code: totp(enroll.body.secret, Date.now() + 30_000) });
      const code2 = again.status === 200 ? again : await call(base, second.accessToken)("POST", "/admin-mfa/verify", { factorId: st2.body.factors[0].id, code: totp(enroll.body.secret) });
      expect(code2.status).toBe(200);
      expect((await call(base, code2.body.accessToken)("GET", "/admin/ops/me")).status).toBe(200);
    } finally {
      process.env.ADMIN_REQUIRE_MFA = "false";
    }
  }, 120_000);

  it("a non-admin cannot use the MFA endpoints", async () => {
    const customer = await createTestUser("mfa-not-admin");
    const { accessToken } = await login(customer);
    expect((await call(base, accessToken)("GET", "/admin-mfa/status")).status).toBe(403);
  }, 60_000);
});
