import { supabase } from "./supabase";

// ── Fee Engine — Transfers & Payments production build ──────────────────────
//
// The single place fee amounts get decided — same "single decision layer"
// shape rules.ts has for allow/block. No fee amount is ever hardcoded at a
// call site; every call site asks calculateFee() and charges whatever it
// returns, including zero.
//
// CHiUBA-to-CHiUBA transfers never call this at all (hardcoded free at the
// call site, per explicit product instruction) — appliesTo is scoped to
// movements that can legitimately carry a fee (starting with
// 'external_transfer', extensible to future movement types without a
// migration, since applies_to is free text, not an enum).
//
// No active rule for a given appliesTo means fee-free — today's behavior,
// unchanged until an admin configures pricing via the /admin/fees endpoints.

export type FeeRuleType = "flat" | "tiered" | "percentage";

export type FlatFeeConfig = { amount: number };
export type TieredFeeConfig = { tiers: Array<{ min: number; max: number | null; fee: number }> };
export type PercentageFeeConfig = { percentage: number; floor?: number; cap?: number };

export type FeeRule = {
  id: string;
  name: string;
  applies_to: string;
  fee_type: FeeRuleType;
  config: FlatFeeConfig | TieredFeeConfig | PercentageFeeConfig;
  is_active: boolean;
};

export type FeeCalculation = {
  feeAmount: number;
  ruleId: string | null;
};

export async function calculateFee(appliesTo: string, amount: number): Promise<FeeCalculation> {
  const { data: rule, error } = await supabase
    .from("fee_rules")
    .select("id, fee_type, config")
    .eq("applies_to", appliesTo)
    .eq("is_active", true)
    .maybeSingle();

  if (error) {
    console.error("[FEES] calculateFee: failed to read fee_rules:", error.message);
    return { feeAmount: 0, ruleId: null };
  }
  if (!rule) {
    return { feeAmount: 0, ruleId: null };
  }

  const feeAmount = computeFee(rule.fee_type as FeeRuleType, rule.config as FeeRule["config"], amount);
  return { feeAmount, ruleId: rule.id };
}

function computeFee(feeType: FeeRuleType, config: FeeRule["config"], amount: number): number {
  switch (feeType) {
    case "flat": {
      const { amount: flatAmount } = config as FlatFeeConfig;
      return Math.max(0, flatAmount ?? 0);
    }
    case "tiered": {
      const { tiers } = config as TieredFeeConfig;
      const tier = (tiers ?? []).find(t => amount >= t.min && (t.max === null || amount <= t.max));
      return Math.max(0, tier?.fee ?? 0);
    }
    case "percentage": {
      const { percentage, floor: floorAmount, cap } = config as PercentageFeeConfig;
      let fee = amount * ((percentage ?? 0) / 100);
      if (floorAmount !== undefined) fee = Math.max(fee, floorAmount);
      if (cap !== undefined) fee = Math.min(fee, cap);
      return Math.max(0, Math.round(fee));
    }
    default:
      return 0;
  }
}

export async function listFeeRules(): Promise<FeeRule[]> {
  const { data } = await supabase.from("fee_rules").select("*").order("applies_to").order("created_at", { ascending: false });
  return (data ?? []) as FeeRule[];
}

export async function createFeeRule(input: {
  name: string;
  appliesTo: string;
  feeType: FeeRuleType;
  config: FeeRule["config"];
  createdBy: string;
}): Promise<FeeRule> {
  // Deactivate any existing active rule for this applies_to first — the
  // fee_rules_one_active_per_type unique index would reject a second active
  // row for the same movement type, so this keeps "activate a new rule"
  // atomic-in-spirit (old rule deactivated, new one activated) rather than
  // making the caller do two separate admin calls in the right order.
  await supabase.from("fee_rules").update({ is_active: false, updated_at: new Date().toISOString() }).eq("applies_to", input.appliesTo).eq("is_active", true);

  const { data, error } = await supabase
    .from("fee_rules")
    .insert({
      name: input.name,
      applies_to: input.appliesTo,
      fee_type: input.feeType,
      config: input.config,
      is_active: true,
      created_by: input.createdBy,
    })
    .select("*")
    .single();

  if (error || !data) throw new Error(`Failed to create fee rule: ${error?.message}`);
  return data as FeeRule;
}

export async function setFeeRuleActive(ruleId: string, isActive: boolean): Promise<void> {
  const { error } = await supabase.from("fee_rules").update({ is_active: isActive, updated_at: new Date().toISOString() }).eq("id", ruleId);
  if (error) throw new Error(`Failed to update fee rule: ${error.message}`);
}
