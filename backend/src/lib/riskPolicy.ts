import { supabase } from "./supabase";

// ── Configurable Risk Policy Engine — Transfers & Payments production build ──
//
// Replaces a hardcoded manual-review threshold with admin-editable data.
// enforceRules() (rules.ts) is the only caller — this stays data the Risk/
// Fraud engine reads, not a second decision-maker; rules.ts remains the sole
// allow/block/flag authority for money-moving actions.
//
// RiskPolicyConfig is deliberately not amount-only. Only amountThreshold and
// requireOnRiskStates have a live caller today (enforceRules()'s withdrawal
// manual-review check) — the rest (minTrustScore, minAccountAgeDays,
// deviceRiskThreshold) are real, evaluated fields with no live signal wired
// into their RiskPolicyContext counterpart yet. When the Trust Engine (trust
// score, account age, transaction history, behavioral signals, device risk)
// gets folded into this check, it's new context fields at the call site —
// this function's shape doesn't change.

export type RiskPolicyConfig = {
  amountThreshold?:      number;   // hold if the amount exceeds this
  minTrustScore?:        number;   // hold if trust score is below this
  minAccountAgeDays?:    number;   // hold if the account is younger than this
  requireOnRiskStates?:  string[]; // hold if risk_state is one of these (e.g. "watch", "review")
  deviceRiskThreshold?:  number;   // hold if a device-risk signal exceeds this
};

export type RiskPolicy = {
  id: string;
  name: string;
  policy_type: string;
  config: RiskPolicyConfig;
  is_active: boolean;
};

export type RiskPolicyContext = {
  amount?:          number;
  trustScore?:      number;
  accountAgeDays?:  number;
  riskState?:       string;
  deviceRiskScore?: number;
};

export type RiskPolicyEvaluation = {
  requiresReview: boolean;
  reason:         string | null; // human-readable, joins every dimension that tripped — safe for an admin review queue, not necessarily the end user
  policyId:       string | null;
  // FG-07 (founder-approved 10 December 2026): true ONLY when the policy row could not be read (a database error). An absent row is NOT unreadable: it still means "no review".
  unreadable?:    boolean;
};

// Reads the single active policy for policyType and evaluates every
// dimension the policy actually defines against the given context. A config
// field the policy doesn't set is never implicitly evaluated — an unset
// minTrustScore, for example, never holds a transaction, it just means this
// policy hasn't opted into that dimension yet.
export async function evaluateRiskPolicy(policyType: string, context: RiskPolicyContext): Promise<RiskPolicyEvaluation> {
  const { data: policy, error } = await supabase
    .from("risk_policies")
    .select("id, config")
    .eq("policy_type", policyType)
    .eq("is_active", true)
    .maybeSingle();

  if (error) {
    console.error("[RISK_POLICY] evaluateRiskPolicy: failed to read risk_policies:", error.message);
    // FG-07: an unreadable policy is NOT "no review" (that was fail-open). Review is required: a withdrawal is held and a utility payment is refused before any debit (rules.ts Rules 1.5 and 1.6).
    return { requiresReview: true, reason: "the risk policy could not be read", policyId: null, unreadable: true };
  }
  if (!policy) {
    return { requiresReview: false, reason: null, policyId: null };
  }

  const config = (policy.config ?? {}) as RiskPolicyConfig;
  const reasons: string[] = [];

  if (config.amountThreshold !== undefined && context.amount !== undefined && context.amount > config.amountThreshold) {
    reasons.push(`amount ₦${context.amount.toLocaleString()} exceeds policy threshold ₦${config.amountThreshold.toLocaleString()}`);
  }
  if (config.minTrustScore !== undefined && context.trustScore !== undefined && context.trustScore < config.minTrustScore) {
    reasons.push(`trust score ${context.trustScore.toFixed(2)} below policy minimum ${config.minTrustScore}`);
  }
  if (config.minAccountAgeDays !== undefined && context.accountAgeDays !== undefined && context.accountAgeDays < config.minAccountAgeDays) {
    reasons.push(`account age ${context.accountAgeDays}d below policy minimum ${config.minAccountAgeDays}d`);
  }
  // FAD-01 (founder): "watch" alone never restricts a customer, whatever a stored or newly created policy lists. Amount, "review", "restricted" and every other reason are unaffected.
  if (config.requireOnRiskStates !== undefined && context.riskState !== undefined && context.riskState !== "watch" && config.requireOnRiskStates.includes(context.riskState)) {
    reasons.push(`risk_state=${context.riskState} is on this policy's review list`);
  }
  if (config.deviceRiskThreshold !== undefined && context.deviceRiskScore !== undefined && context.deviceRiskScore > config.deviceRiskThreshold) {
    reasons.push(`device risk score ${context.deviceRiskScore} exceeds policy threshold ${config.deviceRiskThreshold}`);
  }

  return {
    requiresReview: reasons.length > 0,
    reason:         reasons.length > 0 ? reasons.join("; ") : null,
    policyId:       policy.id,
  };
}

export async function listRiskPolicies(): Promise<RiskPolicy[]> {
  const { data } = await supabase.from("risk_policies").select("*").order("policy_type").order("created_at", { ascending: false });
  return (data ?? []) as RiskPolicy[];
}

export async function createRiskPolicy(input: {
  name: string;
  policyType: string;
  config: RiskPolicyConfig;
  createdBy: string;
}): Promise<RiskPolicy> {
  // Deactivate any existing active policy for this policy_type first — the
  // risk_policies_one_active_per_type unique index would otherwise reject a
  // second active row for the same type. Same pattern as createFeeRule().
  await supabase.from("risk_policies").update({ is_active: false, updated_at: new Date().toISOString() }).eq("policy_type", input.policyType).eq("is_active", true);

  const { data, error } = await supabase
    .from("risk_policies")
    .insert({
      name:        input.name,
      policy_type: input.policyType,
      config:      input.config,
      is_active:   true,
      created_by:  input.createdBy,
    })
    .select("*")
    .single();

  if (error || !data) throw new Error(`Failed to create risk policy: ${error?.message}`);
  return data as RiskPolicy;
}

export async function setRiskPolicyActive(policyId: string, isActive: boolean): Promise<void> {
  const { error } = await supabase.from("risk_policies").update({ is_active: isActive, updated_at: new Date().toISOString() }).eq("id", policyId);
  if (error) throw new Error(`Failed to update risk policy: ${error.message}`);
}
