// What an answer from POST /groups/contribute actually means (FI-040).
//
// The route answers 2xx for more than "the contribution is recorded":
//   201 { success: true, transactionId, reference, amount, groupName, contributionStatus }  the money moved and was recorded
//   200 { success: true,  status: "success" }   a retry of a request that was already completed (idempotentReplay)
//   200 { success: false, status: "failed" | "reversed" }   a retry of a request that did not complete
//   202 { success: true, status: "processing" | "pending", transactionId, reference }   the outcome is NOT known yet
// and it throws (non-2xx, an ApiError on the client) for refusals: 409 already contributed / earlier one still being
// confirmed, 503 could not start (nothing taken), 400 / 500 other failures.
// The success message may ONLY appear when the body says so explicitly: a missing or unrecognised body is never success.

export type ContributionResponse = {
  success?: boolean;
  status?: string;
  transactionId?: string;
  reference?: string;
  amount?: number;
  groupName?: string;
  contributionStatus?: string;
  idempotentReplay?: boolean;
  message?: string;
};

export type ContributionOutcome =
  | { kind: "success"; reference?: string }
  // Not finished and not failed: the customer must NOT pay again; the group's history will show the result.
  | { kind: "processing"; reference?: string; message: string }
  // Did not complete (or could not be confirmed): says what to do next.
  | { kind: "failed"; reference?: string; message: string };

export function describeContributionOutcome(r: ContributionResponse | null | undefined): ContributionOutcome {
  if (!r || typeof r !== "object") {
    return { kind: "processing", message: "We couldn't confirm this contribution yet. Please don't pay again. Check your group's history in a moment." };
  }
  const reference = typeof r.reference === "string" ? r.reference : undefined;
  if (r.success === false || r.status === "failed" || r.status === "reversed") {
    return {
      kind: "failed", reference,
      message: r.status === "reversed"
        ? "This contribution couldn't be completed and your money was returned. You can try again."
        : "This contribution did not go through. Check your group's history to confirm before you try again.",
    };
  }
  if (r.success === true && (r.status === "pending" || r.status === "processing")) {
    return { kind: "processing", reference, message: "Your contribution is being verified. Please don't pay again. Check your group's history in a moment for the result." };
  }
  if (r.success === true && (r.status === undefined || r.status === "success")) return { kind: "success", reference };
  // Anything else (no explicit success, an unknown status) is NOT treated as success.
  return { kind: "processing", reference, message: "We couldn't confirm this contribution yet. Please don't pay again. Check your group's history in a moment." };
}

/** A request that threw. A refusal from the server (ApiError) is definite; a lost connection is NOT: the money may have moved. */
export function describeContributionError(err: unknown, isApiError: boolean, serverMessage?: string): { kind: "failed" | "processing"; message: string; definite: boolean } {
  if (isApiError) {
    return { kind: "failed", definite: true, message: `${serverMessage || "This contribution could not be completed."} If you think you paid, check your group's history before trying again.` };
  }
  return { kind: "processing", definite: false, message: "We lost the connection, so we can't tell whether your contribution went through. Please don't pay again yet. Check your group's history in a moment; if it isn't there, you can try again." };
}

/** The lines the customer sees after a CONFIRMED contribution. Cycle comes from what the customer confirmed on this screen (the server does not return it). */
export function contributionReceipt(p: { amount: number; groupName: string; cycle?: number | null; reference?: string }): string {
  const lines = [`₦${p.amount.toLocaleString()} has been added to ${p.groupName}'s pool.`];
  if (p.cycle !== undefined && p.cycle !== null) lines.push(`Cycle: ${p.cycle}`);
  if (p.reference) lines.push(`Reference: ${p.reference}`);
  return lines.join("\n");
}

/**
 * Whether the next tap on Pay may use a NEW idempotency key. After an unknown outcome (lost connection, still processing) the SAME key
 * must be kept: a retry then returns the original attempt instead of creating a second one. A new key is only for a new attempt after a
 * definite result (a refusal, or a confirmed failure).
 */
export function mayRenewIdempotencyKey(last: "none" | "success" | "processing" | "failed-definite" | "unknown"): boolean {
  return last === "none" || last === "success" || last === "failed-definite";
}
