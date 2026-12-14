import type { Request, Response, NextFunction, RequestHandler } from "express";
import { ENABLE_PUBLIC_GROUP_JOINING } from "../config/groupSavingsConfig";

// Launch policy: no self-service joining. A person becomes a member only when a
// group leader invites them and they accept, or through an approved migration.
// Gates POST /groups/join, POST /groups/join-request and approving a join
// request, so an old pending request cannot be used to get in either. The route
// code underneath is untouched and returns when the flag is flipped.
export const blockIfPublicJoiningDisabled: RequestHandler = (
  _req: Request,
  res: Response,
  next: NextFunction
): void => {
  if (ENABLE_PUBLIC_GROUP_JOINING) {
    next();
    return;
  }

  res.status(403).json({
    error: "Joining a group by code isn't available. Ask the group's leader to invite you.",
    code:  "PUBLIC_GROUP_JOINING_DISABLED",
  });
};
