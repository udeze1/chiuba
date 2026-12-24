import { supabase } from "./supabase";
import { loadGroupObligationEvidence } from "./groupObligationEvidence";
import { evidenceConfidence, type ConfidenceLevel } from "./evidenceSufficiency";

// Stage 3 / Phase 9 (matrix M-J01, M-J02, M-J05, M-J07, M-J09; M-I09; findings F-24, F-25, F-26, F-27, F-32; SETTLED DECISION 5).
//
// The Financial Identity RECORD: the person as four distinct parts that are never collapsed into one number.
//   verifiedFacts         what a provider confirmed, with source and date. UNSCORED. Never behavioural merit.
//   userProvided          what the person typed about themselves (can be edited, is not verified) - kept apart from verified facts
//   observedHistory       what actually happened (counts and obligation classes), no interpretation
//   calculatedAssessments the system's conclusions (Trust, capacity, group behaviour, group-obligation dimension), each with its window, date, model version, confidence,
//                         basis and evidence reference; "unknown" where evidence is insufficient (never a zero or a perfect value)
//   unknown               what Chiuba does not know
//   legacyComposite       the old single score, shown only as a labelled legacy value - it is NOT an identity statement
// READ-ONLY and not a decision input: nothing in eligibility, ranking, rules or lending reads it. No BVN, NIN, hash or document is ever selected or returned.

export const IDENTITY_RECORD_VERSION = "fi-record-v1";

export type Fact = { fact: string; value: string | number | boolean | null; source: string; asOf: string | null; provider?: string | null };
export type Assessment = {
  name: string; status: "assessed" | "unknown"; value: number | string | null; band?: string | null;
  window: string; computedAt: string | null; modelVersion: string | null; confidence: ConfidenceLevel | string | null; basis: string[]; evidenceRef: string | null;
};
export type FinancialIdentityRecord = {
  userId: string; generatedAt: string; recordVersion: string;
  verifiedFacts: Fact[];
  userProvided: Fact[];
  observedHistory: { accountOpenedAt: string | null; successfulTransactionsByType: Record<string, number>; obligations: Record<string, number>; emergencyFundDebts: { count: number; outstandingRemaining: number }; rotations: Record<string, number> };
  calculatedAssessments: Assessment[];
  unknown: { item: string; reason: string }[];
  legacyComposite: { value: number | null; class: string | null; label: string } | null;
};

const TX_TYPES = ["deposit", "withdrawal", "transfer", "contribution", "payout", "airtime", "data", "bill"];

export async function buildFinancialIdentityRecord(userId: string): Promise<FinancialIdentityRecord> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const sb = supabase as any;
  const unknown: FinancialIdentityRecord["unknown"] = [
    { item: "income and source of funds", reason: "never collected" },
    { item: "ownership of money received", reason: "the payer of an inbound deposit is not recorded" },
    { item: "business or merchant activity", reason: "out of the current product scope" },
    { item: "external credit history", reason: "no external credit data is ingested" },
    { item: "device binding", reason: "not read by this record" },
  ];

  // ── verified facts (no hashes, no identity numbers are selected) ──
  const { data: iv } = await sb.from("identity_verification").select("bvn_verified, nin_verified, phone_verified, selfie_verified, liveness_score, verification_level, verification_status, provider, updated_at").eq("user_id", userId).maybeSingle();
  const { data: kyc } = await sb.from("kyc_profiles").select("kyc_tier, kyc_status, approved_at").eq("user_id", userId).maybeSingle();
  const verifiedFacts: Fact[] = [];
  if (iv) {
    const src = "identity_verification", at = iv.updated_at ?? null, provider = iv.provider ?? null;
    verifiedFacts.push(
      { fact: "BVN verified by provider", value: !!iv.bvn_verified, source: src, asOf: at, provider },
      { fact: "NIN verified by provider", value: !!iv.nin_verified, source: src, asOf: at, provider },
      { fact: "phone number verified", value: !!iv.phone_verified, source: src, asOf: at },
      { fact: "liveness check passed", value: !!iv.selfie_verified, source: src, asOf: at, provider },
      { fact: "verification level", value: iv.verification_level ?? null, source: src, asOf: at },
    );
    if (iv.liveness_score == null && iv.selfie_verified) unknown.push({ item: "selfie-to-ID match", reason: "the provider's match result is not retained" });
  } else unknown.push({ item: "identity verification", reason: "no verification record exists" });
  if (kyc) verifiedFacts.push({ fact: "KYC tier / status", value: `${kyc.kyc_tier ?? "none"} / ${kyc.kyc_status ?? "none"}`, source: "kyc_profiles", asOf: kyc.approved_at ?? null });

  // ── user-provided (editable, unverified) ──
  const { data: pr } = await sb.from("profiles").select("full_name, date_of_birth, occupation, address, updated_at").eq("user_id", userId).maybeSingle();
  const userProvided: Fact[] = pr ? [
    { fact: "full name as currently held (editable; may differ from the name verified by the provider)", value: pr.full_name ?? null, source: "profiles", asOf: pr.updated_at ?? null },
    { fact: "date of birth as currently held (editable)", value: pr.date_of_birth ?? null, source: "profiles", asOf: pr.updated_at ?? null },
    { fact: "occupation (self-declared)", value: pr.occupation ?? null, source: "profiles", asOf: pr.updated_at ?? null },
    { fact: "address provided", value: !!pr.address, source: "profiles", asOf: pr.updated_at ?? null },
  ] : [];

  // ── observed history ──
  const { data: acct } = await sb.from("accounts").select("created_at").eq("owner_id", userId).eq("owner_type", "user").maybeSingle();
  const successfulTransactionsByType: Record<string, number> = {};
  for (const t of TX_TYPES) {
    const { count } = await sb.from("transactions").select("id", { count: "exact", head: true }).eq("initiated_by", userId).eq("transaction_type", t).eq("status", "success");
    successfulTransactionsByType[t] = count ?? 0;
  }
  const ob = await loadGroupObligationEvidence({ userId });
  const { data: debts } = await sb.from("group_emergency_fund_debts").select("status, remaining_amount").eq("user_id", userId);
  const openDebts = ((debts ?? []) as { status: string; remaining_amount: number | null }[]).filter(d => d.status !== "repaid");
  const { data: rot } = await sb.from("group_rotation_members").select("outcome").eq("user_id", userId);
  const rotations: Record<string, number> = {}; for (const r of (rot ?? []) as { outcome: string }[]) rotations[r.outcome] = (rotations[r.outcome] ?? 0) + 1;

  // ── calculated assessments ──
  const assessments: Assessment[] = [];
  const { data: tr } = await sb.from("trust_engine").select("id, chiuba_trust_score, trust_band, confidence_band, computed_at, trust_model_version, computation_version").eq("user_id", userId).eq("window_type", "30_day").maybeSingle();
  assessments.push(tr ? { name: "Trust", status: "assessed", value: Number(tr.chiuba_trust_score), band: tr.trust_band, window: "30 days (behaviour, capacity)", computedAt: tr.computed_at, modelVersion: String(tr.computation_version ?? tr.trust_model_version ?? "unversioned"), confidence: tr.confidence_band ?? null, basis: ["combines behaviour (65%) and capacity (35%); limited by account age; not a statement of identity"], evidenceRef: tr.id }
    : { name: "Trust", status: "unknown", value: null, window: "30 days", computedAt: null, modelVersion: null, confidence: null, basis: ["no Trust record"], evidenceRef: null });
  const { data: cm } = await sb.from("capacity_metrics").select("id, capacity_score, capacity_band, capacity_confidence, computed_at, updated_at, transactions_processed, inputs_snapshot").eq("user_id", userId).eq("window_type", "30_day").maybeSingle();
  assessments.push(cm && cm.capacity_score != null ? { name: "Financial capacity", status: "assessed", value: Number(cm.capacity_score), band: cm.capacity_band ?? null, window: "30 days", computedAt: cm.updated_at ?? cm.computed_at ?? null, modelVersion: cm.inputs_snapshot?.classification ?? "capacity-unclassified", confidence: cm.capacity_confidence ?? null, basis: ["wallet flows classified by what the money was; thin evidence is unknown"], evidenceRef: cm.id }
    : { name: "Financial capacity", status: "unknown", value: null, window: "30 days", computedAt: cm?.updated_at ?? null, modelVersion: cm?.inputs_snapshot?.classification ?? null, confidence: null, basis: [...(cm?.inputs_snapshot?.unknown ?? ["no capacity record"])], evidenceRef: cm?.id ?? null });
  const { data: gb } = await sb.from("group_behavior_metrics").select("id, group_behavior_score, computed_at").eq("user_id", userId).eq("window_type", "lifetime").maybeSingle();
  assessments.push(gb ? { name: "Group behaviour (legacy score)", status: "assessed", value: Number(gb.group_behavior_score), window: "lifetime", computedAt: gb.computed_at, modelVersion: "gbm-legacy", confidence: null, basis: ["includes peer standing and payout position; superseded by the group-obligation dimension below"], evidenceRef: gb.id }
    : { name: "Group behaviour (legacy score)", status: "unknown", value: null, window: "lifetime", computedAt: null, modelVersion: null, confidence: null, basis: ["no record"], evidenceRef: null });
  const conf = evidenceConfidence({ count: ob.assessableObligations, minimum: 3, daysSinceLatest: null, problemShare: ob.totalObligations ? (ob.counts.unknownTiming + ob.counts.pending) / ob.totalObligations : null });
  assessments.push(ob.sufficient ? { name: "Group-obligation conduct", status: "assessed", value: ob.rates.fulfilled.value, window: "all recorded obligations", computedAt: new Date().toISOString(), modelVersion: "group-obligation-v1", confidence: conf.level, basis: [`fulfilled ${ob.rates.fulfilled.numerator}/${ob.rates.fulfilled.denominator}; original defaults ${ob.rates.originalDefault.numerator}; personal defaults ${ob.rates.personalDefault.numerator}; recovered ${ob.counts.recovered}`, ...ob.flags], evidenceRef: null }
    : { name: "Group-obligation conduct", status: "unknown", value: null, window: "all recorded obligations", computedAt: null, modelVersion: "group-obligation-v1", confidence: conf.level, basis: ob.flags.length ? ob.flags : ["no obligations recorded"], evidenceRef: null });
  for (const a of assessments) if (a.status === "unknown") unknown.push({ item: a.name, reason: a.basis.join("; ") });

  const { data: fi } = await sb.from("financial_identities").select("reputation_strength, identity_class, updated_at").eq("user_id", userId).maybeSingle();
  return {
    userId, generatedAt: new Date().toISOString(), recordVersion: IDENTITY_RECORD_VERSION,
    verifiedFacts, userProvided,
    observedHistory: {
      accountOpenedAt: acct?.created_at ?? null, successfulTransactionsByType,
      obligations: { total: ob.totalObligations, assessable: ob.assessableObligations, onTimeOrEarly: ob.counts.early + ob.counts.onTime, late: ob.counts.lateWithinGrace + ob.counts.lateAfterGraceUndetected, originalDefaults: ob.counts.missedUnrecovered + ob.counts.recovered + ob.counts.missedPaymentInFlight, recovered: ob.counts.recovered, hardDefaultsOutstanding: ob.counts.missedUnrecovered, pending: ob.counts.pending, unknownTiming: ob.counts.unknownTiming },
      emergencyFundDebts: { count: openDebts.length, outstandingRemaining: openDebts.reduce((s, d) => s + Number(d.remaining_amount ?? 0), 0) },
      rotations,
    },
    calculatedAssessments: assessments, unknown,
    legacyComposite: fi ? { value: fi.reputation_strength ?? null, class: fi.identity_class ?? null, label: "legacy composite score; combines Trust, behaviour, capacity and group score and double counts; NOT an identity statement" } : null,
  };
}
