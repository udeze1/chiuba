import { supabase } from "./supabase";
import { kycTierGateEnforced } from "./rules";

// KYC Stage 4 (D-K5, inbound-credit exception): the customer's RECORDED balance is the ledger's number and is never changed by a KYC restriction. Whether it is SPENDABLE is derived, on read, from the same
// facts the Rule Engine's restricted-action gate uses (risk restriction, verified selfie, recorded verified-identity decision). Nothing is written, nothing is journalled: there is no second balance to keep in step,
// so a restriction can neither create money nor hide it. Fail closed: an unreadable record is reported as not spendable (the Rule Engine would block the spend anyway). This is a DISPLAY and API signal; the
// actual refusal of every spend stays in enforceRules().
export type SpendabilityReason = "risk_restricted" | "liveness_required" | "verification_required" | "unavailable";
export type Spendability = { spendable: true; reason: null } | { spendable: false; reason: SpendabilityReason };

export async function getSpendability(userId: string): Promise<Spendability> {
  try {
    const [risk, iv, kyc] = await Promise.all([
      supabase.from("risk_profiles").select("risk_state").eq("user_id", userId).maybeSingle(),
      supabase.from("identity_verification").select("selfie_verified").eq("user_id", userId).maybeSingle(),
      kycTierGateEnforced() ? supabase.from("kyc_profiles").select("kyc_tier, kyc_status").eq("user_id", userId).maybeSingle() : Promise.resolve({ data: null, error: null }),
    ]);
    if (risk.error || iv.error || kyc.error) return { spendable: false, reason: "unavailable" };
    if ((risk.data as { risk_state?: string } | null)?.risk_state === "restricted") return { spendable: false, reason: "risk_restricted" };
    if (!((iv.data as { selfie_verified?: boolean } | null)?.selfie_verified ?? false)) return { spendable: false, reason: "liveness_required" };
    if (kycTierGateEnforced()) {
      const k = kyc.data as { kyc_tier?: number; kyc_status?: string } | null;
      if (!k || (k.kyc_tier ?? 0) < 1 || k.kyc_status === "sanctions_review") return { spendable: false, reason: "verification_required" };
    }
    return { spendable: true, reason: null };
  } catch {
    return { spendable: false, reason: "unavailable" };
  }
}
