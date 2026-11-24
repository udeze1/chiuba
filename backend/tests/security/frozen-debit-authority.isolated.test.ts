import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { hasPermission } from "../../src/lib/security";
import {
  FROZEN_DEBIT_KEY, FROZEN_DEBIT_ROLE_TEMPLATE, FROZEN_DEBIT_DBA_ONLY_MESSAGE, containsFrozenDebitKey, refuseFrozenDebitPermissionGrant, refuseFrozenDebitRoleAssignment,
  holdsFrozenDebitAuthority, requesterFromSession, planAuthorisation, FROZEN_DEBIT_PERMITTED_USE, consumptionPermittedFor, __setPermittedUseForTests,
} from "../../src/lib/frozenDebitAuthority";

// ISOLATED (A1-A3, Day 78). The API-side policy for the frozen-debit authority: a dedicated least-privilege role, an explicit (never wildcard) permission, a protected key that the API can never grant or assign, a requester taken only from the
// session, and a plan that fails closed with fewer than two holders. NO real administrator, role or assignment exists in any of this. The DATABASE side (identity verification, CG054/CG055, single use, concurrency) is proved by
// tests/security/frozen-debit-authority-identity.live.test.ts on the disposable database.
const ROOT = path.resolve(__dirname, "../..");
const A = "11111111-1111-4111-8111-111111111111", B = "22222222-2222-4222-8222-222222222222", C = "33333333-3333-4333-8333-333333333333";

describe("A1: a dedicated role holding ONLY the protected key", () => {
  it("the template has exactly one permission, the key, and no wildcard", () => {
    expect(FROZEN_DEBIT_ROLE_TEMPLATE.permissions).toEqual({ authorise_frozen_debit: true });
    expect(Object.keys(FROZEN_DEBIT_ROLE_TEMPLATE.permissions)).toHaveLength(1);
    expect(FROZEN_DEBIT_ROLE_TEMPLATE.name).not.toMatch(/finance|reconciliation/i);
  });
  it("the key is checked EXPLICITLY: wildcard roles, the string \"true\", other keys and no role do not hold it; hasPermission would have let a wildcard through", () => {
    expect(holdsFrozenDebitAuthority({ permissions: { authorise_frozen_debit: true } })).toBe(true);
    expect(holdsFrozenDebitAuthority({ permissions: { "*": true } })).toBe(false);
    expect(holdsFrozenDebitAuthority({ permissions: { all: true } })).toBe(false);
    expect(holdsFrozenDebitAuthority({ permissions: { authorise_frozen_debit: "true" } })).toBe(false);
    expect(holdsFrozenDebitAuthority({ permissions: { reverse_transactions: true, release_withdrawal: true } })).toBe(false);
    expect(holdsFrozenDebitAuthority(null)).toBe(false); expect(holdsFrozenDebitAuthority(undefined)).toBe(false);
    expect(hasPermission({ permissions: { "*": true } }, FROZEN_DEBIT_KEY)).toBe(true);           // the reason the explicit check exists
  });
  it("the key can never be granted or assigned through the API (role creation/edit, invitation, role change); removing it and editing other permissions stay possible", () => {
    expect(refuseFrozenDebitPermissionGrant({ authorise_frozen_debit: true }, {})).toBe(FROZEN_DEBIT_DBA_ONLY_MESSAGE);
    expect(refuseFrozenDebitPermissionGrant({ authorise_frozen_debit: "true" }, { reverse_transactions: true })).toBe(FROZEN_DEBIT_DBA_ONLY_MESSAGE);
    expect(refuseFrozenDebitPermissionGrant({ authorise_frozen_debit: true, reverse_transactions: true }, undefined)).toBe(FROZEN_DEBIT_DBA_ONLY_MESSAGE);
    expect(refuseFrozenDebitPermissionGrant({ reverse_transactions: true }, { authorise_frozen_debit: true })).toBeNull();            // removal allowed
    expect(refuseFrozenDebitPermissionGrant({ authorise_frozen_debit: true, view_x: true }, { authorise_frozen_debit: true })).toBeNull();   // keeping it while editing others is not an increase
    expect(refuseFrozenDebitPermissionGrant({ reverse_transactions: true }, {})).toBeNull();
    expect(refuseFrozenDebitRoleAssignment({ authorise_frozen_debit: true })).toBe(FROZEN_DEBIT_DBA_ONLY_MESSAGE);
    expect(refuseFrozenDebitRoleAssignment({ reverse_transactions: true })).toBeNull();
    expect(containsFrozenDebitKey({ authorise_frozen_debit: true })).toBe(true); expect(containsFrozenDebitKey({})).toBe(false);
  });
  it("the three staff-administration paths consult the refusal (invitation, role change, role permission edit) and finance_reconciliation is not widened", () => {
    const s = fs.readFileSync(path.join(ROOT, "src/routes/adminStaff.ts"), "utf8");
    // R-01 (Day 106): the release set uses the HEAD adminStaff.ts with ONLY the three A1 refusals added, so the invitation site names its role `r` there; the requirement (each of the three paths chains the frozen-debit refusal) is unchanged.
    expect(s).toMatch(/refuseProtectedRoleAssignment\(((?:role|r)\.permissions)\) \?\? refuseFrozenDebitRoleAssignment\(\1\)/);
    expect(s).toMatch(/refuseProtectedRoleAssignment\((target\.permissions|\(target as [^)]*\)\?\.permissions)\) \?\? refuseFrozenDebitRoleAssignment\(\1\)/);
    expect(s).toMatch(/refuseProtectedPermissionGrant\(.*\) \?\? refuseFrozenDebitPermissionGrant\(/);
    for (const f of ["supabase/migrations/20261110120000_staff_administration.sql"]) {
      const m = fs.readFileSync(path.join(ROOT, "..", f), "utf8"); expect(m).not.toMatch(/authorise_frozen_debit/);
    }
  });
});

describe("A2: two individually named holders; fail closed", () => {
  it("fewer than two distinct holders (none, one, the same person twice) makes the authorisation unavailable: it never pretends the requirement is met", () => {
    for (const holders of [[], [A], [A, A]]) {
      const r = planAuthorisation({ sessionRequesterId: A, approverId: B, holders });
      expect(r).toMatchObject({ ok: false, code: "unavailable_fewer_than_two_holders" });
    }
  });
  it("nobody is created or assigned by the code: no invented identity, no seed of people, no wildcard grant anywhere in the module", () => {
    const src = fs.readFileSync(path.join(ROOT, "src/lib/frozenDebitAuthority.ts"), "utf8").split("\n").filter((l) => !l.trim().startsWith("//")).join("\n");
    expect(src).not.toMatch(/\.insert\(|\.rpc\(|supabase|admin_users|createUser|"\*"\s*:\s*true/);
    // R-01 (Day 107): the A5 role-seed proposal is EXCLUDED from the release candidate (A5 stays disabled, nothing is seeded). When that file is present anywhere it must still seed nobody; when it is not shipped there is nothing to check.
    const seedPath = path.join(ROOT, "../supabase/proposed/20261126130000_frozen_debit_role_seed.sql");
    if (fs.existsSync(seedPath)) {
      const seed = fs.readFileSync(seedPath, "utf8").replace(/--.*$/gm, "");
      expect(seed).not.toMatch(/admin_users/i); expect(seed).not.toMatch(/"\*"|"all"/);
    }
  });
});

describe("A3: requester and approver are always two different, verified people", () => {
  const holders = [A, B, C];
  it("a valid plan: requester from the session, approver another holder", () => {
    expect(planAuthorisation({ sessionRequesterId: A, approverId: B, holders })).toEqual({ ok: true, requesterId: A, approverId: B });
  });
  it("the same administrator in both roles (two sessions, one person) is refused; there is no sole-founder exception", () => {
    expect(planAuthorisation({ sessionRequesterId: A, approverId: A, holders })).toMatchObject({ ok: false, code: "same_person" });
    const src = fs.readFileSync(path.join(ROOT, "src/lib/frozenDebitAuthority.ts"), "utf8").split(/\r?\n/).filter((l) => !l.trim().startsWith("//")).join("\n");
    expect(src).not.toMatch(/sole.?founder|founderOverride|skipApproval|allowSame/i);
  });
  it("a requester or approver who is not an active holder (wildcard, inactive, unrelated role: none of them is in the holders list) is refused", () => {
    expect(planAuthorisation({ sessionRequesterId: "99999999-9999-4999-8999-999999999999", approverId: B, holders })).toMatchObject({ ok: false, code: "requester_not_a_holder" });
    expect(planAuthorisation({ sessionRequesterId: A, approverId: "99999999-9999-4999-8999-999999999999", holders })).toMatchObject({ ok: false, code: "approver_not_a_holder" });
    expect(planAuthorisation({ sessionRequesterId: A, approverId: null, holders })).toMatchObject({ ok: false, code: "approver_not_a_holder" });
    expect(planAuthorisation({ sessionRequesterId: null, approverId: B, holders })).toMatchObject({ ok: false, code: "requester_not_authenticated" });
  });
  it("a client-supplied requester identity is IGNORED: the requester is the authenticated session, whatever the body says", () => {
    expect(requesterFromSession({ userId: A, body: { requesterId: B, requester_id: B, requestedBy: B } })).toBe(A);
    expect(requesterFromSession({ userId: null, body: { requesterId: B } })).toBeNull();
    expect(requesterFromSession({ body: { requesterId: B } })).toBeNull();
    expect(requesterFromSession({ userId: "", body: { requesterId: B } })).toBeNull();
  });
  it("the database layer re-verifies both identities and fails closed (proposed migration, proved live on the disposable database)", () => {
    const m = fs.readFileSync(path.join(ROOT, "../supabase/proposed/20261126130000_frozen_debit_authority_identity.sql"), "utf8");
    expect(m).toMatch(/ERRCODE = 'CG054'/); expect(m).toMatch(/ERRCODE = 'CG055'/); expect(m).toMatch(/\(r\.permissions -> 'authorise_frozen_debit'\) = 'true'::jsonb/);
    expect(m).toMatch(/count\(DISTINCT user_id\) FROM public\.frozen_debit_holders\(\)\) < 2/); expect(m).toMatch(/REVOKE ALL ON FUNCTION public\.frozen_debit_holders\(\) FROM PUBLIC, anon, authenticated, service_role/);
  });
});

describe("A5: what an authorised frozen debit may be used for: NOTHING (consumption stays disabled)", () => {
  it("the permitted-use set is EMPTY, so no transaction type can be consumed, whatever the deployment setting says", () => {
    expect(FROZEN_DEBIT_PERMITTED_USE).toEqual([]);
    for (const type of ["withdrawal", "airtime", "data", "bill", "transfer", "contribution", "deposit", "fee", "reversal", "refund", "payout"]) expect(consumptionPermittedFor(type, [type, "withdrawal", "bill"]), type).toBe(false);
  });
  it("enabling a type needs BOTH the reviewed constant and the deployment setting; the test-only setter refuses to run outside tests", () => {
    __setPermittedUseForTests(["withdrawal"]);
    expect(consumptionPermittedFor("withdrawal", ["withdrawal"])).toBe(true); expect(consumptionPermittedFor("withdrawal", [])).toBe(false); expect(consumptionPermittedFor("bill", ["bill"])).toBe(false);
    __setPermittedUseForTests([]);
    const was = process.env.NODE_ENV; process.env.NODE_ENV = "production";
    try { expect(() => __setPermittedUseForTests(["withdrawal"])).toThrow(/reviewed code change/); } finally { process.env.NODE_ENV = was; }
    expect(consumptionPermittedFor("withdrawal", ["withdrawal"])).toBe(false);
  });
  it("the constant in source is an empty array literal (a reviewed change is the only way to add a type)", () => {
    const s = fs.readFileSync(path.join(ROOT, "src/lib/frozenDebitAuthority.ts"), "utf8"); expect(s).toContain("export const FROZEN_DEBIT_PERMITTED_USE: readonly string[] = [];");
  });
});
