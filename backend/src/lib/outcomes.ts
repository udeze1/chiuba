import { supabase } from "./supabase";

export type OperationType =
  | "deposit" | "withdrawal" | "transfer"
  | "contribution" | "payout"
  | "airtime" | "data" | "bill";

export type ProductType = "daily_utilities" | "group_savings";
export type FrictionType = "retry" | "manual_review" | "extended_recovery" | "provider_switch" | "reversal";
export type RecoveryType = "self_recovered" | "admin_assisted" | "system_reversed" | "emergency_fund" | "peer_assisted" | "written_off";
export type SocialResolutionType = "leader_waived" | "peer_covered" | "emergency_fund" | "group_vote";

export type RecordOutcomeParams = {
  transactionId: string;
  operationType: OperationType;
  product: ProductType;
  status: "success" | "failed" | "reversed" | "recovered" | "pending_review" | "pending";
  amount: number;
  happyPath?: boolean;
  attemptCount?: number;
  resolutionHours?: number;
  frictionType?: FrictionType;
  recoveryType?: RecoveryType;
  requiresManualReview?: boolean;
  manualReviewReason?: string;
  sociallyResolved?: boolean;
  socialResolutionType?: SocialResolutionType;
  metadata?: Record<string, unknown>;
};

// Records the final resolved state of every financial operation.
// Never throws — outcome failure must never block the primary operation.
export async function recordOutcome(params: RecordOutcomeParams): Promise<void> {
  const {
    transactionId,
    operationType,
    product,
    status,
    amount,
    happyPath = status === "success",
    attemptCount = 1,
    resolutionHours,
    frictionType,
    recoveryType,
    requiresManualReview = false,
    manualReviewReason,
    sociallyResolved,
    socialResolutionType,
    metadata = {},
  } = params;

  const { error } = await supabase.from("operational_outcomes").insert({
    transaction_id: transactionId,
    correlation_id: transactionId,
    operation_type: operationType,
    product,
    status,
    happy_path: happyPath,
    attempt_number: attemptCount,
    total_amount: amount,
    net_amount: amount,
    resolved_at: new Date().toISOString(),
    resolved_by: null,
    resolution_hours: resolutionHours ?? null,
    friction_type: frictionType ?? null,
    recovery_type: recoveryType ?? null,
    suspense_flagged: requiresManualReview,
    manual_review_reason: manualReviewReason ?? null,
    socially_resolved: sociallyResolved ?? null,
    social_resolution_type: socialResolutionType ?? null,
    is_final: true,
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
