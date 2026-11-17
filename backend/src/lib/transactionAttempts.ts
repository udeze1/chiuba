import { supabase } from "./supabase";
import { ProviderNotSentError, ProviderOutcomeUnknownError } from "./payments/PaymentProvider";

// transaction_attempts existed with a UNIQUE(transaction_id, attempt_number)
// constraint and an admin endpoint reading it, but nothing ever wrote to it —
// every provider (VFD) call in the app was a single, untracked shot. This is
// the one place a provider call happens now: records an attempt row before
// calling and updates it with the real outcome after.
//
// RETRY POLICY (D2, 2026-10-25). A call is retried ONLY when it provably never
// left CHiUBA (ProviderNotSentError): the provider cannot have acted, so a
// second try cannot pay twice. Any other thrown error (timeout, dropped
// connection, 5xx, unreadable answer) means the provider MAY have acted, and
// resending a payment that may already have gone through could pay the
// recipient twice. Until the provider confirms it de-duplicates on our
// reference (VFD question Q8), an ambiguous failure is never retried; it is
// surfaced as ProviderOutcomeUnknownError and verified with a status check.
// A result whose status is "pending" is likewise recorded as unknown, not failed.
// An explicit decline is returned as-is and not retried (the same "no" again).

export type ProviderCallResult = { success: boolean; message?: string; status?: string; [key: string]: unknown };

const DEFAULT_MAX_ATTEMPTS = 2;

export async function callProviderWithAttempts<T extends ProviderCallResult>(
  transactionId: string,
  call: () => Promise<T>,
  maxAttempts: number = DEFAULT_MAX_ATTEMPTS
): Promise<T> {
  let lastThrown: unknown = null;

  for (let attemptNumber = 1; attemptNumber <= maxAttempts; attemptNumber++) {
    // The insert can also THROW (network failure, no answer at all) instead of returning an error. Either way the provider has not been called yet, so both are the same definite "not sent".
    // (If the lost answer was a committed insert, an unused "initiated" attempt row exists; it is harmless and visible to the audit detector.)
    let attempt: { id: string } | null = null; let insertError: { message?: string } | null = null;
    try {
      const r = await supabase.from("transaction_attempts").insert({ transaction_id: transactionId, attempt_number: attemptNumber, status: "initiated" }).select("id").single();
      attempt = (r.data as { id: string } | null) ?? null; insertError = r.error as { message?: string } | null;
    } catch (e) { insertError = { message: e instanceof Error ? e.message : String(e) }; }

    if (insertError || !attempt) {
      // FAIL CLOSED (2026-11-11). This used to proceed with the call "unlogged". That made "debited, no attempt record" mean EITHER "never submitted" OR "submitted but the
      // record was lost", and nobody could tell which (the 16 test withdrawals on Chiuba-dev are the harmless version of that ambiguity). A money-moving call is now made ONLY after
      // its attempt row is durably written, so no attempt row means the provider was provably never called. The error is ProviderNotSentError, which the outward-payment path treats as
      // a definite "not sent": the debit is reversed through the existing failure path and the customer can simply try again. Nothing is sent, nothing is guessed.
      console.error("[TRANSACTION_ATTEMPTS] attempt could not be recorded; refusing to call the provider:", insertError?.message);
      throw new ProviderNotSentError("The payment was not sent because its attempt could not be recorded");
    }

    try {
      await supabase.from("transaction_attempts").update({ status: "validated" }).eq("id", attempt.id);
      const result = await call();

      if (result.success && result.status !== "pending") {
        await supabase.from("transaction_attempts").update({ status: "completed", metadata: { response: result } }).eq("id", attempt.id);
        return result;
      }

      if (result.status === "pending") {
        await supabase.from("transaction_attempts").update({
          status: "unknown", error_code: "PROVIDER_PENDING", error_message: result.message ?? "Provider accepted the request but has not finished",
          metadata: { response: result },
        }).eq("id", attempt.id);
        return result; // the caller keeps the payment pending; never retried
      }

      await supabase.from("transaction_attempts").update({
        status: "failed",
        error_code: "PROVIDER_DECLINED",
        error_message: result.message ?? "Provider declined the request",
        metadata: { response: result },
      }).eq("id", attempt.id);
      return result; // explicit decline — not retried
    } catch (err) {
      lastThrown = err;
      const message = err instanceof Error ? err.message : "Unknown provider error";
      const neverSent = err instanceof ProviderNotSentError;
      await supabase.from("transaction_attempts").update({
        status: neverSent ? "failed" : "unknown",
        error_code: neverSent ? "PROVIDER_NOT_SENT" : "PROVIDER_OUTCOME_UNKNOWN",
        error_message: message,
      }).eq("id", attempt.id);

      if (!neverSent) throw new ProviderOutcomeUnknownError(message, err); // may have been paid: do NOT resend
      if (attemptNumber < maxAttempts) {
        await delay(300 * attemptNumber); // linear backoff, safe: nothing was sent
        continue;
      }
      throw err;
    }
  }
  throw lastThrown;
}

function delay(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
