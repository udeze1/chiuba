import type { Request, Response, NextFunction } from "express";
import { randomUUID } from "node:crypto";
import { hasPermission } from "../lib/security";
import { auditBestEffort, auditIntentFirst, auditCompletion, type AuditParams } from "../lib/auditReliable";

// Gate for mutating operational endpoints (run a job, trigger the scheduler,
// run reconciliation, resolve a mismatch, snapshot treasury, run analytics).
// Needs req.adminRole, so it must run after requireAdmin. Every attempt, allowed
// or refused, is written to admin_actions.
//
// Stage 3 (Batch 3, founder Decision 5):
//   - an ALLOWED system operation is Tier A, durable intent-first: the intent row is persisted BEFORE the operation runs; if it cannot be, the operation is refused (503) and never runs.
//     A completion row (HTTP status) is written when the response finishes (never throws; a failure goes to the durable fallback and alerts).
//   - a REFUSED attempt (system_operation_denied) is Tier B (moved from A by the founder's swap): the refusal is never blocked or silent: a failed audit write goes to the durable fallback and alerts.
export async function requireManageSystem(req: Request, res: Response, next: NextFunction): Promise<void> {
  const path = req.originalUrl.split("?")[0];
  if (!hasPermission(req.adminRole, "manage_system")) {
    await auditBestEffort({
      actorId: req.userId, actionType: "system_operation_denied", targetEntityType: "system",
      reason: "Missing permission: manage_system", metadata: { method: req.method, path },
      key: `system_operation_denied:${req.userId}:${randomUUID()}`,
    });
    res.status(403).json({ error: "Missing permission: manage_system" });
    return;
  }
  const p: AuditParams = {
    actorId: req.userId, actionType: "system_operation", targetEntityType: "system", metadata: { method: req.method, path },
    key: `system_operation:${req.userId}:${randomUUID()}`,
  };
  const intent = await auditIntentFirst(p);
  if (!intent.ok) {
    res.status(503).json({ error: "This operation could not be recorded, so it was not run. Please try again.", code: "AUDIT_UNAVAILABLE" });
    return;
  }
  res.on("finish", () => { auditCompletion(p, res.statusCode < 400 ? "completed" : "failed", { http: res.statusCode }).catch(e => console.error("[AUDIT] completion record failed:", (e as Error).message)); });
  next();
}
