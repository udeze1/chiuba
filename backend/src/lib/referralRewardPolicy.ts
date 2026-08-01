import { supabase } from "./supabase";

// ── Configurable Referral Reward Policy Engine ──────────────────────────────
//
// Mirrors riskPolicy.ts exactly — same shape, same "one active policy per
// type" precedent, same deactivate-then-insert update pattern. Exists
// because the referral reward RULES (which milestone qualifies, ₦ amount vs
// percentage, timing) are commercial decisions not yet finalized with VFD —
// referrals.ts (attribution, invitation, status tracking, notification
// hooks) is real, stable infrastructure; this file is the one place the
// still-undecided policy lives, read at decision time instead of hardcoded.

export type ReferralRewardTriggerType = "first_contribution" | "kyc_verified" | "first_payout";
export type ReferralRewardType = "fixed" | "percentage";

export type ReferralRewardPolicyConfig = {
  triggerType:  ReferralRewardTriggerType;
  rewardType:   ReferralRewardType;
  rewardValue:  number; // naira if fixed, 0-100 if percentage
};

export type ReferralRewardPolicy = {
  id: string;
  name: string;
  policy_type: string;
  config: ReferralRewardPolicyConfig;
  is_active: boolean;
};

const POLICY_TYPE = "referral_reward";

export async function getActiveReferralRewardPolicy(): Promise<ReferralRewardPolicy | null> {
  const { data, error } = await supabase
    .from("referral_reward_policies")
    .select("id, name, policy_type, config, is_active")
    .eq("policy_type", POLICY_TYPE)
    .eq("is_active", true)
    .maybeSingle();

  if (error) {
    console.error("[REFERRAL_REWARD_POLICY] getActiveReferralRewardPolicy failed:", error.message);
    return null;
  }
  return (data as ReferralRewardPolicy) ?? null;
}

// baseAmount: the triggering event's own amount (e.g. the referred user's
// first contribution/payout amount) — required for a "percentage" policy,
// ignored for "fixed". A percentage policy with no baseAmount available
// (e.g. triggerType is kyc_verified, which has no natural amount) resolves
// to 0 rather than guessing.
export function computeReferralRewardAmount(config: ReferralRewardPolicyConfig, baseAmount?: number): number {
  if (config.rewardType === "fixed") return config.rewardValue;
  if (!baseAmount) return 0;
  return Math.round((baseAmount * config.rewardValue) / 100);
}

export async function listReferralRewardPolicies(): Promise<ReferralRewardPolicy[]> {
  const { data } = await supabase.from("referral_reward_policies").select("*").order("created_at", { ascending: false });
  return (data ?? []) as ReferralRewardPolicy[];
}

export async function createReferralRewardPolicy(input: {
  name: string;
  config: ReferralRewardPolicyConfig;
  createdBy: string;
}): Promise<ReferralRewardPolicy> {
  // Deactivate any existing active policy first — referral_reward_policies_
  // one_active_per_type would otherwise reject a second active row. Same
  // pattern as createRiskPolicy().
  await supabase.from("referral_reward_policies").update({ is_active: false, updated_at: new Date().toISOString() }).eq("policy_type", POLICY_TYPE).eq("is_active", true);

  const { data, error } = await supabase
    .from("referral_reward_policies")
    .insert({
      name:        input.name,
      policy_type: POLICY_TYPE,
      config:      input.config,
      is_active:   true,
      created_by:  input.createdBy,
    })
    .select("*")
    .single();

  if (error || !data) throw new Error(`Failed to create referral reward policy: ${error?.message}`);
  return data as ReferralRewardPolicy;
}

export async function setReferralRewardPolicyActive(policyId: string, isActive: boolean): Promise<void> {
  const { error } = await supabase.from("referral_reward_policies").update({ is_active: isActive, updated_at: new Date().toISOString() }).eq("id", policyId);
  if (error) throw new Error(`Failed to update referral reward policy: ${error.message}`);
}
