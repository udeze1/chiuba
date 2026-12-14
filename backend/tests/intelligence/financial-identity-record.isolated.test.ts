import { describe, it, expect, vi, beforeEach } from "vitest";

// Stage 3 / Phase 9 (M-J01…J09, M-I09; F-24, F-25, F-26, F-27, F-32; settled decision 5): the four-part Financial Identity record, and confidence that reflects evidence.
// ISOLATED: fake database. Nothing here is live-database verification.
vi.mock("../../src/lib/supabase", async () => ({ supabase: (await import("../helpers/fakeMoney")).fakeSupabase }));
import { buildFinancialIdentityRecord, IDENTITY_RECORD_VERSION } from "../../src/lib/financialIdentityRecord";
import { computeFinancialIdentity } from "../../src/lib/financialIdentity";
import { db, resetAll } from "../helpers/fakeMoney";

const T = (n: string): any[] => ((db as any)[n] ??= []);
const ago = (d: number) => new Date(Date.now() - d * 86400000).toISOString();
const SECRET_HASH = "a3f1c0ffee00112233445566778899aabbccddeeff00112233445566778899aa";
beforeEach(() => {
  resetAll();
  for (const t of ["identity_verification", "kyc_profiles", "profiles", "behavioral_metrics", "behavioral_signals", "capacity_metrics", "trust_engine", "group_behavior_metrics", "financial_identities", "financial_identity_history", "financial_identity_evidence", "financial_identity_traits", "financial_identity_snapshots", "group_emergency_fund_debts", "group_rotation_members", "group_obligation_events", "group_obligation_exemptions", "groups", "fraud_flags"]) (db as any)[t] = [];
});

function richUser(u: string) {
  T("accounts").push({ id: "a-" + u, owner_id: u, owner_type: "user", account_status: "active", created_at: ago(300) });
  T("identity_verification").push({ user_id: u, bvn_verified: true, nin_verified: false, phone_verified: true, selfie_verified: true, liveness_score: null, verification_level: 1, verification_status: "verified", provider: "vfd", provider_reference: "REF-SECRET", updated_at: ago(200) });
  T("kyc_profiles").push({ user_id: u, kyc_tier: 1, kyc_status: "approved", approved_at: ago(199) });
  T("profiles").push({ user_id: u, full_name: "Ada Obi", date_of_birth: "1990-01-01", occupation: "trader", address: "Enugu", bvn_hash: SECRET_HASH, nin_hash: null, updated_at: ago(10) });
  T("trust_engine").push({ id: "tr1", user_id: u, window_type: "30_day", chiuba_trust_score: 0.55, trust_band: "trusted", confidence_band: "high", computed_at: ago(1), computation_version: 1, trust_model_version: 1 });
  T("capacity_metrics").push({ id: "cm1", user_id: u, window_type: "30_day", capacity_score: 0.6, capacity_band: "mid", capacity_confidence: 0.7, updated_at: ago(1), inputs_snapshot: { classification: "capacity-source-v1", unknown: [] } });
  T("group_behavior_metrics").push({ id: "gb1", user_id: u, window_type: "lifetime", group_behavior_score: 0.4, computed_at: ago(1), circles_completed: 1, groups_joined: 2 });
  T("financial_identities").push({ user_id: u, reputation_strength: 61, identity_class: "established", updated_at: ago(1) });
  for (let c = 1; c <= 3; c++) T("group_obligation_events").push({ seq: c, obligation_id: "o" + c, group_id: "g1", cycle_number: c, member_id: "m", user_id: u, provenance: "live", event_type: "paid", from_status: "pending", to_status: "paid_on_time", due_at: ago(30), grace_ends_at: ago(27), payment_at_ledger: ago(30), detail: {} });
  T("transactions").push({ id: "t1", initiated_by: u, transaction_type: "deposit", status: "success" }, { id: "t2", initiated_by: u, transaction_type: "contribution", status: "success" }, { id: "t3", initiated_by: u, transaction_type: "contribution", status: "failed" });
}

describe("the four parts are distinct", () => {
  it("verified facts, user-provided data, observed history, calculated assessments and unknowns are separate; the legacy composite is labelled", async () => {
    richUser("u1");
    const r = await buildFinancialIdentityRecord("u1");
    expect(r.recordVersion).toBe(IDENTITY_RECORD_VERSION);
    expect(r.verifiedFacts.map(f => f.fact)).toEqual(expect.arrayContaining(["BVN verified by provider", "phone number verified", "liveness check passed", "KYC tier / status"]));
    expect(r.verifiedFacts.every(f => f.source && "asOf" in f)).toBe(true);
    expect(r.userProvided.map(f => f.fact).join(" ")).toMatch(/editable/);              // the typed name is NOT presented as the verified name
    expect(r.userProvided.find(f => /full name/.test(f.fact))!.value).toBe("Ada Obi");
    expect(r.observedHistory.successfulTransactionsByType).toMatchObject({ deposit: 1, contribution: 1 });   // the failed one is not counted
    expect(r.observedHistory.obligations).toMatchObject({ total: 3, assessable: 3, onTimeOrEarly: 3, originalDefaults: 0 });
    expect(r.legacyComposite).toMatchObject({ value: 61, class: "established" }); expect(r.legacyComposite!.label).toMatch(/NOT an identity statement/);
  });
  it("every assessment carries its window, date, model version, confidence basis and evidence reference", async () => {
    richUser("u2"); const r = await buildFinancialIdentityRecord("u2");
    const trust = r.calculatedAssessments.find(a => a.name === "Trust")!;
    expect(trust).toMatchObject({ status: "assessed", value: 0.55, band: "trusted", window: expect.stringMatching(/30 days/), modelVersion: "1", evidenceRef: "tr1" });
    expect(r.calculatedAssessments.find(a => a.name === "Financial capacity")).toMatchObject({ status: "assessed", modelVersion: "capacity-source-v1", evidenceRef: "cm1" });
    expect(r.calculatedAssessments.find(a => a.name === "Group-obligation conduct")).toMatchObject({ status: "assessed", value: 1, modelVersion: "group-obligation-v1" });
  });
  it("NO identity number, hash or provider reference appears anywhere in the record", async () => {
    richUser("u3"); const json = JSON.stringify(await buildFinancialIdentityRecord("u3"));
    expect(json).not.toContain(SECRET_HASH); expect(json).not.toContain("REF-SECRET"); expect(json).not.toMatch(/bvn_hash|nin_hash|provider_reference/);
  });
});

describe("unknown is explicit (settled decision 1)", () => {
  it("a person with no assessments gets status 'unknown' with reasons, never a zero or a perfect value", async () => {
    T("accounts").push({ id: "a", owner_id: "newbie", owner_type: "user", account_status: "active", created_at: ago(2) });
    const r = await buildFinancialIdentityRecord("newbie");
    for (const a of r.calculatedAssessments) { expect(a.status).toBe("unknown"); expect(a.value).toBeNull(); }
    const items = r.unknown.map(u => u.item);
    expect(items).toEqual(expect.arrayContaining(["income and source of funds", "ownership of money received", "identity verification", "Trust", "Group-obligation conduct"]));
    expect(r.legacyComposite).toBeNull();
  });
});

describe("Financial Identity confidence reflects evidence, not row presence (F-26)", () => {
  const seedBasics = (u: string, signals: number, ageDays: number) => {
    T("behavioral_metrics").push({ id: "bm" + u, user_id: u, product_context: "combined", window_type: "30_day", consistency_score: 0.9, recovery_score: null, predictability_score: 0.5, stability_score: 0.5, failure_ratio: 0, updated_at: ago(1) });
    for (let i = 0; i < signals; i++) T("behavioral_signals").push({ id: `s${u}${i}`, user_id: u, created_at: ago(ageDays + i), signal_direction: "positive", signal_weight: 1, intent_class: "good_intent" });
    T("trust_engine").push({ id: "tr" + u, user_id: u, window_type: "30_day", chiuba_trust_score: 0.3, trust_band: "known" });
    T("capacity_metrics").push({ id: "cm" + u, user_id: u, window_type: "30_day", capacity_score: 0.5, capacity_band: "low", capacity_trend: "stable" });
    T("group_behavior_metrics").push({ id: "gb" + u, user_id: u, window_type: "lifetime", group_behavior_score: 0.3, circles_completed: 0, groups_joined: 1 });
  };
  it("two recent signals with every layer present is no longer 'high' (it was 'high' from row presence alone)", async () => {
    seedBasics("thin", 2, 1); await computeFinancialIdentity("thin", "test");
    expect(T("financial_identities").find(r => r.user_id === "thin").confidence_level).toBe("low");
  });
  it("many recent signals across all layers is high; the same signals gone stale are not", async () => {
    seedBasics("rich", 60, 1); await computeFinancialIdentity("rich", "test");
    expect(T("financial_identities").find(r => r.user_id === "rich").confidence_level).toBe("high");
    seedBasics("stale", 60, 200); await computeFinancialIdentity("stale", "test");
    expect(T("financial_identities").find(r => r.user_id === "stale").confidence_level).toBe("low");
  });
  it("a missing layer caps confidence even with plenty of recent signals", async () => {
    seedBasics("nogroup", 60, 1); (db as any).group_behavior_metrics = []; (db as any).capacity_metrics = [];
    await computeFinancialIdentity("nogroup", "test");
    expect(["low", "moderate"]).toContain(T("financial_identities").find(r => r.user_id === "nogroup").confidence_level);
  });
  it("the legacy composite arithmetic is unchanged by this phase (classification only labelled, weights untouched)", async () => {
    seedBasics("w", 60, 1); await computeFinancialIdentity("w", "test");
    // trust 30 *0.30 + behaviour(0.35*.9+.30*0+.20*.5+.15*.5=0.49 → 49 *.25) + capacity 50*.25 + group 30*.20 = 9 + 12.25 + 12.5 + 6 = 39.75 → 40
    expect(T("financial_identities").find(r => r.user_id === "w").reputation_strength).toBe(40);
  });
});
