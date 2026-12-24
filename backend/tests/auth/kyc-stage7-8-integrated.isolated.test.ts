import { describe, it, expect, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";

// ISOLATED: KYC Stage 7 and Stage 8. Synthetic data and stubs only; no database, no provider, no network.
//  A. the daily exception report (Stage 7): read-only, no personal data, honest about what it could not read.
//  B. the account-deletion guard (Stage 8 scenario 17): every unsettled obligation blocks deletion; the route checks before it bans or scrubs; the scrub function removes no row.
//  C. scenario traceability (Stage 8): each of the 20 scenarios still maps to a real, existing test. A renamed or deleted test breaks this file, so the matrix cannot silently rot.
// Scenario 20 (identity-record recovery and backups) has no automated test by design: it is a documented procedure whose restore verification is OPERATIONAL VALIDATION OUTSTANDING.

import { collectKycDailyExceptions, formatKycDailyExceptions, type ExceptionReader } from "../../src/lib/kycDailyExceptions";

const NOW = new Date("2026-12-02T12:00:00.000Z");
const hoursAgo = (h: number) => new Date(NOW.getTime() - h * 3_600_000).toISOString();

type Rows = Record<string, Array<Record<string, unknown>> | "error">;
function stubReader(rows: Rows) {
  const calls: Array<{ table: string; method: string }> = [];
  const reader: ExceptionReader = {
    from(table: string) {
      const state = { table };
      const q: any = new Proxy({}, {
        get(_t, prop: string) {
          if (prop === "then") {
            const r = rows[state.table];
            const result = r === "error" || r === undefined ? { data: null, error: { code: "42P01" } } : { data: r, error: null };
            return (res: (v: unknown) => unknown) => Promise.resolve(result).then(res);
          }
          calls.push({ table: state.table, method: prop });
          return () => q;
        },
      });
      return q;
    },
  };
  return { reader, calls };
}

describe("A. daily exception report (Stage 7)", () => {
  const SECRET_NAME = "Adaeze Okonkwo", SECRET_HASH = "a".repeat(64), SECRET_PHONE = "+2348031234567", SECRET_BVN = "22212345678";
  const rows: Rows = {
    kyc_profiles: [
      { user_id: "aaaaaaaa-1111-4111-8111-111111111111", kyc_status: "sanctions_review", updated_at: hoursAgo(30), submitted_at: hoursAgo(31), rejection_reason: null, rejected_at: null, full_name: SECRET_NAME, bvn_hash: SECRET_HASH },
      { user_id: "bbbbbbbb-2222-4222-8222-222222222222", kyc_status: "sanctions_review", updated_at: hoursAgo(5), submitted_at: hoursAgo(6), rejection_reason: null, rejected_at: null, phone: SECRET_PHONE },
    ],
    identity_conflict_cases: [{ id: "cccccccc-3333-4333-8333-333333333333", kind: "held_legacy_duplicate", opened_at: hoursAgo(500), identifier_hash: SECRET_HASH, bvn: SECRET_BVN }],
    kyc_provider_interactions: [
      { operation: "identity_lookup", idempotency_key: "kyc1:identity_lookup:x", attempt_number: 1, phase: "started", kyc_outcome: "pending", failure_class: null, requested_at: hoursAgo(2), subject_user_id: "dddddddd-4444-4444-8444-444444444444" },
      { operation: "liveness", idempotency_key: "kyc1:liveness:y", attempt_number: 1, phase: "started", kyc_outcome: "pending", failure_class: null, requested_at: hoursAgo(3), subject_user_id: "eeeeeeee-5555-4555-8555-555555555555" },
      { operation: "liveness", idempotency_key: "kyc1:liveness:y", attempt_number: 1, phase: "finished", kyc_outcome: "unavailable", failure_class: "timeout", requested_at: hoursAgo(3), subject_user_id: "eeeeeeee-5555-4555-8555-555555555555" },
    ],
    admin_audit_fallback: [],
  };

  it("counts each exception, lists the oldest first, and names customers only by an eight-character prefix", async () => {
    const { reader } = stubReader({ ...rows, kyc_profiles: [...(rows.kyc_profiles as Array<Record<string, unknown>>)].reverse() }); // youngest first on purpose: only a real sort puts the oldest first
    const rep = await collectKycDailyExceptions(reader, NOW);
    const by = Object.fromEntries(rep.sections.map(s => [s.key, s]));
    expect(by.sanctions_holds.count).toBe(2);
    expect(by.sanctions_holds.shown.map(i => i.ref)).toEqual(["aaaaaaaa", "bbbbbbbb"]); // the 30 h item before the 5 h item
    expect(by.sanctions_holds.shown[0].ageHours).toBe(30);
    expect(by.open_identity_conflicts.count).toBe(1);
    expect(by.unreplayed_audit_fallback.count).toBe(0);
    // the started-with-no-finished lookup and the finished-unavailable liveness are both reported; the started liveness that DID finish is not double counted
    expect(by.provider_history.count).toBe(2);
    expect(rep.needsAttention).toBe(true);
  });

  it("never carries a name, hash, phone or identity number into the report or its text", async () => {
    const { reader } = stubReader(rows);
    const rep = await collectKycDailyExceptions(reader, NOW);
    const text = JSON.stringify(rep) + formatKycDailyExceptions(rep);
    for (const secret of [SECRET_NAME, SECRET_HASH, SECRET_PHONE, SECRET_BVN]) expect(text).not.toContain(secret);
    expect(text).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-/); // no full record id either
  });

  it("is read-only: it only selects (no insert, update, delete, upsert or rpc is ever requested)", async () => {
    const { reader, calls } = stubReader(rows);
    await collectKycDailyExceptions(reader, NOW);
    const methods = new Set(calls.map(c => c.method));
    for (const forbidden of ["insert", "update", "delete", "upsert", "rpc"]) expect(methods.has(forbidden)).toBe(false);
    expect(methods.has("select")).toBe(true);
    expect(fs.readFileSync(path.resolve(__dirname, "../../src/lib/kycDailyExceptions.ts"), "utf8")).not.toMatch(/\.(insert|update|delete|upsert|rpc)\s*\(/);
  });

  it("a table that cannot be read is UNAVAILABLE (unknown), never reported as zero, and the report says so", async () => {
    const { reader } = stubReader({ ...rows, kyc_provider_interactions: "error", admin_audit_fallback: "error" });
    const rep = await collectKycDailyExceptions(reader, NOW);
    expect(rep.unavailableSections.sort()).toEqual(["provider_history", "unreplayed_audit_fallback"]);
    const s = rep.sections.find(x => x.key === "provider_history")!;
    expect(s.state).toBe("unavailable");
    expect(formatKycDailyExceptions(rep)).toContain("UNAVAILABLE (unknown, not zero)");
    expect(rep.needsAttention).toBe(true);
  });

  it("an empty system reports nothing needing attention and says an empty provider history is expected while durable history is off", async () => {
    const { reader } = stubReader({ kyc_profiles: [], identity_conflict_cases: [], kyc_provider_interactions: [], admin_audit_fallback: [] });
    const rep = await collectKycDailyExceptions(reader, NOW);
    expect(rep.needsAttention).toBe(false);
    expect(rep.sections.every(s => s.state === "ok" && s.count === 0)).toBe(true);
    expect(formatKycDailyExceptions(rep)).toContain("Nothing needs attention");
  });

  it("a rejection with no recorded reason is an exception; one with a reason is not", async () => {
    const { reader } = stubReader({ ...rows, kyc_profiles: [
      { user_id: "11111111-aaaa-4aaa-8aaa-aaaaaaaaaaaa", kyc_status: "rejected", rejected_at: hoursAgo(10), rejection_reason: null, updated_at: hoursAgo(10), submitted_at: hoursAgo(11) },
      { user_id: "22222222-aaaa-4aaa-8aaa-aaaaaaaaaaaa", kyc_status: "rejected", rejected_at: hoursAgo(9), rejection_reason: "document unreadable", updated_at: hoursAgo(9), submitted_at: hoursAgo(10) },
    ] });
    const rep = await collectKycDailyExceptions(reader, NOW);
    expect(rep.sections.find(s => s.key === "rejected_without_reason")!.count).toBe(1);
  });

  it("invents no threshold: no age comparison against a number exists in the report source", () => {
    const src = fs.readFileSync(path.resolve(__dirname, "../../src/lib/kycDailyExceptions.ts"), "utf8");
    expect(src).not.toMatch(/ageHours\s*[<>]=?\s*\d/);
  });
});

// B. Account deletion guard ------------------------------------------------------------------------------------------------------------------------------------
const g = vi.hoisted(() => ({
  account: { balance: 0, account_number: "9000000001" } as { balance: number; account_number: string } | null,
  pending: 0, suspense: 0, memberships: [] as unknown[], debt: { hasOutstanding: false, totalOutstanding: 0, debtCount: 0 }, txIds: [] as Array<{ id: string }>, disputes: 0,
}));
vi.mock("../../src/lib/groupAccounts", () => ({ getUserAccount: async () => g.account }));
vi.mock("../../src/lib/emergencyFundDebt", () => ({ getOutstandingDebtSummary: async () => g.debt }));
vi.mock("../../src/lib/supabase", () => {
  const make = (table: string) => {
    const f: Record<string, unknown> = {};
    const q: any = new Proxy({}, { get(_t, prop: string) {
      if (prop === "then") return (res: (v: unknown) => unknown) => {
        let r: { data?: unknown; count?: number; error: null };
        if (table === "transactions" && f.kind === "pending") r = { count: g.pending, error: null };
        else if (table === "transactions" && f.kind === "suspense") r = { count: g.suspense, error: null };
        else if (table === "transactions") r = { data: g.txIds, error: null };
        else if (table === "group_members") r = { data: g.memberships, error: null };
        else if (table === "chargeback_cases") r = { count: g.disputes, error: null };
        else r = { data: [], error: null };
        return Promise.resolve(r).then(res);
      };
      return (...a: unknown[]) => { if (prop === "in" && a[0] === "status") f.kind = "pending"; if (prop === "eq" && a[0] === "transaction_type") f.kind = "suspense"; return q; };
    } });
    return q;
  };
  return { supabase: { from: make } };
});

describe("B. account deletion and retention (Stage 8 scenario 17)", () => {
  const reset = () => { g.account = { balance: 0, account_number: "9000000001" }; g.pending = 0; g.suspense = 0; g.memberships = []; g.debt = { hasOutstanding: false, totalOutstanding: 0, debtCount: 0 }; g.txIds = []; g.disputes = 0; };

  it("a settled customer is not blocked", async () => {
    reset();
    const { checkFinancialObligations } = await import("../../src/lib/accountDeletionGuard");
    expect(await checkFinancialObligations("u1")).toEqual({ blocked: false, reasons: [] });
  });

  it.each([
    ["a positive balance", () => { g.account = { balance: 500, account_number: "9000000001" }; }, /Wallet balance/],
    ["an in-flight transaction", () => { g.pending = 1; }, /still in progress/],
    ["an unresolved Suspense item", () => { g.suspense = 1; }, /Suspense/],
    ["an active group membership", () => { g.memberships = [{ group_id: "g" }]; }, /Active membership/],
    ["Emergency Fund debt", () => { g.debt = { hasOutstanding: true, totalOutstanding: 1000, debtCount: 1 }; }, /Emergency Fund debt/],
    ["an open dispute", () => { g.txIds = [{ id: "t1" }]; g.disputes = 1; }, /open dispute/],
  ])("%s blocks deletion with a reason", async (_n, arrange, re) => {
    reset(); arrange();
    const { checkFinancialObligations } = await import("../../src/lib/accountDeletionGuard");
    const r = await checkFinancialObligations("u1");
    expect(r.blocked).toBe(true);
    expect(r.reasons.join(" ")).toMatch(re);
  });

  it("the route checks obligations BEFORE it bans the login or runs the scrub function, and answers 409 when blocked", () => {
    const src = fs.readFileSync(path.resolve(__dirname, "../../src/routes/auth.ts"), "utf8");
    const start = src.indexOf('router.delete("/account"');
    const body = src.slice(start, src.indexOf("function generateAccountNumber", start));
    expect(body.indexOf("checkFinancialObligations")).toBeGreaterThan(-1);
    expect(body.indexOf("checkFinancialObligations")).toBeLessThan(body.indexOf("updateUserById"));
    expect(body.indexOf("updateUserById")).toBeLessThan(body.indexOf('rpc("delete_user_account"'));
    expect(body).toMatch(/res\.status\(409\)/);
  });

  it("the scrub function removes no row at all: it clears the profile copy, tombstones the phone and closes the account, so every identity evidence table keeps its rows", () => {
    const sqlPath = [path.resolve(__dirname, "../../../supabase/migrations/20260716_account_deletion.sql"), "C:/Users/DELL/chiuba/supabase/migrations/20260716_account_deletion.sql"].find(p => fs.existsSync(p));
    expect(sqlPath, "account deletion migration must be readable").toBeTruthy();
    const sql = fs.readFileSync(sqlPath!, "utf8").replace(/--.*$/gm, "");
    expect(sql).not.toMatch(/\bDELETE\s+FROM\b/i);
    expect(sql).not.toMatch(/\bTRUNCATE\b/i);
    for (const t of ["identity_claims", "bvn_checks", "nin_checks", "sanctions_checks", "kyc_actions", "consent_records", "identity_documents", "ledger_entries"]) expect(sql).not.toContain(t);
  });
});

// C. Scenario traceability --------------------------------------------------------------------------------------------------------------------------------------
const T = path.resolve(__dirname, "..");
const MATRIX: Array<[number, string, string, RegExp]> = [
  [1, "Successful BVN onboarding", "auth/onboarding-state.isolated.test.ts", /success: one decision, tier 1 recorded, each identity event once/],
  [2, "Successful NIN onboarding", "auth/kyc-admin-decision.isolated.test.ts", /NIN-only customer with a verified selfie is approvable/],
  [3, "Duplicate BVN/NIN claims", "auth/onboarding-state.isolated.test.ts", /DIFFERENT account presenting the same BVN is refused for review/],
  [4, "Concurrent identity claims", "auth/onboarding-state.isolated.test.ts", /two simultaneous requests for a half-finished customer grant the tier once/],
  [5, "Failed identity verification", "auth/onboarding-state.isolated.test.ts", /provider refusing the number: 422/],
  [6, "Interrupted onboarding", "auth/onboarding-state.isolated.test.ts", /force-close after each stage, reopen, land on the right screen/],
  [7, "Failed liveness", "auth/stage4-liveness-and-gate.isolated.test.ts", /below either threshold, or a missing score, fails/],
  [8, "Failed selfie-to-ID matching", "auth/stage4-liveness-and-gate.isolated.test.ts", /a provider failure never passes, in any mode/],
  [9, "Sanctions-screening failures", "auth/sanctions-fail-closed.isolated.test.ts", /a thrown provider error is NOT a clearance/],
  [10, "Duplicate provider responses", "auth/kyc-provider-reliability.isolated.test.ts", /a duplicate request \(same logical key/],
  [11, "Provider timeout and recovery", "auth/kyc-provider-reliability.isolated.test.ts", /a provider that never answers is cut off: AMBIGUOUS\/timeout/],
  [12, "Incorrect tier assignment attempts", "auth/kyc-admin-decision.isolated.test.ts", /Tier 2 and Tier 3 stay disabled/],
  [13, "Unauthorised administrative tier changes", "auth/kyc-admin-decision.isolated.test.ts", /a caller without review_kyc is refused before any call/],
  [14, "Verified-name editing restrictions", "auth/onboarding-state.isolated.test.ts", /VERIFIED_IDENTITY_LOCKED/],
  [15, "Identity correction", "auth/kyc-admin-decision.isolated.test.ts", /a valid correction goes through the database function/],
  [16, "Sensitive-operation access logs", "auth/kyc-admin-decision.isolated.test.ts", /persists the access record BEFORE serving the list/],
  [17, "Account deletion and retention", "security/retention-erasure-routes.isolated.test.ts", /the retention router has no delete route and no direct delete of any table/],
  [18, "Referral reward and event idempotency", "auth/onboarding-state.isolated.test.ts", /the refused duplicate is not an error: the request succeeds, no second event, no reward/],
  [19, "Financial permission and tier enforcement", "security/restricted-customer-route-refusals.isolated.test.ts", /403, decision block, no ledger or provider call/],
];

describe("C. Stage 8 scenario traceability (scenarios 1 to 19; scenario 20 is a documented procedure, not an automated test)", () => {
  it.each(MATRIX)("scenario %i (%s) is covered by a real test: %s", (_n, _name, file, re) => {
    const p = path.join(T, file);
    expect(fs.existsSync(p), `${file} must exist`).toBe(true);
    expect(re.test(fs.readFileSync(p, "utf8")), `${file} must still contain the named test`).toBe(true);
  });
});
