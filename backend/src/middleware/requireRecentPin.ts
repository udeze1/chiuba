import type { Request, Response, NextFunction } from "express";
import { getProof, sessionIdOf } from "../lib/pinService";

// FG-40: chain AFTER requirePinVerified (PIN version, bound phone) and requireDeviceSignature; adds only the AGE of that proof, on the server's clock.
// Window approved by the founder on 7 December 2026: 15 minutes.
export const RECENT_PIN_MS = 15 * 60_000;
const CLOCK_SKEW_MS = 60_000;      // two server clocks may differ slightly; anything further in the future is refused

export async function requireRecentPin(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const sid = sessionIdOf(req.headers.authorization);
    const proof = sid ? await getProof(sid) : null;
    const at = proof && proof.user_id === req.userId && proof.pin_verified_at ? new Date(proof.pin_verified_at).getTime() : NaN;
    const age = Date.now() - at;
    if (!(age >= -CLOCK_SKEW_MS && age <= RECENT_PIN_MS)) { res.status(403).json({ error: "Please enter your PIN to continue.", code: "PIN_VERIFICATION_REQUIRED" }); return; }
    next();
  } catch (err) {
    console.error("[PIN] recent-proof lookup failed (blocking):", err instanceof Error ? err.message : err);
    res.status(503).json({ error: "We couldn't check your PIN just now. Please try again.", code: "PIN_UNAVAILABLE" });
  }
}
