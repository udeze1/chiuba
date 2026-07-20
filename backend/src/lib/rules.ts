import { supabase } from "./supabase";
import { evaluateRiskPolicy } from "./riskPolicy";
import { logPrediction } from "./predictions";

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
  FREE_RIDER_FLAG:         "b1c2d3e4-0012-0000-0000-000000000012",
  WITHDRAWAL_MANUAL_REVIEW: "b1c2d3e4-0013-0000-0000-000000000013",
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
// Proven track record in THIS group, on top of platform-wide trust — a
// Trusted-band member who just joined a group hasn't earned anything here yet.
const MIN_ON_TIME_CONTRIBUTIONS_FOR_EARLY_PAYOUT = 2;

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
  // Distinct from allowed=false (hard block): the action IS allowed to
  // proceed as far as record-creation, but the caller should hold it
  // (pending, no external provider call yet) rather than auto-complete it.
  // Only ever true when allowed=true.
  requiresManualReview?: boolean;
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
        logBlock(userId, action, ENFORCEMENT_RULES.RISK_STATE_RESTRICTED, "critical", eventId, groupId,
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
      // Pre-KYC users carry kyc_tier=0 (a real, common state — see
      // getUserKycTier), which isn't one of the three CBN tiers. CBN_LIMITS
      // already falls back to Tier 1's numbers for any tier it doesn't
      // recognize; effectiveTier keeps the ruleId and user-facing "Tier N"
      // wording in sync with whichever limit actually got applied, instead
      // of quoting the raw (possibly 0, or otherwise unrecognized) DB value.
      const effectiveTier = CBN_LIMITS[kycTier] ? kycTier : 1;
      const limits = CBN_LIMITS[effectiveTier];

      const cbNDailyRuleId = effectiveTier === 1
        ? ENFORCEMENT_RULES.CBN_TIER1_DAILY_LIMIT
        : effectiveTier === 2
        ? ENFORCEMENT_RULES.CBN_TIER2_DAILY_LIMIT
        : ENFORCEMENT_RULES.CBN_TIER3_DAILY_LIMIT;

      // Daily outflow limit
      if (isOutflow) {
        const todaySpend = await getDailyOutflow(userId);
        if (todaySpend + amount > limits.dailyLimit) {
          const remaining = Math.max(0, limits.dailyLimit - todaySpend);
          logBlock(userId, action, cbNDailyRuleId, "high", eventId, groupId,
            `Tier ${effectiveTier} daily limit. Spent today: ₦${todaySpend.toLocaleString()} + ₦${amount.toLocaleString()} > ₦${limits.dailyLimit.toLocaleString()}`);
          return {
            allowed: false,
            decision: "block",
            reason: `Daily limit reached. Your Tier ${effectiveTier} account allows ₦${limits.dailyLimit.toLocaleString()} per day. You have ₦${remaining.toLocaleString()} remaining today.`,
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
          const balanceRuleId = effectiveTier === 1
            ? ENFORCEMENT_RULES.CBN_TIER1_BALANCE_LIMIT
            : ENFORCEMENT_RULES.CBN_TIER2_BALANCE_LIMIT;
          logBlock(userId, action, balanceRuleId, "high", eventId, groupId,
            `Tier ${effectiveTier} balance limit. Current: ₦${balance.toLocaleString()} + ₦${amount.toLocaleString()} > ₦${limits.maxBalance.toLocaleString()}`);
          return {
            allowed: false,
            decision: "block",
            reason: `Wallet limit reached. Your Tier ${effectiveTier} account maximum is ₦${limits.maxBalance.toLocaleString()}. You can receive up to ₦${canAccept.toLocaleString()} more. Upgrade your KYC tier to increase your limit.`,
            ruleId: balanceRuleId,
            riskSeverity: "high",
          };
        }
      }
    }

    // ── Rule 1.5: Withdrawal manual-review hold (policy-driven, MM-08) ────────
    // Distinct from Rule 0's hard block: allowed stays true (the caller still
    // creates the transaction record) but requiresManualReview tells the
    // caller to hold it — pending, no external provider call — instead of
    // auto-completing it. The threshold and every other dimension this
    // checks live in risk_policies (backend/src/lib/riskPolicy.ts), not as a
    // code constant, so ops can retune it without a deploy. Only amount and
    // risk_state are wired into the policy context today; trust score,
    // account age, and device risk are real, evaluated RiskPolicyConfig
    // fields with no live signal here yet — adding them later is new context
    // fields at this call site, not a new decision path.
    if (action === "withdraw" && amount > 0) {
      const riskState = await getUserRiskState(userId);
      const policyEvaluation = await evaluateRiskPolicy("withdrawal_manual_review", { amount, riskState });

      if (policyEvaluation.requiresReview) {
        await supabase.from("rule_execution_log").insert({
          rule_id:        ENFORCEMENT_RULES.WITHDRAWAL_MANUAL_REVIEW,
          user_id:        userId,
          event_id:       eventId ?? null,
          group_id:       groupId ?? null,
          decision:       "flag",
          risk_severity:  "high",
          execution_note: policyEvaluation.reason,
          executed_at:    new Date().toISOString(),
        }).then(({ error }) => {
          if (error) console.error("[RULES] Failed to write execution log:", error.message);
        });

        return {
          allowed: true,
          decision: "flag",
          reason: "Your withdrawal is being held for a quick review before it's sent. We'll update you shortly.",
          ruleId: ENFORCEMENT_RULES.WITHDRAWAL_MANUAL_REVIEW,
          riskSeverity: "high",
          requiresManualReview: true,
        };
      }
    }

    // ── Rule 2: Group creation requires Known trust band or above ─────────────
    if (action === "group_create") {
      const trustScore = await getUserTrustScore(userId);
      if (trustScore < MIN_SCORE_GROUP_CREATE) {
        logBlock(userId, action, ENFORCEMENT_RULES.TRUST_GROUP_CREATE, "medium", eventId, groupId,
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

    // ── Rule 3: Early payout requires Trusted band + proven contribution
    // history in this specific group ─────────────────────────────────────────
    // Trust score alone isn't enough — a Trusted-band member who just joined
    // this particular group hasn't proven anything here yet. Strengthened
    // per this session's direction: Trusted+ AND a real track record in the
    // requesting group, not just platform-wide reputation.
    if (action === "early_payout") {
      const trustScore = await getUserTrustScore(userId);
      if (trustScore < MIN_SCORE_EARLY_PAYOUT) {
        logBlock(userId, action, ENFORCEMENT_RULES.TRUST_EARLY_PAYOUT, "medium", eventId, groupId,
          `Trust score ${trustScore.toFixed(2)} below minimum ${MIN_SCORE_EARLY_PAYOUT}`);
        return {
          allowed: false,
          decision: "restrict_action",
          reason: "Early payout slots are available for Trusted members and above. Build your contribution history to unlock this feature.",
          ruleId: ENFORCEMENT_RULES.TRUST_EARLY_PAYOUT,
          riskSeverity: "medium",
        };
      }

      if (groupId) {
        const { data: member } = await supabase
          .from("group_members")
          .select("total_contributions_made, total_contributions_missed")
          .eq("group_id", groupId)
          .eq("user_id", userId)
          .maybeSingle();

        const made   = member?.total_contributions_made   ?? 0;
        const missed = member?.total_contributions_missed ?? 0;

        if (made < MIN_ON_TIME_CONTRIBUTIONS_FOR_EARLY_PAYOUT || missed > 0) {
          logBlock(userId, action, ENFORCEMENT_RULES.TRUST_EARLY_PAYOUT, "medium", eventId, groupId,
            `Contribution history in this group insufficient: made=${made}, missed=${missed}`);
          return {
            allowed: false,
            decision: "restrict_action",
            reason: `Early payout in this group requires at least ${MIN_ON_TIME_CONTRIBUTIONS_FOR_EARLY_PAYOUT} on-time contributions here and zero missed contributions. Keep contributing to unlock this.`,
            ruleId: ENFORCEMENT_RULES.TRUST_EARLY_PAYOUT,
            riskSeverity: "medium",
          };
        }
      }
    }

    // ── Rule 4: Group join — CBN tier must support the contribution amount ───────
    // Payout is exempt — it's an internal wallet-to-wallet move inside CHiUBA.
    // Only the contribution (money leaving user's wallet) is CBN-regulated at join time.
    if (action === "group_join" && amount > 0) {
      const kycTier = await getUserKycTier(userId);
      const effectiveTier = CBN_LIMITS[kycTier] ? kycTier : 1;
      const limits = CBN_LIMITS[effectiveTier];
      if (amount > limits.dailyLimit) {
        logBlock(userId, action, ENFORCEMENT_RULES.CBN_GROUP_JOIN_TIER, "high", eventId, groupId,
          `Tier ${effectiveTier} daily limit ₦${limits.dailyLimit.toLocaleString()} < group contribution ₦${amount.toLocaleString()}`);
        return {
          allowed: false,
          decision: "block",
          reason: `Your account (Tier ${effectiveTier}) cannot support this group's contribution of ₦${amount.toLocaleString()} per cycle. Your current daily limit is ₦${limits.dailyLimit.toLocaleString()}. Upgrade your KYC tier to join this group.`,
          ruleId: ENFORCEMENT_RULES.CBN_GROUP_JOIN_TIER,
          riskSeverity: "high",
        };
      }
    }

    // ── Rule 5: Group activation — composition + health check ─────────────────
    if (action === "group_activate" && groupId) {
      const check = await checkGroupComposition(groupId);
      if (!check.passed) {
        logBlock(userId, action, ENFORCEMENT_RULES.GROUP_COMPOSITION, "high", eventId, groupId, check.reason);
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

// ── Payout order ranking ──────────────────────────────────────────────────────
// The Rule Engine is the only component authorized to decide payout order —
// Trust and Group Behavioral Intelligence are information providers, not
// decision-makers (see CLAUDE.md's guiding principle). Combines three inputs,
// none newly computed here — all three already exist and already run
// nightly/continuously elsewhere:
//   - trust_engine.chiuba_trust_score        (platform-wide trust)
//   - group_behavior_metrics.group_behavior_score, lifetime window
//     (commitment, cross-group consistency, social capital — groupBehavior.ts)
//   - this group's own contribution history  (group_members counters)
// Weights are fixed and documented, same treatment as groupHealth.ts's
// composition/performance split (60/40) — tunable here, not user-configurable.
const PAYOUT_RANK_WEIGHT_TRUST           = 0.40;
const PAYOUT_RANK_WEIGHT_GROUP_BEHAVIOR  = 0.35;
const PAYOUT_RANK_WEIGHT_THIS_GROUP_HIST = 0.25;

export type PayoutRankEntry = { userId: string; memberId: string; position: number; compositeScore: number };

export async function rankPayoutOrder(groupId: string): Promise<PayoutRankEntry[]> {
  const { data: members } = await supabase
    .from("group_members")
    .select("id, user_id, total_contributions_made, total_contributions_missed")
    .eq("group_id", groupId)
    .eq("status", "active");

  if (!members || members.length === 0) return [];

  const userIds = members.map(m => m.user_id);

  const [trustRes, behaviorRes] = await Promise.all([
    supabase.from("trust_engine").select("user_id, chiuba_trust_score").in("user_id", userIds),
    supabase.from("group_behavior_metrics").select("user_id, group_behavior_score").in("user_id", userIds).eq("window_type", "lifetime"),
  ]);

  const trustMap    = new Map((trustRes.data    ?? []).map(r => [r.user_id, r.chiuba_trust_score    ?? 0]));
  const behaviorMap = new Map((behaviorRes.data ?? []).map(r => [r.user_id, r.group_behavior_score  ?? 0]));

  const ranked = members.map(m => {
    const trust    = trustMap.get(m.user_id)    ?? 0;
    const behavior = behaviorMap.get(m.user_id) ?? 0;

    const totalAttempts = (m.total_contributions_made ?? 0) + (m.total_contributions_missed ?? 0);
    // Neutral 0.5 for a brand-new member with no history yet in this group —
    // same "hasn't proven or failed yet" convention groupHealth.ts uses.
    const thisGroupHistory = totalAttempts > 0
      ? (m.total_contributions_made ?? 0) / totalAttempts
      : 0.5;

    const compositeScore =
      trust           * PAYOUT_RANK_WEIGHT_TRUST +
      behavior        * PAYOUT_RANK_WEIGHT_GROUP_BEHAVIOR +
      thisGroupHistory * PAYOUT_RANK_WEIGHT_THIS_GROUP_HIST;

    return { userId: m.user_id, memberId: m.id, compositeScore };
  });

  ranked.sort((a, b) => b.compositeScore - a.compositeScore);

  return ranked.map((r, idx) => ({ ...r, position: idx + 1 }));
}

// ── Free-rider enforcement loop ───────────────────────────────────────────────
// Connects two signals that were already computed nightly and doing nothing
// with the result — behavioral_signals.free_rider_score (signals.ts's
// enrichUserSignals) and group_behavior_metrics.payout_seeking_flag
// (groupBehavior.ts) — to a real, conservative action. Deliberately NOT
// wired to pause_payout_eligibility: flag + notify the leader only, the same
// conservative "escalate, don't auto-block" pattern already used for AML
// risk-state restriction. Rules.ts remains the only place that turns these
// signals into a decision — the signal producers never act on their own output.
const FREE_RIDER_SCORE_THRESHOLD = 60; // behavioral_signals.free_rider_score is 0-100

export async function checkAndFlagFreeRiders(): Promise<{ flagged: number; errors: string[] }> {
  const errors: string[] = [];
  let flagged = 0;

  const { data: signalRows } = await supabase
    .from("behavioral_signals")
    .select("user_id, free_rider_score, created_at")
    .not("free_rider_score", "is", null)
    .order("created_at", { ascending: false });

  const latestScoreByUser = new Map<string, number>();
  for (const row of signalRows ?? []) {
    if (!latestScoreByUser.has(row.user_id)) latestScoreByUser.set(row.user_id, row.free_rider_score);
  }

  const { data: flaggedBehaviorRows } = await supabase
    .from("group_behavior_metrics")
    .select("user_id")
    .eq("window_type", "30_day")
    .eq("payout_seeking_flag", true);

  const candidateUserIds = new Set<string>([
    ...[...latestScoreByUser.entries()].filter(([, score]) => score >= FREE_RIDER_SCORE_THRESHOLD).map(([userId]) => userId),
    ...(flaggedBehaviorRows ?? []).map(r => r.user_id),
  ]);

  for (const userId of candidateUserIds) {
    try {
      // Every currently-active group this user belongs to — the signal is
      // about overall behavior, relevant to every group they're in right now.
      const { data: memberships } = await supabase
        .from("group_members")
        .select("id, group_id")
        .eq("user_id", userId)
        .eq("status", "active");

      for (const membership of memberships ?? []) {
        // Don't re-flag the same user/group pair every night — check for an
        // existing, still-recent flag first.
        const { data: existingFlag } = await supabase
          .from("rule_execution_log")
          .select("id")
          .eq("user_id", userId)
          .eq("group_id", membership.group_id)
          .eq("decision", "flag_as_free_rider")
          .order("executed_at", { ascending: false })
          .limit(1)
          .maybeSingle();

        if (existingFlag) continue;

        await supabase.from("rule_execution_log").insert({
          rule_id:              ENFORCEMENT_RULES.FREE_RIDER_FLAG,
          user_id:              userId,
          group_id:             membership.group_id,
          decision:             "flag_as_free_rider",
          risk_severity:        "medium",
          free_rider_flagged:   true,
          group_leader_notified: true,
          execution_note:       `free_rider_score=${latestScoreByUser.get(userId) ?? "n/a"}, payout_seeking_flag=${(flaggedBehaviorRows ?? []).some(r => r.user_id === userId)}`,
          executed_at:          new Date().toISOString(),
        });

        // Prediction Intelligence — this flag IS a prediction ("this member
        // will likely default or be removed from this group"). Resolved by
        // groupMembership.ts's removeDefaultingMember() if it comes true;
        // deliberately left unresolved otherwise (see predictions.ts header
        // comment — "not removed" isn't unambiguously "wrong").
        logPrediction({
          predictionType:   "free_rider_risk",
          entityType:       "user",
          entityId:         userId,
          predictedValue:   "will_default_or_be_removed",
          confidenceScore:  latestScoreByUser.get(userId) ?? undefined,
        }).catch(err => console.error("[PREDICTIONS] free_rider_risk log failed:", (err as Error).message));

        flagged++;
      }
    } catch (err) {
      errors.push(`${userId}: ${(err as Error).message}`);
    }
  }

  return { flagged, errors };
}

// ── Block logging ─────────────────────────────────────────────────────────────
// Fire-and-forget. Logging failure never affects the block decision.
//
// enforceRules() runs as a pre-flight gate — before any transaction or event
// exists — so eventId is almost never available at the point a block
// happens. rule_execution_log.event_id is nullable specifically for this
// (see migration 20260729_rule_engine_execution_log_and_seed.sql): a block
// is logged for what it is, a decision made before any event existed, not
// forced to pretend one did.

function logBlock(
  userId: string,
  action: string,
  ruleId: string,
  severity: "low" | "medium" | "high" | "critical",
  eventId?: string,
  groupId?: string,
  note?: string,
): void {
  console.warn(`[RULES] BLOCKED user=${userId} action=${action} severity=${severity}${note ? ` | ${note}` : ""}`);

  supabase.from("rule_execution_log").insert({
    rule_id:        ruleId,
    user_id:        userId,
    event_id:       eventId ?? null,
    group_id:       groupId ?? null,
    decision:       "block",
    risk_severity:  severity,
    execution_note: note ?? null,
    executed_at:    new Date().toISOString(),
  }).then(({ error }) => {
    if (error) console.error("[RULES] Failed to write execution log:", error.message);
  });
}
