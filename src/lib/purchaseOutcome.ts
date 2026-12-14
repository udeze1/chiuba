// What a 2xx answer from POST /utilities/airtime|data actually means.
//
// The routes answer 2xx for more than "the purchase succeeded": a purchase held
// for security review is 202 (requiresManualReview, nothing debited, nothing
// sent), and a retried request with an idempotency key already used answers
// with the ORIGINAL attempt's state — pending (202), failed (200, success:false)
// or reversed (200). The success screen may only appear for a real success.
export type PurchaseResponse = {
  success?: boolean;
  status?: string;
  requiresManualReview?: boolean;
  requiresRetry?: boolean;
  idempotentReplay?: boolean;
  message?: string;
};

export type PurchaseOutcome =
  | { kind: "success" }
  // Not finished, not failed: nothing to retry; the customer should look at History.
  | { kind: "pending"; message: string }
  // Did not complete: safe to try again as a new purchase.
  | { kind: "failed"; message: string };

export function describePurchaseOutcome(r: PurchaseResponse | null | undefined): PurchaseOutcome {
  if (!r) return { kind: "failed", message: "We couldn't confirm this purchase. Check History before trying again." };

  if (r.requiresManualReview) {
    return {
      kind: "pending",
      message: "Your purchase has been held for a quick security review. No money has left your wallet. Check History for its status.",
    };
  }
  if (r.status === "reversed") {
    return { kind: "failed", message: "This purchase couldn't be completed and the money was returned to your wallet. You can try again." };
  }
  if (r.success === false || r.requiresRetry || r.status === "failed") {
    return { kind: "failed", message: "This purchase didn't go through. Check History to confirm before you try again." };
  }
  if (r.status === "pending" || r.status === "processing") {
    return { kind: "pending", message: "This purchase is still processing. Check History before trying again so you aren't charged twice." };
  }
  return { kind: "success" };
}
