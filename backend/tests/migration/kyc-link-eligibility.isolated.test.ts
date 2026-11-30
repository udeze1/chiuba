import { describe, it, expect, vi, beforeEach } from "vitest";

// KYC-24 / founder decision D-K13 Option 1: migrated-member linking reads the canonical kyc_profiles record.
// ISOLATED: the REAL linkMember over the in-memory database; only side-effect services are stubbed.
// Proves the library function; the live database and routes are not exercised.

vi.mock("../../src/lib/supabase", async () => ({ supabase: (await import("../helpers/fakeMoney")).fakeSupabase }));
vi.mock("../../src/lib/events", () => ({ emitEvent: async () => ({ id: "evt" }) }));
vi.mock("../../src/lib/security", () => ({ logAdminAction: async () => undefined }));
vi.mock("../../src/lib/groupHealth", () => ({ triggerGroupHealth: async () => undefined }));
vi.mock("../../src/lib/trust", () => ({ triggerTrust: async () => undefined, scoreToBand: () => "known" }));
vi.mock("../../src/lib/groupMembership", () => ({ removeDefaultingMember: async () => undefined }));

import { evaluateMigrationKycEligibility } from "../../src/lib/kycEligibility";
import { linkMember } from "../../src/lib/groupMigration";
import { db, resetAll } from "../helpers/fakeMoney";

const T = (name: string): any[] => ((db as any)[name] ??= []);
const KYC_REFUSAL = "This user has not completed KYC verification yet";
const ok = (tier: unknown, status: unknown) => ({ kyc_tier: tier, kyc_status: status });

describe("1. the eligibility rule (pure): record tier >= 1 AND status tier1_verified or approved, copy must agree", () => {
  it("self-service verified customer is eligible", () => {
    expect(evaluateMigrationKycEligibility(ok(1, "tier1_verified"), ok(1, "tier1_verified"))).toEqual({ eligible: true });
  });
  it("administrator-approved customer is eligible at tier 1, 2 and 3", () => {
    for (const t of [1, 2, 3]) expect(evaluateMigrationKycEligibility(ok(t, "approved"), ok(t, "approved"))).toEqual({ eligible: true });
  });
  it.each([["not_started"], ["pending"], ["rejected"], ["sanctions_review"], ["something_new"], [""], [null], [undefined]])(
    "status %s is refused even with tier 1 (a tier-only check would wrongly admit rejected and held customers)", (s) => {
      const r = evaluateMigrationKycEligibility(ok(1, s), ok(1, s));
      expect(r.eligible).toBe(false);
    });
  it("a verified Tier 1 customer whose Tier 2 request was rejected stays ineligible until staff clear it", () => {
    expect(evaluateMigrationKycEligibility(ok(1, "rejected"), ok(1, "rejected"))).toEqual({ eligible: false, reason: "status_not_verified" });
  });
  it.each([[0], [-1], [1.5], ["1"], [null], [undefined], [NaN]])("insufficient or malformed tier %s is refused even when approved", (tier) => {
    expect(evaluateMigrationKycEligibility(ok(tier, "approved"), ok(tier, "approved")).eligible).toBe(false);
  });
  it("a missing record is refused", () => {
    expect(evaluateMigrationKycEligibility(null, ok(1, "tier1_verified"))).toEqual({ eligible: false, reason: "no_record" });
    expect(evaluateMigrationKycEligibility(undefined, null)).toEqual({ eligible: false, reason: "no_record" });
  });
  it("inconsistent profile and record are refused in both directions", () => {
    // the 225 seeded test-profile shape: copy says verified, record says not
    expect(evaluateMigrationKycEligibility(ok(0, "not_started"), ok(1, "tier1_verified")).eligible).toBe(false);
    // the 3 historical divergent profiles: record verified, copy still pending
    expect(evaluateMigrationKycEligibility(ok(1, "tier1_verified"), ok(0, "pending"))).toEqual({ eligible: false, reason: "inconsistent_records" });
    // same tier, different status
    expect(evaluateMigrationKycEligibility(ok(1, "approved"), ok(1, "tier1_verified"))).toEqual({ eligible: false, reason: "inconsistent_records" });
    // no profile copy
    expect(evaluateMigrationKycEligibility(ok(1, "tier1_verified"), null)).toEqual({ eligible: false, reason: "inconsistent_records" });
  });
});

describe("2. linkMember uses the record, not the profiles copy", () => {
  beforeEach(() => {
    resetAll();
    T("group_migration_checkpoints").push({ id: "cp1", group_id: "g1", status: "pending_member_confirmation", name: "G", designated_leader_user_id: "lead" });
    T("group_migration_members").push({ id: "c-u", checkpoint_id: "cp1", user_id: null, excluded: false });
  });
  const seed = (record: any, copy: any) => {
    if (copy) T("profiles").push({ user_id: "u", ...copy });
    if (record) T("kyc_profiles").push({ user_id: "u", ...record });
  };
  const link = () => linkMember("cp1", "c-u", "u", "admin");
  const refused = async () => { const r: any = await link(); return r.ok === false && r.error === KYC_REFUSAL; };
  const passedGate = async () => { const r: any = await link(); return r.ok === true || r.error !== KYC_REFUSAL; };

  it("self-service verified and administrator-approved customers pass the KYC gate", async () => {
    seed(ok(1, "tier1_verified"), ok(1, "tier1_verified")); expect(await passedGate()).toBe(true);
    resetAll(); T("group_migration_checkpoints").push({ id: "cp1", group_id: "g1", status: "pending_member_confirmation", name: "G", designated_leader_user_id: "lead" });
    T("group_migration_members").push({ id: "c-u", checkpoint_id: "cp1", user_id: null, excluded: false });
    seed(ok(2, "approved"), ok(2, "approved")); expect(await passedGate()).toBe(true);
  });
  it.each([["pending"], ["not_started"], ["rejected"], ["sanctions_review"], ["unknown_status"]])("record status %s is refused with the unchanged message", async (s) => {
    seed(ok(1, s), ok(1, s)); expect(await refused()).toBe(true); expect(T("group_members").length).toBe(0);
  });
  it("missing KYC record is refused even if the profile copy says verified (the seeded test-profile shape)", async () => {
    seed(null, ok(1, "tier1_verified")); expect(await refused()).toBe(true);
  });
  it("record at tier 0 is refused even if the copy says verified", async () => {
    seed(ok(0, "not_started"), ok(1, "tier1_verified")); expect(await refused()).toBe(true);
  });
  it("verified record with a stale pending copy is refused until the repair (inconsistent records)", async () => {
    seed(ok(1, "tier1_verified"), ok(0, "pending")); expect(await refused()).toBe(true);
  });
  it("a missing profile keeps its own message", async () => {
    seed(ok(1, "tier1_verified"), null); const r: any = await link(); expect(r).toEqual({ ok: false, error: "No CHiUBA user found for that id" });
  });
});
