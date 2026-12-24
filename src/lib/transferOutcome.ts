// What a 2xx answer from POST /wallet/transfer and POST /wallet/withdraw actually means.
//
// The routes answer 2xx for more than "the money moved": a withdrawal held for security review is 202
// (requiresManualReview, nothing debited, nothing sent); a withdrawal whose bank result is not known yet is 202
// (status "processing": the money is debited and the bank may have paid); and a retried request with an
// idempotency key already used answers with the ORIGINAL attempt's state: pending (202), failed (200,
// success:false) or reversed (200). The success screen may only appear for a real success. In particular a
// "processing" transfer must tell the customer NOT to try again, because trying again could pay twice.
export type TransferResponse = {
  success?: boolean;
  status?: string;
  requiresManualReview?: boolean;
  requiresRetry?: boolean;
  idempotentReplay?: boolean;
  reference?: string;
  message?: string;
};

export type TransferOutcome =
  | { kind: "success" }
  // Not finished, not failed: nothing to retry; the customer should look at History.
  | { kind: "pending"; title: string; message: string }
  // Did not complete: safe to try again as a new transfer.
  | { kind: "failed"; message: string };

export function describeTransferOutcome(r: TransferResponse | null | undefined): TransferOutcome {
  if (!r) return { kind: "failed", message: "We couldn't confirm this transfer. Check History before you try again." };

  if (r.requiresManualReview) {
    return {
      kind: "pending",
      title: "Transfer under review",
      message: "Your transfer has been held for a quick security review. No money has left your wallet. Check History for its status.",
    };
  }
  if (r.status === "reversed") {
    return { kind: "failed", message: "This transfer couldn't be completed and the money was returned to your wallet. You can try again." };
  }
  if (r.success === false || r.requiresRetry || r.status === "failed") {
    return { kind: "failed", message: "This transfer didn't go through. Check History to confirm before you try again." };
  }
  if (r.status === "pending" || r.status === "processing") {
    return {
      kind: "pending",
      title: "Transfer processing",
      message: "Your transfer is being processed. Please do not try again, or you could be charged twice. Check History for the result. If it did not go through, your money will be returned.",
    };
  }
  return { kind: "success" };
}
