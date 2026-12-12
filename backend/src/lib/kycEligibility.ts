// Migrated-member linking eligibility (KYC-24, founder decision D-K13 Option 1, 2026-11-30).
//
// The canonical verification record is kyc_profiles. profiles.kyc_tier / kyc_status is only a copy kept for
// dashboards. A customer may be linked to a migrated group only when the RECORD says verified:
//   tier >= 1 AND status in (tier1_verified, approved).
// Everything else is refused (fail closed): not_started, pending, rejected, sanctions_review, unknown statuses,
// a missing record, a non-numeric tier. A tier-only check is never enough, because reject and sanctions_hold
// leave the tier unchanged.
//
// Inconsistent records are refused too: if the profile copy disagrees with the record, the account needs the
// reconciliation repair (apply_kyc_decision sync_profile) before it can be linked. This is deliberately stricter
// than the Rule Engine, whose getUserKycTier reads only the record's tier (and treats a missing row as tier 1 for
// limits): limits and an admission-style permission are different questions, and the rule engine is frozen.
export const MIGRATION_ELIGIBLE_STATUSES = ["tier1_verified", "approved"] as const;

export type KycRecordShape = { kyc_tier?: unknown; kyc_status?: unknown } | null | undefined;

export type MigrationKycEligibility =
  | { eligible: true }
  | { eligible: false; reason: "no_record" | "insufficient_tier" | "status_not_verified" | "inconsistent_records" };

export function evaluateMigrationKycEligibility(record: KycRecordShape, profileCopy: KycRecordShape): MigrationKycEligibility {
  if (!record) return { eligible: false, reason: "no_record" };
  const tier = record.kyc_tier;
  if (typeof tier !== "number" || !Number.isInteger(tier) || tier < 1) return { eligible: false, reason: "insufficient_tier" };
  const status = record.kyc_status;
  if (typeof status !== "string" || !(MIGRATION_ELIGIBLE_STATUSES as readonly string[]).includes(status)) {
    return { eligible: false, reason: "status_not_verified" };
  }
  if (!profileCopy || profileCopy.kyc_tier !== tier || profileCopy.kyc_status !== status) {
    return { eligible: false, reason: "inconsistent_records" };
  }
  return { eligible: true };
}
