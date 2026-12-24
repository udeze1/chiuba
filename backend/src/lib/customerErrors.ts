import type { Request, Response } from "express";
import { logger } from "./logger";
import { ProviderNotSentError } from "./payments/PaymentProvider";

// A failure while talking to the payment provider must never put the provider's own error text in front of a customer (internal paths, status codes, upstream
// wording). The customer gets a short, safe sentence and a reference (the request id); the technical detail goes to the structured log, where the logger's redaction
// removes tokens and secrets, together with the same request id so support can find it. This changes only the MESSAGE: no status of any transaction, balance, fee or ledger entry.
export const PROVIDER_UNREACHABLE_MESSAGE = "We couldn't reach our payment partner right now. Nothing was charged. Please try again in a few minutes.";
export const GENERIC_FAILURE_MESSAGE = "Something went wrong. Please check your transaction history before trying again.";

export function respondWithSafeProviderError(req: Request, res: Response, err: unknown, operation: string, opts: { genericMessage?: string } = {}): void {
  const notSent = err instanceof ProviderNotSentError;
  logger.error("Provider call failed (customer sees a generic message)", {
    operation, requestId: req.requestId ?? null, userId: req.userId ?? null, errorName: err instanceof Error ? err.name : typeof err,
    notSent, error: err instanceof Error ? err.message : String(err),
  });
  if (res.headersSent) return;
  if (notSent) res.status(503).json({ error: PROVIDER_UNREACHABLE_MESSAGE, code: "PROVIDER_UNAVAILABLE", requestId: req.requestId ?? null });
  else res.status(500).json({ error: opts.genericMessage ?? GENERIC_FAILURE_MESSAGE, code: "REQUEST_FAILED", requestId: req.requestId ?? null });
}

// ── Masking internal error text in customer-facing handlers ───────────────────────────────────────────────────────────────────────────────────────────
// Many handlers answer `err instanceof Error ? err.message : "fallback"`. Some messages are deliberate, customer-safe business messages the app shows as they are
// ("Insufficient funds", "That code has expired"); others are database, provider or runtime internals that were never meant for a customer. This keeps the first kind and
// replaces the second with the handler's own generic fallback, logging the raw text (the logger redacts tokens and secrets) so nothing diagnostic is lost.
const INTERNAL_TEXT = /(duplicate key|violates|constraint|relation "|column "|syntax error|invalid input syntax|PGRST\d+|permission denied|row-level security|deadlock|could not serialize|schema cache|could not find the function|ECONN|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|fetch failed|socket hang up|network error|JWT|supabase|postgres|\bpg_|\bsql\b|\bstack\b|\n\s+at |Runtime Error|\bVFD\b|status=\d|Bearer |access[_ ]?token|service[_ ]?role|undefined|\[object Object\]|Unexpected token|is not a function|Cannot read propert)/i;
export function isInternalErrorText(err: unknown): boolean {
  if (!(err instanceof Error)) return true;
  if (err instanceof TypeError || err instanceof ReferenceError || err instanceof RangeError || err instanceof SyntaxError) return true;
  const m = err.message ?? "";
  return m.length === 0 || m.length > 240 || INTERNAL_TEXT.test(m);
}
export function safeClientMessage(err: unknown, fallback: string): string {
  if (!isInternalErrorText(err)) return (err as Error).message;
  logger.warn("Internal error text withheld from the customer", { fallback, errorName: err instanceof Error ? err.name : typeof err, error: err instanceof Error ? err.message : String(err) });
  return fallback;
}
