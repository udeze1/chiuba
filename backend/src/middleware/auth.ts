import type { Request, Response, NextFunction } from "express";
import { supabase } from "../lib/supabase";
import { decodeSupabaseSessionId } from "../lib/deviceTracking";
import { adminMfaRequired, hasSecondFactor } from "../lib/adminMfa";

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

  // Final Two-Blocker Closure, item 2 — session/device revocation. A JWT
  // otherwise valid to Supabase can still correspond to a session we've
  // explicitly revoked (device removed via DELETE /auth/devices/:deviceId,
  // which already sets sessions.is_active=false — see deviceTracking.ts's
  // removeDevice()). Correlate via the real session_id embedded in the
  // token itself (see decodeSupabaseSessionId), not a fabricated one.
  //
  // Deliberately fail OPEN, not closed, when there's no correlation to
  // check: a token whose session_id can't be decoded, or one with no
  // matching `sessions` row at all (logins that predate this change, or a
  // login where device tracking's own insert failed/was skipped), is
  // treated exactly as before this change shipped — only a row we
  // positively know is_active=false blocks the request. This preserves
  // every existing session's behavior; it only makes newly-revoked ones
  // actually take effect.
  const sessionId = decodeSupabaseSessionId(token);
  if (sessionId) {
    const { data: sessionRow } = await supabase
      .from("sessions")
      .select("is_active")
      .eq("session_id", sessionId)
      .maybeSingle();

    if (sessionRow && sessionRow.is_active === false) {
      res.status(401).json({ error: "This session has been revoked. Please log in again." });
      return;
    }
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

  // Second factor: when MFA is required, a password-only session (aal1) is not
  // enough for any admin route. See lib/adminMfa.ts and routes/adminMfa.ts.
  if (adminMfaRequired() && !hasSecondFactor(req.headers.authorization?.replace("Bearer ", ""))) {
    res.status(403).json({ error: "Multi-factor authentication required", mfaRequired: true });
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
