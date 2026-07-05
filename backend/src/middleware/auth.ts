import type { Request, Response, NextFunction } from "express";
import { supabase } from "../lib/supabase";

// ── Layer 18 — Auth & RBAC Middleware ─────────────────────────────────────────
// Zero Trust: every request is untrusted until the JWT is verified against Supabase.
// Least Privilege: admin endpoints additionally verify admin_users membership.

declare global {
  namespace Express {
    interface Request {
      userId:    string;
      adminId?:  string;
      adminRole?: { name: string; permissions: Record<string, boolean> } | null;
    }
  }
}

// Validates the Supabase JWT. Attaches req.userId on success.
export async function authMiddleware(req: Request, res: Response, next: NextFunction): Promise<void> {
  const token = req.headers.authorization?.replace("Bearer ", "");

  if (!token) {
    res.status(401).json({ error: "Missing authorization token" });
    return;
  }

  const { data, error } = await supabase.auth.getUser(token);

  if (error || !data.user) {
    res.status(401).json({ error: "Invalid or expired token" });
    return;
  }

  req.userId = data.user.id;
  next();
}

// Requires the authenticated user to be an active admin.
// Must be chained AFTER authMiddleware (req.userId must be set).
// Attaches req.adminId and req.adminRole on success.
export async function requireAdmin(req: Request, res: Response, next: NextFunction): Promise<void> {
  if (!req.userId) {
    res.status(401).json({ error: "Authentication required" });
    return;
  }

  const { data: adminUser } = await supabase
    .from("admin_users")
    .select("id, role_id, is_active")
    .eq("user_id", req.userId)
    .eq("is_active", true)
    .maybeSingle();

  if (!adminUser) {
    res.status(403).json({ error: "Admin access required" });
    return;
  }

  req.adminId = adminUser.id;

  if (adminUser.role_id) {
    const { data: role } = await supabase
      .from("admin_roles")
      .select("name, permissions")
      .eq("id", adminUser.role_id)
      .maybeSingle();

    req.adminRole = role
      ? { name: role.name, permissions: (role.permissions ?? {}) as Record<string, boolean> }
      : null;
  }

  next();
}
