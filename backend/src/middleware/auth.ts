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

// Machine-readable code returned (HTTP 403) when an active administrator has no usable role (role_id NULL, role missing, or role unreadable).
export const ADMIN_ROLE_REQUIRED = "ADMIN_ROLE_REQUIRED";

// Requires the authenticated user to be an active admin WITH a resolvable role.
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

  // Administrator authority, Step 1 (Day 27): an active admin_users row is not enough. The role is what says what the person may do, so an
  // administrator whose role_id is NULL, whose role cannot be found, or whose role cannot be read is refused (fail closed) instead of being
  // let through with an empty role (which used to open every read route that has no permission check). Nothing here changes any record:
  // such an account is simply not admitted until it is given a role through the staff workflow. Customers never pass through this function;
  // /admin-mfa and /staff-activation do not use it, so MFA enrolment and invitation acceptance are unaffected.
  const refuseRole = () => res.status(403).json({ error: "An administrator role is required", code: ADMIN_ROLE_REQUIRED });

  if (!adminUser.role_id) { refuseRole(); return; }

  let role: { name: string; permissions: unknown } | null = null;
  let roleLookupFailed = false;
  try {
    const result = await supabase
      .from("admin_roles")
      .select("name, permissions")
      .eq("id", adminUser.role_id)
      .maybeSingle();
    if (result.error) roleLookupFailed = true;
    else role = result.data as { name: string; permissions: unknown } | null;
  } catch {
    roleLookupFailed = true;
  }
  if (roleLookupFailed) console.error("[SECURITY] requireAdmin: the administrator role could not be read; request refused (fail closed)");
  if (roleLookupFailed || !role) { refuseRole(); return; }

  req.adminId = adminUser.id;
  req.adminRole = { name: role.name, permissions: (role.permissions ?? {}) as Record<string, boolean> };

  next();
}
