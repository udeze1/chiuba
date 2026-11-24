import type { Request, Response, NextFunction } from "express";
import { getBoundDevice } from "../lib/deviceBinding";
import { sessionIdOf } from "../lib/pinService";
import { canonicalPayment, paymentHash, consumeAuthorisationDetailed, type AuthPurpose } from "../lib/transactionAuth";
import { isValidIdempotencyKey } from "../lib/strictIdempotencyKey";

export const TRANSACTION_AUTH_HEADER = "X-Transaction-Authorisation";

// FAIL-CLOSED gate for every customer-initiated payment: external transfers (withdraw), Chiuba-to-Chiuba transfers, airtime, data, bills and scheduled airtime. Chained after the session,
// device, login-PIN and device-signature checks. It computes the hash of the payment ACTUALLY in this request (amount, recipient/beneficiary, idempotency key, plus the customer, session and
// bound device) and consumes the authorisation in one atomic database step. A missing, expired, replayed, mismatched (changed amount/recipient/key), other-session, other-device or already
// used authorisation stops the request before the route runs. A repeat of the SAME request within 10 minutes (a network retry) is let through so the route's own idempotency replay answers it;
// it cannot create a second payment because the idempotency key is the same.
// Not applied to: deposits (receiving money), group contributions and Emergency Fund repayments (not in the approved list; automated contributions never prompt), or system jobs.
// TRANSACTION_AUTH_ENFORCED=false is a development-only switch; the production boot gate refuses to start with it set.
export function requireTransactionAuthorisation(purpose: AuthPurpose) {
  return async function gate(req: Request, res: Response, next: NextFunction): Promise<void> {
    if (process.env.TRANSACTION_AUTH_ENFORCED === "false") { next(); return; }
    try {
      const authId = req.header(TRANSACTION_AUTH_HEADER);
      if (!authId) { res.status(403).json({ error: "Please confirm this payment with your Transaction PIN.", code: "TRANSACTION_AUTH_REQUIRED" }); return; }
      const idempotencyKey = (req.body as { idempotencyKey?: unknown } | undefined)?.idempotencyKey;
      const payment = canonicalPayment(purpose, req.body);
      // LR-057 / OW-83 (Day 15): the SAME strict rule as /groups/contribute and /wallet/deposit (lib/strictIdempotencyKey.ts): a missing, null, non-string, empty, whitespace-only, over-long or badly-formed key is refused here,
      // never repaired, trimmed or replaced. The exact key is what paymentHash() binds, so nothing about it may change after this point.
      if (!isValidIdempotencyKey(idempotencyKey) || !payment) { res.status(400).json({ error: "We couldn't read that payment. Please try again.", code: "TRANSACTION_AUTH_INVALID_REQUEST" }); return; }
      const sessionId = sessionIdOf(req.headers.authorization);
      const device = await getBoundDevice(req.userId!);
      if (!sessionId || !device) { res.status(403).json({ error: "This phone isn't set up yet.", code: "DEVICE_NOT_BOUND" }); return; }
      const { outcome, method } = await consumeAuthorisationDetailed({ authId, userId: req.userId!, sessionId, deviceId: device.device_id, hash: paymentHash(payment, { userId: req.userId!, sessionId, deviceId: device.device_id, idempotencyKey }), idempotencyKey });
      if (outcome === "consumed" || outcome === "replay_of_same_request") {
        // what the route may need as evidence of WHICH approval allowed this request (a recurring instruction keeps it; see scheduledPayments.ts)
        res.locals.transactionAuthorisation = { authId, method, idempotencyKey, replay: outcome === "replay_of_same_request" };
        next(); return;
      }
      if (outcome === "error") { res.status(503).json({ error: "This isn't available right now. Please try again shortly.", code: "TRANSACTION_AUTH_UNAVAILABLE" }); return; }
      res.status(403).json({ error: "Please confirm this payment again with your Transaction PIN.", code: "TRANSACTION_AUTH_INVALID", reason: outcome });
    } catch (err) {
      console.error("[TX_AUTH] authorisation check failed (blocking):", err instanceof Error ? err.message : err);
      res.status(503).json({ error: "This isn't available right now. Please try again shortly.", code: "TRANSACTION_AUTH_UNAVAILABLE" });
    }
  };
}
