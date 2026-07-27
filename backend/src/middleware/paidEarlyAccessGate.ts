import type { Request, Response, NextFunction, RequestHandler } from "express";
import { ENABLE_PAID_EARLY_ACCESS } from "../config/groupSavingsConfig";

// Infrastructure-only feature flag — see docs/post-launch/paid-early-access.md.
// No real money moves through this gate; it exists so the interface/route
// shape is already real and can be wired to an actual payment later with no
// redesign, mirroring the same pattern groupInvitationGate.ts already uses.
export const blockIfPaidEarlyAccessDisabled: RequestHandler = (
  _req: Request,
  res: Response,
  next: NextFunction
): void => {
  if (ENABLE_PAID_EARLY_ACCESS) {
    next();
    return;
  }

  res.status(404).json({
    error: "Paid Early Access isn't available yet.",
    code:  "PAID_EARLY_ACCESS_DISABLED",
  });
};
