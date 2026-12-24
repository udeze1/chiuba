import type { Request, Response, NextFunction } from "express";
import { peppersOrNull, sessionIdOf, sessionPinState } from "../lib/pinService";

// FAIL-CLOSED PIN gate for every money-movement route (chained after requireBoundDevice). A session may move money only if the server has verified this customer's account PIN
// for THIS session: after the phone code, on the bound device, for the current PIN version. There is deliberately no pass-through:
//   * no PIN secret configured on the server        -> 503  (PIN_UNAVAILABLE)
//   * the account has no server-side PIN yet         -> 403  (PIN_ENROLMENT_REQUIRED)   the app enrols it (new customer) or migrates the existing PIN from a trusted device
//   * the PIN is not verified for this session       -> 403  (PIN_VERIFICATION_REQUIRED) the app asks for the PIN and verifies it with the server
// Any lookup error also blocks.
export async function requirePinVerified(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    if (!peppersOrNull()) { res.status(503).json({ error: "This isn't available right now. Please try again shortly.", code: "PIN_UNAVAILABLE" }); return; }
    const state = await sessionPinState(req.userId!, sessionIdOf(req.headers.authorization));
    if (!state.enrolled) { res.status(403).json({ error: "Please set up your PIN to continue.", code: "PIN_ENROLMENT_REQUIRED" }); return; }
    if (!state.verifiedThisSession) { res.status(403).json({ error: "Please enter your PIN to continue.", code: "PIN_VERIFICATION_REQUIRED" }); return; }
    next();
  } catch (err) {
    console.error("[PIN] verification state lookup failed (blocking):", err instanceof Error ? err.message : err);
    res.status(503).json({ error: "We couldn't check your PIN just now. Please try again.", code: "PIN_UNAVAILABLE" });
  }
}
