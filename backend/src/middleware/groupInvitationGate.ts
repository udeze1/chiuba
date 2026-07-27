import type { Request, Response, NextFunction, RequestHandler } from "express";
import { ENABLE_GROUP_INVITATIONS } from "../config/groupSavingsConfig";

// MVP feature flag — the targeted "leader invites a specific phone number,
// they accept/decline" subsystem is deferred post-launch (see
// docs/post-launch/invitation-network-and-emergency-loans.md). This does NOT gate the
// plain shareable invite-code + POST /groups/join self-serve path, which
// stays live — that's the "everyone may join" MVP join mechanism, not part
// of this flag. Preserves the existing route code untouched underneath so
// it can be switched back on later with a config flip, no rebuild.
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
    error: "Group invitations aren't available yet. Share your group's invite link instead.",
    code:  "GROUP_INVITATIONS_DISABLED",
  });
};
