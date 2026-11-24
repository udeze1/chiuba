// Day 100: operator wording for the money-return model. A refund credit is a REFUND POSTED, never a successful outgoing payment; the original that was refunded reads "reversed (refunded)".
// Presentation only: it reads the existing type, status and metadata; it changes no data and no API contract.
const REFUND_TYPES = new Set(["reversal", "fee_reversal", "refund"]);

export const isRefundRow = (type: string): boolean => REFUND_TYPES.has(type);

export function operatorStatusLabel(type: string, status: string): string {
  if (isRefundRow(type) && status === "success") return "refund posted";
  if (status === "reversed") return "reversed (refunded)";
  return status;
}

/** How a related row is described next to the transaction being viewed. */
export function relationLabel(kind: "original" | "follow-on", relatedType: string): string {
  if (kind === "original") return "Original payment";
  return isRefundRow(relatedType) ? "Refund" : "Follow-on";
}

/** The two metadata flags the backend uses for "a person must look at this" (requiresManualReview, and the Day 99/100 successAfterReversal contradiction). */
export function investigationNote(metadata: Record<string, unknown> | null | undefined): string | null {
  const m = metadata ?? {};
  if (m.successAfterReversal) return "Under investigation: the provider reported this payment as successful after the customer was already refunded. The refund stays. Do not refund again, debit the customer or resend; investigate provider-side recovery or settlement.";
  if (m.requiresManualReview === true) return "Under investigation: this payment is held for a person to review.";
  return null;
}

/** The provider outcome the resolver recorded on a payment, in operator words ("not recorded" when the payment never needed one). */
export function providerOutcomeLabel(metadata: Record<string, unknown> | null | undefined): string {
  switch ((metadata ?? {}).providerOutcome) {
    case "unknown": return "unknown (awaiting the provider)";
    case "resolved_success": return "confirmed paid";
    case "resolved_failed": return "confirmed not paid";
    default: return "not recorded";
  }
}

/** DR-OW3: a fee that could not be collected after a confirmed withdrawal (open), or that was written off. The payment itself stays successful. */
export function feeExceptionNote(metadata: Record<string, unknown> | null | undefined): string | null {
  const fc = ((metadata ?? {}) as { feeCollection?: { status?: string; expectedFee?: number; amount?: number } }).feeCollection;
  if (!fc) return null;
  const amt = Number(fc.expectedFee ?? fc.amount ?? 0).toLocaleString("en-NG");
  if (fc.status === "failed") return `Fee not collected: the payment succeeded but its fee of ₦${amt} could not be collected. It is recorded for reconciliation; nothing is debited from the customer later unless terms allow it.`;
  if (fc.status === "written_off") return `Fee written off: the uncollected fee of ₦${amt} was written off by an authorised decision. No money moved.`;
  return null;
}
