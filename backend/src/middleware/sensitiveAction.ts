import type { Request, Response, NextFunction, RequestHandler } from "express";
import { requireBoundDevice } from "./requireBoundDevice";
import { requirePinVerified } from "./requirePinVerified";
import { requireDeviceSignature } from "./requireDeviceSignature";
import { requireRecentPin } from "./requireRecentPin";

// FG-35 / FG-40 (founder, 9 December 2026): sensitive ACCOUNT and GROUP actions must be proven on the server, not only asked for by the app. This adds NO new mechanism: it is the same four checks, in the
// same order, that already protect contributions (routes/groups.ts), so each one keeps its own meaning:
//   1. requireBoundDevice      the session belongs to this customer's currently bound phone
//   2. requirePinVerified      the Login PIN was verified for THIS session, for the current PIN version and the bound phone
//   3. requireDeviceSignature  the request is signed by the bound phone's key (single-use challenge: a copied request cannot be replayed)
//   4. requireRecentPin        that verification is at most 15 minutes old, read from the server's own record (auth_session_proofs.pin_verified_at); no client time is ever used
// The LOGIN PIN is used, not the Transaction PIN: the Transaction PIN authorises one specific payment (it is bound to the payment's amount, recipient and idempotency key), which none of these actions is.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyHandler = RequestHandler<any, any, any, any>;      // `any` route parameters, so a route with :groupId keeps the parameter type it had before these guards were chained
export const sensitiveActionGuards: AnyHandler[] = [requireBoundDevice, requirePinVerified, requireDeviceSignature, requireRecentPin];

/** Runs the same guards, in order, but only when `applies(req)` is true (for one route that carries a protected and an unprotected case). A guard that answers the request ends the chain. */
export function sensitiveActionGuardsWhen(applies: (req: Request) => boolean, guards: AnyHandler[] = sensitiveActionGuards): AnyHandler {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!applies(req)) { next(); return; }
    const step = (i: number): void => {
      if (i >= guards.length) { next(); return; }
      Promise.resolve(guards[i](req, res, (err?: unknown) => { if (err) next(err); else step(i + 1); })).catch(next);
    };
    step(0);
  };
}
