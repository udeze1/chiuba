import { supabase } from "./supabase";

// transaction_attempts existed with a UNIQUE(transaction_id, attempt_number)
// constraint and an admin endpoint reading it, but nothing ever wrote to it —
// every provider (VFD) call in the app was a single, untracked shot. This is
// the one place a provider call happens now: records an attempt row before
// calling, updates it with the real outcome after, and retries a bounded
// number of times ONLY on a thrown exception (network/timeout-shaped
// failures) — never on an explicit provider decline (insufficient float,
// invalid account), since retrying an explicit "no" just gets the same "no."

export type ProviderCallResult = { success: boolean; message?: string; [key: string]: unknown };

const DEFAULT_MAX_ATTEMPTS = 2;

export async function callProviderWithAttempts<T extends ProviderCallResult>(
  transactionId: string,
  call: () => Promise<T>,
  maxAttempts: number = DEFAULT_MAX_ATTEMPTS
): Promise<T> {
  let lastThrown: unknown = null;

  for (let attemptNumber = 1; attemptNumber <= maxAttempts; attemptNumber++) {
    const { data: attempt, error: insertError } = await supabase
      .from("transaction_attempts")
      .insert({ transaction_id: transactionId, attempt_number: attemptNumber, status: "initiated" })
      .select("id")
      .single();

    if (insertError || !attempt) {
      // Attempt logging failed — proceed with the call anyway (never let
      // observability failures block a real money movement), just unlogged.
      console.error("[TRANSACTION_ATTEMPTS] insert failed:", insertError?.message);
      return call();
    }

    try {
      await supabase.from("transaction_attempts").update({ status: "validated" }).eq("id", attempt.id);
      const result = await call();

      if (result.success) {
        await supabase.from("transaction_attempts").update({ status: "completed", metadata: { response: result } }).eq("id", attempt.id);
        return result;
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
      await supabase.from("transaction_attempts").update({
        status: "failed",
        error_code: "PROVIDER_EXCEPTION",
        error_message: message,
      }).eq("id", attempt.id);

      if (attemptNumber < maxAttempts) {
        await delay(300 * attemptNumber); // linear backoff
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
