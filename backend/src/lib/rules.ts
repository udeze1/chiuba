import { trustStateFromStored, rankingBandsForSet, isTrustThreeStateEnforced } from "./trustThreeState";
import { assessMemberObligations, consumerActive, decideFromResolved, effectiveCountersFor, isResolverObserving, memberKey, observe } from "./obligationAssessment";
import { supabase } from "./supabase";
import { evaluateRiskPolicy } from "./riskPolicy";
import { hasRecordedSanctionsMatch } from "./fraud";
import { logPrediction } from "./predictions";
import { scoreToBand } from "./trust";
import { getGroupComposition } from "./groupHealth";
import { rankByCriteria, payoutRankCriteria } from "./payoutRanking";
import {
  GROUP_CONTRIBUTION_LIMITS,
  BANDS_ALLOWED_TO_CREATE_GROUP,
  GROUP_HEALTH_CONFIG,
  GROUP_LIMITS,
  MIN_ON_TIME_CONTRIBUTIONS_FOR_EARLY_PAYOUT,
  EMERGENCY_FUND_DEBT_CONFIG,
} from "../config/groupSavingsConfig";
import { getOutstandingDebtSummary } from "./emergencyFundDebt";
import { countActiveMemberships, countGroupsLed } from "./groupLimits";
import { drawKey, payoutDrawSeed } from "./payoutDraw";
import { getRotationInfo } from "./groupRotation";
import { runInBackground } from "./backgroundTask";
import { getNewDeviceRestriction, getRestrictedOutflowSince, NEW_DEVICE_OUTFLOW_CAP, NEW_DEVICE_WINDOW_HOURS } from "./deviceBinding";
import { sumConfirmedReversedOutflow } from "./confirmedOutflow";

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
  GROUP_CONTRIBUTION_CEILING: "b1c2d3e4-0014-0000-0000-000000000014",
  MAX_ACTIVE_GROUPS_EXCEEDED: "b1c2d3e4-0015-0000-0000-000000000015",
  MAX_GROUPS_LED_EXCEEDED:    "b1c2d3e4-0016-0000-0000-000000000016",
  UTILITY_MANUAL_REVIEW:      "b1c2d3e4-0017-0000-0000-000000000017",
  EMERGENCY_FUND_DEBT_BLOCK:  "b1c2d3e4-0018-0000-0000-000000000018",
  EF_RELIANCE_FLAG:           "b1c2d3e4-0019-0000-0000-000000000019",
  LIVENESS_VERIFICATION_REQUIRED: "b1c2d3e4-0020-0000-0000-000000000020",
  NEW_DEVICE_OUTFLOW_CAP:     "b1c2d3e4-0021-0000-0000-000000000021",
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

/** Stage 4: the verified-identity money gate. Always on in production (no override); elsewhere only when KYC_TIER_GATE_ENFORCED=true. */
export function kycTierGateEnforced(env: Record<string, string | undefined> = process.env): boolean {
  return env.NODE_ENV === "production" || env.KYC_TIER_GATE_ENFORCED === "true";
}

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
export const MIN_SCORE_GROUP_CREATE  = 0.4;  // Trusted and above — deliberately the same bar as early payout
// Early payout's own trust-band gate is no longer a separate hardcoded
// threshold here — it reads trust_engine.early_payout directly (see Rule 3
// below), which is the same 0.4/Trusted+ bar, computed once in trust.ts.

// ── Group composition thresholds ──────────────────────────────────────────────
const MIN_LOW_RISK_MEMBERS  = 2;   // at least 2 Respected/Elder (score ≥ 0.6)
const MAX_HIGH_RISK_MEMBERS = 3;   // no more than 3 Emerging/Known (score < 0.4)
// Health-score floor lives in GROUP_HEALTH_CONFIG.MIN_HEALTH_SCORE now (MVP-configurable).

// ── Types ─────────────────────────────────────────────────────────────────────

export type RuleAction =
  | "deposit" | "transfer" | "withdraw"
  | "contribution" | "payout" | "early_payout"
  | "group_create" | "group_activate" | "group_join" | "group_lead_transfer"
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
  // FG-07: true only on a refusal caused by a TEMPORARY inability to read the risk state or policy. A caller that can try again later (the scheduled airtime run) must not treat it as a permanent failure.
  retryable?: boolean;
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

// FG-07 (founder-approved 10 December 2026): a READ ERROR is not "normal". It is returned as this value so the outward actions can refuse; an ABSENT row still means nothing to restrict.
const UNREADABLE_RISK_STATE = "unreadable";
/** The five actions that move money out of the customer's control. FG-07 refuses these when the risk state cannot be read; deposit, contribution, payout and early payout are deliberately unchanged. */
const OUTWARD_ACTIONS = new Set<RuleAction>(["transfer", "withdraw", "airtime", "data", "bill"]);

async function getUserRiskState(userId: string): Promise<string> {
  const { data, error } = await supabase
    .from("risk_profiles")
    .select("risk_state")
    .eq("user_id", userId)
    .maybeSingle();
  if (error) { console.error("[RULES] getUserRiskState: risk_profiles could not be read:", error.message); return UNREADABLE_RISK_STATE; }
  return data?.risk_state ?? "normal"; // no risk profile yet = nothing to restrict
}

// FG-05 (founder-APPROVED 10 December 2026, decision D-05a): a SCORE-driven restricted state blocks only the five outward actions; a SANCTIONS-driven one keeps all nine. risk_profiles records no source, so the source is read from the
// sanctions records: a recorded sanctions match (lib/fraud.ts hasRecordedSanctionsMatch: a sanctions_checks row OR a sanctions_match fraud flag), or a sanctions hold on the identity record (kyc_status = sanctions_review). A source that CANNOT BE READ counts as sanctions (fail closed). Only evaluated for a customer
// whose state is already restricted. This does not change lib/spendability.ts (group admission) or any other rule.
async function isSanctionsDrivenRestriction(userId: string): Promise<boolean> {
  try {
    const [match, kyc] = await Promise.all([
      hasRecordedSanctionsMatch(userId),      // the AUTHORITATIVE check (lib/fraud.ts): a sanctions_checks row OR a sanctions_match fraud flag; true = match, null = unreadable, false = none
      supabase.from("kyc_profiles").select("kyc_status").eq("user_id", userId).maybeSingle(),
    ]);
    if (match !== false) return true;                      // a match, or null (unreadable or unknown): counts as sanctions
    if (kyc.error) return true;
    return (kyc.data as { kyc_status?: string } | null)?.kyc_status === "sanctions_review";      // the identity-record sanctions hold is preserved
  } catch { return true; }
}

function unreadableRefusal(): RuleResult {
  return {
    allowed: false,
    decision: "block",
    reason: "We couldn't check your account just now. Nothing has been taken. Please try again in a moment.",
    ruleId: ENFORCEMENT_RULES.RISK_STATE_RESTRICTED,   // the existing Rule 0 id: no new rule row
    riskSeverity: "high",
    retryable: true,
  };
}

// Fail-closed, deliberately, unlike getUserRiskState above: a missing row
// here means liveness genuinely hasn't been done, not "nothing to restrict".
// Every account that existed before this feature shipped was grandfathered
// to true (migration 20261001_liveness_verification_backfill.sql) — this
// only ever reads false for a signup that hasn't completed the new
// LivenessCheckScreen step yet.
async function getUserLivenessStatus(userId: string): Promise<boolean> {
  const { data } = await supabase
    .from("identity_verification")
    .select("selfie_verified")
    .eq("user_id", userId)
    .maybeSingle();
  return data?.selfie_verified ?? false;
}

// Stage 3B Task 3 (T1-T5): the stored Trust row WITH its recorded input states, for the three-state treatment (only read when TRUST_THREE_STATE_ENFORCEMENT is on).
async function getUserTrustRow(userId: string) {
  const { data } = await supabase.from("trust_engine").select("chiuba_trust_score, early_payout, inputs_snapshot").eq("user_id", userId).maybeSingle();
  return data;
}

async function getUserTrustScore(userId: string): Promise<number> {
  const { data } = await supabase
    .from("trust_engine")
    .select("chiuba_trust_score")
    .eq("user_id", userId)
    .single();
  return data?.chiuba_trust_score ?? 0;
}

// Trust Engine as the single source of truth for early-payout eligibility —
// reads the actual computed outputs (trust.ts's limitsForBand()) instead of
// re-deriving a parallel hardcoded score threshold. A missing row (never
// computed yet) reads as the least-privileged case on every field.
async function getUserEarlyPayoutSignals(userId: string): Promise<{
  earlyPayoutBand: boolean;
  severeViolation: boolean;
  inRecoveryMode: boolean;
}> {
  const { data } = await supabase
    .from("trust_engine")
    .select("early_payout, severe_violation, in_recovery_mode, chiuba_trust_score, inputs_snapshot")
    .eq("user_id", userId)
    .maybeSingle();
  // Stage 3B T3/T5: with three-state enforcement on, the Trusted+ flag counts only if the Trust evidence is measured (a flag computed from missing inputs is not a band).
  const evidenceOk = !isTrustThreeStateEnforced() || trustStateFromStored(data).state !== "insufficient";
  return {
    earlyPayoutBand: evidenceOk ? (data?.early_payout ?? false) : false,
    severeViolation: data?.severe_violation ?? false,
    inRecoveryMode:  data?.in_recovery_mode ?? false,
  };
}

async function getGroupHealthScore(groupId: string): Promise<number> {
  const { data } = await supabase
    .from("groups")
    .select("group_health_score")
    .eq("id", groupId)
    .maybeSingle();
  return data?.group_health_score ?? 0;
}

// Sum all outgoing transactions today (transfers, withdrawals, contributions, utility payments).
// These are the values actually STORED in transactions.transaction_type — note
// "withdrawal", not "withdraw" (which is only the RuleAction name passed to
// enforceRules). The query used "withdraw" until 2026-10-04, which matched no
// row, so successful withdrawals never counted toward the tier daily limit.
async function getDailyOutflow(userId: string): Promise<number> {
  const startOfDay = new Date();
  startOfDay.setHours(0, 0, 0, 0);

  // FG-30 (founder-approved 10 December 2026): payments still in flight (pending, processing) count with the successful ones, so a request made while another is in flight cannot spend the same budget twice. Failed and reversed payments do not
  // count. One row has one status, so a payment moving pending -> processing -> success is counted once, and one that fails frees its amount. An unreadable history THROWS into the engine's existing fail-safe catch: a read failure is never read as zero spent.
  const { data, error } = await supabase
    .from("transactions")
    .select("total_amount")
    .eq("initiated_by", userId)
    .in("status", ["pending", "processing", "success"])
    .in("transaction_type", ["transfer", "withdrawal", "contribution", "airtime", "bill", "data"])
    .gte("created_at", startOfDay.toISOString());
  if (error) throw new Error(`daily outflow lookup failed: ${error.message}`);

  // Founder decision, 11 December 2026: an outflow the provider confirmed after the payment was reversed (Day-100 policy keeps it reversed and flagged) counts too. It is a different status, so it is never counted twice.
  const confirmedReversed = await sumConfirmedReversedOutflow(userId, ["transfer", "withdrawal", "contribution", "airtime", "bill", "data"], startOfDay.toISOString());
  return (data ?? []).reduce((sum, t) => sum + (t.total_amount ?? 0), 0) + confirmedReversed;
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

    // ── Rule 0 / Rule 0.5: AML/Fraud risk-state restriction, and liveness
    // verification (CBN Instant Payment Guidelines, 12 March 2026 —
    // mandatory liveness check before an online account can move money).
    // Independent checks against different tables — dispatched together so
    // their round trips overlap instead of adding up, but still evaluated
    // and reported in the same order as if they'd run sequentially: risk-
    // state restriction takes priority over everything else (Rule 0,
    // unchanged), liveness is checked second (Rule 0.5). Liveness applies to
    // the same action set as Rule 0, deliberately — this is an identity-
    // fraud-prevention gate, not a CBN transaction-limit rule, so it applies
    // to every action that moves money including internal "contribution"
    // (an unverified selfie is exactly as much of a fraud risk moving money
    // into a group pool as moving it externally). Every account that
    // existed before this feature shipped was grandfathered to
    // selfie_verified=true (migration
    // 20261001_liveness_verification_backfill.sql, applied 2026-09-24,
    // live-verified: 5,746/5,746 rows) — this only ever blocks a genuinely
    // new signup that hasn't completed the new LivenessCheckScreen step yet.
    // The normal onboarding flow already requires that step before a user
    // can reach the home screen at all, so in practice this is a
    // defense-in-depth backstop, not the primary UX mechanism.
    if (RESTRICTED_ACTIONS.has(action)) {
      const riskStatePromise = getUserRiskState(userId);
      const livenessPromise = getUserLivenessStatus(userId);

      // Rule 0.
      const riskState = await riskStatePromise;
      if (riskState === UNREADABLE_RISK_STATE && OUTWARD_ACTIONS.has(action)) {
        logBlock(userId, action, ENFORCEMENT_RULES.RISK_STATE_RESTRICTED, "high", eventId, groupId, "risk_state could not be read — outward action refused (FG-07), nothing taken");
        return unreadableRefusal();
      }
      if (riskState === "restricted" && (OUTWARD_ACTIONS.has(action) || await isSanctionsDrivenRestriction(userId))) {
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

      // Rule 0.5.
      const livenessVerified = await livenessPromise;
      if (!livenessVerified) {
        logBlock(userId, action, ENFORCEMENT_RULES.LIVENESS_VERIFICATION_REQUIRED, "high", eventId, groupId,
          "selfie_verified=false — liveness check required before this account can move money");
        return {
          allowed: false,
          decision: "block",
          reason: "Please complete your identity verification (selfie check) to continue.",
          ruleId: ENFORCEMENT_RULES.LIVENESS_VERIFICATION_REQUIRED,
          riskSeverity: "high",
        };
      }

      // Rule 0.6 (KYC Stage 4, KYC-06, D-K5): the recorded verified-identity decision. Tier 0 (no BVN/NIN decision) cannot move money, whatever its liveness flag says; a customer under a sanctions hold cannot
      // move money even with a tier. Unreadable = blocked (fail closed). Always on in production; elsewhere it is opt-in (KYC_TIER_GATE_ENFORCED=true) so
      // the seeded development accounts keep working. Reuses the liveness rule id on purpose: no new rule row is needed and the customer wording is the same.
      if (kycTierGateEnforced()) {
        const { data: kycRow, error: kycErr } = await supabase.from("kyc_profiles").select("kyc_tier, kyc_status").eq("user_id", userId).maybeSingle();
        const row = kycRow as { kyc_tier?: number; kyc_status?: string } | null;
        // A tier of 1 or more can only be written with a verified BVN/NIN and selfie (database guard), so the tier plus a status that is not a hold is the verified-identity decision. A customer
        // verified at Tier 1 whose later Tier 2 request was rejected keeps tier 1 and stays able to use it.
        const verified = !kycErr && !!row && (row.kyc_tier ?? 0) >= 1 && row.kyc_status !== "sanctions_review";
        if (!verified) {
          logBlock(userId, action, ENFORCEMENT_RULES.LIVENESS_VERIFICATION_REQUIRED, "high", eventId, groupId,
            "no recorded verified-identity decision (tier 0, unverified status, or unreadable) — action blocked");
          return {
            allowed: false,
            decision: "block",
            reason: "Please complete your identity verification to continue.",
            ruleId: ENFORCEMENT_RULES.LIVENESS_VERIFICATION_REQUIRED,
            riskSeverity: "high",
          };
        }
      }
    }

    // ── Rule 1: CBN tier limits (money leaving/entering the regulated system) ─
    // "contribution" deliberately excluded — Group Savings is an internal
    // CHiUBA ledger movement (wallet → group pool, both inside the platform),
    // not money leaving or entering the regulated system, so CBN daily-limit
    // math doesn't apply to it. CBN tiers still gate transfer/withdraw/
    // airtime/bill/data — every one of those actually moves money to/from
    // outside CHiUBA. AML risk-state restriction (Rule 0, above) still covers
    // contribution regardless — this only removes the CBN numeric limit.
    const isOutflow = ["transfer", "withdraw", "airtime", "bill", "data"].includes(action);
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

    // ── Rule 1.1: CBN new-device cap — ₦20,000 cumulative EXTERNAL outflow for
    // the first 24 hours after a replacement device activation (CBN instant-
    // payment guidelines, device binding). Only actions that leave CHiUBA
    // count: withdraw (external bank transfer), airtime, data, bill — and, by the
    // founder's 2026-11-08 policy, Chiuba-to-Chiuba "transfer" (so a taken-over
    // account cannot park the money in a mule account). Group "contribution",
    // payouts and deposits are deliberately NOT covered: a customer who changed
    // phone must still meet their group commitments. Restriction state lives on the bound device (deviceBinding.ts);
    // a first binding or a re-recognised same device never restricts. Throws
    // on a lookup error, so the catch below fails safe (blocks) — never open.
    if (["withdraw", "airtime", "data", "bill", "transfer"].includes(action) && amount > 0) {
      const restriction = await getNewDeviceRestriction(userId);
      if (restriction) {
        // FG-41: counting "since activation" gave a fresh allowance at every re-binding. While a restriction is active, count everything sent in the trailing window. Same amount, same transaction types.
        // The database trigger still counts since activation until a migration is approved.
        const used = await getRestrictedOutflowSince(userId, new Date(Date.now() - NEW_DEVICE_WINDOW_HOURS * 3_600_000).toISOString());
        if (used + amount > NEW_DEVICE_OUTFLOW_CAP) {
          const remaining = Math.max(0, NEW_DEVICE_OUTFLOW_CAP - used);
          logBlock(userId, action, ENFORCEMENT_RULES.NEW_DEVICE_OUTFLOW_CAP, "high", eventId, groupId,
            `New-device cap. Restricted outflow in the last ${NEW_DEVICE_WINDOW_HOURS} hours: ₦${used.toLocaleString()} + ₦${amount.toLocaleString()} > ₦${NEW_DEVICE_OUTFLOW_CAP.toLocaleString()}`);
          return {
            allowed: false,
            decision: "block",
            reason: `For your security after a phone change, you can send up to ₦${NEW_DEVICE_OUTFLOW_CAP.toLocaleString()} in total out of your wallet in any ${NEW_DEVICE_WINDOW_HOURS} hours (to bank accounts, other Chiuba accounts, airtime, data and bills). You have ₦${remaining.toLocaleString()} left. This limit ends ${new Date(restriction.windowEndsAt).toUTCString()}. Group savings contributions aren't affected.`,
            ruleId: ENFORCEMENT_RULES.NEW_DEVICE_OUTFLOW_CAP,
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
      if (riskState === UNREADABLE_RISK_STATE) return unreadableRefusal();     // FG-07: a second read can fail after the first succeeded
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

    // ── Rule 1.6: Utility manual-review hold (policy-driven, MM-13) ───────────
    // Same shape as Rule 1.5 above, same evaluateRiskPolicy() engine, just a
    // separate policy_type ('utility_manual_review') so ops can tune
    // utilities independently of withdrawals. Covers airtime/data/bill —
    // the three RuleAction values utilities.ts already calls this with.
    if ((action === "airtime" || action === "data" || action === "bill") && amount > 0) {
      const riskState = await getUserRiskState(userId);
      if (riskState === UNREADABLE_RISK_STATE) return unreadableRefusal();     // FG-07
      const policyEvaluation = await evaluateRiskPolicy("utility_manual_review", { amount, riskState });

      if (policyEvaluation.requiresReview) {
        await supabase.from("rule_execution_log").insert({
          rule_id:        ENFORCEMENT_RULES.UTILITY_MANUAL_REVIEW,
          user_id:        userId,
          event_id:       eventId ?? null,
          group_id:       groupId ?? null,
          decision:       "block",
          risk_severity:  "high",
          execution_note: policyEvaluation.reason,
          executed_at:    new Date().toISOString(),
        }).then(({ error }) => {
          if (error) console.error("[RULES] Failed to write execution log:", error.message);
        });

        // FG-07: the policy itself could not be read. Refused before any debit, and retryable (a later attempt may read it).
        if (policyEvaluation.unreadable) return unreadableRefusal();
        // FG-25 (founder, 8 December 2026): a utility hold could never be released or cancelled, so the payment is REFUSED before any debit instead of being left pending.
        return {
          allowed: false,
          decision: "block",
          reason: "We can't complete this payment right now. Nothing has been taken from your wallet. Please contact Chiuba support.",
          ruleId: ENFORCEMENT_RULES.UTILITY_MANUAL_REVIEW,
          riskSeverity: "high",
        };
      }
    }

    // ── Rule 2: Group creation requires Trusted band or above, and the
    // proposed per-cycle contribution amount must sit within the creator's
    // band's ceiling (GROUP_CONTRIBUTION_LIMITS) — a Trusted creator cannot
    // set up a group whose contributions only an Elder could actually afford
    // to be proposing. `amount` is the group's contributionAmount here, not
    // an outflow — this is a policy ceiling, not a CBN check (see Rule 4's
    // removal note below for why CBN limits don't apply to internal group
    // movement at all).
    if (action === "group_create") {
      let trustScore = await getUserTrustScore(userId);
      let enforcedBand: string | null = null;
      if (isTrustThreeStateEnforced()) {
        // T3/T5: no band without measured evidence. "No band" is NOT "lowest band" and the audit score is not used: the person simply cannot be assessed yet.
        const ts = trustStateFromStored(await getUserTrustRow(userId));
        if (ts.state === "insufficient") {
          logBlock(userId, action, ENFORCEMENT_RULES.TRUST_GROUP_CREATE, "medium", eventId, groupId, `Trust evidence insufficient (${ts.reasons.join(", ")}): no band, so group creation is not yet assessable`);
          return { allowed: false, decision: "restrict_action", reason: "You need more transaction history before creating a group. Keep using CHiUBA — your access will unlock as you build your record.", ruleId: ENFORCEMENT_RULES.TRUST_GROUP_CREATE, riskSeverity: "medium" };
        }
        trustScore = ts.auditScoreNotForDecisions ?? 0; enforcedBand = ts.band;   // measured state: the score is decision-grade
      }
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

      const band = enforcedBand ?? scoreToBand(trustScore);
      const allowedBands: readonly string[] = BANDS_ALLOWED_TO_CREATE_GROUP;
      if (!allowedBands.includes(band)) {
        // trustScore >= MIN_SCORE_GROUP_CREATE (0.4) already guarantees this
        // in practice — 0.4 is exactly the Trusted floor — but this reads the
        // "which bands may create" policy from groupSavingsConfig.ts
        // explicitly, rather than re-deriving it from a single float
        // comparison that would drift silently if the config changed.
        logBlock(userId, action, ENFORCEMENT_RULES.TRUST_GROUP_CREATE, "medium", eventId, groupId,
          `Band ${band} is not permitted to create groups`);
        return {
          allowed: false,
          decision: "restrict_action",
          reason: "You need more transaction history before creating a group. Keep using CHiUBA — your access will unlock as you build your record.",
          ruleId: ENFORCEMENT_RULES.TRUST_GROUP_CREATE,
          riskSeverity: "medium",
        };
      }

      // Emergency Fund Debt Attribution & Recovery — a user with outstanding
      // debt in ANY group (this one or another) cannot create a new one
      // until it's fully settled. Creating a group makes them its leader, so
      // this belongs here alongside the MAX_GROUPS_LED_BY_USER check below,
      // not just at group_join.
      const createDebtSummary = await getOutstandingDebtSummary(userId);
      if (createDebtSummary.hasOutstanding) {
        logBlock(userId, action, ENFORCEMENT_RULES.EMERGENCY_FUND_DEBT_BLOCK, "medium", eventId, groupId,
          `Outstanding Emergency Fund debt ₦${createDebtSummary.totalOutstanding} across ${createDebtSummary.debtCount} debt(s)`);
        return {
          allowed: false,
          decision: "restrict_action",
          reason: "You have an outstanding Emergency Fund balance in another group. Settle it before creating a new group.",
          ruleId: ENFORCEMENT_RULES.EMERGENCY_FUND_DEBT_BLOCK,
          riskSeverity: "medium",
        };
      }

      if (amount > 0) {
        // Safe cast — the allowedBands.includes(band) check above already
        // guarantees band is one of GROUP_CONTRIBUTION_LIMITS's keys at
        // runtime; TS just can't narrow through a generic .includes() call.
        const ceiling = GROUP_CONTRIBUTION_LIMITS[band as keyof typeof GROUP_CONTRIBUTION_LIMITS];
        if (amount > ceiling) {
          logBlock(userId, action, ENFORCEMENT_RULES.GROUP_CONTRIBUTION_CEILING, "medium", eventId, groupId,
            `Proposed contribution ₦${amount.toLocaleString()} exceeds ${band} ceiling ₦${ceiling.toLocaleString()}`);
          return {
            allowed: false,
            decision: "restrict_action",
            reason: `As a ${band} member, you can set a per-cycle contribution of up to ₦${ceiling.toLocaleString()}. Lower the amount, or build more trust to unlock a higher ceiling.`,
            ruleId: ENFORCEMENT_RULES.GROUP_CONTRIBUTION_CEILING,
            riskSeverity: "medium",
          };
        }
      }

      // MVP flat cap on groups led — see GROUP_LIMITS in groupSavingsConfig.ts.
      // Creating a group makes the creator its leader, so this belongs on the
      // create gate specifically (not the general group_join gate below).
      const ledCount = await countGroupsLed(userId);

      if (ledCount >= GROUP_LIMITS.MAX_GROUPS_LED_BY_USER) {
        logBlock(userId, action, ENFORCEMENT_RULES.MAX_GROUPS_LED_EXCEEDED, "low", eventId, groupId,
          `Already leads ${ledCount} groups, max ${GROUP_LIMITS.MAX_GROUPS_LED_BY_USER}`);
        return {
          allowed: false,
          decision: "restrict_action",
          reason: `You're already leading ${GROUP_LIMITS.MAX_GROUPS_LED_BY_USER} group(s), the current limit. Wait for one to finish before starting another.`,
          ruleId: ENFORCEMENT_RULES.MAX_GROUPS_LED_EXCEEDED,
          riskSeverity: "low",
        };
      }

      // Creating a group also makes the creator an active member of it, so the
      // membership limit applies here too (it was only ever checked at join).
      const createMemberCount = await countActiveMemberships(userId);
      if (createMemberCount >= GROUP_LIMITS.MAX_ACTIVE_GROUPS_PER_USER) {
        logBlock(userId, action, ENFORCEMENT_RULES.MAX_ACTIVE_GROUPS_EXCEEDED, "low", eventId, groupId,
          `Already in ${createMemberCount} groups, max ${GROUP_LIMITS.MAX_ACTIVE_GROUPS_PER_USER}`);
        return {
          allowed: false,
          decision: "restrict_action",
          reason: `You're already in ${GROUP_LIMITS.MAX_ACTIVE_GROUPS_PER_USER} group(s), the current limit. Leave or complete one before creating another.`,
          ruleId: ENFORCEMENT_RULES.MAX_ACTIVE_GROUPS_EXCEEDED,
          riskSeverity: "low",
        };
      }
    }

    // ── Rule 3: Early payout eligibility — Trust Engine is the single source
    // of truth ────────────────────────────────────────────────────────────────
    // Every check here reads a real, already-computed signal rather than
    // re-deriving one: trust_engine.early_payout (Trusted+ band, computed by
    // trust.ts's limitsForBand()), severe_violation/in_recovery_mode (also
    // trust_engine), and the group's own group_health_score. This is the one
    // place early-payout eligibility is decided — the ranking function in
    // payoutEngine.ts calls this same rule per-candidate rather than keeping
    // its own copy, and the now-informational POST /:groupId/request-early-
    // payout route reads it too.
    if (action === "early_payout") {
      const signals = await getUserEarlyPayoutSignals(userId);

      if (!signals.earlyPayoutBand) {
        logBlock(userId, action, ENFORCEMENT_RULES.TRUST_EARLY_PAYOUT, "medium", eventId, groupId,
          `Trust band below Trusted — early_payout=false`);
        return {
          allowed: false,
          decision: "restrict_action",
          reason: "Early payout slots are available for Trusted members and above. Build your contribution history to unlock this feature.",
          ruleId: ENFORCEMENT_RULES.TRUST_EARLY_PAYOUT,
          riskSeverity: "medium",
        };
      }

      if (signals.severeViolation || signals.inRecoveryMode) {
        logBlock(userId, action, ENFORCEMENT_RULES.TRUST_EARLY_PAYOUT, "medium", eventId, groupId,
          `Active violation — severeViolation=${signals.severeViolation}, inRecoveryMode=${signals.inRecoveryMode}`);
        return {
          allowed: false,
          decision: "restrict_action",
          reason: "Early payout isn't available while your account has an active violation on record.",
          ruleId: ENFORCEMENT_RULES.TRUST_EARLY_PAYOUT,
          riskSeverity: "medium",
        };
      }

      if (groupId) {
        const healthScore = await getGroupHealthScore(groupId);
        if (healthScore < GROUP_HEALTH_CONFIG.MIN_HEALTH_SCORE) {
          logBlock(userId, action, ENFORCEMENT_RULES.TRUST_EARLY_PAYOUT, "medium", eventId, groupId,
            `Group health ${healthScore} below minimum ${GROUP_HEALTH_CONFIG.MIN_HEALTH_SCORE}`);
          return {
            allowed: false,
            decision: "restrict_action",
            reason: `Early payout needs this group's health score to be at least ${GROUP_HEALTH_CONFIG.MIN_HEALTH_SCORE}/100. It's currently ${healthScore}.`,
            ruleId: ENFORCEMENT_RULES.TRUST_EARLY_PAYOUT,
            riskSeverity: "medium",
          };
        }

        const { data: member } = await supabase
          .from("group_members")
          .select("total_contributions_made, total_contributions_missed")
          .eq("group_id", groupId)
          .eq("user_id", userId)
          .maybeSingle();

        const made   = member?.total_contributions_made   ?? 0;
        const missed = member?.total_contributions_missed ?? 0;

        // Stage 3B Part A: the legacy counter rule, optionally replaced (own switch, default OFF) by the shared resolver (lib/obligationAssessment). Observation (own switch, default OFF) only logs.
        let blockEarly = made < MIN_ON_TIME_CONTRIBUTIONS_FOR_EARLY_PAYOUT || missed > 0;
        const earlyActive = groupId ? await consumerActive("early_payout") : false;   // Stage 3B Task 7: manual override, kill switch, or the recorded automatic activation
        if (groupId && (earlyActive || isResolverObserving())) {
          try {
            const resolved = await assessMemberObligations({ userId, groupId, counters: { made, missed } });
            const obs = observe("early_payout", blockEarly ? "yes" : "no", resolved);
            if (obs.differs) console.info(JSON.stringify({ evt: "obligation_resolver_difference", userId, groupId, ...obs, reason: resolved.reason }));
            if (earlyActive) { const d = decideFromResolved("early_payout", resolved, { legacyAdverse: blockEarly }).decision; blockEarly = d === "yes" ? true : d === "no" ? false : blockEarly; }   // Unknown keeps the legacy outcome: it neither relieves nor adds a restriction
          } catch { /* observation or resolver failure never changes the legacy decision */ }
        }
        if (blockEarly) {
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

    // ── Rule 4: Group join — MVP is open join, no trust-band or CBN-tier gate.
    // CBN tier no longer applies here (same internal-ledger-movement reasoning
    // as Rule 1 above — the old ENFORCEMENT_RULES.CBN_GROUP_JOIN_TIER check is
    // removed). The only thing enforced at join is the flat, platform-wide
    // "how many groups can one person be in" cap — real risk management for
    // MVP is Group Health + Trust Engine monitoring + operational vetting of
    // beta groups, not an automatic block at join time (see
    // GROUP_HEALTH_CONFIG.ENFORCE_ON_ACTIVATION).
    if (action === "group_join") {
      // Emergency Fund Debt Attribution & Recovery — same debt gate as
      // group_create, covers both the direct join route and the
      // join-request flow, since both funnel through this one action.
      const joinDebtSummary = await getOutstandingDebtSummary(userId);
      if (joinDebtSummary.hasOutstanding) {
        logBlock(userId, action, ENFORCEMENT_RULES.EMERGENCY_FUND_DEBT_BLOCK, "medium", eventId, groupId,
          `Outstanding Emergency Fund debt ₦${joinDebtSummary.totalOutstanding} across ${joinDebtSummary.debtCount} debt(s)`);
        return {
          allowed: false,
          decision: "restrict_action",
          reason: "You have an outstanding Emergency Fund balance in another group. Settle it before joining another group.",
          ruleId: ENFORCEMENT_RULES.EMERGENCY_FUND_DEBT_BLOCK,
          riskSeverity: "medium",
        };
      }

      const activeCount = await countActiveMemberships(userId);

      if (activeCount >= GROUP_LIMITS.MAX_ACTIVE_GROUPS_PER_USER) {
        logBlock(userId, action, ENFORCEMENT_RULES.MAX_ACTIVE_GROUPS_EXCEEDED, "low", eventId, groupId,
          `Already in ${activeCount} groups, max ${GROUP_LIMITS.MAX_ACTIVE_GROUPS_PER_USER}`);
        return {
          allowed: false,
          decision: "restrict_action",
          reason: `You're already in ${GROUP_LIMITS.MAX_ACTIVE_GROUPS_PER_USER} group(s), the current limit. Leave or complete one before joining another.`,
          ruleId: ENFORCEMENT_RULES.MAX_ACTIVE_GROUPS_EXCEEDED,
          riskSeverity: "low",
        };
      }
    }

    // ── Rule 5: Group activation — composition + health check ─────────────────
    // MVP: GROUP_HEALTH_CONFIG.ENFORCE_ON_ACTIVATION is false — Group Health
    // keeps computing and storing a real score on every join/leave/
    // leadership-change (triggerGroupHealth), it just doesn't block
    // activation yet. Beta groups are manually vetted operationally instead.
    // Flip the flag later to re-enable this exact check with no redesign —
    // MIN_HEALTH_SCORE becomes the floor checkGroupComposition() enforces.
    if (action === "group_activate" && groupId && GROUP_HEALTH_CONFIG.ENFORCE_ON_ACTIVATION) {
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

    // ── Rule 6: Becoming a group's leader (transfer-leadership target) —
    // same Emergency Fund debt gate as group_create/group_join. `userId`
    // here is the incoming leader (the caller in routes/groups.ts passes the
    // target member's id, not the outgoing leader initiating the transfer).
    if (action === "group_lead_transfer") {
      const leadDebtSummary = await getOutstandingDebtSummary(userId);
      if (leadDebtSummary.hasOutstanding) {
        logBlock(userId, action, ENFORCEMENT_RULES.EMERGENCY_FUND_DEBT_BLOCK, "medium", eventId, groupId,
          `Outstanding Emergency Fund debt ₦${leadDebtSummary.totalOutstanding} across ${leadDebtSummary.debtCount} debt(s)`);
        return {
          allowed: false,
          decision: "restrict_action",
          reason: "This member has an outstanding Emergency Fund balance in another group. They need to settle it before becoming a group leader.",
          ruleId: ENFORCEMENT_RULES.EMERGENCY_FUND_DEBT_BLOCK,
          riskSeverity: "medium",
        };
      }

      // The leadership limit applies to anyone who becomes a leader, however
      // they get there: a hand-over, automatic succession when a leader leaves,
      // or a migration's designated leader (previously only group creation
      // checked it).
      const leadingNow = await countGroupsLed(userId);
      if (leadingNow >= GROUP_LIMITS.MAX_GROUPS_LED_BY_USER) {
        logBlock(userId, action, ENFORCEMENT_RULES.MAX_GROUPS_LED_EXCEEDED, "low", eventId, groupId,
          `Already leads ${leadingNow} groups, max ${GROUP_LIMITS.MAX_GROUPS_LED_BY_USER}`);
        return {
          allowed: false,
          decision: "restrict_action",
          reason: `This member is already leading ${GROUP_LIMITS.MAX_GROUPS_LED_BY_USER} group(s), the current limit.`,
          ruleId: ENFORCEMENT_RULES.MAX_GROUPS_LED_EXCEEDED,
          riskSeverity: "low",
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

  // Health score must be above the configured floor (see
  // GROUP_HEALTH_CONFIG.MIN_HEALTH_SCORE — only reachable when
  // ENFORCE_ON_ACTIVATION is true; MVP never calls this function today).
  const healthScore = group.group_health_score ?? 0;
  if (healthScore < GROUP_HEALTH_CONFIG.MIN_HEALTH_SCORE) {
    return {
      passed: false,
      reason: `Group health score is too low (${healthScore}/100). Add more experienced members to improve the group composition before activating.`,
    };
  }

  // Item 8: one shared risk-categorisation implementation — reads the same
  // getGroupComposition()/memberRiskCategory() groupHealth.ts's own scoring
  // already uses, instead of re-fetching members/trust scores and
  // re-bucketing them independently here.
  const composition = await getGroupComposition(groupId);
  if (!composition) return { passed: false, reason: "No active members found." };

  const { lowCount: lowRiskCount, highCount: highRiskCount } = composition;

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
// decision-makers (see CLAUDE.md's guiding principle). Uses the one shared
// ranking engine (payoutRanking.ts) every payout-order decision in the
// codebase now goes through — no hardcoded weighted percentages (Payout
// System item 4): Group Behaviour, Contribution Consistency, Completed
// Contribution History, Trust Band (tie-breaker only), then earliest-
// eligible-position (who joined this group first) as the final tie-break.
// None of the inputs are newly computed here — they already exist and
// already run nightly/continuously elsewhere:
//   - group_behavior_metrics.group_behavior_score, lifetime window
//   - this group's own contribution history (group_members counters)
//   - trust_engine.chiuba_trust_score, resolved to a band for the tie-break
export type PayoutRankEntry = { userId: string; memberId: string; position: number };

export async function rankPayoutOrder(groupId: string): Promise<PayoutRankEntry[]> {
  const { data: members } = await supabase
    .from("group_members")
    .select("id, user_id, total_contributions_made, total_contributions_missed, joined_at")
    .eq("group_id", groupId)
    .eq("status", "active");

  if (!members || members.length === 0) return [];

  // Existing-Group Migration (docs/MIGRATION_PAYOUT_SCHEDULING.md §4): a
  // member who already received their real-world payout must never be
  // ranked for a future one. True no-op for every non-migrated group (the
  // overwhelming majority) — the extra lookup only runs when the group
  // actually carries a migration_checkpoint_id, and status='active'
  // (checked above) already excludes any migrated member who hasn't
  // confirmed yet (they're still 'invited') regardless of this block.
  const { data: groupRow } = await supabase.from("groups").select("migration_checkpoint_id").eq("id", groupId).maybeSingle();
  const rotationForRanking = await getRotationInfo(groupId);
  let candidateMembers = members;
  // Only the INITIAL rotation: a renewed rotation of a migrated group is run
  // entirely on Chiuba, every member is eligible, and nothing from the migration
  // (the leader's order, who was "already paid") plays any part in it.
  if (groupRow?.migration_checkpoint_id && rotationForRanking.rotationNumber === 1) {
    const { data: paidClaims } = await supabase
      .from("group_migration_members")
      .select("user_id")
      .eq("checkpoint_id", groupRow.migration_checkpoint_id)
      .eq("claimed_payout_received", true);
    const paidUserIds = new Set((paidClaims ?? []).map(c => c.user_id));
    candidateMembers = members.filter(m => !paidUserIds.has(m.user_id));
  }

  if (candidateMembers.length === 0) return [];

  const userIds = candidateMembers.map(m => m.user_id);
  const drawSeed = payoutDrawSeed(groupId, rotationForRanking.rotationNumber);

  const [trustRes, behaviorRes] = await Promise.all([
    supabase.from("trust_engine").select("user_id, chiuba_trust_score, inputs_snapshot").in("user_id", userIds),
    supabase.from("group_behavior_metrics").select("user_id, group_behavior_score").in("user_id", userIds).eq("window_type", "lifetime"),
  ]);

  const trustMap    = new Map((trustRes.data    ?? []).map(r => [r.user_id, r.chiuba_trust_score    ?? 0]));
  // Stage 3B T3: with three-state enforcement on, the Trust-band criterion is skipped for the WHOLE set if anyone lacks a band (never a lowest-band stand-in for one person).
  const enforcedBands = isTrustThreeStateEnforced() ? rankingBandsForSet(new Map(userIds.map(u => [u, (trustRes.data ?? []).find(r => r.user_id === u)]))) : null;
  const behaviorMap = new Map((behaviorRes.data ?? []).map(r => [r.user_id, r.group_behavior_score  ?? 0]));

  // Stage 3B: with the ranking switch ON (default OFF) the made/missed counts come from the shared resolver (one batch read for the whole group); otherwise exactly the counters below.
  const eff = await effectiveCountersFor("ranking", { groupId }, new Map(candidateMembers.map(m => [memberKey(groupId, m.user_id), { made: m.total_contributions_made ?? 0, missed: m.total_contributions_missed ?? 0 }])));
  const ranked = rankByCriteria(candidateMembers.map(m => {
    const e = eff?.get(memberKey(groupId, m.user_id));
    const madeCount = e ? e.made : (m.total_contributions_made ?? 0);
    const missedCount = e ? e.missed : (m.total_contributions_missed ?? 0);
    const totalAttempts = madeCount + missedCount;
    // Neutral 0.5 for a brand-new member with no history yet in this group —
    // same "hasn't proven or failed yet" convention groupHealth.ts uses.
    const contributionConsistency = totalAttempts > 0
      ? madeCount / totalAttempts
      : 0.5;

    return {
      entity: { userId: m.user_id, memberId: m.id },
      criteria: payoutRankCriteria({
        groupBehaviorScore: behaviorMap.get(m.user_id) ?? 0,
        contributionConsistency,
        completedContributionHistory: madeCount,
        trustBand: enforcedBands ? (enforcedBands.get(m.user_id) ?? null) : scoreToBand(trustMap.get(m.user_id) ?? 0),
        // Reproducible seeded draw (lib/payoutDraw.ts), NOT joined_at: when all else
        // ties, arriving, accepting or being approved first earns no advantage.
        drawKey: drawKey(drawSeed, m.user_id),
      }),
    };
  }));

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

// ── Repeated Emergency Fund reliance detection ────────────────────────────────
// Same conservative shape as checkAndFlagFreeRiders() immediately above: flag
// + notify the leader only, never an automatic block — rules.ts remains the
// only place a signal becomes a decision, this loop never acts on its own
// output beyond logging it. This is the only single-user "abuse" signal this
// feature adds; true cross-account/coordinated-default detection has no
// existing pattern anywhere in this codebase to extend and is deliberately
// out of scope here (see the Emergency Fund Debt Attribution & Recovery
// plan's Risk & Abuse Detection section).
export async function checkAndFlagEfReliantMembers(): Promise<{ flagged: number; errors: string[] }> {
  const errors: string[] = [];
  let flagged = 0;

  // Real bug fixed 2026-09-27 (found investigating a reproducible test
  // failure, confirmed against live data before touching this frozen file —
  // see docs/archive for the full trace): a bare, unbounded .select() is
  // silently capped at PostgREST's max_rows (1000, supabase/config.toml) —
  // this table already has 2,269+ rows and grows daily, so this query was
  // seeing only an arbitrary 1000-row slice of it, not the whole table.
  // Confirmed live: the 1000 rows returned were the OLDEST in the table (up
  // to 2026-08-14), meaning every debt created since then was invisible to
  // this function — it could never flag reliance on any recent debt.
  // Paginated explicitly, ordered by the primary key for a stable, complete
  // scan regardless of concurrent inserts during the loop. No schema or RPC
  // change; same aggregation logic and output shape as before, just fed the
  // real, complete row set.
  const PAGE_SIZE = 1000;
  const debtRows: { user_id: string }[] = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data: page, error: pageError } = await supabase
      .from("group_emergency_fund_debts")
      .select("user_id")
      .order("id", { ascending: true })
      .range(from, from + PAGE_SIZE - 1);
    if (pageError) {
      errors.push(`Failed to read group_emergency_fund_debts (offset ${from}): ${pageError.message}`);
      break;
    }
    if (!page || page.length === 0) break;
    debtRows.push(...page);
    if (page.length < PAGE_SIZE) break;
  }

  const countByUser = new Map<string, number>();
  for (const row of debtRows) {
    countByUser.set(row.user_id, (countByUser.get(row.user_id) ?? 0) + 1);
  }

  const candidateUserIds = [...countByUser.entries()]
    .filter(([, count]) => count >= EMERGENCY_FUND_DEBT_CONFIG.EF_RELIANCE_FLAG_THRESHOLD)
    .map(([userId]) => userId);

  for (const userId of candidateUserIds) {
    try {
      const { data: memberships } = await supabase
        .from("group_members")
        .select("id, group_id")
        .eq("user_id", userId)
        .eq("status", "active");

      for (const membership of memberships ?? []) {
        const { data: existingFlag } = await supabase
          .from("rule_execution_log")
          .select("id")
          .eq("user_id", userId)
          .eq("group_id", membership.group_id)
          .eq("decision", "flag_as_ef_reliant")
          .order("executed_at", { ascending: false })
          .limit(1)
          .maybeSingle();

        if (existingFlag) continue;

        await supabase.from("rule_execution_log").insert({
          rule_id:               ENFORCEMENT_RULES.EF_RELIANCE_FLAG,
          user_id:               userId,
          group_id:              membership.group_id,
          decision:              "flag_as_ef_reliant",
          risk_severity:         "medium",
          group_leader_notified: true,
          execution_note:        `lifetime_ef_debt_events=${countByUser.get(userId)}`,
          executed_at:           new Date().toISOString(),
        });

        logPrediction({
          predictionType:  "ef_reliance_risk",
          entityType:      "user",
          entityId:        userId,
          predictedValue:  "will_default_again",
        }).catch(err => console.error("[PREDICTIONS] ef_reliance_risk log failed:", (err as Error).message));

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

  runInBackground("rule-execution-log", () => supabase.from("rule_execution_log").insert({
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
  }));
}
