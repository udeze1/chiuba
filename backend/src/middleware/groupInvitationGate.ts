import type { Request, Response, NextFunction, RequestHandler } from "express";
import { ENABLE_GROUP_INVITATIONS } from "../config/groupSavingsConfig";

// Feature flag for the leader-invitation subsystem: invitation LINKS a leader creates
// (lib/groupInvitationLinks.ts), the phone invite, and a person's own pending
// invitations (list / accept / decline). Self-service joining by code is a separate
// switch (publicJoiningGate.ts) and is OFF at launch. Turn this on only after
// admit_member_atomic and group_invitation_links have been applied (see
// docs/GROUP_ADMISSION_MIGRATION_RENEWAL_IMPLEMENTATION.md). Off, the routes
// answer 404.
export const blockIfInvitationsDisabled: RequestHandler = (
  _req: Request,
  res: Response,
  next: NextFunction
): void => {
  if (ENABLE_GROUP_INVITATIONS) {
    next();
    return;
  }

  res.status(404).json({
    error: "Group invitations aren't available yet.",
    code:  "GROUP_INVITATIONS_DISABLED",
  });
};
