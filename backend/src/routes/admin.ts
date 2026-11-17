import { normalizeNigerianMobile } from "../lib/phone";
import { Router } from "express";
import { v4 as uuidv4 } from "uuid";
import { supabase } from "../lib/supabase";
import { checkMismatchRelease } from "../lib/heldDepositReview";
import { creditAccount, debitAccount, transferBetweenAccounts, verifyLedgerChainIntegrity, chargePlatformExpense } from "../lib/ledger";
import { emitEvent } from "../lib/events";
import { emitSignal, RULES } from "../lib/signals";
import { logAdminAction, hasPermission } from "../lib/security";
import { recordStep, confirmStep, resolveStep } from "../lib/attributionAuthority";
import { correctStep, effectiveAttribution, loadCorrections } from "../lib/attributionCorrections";
import { loadReadinessFacts, evaluateReadiness, evaluateAll, currentActivation, isActivationMechanismEnabled, ACTIVATION_VERSION } from "../lib/intelligenceActivation";
import { RESOLVER_CONSUMERS, RESOLVER_SWITCH_ENV } from "../lib/obligationAssessment";
import { loadFailureAttributions, deriveAttribution, type FailureCause } from "../lib/failureAttribution";
import { sanitizeSearchTerm } from "../lib/opsSearch";
import { checkApproval, consumeApproval } from "../lib/adminApprovals";
import { healthBand, HEALTH_BAND_FLOORS, getGroupComposition, triggerGroupHealth } from "../lib/groupHealth";
import { removeDefaultingMember } from "../lib/groupMembership";
import { getUserAccount, getGroupPoolAccount, getGroupEmergencyFundAccount, generateInviteCode, generateGroupAccountNumber } from "./groups";
import { getEmergencyFundDebtSummary } from "../lib/analytics";
import { MIN_GROUP_CONTRIBUTION, MIN_GROUP_MEMBERS, MAX_GROUP_MEMBERS } from "../config/groupSavingsConfig";
import { recomputeRiskProfile } from "../lib/fraud";
import { writeAuditLog } from "../lib/compliance";
import { reverseFee } from "../lib/feeReversal";
import { listFeeRules, createFeeRule, setFeeRuleActive } from "../lib/fees";
import { listRiskPolicies, createRiskPolicy, setRiskPolicyActive } from "../lib/riskPolicy";
import { listReferralRewardPolicies, createReferralRewardPolicy, setReferralRewardPolicyActive, type ReferralRewardPolicyConfig } from "../lib/referralRewardPolicy";
import { releaseHeldWithdrawal, rejectHeldWithdrawal } from "../lib/withdrawalRelease";
import { triggerLiquidityEvent } from "../lib/treasury";
import { ingestSystemEvent } from "../lib/systemIntelligence";
import { recordOutcome, type OperationType } from "../lib/outcomes";
import { sendPlatformBroadcast, type BroadcastType } from "../lib/broadcasts";
import { getSuspenseAccount, getChiubaOperatingAccount } from "../lib/platformAccounts";
import { findIdempotentReplay, insertIdempotentTransaction } from "../lib/idempotency";
import { refundMemberOnDissolution, type MemberRefund } from "../lib/adminGroupDissolution";
import { viewDecisionExplanation } from "../lib/decisionExplanations";
import { paymentProvider } from "../lib/payments";
import {
  createCheckpoint, listCheckpoints, getCheckpointDetail, addMemberClaim,
  submitForConfirmation, resolveLeader, linkMember, resolveDispute,
  checkpointBlockingReason, activateMigration, type CheckpointStatus,
} from "../lib/groupMigration";
import {
  getFindings, getFindingById, acknowledgeFinding, dismissFinding, escalateFinding, resolveFinding,
  type AiDomain, type AiFindingStatus,
} from "../lib/ai/aiFindings";
import { investigateTrustFinding } from "../lib/ai/trustIntelligence";
import { resolveEvidenceForDisplay } from "../lib/ai/aiEvidenceResolver";
import { runInBackground } from "../lib/backgroundTask";
import { refuseProtectedPermissionGrant, refuseProtectedRoleAssignment } from "../lib/operatingFundsRbac";
import { checkMembershipCap, checkLeadershipCap, isMembershipLimitError, isLeadershipLimitError, MEMBERSHIP_LIMIT_MEMBER, LEADERSHIP_LIMIT_SUCCESSOR } from "../lib/groupLimits";

// ── Layer 16 — Admin & Operations Dashboard ────────────────────────────────────
//
// All routes in this file require requireAuth + requireAdmin (applied in index.ts
// via app.use("/admin", authMiddleware, requireAdmin, adminLimiter)).
//
// Tables this layer WRITES:
//   user_admin_state        — freeze/unfreeze users
//   group_admin_state       — freeze/suspend groups
//   group_admin_actions     — group admin audit
//   transaction_admin_audit — flag transactions for review
//   kyc_actions             — KYC approve/reject records
//   admin_users             — grant/revoke admin access
//   admin_roles             — role definitions
//   aml_cases               — AML case assignment + resolution
//   admin_actions           — immutable audit trail (via logAdminAction)
//   transaction_reversals   — reversal records
//
// Every mutating operation calls logAdminAction() so the audit trail is complete.
//
// Permission taxonomy (checked via hasPermission(req.adminRole, key) — a role
// with permissions["*"] or permissions["all"] bypasses every check). Found
// live during the Layer 16 review: only 3 of ~40 routes (seed_group,
// dissolve_group, remove_member) had any permission gate at all — every
// other mutation, including role/grant/revoke themselves, was reachable by
// any active admin regardless of role. Every mutating route below is now
// gated by one of:
//   manage_admins       — create roles, grant/revoke admin access (the most
//                          sensitive key: controls who has power at all)
//   freeze_user          — freeze/unfreeze a user account
//   review_kyc            — approve/reject KYC
//   flag_transactions     — mark a transaction for review (low risk)
//   reverse_transactions  — reverse a transaction or a fee (moves real money —
//                          deliberately separate from flag_transactions)
//   freeze_group          — freeze/unfreeze a group
//   view_decisions        — read one decision snapshot's explanation (held by no role; super-admin only; off by ENABLE_DECISION_EXPLANATIONS)
//   dissolve_group        — dissolve an active group with real pooled funds
//   seed_group            — admin-created group (trust-gate bypass)
//   remove_member         — manually remove a defaulting member
//   manage_fees           — create/activate fee rules
//   manage_risk_policies  — create/activate risk policies
//   release_withdrawal    — release/reject a manual-review-held withdrawal
//   manage_aml_cases      — assign/resolve AML cases
//   review_str            — review (escalate/dismiss) and mark-submitted an
//                          auto-drafted Suspicious Transaction Report — the
//                          human workflow around generateStr()'s existing
//                          auto-draft, added as pre-AI critical-gap Task 4
//                          (docs/AI_OPERATIONAL_LAYER_PRE_AI_TASKS.md).
//                          Submission is a deliberate, separate, always-human
//                          action — nothing (including any future AI layer)
//                          may reach mark-submitted without it.
//   resolve_fraud         — resolve a fraud flag
//   manage_disputes       — open/assign/resolve/close a dispute case
//   manage_risk_flags     — create/resolve a manual risk flag
//   record_failure_cause  — FD-06: record a suspected or established cause of a failed payment/freeze/flag (held by no role by default)
//   confirm_failure_attribution — FD-06: a DIFFERENT person confirms a member-responsibility finding (held by no role by default; never the recorder)
//   resolve_attribution_conflict — FD-06: senior review of conflicting causes (held by no role by default)
//   manage_system         — Layer 20: ingest/update system events, trigger a
//                          risk-cluster detection scan or metrics recompute,
//                          resolve a risk cluster (the /system/* mutating
//                          routes in index.ts — found ungated during the
//                          Layer 20 review, same class of hole this taxonomy
//                          was built to close in Layer 16)
//   manage_system_state   — Layer 21: declare a platform-wide state
//                          transition (NORMAL/MAINTENANCE/DEGRADED/
//                          EMERGENCY) or emit a manual state event — the
//                          /maintenance/transition and /maintenance/events
//                          mutating routes in index.ts. Deliberately NOT
//                          seeded onto any role — only Superadmin's "*" can
//                          use it today (see CLAUDE.md's Layer 21 entry) —
//                          the most consequential single action in the
//                          admin surface, since it gates every real
//                          money-movement route platform-wide.
//   manage_broadcasts     — Notification Roadmap Phase 2.3: send a
//                          platform-wide broadcast (incident/outage notice,
//                          feature announcement, or policy/terms update) to
//                          every active user — the /admin/broadcasts route.
//   review_ai_findings    — AI Operational Layer V1, Phase 3: view and act
//                          (acknowledge/dismiss/escalate/resolve) on an AI
//                          finding — the /admin/ai-findings/* routes. This
//                          key ONLY ever touches ai_findings.status — never
//                          the underlying reconciliation_run/aml_case/
//                          fraud_flag/trust_engine/user record a finding
//                          concerns. Deliberately NOT the same key as
//                          manage_aml_cases/resolve_fraud/review_str — an AI
//                          finding's own lifecycle is explicitly separate
//                          from, and never a substitute for, the real
//                          deterministic-system action those keys gate.
// Read-only (GET) routes are deliberately left ungated beyond requireAdmin —
// broad visibility across roles is normal (a support_admin should be able to
// see a user's KYC status even if they can't approve it); it's mutation that
// needs tight gating. See docs/RECOMMENDATIONS.md for the seeded role→
// permission starter mapping and why it's a starting point, not a fixed policy.

const router = Router();
const ORG_ID = process.env.CHIUBA_ORG_ID ?? "chiuba-main";

// recordOutcome()'s OperationType is narrower than the real transaction_type
// enum (fee/reversal/reward/interest/refund/emergency_fund_disbursement/
// utility_payment have no Operational Intelligence shape) — only these are
// ever passed to it from the generic admin reversal route below.
const OPERATION_TYPES_FOR_OUTCOMES = new Set(["deposit", "withdrawal", "transfer", "contribution", "payout", "airtime", "data", "bill"]);
const GROUP_SAVINGS_OPERATION_TYPES = new Set(["contribution", "payout"]);

// ── USER MANAGEMENT ───────────────────────────────────────────────────────────
// GET  /admin/users                    — search + paginate users
// GET  /admin/users/:userId            — full user profile (all layers)
// POST /admin/users/:userId/freeze     — freeze account
// POST /admin/users/:userId/unfreeze   — unfreeze account

router.get("/users", async (req, res) => {
  const { search, status, kyc_tier, page: rawPage, limit: rawLimit } = req.query as Record<string, string | undefined>;
  const page  = Math.max(1, parseInt(rawPage  ?? "1") || 1);
  const limit = Math.min(100, parseInt(rawLimit ?? "20") || 20);
  const offset = (page - 1) * limit;

  try {
    let query = supabase
      .from("profiles")
      .select("user_id, full_name, phone_number, kyc_tier, kyc_status, account_status, onboarding_completed, created_at", { count: "exact" })
      .order("created_at", { ascending: false })
      .range(offset, offset + limit - 1);

    // search text goes into a PostgREST filter: strip filter-grammar characters first
    const term = sanitizeSearchTerm(search);
    if (term)      query = query.or(`full_name.ilike.%${term}%,phone_number.ilike.%${term}%`);
    if (status)    query = query.eq("account_status", status);
    if (kyc_tier)  query = query.eq("kyc_tier", parseInt(kyc_tier));

    const { data, count, error } = await query;
    if (error) throw error;

    res.json({ success: true, users: data ?? [], total: count ?? 0, page, limit });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to fetch users" });
  }
});

router.get("/users/:userId", async (req, res) => {
  const { userId } = req.params;
  try {
    const [
      profileRes, accountRes, kycRes, trustRes,
      riskRes, fraudRes, recentTxRes, adminStateRes,
    ] = await Promise.all([
      supabase.from("profiles").select("*").eq("user_id", userId).maybeSingle(),
      supabase.from("accounts").select("id, account_number, balance, account_status, owner_type").eq("owner_id", userId).maybeSingle(),
      supabase.from("kyc_profiles").select("*").eq("user_id", userId).maybeSingle(),
      supabase.from("financial_identity_snapshots").select("trust_score, identity_class, trajectory, snapshot_date").eq("user_id", userId).order("snapshot_date", { ascending: false }).limit(1).maybeSingle(),
      supabase.from("risk_profiles").select("overall_risk, risk_state, behavior_risk, identity_risk").eq("user_id", userId).maybeSingle(),
      supabase.from("fraud_flags").select("id, flag_type, severity, status, created_at").eq("user_id", userId).eq("status", "open").limit(5),
      supabase.from("transactions").select("id, transaction_type, total_amount, status, created_at").eq("initiated_by", userId).order("created_at", { ascending: false }).limit(10),
      supabase.from("user_admin_state").select("status, freeze_reason, updated_at, updated_by").eq("user_id", userId).maybeSingle(),
    ]);

    if (!profileRes.data) {
      res.status(404).json({ error: "User not found" });
      return;
    }

    res.json({
      success:      true,
      profile:      profileRes.data,
      account:      accountRes.data ?? null,
      kyc:          kycRes.data ?? null,
      trust:        trustRes.data ?? null,
      risk:         riskRes.data ?? null,
      fraudFlags:   fraudRes.data ?? [],
      recentTx:     recentTxRes.data ?? [],
      adminState:   adminStateRes.data ?? null,
    });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to fetch user" });
  }
});

// Read-only surface for the real Trust Engine row (trust.ts's own
// authoritative trust_engine table) — distinct from the `trust` field on
// GET /users/:userId above, which reads financial_identity_snapshots.trust_score,
// a derived, 0-100-rescaled COPY of chiuba_trust_score taken at Financial
// Identity's own last computation, not the live Trust Engine record itself.
// That existing field is left untouched here (it serves Financial Identity's
// own purpose and has its own consumers) — this route exists specifically so
// an operator (and, later, an AI explainability layer) can read the real,
// authoritative score/band/inputs_snapshot directly, never the derived copy.
//
// Read-only: a plain .select() against trust_engine, explicit column list
// (not select("*")), no .insert()/.update()/.upsert() anywhere in this
// handler. trust_engine's only writer remains triggerTrust() in trust.ts —
// unchanged by this route. window_type is filtered to "30_day", the same
// canonical window trust.ts's own triggerTrust() writes by default and
// financialIdentity.ts already reads from for its own derived copy.
router.get("/users/:userId/trust-engine", async (req, res) => {
  const { userId } = req.params;
  try {
    const { data, error } = await supabase
      .from("trust_engine")
      .select(
        "user_id,window_type,window_start,window_end,computed_at,updated_at," +
        // Authoritative score/band — chiuba_trust_score is 0-1 (NOT 0-100;
        // do not confuse with financial_identity_snapshots.trust_score,
        // which is this same value rescaled to 0-100 at a possibly-earlier
        // computation time).
        "chiuba_trust_score,trust_band,risk_state,display_score,display_band,display_maturity,display_message," +
        // Version / explainability
        "trust_model_version,computation_version,inputs_snapshot,idempotency_key," +
        // Confidence
        "confidence_score,confidence_band," +
        // Hard caps / rails
        "score_velocity_cap,velocity_cap_hit,max_single_drop,maturity_unlocked_score," +
        "max_rise_30_days,max_rise_90_days,max_rise_180_days,max_rise_365_days," +
        // Recovery / violation state
        "in_recovery_mode,recovery_cap,recovery_mode_entered_at,clean_cycles_after_failure," +
        "severe_violation,severe_violation_at," +
        // Emergency Fund debt penalty (monotonic, never reversed)
        "ef_debt_penalty_events_applied,ef_debt_penalty_total," +
        // Trend / history
        "previous_trust_score,score_delta,score_trend,score_velocity," +
        // Maturity / cold start
        "account_age_days,maturity_stage,maturity_stage_entered_at,maturity_stage_duration," +
        "minimum_circles_completed,is_cold_start,minimum_inputs_reached,cold_start_cleared_at," +
        // Cross-context validation
        "group_savings_stable,utilities_stable,inflow_rhythm_stable,cross_context_score,cross_context_bonus,behavioral_diversity_met," +
        // Diminishing returns
        "total_circles_completed,circle_multiplier,diminishing_returns_active," +
        // Raw composite (pre-dampening/pre-cap) inputs — full transparency alongside inputs_snapshot
        "behavioral_weight,capacity_weight,behavioral_score,capacity_score,raw_trust_score," +
        // Operational outputs derived from the score
        "early_payout,emergency_access,emergency_loan_limit," +
        // Reliability prediction — V2-only, currently always 0 (see trust.ts)
        "reliability_prediction,prediction_basis"
      )
      .eq("user_id", userId)
      .eq("window_type", "30_day")
      .maybeSingle();

    if (error) throw error;

    res.json({
      success:     true,
      userId,
      scoreScale:  "0-1", // explicit, to prevent the exact 0-1 vs 0-100 confusion already found with the Financial Identity derived copy
      trustEngine: data ?? null,
    });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to fetch trust engine record" });
  }
});

// AI Operational Layer V1, Phase 2/3 — Trust Intelligence's primary
// interaction mode is pull-based (architecture doc Section 3.3.D): an
// admin viewing the trust-engine data above can request an on-demand
// explanation of it. Synchronous (awaited) since this is a direct human
// request, not a background trigger — reads the same trust_engine row
// already on screen, never recomputes or disagrees with the stored score.
router.post("/users/:userId/trust-engine/explain", async (req, res) => {
  if (!hasPermission(req.adminRole, "review_ai_findings")) {
    res.status(403).json({ error: "Missing permission: review_ai_findings" });
    return;
  }

  const { userId } = req.params;

  try {
    await investigateTrustFinding({ userId, triggerHint: "on_demand", triggerEventId: null });

    const findings = await getFindings({ domain: "trust" });
    const latest = findings.find(f => f.entity_type === "user" && f.entity_id === userId) ?? null;

    res.json({ success: true, finding: latest });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to generate trust explanation" });
  }
});

router.post("/users/:userId/freeze", async (req, res) => {
  if (!hasPermission(req.adminRole, "freeze_user")) {
    res.status(403).json({ error: "Missing permission: freeze_user" });
    return;
  }

  const { userId } = req.params;
  const { reason } = req.body as { reason?: string };

  if (!reason) {
    res.status(400).json({ error: "Freeze reason is required" });
    return;
  }

  try {
    const [profileRes, accountRes] = await Promise.all([
      supabase.from("profiles").select("account_status, full_name").eq("user_id", userId).maybeSingle(),
      supabase.from("accounts").select("id, account_status").eq("owner_id", userId).maybeSingle(),
    ]);

    if (!profileRes.data) {
      res.status(404).json({ error: "User not found" });
      return;
    }
    if (profileRes.data.account_status === "frozen") {
      res.status(409).json({ error: "Account is already frozen" });
      return;
    }

    const beforeState = { account_status: profileRes.data.account_status };

    await Promise.all([
      // Update admin state record
      supabase.from("user_admin_state").upsert({
        user_id:       userId,
        org_id:        ORG_ID,
        status:        "frozen",
        freeze_reason: reason,
        updated_at:    new Date().toISOString(),
        updated_by:    req.userId,
      }, { onConflict: "user_id" }),
      // Freeze the account itself
      accountRes.data
        ? supabase.from("accounts").update({ account_status: "frozen" }).eq("id", accountRes.data.id)
        : Promise.resolve(),
      // Freeze in profiles table
      supabase.from("profiles").update({ account_status: "frozen" }).eq("user_id", userId),
    ]);

    await logAdminAction({
      actorId:          req.userId,
      actionType:       "freeze_account",
      targetEntityType: "user",
      targetEntityId:   userId,
      beforeState,
      afterState:       { account_status: "frozen", freeze_reason: reason },
      reason,
    });

    const frozenEvent = await emitEvent({
      eventType: "account_frozen",
      aggregateId: userId,
      aggregateType: "user",
      payload: {},
      initiatedBy: req.userId,
      source: "admin",
    });

    // Found missing during the Layer 16 review: freeze/unfreeze emitted a
    // notification event and an audit row but never a signal — a real,
    // significant event about this user was invisible to Trust/Behavioral
    // Intelligence. intentClass is "neutral" (an admin decision, not a
    // reflection of the user's own behavior).
    // FD-02: freezing an account. The security event, the audit row and the flag/freeze record are unchanged; NO behavioural signal is emitted from them. A freeze or an open
    // flag is an administrative protection of unestablished cause, so it is not negative personal behaviour. Negative behaviour follows only a member-responsibility
    // finding confirmed by a second authorised person (lib/attributionAuthority.ts, subject_type account_freeze / risk_flag). The earlier paired positive on
    // unfreeze/resolution is removed with it so clearing a freeze or flag cannot raise a score that was never lowered.

    res.json({ success: true, message: `Account frozen for user ${userId}` });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Freeze failed" });
  }
});

router.post("/users/:userId/unfreeze", async (req, res) => {
  if (!hasPermission(req.adminRole, "freeze_user")) {
    res.status(403).json({ error: "Missing permission: freeze_user" });
    return;
  }

  const { userId } = req.params;
  const { reason } = req.body as { reason?: string };

  try {
    const [profileRes, accountRes] = await Promise.all([
      supabase.from("profiles").select("account_status").eq("user_id", userId).maybeSingle(),
      supabase.from("accounts").select("id, account_status").eq("owner_id", userId).maybeSingle(),
    ]);

    if (!profileRes.data) {
      res.status(404).json({ error: "User not found" });
      return;
    }
    if (profileRes.data.account_status !== "frozen") {
      res.status(409).json({ error: "Account is not frozen" });
      return;
    }

    await Promise.all([
      supabase.from("user_admin_state").upsert({
        user_id:    userId,
        org_id:     ORG_ID,
        status:     "active",
        updated_at: new Date().toISOString(),
        updated_by: req.userId,
      }, { onConflict: "user_id" }),
      accountRes.data
        ? supabase.from("accounts").update({ account_status: "active" }).eq("id", accountRes.data.id)
        : Promise.resolve(),
      supabase.from("profiles").update({ account_status: "active" }).eq("user_id", userId),
    ]);

    await logAdminAction({
      actorId:          req.userId,
      actionType:       "unfreeze_account",
      targetEntityType: "user",
      targetEntityId:   userId,
      beforeState:      { account_status: "frozen" },
      afterState:       { account_status: "active" },
      reason,
    });

    const unfrozenEvent = await emitEvent({
      eventType: "account_unfrozen",
      aggregateId: userId,
      aggregateType: "user",
      payload: {},
      initiatedBy: req.userId,
      source: "admin",
    });

    // FD-02: unfreezing an account. The security event, the audit row and the flag/freeze record are unchanged; NO behavioural signal is emitted from them. A freeze or an open
    // flag is an administrative protection of unestablished cause, so it is not negative personal behaviour. Negative behaviour follows only a member-responsibility
    // finding confirmed by a second authorised person (lib/attributionAuthority.ts, subject_type account_freeze / risk_flag). The earlier paired positive on
    // unfreeze/resolution is removed with it so clearing a freeze or flag cannot raise a score that was never lowered.

    res.json({ success: true, message: `Account unfrozen for user ${userId}` });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Unfreeze failed" });
  }
});

// ── KYC MANAGEMENT ────────────────────────────────────────────────────────────
// GET  /admin/kyc/pending           — pending KYC submissions
// POST /admin/kyc/:kycId/approve    — approve and upgrade tier
// POST /admin/kyc/:kycId/reject     — reject with reason

router.get("/kyc/pending", async (_req, res) => {
  try {
    const { data, error } = await supabase
      .from("kyc_profiles")
      .select("user_id, kyc_status, kyc_tier, submitted_at, created_at")
      .eq("kyc_status", "pending")
      .order("submitted_at", { ascending: true });

    if (error) throw error;
    res.json({ success: true, count: (data ?? []).length, submissions: data ?? [] });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to fetch pending KYC" });
  }
});

router.post("/kyc/:kycUserId/approve", async (req, res) => {
  if (!hasPermission(req.adminRole, "review_kyc")) {
    res.status(403).json({ error: "Missing permission: review_kyc" });
    return;
  }

  const { kycUserId } = req.params;
  const { newTier, notes } = req.body as { newTier: number; notes?: string };

  if (!newTier || ![1, 2, 3].includes(newTier)) {
    res.status(400).json({ error: "newTier must be 1, 2, or 3" });
    return;
  }

  try {
    const { data: existing } = await supabase
      .from("kyc_profiles")
      .select("kyc_status, kyc_tier, user_id")
      .eq("user_id", kycUserId)
      .maybeSingle();

    if (!existing) {
      res.status(404).json({ error: "KYC profile not found" });
      return;
    }

    const beforeState = { kyc_status: existing.kyc_status, kyc_tier: existing.kyc_tier };

    await Promise.all([
      supabase.from("kyc_profiles").update({
        kyc_status:  "approved",
        kyc_tier:    newTier,
        approved_at: new Date().toISOString(),
      }).eq("user_id", kycUserId),
      supabase.from("profiles").update({
        kyc_status: "approved",
        kyc_tier:   newTier,
      }).eq("user_id", kycUserId),
      supabase.from("kyc_actions").insert({
        kyc_id:      kycUserId,
        org_id:      ORG_ID,
        action_type: "approved",
        actor_id:    req.userId,
        notes:       notes ?? null,
      }),
    ]);

    await logAdminAction({
      actorId:          req.userId,
      actionType:       "kyc_approved",
      targetEntityType: "user",
      targetEntityId:   kycUserId,
      beforeState,
      afterState:       { kyc_status: "approved", kyc_tier: newTier },
      reason:           notes,
    });

    // IG-02 / IG-05 — tracked in docs/WHAT_NOT_DONE_YET.md since 2026-07-13 as
    // a real, working endpoint that simply never called emitEvent(). Fixed
    // as part of this review's KYC module audit. Tier comparison follows the
    // same "only fire on the actual crossing" pattern already used for
    // GS-14/IG-08 — no event if the tier didn't actually change (e.g. an
    // admin re-approving the same tier after updating notes).
    const approvedEvent = await emitEvent({
      eventType: "kyc_approved",
      aggregateId: kycUserId,
      aggregateType: "user",
      payload: { newTier },
      initiatedBy: req.userId,
      source: "admin",
    });
    // KYC completion is a real, positive fact about the user — feeding it
    // into behavioral_signals makes it observable to Metrics/Trust/Financial
    // Identity even though trust.ts's own formula doesn't read kyc_tier
    // directly (a deliberate separation elsewhere in this codebase — Trust
    // and Compliance are independent inputs to the Rule Engine, not merged
    // into each other). "Invisible" and "not a scoring input" are different
    // things; this closes the former without touching the latter.
    // Stage 3 / Phase 3: A KYC approval is an identity fact, not behaviour (D-S3-04). Not member behaviour (settled decision 2), so no behavioural signal is emitted here; the event and outcome are still recorded.

    if (newTier !== existing.kyc_tier) {
      await emitEvent({
        eventType: newTier > (existing.kyc_tier ?? 0) ? "tier_upgraded" : "tier_downgraded",
        aggregateId: kycUserId,
        aggregateType: "user",
        payload: { previousTier: existing.kyc_tier, newTier },
        initiatedBy: req.userId,
        source: "admin",
      });
    }

    res.json({ success: true, message: `KYC approved. User upgraded to Tier ${newTier}.` });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "KYC approval failed" });
  }
});

router.post("/kyc/:kycUserId/reject", async (req, res) => {
  if (!hasPermission(req.adminRole, "review_kyc")) {
    res.status(403).json({ error: "Missing permission: review_kyc" });
    return;
  }

  const { kycUserId } = req.params;
  const { reason } = req.body as { reason: string };

  if (!reason) {
    res.status(400).json({ error: "Rejection reason is required" });
    return;
  }

  try {
    const { data: existing } = await supabase
      .from("kyc_profiles")
      .select("kyc_status, kyc_tier")
      .eq("user_id", kycUserId)
      .maybeSingle();

    if (!existing) {
      res.status(404).json({ error: "KYC profile not found" });
      return;
    }

    await Promise.all([
      supabase.from("kyc_profiles").update({
        kyc_status:        "rejected",
        rejected_at:       new Date().toISOString(),
        rejection_reason:  reason,
      }).eq("user_id", kycUserId),
      supabase.from("profiles").update({ kyc_status: "rejected" }).eq("user_id", kycUserId),
      supabase.from("kyc_actions").insert({
        kyc_id:      kycUserId,
        org_id:      ORG_ID,
        action_type: "rejected",
        actor_id:    req.userId,
        notes:       reason,
      }),
    ]);

    await logAdminAction({
      actorId:          req.userId,
      actionType:       "kyc_rejected",
      targetEntityType: "user",
      targetEntityId:   kycUserId,
      beforeState:      { kyc_status: existing.kyc_status },
      afterState:       { kyc_status: "rejected", rejection_reason: reason },
      reason,
    });

    // Notification fan-out (2026-07-10, follow-up from the Emotional
    // Communication Layer review — IG-03 needed a real `reason` to stop
    // shipping a copy stub). logAdminAction() above is the compliance audit
    // trail; this is the separate events-table write eventProcessor.ts
    // consumes for user-facing notifications.
    const rejectedEvent = await emitEvent({
      eventType: "kyc_rejected",
      aggregateId: kycUserId,
      aggregateType: "user",
      payload: { reason },
      initiatedBy: req.userId,
      source: "admin",
    });
    // intentClass "neutral", not "bad_intent" — a rejection is often a
    // document-quality issue, not evidence the user acted in bad faith.
    // Stage 3 / Phase 3: A KYC rejection is an identity fact, not behaviour (D-S3-04). Not member behaviour (settled decision 2), so no behavioural signal is emitted here; the event and outcome are still recorded.

    res.json({ success: true, message: "KYC rejected." });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "KYC rejection failed" });
  }
});

// GET /admin/kyc/:userId/documents — IG-07's review side. identity_documents
// (status default 'pending', reviewed_at) existed live long before any route
// used it (see 20260822_identity_documents_hardening.sql) — those two columns
// only mean something once an admin can actually see and act on a submission.
router.get("/kyc/:userId/documents", async (req, res) => {
  if (!hasPermission(req.adminRole, "review_kyc")) {
    res.status(403).json({ error: "Missing permission: review_kyc" });
    return;
  }

  try {
    const { data, error } = await supabase
      .from("identity_documents")
      .select("id, document_type, document_number, document_url, status, uploaded_at, reviewed_at")
      .eq("user_id", req.params.userId)
      .order("uploaded_at", { ascending: false });
    if (error) throw error;
    res.json({ success: true, documents: data ?? [] });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to fetch identity documents" });
  }
});

// PATCH /admin/kyc/documents/:documentId/review — approve/reject one uploaded
// document. Deliberately does not touch kyc_profiles/kyc_tier or emit any
// notification event — no canonical event exists for a per-document review
// outcome (only IG-07 "uploaded" is in the registry); the KYC tier decision
// itself stays on POST /kyc/:kycUserId/approve|reject above, which already
// has its own real evidence trail (kyc_actions, IG-02/tier-changed events).
// This is audit bookkeeping for the document itself, logged the same way.
router.patch("/kyc/documents/:documentId/review", async (req, res) => {
  if (!hasPermission(req.adminRole, "review_kyc")) {
    res.status(403).json({ error: "Missing permission: review_kyc" });
    return;
  }

  const { documentId } = req.params;
  const { status, notes } = req.body as { status?: string; notes?: string };
  if (!status || !["approved", "rejected"].includes(status)) {
    res.status(400).json({ error: "status must be 'approved' or 'rejected'" });
    return;
  }

  try {
    const { data: existing } = await supabase
      .from("identity_documents")
      .select("status, user_id")
      .eq("id", documentId)
      .maybeSingle();
    if (!existing) {
      res.status(404).json({ error: "Identity document not found" });
      return;
    }

    const { error } = await supabase
      .from("identity_documents")
      .update({ status, reviewed_at: new Date().toISOString() })
      .eq("id", documentId);
    if (error) throw error;

    await logAdminAction({
      actorId:          req.userId,
      actionType:       "identity_document_reviewed",
      targetEntityType: "identity_document",
      targetEntityId:   documentId,
      beforeState:      { status: existing.status },
      afterState:       { status },
      reason:           notes,
    });

    res.json({ success: true, message: `Document ${status}.` });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Document review failed" });
  }
});

// ── TRANSACTION MANAGEMENT ────────────────────────────────────────────────────
// GET  /admin/transactions                    — list + filter transactions
// GET  /admin/transactions/:txId              — detail + ledger entries
// POST /admin/transactions/:txId/flag         — flag for review
// POST /admin/transactions/:txId/reverse      — admin-initiated reversal

router.get("/transactions", async (req, res) => {
  const { status, type, user, page: rawPage, limit: rawLimit } = req.query as Record<string, string | undefined>;
  const page   = Math.max(1, parseInt(rawPage  ?? "1") || 1);
  const limit  = Math.min(100, parseInt(rawLimit ?? "20") || 20);
  const offset = (page - 1) * limit;

  try {
    let query = supabase
      .from("transactions")
      .select("*", { count: "exact" })
      .order("created_at", { ascending: false })
      .range(offset, offset + limit - 1);

    if (status) query = query.eq("status", status);
    if (type)   query = query.eq("transaction_type", type);
    if (user)   query = query.eq("initiated_by", user);

    const { data, count, error } = await query;
    if (error) throw error;

    res.json({ success: true, transactions: data ?? [], total: count ?? 0, page, limit });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to fetch transactions" });
  }
});

router.get("/transactions/:txId", async (req, res) => {
  const { txId } = req.params;
  try {
    const [txRes, ledgerRes, attemptsRes, reversalRes, auditRes, paymentRefRes] = await Promise.all([
      supabase.from("transactions").select("*").eq("id", txId).maybeSingle(),
      supabase.from("ledger_entries").select("*").eq("transaction_id", txId).order("created_at", { ascending: true }),
      supabase.from("transaction_attempts").select("*").eq("transaction_id", txId).order("created_at", { ascending: true }),
      supabase.from("transaction_reversals").select("*").eq("transaction_id", txId).maybeSingle(),
      supabase.from("transaction_admin_audit").select("*").eq("transaction_id", txId).order("created_at", { ascending: false }),
      supabase.from("payment_references").select("*").eq("transaction_id", txId).maybeSingle(),
    ]);

    if (!txRes.data) {
      res.status(404).json({ error: "Transaction not found" });
      return;
    }

    res.json({
      success:      true,
      transaction:  txRes.data,
      ledgerEntries: ledgerRes.data ?? [],
      attempts:     attemptsRes.data ?? [],
      reversal:     reversalRes.data ?? null,
      adminAudit:   auditRes.data ?? [],
      paymentRef:   paymentRefRes.data ?? null,
    });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to fetch transaction" });
  }
});

router.post("/transactions/:txId/flag", async (req, res) => {
  if (!hasPermission(req.adminRole, "flag_transactions")) {
    res.status(403).json({ error: "Missing permission: flag_transactions" });
    return;
  }

  const { txId } = req.params;
  const { reason, riskScore } = req.body as { reason?: string; riskScore?: number };

  try {
    const { data: tx } = await supabase.from("transactions").select("id, status, total_amount, initiated_by").eq("id", txId).maybeSingle();
    if (!tx) {
      res.status(404).json({ error: "Transaction not found" });
      return;
    }

    await supabase.from("transaction_admin_audit").insert({
      org_id:         ORG_ID,
      transaction_id: txId,
      action:         "flagged_for_review",
      flagged:        true,
      risk_score:     riskScore ?? null,
      status:         tx.status,
      metadata:       { reason, flagged_by: req.userId },
    });

    await logAdminAction({
      actorId:          req.userId,
      actionType:       "flag_transaction",
      targetEntityType: "transaction",
      targetEntityId:   txId,
      beforeState:      { flagged: false },
      afterState:       { flagged: true, reason },
      reason,
    });

    res.json({ success: true, message: "Transaction flagged for review." });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Flag failed" });
  }
});

router.post("/transactions/:txId/reverse", async (req, res) => {
  if (!hasPermission(req.adminRole, "reverse_transactions")) {
    res.status(403).json({ error: "Missing permission: reverse_transactions" });
    return;
  }

  const { txId } = req.params;
  const { reason } = req.body as { reason: string };

  if (!reason) {
    res.status(400).json({ error: "Reversal reason is required" });
    return;
  }

  try {
    const { data: tx } = await supabase
      .from("transactions")
      .select("id, status, total_amount, initiated_by, transaction_type, metadata")
      .eq("id", txId)
      .maybeSingle();

    if (!tx) {
      res.status(404).json({ error: "Transaction not found" });
      return;
    }
    if (tx.status !== "success") {
      res.status(400).json({ error: `Cannot reverse a transaction with status "${tx.status}". Only successful transactions can be reversed.` });
      return;
    }

    // Maker-checker: a large reversal needs a second admin's approval (adminApprovals.ts).
    const approval = await checkApproval({ action: "reverse_transaction", targetType: "transaction", targetId: txId, amount: Number(tx.total_amount ?? 0), requesterId: req.userId, reason });
    if (approval.blocked) {
      res.status(approval.status).json(approval.body);
      return;
    }

    // Accounting Integrity fix (Financial Integrity Audit, 2026-08-05, §7):
    // this endpoint always credited the original payer with NO corresponding
    // internal debit anywhere — a one-sided credit, the exact double-entry
    // violation the audit found. The correct counterparty differs by
    // transaction type (a reversed transfer's true counterparty is whoever
    // received it; a reversed contribution's is the pool/EF) — this generic,
    // one-size-fits-all tool cannot safely determine that for every type
    // without becoming a much larger, type-specific reversal engine, which
    // is out of scope here. The one case this audit specifically found and
    // can be precisely, correctly fixed is the same set the pre-existing
    // liquidity-event logic below already singles out: withdrawal/airtime/
    // data/bill are real EXTERNAL outflows — money that left CHiUBA's
    // custody entirely — so crediting the user back is a genuine business
    // expense, exactly like a chargeback refund or referral reward, and is
    // now funded the same way: from chiuba_operating, via the same atomic
    // process_platform_expense every other platform expense already uses.
    // Every other transaction type is explicitly rejected rather than
    // silently produce an unproven one-sided operation — safer to refuse an
    // unsupported case than to guess at its correct double-entry shape.
    const EXTERNAL_OUTFLOW_TYPES = ["withdrawal", "airtime", "data", "bill"];
    if (!EXTERNAL_OUTFLOW_TYPES.includes(tx.transaction_type)) {
      res.status(400).json({
        error: `Reversing a "${tx.transaction_type}" transaction is not supported by this generic tool — its correct double-entry counterparty isn't the platform operating account. Only ${EXTERNAL_OUTFLOW_TYPES.join(", ")} are supported here.`,
      });
      return;
    }

    // Concurrency Safety fix (Financial Integrity Audit implementation,
    // 2026-08-05, §4): the ORIGINAL sequence here did a read-then-check
    // against transaction_reversals, then moved real money via
    // chargePlatformExpense(), and only inserted the transaction_reversals
    // row — the thing the new DB-level unique constraint actually guards —
    // as the LAST step. Two truly concurrent requests both read "no
    // existing reversal," both passed, and both executed the real credit —
    // confirmed live during verification (both requests returned 200, the
    // money moved twice, and only the SECOND transaction_reversals insert
    // was rejected by the unique constraint, too late to matter). The fix:
    // claim FIRST, atomically, via the unique constraint itself — insert
    // transaction_reversals before any money moves, and treat a unique-
    // violation on that insert as the definitive "already reversed"
    // signal. Every value needed for this row is already known before any
    // credit happens (tx.total_amount is fixed, not a result of the
    // credit), so nothing here needs the credit to have happened first.
    const reversalTxId = uuidv4();
    const beforeState = { status: tx.status, amount: tx.total_amount };
    const { error: claimError } = await supabase.from("transaction_reversals").insert({
      org_id:                ORG_ID,
      transaction_id:        txId,
      reason,
      reversed_by:           req.userId,
      reversal_state_before: beforeState,
      reversal_state_after:  { status: "reversed", credited_back: tx.total_amount },
    });
    if (claimError) {
      if (claimError.code === "23505") {
        res.status(409).json({ error: "This transaction has already been reversed." });
        return;
      }
      throw new Error(`Failed to claim reversal: ${claimError.message}`);
    }

    // Get the user's account to credit back
    const { data: account } = await supabase
      .from("accounts")
      .select("id")
      .eq("owner_id", tx.initiated_by)
      .maybeSingle();

    if (!account) {
      // The claim above already committed — nothing was credited, so it's
      // safe (and correct) to release it rather than permanently block a
      // legitimate future retry once the account issue is fixed.
      await supabase.from("transaction_reversals").delete().eq("transaction_id", txId);
      res.status(404).json({ error: "User account not found — cannot process reversal" });
      return;
    }

    const operatingAccount = await getChiubaOperatingAccount();
    if (!operatingAccount) {
      await supabase.from("transaction_reversals").delete().eq("transaction_id", txId);
      throw new Error("chiuba_operating account not found");
    }

    // 1 & 2 are wrapped together: if either the reversal transaction insert
    // or the real money movement fails partway, the claim above must be
    // released — otherwise it would permanently block any future retry of
    // a reversal that never actually happened.
    try {
      // 1. The ledger entry below points transaction_id at reversalTxId, not
      // the original txId — since ledger_entries_transaction_id_fkey now
      // enforces this at the DB level, it needs its own transactions row
      // first or the credit write fails outright (an orphaned ledger entry
      // was never possible here — this endpoint would simply throw). Same
      // pattern as wallet.ts's withdrawal reversal and utilities.ts's
      // utility reversal.
      await supabase.from("transactions").insert({
        id:               reversalTxId,
        reference:        `REV-${Date.now()}-${Math.random().toString(36).substring(2, 8).toUpperCase()}`,
        transaction_type: "reversal",
        status:           "success",
        total_amount:     tx.total_amount,
        currency:         "NGN",
        initiated_by:     req.userId,
        metadata:         { originalTransactionId: txId, reason, reversedBy: req.userId },
      });

      // 2. Write compensating credit entry — NEVER delete the original debit.
      // Atomic: debits chiuba_operating, credits the user, one RPC — real
      // double-entry, not the prior one-sided credit.
      await chargePlatformExpense({
        operatingAccountId: operatingAccount.id,
        recipientAccountId: account.id,
        transactionId: reversalTxId,
        amount: tx.total_amount,
        description: `Admin reversal: ${reason}`,
      });
    } catch (moneyMovementErr) {
      await supabase.from("transaction_reversals").delete().eq("transaction_id", txId);
      throw moneyMovementErr;
    }

    // reversal_credit is correct here — every EXTERNAL_OUTFLOW_TYPES member
    // actually debited float when it originally succeeded (a real outflow),
    // so reversing it is a real inflow back. Unconditional now, since this
    // branch is unreachable for any other transaction type (rejected above).
    triggerLiquidityEvent({ eventType: "reversal_credit", amount: tx.total_amount, referenceId: txId, referenceType: "transaction" });

    // 3. Mark original transaction reversed + write admin audit record.
    // transaction_reversals is already written above (the atomic claim) —
    // not repeated here.
    await Promise.all([
      supabase.from("transactions").update({
        status:     "reversed",
        updated_at: new Date().toISOString(),
      }).eq("id", txId),
      supabase.from("transaction_admin_audit").insert({
        org_id:         ORG_ID,
        transaction_id: txId,
        action:         "admin_reversal",
        flagged:        false,
        status:         "reversed",
        metadata:       { reason, reversed_by: req.userId, reversal_transaction_id: reversalTxId },
      }),
    ]);

    // 4. Emit event + signal — found missing during Intelligence Layer
    // coverage audit: wallet.ts's own withdrawal-failure reversal already
    // fed a negative "recovery" signal, but this generic admin reversal
    // (any transaction type, any reason) never did, meaning an admin-
    // reversed transaction was invisible to the Trust Engine.
    const reversedEvent = await emitEvent({
      eventType:    "withdrawal_reversed",
      aggregateId:  tx.initiated_by ?? "unknown",
      aggregateType: "user",
      payload:      { originalTransactionId: txId, reversalTransactionId: reversalTxId, amount: tx.total_amount, reason, reversedBy: req.userId },
      amount:       tx.total_amount,
      transactionId: txId,
      initiatedBy:  req.userId,
      source:       "admin",
    });

    if (tx.initiated_by) {
      // Stage 3 / Phase 3: An administrative reversal is an administrative action. Not member behaviour (settled decision 2), so no behavioural signal is emitted here; the event and outcome are still recorded.
    }

    // Found during the Operational Intelligence review: this generic
    // reversal (any transaction type, any reason) never called
    // recordOutcome() at all, unlike every type-specific reversal path
    // (wallet.ts, utilities.ts, withdrawalRelease.ts) — an admin-reversed
    // transaction was invisible to operational_outcomes. Only recorded for
    // types recordOutcome's own OperationType union actually covers (a
    // reversed fee/reward/refund/etc. isn't a modeled operation type here).
    if (OPERATION_TYPES_FOR_OUTCOMES.has(tx.transaction_type)) {
      // Not awaited (as before): the reversal has already happened and the outcome record must never delay or fail it. Tracked, so a
      // failure is logged and a shutdown waits for it.
      runInBackground("admin-reversal-outcome", () => recordOutcome({
        transactionId:  txId,
        eventId:        reversedEvent.id,
        operationType:  tx.transaction_type as OperationType,
        product:        GROUP_SAVINGS_OPERATION_TYPES.has(tx.transaction_type) ? "group_savings" : "daily_utilities",
        status:         "reversed",
        amount:         tx.total_amount,
        happyPath:      false,
        frictionType:   "reversal",
        resolvedBy:     req.userId,
        metadata:       { reason, adminReversal: true },
      }), { context: { transactionId: txId } });
    }

    await logAdminAction({
      actorId:          req.userId,
      actionType:       "reverse_transaction",
      targetEntityType: "transaction",
      targetEntityId:   txId,
      beforeState,
      afterState:       { status: "reversed", reason, reversal_tx_id: reversalTxId },
      reason,
    });
    await consumeApproval(approval, { action: "reverse_transaction", targetType: "transaction", targetId: txId, actorId: req.userId });

    res.json({
      success:                true,
      message:                "Transaction reversed. Funds credited back to user.",
      originalTransactionId:  txId,
      reversalTransactionId:  reversalTxId,
      amountCredited:         tx.total_amount,
    });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Reversal failed" });
  }
});

// ── GROUP MANAGEMENT (Ops Dashboard) ──────────────────────────────────────────
// GET  /admin/groups                                  — list all groups, sortable/filterable
// GET  /admin/groups/:groupId                         — group detail + members + composition + health trend + behavior
// POST /admin/groups/create-seeded                    — admin-seeds a group on behalf of a user (bypasses trust gate)
// POST /admin/groups/:groupId/freeze                  — freeze group
// POST /admin/groups/:groupId/unfreeze                — unfreeze group
// POST /admin/groups/:groupId/dissolve                — admin-dissolves ANY status group, refunds pooled contributions
// POST /admin/groups/:groupId/members/:memberId/remove-for-default — manual trigger for the (currently unwired) auto-removal function

// Stage 2 (register D-S2-07, approved in principle): restricted, audit-logged read of ONE decision snapshot's explanation. Permission `view_decisions` (held by no role;
// the all-permissions super-admin role passes). OFF by its own switch ENABLE_DECISION_EXPLANATIONS until the privacy/legal review (D-S2-06) is done: while off this
// answers 404 and reads nothing. The access is audit-logged BEFORE any data is returned.
router.get("/decisions/:id", async (req, res) => {
  try {
    const out = await viewDecisionExplanation({ actorId: req.userId, role: req.adminRole, snapshotId: req.params.id });
    res.status(out.status).json(out.body);
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to read decision" });
  }
});

router.get("/groups", async (req, res) => {
  const {
    status, band, hasDefaults,
    sortBy: rawSortBy, sortDir: rawSortDir,
    page: rawPage, limit: rawLimit,
  } = req.query as Record<string, string | undefined>;

  const page   = Math.max(1, parseInt(rawPage  ?? "1") || 1);
  const limit  = Math.min(100, parseInt(rawLimit ?? "20") || 20);
  const offset = (page - 1) * limit;
  const sortBy  = rawSortBy === "health_score" ? "group_health_score" : "created_at";
  const sortDir = rawSortDir === "asc" ? true : rawSortDir === "desc" ? false : sortBy === "group_health_score";

  try {
    let query = supabase
      .from("groups")
      .select("id, name, status, current_member_count, contribution_amount, current_cycle, total_cycles_planned, group_health_score, total_defaults, created_at", { count: "exact" })
      .order(sortBy, { ascending: sortDir })
      .range(offset, offset + limit - 1);

    if (status) query = query.eq("status", status);
    if (hasDefaults === "true") query = query.gt("total_defaults", 0);
    if (band && HEALTH_BAND_FLOORS[band] !== undefined) {
      const floor = HEALTH_BAND_FLOORS[band];
      const bandOrder = ["unhealthy", "fragile", "stable", "healthy", "resilient"];
      const nextBand = bandOrder[bandOrder.indexOf(band) + 1];
      query = query.gte("group_health_score", floor);
      if (nextBand) query = query.lt("group_health_score", HEALTH_BAND_FLOORS[nextBand]);
    }

    const { data, count, error } = await query;
    if (error) throw error;

    const groups = (data ?? []).map(g => ({ ...g, band: healthBand(g.group_health_score ?? 0) }));

    res.json({ success: true, groups, total: count ?? 0, page, limit });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to fetch groups" });
  }
});

router.get("/groups/:groupId", async (req, res) => {
  const { groupId } = req.params;
  try {
    const [groupRes, membersRes, adminStateRes, adminActionsRes, snapshotsRes] = await Promise.all([
      supabase.from("groups").select("*").eq("id", groupId).maybeSingle(),
      supabase.from("group_members").select("id, user_id, role, status, total_amount_contributed, total_contributions_made, total_contributions_missed, payout_collected, payout_amount, payout_position, joined_at").eq("group_id", groupId).eq("status", "active"),
      supabase.from("group_admin_state").select("*").eq("group_id", groupId).maybeSingle(),
      supabase.from("group_admin_actions").select("*").eq("group_id", groupId).order("created_at", { ascending: false }).limit(10),
      supabase.from("group_health_snapshots").select("score, band, low_risk_members, medium_risk_members, high_risk_members, created_at").eq("group_id", groupId).order("created_at", { ascending: false }).limit(30),
    ]);

    if (!groupRes.data) {
      res.status(404).json({ error: "Group not found" });
      return;
    }

    const members = membersRes.data ?? [];
    const memberUserIds = members.map(m => m.user_id);

    const [composition, behaviorRes, poolAccount, efAccount, efDebtSummary, memberDebtRows] = await Promise.all([
      getGroupComposition(groupId),
      memberUserIds.length > 0
        ? supabase.from("group_behavior_metrics")
            .select("user_id, group_behavior_score, group_trust_band, payout_seeking_flag, circles_completed, contribution_timing_score, renewal_rate")
            .in("user_id", memberUserIds)
            .eq("window_type", "lifetime")
        : Promise.resolve({ data: [] as { user_id: string }[] }),
      getGroupPoolAccount(groupId),
      getGroupEmergencyFundAccount(groupId),
      getEmergencyFundDebtSummary(groupId),
      supabase.from("group_emergency_fund_debts").select("user_id, remaining_amount").eq("group_id", groupId).neq("status", "repaid"),
    ]);

    const behaviorByUserId = new Map((behaviorRes.data ?? []).map(b => [b.user_id, b]));
    const efDebtByUserId = new Map<string, number>();
    for (const d of memberDebtRows.data ?? []) {
      efDebtByUserId.set(d.user_id, (efDebtByUserId.get(d.user_id) ?? 0) + (d.remaining_amount ?? 0));
    }
    const membersWithBehavior = members.map(m => ({
      ...m,
      behavior: behaviorByUserId.get(m.user_id) ?? null,
      outstandingEfDebt: efDebtByUserId.get(m.user_id) ?? 0,
    }));

    res.json({
      success:      true,
      group:        { ...groupRes.data, band: healthBand(groupRes.data.group_health_score ?? 0), poolBalance: poolAccount?.balance ?? 0, efBalance: efAccount?.balance ?? 0 },
      members:      membersWithBehavior,
      composition:  composition ?? null,
      healthTrend:  (snapshotsRes.data ?? []).reverse(),
      adminState:   adminStateRes.data ?? null,
      adminHistory: adminActionsRes.data ?? [],
      emergencyFundDebt: efDebtSummary,
    });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to fetch group" });
  }
});

// Admin seeds a group on behalf of a user (that user becomes the leader).
// Exists because self-serve group creation is deliberately gated behind a
// trust score most users won't clear at launch — see
// docs/GROUP_MANAGEMENT_MODEL.md, which names this exact admin-seeding flow
// as the intended way the first groups get created. Skips the trust-band
// check in rules.ts (POST /groups/create's enforceRules call) on purpose —
// an admin vetting a group by hand IS the trust check for this path.
router.post("/groups/create-seeded", async (req, res) => {
  if (!hasPermission(req.adminRole, "seed_group")) {
    res.status(403).json({ error: "Missing permission: seed_group" });
    return;
  }

  const { leaderUserId, name, contributionAmount, frequency, maxMembers, startDate, visibility } = req.body;

  if (!leaderUserId || !name || !contributionAmount || !frequency || !maxMembers || !startDate) {
    res.status(400).json({ error: "leaderUserId, name, contributionAmount, frequency, maxMembers, startDate are required" });
    return;
  }
  if (!["weekly", "biweekly", "monthly"].includes(frequency)) {
    res.status(400).json({ error: "frequency must be weekly, biweekly, or monthly" });
    return;
  }
  // Matches the real groups_valid_member_range DB constraint (5-20) — a
  // looser admin-only range would just fail at the DB layer now instead of
  // with a clean validation message here.
  if (maxMembers < MIN_GROUP_MEMBERS || maxMembers > MAX_GROUP_MEMBERS) {
    res.status(400).json({ error: `maxMembers must be between ${MIN_GROUP_MEMBERS} and ${MAX_GROUP_MEMBERS}` });
    return;
  }
  if (typeof contributionAmount !== "number" || contributionAmount < 100) {
    res.status(400).json({ error: "Minimum contribution amount is ₦100" });
    return;
  }

  try {
    const { data: leader } = await supabase.from("profiles").select("user_id").eq("user_id", leaderUserId).maybeSingle();
    if (!leader) {
      res.status(404).json({ error: "No Chiuba user found for leaderUserId" });
      return;
    }

    // Seeding bypasses the trust gate on purpose, but not the platform limits: the
    // leader still becomes an active member and the leader of a new group.
    const [memberCap, leaderCap] = await Promise.all([checkMembershipCap(leaderUserId), checkLeadershipCap(leaderUserId)]);
    if (!memberCap.ok || !leaderCap.ok) {
      const blocked = !memberCap.ok ? memberCap : leaderCap;
      res.status(400).json({ error: blocked.ok ? "Group limit reached" : blocked.reason, code: "GROUP_LIMIT" });
      return;
    }

    const groupId = uuidv4();
    const poolAccountNumber = generateGroupAccountNumber();
    const inviteCode = await generateInviteCode();

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { error: rpcError } = await (supabase as any).rpc("create_group_with_pool", {
      p_group_id: groupId,
      p_name: name,
      p_created_by: leaderUserId,
      p_contribution_amount: contributionAmount,
      p_frequency: frequency,
      p_max_members: maxMembers,
      p_start_date: startDate,
      p_pool_account_number: poolAccountNumber,
      p_invite_code: inviteCode,
      p_visibility: visibility ?? "private",
      // Always pass the location. Two overloads of this function exist (with and without it), so
      // leaving it out made the call ambiguous and every admin-seeded group failed to create.
      p_location: typeof req.body.location === "string" && req.body.location.trim() ? req.body.location.trim() : null,
    });

    if (rpcError) {
      // The database's last-resort limits refused (a simultaneous request got there first); the create rolled back whole.
      if (isMembershipLimitError(rpcError) || isLeadershipLimitError(rpcError)) {
        res.status(409).json({ error: isMembershipLimitError(rpcError) ? MEMBERSHIP_LIMIT_MEMBER() : LEADERSHIP_LIMIT_SUCCESSOR(), code: "GROUP_LIMIT" });
        return;
      }
      res.status(500).json({ error: `Failed to create group: ${rpcError.message}` });
      return;
    }

    await logAdminAction({
      actorId: req.userId, actionType: "seed_group",
      targetEntityType: "group", targetEntityId: groupId,
      afterState: { name, leaderUserId, contributionAmount, frequency, maxMembers },
      reason: "Admin-seeded group (trust-gate bypass)",
    });

    await emitEvent({
      eventType: "group_created",
      aggregateId: groupId,
      aggregateType: "group",
      payload: { groupId, name, createdBy: leaderUserId, contributionAmount, frequency, maxMembers, seededByAdmin: req.userId },
      initiatedBy: leaderUserId,
      source: "admin",
    });

    res.status(201).json({ success: true, groupId, name, inviteCode, poolAccountNumber, message: "Group seeded successfully" });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Group seeding failed" });
  }
});

// Group freeze / unfreeze are deliberately UNAVAILABLE (HTTP 501) until a complete policy is approved (docs/ADMIN_GROUP_FREEZE_PROPOSAL.md).
// The earlier implementation wrote an invalid status and ignored its own errors, told members a group was frozen when it was not, and
// could activate a forming, completed or dissolved group. These handlers therefore check permission and then answer 501 BEFORE any read or
// write: no group status change, no group_admin_state or audit row, no notification, no stability signal.
const GROUP_FREEZE_UNAVAILABLE = { error: "Group freeze and unfreeze are not available yet; no change was made", code: "not_implemented" };

router.post("/groups/:groupId/freeze", (req, res) => {
  if (!hasPermission(req.adminRole, "freeze_group")) {
    res.status(403).json({ error: "Missing permission: freeze_group" });
    return;
  }
  res.status(501).json(GROUP_FREEZE_UNAVAILABLE);
});

router.post("/groups/:groupId/unfreeze", (req, res) => {
  if (!hasPermission(req.adminRole, "freeze_group")) {
    res.status(403).json({ error: "Missing permission: freeze_group" });
    return;
  }
  res.status(501).json(GROUP_FREEZE_UNAVAILABLE);
});

// Admin-only dissolve of a group in ANY status — unlike the leader self-service
// POST /groups/:groupId/dissolve (groups.ts), which only allows "forming"
// groups with no money moved yet. This is the path for an ACTIVE group with
// real pooled contributions mid-rotation — explicitly documented as an
// admin/Ops Dashboard action in docs/GROUP_MANAGEMENT_MODEL.md §6, not a
// self-service button. Refunds each active member's net contribution
// (amount contributed minus any payout already collected) back to their
// wallet via the same atomic ledger transfer primitive every other money
// movement in this codebase uses — never a direct balance edit. If the pool
// can't cover every refund (shouldn't happen if bookkeeping is correct, but
// this is exactly the kind of "what if step 2 of 5 fails" case CLAUDE.md
// requires planning for), failed refunds are reported back individually
// rather than silently dropped, so ops can follow up by hand.
router.post("/groups/:groupId/dissolve", async (req, res) => {
  if (!hasPermission(req.adminRole, "dissolve_group")) {
    res.status(403).json({ error: "Missing permission: dissolve_group" });
    return;
  }

  const { groupId } = req.params;
  const { reason } = req.body as { reason?: string };

  if (!reason) {
    res.status(400).json({ error: "Dissolve reason is required" });
    return;
  }

  try {
    const { data: group } = await supabase.from("groups").select("id, name, status").eq("id", groupId).maybeSingle();
    if (!group) {
      res.status(404).json({ error: "Group not found" });
      return;
    }
    if (group.status === "dissolved") {
      res.status(400).json({ error: "Group is already dissolved" });
      return;
    }

    const { data: activeMembers } = await supabase
      .from("group_members")
      .select("id, user_id, total_amount_contributed, payout_collected, payout_amount")
      .eq("group_id", groupId)
      .eq("status", "active")
      // G-26: a deterministic order. When the pool cannot cover everyone, WHICH member is refunded first must not depend on the order the database happens to return rows in.
      .order("joined_at", { ascending: true })
      .order("id", { ascending: true });

    const poolAccount = await getGroupPoolAccount(groupId);
    if (!poolAccount) {
      res.status(409).json({ error: "The group has no pool account; nothing was changed." });
      return;
    }

    // Every refund is a real `refund` transaction with a deterministic key (group + member): a repeated or concurrent request finds the same row, never a
    // second refund (lib/adminGroupDissolution.ts). Money moves only through the guarded atomic transfer, decided by the ledger.
    const refunds: MemberRefund[] = [];
    for (const member of activeMembers ?? []) {
      const netOwed = (member.total_amount_contributed ?? 0) - (member.payout_collected ? (member.payout_amount ?? 0) : 0);
      if (netOwed <= 0) {
        refunds.push({ userId: member.user_id, amount: 0, status: "skipped_zero" });
        continue;
      }
      try {
        const memberAccount = await getUserAccount(member.user_id);
        if (!memberAccount) throw new Error("Missing account");
        refunds.push(await refundMemberOnDissolution({
          groupId, groupName: group.name, memberId: member.id, userId: member.user_id, amount: netOwed,
          poolAccountId: poolAccount.id, memberAccountId: memberAccount.id, adminId: req.userId, reason,
        }));
      } catch (err: unknown) {
        refunds.push({ userId: member.user_id, amount: netOwed, status: "failed", error: err instanceof Error ? err.message : "Refund failed" });
      }
    }

    // A group is dissolved only when every refund is recorded as done. Otherwise it stays as it was, the outcome is audited, and the SAME request can be
    // repeated safely: finished refunds are recognised by their key and skipped, the rest are retried.
    const unfinished = refunds.filter(r => r.status === "failed" || r.status === "unknown");
    const beforeState = { status: group.status };
    if (unfinished.length > 0) {
      await supabase.from("group_admin_actions").insert({
        group_id: groupId, org_id: ORG_ID, action_type: "admin_dissolve_group_incomplete", actor_id: req.userId,
        before_state: beforeState, after_state: { status: group.status, refunds }, reason,
      });
      res.status(409).json({
        success: false, groupId, status: group.status, refunds,
        message: `${group.name} was NOT dissolved: ${unfinished.length} refund(s) did not complete (${unfinished.map(r => r.status).join(", ")}). Completed refunds are kept and will not be repeated. A refund closed as failed has spent its key and needs manual follow-up by operations; an unknown one is settled from the ledger by the reconciliation job, after which this request can be repeated.`,
      });
      return;
    }
    const dissolved = await supabase.from("groups").update({ status: "dissolved", updated_at: new Date().toISOString() }).eq("id", groupId).neq("status", "dissolved").select("id");
    if (dissolved.error) throw new Error(dissolved.error.message);
    if (!dissolved.data || dissolved.data.length === 0) {
      res.status(400).json({ error: "Group is already dissolved" });     // a concurrent request finished first; its refunds are the same rows, nothing was repeated
      return;
    }

    await supabase.from("group_admin_actions").insert({
      group_id:     groupId,
      org_id:       ORG_ID,
      action_type:  "admin_dissolve_group",
      actor_id:     req.userId,
      before_state: beforeState,
      after_state:  { status: "dissolved", refunds },
      reason,
    });

    await logAdminAction({
      actorId: req.userId, actionType: "admin_dissolve_group",
      targetEntityType: "group", targetEntityId: groupId,
      beforeState, afterState: { status: "dissolved", refunds }, reason,
    });

    for (const member of activeMembers ?? []) {
      const dissolvedEvent = await emitEvent({
        eventType: "group_dissolved",
        aggregateId: member.user_id,
        aggregateType: "user",
        payload: { groupId, groupName: group.name, reason },
        initiatedBy: req.userId,
        source: "admin",
      });
      // Stage 3 / Phase 3: An administrative group dissolution is not any member's conduct. Not member behaviour (settled decision 2), so no behavioural signal is emitted here; the event and outcome are still recorded.
    }

    const failedRefunds = refunds.filter(r => r.status === "failed");
    res.json({
      success: true,
      groupId,
      status: "dissolved",
      refunds,
      message: failedRefunds.length > 0
        ? `${group.name} dissolved. ${failedRefunds.length} refund(s) failed and need manual follow-up.`
        : `${group.name} dissolved and all contributions refunded.`,
    });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to dissolve group" });
  }
});

// Manual trigger for removeDefaultingMember() (groupMembership.ts), which
// exists but has never been wired to an automatic trigger — that needs
// due-date/overdue-cycle detection this codebase doesn't have yet (see
// docs/WHAT_NOT_DONE_YET.md, GS-04/06/07/08/09). Until that's built, this
// lets an ops admin do by hand what the automated version would eventually
// do on its own, after confirming with the group leader off-platform.
router.post("/groups/:groupId/members/:memberId/remove-for-default", async (req, res) => {
  if (!hasPermission(req.adminRole, "remove_member")) {
    res.status(403).json({ error: "Missing permission: remove_member" });
    return;
  }

  const { groupId, memberId } = req.params;
  const { reason } = req.body as { reason?: string };

  if (!reason) {
    res.status(400).json({ error: "Removal reason is required" });
    return;
  }

  try {
    const { data: member } = await supabase
      .from("group_members")
      .select("id, group_id, status")
      .eq("id", memberId)
      .eq("group_id", groupId)
      .maybeSingle();

    if (!member) {
      res.status(404).json({ error: "Member not found in this group" });
      return;
    }
    if (member.status !== "active") {
      res.status(400).json({ error: "Member is not active in this group" });
      return;
    }

    await removeDefaultingMember({ groupId, memberId, reason });

    await logAdminAction({
      actorId: req.userId, actionType: "admin_remove_member",
      targetEntityType: "group_member", targetEntityId: memberId,
      beforeState: { status: "active" }, afterState: { status: "removed" }, reason,
    });

    triggerGroupHealth(groupId).catch(err => {
      console.error("[GROUP_HEALTH] admin remove-member trigger failed:", (err as Error).message);
    });

    res.json({ success: true, groupId, memberId, message: "Member removed for default" });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to remove member" });
  }
});

// ── EXISTING-GROUP MIGRATION (Phase 2) ───────────────────────────────────────
// docs/MIGRATION_ARCHITECTURE.md / MIGRATION_SECURITY_MODEL.md. A new,
// narrower permission than seed_group — migrate_group — deliberately not
// bundled with it: migration imports real payout-position claims, a
// materially higher-stakes action than a plain trust-gate bypass. Like
// seed_group, this permission is entirely data-driven (admin_roles.permissions
// jsonb) — no seed migration was written for it, matching seed_group's own
// live state (only Superadmin's "*" covers it today; a future deliberate
// grant to a named ops role is a separate decision, not part of this phase).
//
// Business logic lives in lib/groupMigration.ts — these routes stay thin.

router.post("/groups/migrate/checkpoint", async (req, res) => {
  if (!hasPermission(req.adminRole, "migrate_group")) {
    res.status(403).json({ error: "Missing permission: migrate_group" });
    return;
  }

  const { name, contributionAmount, contributionFrequency, totalMembers, externalStartDate, externalCycleCountCompleted, evidenceSource, idempotencyKey } = req.body;

  if (!name || !contributionAmount || !contributionFrequency || !totalMembers || externalCycleCountCompleted === undefined || !idempotencyKey) {
    res.status(400).json({ error: "name, contributionAmount, contributionFrequency, totalMembers, externalCycleCountCompleted, idempotencyKey are required" });
    return;
  }
  if (!["daily", "weekly", "biweekly", "monthly"].includes(contributionFrequency)) {
    res.status(400).json({ error: "contributionFrequency must be daily, weekly, biweekly, or monthly" });
    return;
  }
  // Mirrors the real DB CHECK constraint groups_min_contribution_amount
  // (contribution_amount >= 500, confirmed live) so a bad value fails here
  // with a clean message instead of surfacing as a raw constraint violation
  // later, at leader-resolution time when the real groups row is created.
  if (typeof contributionAmount !== "number" || contributionAmount < MIN_GROUP_CONTRIBUTION) {
    res.status(400).json({ error: `Minimum contribution amount is ₦${MIN_GROUP_CONTRIBUTION}` });
    return;
  }
  if (typeof totalMembers !== "number" || totalMembers < MIN_GROUP_MEMBERS || totalMembers > MAX_GROUP_MEMBERS) {
    res.status(400).json({ error: `totalMembers must be between ${MIN_GROUP_MEMBERS} and ${MAX_GROUP_MEMBERS}` });
    return;
  }

  try {
    const result = await createCheckpoint({
      initiatedByAdminId: req.userId,
      idempotencyKey,
      name,
      contributionAmount,
      contributionFrequency,
      totalMembers,
      externalStartDate: externalStartDate ?? null,
      externalCycleCountCompleted,
      evidenceSource,
    });
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    res.status(201).json({ success: true, checkpointId: result.checkpointId, idempotentReplay: result.isReplay });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to create migration checkpoint" });
  }
});

router.get("/groups/migrate/checkpoints", async (req, res) => {
  if (!hasPermission(req.adminRole, "migrate_group")) {
    res.status(403).json({ error: "Missing permission: migrate_group" });
    return;
  }
  const { status } = req.query as { status?: CheckpointStatus };
  const checkpoints = await listCheckpoints(status);
  res.json({ success: true, checkpoints });
});

router.get("/groups/migrate/checkpoint/:checkpointId", async (req, res) => {
  if (!hasPermission(req.adminRole, "migrate_group")) {
    res.status(403).json({ error: "Missing permission: migrate_group" });
    return;
  }
  const detail = await getCheckpointDetail(req.params.checkpointId);
  if (!detail) {
    res.status(404).json({ error: "Migration checkpoint not found" });
    return;
  }
  const blockingReason = await checkpointBlockingReason(req.params.checkpointId);
  res.json({ success: true, ...detail, blockingReason });
});

router.post("/groups/migrate/checkpoint/:checkpointId/members", async (req, res) => {
  if (!hasPermission(req.adminRole, "migrate_group")) {
    res.status(403).json({ error: "Missing permission: migrate_group" });
    return;
  }
  const { displayName, assignedPayoutPosition, claimedContributionsMade, claimedContributionsMissed, claimedPayoutReceived, claimedPayoutCycle, claimedPayoutAmount } = req.body;
  const phone = normalizeNigerianMobile(req.body.phone);       // one canonical form, so (checkpoint, phone) uniqueness cannot be dodged by spelling
  if (!phone || !assignedPayoutPosition) {
    res.status(400).json({ error: "a valid Nigerian mobile phone and assignedPayoutPosition are required" });
    return;
  }
  const result = await addMemberClaim({
    checkpointId: req.params.checkpointId, actorAdminId: req.userId, phone, displayName,
    assignedPayoutPosition, claimedContributionsMade, claimedContributionsMissed,
    claimedPayoutReceived, claimedPayoutCycle, claimedPayoutAmount,
  });
  if (!result.ok) {
    res.status(400).json({ error: result.error });
    return;
  }
  res.status(201).json({ success: true, memberId: result.memberId });
});

router.post("/groups/migrate/checkpoint/:checkpointId/submit", async (req, res) => {
  if (!hasPermission(req.adminRole, "migrate_group")) {
    res.status(403).json({ error: "Missing permission: migrate_group" });
    return;
  }
  const result = await submitForConfirmation(req.params.checkpointId, req.userId);
  if (!result.ok) {
    res.status(400).json({ error: result.error });
    return;
  }
  res.json({ success: true });
});

router.post("/groups/migrate/checkpoint/:checkpointId/leader", async (req, res) => {
  if (!hasPermission(req.adminRole, "migrate_group")) {
    res.status(403).json({ error: "Missing permission: migrate_group" });
    return;
  }
  const { leaderUserId } = req.body;
  if (!leaderUserId) {
    res.status(400).json({ error: "leaderUserId is required" });
    return;
  }
  const result = await resolveLeader(req.params.checkpointId, leaderUserId, req.userId);
  if (!result.ok) {
    res.status(400).json({ error: result.error });
    return;
  }
  res.json({ success: true, groupId: result.groupId });
});

router.post("/groups/migrate/checkpoint/:checkpointId/members/:memberClaimId/link", async (req, res) => {
  if (!hasPermission(req.adminRole, "migrate_group")) {
    res.status(403).json({ error: "Missing permission: migrate_group" });
    return;
  }
  const { userId } = req.body;
  if (!userId) {
    res.status(400).json({ error: "userId is required" });
    return;
  }
  const result = await linkMember(req.params.checkpointId, req.params.memberClaimId, userId, req.userId);
  if (!result.ok) {
    res.status(400).json({ error: result.error });
    return;
  }
  res.json({ success: true });
});

router.post("/groups/migrate/checkpoint/:checkpointId/disputes/:memberClaimId/resolve", async (req, res) => {
  if (!hasPermission(req.adminRole, "migrate_group")) {
    res.status(403).json({ error: "Missing permission: migrate_group" });
    return;
  }
  const { action, reason } = req.body as { action?: "clear" | "exclude"; reason?: string };
  if (action !== "clear" && action !== "exclude") {
    res.status(400).json({ error: "action must be 'clear' or 'exclude'" });
    return;
  }
  const result = await resolveDispute(req.params.checkpointId, req.params.memberClaimId, action, req.userId, reason);
  if (!result.ok) {
    res.status(400).json({ error: result.error });
    return;
  }
  res.json({ success: true });
});

// One-way. No corresponding "deactivate"/"undo" route exists, deliberately
// (docs/MIGRATION_STATE_MACHINE.md — matches the ledger-immutability spirit
// even though the ledger itself is untouched by migration; a mistake found
// after this point is corrected via new, separate compensating admin
// actions, never by reversing this one).
router.post("/groups/migrate/checkpoint/:checkpointId/activate", async (req, res) => {
  if (!hasPermission(req.adminRole, "migrate_group")) {
    res.status(403).json({ error: "Missing permission: migrate_group" });
    return;
  }
  const result = await activateMigration(req.params.checkpointId, req.userId);
  if (!result.ok) {
    res.status(400).json({ error: result.error });
    return;
  }
  res.json({ success: true, groupId: result.groupId, message: "Migration activated — the group is now live in CHiUBA." });
});

// ── FEE REVERSAL ────────────────────────────────────────────────────────────────
// POST /admin/ledger/:ledgerEntryId/reverse-fee — refunds ONLY the fee on a
// ledger entry, distinct from a full transaction reversal. See feeReversal.ts.
router.post("/ledger/:ledgerEntryId/reverse-fee", async (req, res) => {
  if (!hasPermission(req.adminRole, "reverse_transactions")) {
    res.status(403).json({ error: "Missing permission: reverse_transactions" });
    return;
  }

  const { ledgerEntryId } = req.params;
  const { reason } = req.body as { reason?: string };

  if (!reason) {
    res.status(400).json({ error: "reason is required" });
    return;
  }

  try {
    const result = await reverseFee({ ledgerEntryId, reason, actorId: req.userId });
    res.json({ success: true, ...result, message: `Fee of ₦${result.amountRefunded.toLocaleString()} refunded.` });
  } catch (err: unknown) {
    res.status(400).json({ error: err instanceof Error ? err.message : "Fee reversal failed" });
  }
});

// ── SUSPENSE ACCOUNT RESOLUTION ───────────────────────────────────────────────
// Financial Integrity Audit finding (2026-08-05), §3, now closed: real
// provider-confirmed inbound credits CHiUBA can't immediately resolve to a
// destination now stage into the suspense account (webhooks.ts's
// handleUnresolvedInboundCredit) instead of vanishing from the ledger. These
// three routes are how an admin resolves a staged item — to its correct
// destination, or out as a refund — the only two ways a suspense item can
// ever leave.

// GET /admin/suspense — every currently-unresolved suspense item.
router.get("/suspense", async (req, res) => {
  if (!hasPermission(req.adminRole, "reverse_transactions")) {
    res.status(403).json({ error: "Missing permission: reverse_transactions" });
    return;
  }
  try {
    const { data, error } = await supabase
      .from("transactions")
      .select("id, reference, total_amount, currency, created_at, metadata")
      .eq("transaction_type", "suspense_credit")
      .eq("status", "success")
      .contains("metadata", { resolutionStatus: "pending" })
      .order("created_at", { ascending: true });
    if (error) throw error;
    res.json({ success: true, items: data ?? [] });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to fetch suspense items" });
  }
});

// POST /admin/suspense/:transactionId/resolve — move a staged item to its
// real, now-identified destination user. Atomic (process_wallet_transfer,
// the same primitive every internal transfer already uses) — suspense debit
// and destination credit either both happen or neither does. Only AFTER
// this succeeds does the normal deposit-success intelligence sequence fire
// (event, outcome, signal, first-transaction/large-deposit checks) —
// mirroring webhooks.ts's own matched-inbound-credit block exactly, so a
// late-resolved suspense item produces identical downstream intelligence to
// one that had matched immediately, just later. Nothing fires at all if
// resolution fails.
router.post("/suspense/:transactionId/resolve", async (req, res) => {
  if (!hasPermission(req.adminRole, "reverse_transactions")) {
    res.status(403).json({ error: "Missing permission: reverse_transactions" });
    return;
  }

  const { transactionId } = req.params;
  const { userId, reason, fundsConfirmed, confirmationSource, confirmedAmount } = req.body as { userId?: string; reason?: string; fundsConfirmed?: boolean; confirmationSource?: string; confirmedAmount?: number };
  if (!userId || !reason) {
    res.status(400).json({ error: "userId and reason are required" });
    return;
  }

  try {
    const { data: suspenseTx } = await supabase
      .from("transactions")
      .select("id, total_amount, currency, metadata")
      .eq("id", transactionId)
      .eq("transaction_type", "suspense_credit")
      .eq("status", "success")
      .maybeSingle();

    if (!suspenseTx) {
      res.status(404).json({ error: "Suspense item not found" });
      return;
    }
    const meta = (suspenseTx.metadata ?? {}) as Record<string, unknown>;
    if (meta.resolutionStatus !== "pending") {
      res.status(409).json({ error: `This suspense item is already ${meta.resolutionStatus as string}` });
      return;
    }

    const suspense = await getSuspenseAccount();
    if (!suspense) throw new Error("Suspense account not found");
    const destinationAccount = await getUserAccount(userId);
    if (!destinationAccount) {
      res.status(404).json({ error: "Destination user has no active wallet" });
      return;
    }

    // D-MF-15: money staged because a provider confirmed a DIFFERENT deposit amount is released only against proof (same customer, amount equal to the provider-confirmed amount,
    // NGN, same provider reference, staff confirmation that the funds arrived and where that was confirmed). Any other suspense item keeps the ordinary rules.
    const mismatch = (meta.amountMismatch ?? null) as { depositTransactionId?: string } | null;
    type DepositRow = { id: string; initiated_by: string | null; total_amount: number; currency: string | null; metadata: Record<string, unknown> | null };
    let originalDeposit = null as DepositRow | null;
    if (mismatch?.depositTransactionId) {
      originalDeposit = ((await supabase.from("transactions").select("id, initiated_by, total_amount, currency, metadata").eq("id", mismatch.depositTransactionId).maybeSingle()).data as DepositRow | null) ?? null;
      const providerMock = process.env.VFD_MOCK_MODE !== "false";
      const check = checkMismatchRelease({
        suspense: { total_amount: Number(suspenseTx.total_amount), currency: (suspenseTx as { currency?: string | null }).currency ?? null, metadata: meta, providerReference: (meta.providerReference as string | undefined) ?? null },
        deposit: originalDeposit, destinationUserId: userId, evidence: { fundsConfirmed, confirmationSource, confirmedAmount }, providerMock,
      });
      if (!check.ok) {
        await writeAuditLog({ action: "suspense_mismatch_release_refused", userId: req.userId, entityId: transactionId, entityType: "transaction", metadata: { problems: check.problems } });
        res.status(422).json({ error: "This deposit was confirmed by the provider for a different amount. It cannot be released yet.", problems: check.problems });
        return;
      }
    }

    const amount = suspenseTx.total_amount;
    const resolutionTxId = uuidv4();
    const idempotencyKey = `suspense-resolve-${transactionId}`;
    const replay = await findIdempotentReplay(idempotencyKey);
    if (replay) {
      // Real defect found on re-audit (2026-08-05): this row is inserted
      // with status:'success' BEFORE transferBetweenAccounts even runs below
      // — if that transfer then throws, the outer catch only returns a 500,
      // it never rolls this row back to 'failed'. A retry (this branch)
      // would otherwise unconditionally report success for a resolution
      // that never actually moved any money. Verify the real ledger entry
      // exists before trusting the row's own status.
      const { data: existingEntry } = await supabase
        .from("ledger_entries")
        .select("id")
        .eq("transaction_id", replay.transactionId)
        .limit(1)
        .maybeSingle();
      if (existingEntry) {
        await supabase.from("transactions").update({ status: "success", updated_at: new Date().toISOString() }).eq("id", replay.transactionId).eq("status", "pending");
        res.json({ success: true, transactionId: replay.transactionId, idempotentReplay: true });
      } else {
        res.status(409).json({
          error: "A previous resolution attempt for this suspense item did not complete — no funds were moved. Check the suspense item's status before retrying.",
          transactionId: replay.transactionId,
          idempotentReplay: true,
        });
      }
      return;
    }

    const txInsert = await insertIdempotentTransaction({
      id: resolutionTxId,
      reference: `SUSRES-${Date.now()}-${Math.random().toString(36).substring(2, 8).toUpperCase()}`,
      transaction_type: "deposit",
      status: "pending",       // marked successful only AFTER the movement is posted: the first-debit guard refuses to start a movement under an already-successful transaction
      total_amount: amount,
      currency: "NGN",
      initiated_by: userId,
      idempotency_key: idempotencyKey,
      metadata: { resolvedFromSuspense: transactionId, resolvedBy: req.userId, reason },
    });
    if (txInsert.isReplay) {
      const { data: existingEntry } = await supabase
        .from("ledger_entries")
        .select("id")
        .eq("transaction_id", txInsert.transaction.transactionId)
        .limit(1)
        .maybeSingle();
      if (existingEntry) {
        await supabase.from("transactions").update({ status: "success", updated_at: new Date().toISOString() }).eq("id", txInsert.transaction.transactionId).eq("status", "pending");
        res.json({ success: true, transactionId: txInsert.transaction.transactionId, idempotentReplay: true });
      } else {
        res.status(409).json({
          error: "A previous resolution attempt for this suspense item did not complete — no funds were moved. Check the suspense item's status before retrying.",
          transactionId: txInsert.transaction.transactionId,
          idempotentReplay: true,
        });
      }
      return;
    }

    // Atomic — suspense debit and destination credit either both happen or
    // neither does. Same primitive every internal transfer already uses.
    const transferResult = await transferBetweenAccounts({
      senderAccountId: suspense.id,
      recipientAccountId: destinationAccount.id,
      transactionId: resolutionTxId,
      amount,
      description: `Suspense resolved to user: ${reason}`,
    });
    const marked = await supabase.from("transactions").update({ status: "success", updated_at: new Date().toISOString() }).eq("id", resolutionTxId).eq("status", "pending");
    if (marked.error) console.error("[ADMIN] suspense resolution moved the money but could not mark it successful (a retry completes it):", resolutionTxId, marked.error.message);

    await supabase.from("transactions").update({
      metadata: { ...meta, resolutionStatus: "resolved", resolvedTo: userId, resolvedBy: req.userId, resolvedAt: new Date().toISOString(), resolutionTransactionId: resolutionTxId, resolutionReason: reason },
    }).eq("id", transactionId);

    if (originalDeposit) {
      // The original deposit stays as it was (failed, evidence kept); it records how the held money was released, which also lifts it out of the customer's "held for review" view.
      const av = (originalDeposit.metadata?.amountVerification ?? {}) as Record<string, unknown>;
      await supabase.from("transactions").update({ metadata: { ...(originalDeposit.metadata ?? {}), amountVerification: { ...av, resolution: { kind: "released", releasedAmount: amount, resolutionTransactionId: resolutionTxId, releasedBy: req.userId, releasedAt: new Date().toISOString(), fundsConfirmationSource: confirmationSource ?? null } } }, updated_at: new Date().toISOString() }).eq("id", originalDeposit.id);
    }
    await writeAuditLog({
      action: "suspense_resolved",
      userId: req.userId,
      entityId: transactionId,
      entityType: "transaction",
      metadata: { resolvedTo: userId, amount, resolutionTransactionId: resolutionTxId, reason, ...(originalDeposit ? { mismatchRelease: { depositTransactionId: originalDeposit.id, fundsConfirmationSource: confirmationSource ?? null, providerMock: process.env.VFD_MOCK_MODE !== "false" } } : {}) },
    });

    // Intelligence fires ONLY now — the money has reached its real,
    // final destination. Mirrors webhooks.ts's handleInboundCredit's own
    // matched-success block exactly.
    const { count: priorTransactionCount } = await supabase
      .from("transactions")
      .select("id", { count: "exact", head: true })
      .eq("initiated_by", userId)
      .eq("status", "success")
      .neq("id", resolutionTxId);
    const isFirstTransaction = (priorTransactionCount ?? 0) === 0;

    const depositEvent = await emitEvent({
      eventType: "transfer_completed",
      aggregateId: userId,
      aggregateType: "user",
      payload: { transactionId: resolutionTxId, account_id: destinationAccount.id, amount, type: "deposit", balanceBefore: transferResult.recipientBalanceBefore, balanceAfter: transferResult.recipientBalanceAfter, source: "suspense_resolution" },
      amount,
      transactionId: resolutionTxId,
      initiatedBy: userId,
      source: "admin",
    });

    await Promise.all([
      recordOutcome({ transactionId: resolutionTxId, eventId: depositEvent.id, operationType: "deposit", product: "daily_utilities", status: "success", amount }),
      emitSignal({ userId, eventId: depositEvent.id, eventType: "transfer_completed", ruleId: RULES.DEPOSIT_SUCCESS, signalCore: "stability", rawSignal: 0.3, signalDirection: "positive", intentClass: "good_intent", productType: "daily_utilities", transactionId: resolutionTxId }),
    ]);

    if (isFirstTransaction) {
      await emitEvent({
        eventType: "first_transaction_completed",
        aggregateId: userId,
        aggregateType: "user",
        payload: { transactionId: resolutionTxId, amount },
        amount,
        transactionId: resolutionTxId,
        initiatedBy: userId,
        source: "admin",
      }).catch(err => console.error("[EVENTS] first_transaction_completed (suspense resolution) failed:", (err as Error).message));
    }

    res.json({ success: true, transactionId: resolutionTxId, resolvedTo: userId, amount, newBalance: transferResult.recipientBalanceAfter });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Suspense resolution failed" });
  }
});

// POST /admin/suspense/:transactionId/refund — the item can't be matched to
// any real user; send it back out. Debits suspense (process_ledger_debit,
// the same primitive every single-sided debit in this system already uses),
// then attempts a real external transfer back to the source if bank details
// are provided — the webhook payload doesn't always carry enough of the
// sender's own bank details to do this automatically, so this is admin-
// supplied. If no bank details are given, the debit + refund transaction
// still correctly closes out the suspense item; the actual external send
// is a manual follow-up outside this endpoint's scope. NEVER fires any
// deposit-success intelligence — a refund is, by definition, not resolved
// to any CHiUBA user.
router.post("/suspense/:transactionId/refund", async (req, res) => {
  if (!hasPermission(req.adminRole, "reverse_transactions")) {
    res.status(403).json({ error: "Missing permission: reverse_transactions" });
    return;
  }

  const { transactionId } = req.params;
  const { reason, bankCode, bankAccountNumber } = req.body as { reason?: string; bankCode?: string; bankAccountNumber?: string };
  if (!reason) {
    res.status(400).json({ error: "reason is required" });
    return;
  }

  try {
    const { data: suspenseTx } = await supabase
      .from("transactions")
      .select("id, total_amount, metadata")
      .eq("id", transactionId)
      .eq("transaction_type", "suspense_credit")
      .eq("status", "success")
      .maybeSingle();

    if (!suspenseTx) {
      res.status(404).json({ error: "Suspense item not found" });
      return;
    }
    const meta = (suspenseTx.metadata ?? {}) as Record<string, unknown>;
    if (meta.resolutionStatus !== "pending") {
      res.status(409).json({ error: `This suspense item is already ${meta.resolutionStatus as string}` });
      return;
    }

    const suspense = await getSuspenseAccount();
    if (!suspense) throw new Error("Suspense account not found");

    const amount = suspenseTx.total_amount;
    // Maker-checker: a large refund out of suspense needs a second admin's approval.
    const refundApproval = await checkApproval({ action: "suspense_refund", targetType: "transaction", targetId: transactionId, amount: Number(amount ?? 0), requesterId: req.userId, reason });
    if (refundApproval.blocked) {
      res.status(refundApproval.status).json(refundApproval.body);
      return;
    }
    const refundTxId = uuidv4();
    const idempotencyKey = `suspense-refund-${transactionId}`;
    const replay = await findIdempotentReplay(idempotencyKey);
    if (replay) {
      // Same real defect as the resolve endpoint above: this row is
      // inserted with status:'success' BEFORE debitAccount() actually runs
      // — verify the real ledger entry exists before trusting the row.
      const { data: existingEntry } = await supabase
        .from("ledger_entries")
        .select("id")
        .eq("transaction_id", replay.transactionId)
        .limit(1)
        .maybeSingle();
      if (existingEntry) {
        res.json({ success: true, transactionId: replay.transactionId, idempotentReplay: true });
      } else {
        res.status(409).json({
          error: "A previous refund attempt for this suspense item did not complete — no funds were moved. Check the suspense item's status before retrying.",
          transactionId: replay.transactionId,
          idempotentReplay: true,
        });
      }
      return;
    }

    let externalSendAttempted = false;
    let externalSendSucceeded = false;
    if (bankCode && bankAccountNumber) {
      externalSendAttempted = true;
      const nameEnquiry = await paymentProvider.nameEnquiry(bankAccountNumber, bankCode).catch(() => ({ success: false } as const));
      if (nameEnquiry.success) {
        const transferResult = await paymentProvider.transfer({
          reference: `SUSREF-${Date.now()}`,
          amount,
          destinationAccountNumber: bankAccountNumber,
          destinationBankCode: bankCode,
          narration: `Suspense refund: ${reason}`,
        }).catch(() => ({ success: false } as const));
        externalSendSucceeded = !!transferResult.success;
      }
    }

    const txInsert = await insertIdempotentTransaction({
      id: refundTxId,
      reference: `SUSREF-${Date.now()}-${Math.random().toString(36).substring(2, 8).toUpperCase()}`,
      transaction_type: "refund",
      status: "success",
      total_amount: amount,
      currency: "NGN",
      initiated_by: req.userId,
      idempotency_key: idempotencyKey,
      metadata: { refundedFromSuspense: transactionId, refundedBy: req.userId, reason, externalSendAttempted, externalSendSucceeded, bankCode: bankCode ?? null, bankAccountNumber: bankAccountNumber ?? null },
    });
    if (txInsert.isReplay) {
      const { data: existingEntry } = await supabase
        .from("ledger_entries")
        .select("id")
        .eq("transaction_id", txInsert.transaction.transactionId)
        .limit(1)
        .maybeSingle();
      if (existingEntry) {
        res.json({ success: true, transactionId: txInsert.transaction.transactionId, idempotentReplay: true });
      } else {
        res.status(409).json({
          error: "A previous refund attempt for this suspense item did not complete — no funds were moved. Check the suspense item's status before retrying.",
          transactionId: txInsert.transaction.transactionId,
          idempotentReplay: true,
        });
      }
      return;
    }

    await debitAccount({
      accountId: suspense.id,
      transactionId: refundTxId,
      amount,
      description: `Suspense refunded out: ${reason}`,
      referenceType: "refund",
    });

    if (externalSendSucceeded) {
      triggerLiquidityEvent({ eventType: "withdrawal_processed", amount, referenceId: refundTxId, referenceType: "transaction" });
    }

    await supabase.from("transactions").update({
      metadata: { ...meta, resolutionStatus: "refunded", refundedBy: req.userId, refundedAt: new Date().toISOString(), refundTransactionId: refundTxId, resolutionReason: reason },
    }).eq("id", transactionId);

    await writeAuditLog({
      action: "suspense_refunded",
      userId: req.userId,
      entityId: transactionId,
      entityType: "transaction",
      metadata: { amount, refundTransactionId: refundTxId, reason, externalSendAttempted, externalSendSucceeded },
    });
    await consumeApproval(refundApproval, { action: "suspense_refund", targetType: "transaction", targetId: transactionId, actorId: req.userId });

    res.json({
      success: true,
      transactionId: refundTxId,
      amount,
      externalSendAttempted,
      externalSendSucceeded,
      message: externalSendAttempted
        ? (externalSendSucceeded ? "Refunded and sent back externally." : "Refunded internally — external send failed, needs manual follow-up.")
        : "Refunded internally — no bank details supplied, external send needs manual follow-up.",
    });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Suspense refund failed" });
  }
});

// GET /admin/ledger/:accountId/verify-chain — on-demand hash-chain integrity
// check for one account: recomputes entry_hash from stored content and
// checks previous_hash linkage. Same check the "hash_chain_integrity"
// reconciliation run performs across every account — this is the targeted,
// single-account version for investigating a specific case.
router.get("/ledger/:accountId/verify-chain", async (req, res) => {
  try {
    const result = await verifyLedgerChainIntegrity(req.params.accountId);
    res.json({ success: true, ...result });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Chain verification failed" });
  }
});

// ── FEE RULES ──────────────────────────────────────────────────────────────────
// GET   /admin/fees            — list all fee rules
// POST  /admin/fees            — create + activate a new rule (deactivates any
//                                 existing active rule for the same applies_to)
// PATCH /admin/fees/:ruleId    — activate/deactivate a rule
// Configurable fee engine, not hardcoded pricing — see backend/src/lib/fees.ts.
router.get("/fees", async (_req, res) => {
  try {
    const rules = await listFeeRules();
    res.json({ success: true, count: rules.length, rules });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to fetch fee rules" });
  }
});

router.post("/fees", async (req, res) => {
  if (!hasPermission(req.adminRole, "manage_fees")) {
    res.status(403).json({ error: "Missing permission: manage_fees" });
    return;
  }

  const { name, appliesTo, feeType, config } = req.body as {
    name?: string; appliesTo?: string; feeType?: string; config?: Record<string, unknown>;
  };

  if (!name || !appliesTo || !feeType || !config) {
    res.status(400).json({ error: "name, appliesTo, feeType, and config are required" });
    return;
  }
  if (!["flat", "tiered", "percentage"].includes(feeType)) {
    res.status(400).json({ error: "feeType must be 'flat', 'tiered', or 'percentage'" });
    return;
  }

  try {
    const rule = await createFeeRule({
      name,
      appliesTo,
      feeType: feeType as "flat" | "tiered" | "percentage",
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      config: config as any,
      createdBy: req.userId,
    });

    await logAdminAction({
      actorId: req.userId, actionType: "create_fee_rule",
      targetEntityType: "fee_rule", targetEntityId: rule.id,
      afterState: { name, appliesTo, feeType, config, isActive: true },
    });

    res.status(201).json({ success: true, rule });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to create fee rule" });
  }
});

router.patch("/fees/:ruleId", async (req, res) => {
  if (!hasPermission(req.adminRole, "manage_fees")) {
    res.status(403).json({ error: "Missing permission: manage_fees" });
    return;
  }

  const { ruleId } = req.params;
  const { isActive } = req.body as { isActive?: boolean };

  if (typeof isActive !== "boolean") {
    res.status(400).json({ error: "isActive (boolean) is required" });
    return;
  }

  try {
    await setFeeRuleActive(ruleId, isActive);

    await logAdminAction({
      actorId: req.userId, actionType: isActive ? "activate_fee_rule" : "deactivate_fee_rule",
      targetEntityType: "fee_rule", targetEntityId: ruleId,
      afterState: { isActive },
    });

    res.json({ success: true, message: `Fee rule ${isActive ? "activated" : "deactivated"}` });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to update fee rule" });
  }
});

// ── HELD WITHDRAWALS (MANUAL REVIEW) ──────────────────────────────────────────
// GET  /admin/withdrawals/manual-review          — list currently-held withdrawals
// POST /admin/withdrawals/:transactionId/release — approve: completes the
//      withdrawal exactly as if it had never been held (debit, VFD call,
//      fee, events/signals) — the resolution that never existed until this
//      audit found the hold had no way to ever complete.
// POST /admin/withdrawals/:transactionId/reject  — deny: no debit ever
//      happened, so nothing to reverse — just closes it out.
router.get("/withdrawals/manual-review", async (_req, res) => {
  try {
    const { data, error } = await supabase
      .from("transactions")
      .select("*")
      .eq("transaction_type", "withdrawal")
      .eq("status", "pending")
      .contains("metadata", { requiresManualReview: true })
      .order("created_at", { ascending: true });
    if (error) throw error;
    res.json({ success: true, count: (data ?? []).length, withdrawals: data ?? [] });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to fetch held withdrawals" });
  }
});

router.post("/withdrawals/:transactionId/release", async (req, res) => {
  if (!hasPermission(req.adminRole, "release_withdrawal")) {
    res.status(403).json({ error: "Missing permission: release_withdrawal" });
    return;
  }

  try {
    const result = await releaseHeldWithdrawal(req.params.transactionId, req.userId);
    res.status(result.success ? 200 : 502).json(result);
  } catch (err: unknown) {
    res.status(400).json({ error: err instanceof Error ? err.message : "Failed to release withdrawal" });
  }
});

router.post("/withdrawals/:transactionId/reject", async (req, res) => {
  if (!hasPermission(req.adminRole, "release_withdrawal")) {
    res.status(403).json({ error: "Missing permission: release_withdrawal" });
    return;
  }

  const { reason } = req.body as { reason?: string };
  if (!reason) {
    res.status(400).json({ error: "reason is required" });
    return;
  }
  try {
    await rejectHeldWithdrawal(req.params.transactionId, req.userId, reason);
    res.json({ success: true, message: "Withdrawal rejected." });
  } catch (err: unknown) {
    res.status(400).json({ error: err instanceof Error ? err.message : "Failed to reject withdrawal" });
  }
});

// ── OPERATIONAL OUTCOMES ───────────────────────────────────────────────────
// GET /admin/operational-outcomes — filterable read of the operational
// resolution record (Operational Intelligence review, 2026-07-22). Read-only
// GET, deliberately ungated beyond requireAdmin per this file's own
// established policy — mutating this table isn't exposed here at all
// (recordOutcome() is a backend-internal call, never admin-editable; the
// existing withdrawal manual-review release/reject routes above are the real
// resolution actions for the one operation type that actually reaches
// pending_review today).
router.get("/operational-outcomes", async (req, res) => {
  const { status, operation_type, product, suspense_flagged, page: rawPage, limit: rawLimit } =
    req.query as Record<string, string | undefined>;
  const page  = Math.max(1, parseInt(rawPage  ?? "1") || 1);
  const limit = Math.min(100, parseInt(rawLimit ?? "50") || 50);
  const offset = (page - 1) * limit;

  try {
    let query = supabase
      .from("operational_outcomes")
      .select("*", { count: "exact" })
      .order("created_at", { ascending: false })
      .range(offset, offset + limit - 1);

    if (status) query = query.eq("status", status);
    if (operation_type) query = query.eq("operation_type", operation_type);
    if (product) query = query.eq("product", product);
    if (suspense_flagged !== undefined) query = query.eq("suspense_flagged", suspense_flagged === "true");

    const { data, error, count } = await query;
    if (error) throw error;
    res.json({ success: true, count: count ?? 0, outcomes: data ?? [] });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to fetch operational outcomes" });
  }
});

// ── RISK POLICIES ────────────────────────────────────────────────────────────
// GET   /admin/risk-policies         — list all risk policies
// POST  /admin/risk-policies         — create + activate a new policy (deactivates
//                                       any existing active policy for the same policyType)
// PATCH /admin/risk-policies/:policyId — activate/deactivate a policy
// Configurable risk policy engine — see backend/src/lib/riskPolicy.ts. The
// Risk/Fraud engine (enforceRules() in rules.ts) reads the active policy at
// decision time instead of a hardcoded threshold, so ops can retune manual-
// review triggers without a deploy. config accepts amountThreshold,
// minTrustScore, minAccountAgeDays, requireOnRiskStates, deviceRiskThreshold
// — only the fields a given policy sets are evaluated.
router.get("/risk-policies", async (_req, res) => {
  try {
    const policies = await listRiskPolicies();
    res.json({ success: true, count: policies.length, policies });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to fetch risk policies" });
  }
});

router.post("/risk-policies", async (req, res) => {
  if (!hasPermission(req.adminRole, "manage_risk_policies")) {
    res.status(403).json({ error: "Missing permission: manage_risk_policies" });
    return;
  }

  const { name, policyType, config } = req.body as {
    name?: string; policyType?: string; config?: Record<string, unknown>;
  };

  if (!name || !policyType || !config) {
    res.status(400).json({ error: "name, policyType, and config are required" });
    return;
  }

  try {
    const policy = await createRiskPolicy({
      name,
      policyType,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      config: config as any,
      createdBy: req.userId,
    });

    await logAdminAction({
      actorId: req.userId, actionType: "create_risk_policy",
      targetEntityType: "risk_policy", targetEntityId: policy.id,
      afterState: { name, policyType, config, isActive: true },
    });

    res.status(201).json({ success: true, policy });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to create risk policy" });
  }
});

router.patch("/risk-policies/:policyId", async (req, res) => {
  if (!hasPermission(req.adminRole, "manage_risk_policies")) {
    res.status(403).json({ error: "Missing permission: manage_risk_policies" });
    return;
  }

  const { policyId } = req.params;
  const { isActive } = req.body as { isActive?: boolean };

  if (typeof isActive !== "boolean") {
    res.status(400).json({ error: "isActive (boolean) is required" });
    return;
  }

  try {
    await setRiskPolicyActive(policyId, isActive);

    await logAdminAction({
      actorId: req.userId, actionType: isActive ? "activate_risk_policy" : "deactivate_risk_policy",
      targetEntityType: "risk_policy", targetEntityId: policyId,
      afterState: { isActive },
    });

    res.json({ success: true, message: `Risk policy ${isActive ? "activated" : "deactivated"}` });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to update risk policy" });
  }
});

// GET   /admin/referral-reward-policies         — list all referral reward policies
// POST  /admin/referral-reward-policies         — create + activate a new policy
//                                                  (deactivates any existing active
//                                                  policy — at most one active at a time)
// PATCH /admin/referral-reward-policies/:policyId — activate/deactivate a policy
// Configurable referral reward policy engine — see backend/src/lib/
// referralRewardPolicy.ts. Exists because the reward rules (which milestone
// qualifies, ₦ amount vs percentage) are commercial decisions not yet
// finalized with VFD; referrals.ts's real trigger call sites (first
// contribution, KYC verified, first payout) all defer to whichever policy
// is active here. config accepts triggerType ("first_contribution" |
// "kyc_verified" | "first_payout"), rewardType ("fixed" | "percentage"),
// rewardValue (₦ if fixed, 0-100 if percentage).
router.get("/referral-reward-policies", async (_req, res) => {
  try {
    const policies = await listReferralRewardPolicies();
    res.json({ success: true, count: policies.length, policies });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to fetch referral reward policies" });
  }
});

router.post("/referral-reward-policies", async (req, res) => {
  if (!hasPermission(req.adminRole, "manage_referral_policies")) {
    res.status(403).json({ error: "Missing permission: manage_referral_policies" });
    return;
  }

  const { name, config } = req.body as { name?: string; config?: ReferralRewardPolicyConfig };
  if (!name || !config || !config.triggerType || !config.rewardType || config.rewardValue === undefined) {
    res.status(400).json({ error: "name and config (triggerType, rewardType, rewardValue) are required" });
    return;
  }
  if (!["first_contribution", "kyc_verified", "first_payout"].includes(config.triggerType)) {
    res.status(400).json({ error: "config.triggerType must be first_contribution, kyc_verified, or first_payout" });
    return;
  }
  if (!["fixed", "percentage"].includes(config.rewardType)) {
    res.status(400).json({ error: "config.rewardType must be fixed or percentage" });
    return;
  }

  try {
    const policy = await createReferralRewardPolicy({ name, config, createdBy: req.userId });

    await logAdminAction({
      actorId: req.userId, actionType: "create_referral_reward_policy",
      targetEntityType: "referral_reward_policy", targetEntityId: policy.id,
      afterState: { name, config, isActive: true },
    });

    res.status(201).json({ success: true, policy });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to create referral reward policy" });
  }
});

router.patch("/referral-reward-policies/:policyId", async (req, res) => {
  if (!hasPermission(req.adminRole, "manage_referral_policies")) {
    res.status(403).json({ error: "Missing permission: manage_referral_policies" });
    return;
  }

  const { policyId } = req.params;
  const { isActive } = req.body as { isActive?: boolean };

  if (typeof isActive !== "boolean") {
    res.status(400).json({ error: "isActive (boolean) is required" });
    return;
  }

  try {
    await setReferralRewardPolicyActive(policyId, isActive);

    await logAdminAction({
      actorId: req.userId, actionType: isActive ? "activate_referral_reward_policy" : "deactivate_referral_reward_policy",
      targetEntityType: "referral_reward_policy", targetEntityId: policyId,
      afterState: { isActive },
    });

    res.json({ success: true, message: `Referral reward policy ${isActive ? "activated" : "deactivated"}` });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to update referral reward policy" });
  }
});

// ── SETTLEMENT BATCHES ─────────────────────────────────────────────────────────
// GET /admin/settlement/batches — finance/ops/banking-partner reconciliation view.
// Existed with zero code reading or writing it until the Transaction Engine
// hardening pass — settlement_batch_processing (scheduler.ts) now populates it daily.
router.get("/settlement/batches", async (req, res) => {
  const { status } = req.query as Record<string, string | undefined>;
  try {
    let query = supabase.from("settlement_batches").select("*").order("batch_date", { ascending: false }).limit(200);
    if (status) query = query.eq("status", status);

    const { data, error } = await query;
    if (error) throw error;

    res.json({ success: true, count: (data ?? []).length, batches: data ?? [] });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to fetch settlement batches" });
  }
});

// ── AML CASE MANAGEMENT ───────────────────────────────────────────────────────
// GET  /admin/aml/cases                   — list AML cases
// POST /admin/aml/cases/:caseId/assign    — assign to investigator
// POST /admin/aml/cases/:caseId/resolve   — close case

router.get("/aml/cases", async (req, res) => {
  // AML case content is restricted: staff without case-management rights must not
  // see who is under review (tipping-off protection).
  if (!hasPermission(req.adminRole, "manage_aml_cases")) {
    res.status(403).json({ error: "Missing permission: manage_aml_cases" });
    return;
  }
  const { status, priority } = req.query as Record<string, string | undefined>;
  try {
    let query = supabase
      .from("aml_cases")
      .select("*")
      .order("priority", { ascending: false })
      .order("created_at", { ascending: true });

    if (status)   query = query.eq("case_status", status);
    if (priority) query = query.eq("priority", parseInt(priority));

    const { data, error } = await query;
    if (error) throw error;

    res.json({ success: true, count: (data ?? []).length, cases: data ?? [] });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to fetch AML cases" });
  }
});

router.post("/aml/cases/:caseId/assign", async (req, res) => {
  if (!hasPermission(req.adminRole, "manage_aml_cases")) {
    res.status(403).json({ error: "Missing permission: manage_aml_cases" });
    return;
  }

  const { caseId } = req.params;
  const { assignTo } = req.body as { assignTo: string };

  if (!assignTo) {
    res.status(400).json({ error: "assignTo (userId) is required" });
    return;
  }

  try {
    const { data: amlCase } = await supabase.from("aml_cases").select("user_id, case_status").eq("id", caseId).maybeSingle();
    if (!amlCase) {
      res.status(404).json({ error: "AML case not found" });
      return;
    }

    await supabase.from("aml_cases").update({
      assigned_to:  assignTo,
      case_status:  "investigating",
      updated_at:   new Date().toISOString(),
    }).eq("id", caseId);

    await logAdminAction({
      actorId: req.userId, actionType: "assign_aml_case",
      targetEntityType: "aml_case", targetEntityId: caseId,
      afterState: { assigned_to: assignTo, case_status: "investigating" },
    });

    res.json({ success: true, message: `AML case assigned to ${assignTo}` });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Assignment failed" });
  }
});

router.post("/aml/cases/:caseId/resolve", async (req, res) => {
  if (!hasPermission(req.adminRole, "manage_aml_cases")) {
    res.status(403).json({ error: "Missing permission: manage_aml_cases" });
    return;
  }

  const { caseId } = req.params;
  const { resolution, reason } = req.body as { resolution: "cleared" | "escalated" | "closed"; reason: string };

  if (!resolution || !reason) {
    res.status(400).json({ error: "resolution and reason are required" });
    return;
  }

  try {
    const { data: amlCase } = await supabase.from("aml_cases").select("case_status, user_id").eq("id", caseId).maybeSingle();
    if (!amlCase) {
      res.status(404).json({ error: "AML case not found" });
      return;
    }

    await supabase.from("aml_cases").update({
      case_status: resolution,
      updated_at:  new Date().toISOString(),
      metadata:    { resolution_reason: reason, resolved_by: req.userId, resolved_at: new Date().toISOString() },
    }).eq("id", caseId);

    if (resolution === "escalated") {
      ingestSystemEvent({
        event_type:   "aml_case_escalated",
        source_layer: 7,
        source_table: "aml_cases",
        entity_type:  "user",
        entity_id:    amlCase.user_id,
        severity:     "high",
        metadata:     { caseId, reason },
      }).catch(err => console.error("[SYSTEM_INTELLIGENCE] aml_case_escalated failed:", (err as Error).message));
    }

    await logAdminAction({
      actorId: req.userId, actionType: "resolve_aml_case",
      targetEntityType: "aml_case", targetEntityId: caseId,
      beforeState: { case_status: amlCase.case_status },
      afterState:  { case_status: resolution },
      reason,
    });

    // Without this, a user correctly cleared here stays risk_state='restricted'
    // forever — recomputeRiskProfile only ever runs from new fraud detections
    // or sanctions screening, never from a human resolving the case that
    // caused the restriction in the first place.
    await recomputeRiskProfile(amlCase.user_id);
    if (resolution === "cleared") {
      // Only "cleared" gets a signal — a real, unambiguous positive fact.
      // "escalated"/"closed" don't establish anything proven about the user
      // either way, so no signal for those (see docs/RECOMMENDATIONS.md).
      //
      // emitSignal() unconditionally no-ops when eventId is falsy (guards
      // against an orphaned signal with no event to link to via
      // behavioral_signals' real FK) — found live during this review: this
      // call was passing eventId: null with no emitEvent() call anywhere to
      // produce a real one, so the signal was silently never actually
      // recorded, ever, despite looking correctly wired.
      const clearedEvent = await emitEvent({
        eventType: "aml_case_resolved",
        aggregateId: amlCase.user_id,
        aggregateType: "user",
        payload: { caseId, resolution },
        initiatedBy: req.userId,
        source: "admin",
      });
      emitSignal({
        userId: amlCase.user_id, eventId: clearedEvent.id, eventType: "aml_case_resolved", ruleId: RULES.ADMIN_AML_CASE_CLEARED,
        signalCore: "recovery", rawSignal: 0.2, signalDirection: "positive", intentClass: "neutral", productType: "daily_utilities",
      }).catch(err => console.error("[SIGNAL] aml_case_resolved failed:", (err as Error).message));

      const { data: profile } = await supabase.from("risk_profiles").select("risk_state").eq("user_id", amlCase.user_id).maybeSingle();
      if (profile?.risk_state === "restricted") {
        // The automatic recompute is driven by risk_signals decay, which
        // doesn't know a human just declared this specific case a false
        // positive — it would otherwise stay "restricted" from the same
        // still-recent signals. Downgrade one band (to "review", not all
        // the way to "normal") rather than silently trusting the automated
        // score after a compliance override.
        await supabase.from("risk_profiles").update({ risk_state: "review", last_calculated_at: new Date().toISOString() }).eq("user_id", amlCase.user_id);
        await writeAuditLog({
          action: "risk_state_compliance_override",
          userId: amlCase.user_id,
          entityId: caseId,
          entityType: "aml_case",
          metadata: { from: "restricted", to: "review", reason: "aml_case resolved as cleared", overriddenBy: req.userId },
        });
      }
    }

    res.json({ success: true, message: `AML case ${resolution}.` });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Resolution failed" });
  }
});

// ── STR (SUSPICIOUS TRANSACTION REPORT) REVIEW ────────────────────────────────
// generateStr() (lib/compliance.ts) already auto-drafts a real str_reports row
// when the fraud engine escalates a case to CRITICAL severity — status:'draft',
// with a note baked into `details` that submission to CBN requires human
// compliance review first. Until this pass, nothing anywhere let a human ever
// see, review, or act on that draft — pre-AI critical-gap Task 4
// (docs/AI_OPERATIONAL_LAYER_PRE_AI_TASKS.md). "Reviewed" and "submitted" are
// deliberately kept as two separate, independently-audited actions — a human
// confirming an STR is genuine is a different fact from a human confirming it
// was actually sent to the regulator, and submission must always remain its
// own deliberate action (an AI-assisted investigation summary may inform a
// review decision later; it must never be able to reach mark-submitted).
//
// Status lifecycle (enforced by the 20260930 migration's CHECK constraint):
//   draft -> pending_review (review: escalate) -> submitted (mark-submitted)
//   draft -> dismissed (review: dismiss)                     [terminal]
// mark-submitted only succeeds from pending_review — a status still 'draft'
// cannot be marked submitted without a human review step happening first.
//
// GET  /admin/str-reports                — list, filterable by status
// GET  /admin/str-reports/:id             — detail
// POST /admin/str-reports/:id/review      — escalate to pending_review, or dismiss
// POST /admin/str-reports/:id/mark-submitted — record real submission to CBN

router.get("/str-reports", async (req, res) => {
  if (!hasPermission(req.adminRole, "review_str")) {
    res.status(403).json({ error: "Missing permission: review_str" });
    return;
  }

  const { status } = req.query as Record<string, string | undefined>;

  try {
    let query = supabase
      .from("str_reports")
      .select("id, user_id, risk_reference_id, reason, status, created_at, reviewed_by, reviewed_at, submitted_by, submitted_at")
      .order("created_at", { ascending: true });
    if (status) query = query.eq("status", status);

    const { data, error } = await query;
    if (error) throw error;

    res.json({ success: true, count: (data ?? []).length, reports: data ?? [] });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to fetch STR reports" });
  }
});

router.get("/str-reports/:reportId", async (req, res) => {
  if (!hasPermission(req.adminRole, "review_str")) {
    res.status(403).json({ error: "Missing permission: review_str" });
    return;
  }

  const { reportId } = req.params;

  try {
    const { data, error } = await supabase.from("str_reports").select("*").eq("id", reportId).maybeSingle();
    if (error) throw error;
    if (!data) {
      res.status(404).json({ error: "STR report not found" });
      return;
    }

    res.json({ success: true, report: data });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to fetch STR report" });
  }
});

router.post("/str-reports/:reportId/review", async (req, res) => {
  if (!hasPermission(req.adminRole, "review_str")) {
    res.status(403).json({ error: "Missing permission: review_str" });
    return;
  }

  const { reportId } = req.params;
  const { decision, notes } = req.body as { decision: "escalate" | "dismiss"; notes: string };

  if (!decision || !["escalate", "dismiss"].includes(decision) || !notes) {
    res.status(400).json({ error: "decision ('escalate' or 'dismiss') and notes are required" });
    return;
  }

  try {
    const { data: report } = await supabase.from("str_reports").select("status, user_id").eq("id", reportId).maybeSingle();
    if (!report) {
      res.status(404).json({ error: "STR report not found" });
      return;
    }
    if (report.status !== "draft") {
      res.status(409).json({ error: `Cannot review a report already in status '${report.status}' — only 'draft' reports can be reviewed.` });
      return;
    }

    const newStatus = decision === "escalate" ? "pending_review" : "dismissed";
    const reviewedAt = new Date().toISOString();

    const { error: updateError } = await supabase.from("str_reports").update({
      status:        newStatus,
      reviewed_by:   req.userId,
      reviewed_at:   reviewedAt,
      review_notes:  notes,
    }).eq("id", reportId);
    if (updateError) throw updateError;

    await logAdminAction({
      actorId: req.userId, actionType: "review_str_report",
      targetEntityType: "str_report", targetEntityId: reportId,
      beforeState: { status: report.status },
      afterState:  { status: newStatus },
      reason: notes,
    });

    res.json({ success: true, message: `STR report ${newStatus === "pending_review" ? "escalated for submission" : "dismissed"}.` });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Review failed" });
  }
});

router.post("/str-reports/:reportId/mark-submitted", async (req, res) => {
  if (!hasPermission(req.adminRole, "review_str")) {
    res.status(403).json({ error: "Missing permission: review_str" });
    return;
  }

  const { reportId } = req.params;
  const { notes } = req.body as { notes: string };

  if (!notes) {
    res.status(400).json({ error: "notes (confirmation details — e.g. CBN reference) are required" });
    return;
  }

  try {
    const { data: report } = await supabase.from("str_reports").select("status").eq("id", reportId).maybeSingle();
    if (!report) {
      res.status(404).json({ error: "STR report not found" });
      return;
    }
    // Enforces the real lifecycle at the application layer too (not just the
    // DB CHECK constraint, which only validates the status VALUE, not the
    // transition): submission can only follow a real prior human review that
    // explicitly escalated this report — never straight from 'draft', and
    // never repeatable once already 'submitted'.
    if (report.status !== "pending_review") {
      res.status(409).json({ error: `Cannot mark submitted from status '${report.status}' — a report must be reviewed and escalated (status 'pending_review') first.` });
      return;
    }

    const submittedAt = new Date().toISOString();

    const { error: updateError } = await supabase.from("str_reports").update({
      status:        "submitted",
      submitted_by:  req.userId,
      submitted_at:  submittedAt,
    }).eq("id", reportId);
    if (updateError) throw updateError;

    await logAdminAction({
      actorId: req.userId, actionType: "submit_str_report",
      targetEntityType: "str_report", targetEntityId: reportId,
      beforeState: { status: "pending_review" },
      afterState:  { status: "submitted" },
      reason: notes,
    });

    res.json({ success: true, message: "STR report marked submitted." });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to mark submitted" });
  }
});

// ── AI OPERATIONAL LAYER V1 — FINDINGS QUEUE ─────────────────────────────────
// (docs/AI_OPERATIONAL_LAYER_V1_ARCHITECTURE.md, Sections 6/9) —
// GET  /admin/ai-findings              — list, filterable by domain/status/severity
// GET  /admin/ai-findings/:id          — detail
// GET  /admin/ai-findings/:id/evidence — D3: live, read-only resolution of
//                          each cited {table,id} to its real source record
//                          (aiEvidenceResolver.ts) — never a copy, never
//                          editable, evidence stays a pointer into the one
//                          real table it names.
// POST /admin/ai-findings/:id/acknowledge — human has seen it, no verdict yet
// POST /admin/ai-findings/:id/dismiss     — human reviewed, no action warranted
// POST /admin/ai-findings/:id/escalate    — human wants a domain owner to act
// POST /admin/ai-findings/:id/resolve     — human completed the follow-up action
//
// Every one of these five actions touches ONLY the ai_findings row's own
// status field — never the underlying reconciliation_run/aml_case/
// trust_engine/user record the finding is about. Resolving a finding does
// not resolve an aml_case; dismissing a finding does not clear a fraud
// flag. Those remain their own, separate, human-operated actions through
// their own existing routes above — exactly as the architecture doc's
// prohibitions require.
router.get("/ai-findings", async (req, res) => {
  if (!hasPermission(req.adminRole, "review_ai_findings")) {
    res.status(403).json({ error: "Missing permission: review_ai_findings" });
    return;
  }

  const { domain, status, severity } = req.query as Record<string, string | undefined>;

  try {
    const findings = await getFindings({
      domain: domain as AiDomain | undefined,
      status: status as AiFindingStatus | undefined,
      severity,
    });
    res.json({ success: true, count: findings.length, findings });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to fetch AI findings" });
  }
});

router.get("/ai-findings/:findingId", async (req, res) => {
  if (!hasPermission(req.adminRole, "review_ai_findings")) {
    res.status(403).json({ error: "Missing permission: review_ai_findings" });
    return;
  }

  try {
    const finding = await getFindingById(req.params.findingId);
    if (!finding) {
      res.status(404).json({ error: "AI finding not found" });
      return;
    }
    res.json({ success: true, finding });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to fetch AI finding" });
  }
});

// D3 (Read-Only Evidence Traceability) — AI Finding -> Evidence -> underlying
// source record, live-resolved, read-only. Same permission as every other
// AI Findings route above; see aiEvidenceResolver.ts's own header for why
// that gate is already at least as strict as this admin surface's existing
// precedent for the same underlying tables. Pure GET: resolveEvidenceForDisplay()
// performs only .select() calls, never able to alter the ledger, Trust
// Engine, fraud/AML records, security events, or any other source record.
router.get("/ai-findings/:findingId/evidence", async (req, res) => {
  if (!hasPermission(req.adminRole, "review_ai_findings")) {
    res.status(403).json({ error: "Missing permission: review_ai_findings" });
    return;
  }

  try {
    const finding = await getFindingById(req.params.findingId);
    if (!finding) {
      res.status(404).json({ error: "AI finding not found" });
      return;
    }
    const evidence = await resolveEvidenceForDisplay(finding.evidence);
    res.json({ success: true, findingId: finding.id, evidence });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to resolve AI finding evidence" });
  }
});

router.post("/ai-findings/:findingId/acknowledge", async (req, res) => {
  if (!hasPermission(req.adminRole, "review_ai_findings")) {
    res.status(403).json({ error: "Missing permission: review_ai_findings" });
    return;
  }
  const ok = await acknowledgeFinding(req.params.findingId, req.userId!);
  if (!ok) { res.status(404).json({ error: "AI finding not found or update failed" }); return; }
  res.json({ success: true, message: "AI finding acknowledged." });
});

router.post("/ai-findings/:findingId/dismiss", async (req, res) => {
  if (!hasPermission(req.adminRole, "review_ai_findings")) {
    res.status(403).json({ error: "Missing permission: review_ai_findings" });
    return;
  }
  const { reason } = req.body as { reason: string };
  if (!reason) { res.status(400).json({ error: "reason is required" }); return; }
  const ok = await dismissFinding(req.params.findingId, req.userId!, reason);
  if (!ok) { res.status(404).json({ error: "AI finding not found or update failed" }); return; }
  res.json({ success: true, message: "AI finding dismissed." });
});

router.post("/ai-findings/:findingId/escalate", async (req, res) => {
  if (!hasPermission(req.adminRole, "review_ai_findings")) {
    res.status(403).json({ error: "Missing permission: review_ai_findings" });
    return;
  }
  const { reason } = req.body as { reason?: string };
  const ok = await escalateFinding(req.params.findingId, req.userId!, reason);
  if (!ok) { res.status(404).json({ error: "AI finding not found or update failed" }); return; }
  res.json({ success: true, message: "AI finding escalated." });
});

router.post("/ai-findings/:findingId/resolve", async (req, res) => {
  if (!hasPermission(req.adminRole, "review_ai_findings")) {
    res.status(403).json({ error: "Missing permission: review_ai_findings" });
    return;
  }
  const { notes } = req.body as { notes: string };
  if (!notes) { res.status(400).json({ error: "notes are required" }); return; }
  const ok = await resolveFinding(req.params.findingId, req.userId!, notes);
  if (!ok) { res.status(404).json({ error: "AI finding not found or update failed" }); return; }
  res.json({ success: true, message: "AI finding resolved." });
});

// ── COMPLIANCE GOVERNANCE ─────────────────────────────────────────────────────
// GET /admin/compliance/governance — regulation tracking + data retention
// policy, read-only. No enforcement action lives behind this endpoint by
// design (see the 20260719 migration comment) — retention actions require a
// human compliance decision, never an automated silent delete.
router.get("/compliance/governance", async (_req, res) => {
  try {
    const [{ data: tracking, error: trackingError }, { data: retention, error: retentionError }] = await Promise.all([
      supabase.from("compliance_tracking").select("*").order("regulation_type"),
      supabase.from("data_retention_policies").select("*").order("data_type"),
    ]);
    if (trackingError) throw trackingError;
    if (retentionError) throw retentionError;

    res.json({ success: true, complianceTracking: tracking ?? [], dataRetentionPolicies: retention ?? [] });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to fetch compliance governance data" });
  }
});

// ── FRAUD FLAG MANAGEMENT ─────────────────────────────────────────────────────
// GET  /admin/fraud/flags                  — active fraud flags
// POST /admin/fraud/flags/:flagId/resolve  — resolve a flag

router.get("/fraud/flags", async (req, res) => {
  const { status, severity } = req.query as Record<string, string | undefined>;
  try {
    let query = supabase
      .from("fraud_flags")
      .select("*")
      .order("severity", { ascending: false })
      .order("created_at", { ascending: false })
      .limit(100);

    if (status)   query = query.eq("status", status ?? "open");
    if (severity) query = query.gte("severity", parseInt(severity));

    const { data, error } = await query;
    if (error) throw error;

    res.json({ success: true, count: (data ?? []).length, flags: data ?? [] });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to fetch fraud flags" });
  }
});

router.post("/fraud/flags/:flagId/resolve", async (req, res) => {
  if (!hasPermission(req.adminRole, "resolve_fraud")) {
    res.status(403).json({ error: "Missing permission: resolve_fraud" });
    return;
  }

  const { flagId } = req.params;
  const { reason } = req.body as { reason: string };

  if (!reason) {
    res.status(400).json({ error: "Resolution reason is required" });
    return;
  }

  try {
    const { data: flag } = await supabase.from("fraud_flags").select("user_id, flag_type, status").eq("id", flagId).maybeSingle();
    if (!flag) {
      res.status(404).json({ error: "Fraud flag not found" });
      return;
    }

    await supabase.from("fraud_flags").update({ status: "resolved" }).eq("id", flagId);

    await logAdminAction({
      actorId: req.userId, actionType: "resolve_fraud_flag",
      targetEntityType: "fraud_flag", targetEntityId: flagId,
      beforeState: { status: flag.status },
      afterState:  { status: "resolved" },
      reason,
    });

    const resolvedEvent = await emitEvent({
      eventType: "fraud_flag_resolved",
      aggregateId: flag.user_id,
      aggregateType: "user",
      payload: {},
      initiatedBy: req.userId,
      source: "admin",
    });

    // Recovery signal — this endpoint previously called recomputeRiskProfile
    // nowhere unlike resolve_aml_case's equivalent (found during this
    // review), but the underlying decay-driven recompute wouldn't reflect a
    // human resolution anyway (same reasoning as AML's own compliance-
    // override note above) — a signal is the correct fix here, not a forced
    // risk_profiles write with no clear semantics for "resolved" across
    // fraud_flags' multiple-open-flags-per-user shape. See RECOMMENDATIONS.md.
    emitSignal({
      userId: flag.user_id, eventId: resolvedEvent.id, eventType: "fraud_flag_resolved", ruleId: RULES.ADMIN_FRAUD_FLAG_RESOLVED,
      signalCore: "recovery", rawSignal: 0.15, signalDirection: "positive", intentClass: "neutral", productType: "daily_utilities",
    }).catch(err => console.error("[SIGNAL] fraud_flag_resolved failed:", (err as Error).message));

    res.json({ success: true, message: "Fraud flag resolved." });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Resolve failed" });
  }
});

// ── DISPUTES ───────────────────────────────────────────────────────────────────
// GET  /admin/disputes                    — list + filter disputes
// POST /admin/disputes                    — open a dispute case (OPEN)
// POST /admin/disputes/:disputeId/assign  — assign to an investigator (ASSIGN)
// POST /admin/disputes/:disputeId/resolve — record a resolution (RESOLVE)
// POST /admin/disputes/:disputeId/close   — close a resolved case (CLOSE)
//
// disputes/dispute_actions existed live with zero code anywhere referencing
// them, found during the Layer 16 review. An internal case tracker for a
// complaint received through any channel (in person, phone, a support
// ticket) that needs its own investigation trail distinct from the money
// itself — the existing chargeback_cases (support.ts) already handles the
// narrower "money in dispute" case; this is the broader, general-purpose
// version tied to a user/transaction/group. Deliberately admin-only, not a
// second user-facing complaint-filing flow competing with support.ts's real
// ticket system — see docs/RECOMMENDATIONS.md if a user-facing "file a
// dispute" flow is wanted later, that's a product decision, not this fix.
// Mirrors the aml_cases assign/resolve pattern already proven in this file.

router.get("/disputes", async (req, res) => {
  const { status, priority } = req.query as Record<string, string | undefined>;
  try {
    let query = supabase
      .from("disputes")
      .select("*")
      .eq("org_id", ORG_ID)
      .order("created_at", { ascending: true });

    if (status)   query = query.eq("status", status);
    if (priority) query = query.eq("priority", priority);

    const { data, error } = await query;
    if (error) throw error;

    res.json({ success: true, count: (data ?? []).length, disputes: data ?? [] });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to fetch disputes" });
  }
});

router.get("/disputes/:disputeId", async (req, res) => {
  try {
    const [disputeRes, actionsRes] = await Promise.all([
      supabase.from("disputes").select("*").eq("id", req.params.disputeId).maybeSingle(),
      supabase.from("dispute_actions").select("*").eq("dispute_id", req.params.disputeId).order("created_at", { ascending: true }),
    ]);
    if (!disputeRes.data) {
      res.status(404).json({ error: "Dispute not found" });
      return;
    }
    res.json({ success: true, dispute: disputeRes.data, actions: actionsRes.data ?? [] });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to fetch dispute" });
  }
});

router.post("/disputes", async (req, res) => {
  if (!hasPermission(req.adminRole, "manage_disputes")) {
    res.status(403).json({ error: "Missing permission: manage_disputes" });
    return;
  }

  const { userId, transactionId, groupId, description, priority } = req.body as {
    userId?: string; transactionId?: string; groupId?: string; description?: string; priority?: string;
  };

  if (!userId || !description) {
    res.status(400).json({ error: "userId and description are required" });
    return;
  }

  try {
    const { data: dispute, error } = await supabase
      .from("disputes")
      .insert({
        org_id: ORG_ID, user_id: userId, transaction_id: transactionId ?? null,
        group_id: groupId ?? null, status: "open", priority: priority ?? "medium", description,
      })
      .select("id")
      .single();
    if (error) throw error;

    await supabase.from("dispute_actions").insert({
      org_id: ORG_ID, dispute_id: dispute.id, action_type: "OPEN", actor_id: req.userId, notes: description,
    });

    await logAdminAction({
      actorId: req.userId, actionType: "open_dispute",
      targetEntityType: "dispute", targetEntityId: dispute.id,
      afterState: { status: "open", userId, transactionId, groupId },
      reason: description,
    });

    res.status(201).json({ success: true, disputeId: dispute.id });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to open dispute" });
  }
});

router.post("/disputes/:disputeId/assign", async (req, res) => {
  if (!hasPermission(req.adminRole, "manage_disputes")) {
    res.status(403).json({ error: "Missing permission: manage_disputes" });
    return;
  }

  const { disputeId } = req.params;
  const { assignTo } = req.body as { assignTo?: string };
  if (!assignTo) {
    res.status(400).json({ error: "assignTo (userId) is required" });
    return;
  }

  try {
    const { data: dispute } = await supabase.from("disputes").select("status").eq("id", disputeId).maybeSingle();
    if (!dispute) {
      res.status(404).json({ error: "Dispute not found" });
      return;
    }

    await Promise.all([
      supabase.from("disputes").update({ status: "assigned", assigned_to: assignTo, updated_at: new Date().toISOString() }).eq("id", disputeId),
      supabase.from("dispute_actions").insert({ org_id: ORG_ID, dispute_id: disputeId, action_type: "ASSIGN", actor_id: req.userId, notes: `Assigned to ${assignTo}` }),
    ]);

    await logAdminAction({
      actorId: req.userId, actionType: "assign_dispute",
      targetEntityType: "dispute", targetEntityId: disputeId,
      beforeState: { status: dispute.status }, afterState: { status: "assigned", assigned_to: assignTo },
    });

    res.json({ success: true, message: `Dispute assigned to ${assignTo}` });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to assign dispute" });
  }
});

router.post("/disputes/:disputeId/resolve", async (req, res) => {
  if (!hasPermission(req.adminRole, "manage_disputes")) {
    res.status(403).json({ error: "Missing permission: manage_disputes" });
    return;
  }

  const { disputeId } = req.params;
  const { resolution } = req.body as { resolution?: string };
  if (!resolution) {
    res.status(400).json({ error: "resolution is required" });
    return;
  }

  try {
    const { data: dispute } = await supabase.from("disputes").select("status").eq("id", disputeId).maybeSingle();
    if (!dispute) {
      res.status(404).json({ error: "Dispute not found" });
      return;
    }

    await Promise.all([
      supabase.from("disputes").update({ status: "resolved", resolution, updated_at: new Date().toISOString() }).eq("id", disputeId),
      supabase.from("dispute_actions").insert({ org_id: ORG_ID, dispute_id: disputeId, action_type: "RESOLVE", actor_id: req.userId, notes: resolution }),
    ]);

    await logAdminAction({
      actorId: req.userId, actionType: "resolve_dispute",
      targetEntityType: "dispute", targetEntityId: disputeId,
      beforeState: { status: dispute.status }, afterState: { status: "resolved", resolution },
      reason: resolution,
    });

    const { data: fullDispute } = await supabase.from("disputes").select("user_id").eq("id", disputeId).maybeSingle();
    if (fullDispute?.user_id) {
      const resolvedEvent = await emitEvent({
        eventType: "dispute_resolved",
        aggregateId: fullDispute.user_id,
        aggregateType: "user",
        payload: { disputeId, resolution },
        initiatedBy: req.userId,
        source: "admin",
      });
      emitSignal({
        userId: fullDispute.user_id, eventId: resolvedEvent.id, eventType: "dispute_resolved", ruleId: RULES.ADMIN_DISPUTE_RESOLVED,
        signalCore: "recovery", rawSignal: 0.1, signalDirection: "positive", intentClass: "neutral", productType: "daily_utilities",
      }).catch(err => console.error("[SIGNAL] dispute_resolved failed:", (err as Error).message));
    }

    res.json({ success: true, message: "Dispute resolved." });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to resolve dispute" });
  }
});

router.post("/disputes/:disputeId/close", async (req, res) => {
  if (!hasPermission(req.adminRole, "manage_disputes")) {
    res.status(403).json({ error: "Missing permission: manage_disputes" });
    return;
  }

  const { disputeId } = req.params;
  try {
    const { data: dispute } = await supabase.from("disputes").select("status").eq("id", disputeId).maybeSingle();
    if (!dispute) {
      res.status(404).json({ error: "Dispute not found" });
      return;
    }
    if (dispute.status !== "resolved") {
      res.status(400).json({ error: "Only a resolved dispute can be closed" });
      return;
    }

    await Promise.all([
      supabase.from("disputes").update({ status: "closed", updated_at: new Date().toISOString() }).eq("id", disputeId),
      supabase.from("dispute_actions").insert({ org_id: ORG_ID, dispute_id: disputeId, action_type: "CLOSE", actor_id: req.userId, notes: null }),
    ]);

    await logAdminAction({
      actorId: req.userId, actionType: "close_dispute",
      targetEntityType: "dispute", targetEntityId: disputeId,
      beforeState: { status: "resolved" }, afterState: { status: "closed" },
    });

    res.json({ success: true, message: "Dispute closed." });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to close dispute" });
  }
});

// ── RISK FLAGS (manual, admin-initiated) ──────────────────────────────────────
// GET  /admin/risk-flags                — list + filter manual risk flags
// POST /admin/risk-flags                — flag any entity (user/transaction/group)
// POST /admin/risk-flags/:flagId/resolve — resolve a flag
//
// risk_flags existed live with zero code anywhere referencing it, found
// during the Layer 16 review. Deliberately distinct from the automated
// fraud_flags pipeline (Layer 7, frozen — fraud.ts's own detection rules
// write there): this is the "an ops person noticed something and wants to
// flag it for review" capability, for entity types fraud_flags doesn't cover
// (a whole transaction or group, not just a user).

router.get("/risk-flags", async (req, res) => {
  const { entityType, status } = req.query as Record<string, string | undefined>;
  try {
    let query = supabase
      .from("risk_flags")
      .select("*")
      .eq("org_id", ORG_ID)
      .order("created_at", { ascending: false });

    if (entityType) query = query.eq("entity_type", entityType);
    if (status)      query = query.eq("status", status);

    const { data, error } = await query;
    if (error) throw error;

    res.json({ success: true, count: (data ?? []).length, flags: data ?? [] });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to fetch risk flags" });
  }
});

router.post("/risk-flags", async (req, res) => {
  if (!hasPermission(req.adminRole, "manage_risk_flags")) {
    res.status(403).json({ error: "Missing permission: manage_risk_flags" });
    return;
  }

  const { entityType, entityId, riskType, riskScore, notes } = req.body as {
    entityType?: string; entityId?: string; riskType?: string; riskScore?: number; notes?: string;
  };

  if (!entityType || !entityId || !riskType) {
    res.status(400).json({ error: "entityType, entityId, and riskType are required" });
    return;
  }
  if (!["user", "transaction", "group"].includes(entityType)) {
    res.status(400).json({ error: "entityType must be user, transaction, or group" });
    return;
  }

  try {
    const { data: flag, error } = await supabase
      .from("risk_flags")
      .insert({
        org_id: ORG_ID, entity_type: entityType, entity_id: entityId, risk_type: riskType,
        risk_score: riskScore ?? null, status: "open",
        metadata: { flagged_by: req.userId, notes: notes ?? null },
      })
      .select("id")
      .single();
    if (error) throw error;

    await logAdminAction({
      actorId: req.userId, actionType: "create_risk_flag",
      targetEntityType: entityType, targetEntityId: entityId,
      afterState: { risk_type: riskType, risk_score: riskScore, status: "open" },
      reason: notes,
    });

    // Only entityType='user' maps directly to a signal subject. transaction/
    // group flags would need an extra lookup (initiated_by, or every member)
    // to find an affected user — deliberately not built this pass, see
    // docs/RECOMMENDATIONS.md.
    if (entityType === "user") {
      const flaggedEvent = await emitEvent({
        eventType: "risk_flag_created",
        aggregateId: entityId,
        aggregateType: "user",
        payload: { riskType, riskScore },
        initiatedBy: req.userId,
        source: "admin",
      });
      // FD-02: creating a risk flag. The security event, the audit row and the flag/freeze record are unchanged; NO behavioural signal is emitted from them. A freeze or an open
      // flag is an administrative protection of unestablished cause, so it is not negative personal behaviour. Negative behaviour follows only a member-responsibility
      // finding confirmed by a second authorised person (lib/attributionAuthority.ts, subject_type account_freeze / risk_flag). The earlier paired positive on
      // unfreeze/resolution is removed with it so clearing a freeze or flag cannot raise a score that was never lowered.
    }

    res.status(201).json({ success: true, flagId: flag.id });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to create risk flag" });
  }
});

router.post("/risk-flags/:flagId/resolve", async (req, res) => {
  if (!hasPermission(req.adminRole, "manage_risk_flags")) {
    res.status(403).json({ error: "Missing permission: manage_risk_flags" });
    return;
  }

  const { flagId } = req.params;
  const { reason } = req.body as { reason?: string };
  if (!reason) {
    res.status(400).json({ error: "reason is required" });
    return;
  }

  try {
    const { data: flag } = await supabase.from("risk_flags").select("entity_type, entity_id, status").eq("id", flagId).maybeSingle();
    if (!flag) {
      res.status(404).json({ error: "Risk flag not found" });
      return;
    }

    await supabase.from("risk_flags").update({ status: "resolved" }).eq("id", flagId);

    await logAdminAction({
      actorId: req.userId, actionType: "resolve_risk_flag",
      targetEntityType: flag.entity_type, targetEntityId: flag.entity_id,
      beforeState: { status: flag.status }, afterState: { status: "resolved" },
      reason,
    });

    if (flag.entity_type === "user") {
      const resolvedEvent = await emitEvent({
        eventType: "risk_flag_resolved",
        aggregateId: flag.entity_id,
        aggregateType: "user",
        payload: {},
        initiatedBy: req.userId,
        source: "admin",
      });
      // FD-02: resolving a risk flag. The security event, the audit row and the flag/freeze record are unchanged; NO behavioural signal is emitted from them. A freeze or an open
      // flag is an administrative protection of unestablished cause, so it is not negative personal behaviour. Negative behaviour follows only a member-responsibility
      // finding confirmed by a second authorised person (lib/attributionAuthority.ts, subject_type account_freeze / risk_flag). The earlier paired positive on
      // unfreeze/resolution is removed with it so clearing a freeze or flag cannot raise a score that was never lowered.
    }

    res.json({ success: true, message: "Risk flag resolved." });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Resolve failed" });
  }
});

// ── ADMIN ROLE MANAGEMENT ─────────────────────────────────────────────────────
// GET  /admin/roles            — list all admin roles
// POST /admin/roles            — create a new admin role
// POST /admin/grant            — grant admin access to a user
// POST /admin/revoke/:adminId  — revoke admin access

router.get("/roles", async (_req, res) => {
  try {
    const { data, error } = await supabase
      .from("admin_roles")
      .select("id, name, permissions, created_at")
      .eq("org_id", ORG_ID)
      .order("name");

    if (error) throw error;
    res.json({ success: true, roles: data ?? [] });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to fetch roles" });
  }
});

router.post("/roles", async (req, res) => {
  // Found live during the Layer 16 review: this endpoint (and /grant, /revoke
  // below) had no permission gate at all — any active admin, regardless of
  // their own role, could create a role with { "*": true } and grant it to
  // themselves. A real privilege-escalation path. Only one role
  // ("Superadmin", { "*": true }) exists in this DB today so nothing has
  // exploited it yet, but the schema's own 4-role design makes this a live
  // hole the moment a lower-tier role is actually assigned to someone.
  if (!hasPermission(req.adminRole, "manage_admins")) {
    res.status(403).json({ error: "Missing permission: manage_admins" });
    return;
  }

  const { name, permissions } = req.body as { name: string; permissions: Record<string, boolean> };
  if (!name) {
    res.status(400).json({ error: "Role name is required" });
    return;
  }
  // Funding approval permissions can never be granted through the API (a database administrator does it directly). Refused here, BEFORE any database call; the database trigger is the authority behind this.
  { const refusal = refuseProtectedPermissionGrant(permissions); if (refusal) { res.status(403).json({ error: refusal, code: "PROTECTED_FUNDING_PERMISSION" }); return; } }

  try {
    const { data, error } = await supabase
      .from("admin_roles")
      .insert({ org_id: ORG_ID, name, permissions: permissions ?? {} })
      .select("id, name, permissions")
      .single();

    if (error) throw error;

    await logAdminAction({
      actorId: req.userId, actionType: "create_admin_role",
      targetEntityType: "admin_role", targetEntityId: data.id,
      afterState: { name, permissions },
    });

    res.status(201).json({ success: true, role: data });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to create role" });
  }
});

router.post("/grant", async (req, res) => {
  if (!hasPermission(req.adminRole, "manage_admins")) {
    res.status(403).json({ error: "Missing permission: manage_admins" });
    return;
  }

  const { userId, roleId } = req.body as { userId: string; roleId: string };
  if (!userId || !roleId) {
    res.status(400).json({ error: "userId and roleId are required" });
    return;
  }
  { const { data: target } = await supabase.from("admin_roles").select("permissions").eq("id", roleId).maybeSingle();
    // reading the target role is the only database call made before the refusal; nothing is written. Assigning anyone to a role that carries a funding approval key is a database-administrator action.
    const refusal = refuseProtectedRoleAssignment((target as { permissions?: Record<string, unknown> } | null)?.permissions); if (refusal) { res.status(403).json({ error: refusal, code: "PROTECTED_FUNDING_PERMISSION" }); return; } }

  try {
    // Staff identity stays separate from customer identity (same rule as invitation acceptance): an account with a wallet or a customer profile cannot be made staff.
    const [{ data: wallet }, { data: profile }] = await Promise.all([supabase.from("accounts").select("id").eq("owner_id", userId).eq("owner_type", "user").limit(1), supabase.from("profiles").select("user_id").eq("user_id", userId).limit(1)]);
    if ((wallet ?? []).length > 0 || (profile ?? []).length > 0) { res.status(403).json({ error: "That account is a customer account. Staff need their own separate account (use an invitation).", code: "customer_identity" }); return; }
    const { data, error } = await supabase
      .from("admin_users")
      .upsert({ user_id: userId, role_id: roleId, org_id: ORG_ID, is_active: true }, { onConflict: "user_id" })
      .select("id")
      .single();

    if (error) throw error;

    await logAdminAction({
      actorId: req.userId, actionType: "grant_admin",
      targetEntityType: "user", targetEntityId: userId,
      afterState: { role_id: roleId, is_active: true },
    });

    res.status(201).json({ success: true, adminUserId: data.id, message: `Admin access granted to user ${userId}` });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Grant failed" });
  }
});

router.post("/revoke/:adminUserId", async (req, res) => {
  if (!hasPermission(req.adminRole, "manage_admins")) {
    res.status(403).json({ error: "Missing permission: manage_admins" });
    return;
  }

  const { adminUserId } = req.params;
  const { reason } = req.body as { reason?: string };

  try {
    const { data: adminUser } = await supabase.from("admin_users").select("user_id, is_active").eq("id", adminUserId).maybeSingle();
    if (!adminUser) {
      res.status(404).json({ error: "Admin user not found" });
      return;
    }
    // Self-revocation guard: without this, an admin who fat-fingers their own
    // adminUserId (or a compromised session) can lock themselves out with no
    // recovery path other than direct DB access. Someone else with
    // manage_admins must revoke you.
    if (adminUser.user_id === req.userId) {
      res.status(400).json({ error: "Cannot revoke your own admin access — ask another admin with manage_admins permission." });
      return;
    }

    await supabase.from("admin_users").update({ is_active: false }).eq("id", adminUserId);

    await logAdminAction({
      actorId: req.userId, actionType: "revoke_admin",
      targetEntityType: "user", targetEntityId: adminUser.user_id,
      beforeState: { is_active: true }, afterState: { is_active: false },
      reason,
    });

    res.json({ success: true, message: "Admin access revoked." });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Revoke failed" });
  }
});

// ── AUDIT TRAIL ───────────────────────────────────────────────────────────────
// GET /admin/audit — recent admin actions with optional filters

router.get("/audit", async (req, res) => {
  // The audit trail holds reasons and before/after states for every sensitive
  // action, including AML and STR work, so reading it is restricted (tipping-off
  // protection). Same key as the existing /security/admin-actions reader.
  if (!hasPermission(req.adminRole, "log_actions")) {
    res.status(403).json({ error: "Missing permission: log_actions" });
    return;
  }
  const { actor, entity_type, action, page: rawPage, limit: rawLimit } = req.query as Record<string, string | undefined>;
  const page   = Math.max(1, parseInt(rawPage  ?? "1") || 1);
  const limit  = Math.min(200, parseInt(rawLimit ?? "50") || 50);
  const offset = (page - 1) * limit;

  try {
    let query = supabase
      .from("admin_actions")
      .select("*", { count: "exact" })
      .eq("org_id", ORG_ID)
      .order("created_at", { ascending: false })
      .range(offset, offset + limit - 1);

    if (actor)       query = query.eq("actor_id", actor);
    if (entity_type) query = query.eq("target_entity_type", entity_type);
    if (action)      query = query.eq("action_type", action);

    const { data, count, error } = await query;
    if (error) throw error;

    res.json({ success: true, actions: data ?? [], total: count ?? 0, page, limit });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to fetch audit trail" });
  }
});

// GET /admin/audit/system — raw system-level audit_logs (all entity actions)
router.get("/audit/system", async (req, res) => {
  // The audit trail holds reasons and before/after states for every sensitive
  // action, including AML and STR work, so reading it is restricted (tipping-off
  // protection). Same key as the existing /security/admin-actions reader.
  if (!hasPermission(req.adminRole, "log_actions")) {
    res.status(403).json({ error: "Missing permission: log_actions" });
    return;
  }
  const { entity_type, entity_id, user_id, page: rawPage, limit: rawLimit } = req.query as Record<string, string | undefined>;
  const page   = Math.max(1, parseInt(rawPage  ?? "1") || 1);
  const limit  = Math.min(200, parseInt(rawLimit ?? "50") || 50);
  const offset = (page - 1) * limit;

  try {
    let query = supabase
      .from("audit_logs")
      .select("*", { count: "exact" })
      .order("created_at", { ascending: false })
      .range(offset, offset + limit - 1);

    // provider_call rows are per-call telemetry (payments/instrument.ts), not audit
    // events; they would bury the real entries, so they are left out here.
    query = query.neq("action", "provider_call");
    if (entity_type) query = query.eq("entity_type", entity_type);
    if (entity_id)   query = query.eq("entity_id", entity_id);
    if (user_id)     query = query.eq("user_id", user_id);

    const { data, count, error } = await query;
    if (error) throw error;

    res.json({ success: true, logs: data ?? [], total: count ?? 0, page, limit });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to fetch system audit logs" });
  }
});

// ── PLATFORM BROADCASTS ────────────────────────────────────────────────────────
// POST /admin/broadcasts — Notification Roadmap Phase 2.3: RT-02 (proactive
// incident/outage notice), RL-10 (new feature announcement), RL-11
// (policy/terms update notice). Sends a real notification to every active
// user; gated by manage_broadcasts.
router.post("/broadcasts", async (req, res) => {
  if (!hasPermission(req.adminRole, "manage_broadcasts")) {
    return res.status(403).json({ error: "Insufficient permissions" });
  }

  const { broadcast_type, feature } = req.body as { broadcast_type?: string; feature?: string };
  const validTypes = ["incident", "feature_announcement", "policy_update"];
  if (!broadcast_type || !validTypes.includes(broadcast_type)) {
    return res.status(400).json({ error: `broadcast_type must be one of: ${validTypes.join(", ")}` });
  }
  if ((broadcast_type === "incident" || broadcast_type === "feature_announcement") && !feature) {
    return res.status(400).json({ error: "feature is required for this broadcast_type" });
  }

  try {
    const { recipientCount } = await sendPlatformBroadcast({ broadcastType: broadcast_type as BroadcastType, feature });

    await logAdminAction({
      actorId:          req.userId,
      actionType:       "platform_broadcast_sent",
      targetEntityType: "system",
      afterState:       { broadcastType: broadcast_type, feature: feature ?? null, recipientCount },
    });

    res.json({ success: true, recipientCount });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to send broadcast" });
  }
});

// ── Failure attribution (FD-06 maker-checker) ────────────────────────────────
// Recording a suspected cause, confirming a MEMBER-responsibility finding, and resolving a conflict are three separate permissions (record_failure_cause,
// confirm_failure_attribution, resolve_attribution_conflict); none is held by any role by default. The rules live in lib/attributionAuthority.ts; these routes only
// translate HTTP. The table is created by an UNAPPLIED migration, so until it is applied these routes answer with its error rather than guessing.
const ATTRIBUTION_SUBJECTS = ["transaction", "risk_flag", "account_freeze"] as const;
const subjectOf = (v: unknown) => (ATTRIBUTION_SUBJECTS as readonly string[]).includes(String(v)) ? (String(v) as (typeof ATTRIBUTION_SUBJECTS)[number]) : "transaction";
async function attributionMemberId(subjectType: string, subjectId: string): Promise<string | undefined> {
  if (subjectType === "account_freeze") return subjectId;
  if (subjectType === "risk_flag") { const { data } = await supabase.from("risk_flags").select("entity_id, entity_type").eq("id", subjectId).maybeSingle(); return data?.entity_type === "user" ? data.entity_id : undefined; }
  const { data } = await supabase.from("transactions").select("initiated_by").eq("id", subjectId).maybeSingle(); return data?.initiated_by ?? undefined;
}

// GET /admin/failure-attributions/:subjectId?subjectType= - the rows (full history) and what currently takes effect.
router.get("/failure-attributions/:subjectId", async (req, res) => {
  try {
    const rows = await loadFailureAttributions(String(req.params.subjectId), subjectOf(req.query.subjectType));
    // Stage 3B F: `effective` is what was decided (unchanged); `afterCorrections` is what counts now. Both are returned so the original stays reproducible.
    const corrections = await loadCorrections(rows.map(r => r.id).filter((x): x is number => x != null));
    res.json({ success: true, effective: deriveAttribution(rows), history: rows, corrections, afterCorrections: effectiveAttribution(rows, corrections) });
  } catch (err: unknown) { res.status(500).json({ error: err instanceof Error ? err.message : "Failed to load attributions" }); }
});

// POST /admin/failure-attributions - { subjectId, subjectType?, cause, basis, evidence }
router.post("/failure-attributions", async (req, res) => {
  const b = req.body as { subjectId?: string; subjectType?: string; cause?: FailureCause; basis?: string; evidence?: Record<string, unknown> };
  if (!b.subjectId || !b.cause || !b.basis) { res.status(400).json({ error: "subjectId, cause and basis are required" }); return; }
  try {
    const r = await recordStep({ role: req.adminRole, actorId: req.userId!, subjectId: b.subjectId, subjectType: subjectOf(b.subjectType), cause: b.cause, basis: b.basis, evidence: b.evidence });
    if (!r.ok) { res.status(r.status).json({ error: r.error }); return; }
    res.status(201).json({ success: true, ...r.data });
  } catch (err: unknown) { res.status(500).json({ error: err instanceof Error ? err.message : "Failed to record the attribution" }); }
});

// POST /admin/failure-attributions/:recordId/confirm - { subjectId, subjectType?, evidence }  (a member finding, by someone other than its recorder)
router.post("/failure-attributions/:recordId/confirm", async (req, res) => {
  const b = req.body as { subjectId?: string; subjectType?: string; evidence?: Record<string, unknown> };
  const recordId = Number(req.params.recordId);
  if (!b.subjectId || !Number.isInteger(recordId) || !b.evidence) { res.status(400).json({ error: "subjectId, a numeric record id and evidence are required" }); return; }
  try {
    const st = subjectOf(b.subjectType);
    const r = await confirmStep({ role: req.adminRole, actorId: req.userId!, recordId, subjectId: b.subjectId, subjectType: st, evidence: b.evidence, userIdForSignal: await attributionMemberId(st, b.subjectId) });
    if (!r.ok) { res.status(r.status).json({ error: r.error }); return; }
    res.json({ success: true, ...r.data });
  } catch (err: unknown) { res.status(500).json({ error: err instanceof Error ? err.message : "Failed to confirm" }); }
});

// POST /admin/failure-attributions/resolve - { subjectId, subjectType?, cause, reason, evidence }  (senior review of a conflict)
router.post("/failure-attributions/resolve", async (req, res) => {
  const b = req.body as { subjectId?: string; subjectType?: string; cause?: FailureCause; reason?: string; evidence?: Record<string, unknown>; basisId?: number };
  if (!b.subjectId || !b.cause || !b.reason || !b.evidence) { res.status(400).json({ error: "subjectId, cause, reason and evidence are required" }); return; }
  try {
    const st = subjectOf(b.subjectType);
    const r = await resolveStep({ role: req.adminRole, actorId: req.userId!, subjectId: b.subjectId, subjectType: st, cause: b.cause, reason: b.reason, evidence: b.evidence, basisId: Number.isInteger(b.basisId) ? b.basisId : undefined, userIdForSignal: await attributionMemberId(st, b.subjectId) });
    if (!r.ok) { res.status(r.status).json({ error: r.error }); return; }
    res.json({ success: true, ...r.data });
  } catch (err: unknown) { res.status(500).json({ error: err instanceof Error ? err.message : "Failed to resolve" }); }
});

// POST /admin/failure-attributions/:attributionId/correct - { subjectId, subjectType?, kind: "withdrawn"|"corrected", newCause?, reason, evidence?, signalRef?, supersedesId? }
// Withdraws or corrects a CONFIRMED member finding that was overturned. Needs the EXPLICIT key correct_failure_attribution (a wildcard role does not satisfy it). Append-only; the original finding
// and its signal are untouched; a repeated or concurrent request is a replay, not a second record. (Table created by 20261104100000_failure_attribution_corrections.sql.)
router.post("/failure-attributions/:attributionId/correct", async (req, res) => {
  const b = req.body as { subjectId?: string; subjectType?: string; kind?: string; newCause?: FailureCause; reason?: string; evidence?: Record<string, unknown>; signalRef?: string; supersedesId?: number };
  const attributionId = Number(req.params.attributionId);
  if (!b.subjectId || !Number.isInteger(attributionId) || (b.kind !== "withdrawn" && b.kind !== "corrected") || !b.reason) { res.status(400).json({ error: "subjectId, a numeric attribution id, kind (withdrawn|corrected) and reason are required" }); return; }
  try {
    const r = await correctStep({ role: req.adminRole, actorId: req.userId!, subjectId: b.subjectId, subjectType: subjectOf(b.subjectType), attributionId, kind: b.kind, newCause: b.newCause, reason: b.reason, evidence: b.evidence, signalRef: b.signalRef, supersedesId: b.supersedesId });
    if (!r.ok) { res.status(r.status).json({ error: r.error }); return; }
    res.status(r.data.replay ? 200 : 201).json({ success: true, ...r.data });
  } catch (err: unknown) { res.status(500).json({ error: err instanceof Error ? err.message : "Failed to record the correction" }); }
});
// ── Intelligence readiness (Stage 3B): what each of the six consumers still needs, and what was last recorded ─────────────────────────────────────────────────────────────────────────────────────────────────────────
// GET is read-only (any active admin, like the other read routes): it evaluates readiness NOW, per consumer, and shows the last recorded activation decision and the state of each manual switch. It writes nothing and changes
// no switch. POST /evaluate needs manage_system and runs the same evaluation; it records a transition ONLY if INTELLIGENCE_AUTO_ACTIVATION is on (otherwise it reports "report_only").
router.get("/intelligence/readiness", async (_req, res) => {
  try {
    const facts = await loadReadinessFacts();
    const consumers = await Promise.all(RESOLVER_CONSUMERS.map(async c => {
      const r = evaluateReadiness(c, facts); let recorded: unknown = null; let recordedError: string | null = null;
      try { const row = await currentActivation(c); recorded = row ? { id: row.id, decision: row.decision, reason: row.reason, decidedAt: row.decided_at } : null; } catch (e) { recordedError = (e as Error).message; }   // the idempotency key is internal and not returned
      return { consumer: c, ready: r.ready, conditions: r.conditions, qualifying: r.qualifying, evidencePeriod: r.evidencePeriod, lastRecorded: recorded, lastRecordedError: recordedError, manualSwitch: process.env[RESOLVER_SWITCH_ENV[c]] ?? "unset" };
    }));
    res.json({ success: true, version: ACTIVATION_VERSION, asOf: facts.asOf, mechanismEnabled: isActivationMechanismEnabled(), readable: facts.readable, datedEvents: facts.datedEvents, baselineEvents: facts.baselineEvents, consumers,
      note: "Readiness is evidence-gated per consumer. Registration counts and elapsed time are never inputs. Nothing here switches anything on." });
  } catch (err: unknown) { res.status(500).json({ error: err instanceof Error ? err.message : "Failed to evaluate readiness" }); }
});

router.post("/intelligence/readiness/evaluate", async (req, res) => {
  if (!hasPermission(req.adminRole, "manage_system")) { res.status(403).json({ error: "Missing permission: manage_system" }); return; }
  try {
    const out = await evaluateAll();
    await logAdminAction({ actorId: req.userId!, actionType: "intelligence_readiness_evaluated", targetEntityType: "intelligence_activation", reason: "readiness evaluation",   // no targetEntityId: admin_actions.target_entity_id is a uuid and there is no single entity
       metadata: { mechanismEnabled: isActivationMechanismEnabled(), outcomes: out.results.map(r => ({ consumer: r.consumer, ready: r.ready, applied: r.applied.outcome })) } });
    res.json({ success: true, mechanismEnabled: isActivationMechanismEnabled(), results: out.results.map(r => ({ consumer: r.consumer, ready: r.ready, conditions: r.conditions, applied: r.applied })) });
  } catch (err: unknown) { res.status(500).json({ error: err instanceof Error ? err.message : "Failed to evaluate readiness" }); }
});

export default router;
