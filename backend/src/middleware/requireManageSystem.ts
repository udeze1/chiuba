import type { Request, Response, NextFunction } from "express";
import { hasPermission, logAdminAction } from "../lib/security";
import { runInBackground } from "../lib/backgroundTask";

// Gate for mutating operational endpoints (run a job, trigger the scheduler,
// run reconciliation, resolve a mismatch, snapshot treasury, run analytics).
// Needs req.adminRole, so it must run after requireAdmin. Every attempt, allowed
// or refused, is written to admin_actions.
export async function requireManageSystem(req: Request, res: Response, next: NextFunction): Promise<void> {
  const path = req.originalUrl.split("?")[0];
  if (!hasPermission(req.adminRole, "manage_system")) {
    // Awaited: a refusal must be on record before the caller is told no.
    await logAdminAction({
      actorId: req.userId, actionType: "system_operation_denied", targetEntityType: "system",
      reason: "Missing permission: manage_system", metadata: { method: req.method, path },
    });
    res.status(403).json({ error: "Missing permission: manage_system" });
    return;
  }
  res.on("finish", () => {
    // Runs after the response is sent, so it cannot be awaited by the request. Critical: the admin audit trail must not fail quietly.
    runInBackground("admin-action-log", () => logAdminAction({
      actorId: req.userId, actionType: "system_operation", targetEntityType: "system",
      metadata: { method: req.method, path, status: res.statusCode },
    }), { critical: true });
  });
  next();
}
