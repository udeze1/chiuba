import { supabase } from "./supabase";

// ── Fixed enforcement rule IDs ────────────────────────────────────────────────
// Seed these in rule_definitions before go-live.
export const ENFORCEMENT_RULES = {
  CBN_TIER1_DAILY_LIMIT:   "b1c2d3e4-0001-0000-0000-000000000001",
  CBN_TIER2_DAILY_LIMIT:   "b1c2d3e4-0002-0000-0000-000000000002",
  CBN_TIER3_DAILY_LIMIT:   "b1c2d3e4-0003-0000-0000-000000000003",
  CBN_TIER1_BALANCE_LIMIT: "b1c2d3e4-0004-0000-0000-000000000004",
  CBN_TIER2_BALANCE_LIMIT: "b1c2d3e4-0005-0000-0000-000000000005",
  TRUST_GROUP_CREATE:      "b1c2d3e4-0006-0000-0000-000000000006",
  TRUST_GROUP_ACTIVATE:    "b1c2d3e4-0007-0000-0000-000000000007",
  TRUST_EARLY_PAYOUT:      "b1c2d3e4-0008-0000-0000-000000000008",
  GROUP_COMPOSITION:       "b1c2d3e4-0009-0000-0000-000000000009",
  CBN_GROUP_JOIN_TIER:     "b1c2d3e4-0010-0000-0000-000000000010",
  RISK_STATE_RESTRICTED:   "b1c2d3e4-0011-0000-0000-000000000011",
} as const;

// ── Risk-state restricted actions (AML/Fraud enforcement) ────────────────────
// A user in risk_profiles.risk_state = 'restricted' (see fraud.ts's
// recomputeRiskProfile — driven by behavior_risk and/or identity_risk,
// including a sanctions match) is blocked from every action that moves
// money out of or into their control. Deliberately NOT included: reading
// account/balance/history (those never call enforceRules at all — this list
// only matters for actions that do) and identity verification / KYC
// submission (also never routed through enforceRules), so a restricted user
// can still complete the compliance steps that might clear the restriction.
// Kept as a plain Set, not hardcoded inline, so a future policy change
// (e.g. allowing deposits while blocking outflows) is a one-line edit here.
const RESTRICTED_ACTIONS = new Set<RuleAction>([
  "deposit", "transfer", "withdraw",
  "contribution", "payout", "early_payout",
  "airtime", "bill", "data",
]);

// ── CBN Tier Limits (regulatory — always enforced) ────────────────────────────
// Exported so anything showing limits to the user (GET /wallet/account-limits)
// reads the exact same numbers enforceRules() enforces against — never a
// separate copy that could drift.
export const CBN_LIMITS: Record<number, { dailyLimit: number; maxBalance: number | null }> = {
  1: { dailyLimit: 50_000,    maxBalance: 300_000 },
  2: { dailyLimit: 200_000,   maxBalance: 500_000 },
  3: { dailyLimit: 5_000_000, maxBalance: null },   // Tier 3 = unlimited balance
};

// ── Trust score thresholds for feature access ─────────────────────────────────
// chiuba_trust_score is 0–1 from trust_engine
const MIN_SCORE_GROUP_CREATE  = 0.4;  // Trusted and above — deliberately the same bar as early payout
const MIN_SCORE_EARLY_PAYOUT  = 0.4;  // Trusted and above

// ── Group composition thresholds ──────────────────────────────────────────────
const MIN_LOW_RISK_MEMBERS  = 2;   // at least 2 Respected/Elder (score ≥ 0.6)
const MAX_HIGH_RISK_MEMBERS = 3;   // no more than 3 Emerging/Known (score < 0.4)
const MIN_GROUP_HEALTH      = 31;  // below this = unhealthy, block activation

// ── Types ─────────────────────────────────────────────────────────────────────

export type RuleAction =
  | "deposit" | "transfer" | "withdraw"
  | "contribution" | "payout" | "early_payout"
  | "group_create" | "group_activate" | "group_join"
  | "airtime" | "bill" | "data";

export type RuleResult = {
  allowed: boolean;
  decision: "allow" | "block" | "restrict_action" | "flag" | "escalate_to_admin";
  reason: string;
  ruleId: string | null;
  riskSeverity: "low" | "medium" | "high" | "critical";
};

// ── Data helpers ──────────────────────────────────────────────────────────────

export async function getUserKycTier(userId: string): Promise<number> {
  const { data } = await supabase
    .from("kyc_profiles")
    .select("kyc_tier")
    .eq("user_id", userId)
    .single();
  return data?.kyc_tier ?? 1; // default to most restrictive
}

async function getUserRiskState(userId: string): Promise<string> {
  const { data } = await supabase
    .from("risk_profiles")
    .select("risk_state")
    .eq("user_id", userId)
    .maybeSingle();
  return data?.risk_state ?? "normal"; // no risk profile yet = nothing to restrict
}

async function getUserTrustScore(userId: string): Promise<number> {
  const { data } = await supabase
    .from("trust_engine")
    .select("chiuba_trust_score")
    .eq("user_id", userId)
    .single();
  return data?.chiuba_trust_score ?? 0;
}

// Sum all outgoing transactions today (transfers, withdrawals, contributions, utility payments)
async function getDailyOutflow(userId: string): Promise<number> {
  const startOfDay = new Date();
  startOfDay.setHours(0, 0, 0, 0);

  const { data } = await supabase
    .from("transactions")
    .select("total_amount")
    .eq("initiated_by", userId)
    .eq("status", "success")
    .in("transaction_type", ["transfer", "withdraw", "contribution", "airtime", "bill", "data"])
    .gte("created_at", startOfDay.toISOString());

  return (data ?? []).reduce((sum, t) => sum + (t.total_amount ?? 0), 0);
}

async function getUserWalletBalance(userId: string): Promise<number> {
  const { data } = await supabase
    .from("accounts")
    .select("balance")
    .eq("owner_id", userId)
    .eq("owner_type", "user")
    .eq("account_status", "active")
    .single();
  return data?.balance ?? 0;
}

// ── Main enforcement function ─────────────────────────────────────────────────
// Call this BEFORE executing any financial or group action.
// Returns allowed=false to halt the operation; allowed=true to proceed.

export async function enforceRules(
  userId: string,
  action: RuleAction,
  options: { amount?: number; groupId?: string; eventId?: string } = {}
): Promise<RuleResult> {
  const { amount = 0, groupId, eventId } = options;

  try {

    // ── Rule 0: AML/Fraud risk-state restriction (takes priority over everything else) ─
    if (RESTRICTED_ACTIONS.has(action)) {
      const riskState = await getUserRiskState(userId);
      if (riskState === "restricted") {
        logBlock(userId, action, ENFORCEMENT_RULES.RISK_STATE_RESTRICTED, "critical", eventId,
          `risk_state=restricted — action blocked pending compliance review`);
        return {
          allowed: false,
          decision: "escalate_to_admin",
          reason: "Your account is temporarily restricted from this action pending a review. You can still view your account and complete any verification steps. Contact support if you believe this is a mistake.",
          ruleId: ENFORCEMENT_RULES.RISK_STATE_RESTRICTED,
          riskSeverity: "critical",
        };
      }
    }

    // ── Rule 1: CBN tier limits (all outgoing money operations) ───────────────
    const isOutflow = ["transfer", "withdraw", "contribution", "airtime", "bill", "data"].includes(action);
    const isDeposit = action === "deposit";

    if ((isOutflow || isDeposit) && amount > 0) {
      const kycTier = await getUserKycTier(userId);
      const limits = CBN_LIMITS[kycTier] ?? CBN_LIMITS[1];

      const cbNDailyRuleId = kycTier === 1
        ? ENFORCEMENT_RULES.CBN_TIER1_DAILY_LIMIT
        : kycTier === 2
        ? ENFORCEMENT_RULES.CBN_TIER2_DAILY_LIMIT
        : ENFORCEMENT_RULES.CBN_TIER3_DAILY_LIMIT;

      // Daily outflow limit
      if (isOutflow) {
        const todaySpend = await getDailyOutflow(userId);
        if (todaySpend + amount > limits.dailyLimit) {
          const remaining = Math.max(0, limits.dailyLimit - todaySpend);
          logBlock(userId, action, cbNDailyRuleId, "high", eventId,
            `Tier ${kycTier} daily limit. Spent today: ₦${todaySpend.toLocaleString()} + ₦${amount.toLocaleString()} > ₦${limits.dailyLimit.toLocaleString()}`);
          return {
            allowed: false,
            decision: "block",
            reason: `Daily limit reached. Your Tier ${kycTier} account allows ₦${limits.dailyLimit.toLocaleString()} per day. You have ₦${remaining.toLocaleString()} remaining today.`,
            ruleId: cbNDailyRuleId,
            riskSeverity: "high",
          };
        }
      }

      // Max balance limit (deposits only — Tier 1 and 2 have caps)
      if (isDeposit && limits.maxBalance !== null) {
        const balance = await getUserWalletBalance(userId);
        if (balance + amount > limits.maxBalance) {
          const canAccept = Math.max(0, limits.maxBalance - balance);
          const balanceRuleId = kycTier === 1
            ? ENFORCEMENT_RULES.CBN_TIER1_BALANCE_LIMIT
            : ENFORCEMENT_RULES.CBN_TIER2_BALANCE_LIMIT;
          logBlock(userId, action, balanceRuleId, "high", eventId,
            `Tier ${kycTier} balance limit. Current: ₦${balance.toLocaleString()} + ₦${amount.toLocaleString()} > ₦${limits.maxBalance.toLocaleString()}`);
          return {
            allowed: false,
            decision: "block",
            reason: `Wallet limit reached. Your Tier ${kycTier} account maximum is ₦${limits.maxBalance.toLocaleString()}. You can receive up to ₦${canAccept.toLocaleString()} more. Upgrade your KYC tier to increase your limit.`,
            ruleId: balanceRuleId,
            riskSeverity: "high",
          };
        }
      }
    }

    // ── Rule 2: Group creation requires Known trust band or above ─────────────
    if (action === "group_create") {
      const trustScore = await getUserTrustScore(userId);
      if (trustScore < MIN_SCORE_GROUP_CREATE) {
        logBlock(userId, action, ENFORCEMENT_RULES.TRUST_GROUP_CREATE, "medium", eventId,
          `Trust score ${trustScore.toFixed(2)} below minimum ${MIN_SCORE_GROUP_CREATE}`);
        return {
          allowed: false,
          decision: "restrict_action",
          reason: "You need more transaction history before creating a group. Keep using CHiUBA — your access will unlock as you build your record.",
          ruleId: ENFORCEMENT_RULES.TRUST_GROUP_CREATE,
          riskSeverity: "medium",
        };
      }
    }

    // ── Rule 3: Early payout requires Trusted band or above ──────────────────
    if (action === "early_payout") {
      const trustScore = await getUserTrustScore(userId);
      if (trustScore < MIN_SCORE_EARLY_PAYOUT) {
        logBlock(userId, action, ENFORCEMENT_RULES.TRUST_EARLY_PAYOUT, "medium", eventId,
          `Trust score ${trustScore.toFixed(2)} below minimum ${MIN_SCORE_EARLY_PAYOUT}`);
        return {
          allowed: false,
          decision: "restrict_action",
          reason: "Early payout slots are available for Trusted members and above. Build your contribution history to unlock this feature.",
          ruleId: ENFORCEMENT_RULES.TRUST_EARLY_PAYOUT,
          riskSeverity: "medium",
        };
      }
    }

    // ── Rule 4: Group join — CBN tier must support the contribution amount ───────
    // Payout is exempt — it's an internal wallet-to-wallet move inside CHiUBA.
    // Only the contribution (money leaving user's wallet) is CBN-regulated at join time.
    if (action === "group_join" && amount > 0) {
      const kycTier = await getUserKycTier(userId);
      const limits = CBN_LIMITS[kycTier] ?? CBN_LIMITS[1];
      if (amount > limits.dailyLimit) {
        logBlock(userId, action, ENFORCEMENT_RULES.CBN_GROUP_JOIN_TIER, "high", eventId,
          `Tier ${kycTier} daily limit ₦${limits.dailyLimit.toLocaleString()} < group contribution ₦${amount.toLocaleString()}`);
        return {
          allowed: false,
          decision: "block",
          reason: `Your account (Tier ${kycTier}) cannot support this group's contribution of ₦${amount.toLocaleString()} per cycle. Your current daily limit is ₦${limits.dailyLimit.toLocaleString()}. Upgrade your KYC tier to join this group.`,
          ruleId: ENFORCEMENT_RULES.CBN_GROUP_JOIN_TIER,
          riskSeverity: "high",
        };
      }
    }

    // ── Rule 5: Group activation — composition + health check ─────────────────
    if (action === "group_activate" && groupId) {
      const check = await checkGroupComposition(groupId);
      if (!check.passed) {
        logBlock(userId, action, ENFORCEMENT_RULES.GROUP_COMPOSITION, "high", eventId, check.reason);
        return {
          allowed: false,
          decision: "block",
          reason: check.reason,
          ruleId: ENFORCEMENT_RULES.GROUP_COMPOSITION,
          riskSeverity: "high",
        };
      }
    }

    // ── All rules passed ──────────────────────────────────────────────────────
    return { allowed: true, decision: "allow", reason: "All rules passed", ruleId: null, riskSeverity: "low" };

  } catch (err) {
    // Rule engine failure = fail safe: block and escalate. Never silently allow on error.
    console.error("[RULES] Engine error — failing safe:", { userId, action, error: (err as Error).message });
    return {
      allowed: false,
      decision: "escalate_to_admin",
      reason: "Unable to verify account limits. Please try again in a moment.",
      ruleId: null,
      riskSeverity: "critical",
    };
  }
}

// ── Group composition check ───────────────────────────────────────────────────

async function checkGroupComposition(groupId: string): Promise<{ passed: boolean; reason: string }> {
  const { data: group } = await supabase
    .from("groups")
    .select("group_health_score, current_member_count")
    .eq("id", groupId)
    .single();

  if (!group) return { passed: false, reason: "Group not found." };

  // Health score must be above the unhealthy threshold
  const healthScore = group.group_health_score ?? 0;
  if (healthScore < MIN_GROUP_HEALTH) {
    return {
      passed: false,
      reason: `Group health score is too low (${healthScore}/100). Add more experienced members to improve the group composition before activating.`,
    };
  }

  // Get member trust scores
  const { data: members } = await supabase
    .from("group_members")
    .select("user_id, trust_score_at_join")
    .eq("group_id", groupId)
    .eq("status", "active");

  if (!members || members.length === 0) return { passed: false, reason: "No active members found." };

  const userIds = members.map(m => m.user_id);
  const { data: trustRows } = await supabase
    .from("trust_engine")
    .select("user_id, chiuba_trust_score")
    .in("user_id", userIds);

  const trustMap = new Map<string, number>();
  for (const row of (trustRows ?? [])) {
    if (row.chiuba_trust_score !== null) trustMap.set(row.user_id, row.chiuba_trust_score);
  }

  let lowRiskCount = 0, highRiskCount = 0;
  for (const member of members) {
    const score = trustMap.get(member.user_id) ?? (member.trust_score_at_join ?? 0);
    if (score >= 0.6) lowRiskCount++;        // Respected / Elder
    else if (score < 0.4) highRiskCount++;   // Emerging / Known
  }

  if (lowRiskCount < MIN_LOW_RISK_MEMBERS) {
    return {
      passed: false,
      reason: `Group needs at least ${MIN_LOW_RISK_MEMBERS} experienced members (Respected or Elder level). Currently has ${lowRiskCount}. Invite users with a stronger track record.`,
    };
  }

  if (highRiskCount > MAX_HIGH_RISK_MEMBERS) {
    return {
      passed: false,
      reason: `Group has too many new members (${highRiskCount}). A maximum of ${MAX_HIGH_RISK_MEMBERS} new members are allowed per group to protect the group's stability.`,
    };
  }

  return { passed: true, reason: "Composition check passed." };
}

// ── Block logging ─────────────────────────────────────────────────────────────
// Fire-and-forget. Logging failure never affects the block decision.

function logBlock(
  userId: string,
  action: string,
  ruleId: string,
  severity: "low" | "medium" | "high" | "critical",
  eventId?: string,
  note?: string,
): void {
  console.warn(`[RULES] BLOCKED user=${userId} action=${action} severity=${severity}${note ? ` | ${note}` : ""}`);

  // Only write to DB when we have an event_id (rule_execution_log requires it)
  if (!eventId) return;

  supabase.from("rule_execution_log").insert({
    rule_id:        ruleId,
    user_id:        userId,
    event_id:       eventId,
    decision:       "block",
    risk_severity:  severity,
    execution_note: note ?? null,
    executed_at:    new Date().toISOString(),
  }).then(({ error }) => {
    if (error) console.error("[RULES] Failed to write execution log:", error.message);
  });
}
