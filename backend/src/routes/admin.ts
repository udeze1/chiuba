import { normalizeNigerianMobile } from "../lib/phone";
import { Router } from "express";
import { v4 as uuidv4 } from "uuid";
import suspenseRefundRoutes from "./adminSuspenseRefund";   // R-01 (Day 106): gated ENABLED path of the corrected suspense refund; does nothing unless SUSPENSE_EXTERNAL_REFUND_ENABLED=true
import frozenDebitRoutes from "./adminFrozenDebit";   // W7 (Day 82): frozen-debit authorisation workflow
import { supabase } from "../lib/supabase";
import { checkMismatchRelease } from "../lib/heldDepositReview";
import { creditAccount, transferBetweenAccounts, verifyLedgerChainIntegrity } from "../lib/ledger";
import { atomicKeys, postOperatingCreditResilient, AtomicPostingError } from "../lib/atomicPosting";
import { emitEvent } from "../lib/events";
import { emitSignal, RULES } from "../lib/signals";
import { hasPermission } from "../lib/security";
import { tierAIntent, requestKeyPart } from "../middleware/auditIntent";
import { parseAccessReason, readPrivateFile, sendReleasedFile, maskDocumentNumber } from "../lib/sensitiveDocuments";
import { auditIntentFirst, auditCompletion, newAuditKey, auditBestEffort, auditAsync } from "../lib/auditReliable";
import { transitionAmlCase, amlTransitionHttp } from "../lib/amlCaseTransition";
import { recordSensitiveView, flagViewAudit, VIEW_REFUSED } from "../lib/viewAudit";
import { randomUUID } from "node:crypto";
import { recordStep, confirmStep, resolveStep } from "../lib/attributionAuthority";
import { correctStep, effectiveAttribution, loadCorrections } from "../lib/attributionCorrections";
import { loadReadinessFacts, evaluateReadiness, evaluateAll, currentActivation, isActivationMechanismEnabled, ACTIVATION_VERSION } from "../lib/intelligenceActivation";
import { RESOLVER_CONSUMERS, RESOLVER_SWITCH_ENV } from "../lib/obligationAssessment";
import { loadFailureAttributions, deriveAttribution, type FailureCause } from "../lib/failureAttribution";
import { sanitizeSearchTerm } from "../lib/opsSearch";
import { checkApproval, consumeApproval } from "../lib/adminApprovals";
import { healthBand, HEALTH_BAND_FLOORS, getGroupComposition, triggerGroupHealth } from "../lib/groupHealth";
import { removeDefaultingMember } from "../lib/groupMembership";
import { applyKycDecision } from "../lib/kycDecision";
import { getUserAccount, getGroupPoolAccount, getGroupEmergencyFundAccount, generateInviteCode, generateGroupAccountNumber } from "./groups";
import { getEmergencyFundDebtSummary } from "../lib/analytics";
import { MIN_GROUP_CONTRIBUTION, MIN_GROUP_MEMBERS, MAX_GROUP_MEMBERS } from "../config/groupSavingsConfig";
import { recomputeRiskProfile, hasRecordedSanctionsMatch } from "../lib/fraud";
import { writeAuditLog } from "../lib/compliance";
import { reverseFee } from "../lib/feeReversal";
import { listFeeRules, createFeeRule, setFeeRuleActive } from "../lib/fees";
import { listRiskPolicies, createRiskPolicy, setRiskPolicyActive } from "../lib/riskPolicy";
import { listReferralRewardPolicies, createReferralRewardPolicy, setReferralRewardPolicyActive, type ReferralRewardPolicyConfig } from "../lib/referralRewardPolicy";
import { releaseHeldWithdrawal, rejectHeldWithdrawal } from "../lib/withdrawalRelease";
import { cancelHeldUtilityPayment, resendCancellationNotice, listCancelledHoldsWithoutNotice } from "../lib/heldUtilityCancellation";
import { alertOpsAdmins } from "../lib/opsAlerts";
import { triggerLiquidityEvent, findReversibleFloatEvent } from "../lib/treasury";
import { ingestSystemEvent } from "../lib/systemIntelligence";
import { recordOutcome, type OperationType } from "../lib/outcomes";
import { sendPlatformBroadcast, type BroadcastType } from "../lib/broadcasts";
import { getSuspenseAccount, getChiubaOperatingAccount } from "../lib/platformAccounts";
import { findIdempotentReplay, insertIdempotentTransaction } from "../lib/idempotency";
import { refundMemberOnDissolution, type MemberRefund } from "../lib/adminGroupDissolution";
import { viewDecisionExplanation } from "../lib/decisionExplanations";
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
import { checkMembershipCap, checkLeadershipCap, isMembershipLimitError, isLeadershipLimitError, MEMBERSHIP_LIMIT_MEMBER, LEADERSHIP_LIMIT_SUCCESSOR } from "../lib/groupLimits";

import { adminOrigin, postingOriginMetadata } from "../lib/transactionOrigin";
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
// R-01 (Day 106): gated router for the corrected suspense refund, registered before any /suspense route; it calls next() unless SUSPENSE_EXTERNAL_REFUND_ENABLED is "true" (see routes/adminSuspenseRefund.ts).
router.use("/suspense", suspenseRefundRoutes);
const ORG_ID = process.env.CHIUBA_ORG_ID ?? "chiuba-main";

// Columns of profiles that GET /admin/users/:userId returns. Deliberately EXCLUDES date_of_birth, address, bvn_hash and nin_hash (sensitive identity; see the route). Exported so a test can assert the list.
export const ADMIN_USER_PROFILE_COLUMNS =
  "user_id, full_name, gender, profile_image_url, language, occupation, phone_number, kyc_tier, kyc_status, account_status, onboarding_completed, pin_set, wallet_id, referral_code, referred_by, is_test_origin, created_at, updated_at";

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
      // Administrator authority, Step 1 (Day 27): an explicit column list instead of select("*"). The general user view must not carry date of birth, residential address or the
      // BVN / NIN hashes. (view_sensitive_identity exists as a role-template key but nothing in the backend enforces it, so it is NOT used here; the fields are simply omitted.)
      supabase.from("profiles").select(ADMIN_USER_PROFILE_COLUMNS).eq("user_id", userId).maybeSingle(),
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

    const view = await recordSensitiveView({ actorId: req.userId, actionType: "view_customer_record", targetEntityType: "user", targetEntityId: userId });
    if (view === "lost") { res.status(503).json(VIEW_REFUSED); return; }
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
      ...flagViewAudit(view),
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

/** D1: the organisation of the ACTING administrator, read from the authoritative administrator record (not the CHIUBA_ORG_ID default, which is not a uuid). Throws when the actor is not an active administrator, so a freeze can never be recorded without one. */
async function actingAdminOrg(userId: string | undefined): Promise<string> {
  const { data, error } = await supabase.from("admin_users").select("org_id").eq("user_id", userId ?? "").eq("is_active", true).maybeSingle();
  if (error || !data?.org_id) throw new Error("The acting administrator's organisation could not be established");
  return String(data.org_id);
}

/** D1: database refusals of set_account_status as HTTP answers. CG050 invalid status, CG051 no customer account, CG052 closed is terminal, CG053 unchanged status; 22023 invalid input. null = not one of these (the caller treats it as a server error). */
export function mapAccountStatusError(e: { code?: string; message?: string } | null | undefined): { status: number; body: Record<string, unknown> } | null {
  switch (e?.code) {
    case "CG052": return { status: 409, body: { error: "A closed account is terminal and cannot be changed", code: "account_closed" } };
    case "CG053": return { status: 409, body: { error: "The account is already in that state", code: "unchanged_status" } };
    case "CG051": return { status: 404, body: { error: "User not found", code: "no_customer_account" } };
    case "CG050": case "22023": return { status: 400, body: { error: e?.message ?? "Invalid request", code: "invalid_request" } };
    default: return null;
  }
}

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
    // D1 (founder-approved, Day 83): accounts.account_status is the single source of truth. The route reads the ACCOUNT (never profiles.account_status) and changes status ONLY through set_account_status, one database transaction
    // (account row under its lock, administrator state, the audit row); profiles.account_status follows by trigger. The function writes the audit row, so this route does NOT write a second one. Closed is terminal (CG052); an unchanged status is refused (CG053).
    // DEPLOYMENT ORDER: needs migration 20261125120000 (M6a); it must be applied before this code runs against a database. No fallback to the old three-write path exists on purpose.
    const accountRes = await supabase.from("accounts").select("id, account_status").eq("owner_id", userId).eq("owner_type", "user").eq("account_type", "user_main").maybeSingle();
    if (accountRes.error) throw new Error(`Could not read the account: ${accountRes.error.message}`);
    if (!accountRes.data) { res.status(404).json({ error: "User not found" }); return; }
    if (accountRes.data.account_status === "closed") { res.status(409).json({ error: "A closed account is terminal and cannot be frozen", code: "account_closed" }); return; }
    if (accountRes.data.account_status === "frozen") { res.status(409).json({ error: "Account is already frozen", code: "already_frozen" }); return; }

    const setStatus = await (supabase as any).rpc("set_account_status", { p_user_id: userId, p_new_status: "frozen", p_actor: req.userId, p_reason: reason, p_org: await actingAdminOrg(req.userId) });   // eslint-disable-line @typescript-eslint/no-explicit-any
    if (setStatus.error) { const m = mapAccountStatusError(setStatus.error); if (m) { res.status(m.status).json(m.body); return; } throw new Error(`Freeze failed: ${setStatus.error.message}`); }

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

// Wave 8: freeze ONE account when the ordinary freeze cannot be recorded. Evidence and the freeze are one database transaction (supabase/proposed/emergency_account_freeze.sql, NOT yet applied); there is no emergency release.
router.post("/users/:userId/emergency-freeze", async (req, res) => {
  if (!hasPermission(req.adminRole, "freeze_user")) { res.status(403).json({ error: "Missing permission: freeze_user" }); return; }
  const { userId } = req.params;
  const { kind, reason, evidence } = (req.body ?? {}) as { kind?: unknown; reason?: unknown; evidence?: unknown };
  const text = (v: unknown): v is string => typeof v === "string" && v.trim().length >= 10;
  if ((kind !== "fraud" && kind !== "sanctions") || !text(reason) || !text(evidence)) { res.status(400).json({ error: "kind (fraud or sanctions), reason and evidence (10 characters or more) are required" }); return; }
  const { data, error } = await (supabase as any).rpc("emergency_freeze_account", { p_user_id: userId, p_kind: kind, p_actor: req.userId, p_reason: reason.trim(), p_evidence: evidence.trim() });   // eslint-disable-line @typescript-eslint/no-explicit-any
  if (error) {
    const missing = error.code === "PGRST202" || error.code === "42883";
    console.error("[EMERGENCY_FREEZE] failed:", error.message);
    const mapped = mapAccountStatusError(error);
    res.status(mapped?.status ?? (missing ? 503 : 500)).json({ frozen: false, error: `The account was NOT frozen. ${missing ? "The emergency freeze is not installed in this database." : "The freeze and its evidence could not be saved."} Use the ordinary freeze or escalate now.`, code: missing ? "emergency_freeze_not_installed" : "emergency_freeze_failed" });
    return;
  }
  const alert = await alertOpsAdmins("scheduled_job_failure_alert", { jobName: `emergency_freeze:${kind}`, errors: [`customer ${userId}`] }).catch(() => null);
  const alertAccepted = alert?.reachedAnyone === true;
  if (!alertAccepted) console.error("[EMERGENCY_FREEZE] account frozen but the alert reached NO operator", { userId });
  res.json({ success: true, frozen: true, freezeId: (data as { freeze_id?: string } | null)?.freeze_id ?? null, alertAccepted, warning: alertAccepted ? "The alert was accepted for delivery. Delivery is not proven: tell the responsible person directly." : "The account IS frozen, but no alert could be sent. Tell the responsible person directly now." });
});

// A recorded sanctions match or sanctions emergency freeze is never lifted here. Unknown = refuse.
async function sanctionsBlocksUnfreeze(userId: string): Promise<boolean> {
  if ((await hasRecordedSanctionsMatch(userId)) !== false) return true;
  const { data, error } = await (supabase as any).from("emergency_account_freezes").select("id").eq("user_id", userId).eq("kind", "sanctions").limit(1);   // eslint-disable-line @typescript-eslint/no-explicit-any
  if (error) return !["42P01", "PGRST205"].includes(error.code ?? "");        // table not installed: no such record can exist
  return !!data?.length;
}

router.post("/users/:userId/unfreeze", async (req, res) => {
  if (!hasPermission(req.adminRole, "freeze_user")) {
    res.status(403).json({ error: "Missing permission: freeze_user" });
    return;
  }

  const { userId } = req.params;
  const { reason } = req.body as { reason?: string };

  try {
    // D1: the ACCOUNT decides (not profiles.account_status); one database transaction through set_account_status; the function's own audit row is the only audit row. Needs migration 20261125120000 (M6a) first.
    const accountRes = await supabase.from("accounts").select("id, account_status").eq("owner_id", userId).eq("owner_type", "user").eq("account_type", "user_main").maybeSingle();
    if (accountRes.error) throw new Error(`Could not read the account: ${accountRes.error.message}`);
    if (!accountRes.data) { res.status(404).json({ error: "User not found" }); return; }
    if (accountRes.data.account_status === "closed") { res.status(409).json({ error: "A closed account is terminal and cannot be unfrozen", code: "account_closed" }); return; }
    if (accountRes.data.account_status !== "frozen") { res.status(409).json({ error: "Account is not frozen", code: "not_frozen" }); return; }
    if (await sanctionsBlocksUnfreeze(userId)) { res.status(409).json({ error: "This account cannot be unfrozen here: it has a sanctions match, or that could not be checked.", code: "sanctions_hold" }); return; }

    const setStatus = await (supabase as any).rpc("set_account_status", { p_user_id: userId, p_new_status: "active", p_actor: req.userId, p_reason: typeof reason === "string" && reason.trim() ? reason : "unfrozen", p_org: await actingAdminOrg(req.userId) });   // eslint-disable-line @typescript-eslint/no-explicit-any
    if (setStatus.error) { const m = mapAccountStatusError(setStatus.error); if (m) { res.status(m.status).json(m.body); return; } throw new Error(`Unfreeze failed: ${setStatus.error.message}`); }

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

router.post("/kyc/:kycUserId/approve", tierAIntent("kyc_approve", { targetType: "user" }), async (req, res) => {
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
  // Stage 3 (Batch 2, Decision 3): Tier 2 and Tier 3 approvals are DISABLED until independent two-person review exists. Refused here and, independently, inside apply_kyc_decision.
  if (newTier !== 1) {
    res.status(403).json({ error: "Tier 2 and Tier 3 approvals are not enabled. They need independent two-person review, which is not operating yet.", code: "TIER_NOT_ENABLED" });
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

    // Stage 3 (Batch 3, Decision 4): an ordinary approval never releases a sanctions hold. Refused here and, independently, inside apply_kyc_decision (after its row locks).
    if (existing.kyc_status === "sanctions_review") {
      res.status(409).json({ error: "This customer is under sanctions review. An ordinary approval cannot release the hold; a two-person release is required.", code: "SANCTIONS_HOLD_ACTIVE" });
      return;
    }

    // Stage 4 (KYC-04, D-K7): an approval is a decision on EVIDENCE: a verified BVN or NIN and a verified selfie must be on record, and the reviewer states the reason. (The database refuses a tier of
    // 1 or more without the same evidence, for every writer.)
    if (typeof notes !== "string" || notes.trim().length < 10) {
      res.status(400).json({ error: "A reason of at least 10 characters is required for an approval.", code: "REASON_REQUIRED" });
      return;
    }
    const { data: evidenceRow, error: evidenceError } = await supabase.from("identity_verification").select("bvn_verified, nin_verified, selfie_verified").eq("user_id", kycUserId).maybeSingle();
    const ev = evidenceRow as { bvn_verified?: boolean; nin_verified?: boolean; selfie_verified?: boolean } | null;
    if (evidenceError) { res.status(503).json({ error: "The verification evidence could not be read. Nothing was changed.", code: "KYC_EVIDENCE_UNREADABLE" }); return; }
    if (!ev || !(ev.bvn_verified || ev.nin_verified) || !ev.selfie_verified) {
      res.status(409).json({ error: "This customer has no verified BVN or NIN together with a verified selfie on record. A tier cannot be approved without that evidence.", code: "KYC_EVIDENCE_REQUIRED" });
      return;
    }

    const beforeState = { kyc_status: existing.kyc_status, kyc_tier: existing.kyc_tier };

    // Stage 2 (FI-013): ONE atomic decision (both tables and the audit row), idempotent by request id. A client-supplied requestId makes a double click or a retry replay; without one the key
    // is stable for the same administrator, customer and tier within one minute. A failure is returned, never swallowed, and nothing is announced.
    const requestId = typeof (req.body as { requestId?: unknown }).requestId === "string" && (req.body as { requestId: string }).requestId.length >= 8 ? (req.body as { requestId: string }).requestId : `${req.userId}:${newTier}:${Math.floor(Date.now() / 60000)}`;
    const decision = await applyKycDecision({ userId: kycUserId, action: "approve", tier: newTier, actor: req.userId, notes: notes ?? null, key: `kyc-approve:${kycUserId}:${requestId}` });
    if (decision.kind === "error") { res.status(500).json({ error: "The KYC decision could not be recorded. Nothing was changed.", code: "KYC_DECISION_FAILED" }); return; }
    if (decision.kind === "diverged") { res.status(409).json({ error: "The verification record and the profile copy disagree. Repair them before another decision.", code: "KYC_RECORDS_DIVERGED" }); return; }

    await auditBestEffort({ key: newAuditKey(), 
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
    const approvedEvent = decision.replayed ? null : await emitEvent({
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

    if (!decision.replayed && newTier !== existing.kyc_tier) {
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

// Stage 4 (KYC-02, D-K3/D-K4): the ONLY way a verified name or date of birth changes. Needs review_kyc AND view_sensitive_identity, a written reason, an evidence reference (for example the
// reviewed document id or case number) and the acting administrator, who cannot be the customer. The database function records before and after in an append-only history; the audit intent
// is persisted first (Tier A). The administrator is the actor of record; there is no second approver today (one holder of all authority), so this is single-person and says so.
router.post("/kyc/:kycUserId/identity-correction", tierAIntent("kyc_identity_correction", { targetType: "user", targetParam: "kycUserId" }), async (req, res) => {
  if (!hasPermission(req.adminRole, "review_kyc") || !hasPermission(req.adminRole, "view_sensitive_identity")) {
    res.status(403).json({ error: "Missing permission: review_kyc and view_sensitive_identity" });
    return;
  }
  const { kycUserId } = req.params;
  const b = (req.body ?? {}) as { field?: unknown; newValue?: unknown; reason?: unknown; evidenceRef?: unknown; requestId?: unknown };
  if (b.field !== "full_name" && b.field !== "date_of_birth") { res.status(400).json({ error: "field must be full_name or date_of_birth", code: "FIELD_NOT_ALLOWED" }); return; }
  if (typeof b.newValue !== "string" || !b.newValue.trim() || b.newValue.length > 200) { res.status(400).json({ error: "newValue is required", code: "VALUE_REQUIRED" }); return; }
  if (b.field === "date_of_birth" && !/^\d{4}-\d{2}-\d{2}$/.test(b.newValue.trim())) { res.status(400).json({ error: "date_of_birth must be YYYY-MM-DD", code: "VALUE_INVALID" }); return; }
  if (typeof b.reason !== "string" || b.reason.trim().length < 10 || b.reason.length > 500) { res.status(400).json({ error: "A reason of 10 to 500 characters is required.", code: "REASON_REQUIRED" }); return; }
  if (typeof b.evidenceRef !== "string" || b.evidenceRef.trim().length < 4 || b.evidenceRef.length > 200) { res.status(400).json({ error: "An evidence reference is required.", code: "EVIDENCE_REQUIRED" }); return; }
  if (kycUserId === req.userId) { res.status(403).json({ error: "You cannot correct your own verified identity.", code: "SELF_CORRECTION_REFUSED" }); return; }
  const key = typeof b.requestId === "string" && b.requestId.length >= 8 ? `${kycUserId}:${b.requestId}` : `${kycUserId}:${req.userId}:${b.field}:${Math.floor(Date.now() / 60000)}`;
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data, error } = await (supabase as any).rpc("correct_verified_identity", { p_user_id: kycUserId, p_field: b.field, p_new_value: b.newValue, p_actor: req.userId, p_reason: b.reason, p_evidence_ref: b.evidenceRef, p_key: key });
    if (error) {
      if (/profile_not_found/.test(error.message ?? "")) { res.status(404).json({ error: "Customer profile not found" }); return; }
      if (error.code === "22023") { res.status(400).json({ error: "The correction was refused.", code: "CORRECTION_REFUSED" }); return; }
      res.status(500).json({ error: "The correction could not be recorded. Nothing was changed.", code: "CORRECTION_FAILED" });
      return;
    }
    res.json({ success: true, outcome: (data as { outcome?: string } | null)?.outcome ?? "corrected" });
  } catch {
    res.status(500).json({ error: "The correction could not be recorded. Nothing was changed.", code: "CORRECTION_FAILED" });
  }
});

router.post("/kyc/:kycUserId/reject", tierAIntent("kyc_reject", { targetType: "user" }), async (req, res) => {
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

    // Stage 2 (FI-013): one atomic, idempotent decision with written notes (see approve above).
    const requestId = typeof (req.body as { requestId?: unknown }).requestId === "string" && (req.body as { requestId: string }).requestId.length >= 8 ? (req.body as { requestId: string }).requestId : `${req.userId}:reject:${Math.floor(Date.now() / 60000)}`;
    const decision = await applyKycDecision({ userId: kycUserId, action: "reject", tier: null, actor: req.userId, notes: reason, key: `kyc-reject:${kycUserId}:${requestId}` });
    if (decision.kind === "error") { res.status(500).json({ error: "The KYC decision could not be recorded. Nothing was changed.", code: "KYC_DECISION_FAILED" }); return; }
    if (decision.kind === "diverged") { res.status(409).json({ error: "The verification record and the profile copy disagree. Repair them before another decision.", code: "KYC_RECORDS_DIVERGED" }); return; }

    await auditBestEffort({ key: newAuditKey(), 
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
    const rejectedEvent = decision.replayed ? null : await emitEvent({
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
  // Stage 3 (Batch 2): identity documents need the narrow permission view_sensitive_identity as well (it was granted to a role but never enforced).
  if (!hasPermission(req.adminRole, "view_sensitive_identity")) {
    res.status(403).json({ error: "Missing permission: view_sensitive_identity" });
    return;
  }

  // Stage 3 (Batch 3, Tier A, intent-first): the access record is persisted BEFORE any document data is read or returned. If it cannot be persisted, nothing is released.
  const userIdParam = String(req.params.userId);
  const intent = await auditIntentFirst({ actorId: req.userId, actionType: "kyc_documents_viewed", targetEntityType: "user", targetEntityId: userIdParam, afterState: { access: "document_list" }, key: `docview:${req.userId}:${userIdParam}:${randomUUID()}` });
  if (!intent.ok) {
    res.status(503).json({ error: "Identity documents cannot be shown right now because the access could not be recorded. Nothing was released.", code: "AUDIT_UNAVAILABLE" });
    return;
  }

  try {
    const { data, error } = await supabase
      .from("identity_documents")
      .select("id, document_type, document_number, document_url, status, uploaded_at, reviewed_at")
      .eq("user_id", req.params.userId)
      .order("uploaded_at", { ascending: false });
    if (error) throw error;
    // Stage 3 (Batch 4): the storage path and the full ID number never leave the backend. The file is opened only through POST /admin/kyc/documents/:id/content (reason + audit first).
    const documents = (data ?? []).map(({ document_url, document_number, ...rest }) => ({ ...rest, document_number_masked: maskDocumentNumber(document_number), has_file: !!document_url }));
    res.json({ success: true, documents });
  } catch (err: unknown) {
    console.error("[ADMIN] identity documents could not be served:", err instanceof Error ? err.message : err);
    res.status(500).json({ error: "Identity documents could not be loaded right now." });
  }
});

// POST /admin/kyc/documents/:documentId/content — the ONLY way an identity document's file is released (Stage 3, Batch 4).
// Needs review_kyc + view_sensitive_identity and a written reason. The access record (intent) is persisted BEFORE any byte is read; if it cannot be persisted nothing is released.
// The browser receives the bytes with no-store headers; it never receives a storage path or URL.
router.post("/kyc/documents/:documentId/content", async (req, res) => {
  if (!hasPermission(req.adminRole, "review_kyc")) { res.status(403).json({ error: "Missing permission: review_kyc" }); return; }
  if (!hasPermission(req.adminRole, "view_sensitive_identity")) { res.status(403).json({ error: "Missing permission: view_sensitive_identity" }); return; }
  const reason = parseAccessReason((req.body as { reason?: unknown } | undefined)?.reason);
  if (!reason) { res.status(400).json({ error: "A reason of 10 to 500 characters is required to open an identity document.", code: "REASON_REQUIRED" }); return; }
  const documentId = String(req.params.documentId);
  try {
    const { data: doc } = await supabase.from("identity_documents").select("id, user_id, document_type, document_url").eq("id", documentId).maybeSingle();
    if (!doc || !doc.document_url) { res.status(404).json({ error: "Document not found" }); return; }
    const auditP = { actorId: req.userId, actionType: "kyc_document_content_released", targetEntityType: "identity_document", targetEntityId: documentId, reason, afterState: { customerUserId: doc.user_id, documentType: doc.document_type }, key: `docfile:${req.userId}:${documentId}:${requestKeyPart(req)}` };
    const intent = await auditIntentFirst(auditP);
    if (!intent.ok) { res.status(503).json({ error: "The document cannot be opened right now because the access could not be recorded. Nothing was released.", code: "AUDIT_UNAVAILABLE" }); return; }
    const file = await readPrivateFile("identity-documents", doc.document_url);
    if (!file.ok) {
      await auditCompletion(auditP, "failed", { error: file.reason });
      res.status(file.reason === "missing" ? 404 : 502).json({ error: "The document file could not be retrieved." }); return;
    }
    sendReleasedFile(res, file);
    await auditCompletion(auditP, "completed", { bytes: file.bytes.length, contentType: file.contentType });
  } catch (err: unknown) {
    console.error("[ADMIN] identity document release failed:", err instanceof Error ? err.message : err);
    if (!res.headersSent) res.status(500).json({ error: "The document could not be opened right now." });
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
  if (!hasPermission(req.adminRole, "view_sensitive_identity")) {
    res.status(403).json({ error: "Missing permission: view_sensitive_identity" });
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

    // Stage 3 (Batch 3, Tier A, intent-first): the intent is persisted BEFORE the review is applied; a completion (or failure) record follows. No intent => no review.
    const auditP = { actorId: req.userId, actionType: "identity_document_reviewed", targetEntityType: "identity_document", targetEntityId: documentId, beforeState: { status: existing.status }, afterState: { status }, reason: notes, key: `docreview:${req.userId}:${documentId}:${status}` };
    const intent = await auditIntentFirst(auditP);
    if (!intent.ok) {
      res.status(503).json({ error: "The review could not be recorded, so it was not applied.", code: "AUDIT_UNAVAILABLE" });
      return;
    }
    const { error } = await supabase
      .from("identity_documents")
      .update({ status, reviewed_at: new Date().toISOString() })
      .eq("id", documentId);
    if (error) {
      await auditCompletion(auditP, "failed", { error: (error as { code?: string }).code ?? "update_failed" });
      throw error;
    }
    await auditCompletion(auditP, "completed");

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

router.post("/transactions/:txId/flag", tierAIntent("flag_transaction", { targetType: "transaction" }), async (req, res) => {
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

    await auditBestEffort({ key: newAuditKey(), 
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

router.post("/transactions/:txId/reverse", tierAIntent("reverse_transaction", { targetType: "transaction" }), async (req, res) => {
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
    // OW-84c (Day 61): an original that has ALREADY been refunded through a chargeback is not reversed again (that would compensate the customer twice). The authoritative guard is the database: the chargeback
    // refund function claims the original in transaction_reversals, so the claim below answers 409 even without this check. This earlier check gives the clear answer and also covers a refund recorded before that claim existed.
    {
      const { data: priorRefund, error: priorRefundError } = await supabase.from("transactions").select("id").eq("transaction_type", "refund").eq("metadata->>originalTransactionId", txId).in("status", ["pending", "success"]).limit(1).maybeSingle();
      if (priorRefundError) throw new Error("Failed to check for an existing refund");
      if (priorRefund) {
        res.status(409).json({ error: "This transaction has already been refunded through a chargeback and cannot also be reversed.", code: "ALREADY_REFUNDED_BY_CHARGEBACK" });
        return;
      }
    }

    let reversalTxId = "";   // set by the atomic posting below (the database creates the reversal transaction)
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
      .eq("owner_type", "user")
      .eq("account_type", "user_main")   // W3: the credit goes to the customer wallet only (post_operating_credit validates it again)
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
      // W3 Family 3 (OW-92): the reversal row and the compensating credit are ONE database transaction (post_operating_credit('reversal')): it debits chiuba_operating and credits the owner of the
      // original (never delete the original debit), keyed by the original (the same key family as the inline reversal, so the initiator check turns a collision into CG040 and the LEDGER check
      // refuses a second reversal by any path, CG043), validates that the account is the original owner's customer wallet and that the amount does not exceed the original, and leaves NO row behind when
      // the posting fails. The transaction_reversals claim above stays the first atomic referee for the administrator route (and for the chargeback refund).
      const reversal = await postOperatingCreditResilient({
        type: "reversal",
        operatingAccountId: operatingAccount.id,
        recipientAccountId: account.id,
        userId: req.userId,
        amount: tx.total_amount,
        key: atomicKeys.outwardReversal(txId),
        description: `Admin reversal: ${reason}`,
        metadata: { originalTransactionId: txId, reason, reversedBy: req.userId, ...postingOriginMetadata(adminOrigin(req.userId)) },
      });
      reversalTxId = reversal.transactionId;
    } catch (moneyMovementErr) {
      await supabase.from("transaction_reversals").delete().eq("transaction_id", txId);
      if (moneyMovementErr instanceof AtomicPostingError && (moneyMovementErr.atomicCode === "CG043" || moneyMovementErr.atomicCode === "CG040")) {
        // Another path (the automatic reversal or a legacy reversal) already credited this original: nothing was posted now and the claim just taken is released.
        res.status(409).json({ error: "This transaction has already been reversed.", code: "ALREADY_REVERSED" });
        return;
      }
      throw moneyMovementErr;
    }

    // reversal_credit is correct here — every EXTERNAL_OUTFLOW_TYPES member
    // actually debited float when it originally succeeded (a real outflow),
    // so reversing it is a real inflow back. Unconditional now, since this
    // branch is unreachable for any other transaction type (rejected above).
    // OW-85 (Day 17): point the reversal at the float event it reverses when one exists with the same amount (the database refuses a mismatched link); an unlinked reversal stays valid.
    const reversesEventId = await findReversibleFloatEvent(txId, tx.total_amount).catch(() => null);
    triggerLiquidityEvent({ eventType: "reversal_credit", amount: tx.total_amount, referenceId: txId, referenceType: "transaction", reversesEventId });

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

    await auditBestEffort({ key: newAuditKey(), 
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
router.post("/groups/create-seeded", tierAIntent("seed_group", { targetType: "group" }), async (req, res) => {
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

    await auditBestEffort({ key: newAuditKey(), 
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
router.post("/groups/:groupId/dissolve", tierAIntent("admin_dissolve_group", { targetType: "group" }), async (req, res) => {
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

    await auditBestEffort({ key: newAuditKey(), 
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
router.post("/groups/:groupId/members/:memberId/remove-for-default", tierAIntent("admin_remove_member", { targetType: "group" }), async (req, res) => {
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

    await auditBestEffort({ key: newAuditKey(), 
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

router.post("/groups/migrate/checkpoint/:checkpointId/leader", tierAIntent("migrate_group_leader_resolved", { targetType: "group_migration_checkpoint" }), async (req, res) => {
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
router.post("/groups/migrate/checkpoint/:checkpointId/activate", tierAIntent("migrate_group_activated", { targetType: "group_migration_checkpoint" }), async (req, res) => {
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

// GET /admin/group-payout-holds — A4 (Day 78): group payouts HELD because the recipient's wallet is restricted (read only). There is deliberately no release endpoint: a hold ends only when the account is active
// again (see lib/payoutHold.ts). Visible to administrators who can freeze users (the people who can end the restriction). ?status=held (default) | released | all.
router.get("/group-payout-holds", async (req, res) => {
  if (!hasPermission(req.adminRole, "freeze_user")) { res.status(403).json({ error: "Missing permission: freeze_user" }); return; }
  const status = typeof req.query.status === "string" ? req.query.status : "held";
  if (!["held", "released", "all"].includes(status)) { res.status(400).json({ error: "status must be held, released or all" }); return; }
  let q = supabase.from("group_payout_holds").select("id, group_id, cycle_number, recipient_user_id, account_id, reason, account_status, status, created_at, notified_at, released_at, release_note").order("created_at", { ascending: false }).limit(200);
  if (status !== "all") q = q.eq("status", status);
  const { data, error } = await q;
  if (error) { res.status(500).json({ error: error.message }); return; }
  res.json({ holds: data ?? [] });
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
      transaction_type: "deposit", ...adminOrigin(req.userId),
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

// POST /admin/suspense/:transactionId/refund — PAUSED (F5/F3 safety containment, Day 76). The previous handler sent to the provider BEFORE
// recording anything, swallowed provider errors as "failed", inserted the refund row directly as 'success', and debited suspense even when
// nothing left the bank ("refunded internally"). None of that is safe, and the ledger insert guard (W5) would refuse its success insert after
// money had been sent. Until the W4 provider-boundary design (durable intent, deterministic reference, confirmed outcome before posting) is
// built and approved, this endpoint does NOTHING except answer 503: no provider call, no name enquiry, no transaction, no ledger entry, no
// balance change, no suspense status change, no audit event, no approval consumed, no intent record. There is deliberately no fallback path.
// Assigning an item to a Chiuba customer (POST /admin/suspense/:transactionId/resolve above) is unaffected. Permission is still checked
// first so that a caller without it gets the same 403 as before.
export const SUSPENSE_REFUND_PAUSED_CODE = "suspense_refund_paused";
export const SUSPENSE_REFUND_PAUSED_MESSAGE = "Suspense refunds are temporarily paused for a financial-safety upgrade. Resolving suspense to a Chiuba customer remains available.";
router.post("/suspense/:transactionId/refund", async (req, res) => {
  if (!hasPermission(req.adminRole, "reverse_transactions")) {
    res.status(403).json({ error: "Missing permission: reverse_transactions" });
    return;
  }
  res.status(503).json({ error: SUSPENSE_REFUND_PAUSED_MESSAGE, code: SUSPENSE_REFUND_PAUSED_CODE, paused: true, noChangeMade: true, alternative: "POST /admin/suspense/:transactionId/resolve" });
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

router.post("/fees", tierAIntent("create_fee_rule", { targetType: "fee_rule" }), async (req, res) => {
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

    await auditBestEffort({ key: newAuditKey(), 
      actorId: req.userId, actionType: "create_fee_rule",
      targetEntityType: "fee_rule", targetEntityId: rule.id,
      afterState: { name, appliesTo, feeType, config, isActive: true },
    });

    res.status(201).json({ success: true, rule });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to create fee rule" });
  }
});

router.patch("/fees/:ruleId", tierAIntent("update_fee_rule", { targetType: "fee_rule" }), async (req, res) => {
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

    await auditBestEffort({ key: newAuditKey(), 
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

// FG-25: close a utility payment held before Wave 7, only with proof nothing was debited or sent (lib/heldUtilityCancellation.ts). Same permission as rejecting a held withdrawal.
router.post("/utility-holds/:transactionId/cancel", async (req, res) => {
  if (!hasPermission(req.adminRole, "release_withdrawal")) { res.status(403).json({ error: "Missing permission: release_withdrawal" }); return; }
  const { reason } = (req.body ?? {}) as { reason?: string };
  if (!reason) { res.status(400).json({ error: "reason is required" }); return; }
  try {
    // FG-25 interim (approved 10 December 2026): the cancellation is committed once this returns; `warnings` lists anything that failed AFTER it (completed audit record, outcome record, customer notice) and each needs follow-up. Not atomic: see lib/heldUtilityCancellation.ts.
    const result = await cancelHeldUtilityPayment(req.params.transactionId, req.userId, reason);
    res.json({ success: true, message: "Held payment cancelled. Nothing had been taken.", customerNotified: result.customerNotified, warnings: result.warnings });
  }
  catch (err: unknown) { res.status(400).json({ error: err instanceof Error ? err.message : "Failed to cancel the held payment" }); }
});

// FG-25: re-send the customer notice for a cancelled hold whose notice was not recorded (idempotent per transaction; a simultaneous double call can in theory record two: documented in lib/heldUtilityCancellation.ts). Same permission as the cancel.
router.post("/utility-holds/:transactionId/resend-notice", async (req, res) => {
  if (!hasPermission(req.adminRole, "release_withdrawal")) { res.status(403).json({ error: "Missing permission: release_withdrawal" }); return; }
  try { const r = await resendCancellationNotice(req.params.transactionId, req.userId); res.json({ success: true, ...r }); }
  catch (err: unknown) { res.status(400).json({ error: err instanceof Error ? err.message : "Failed to re-send the notice" }); }
});

// FG-25 reconciliation (read only): cancelled never-debited holds with no customer notice in the event log.
router.get("/utility-holds/unnotified-cancellations", async (req, res) => {
  if (!hasPermission(req.adminRole, "release_withdrawal")) { res.status(403).json({ error: "Missing permission: release_withdrawal" }); return; }
  try { const rows = await listCancelledHoldsWithoutNotice(); res.json({ success: true, count: rows.length, cancellations: rows }); }
  catch (err: unknown) { res.status(500).json({ error: err instanceof Error ? err.message : "Failed to list cancelled holds" }); }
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

router.post("/risk-policies", tierAIntent("create_risk_policy", { targetType: "risk_policy" }), async (req, res) => {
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

    await auditBestEffort({ key: newAuditKey(), 
      actorId: req.userId, actionType: "create_risk_policy",
      targetEntityType: "risk_policy", targetEntityId: policy.id,
      afterState: { name, policyType, config, isActive: true },
    });

    res.status(201).json({ success: true, policy });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to create risk policy" });
  }
});

router.patch("/risk-policies/:policyId", tierAIntent("update_risk_policy", { targetType: "risk_policy" }), async (req, res) => {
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

    await auditBestEffort({ key: newAuditKey(), 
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

router.post("/referral-reward-policies", tierAIntent("create_referral_reward_policy", { targetType: "referral_policy" }), async (req, res) => {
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

    await auditBestEffort({ key: newAuditKey(), 
      actorId: req.userId, actionType: "create_referral_reward_policy",
      targetEntityType: "referral_reward_policy", targetEntityId: policy.id,
      afterState: { name, config, isActive: true },
    });

    res.status(201).json({ success: true, policy });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to create referral reward policy" });
  }
});

router.patch("/referral-reward-policies/:policyId", tierAIntent("update_referral_reward_policy", { targetType: "referral_policy" }), async (req, res) => {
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

    await auditBestEffort({ key: newAuditKey(), 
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

// AML case states that may still be assigned or decided. 'cleared' and 'closed' are final in this version.
const AML_UNDECIDED = ["open", "investigating", "escalated"];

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

    // FAD-02: who looked at which cases. Identifiers only, never case content. A failed write is kept in the audit fallback and alerted.
    const seen = await recordSensitiveView({ actorId: req.userId, actionType: "view_aml_cases", targetEntityType: "aml_case",
      metadata: { filters: { status: status ?? null, priority: priority ?? null }, caseIds: (data ?? []).map((c: { id: string }) => c.id) } });
    if (seen !== "recorded") { res.status(503).json(VIEW_REFUSED); return; }      // cases are never shown unlogged

    res.json({ success: true, count: (data ?? []).length, cases: data ?? [] });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to fetch AML cases" });
  }
});

router.post("/aml/cases/:caseId/assign", tierAIntent("assign_aml_case", { targetType: "aml_case" }), async (req, res) => {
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
  if (typeof assignTo !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(assignTo)) {
    res.status(400).json({ error: "assignTo must be a user id (uuid)", code: "AML_ASSIGN_INVALID" });
    return;
  }

  try {
    const { data: amlCase } = await supabase.from("aml_cases").select("user_id, case_status").eq("id", caseId).maybeSingle();
    if (!amlCase) {
      res.status(404).json({ error: "AML case not found" });
      return;
    }

    const prior = amlCase.case_status as string;
    if (!AML_UNDECIDED.includes(prior)) {          // FAD-02: assigning must never silently reopen a decided case
      res.status(409).json({ error: `This case is already '${prior}' and cannot be assigned.`, code: "AML_CASE_DECIDED" });
      return;
    }
    const nextStatus: "escalated" | "investigating" = prior === "escalated" ? "escalated" : "investigating";
    // Status, assignee and the add-only history row change together in ONE database transaction (aml_case_transition, migration 20261204100000); there is no direct UPDATE fallback.
    const moved = await transitionAmlCase({ caseId, expectedStatus: prior, newStatus: nextStatus, actorId: req.userId, reason: `Assigned to ${assignTo}`, assignTo });
    if (!moved.ok) { const h = amlTransitionHttp(moved); if (moved.kind === "error" || moved.kind === "unavailable") console.error("[ADMIN] AML assign refused by the database function:", moved.kind, moved.message); res.status(h.status).json(h.body); return; }

    await auditBestEffort({ key: newAuditKey(), 
      actorId: req.userId, actionType: "assign_aml_case",
      targetEntityType: "aml_case", targetEntityId: caseId,
      beforeState: { case_status: prior },
      afterState: { assigned_to: assignTo, case_status: nextStatus },
    });

    res.json({ success: true, message: `AML case assigned to ${assignTo}` });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Assignment failed" });
  }
});

router.post("/aml/cases/:caseId/resolve", tierAIntent("resolve_aml_case", { targetType: "aml_case" }), async (req, res) => {
  if (!hasPermission(req.adminRole, "manage_aml_cases")) {
    res.status(403).json({ error: "Missing permission: manage_aml_cases" });
    return;
  }

  const { caseId } = req.params;
  const { resolution, reason, strDisposition } = req.body as { resolution: "cleared" | "escalated" | "closed"; reason: string; strDisposition?: { reason?: unknown } };

  if (!resolution || !reason) {
    res.status(400).json({ error: "resolution and reason are required" });
    return;
  }

  if (!["cleared", "escalated", "closed"].includes(resolution)) {
    res.status(400).json({ error: "resolution must be 'cleared', 'escalated' or 'closed'", code: "AML_RESOLUTION_INVALID" });
    return;
  }

  try {
    const { data: amlCase, error: readError } = await supabase.from("aml_cases").select("case_status, user_id, metadata, priority").eq("id", caseId).maybeSingle();
    if (readError) throw new Error(readError.message);
    if (!amlCase) {
      res.status(404).json({ error: "AML case not found" });
      return;
    }
    const prior = amlCase.case_status as string;
    if (!AML_UNDECIDED.includes(prior) || prior === resolution) {
      res.status(409).json({ error: `This case is already '${prior}'.`, code: "AML_CASE_DECIDED" });
      return;
    }

    // W52/W53 (founder decision D-W45-2, Option B in principle): a CRITICAL (priority 4) case must not be cleared or closed while its STR is unresolved, or while an STR the system EXPECTED was never drafted.
    // WHICH CASES EXPECT AN STR: only the two code paths that create priority-4 cases do (fraud severity 4 in lib/fraud.ts and every sanctions match in lib/sanctionsScreening.ts); both set auto_escalated and both draft an STR at creation. So "expected" = auto_escalated and priority >= 4, the same rule lib/strReconciliation.ts uses.
    // (1) an expected STR with NO row at all (its generation failed) REFUSES the decision (409 AML_CASE_STR_MISSING) and leaves an audit row; the way out is to get the draft made (the reconciliation job, or a manual run of reconcileMissingStrDrafts), NOT to override: until then the case stays open. This is deliberate: closing a critical case with no report ever drafted is the unsafe outcome.
    // (2) an STR in draft or pending_review REFUSES the decision unless an authorised human records strDisposition.reason (manage_aml_cases AND review_str). The reason is free text: its length (10 characters) only guards against an empty or mistyped entry. It is NOT proof of a valid disposition; what counts as one is for counsel, and the human review and the audit trail (who, when, why) are the control.
    // (3) an STR already dismissed or submitted, a case that expects none (not auto_escalated), a lower priority, or an escalation: unchanged behaviour. The STR is never changed or dismissed, and no status changes silently. If the STR state cannot be read the decision is REFUSED (503, fail closed).
    // RACE: this check and the update below are two separate statements; the only protection is the existing compare-and-set on the case status. Once an expected STR must exist, a NEW unresolved STR cannot appear for a case that passed (one draft per case; an STR is only created at case creation or by the reconciliation, which skips decided cases), but a cross-server write could still land in the gap. So the STR state is re-read after the update and a late unresolved STR is recorded (aml_case_closed_with_late_open_str) and reported, never ignored. TRUE ATOMICITY needs the database: see the closure register (a locking decision function or a trigger on aml_cases); that needs a migration, M1 to M3 and approval, and is NOT built.
    let dispositionRecord: Record<string, unknown> | null = null;
    const criticalCase = Number((amlCase as { priority?: unknown }).priority) >= 4;
    const strExpected = criticalCase && ((amlCase.metadata ?? {}) as Record<string, unknown>).auto_escalated === true;
    const refuseClosure = async (status: number, code: string, error: string, extra: Record<string, unknown> = {}) => {
      await writeAuditLog({ action: "aml_case_closure_refused", userId: amlCase.user_id, entityId: caseId, entityType: "aml_case", metadata: { code, resolution, requestedBy: req.userId, ...extra } }).catch(e => console.error("[ADMIN] closure-refused audit failed:", (e as Error).message));
      res.status(status).json({ error, code, ...extra });
    };
    if (criticalCase && (resolution === "cleared" || resolution === "closed")) {
      const { data: strRows, error: strReadError } = await supabase.from("str_reports").select("id, status").eq("risk_reference_id", caseId);
      if (strReadError || !Array.isArray(strRows)) { await refuseClosure(503, "AML_STR_STATE_UNKNOWN", "The state of this case's STR report could not be read, so the case was not decided. Try again."); return; }
      const all = (strRows as { id: string; status: string }[]).map(x => ({ id: x.id, status: x.status }));
      if (all.length === 0 && strExpected) { await refuseClosure(409, "AML_CASE_STR_MISSING", "This critical case should have an STR report but none was recorded (its drafting failed). The case was not decided. Have the missing draft created first; it can then be reviewed and the case decided."); return; }
      const open = all.filter(x => x.status === "draft" || x.status === "pending_review");
      if (open.length > 0) {
        if (!strDisposition || typeof strDisposition !== "object") { await refuseClosure(409, "AML_CASE_OPEN_STR", "This critical case still has an STR report that has not been dismissed or submitted. Record a disposition reason to decide the case; the STR itself is not changed.", { openStrReports: open }); return; }
        if (!hasPermission(req.adminRole, "review_str")) { res.status(403).json({ error: "Missing permission: review_str (needed to record a disposition for an open STR report)", code: "AML_STR_DISPOSITION_FORBIDDEN" }); return; }
        const dReason = typeof strDisposition.reason === "string" ? strDisposition.reason.trim() : "";
        if (dReason.length < 10) { res.status(400).json({ error: "strDisposition.reason must be at least 10 characters", code: "AML_STR_DISPOSITION_INVALID" }); return; }
        dispositionRecord = { recordedBy: req.userId, reason: dReason, openStrReports: open, strReportChanged: false };
      }
    }

    // FAD-02: the original evidence stays exactly as it was. Decisions are APPENDED; nothing already recorded is replaced.
    const at = new Date().toISOString();
    const existing = (amlCase.metadata && typeof amlCase.metadata === "object" ? amlCase.metadata : {}) as Record<string, unknown>;
    const history = Array.isArray(existing.decision_history) ? existing.decision_history : [];
    const decision = { from: prior, to: resolution, reason, by: req.userId, at, ...(dispositionRecord ? { strDisposition: dispositionRecord } : {}) };
    // ATOMIC STATUS CHANGE: aml_case_transition() (migration 20261204100000) locks the case, checks the status this request saw, changes it and writes the add-only history row in ONE transaction. There is no direct
    // UPDATE fallback: a refusal or an error leaves the case exactly as it was. The function cannot carry the structured STR disposition, so the person's reason AND the disposition (who, why, which open STR reports) are
    // written INTO the history row's reason text, which makes that row complete evidence on its own; the structured copy in metadata.decision_history is appended afterwards (the evidence trigger only allows appends).
    const eventReason = dispositionRecord
      ? `${reason} [STR disposition recorded by ${req.userId}: ${(dispositionRecord as { reason: string }).reason}; open STR reports: ${((dispositionRecord as { openStrReports: { id: string; status: string }[] }).openStrReports).map(x => `${x.id}=${x.status}`).join(", ")}; the STR report itself was not changed]`
      : reason;
    const moved = await transitionAmlCase({ caseId, expectedStatus: prior, newStatus: resolution, actorId: req.userId, reason: eventReason });
    if (!moved.ok) { const h = amlTransitionHttp(moved); if (moved.kind === "error" || moved.kind === "unavailable") console.error("[ADMIN] AML resolve refused by the database function:", moved.kind, moved.message); res.status(h.status).json(h.body); return; }
    // The case is now decided and its history row exists. Append the structured decision to metadata from a FRESH read (so nothing concurrently added is dropped; the trigger refuses any removal or edit of earlier evidence).
    let decisionHistoryRecorded = false;
    try {
      const { data: fresh, error: freshError } = await supabase.from("aml_cases").select("metadata").eq("id", caseId).maybeSingle();
      if (freshError || !fresh) throw new Error(freshError?.message ?? "case not readable");
      const freshMeta = (fresh.metadata && typeof fresh.metadata === "object" ? fresh.metadata : {}) as Record<string, unknown>;
      const freshHistory = Array.isArray(freshMeta.decision_history) ? freshMeta.decision_history : [];
      const { data: appended, error: appendError } = await supabase.from("aml_cases").update({ metadata: { ...freshMeta, decision_history: [...freshHistory, { ...decision, eventId: moved.eventId }] } }).eq("id", caseId).eq("case_status", resolution).select("id");
      if (appendError || !appended || appended.length !== 1) throw new Error(appendError?.message ?? "no row matched");
      decisionHistoryRecorded = true;
    } catch (e) {
      console.error(`[ADMIN] AML case ${caseId} is ${resolution} and its history row ${moved.eventId} exists, but metadata.decision_history was NOT appended: ${(e as Error).message}`);
      await writeAuditLog({ action: "aml_decision_history_append_failed", userId: amlCase.user_id, entityId: caseId, entityType: "aml_case", metadata: { eventId: moved.eventId, resolution, error: (e as Error).message } }).catch(() => undefined);
    }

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

    await auditBestEffort({ key: newAuditKey(), 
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
    let sanctionsHeld = false;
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
      // A sanctions match is never released by clearing a case: that needs evidence and authority no process records yet.
      const sanctionsMatch = profile?.risk_state === "restricted" ? await hasRecordedSanctionsMatch(amlCase.user_id) : false;
      if (sanctionsMatch !== false) {
        sanctionsHeld = true;
        await writeAuditLog({ action: "risk_state_override_refused_sanctions", userId: amlCase.user_id, entityId: caseId, entityType: "aml_case", metadata: { reason: sanctionsMatch ? "recorded_sanctions_match" : "sanctions_record_unreadable", requestedBy: req.userId } });
      } else if (profile?.risk_state === "restricted") {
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

    // W46 (visibility only, NO rule): deciding a case does not dispose of its STR. When a cleared/closed case still has an STR in draft or pending_review, say so in the response and leave a durable audit row,
    // so an orphaned report is visible to the decider and to later review. It blocks nothing and changes no status; whether closure must REQUIRE an STR disposition is founder decision D-W45-2. A failed lookup never affects the decision.
    let openStrReports: { id: string; status: string }[] = [];
    let lateOpenStr = false;
    if (resolution === "cleared" || resolution === "closed") {
      try {
        const { data: strs, error: strErr } = await supabase.from("str_reports").select("id, status").eq("risk_reference_id", caseId).in("status", ["draft", "pending_review"]);
        if (!strErr && Array.isArray(strs)) openStrReports = (strs as { id: string; status: string }[]).map(s => ({ id: s.id, status: s.status }));
        if (openStrReports.length > 0) await writeAuditLog({ action: "aml_case_decided_with_open_str", userId: amlCase.user_id, entityId: caseId, entityType: "aml_case", metadata: { resolution, decidedBy: req.userId, strReports: openStrReports } });
        if (openStrReports.length > 0 && criticalCase && !dispositionRecord) { lateOpenStr = true; await writeAuditLog({ action: "aml_case_closed_with_late_open_str", userId: amlCase.user_id, entityId: caseId, entityType: "aml_case", metadata: { resolution, decidedBy: req.userId, strReports: openStrReports, note: "an unresolved STR appeared after the pre-decision check; the case is decided and the STR is untouched" } }); }
      } catch (strLookupErr) { console.error("[ADMIN] open-STR lookup after case decision failed:", (strLookupErr as Error).message); }
    }

    res.json({ success: true, message: sanctionsHeld ? `AML case ${resolution}. The restriction stays: a sanctions match cannot be released here.` : `AML case ${resolution}.`, restrictionKept: sanctionsHeld, eventId: moved.eventId, decisionHistoryRecorded, ...(lateOpenStr ? { lateOpenStr: true } : {}), ...(openStrReports.length > 0 ? { openStrReports, note: "This case still has an STR report that has not been dismissed or submitted. Deciding the case does not dispose of it." } : {}) });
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

    const seen = await recordSensitiveView({ actorId: req.userId, actionType: "view_str_reports", targetEntityType: "str_report",
      metadata: { reportIds: (data ?? []).map((r: { id: string }) => r.id) } });                      // FAD-02: identifiers only
    if (seen !== "recorded") { res.status(503).json(VIEW_REFUSED); return; }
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

    if ((await recordSensitiveView({ actorId: req.userId, actionType: "view_str_report", targetEntityType: "str_report", targetEntityId: (data as { id: string }).id })) !== "recorded") { res.status(503).json(VIEW_REFUSED); return; }
    res.json({ success: true, report: data });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to fetch STR report" });
  }
});

router.post("/str-reports/:reportId/review", tierAIntent("review_str_report", { targetType: "str_report" }), async (req, res) => {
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

    const { data: changed, error: updateError } = await supabase.from("str_reports").update({
      status:        newStatus,
      reviewed_by:   req.userId,
      reviewed_at:   reviewedAt,
      review_notes:  notes,
    }).eq("id", reportId).eq("status", "draft").select("id");                      // FAD-02: a concurrent decision is never overwritten
    if (updateError) throw updateError;
    if (!changed || changed.length !== 1) { res.status(409).json({ error: "This report changed while you were working. Please reload it.", code: "STR_CHANGED" }); return; }

    await auditBestEffort({ key: newAuditKey(), 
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

router.post("/str-reports/:reportId/mark-submitted", tierAIntent("submit_str_report", { targetType: "str_report" }), async (req, res) => {
  if (!hasPermission(req.adminRole, "review_str")) {
    res.status(403).json({ error: "Missing permission: review_str" });
    return;
  }

  const { reportId } = req.params;
  const { notes, submissionReference: rawSubmissionReference } = req.body as { notes: string; submissionReference?: unknown };

  if (!notes) {
    res.status(400).json({ error: "notes (confirmation details — e.g. CBN reference) are required" });
    return;
  }
  // OPTIONAL: the regulator filing reference a person typed (F9, str_reports.submission_reference). CHiUBA transmits nothing; this only records what the person entered. Validated here so a bad value never fails a submission after the fact.
  let submissionReference: string | null = null;
  if (rawSubmissionReference !== undefined && rawSubmissionReference !== null && rawSubmissionReference !== "") {
    if (typeof rawSubmissionReference !== "string" || rawSubmissionReference.trim() === "" || rawSubmissionReference.trim().length > 200) {
      res.status(400).json({ error: "submissionReference must be a non-blank text of at most 200 characters" });
      return;
    }
    submissionReference = rawSubmissionReference.trim();
  }

  try {
    // select("*"), not a column list: the row may or may not have submission_reference (migration 20261214120000), and this read must work either way.
    const { data: report } = await supabase.from("str_reports").select("*").eq("id", reportId).maybeSingle();
    if (!report) {
      res.status(404).json({ error: "STR report not found" });
      return;
    }
    // RECORD-ONLY RETRY: the status change and the reference are two statements (the approved FG-04 lifecycle refuses the reference during the transition itself; a single transaction would need a database function, which is not installed). If a
    // previous call submitted the report but could not save the reference, the same request again, with the reference, saves it ONCE on the already-submitted row. It never changes the status, never overwrites a reference, and needs the same permission.
    if (report.status === "submitted" && submissionReference !== null && (report as { submission_reference?: unknown }).submission_reference == null) {
      const { data: late, error: lateError } = await supabase.from("str_reports").update({ submission_reference: submissionReference }).eq("id", reportId).eq("status", "submitted").is("submission_reference", null).select("id");
      const lateRecorded = !lateError && !!late && late.length === 1;
      await auditBestEffort({ key: newAuditKey(), actorId: req.userId, actionType: "record_str_submission_reference", targetEntityType: "str_report", targetEntityId: reportId,
        beforeState: { status: "submitted", submission_reference: null }, afterState: { status: "submitted", submissionReference, submissionReferenceRecorded: lateRecorded }, reason: notes });
      if (!lateRecorded) { res.status(500).json({ success: false, submitted: true, code: "STR_REFERENCE_NOT_RECORDED", error: "The report is submitted but the reference could not be saved. Try again." }); return; }
      res.json({ success: true, message: "STR submission reference recorded.", submissionReferenceRecorded: true });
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

    const { data: changed, error: updateError } = await supabase.from("str_reports").update({
      status:        "submitted",
      submitted_by:  req.userId,
      submitted_at:  submittedAt,
    }).eq("id", reportId).eq("status", "pending_review").select("id");
    if (updateError) throw updateError;
    if (!changed || changed.length !== 1) { res.status(409).json({ error: "This report changed while you were working. Please reload it.", code: "STR_CHANGED" }); return; }

    // The filing reference is recorded in a SECOND statement, on the already-submitted row: the approved FG-04 lifecycle (migration 20261214130000) lets submission_reference be set ONCE on a submitted report and refuses it during the status transition itself. Guarded by IS NULL so it can never overwrite. The submission above is already final, so a failure here (for example an environment without migration 20261214120000) is reported, never turned into a failed submission; the person's text is also kept in the audit record below.
    let submissionReferenceRecorded: boolean | null = null;
    if (submissionReference !== null) {
      const { data: refSet, error: refError } = await supabase.from("str_reports").update({ submission_reference: submissionReference }).eq("id", reportId).eq("status", "submitted").is("submission_reference", null).select("id");
      submissionReferenceRecorded = !refError && !!refSet && refSet.length === 1;
      if (!submissionReferenceRecorded) console.error("[STR] submission reference for " + reportId + " was NOT recorded on the row (" + (refError?.message ?? "no row matched") + "); it is in the audit record");
    }

    await auditBestEffort({ key: newAuditKey(), 
      actorId: req.userId, actionType: "submit_str_report",
      targetEntityType: "str_report", targetEntityId: reportId,
      beforeState: { status: "pending_review" },
      afterState:  { status: "submitted", ...(submissionReference !== null ? { submissionReference, submissionReferenceRecorded } : {}) },
      reason: notes,
    });

    if (submissionReferenceRecorded === false) {
      // The submission itself is final and recorded; only the reference is missing. Do NOT claim success for the whole request: say exactly what happened and how to finish.
      res.status(500).json({ success: false, submitted: true, code: "STR_REFERENCE_NOT_RECORDED", error: "The report IS marked submitted, but the filing reference could not be saved on it (it is kept in the audit record). Send the same request again with the reference to record it." });
      return;
    }
    res.json({ success: true, message: "STR report marked submitted.", ...(submissionReferenceRecorded === null ? {} : { submissionReferenceRecorded }) });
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

    const view = await recordSensitiveView({ actorId: req.userId, actionType: "view_fraud_flags", targetEntityType: "fraud_flag", metadata: { count: (data ?? []).length, status: status ?? null } });
    if (view === "lost") { res.status(503).json(VIEW_REFUSED); return; }
    res.json({ success: true, count: (data ?? []).length, flags: data ?? [], ...flagViewAudit(view) });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to fetch fraud flags" });
  }
});

router.post("/fraud/flags/:flagId/resolve", tierAIntent("resolve_fraud_flag", { targetType: "fraud_flag" }), async (req, res) => {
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
    const { data: flag, error: flagReadError } = await supabase.from("fraud_flags").select("user_id, flag_type, status").eq("id", flagId).maybeSingle();
    if (flagReadError) throw new Error(flagReadError.message);
    if (!flag) {
      res.status(404).json({ error: "Fraud flag not found" });
      return;
    }
    // FAD-02 (same pattern as the AML case routes): a decided flag is never decided again (no second audit entry, no second recovery signal), and a failed or lost write is never reported as a resolution.
    if (flag.status === "resolved") {
      res.status(409).json({ error: "This fraud flag is already resolved.", code: "FRAUD_FLAG_ALREADY_RESOLVED" });
      return;
    }
    const { data: flagChanged, error: flagUpdateError } = await supabase.from("fraud_flags").update({ status: "resolved" }).eq("id", flagId).eq("status", flag.status).select("id");
    if (flagUpdateError) throw new Error(flagUpdateError.message);
    if (!flagChanged || flagChanged.length !== 1) { res.status(409).json({ error: "This fraud flag changed while you were working. Please reload it.", code: "FRAUD_FLAG_CHANGED" }); return; }

    await auditBestEffort({ key: newAuditKey(), 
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

    await auditBestEffort({ key: newAuditKey(), 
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

    await auditBestEffort({ key: newAuditKey(), 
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

    await auditBestEffort({ key: newAuditKey(), 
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

    await auditBestEffort({ key: newAuditKey(), 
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

    const view = await recordSensitiveView({ actorId: req.userId, actionType: "view_risk_flags", targetEntityType: "risk_flag", metadata: { count: (data ?? []).length } });
    if (view === "lost") { res.status(503).json(VIEW_REFUSED); return; }
    res.json({ success: true, count: (data ?? []).length, flags: data ?? [], ...flagViewAudit(view) });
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

    await auditBestEffort({ key: newAuditKey(), 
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

router.post("/risk-flags/:flagId/resolve", tierAIntent("resolve_risk_flag", { targetType: "risk_flag" }), async (req, res) => {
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
    const { data: flag, error: flagReadError } = await supabase.from("risk_flags").select("entity_type, entity_id, status").eq("id", flagId).maybeSingle();
    if (flagReadError) throw new Error(flagReadError.message);
    if (!flag) {
      res.status(404).json({ error: "Risk flag not found" });
      return;
    }
    // FAD-02 (same pattern as the fraud-flag and AML case routes): a decided flag is never decided again, and a failed or lost write is never reported as a resolution.
    if (flag.status === "resolved") {
      res.status(409).json({ error: "This risk flag is already resolved.", code: "RISK_FLAG_ALREADY_RESOLVED" });
      return;
    }
    const { data: flagChanged, error: flagUpdateError } = await supabase.from("risk_flags").update({ status: "resolved" }).eq("id", flagId).eq("status", flag.status).select("id");
    if (flagUpdateError) throw new Error(flagUpdateError.message);
    if (!flagChanged || flagChanged.length !== 1) { res.status(409).json({ error: "This risk flag changed while you were working. Please reload it.", code: "RISK_FLAG_CHANGED" }); return; }

    await auditBestEffort({ key: newAuditKey(), 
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
// GET  /admin/roles            — list all admin roles (needs manage_admins: the list includes every role's permissions)
// POST /admin/roles            — DISABLED (403 LEGACY_ADMIN_ROUTE_DISABLED) — use /admin/staff
// POST /admin/grant            — DISABLED (403 LEGACY_ADMIN_ROUTE_DISABLED) — use /admin/staff
// POST /admin/revoke/:adminId  — DISABLED (403 LEGACY_ADMIN_ROUTE_DISABLED) — use /admin/staff

router.get("/roles", async (req, res) => {
  // Administrator authority, Step 1 (Day 27): this read used to be open to any active administrator. Role names and permission sets are administrator-management data.
  if (!hasPermission(req.adminRole, "manage_admins")) {
    res.status(403).json({ error: "Missing permission: manage_admins" });
    return;
  }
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

// Administrator authority, Step 1 (Day 27): the three legacy WRITE routes are DISABLED. They were a second, weaker way to change administrator authority next to the staff
// workflow (/admin/staff: invitations, role change, permission edit and revocation, each atomic and audited in the database):
//   POST /admin/roles               let anyone holding manage_admins create a wildcard ({"*": true}) role;
//   POST /admin/grant               had no self-grant or founder protection;
//   POST /admin/revoke/:adminUserId had no last-owner protection and ignored the result of its own update.
// Every caller, including a wildcard holder, now receives HTTP 403 with the ONE machine-readable code LEGACY_ADMIN_ROUTE_DISABLED; nothing is read or written. Use /admin/staff/*.
// The three paths stay registered on purpose so the answer is an explicit, stable refusal (not an accidental 404) and no alias or duplicate handler can reappear unnoticed.
export const LEGACY_ADMIN_ROUTE_DISABLED = "LEGACY_ADMIN_ROUTE_DISABLED";
const legacyAdminWriteDisabled = (_req: import("express").Request, res: import("express").Response): void => {
  res.status(403).json({
    error: "This legacy administrator route is disabled. Use the staff administration routes under /admin/staff.",
    code: LEGACY_ADMIN_ROUTE_DISABLED,
  });
};
router.post("/roles", legacyAdminWriteDisabled);
router.post("/grant", legacyAdminWriteDisabled);
router.post("/revoke/:adminUserId", legacyAdminWriteDisabled);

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
router.post("/broadcasts", tierAIntent("platform_broadcast", { targetType: "broadcast" }), async (req, res) => {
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

    await auditBestEffort({ key: newAuditKey(), 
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
    await auditAsync({ key: newAuditKey(),  actorId: req.userId!, actionType: "intelligence_readiness_evaluated", targetEntityType: "intelligence_activation", reason: "readiness evaluation",   // no targetEntityId: admin_actions.target_entity_id is a uuid and there is no single entity
       metadata: { mechanismEnabled: isActivationMechanismEnabled(), outcomes: out.results.map(r => ({ consumer: r.consumer, ready: r.ready, applied: r.applied.outcome })) } });
    res.json({ success: true, mechanismEnabled: isActivationMechanismEnabled(), results: out.results.map(r => ({ consumer: r.consumer, ready: r.ready, conditions: r.conditions, applied: r.applied })) });
  } catch (err: unknown) { res.status(500).json({ error: err instanceof Error ? err.message : "Failed to evaluate readiness" }); }
});

// W7 (Day 82): request / approve / reject / cancel / inspect / consume the single-use authorisation to debit a restricted wallet. Needs the explicit authorise_frozen_debit key on every route.
router.use("/frozen-debit", frozenDebitRoutes);

export default router;
