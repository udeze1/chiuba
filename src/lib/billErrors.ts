import { ApiError } from "./apiClient";

// The idempotent-replay branch of every /utilities/* route (a duplicate
// request carrying the same idempotency key, e.g. a network-layer retry)
// returns { idempotentReplay: true } WITHOUT newBalance — the one field the
// non-replay success path always includes. Falls back to a fresh
// GET /wallet/balance rather than crash the success screen's arithmetic on
// undefined, or silently show a stale pre-payment number.
export async function resolvePostPaymentBalance(
  resultBalance: number | undefined,
  refetchBalance: () => Promise<number | null>,
  priorBalance: number | null
): Promise<number> {
  if (resultBalance != null) return resultBalance;
  const fresh = await refetchBalance();
  return fresh ?? priorBalance ?? 0;
}

// Differentiates payment failures instead of one generic "Transaction
// failed" for every cause — matches how the backend itself already
// distinguishes them (insufficient funds is a clean 400, a rule-engine block
// is a 403 with its own reason, a provider failure is a 502/500 after the
// funds were already reversed). A network drop never reaches the backend at
// all, so it's handled separately here.
export function describePaymentError(err: unknown): { tone: "warning" | "error"; message: string } {
  if (err instanceof ApiError) {
    if (err.status === 400) {
      return { tone: "warning", message: err.message };
    }
    if (err.status === 403) {
      return { tone: "warning", message: err.message };
    }
    if (err.status === 502 || err.status === 503) {
      return {
        tone: "error",
        message: "The provider couldn't complete this right now. If any money was taken, it's already been reversed to your wallet.",
      };
    }
    return { tone: "error", message: err.message };
  }
  return {
    tone: "error",
    message: "Couldn't reach CHiUBA. Check your connection and try again.",
  };
}
