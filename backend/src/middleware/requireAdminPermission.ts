import type { Request, Response, NextFunction } from "express";
import { hasPermission } from "../lib/security";

// Route-level permission gate for administrator routes. It needs req.adminRole, so it must run after requireAdmin. It answers 403 "Missing permission: <key>" (the same wording the
// inline checks in routes/admin.ts use) before the handler runs. Used by the administrator audit-trail reads (GET /security/admin-actions and its entity route), which are inline in
// index.ts and therefore could not be covered by a test without starting the whole server.
export function requireAdminPermission(permission: string) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!hasPermission(req.adminRole, permission)) {
      res.status(403).json({ error: `Missing permission: ${permission}` });
      return;
    }
    next();
  };
}
