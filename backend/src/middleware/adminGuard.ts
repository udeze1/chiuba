import type { Express, Request, Response, NextFunction } from "express";
import { authMiddleware, requireAdmin } from "./auth";
import { adminLimiter } from "./rateLimiter";
import { requireManageSystem } from "./requireManageSystem";

// The admin guard chain, in ONE place so the running server and the tests use
// exactly the same wiring.
//
// 1. Every ops/internal path needs a valid JWT, an active admin_users row and
//    (when required) a second factor: authMiddleware, requireAdmin, adminLimiter.
// 2. Mutating operations on the job/analytics/reconciliation/treasury paths
//    additionally need the manage_system permission, and every attempt, allowed
//    or refused, is written to admin_actions. Reads stay open to any active admin.
//
// Must be installed BEFORE the route handlers so every matching route inherits it.
export const ADMIN_GUARDED_PATHS = ["/treasury", "/reconciliation", "/events", "/scheduler", "/analytics", "/admin", "/system", "/maintenance"];
export const MANAGE_SYSTEM_PATHS = ["/events", "/reconciliation", "/treasury", "/analytics", "/scheduler"];

export function installAdminGuards(app: Express): void {
  app.use(ADMIN_GUARDED_PATHS, authMiddleware, requireAdmin, adminLimiter);
  app.use(MANAGE_SYSTEM_PATHS, (req: Request, res: Response, next: NextFunction) => {
    if (req.method === "GET" || req.method === "HEAD" || req.method === "OPTIONS") return next();
    // Express 5 does not wait for a promise returned from a plain middleware, so a rejection here must be sent to the error handler
    // explicitly: dropped with `void` it became an unhandled rejection, which ends the whole process and leaves this request hanging.
    requireManageSystem(req, res, next).catch(next);
  });
}
