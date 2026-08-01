import { supabase } from "./supabase";

export type OperationType =
  | "deposit" | "withdrawal" | "transfer"
  | "contribution" | "payout"
  | "airtime" | "data" | "bill"
  | "emergency_fund_repayment";

export type ProductType = "daily_utilities" | "group_savings";
export type FrictionType = "retry" | "manual_review" | "extended_recovery" | "provider_switch" | "reversal";
export type RecoveryType = "self_recovered" | "admin_assisted" | "system_reversed" | "emergency_fund" | "peer_assisted" | "written_off";
export type SocialResolutionType = "leader_waived" | "peer_covered" | "emergency_fund" | "group_vote";
export type FailureReason =
  | "insufficient_funds" | "mfb_timeout" | "mfb_rejected" | "duplicate_transaction"
  | "account_frozen" | "daily_limit_exceeded" | "weekly_limit_exceeded"
  | "system_error" | "user_cancelled" | "manual_review_rejected";

export type RecordOutcomeParams = {
  transactionId: string;
  // The real event row this outcome is the resolution of, when one exists at
  // the point recordOutcome() is called (most call sites already have it in
  // scope from their own emitEvent() call, just never threaded through).
  // Backs uq_outcomes_event_attempt, the idempotency-safety index the
  // Operational Intelligence spec calls out as "VERY IMPORTANT" — before this
  // was wired, every recordOutcome() insert left event_id NULL, so the index
  // (event_id, attempt_number) could never actually catch a duplicate.
  // Genuinely null at a few call sites where no event exists yet at this
  // point in the flow (documented inline at each one) — never fabricate one.
  eventId?: string | null;
  operationType: OperationType;
  product: ProductType;
  status: "success" | "failed" | "reversed" | "recovered" | "pending_review" | "pending";
  amount: number;
  happyPath?: boolean;
  attemptCount?: number;
  resolutionHours?: number;
  // Required by the live DB whenever status='failed' — failure_reason_
  // required_if_failed. Real, live bug found while writing this pass's own
  // verification: recordOutcome() never set this at any of its status:
  // 'failed' call sites, so every one of them was silently failing the
  // insert (confirmed live: 0 'failed'/'reversed' rows exist in 53 real
  // outcomes, despite multiple real deposit/transfer/withdrawal failure
  // paths existing in the codebase). Defaults to 'system_error' — a safe,
  // always-valid fallback — if a future 'failed' call site forgets to pass
  // one, so this exact silent-failure class can't recur even by omission.
  failureReason?: FailureReason;
  frictionType?: FrictionType;
  recoveryType?: RecoveryType;
  requiresManualReview?: boolean;
  manualReviewReason?: string;
  sociallyResolved?: boolean;
  socialResolutionType?: SocialResolutionType;
  // The admin who resolved this outcome, when one did — e.g. releasing or
  // rejecting a held withdrawal, or an admin-initiated reversal. Left
  // undefined for system-resolved outcomes (a normal success/failure with no
  // human in the loop), matching every other admin-audit field elsewhere in
  // this codebase (logAdminAction, transaction_admin_audit, etc.).
  resolvedBy?: string | null;
  metadata?: Record<string, unknown>;
};

// pending/pending_review outcomes are, by definition, not yet resolved —
// is_final=true and resolved_at=now() on a row that's still awaiting a human
// or a later retry directly contradicts the suspense-handling workflow the
// schema itself defines (suspense_flagged + a later resolution). Every other
// status is a genuine terminal state for that attempt.
function isTerminalStatus(status: RecordOutcomeParams["status"]): boolean {
  return status !== "pending" && status !== "pending_review";
}

// Records the resolved (or still-pending) state of every financial operation.
// Never throws — outcome failure must never block the primary operation.
export async function recordOutcome(params: RecordOutcomeParams): Promise<void> {
  const {
    transactionId,
    eventId = null,
    operationType,
    product,
    status,
    amount,
    happyPath = status === "success",
    attemptCount = 1,
    resolutionHours,
    failureReason,
    frictionType,
    recoveryType,
    requiresManualReview = false,
    manualReviewReason,
    sociallyResolved,
    socialResolutionType,
    resolvedBy = null,
    metadata = {},
  } = params;

  const final = isTerminalStatus(status);

  const { error } = await supabase.from("operational_outcomes").insert({
    event_id: eventId,
    transaction_id: transactionId,
    correlation_id: transactionId,
    operation_type: operationType,
    product,
    status,
    failure_reason: status === "failed" ? (failureReason ?? "system_error") : null,
    happy_path: happyPath,
    attempt_number: attemptCount,
    total_amount: amount,
    net_amount: amount,
    resolved_at: final ? new Date().toISOString() : null,
    resolved_by: final ? resolvedBy : null,
    resolution_hours: resolutionHours ?? null,
    friction_type: frictionType ?? null,
    recovery_type: recoveryType ?? null,
    suspense_flagged: requiresManualReview,
    manual_review_reason: manualReviewReason ?? null,
    socially_resolved: sociallyResolved ?? null,
    social_resolution_type: socialResolutionType ?? null,
    is_final: final,
    metadata,
  });

  if (error) {
    console.error("[AUDIT] Failed to record operational outcome — requires investigation:", {
      transactionId,
      operationType,
      status,
      error: error.message,
    });
  }
}
