import { Router } from "express";
import crypto from "node:crypto";
import { validate as isUuid } from "uuid";
import { supabase } from "../lib/supabase";
import { hasPermission, malformedWildcardKeys } from "../lib/security";
import { refuseProtectedPermissionGrant, refuseProtectedRoleAssignment } from "../lib/operatingFundsRbac";
import { refuseFrozenDebitPermissionGrant, refuseFrozenDebitRoleAssignment } from "../lib/frozenDebitAuthority";   // A1 (Day 78): the frozen-debit key is protected the same way
import { resolveInvitationTtlHours } from "../lib/staffInvitationTtl";
import { callAsSignedInUser } from "../lib/forwardedUserRpc";
import { logger } from "../lib/logger";

// Staff administration: who may use Chiuba's operations tools, with which permissions, and how that changes. Mounted at /admin/staff (the admin guard covers every /admin path: valid JWT, active admin row,
// second factor, rate limit). People are added ONLY by invitation (single-use, expiring, token stored hashed) that the invitee redeems while authenticated as THEMSELVES (routes/staffActivation.ts).
// Day 58: EVERY authority-changing operation (create / revoke an invitation, revoke an administrator, change a role, edit a role's permissions) is a database function called AS THE SIGNED-IN ADMINISTRATOR
// (lib/forwardedUserRpc.ts forwards the caller's own access token; the database derives who is acting from the verified JWT, requires aal2, reads the caller's authority from the database, enforces least
// privilege, and writes the audit rows in the same transaction). This route sends NO actor, owner flag or permission claim, and the service-role client performs no write here. The database is the final
// authority: this file validates input shape, the invitation lifetime setting and the Operating Funds policy, relays the database outcome faithfully, and nothing else. In particular it can no longer create a
// founder invitation or a wildcard role: a founder seat is created only by the database-owner bootstrap (bootstrap_founder_invitation), and wildcard authority only in a database-owner session.
const router = Router();
export const MANAGE_STAFF_PERMISSION = "manage_admins";
const sha256 = (s: string) => crypto.createHash("sha256").update(s).digest("hex");

router.use((req, res, next) => { if (!hasPermission(req.adminRole, MANAGE_STAFF_PERMISSION)) { res.status(403).json({ error: `Missing permission: ${MANAGE_STAFF_PERMISSION}` }); return; } next(); });

type Outcome = { outcome: string; [k: string]: unknown };
const HTTP: Record<string, number> = {
  created: 201, changed: 200, updated: 200, revoked: 200,
  reason_required: 400, invalid_permissions: 400, invalid_email: 400, invalid_ttl: 400, invalid_token_hash: 500,
  not_found: 404, role_not_found: 404,
  self_revocation_forbidden: 403, self_change_forbidden: 403, owner_only: 403, cannot_grant_unheld_permission: 403, founder_protected: 403, founder_role_protected: 403, founder_role_via_invitation_only: 403,
  founder_role_database_owner_only: 403, wildcard_database_owner_only: 403, actor_not_authorised: 403,
  last_owner: 409, already_revoked: 409, not_pending: 409,
};
const SUCCESS = new Set(["created", "changed", "updated", "revoked"]);
const answer = (res: import("express").Response, out: Outcome) => res.status(HTTP[out.outcome] ?? 400).json({ success: SUCCESS.has(out.outcome), ...out });
const FAILURE_MESSAGE: Record<number, string> = { 400: "The request was refused because it breaks a protected rule.", 401: "Your session is not valid. Please sign in again.", 403: "This action is not permitted for your account.", 503: "Staff administration is unavailable right now.", 500: "The change could not be made. Please try again later." };

// Calls a staff function AS THE SIGNED-IN ADMINISTRATOR. Returns the function's outcome object, or null after having answered with a stable error (database text is never returned).
async function asAdministrator(req: import("express").Request, res: import("express").Response, fn: string, args: Record<string, unknown>): Promise<Outcome | null> {
  const r = await callAsSignedInUser(req, fn, args);
  if (!r.ok) { res.status(r.httpStatus).json({ success: false, code: r.code, error: FAILURE_MESSAGE[r.httpStatus] ?? FAILURE_MESSAGE[500] }); return null; }
  const out = r.data as { outcome?: unknown } | null;
  if (!out || typeof out !== "object" || typeof out.outcome !== "string") { res.status(500).json({ success: false, code: "STAFF_ADMIN_UNAVAILABLE", error: FAILURE_MESSAGE[500] }); return null; }
  return out as Outcome;
}

// Day 60: WHY the three list reads below (and the role lookups further down) still use the service-role client. The database grants the signed-in (authenticated) and anonymous roles NO table privilege on
// admin_users, admin_roles, founder_positions or staff_invitations (post-apply invariant 09, true on Chiuba-dev), and the new staff functions are all WRITE operations. A read as the signed-in administrator
// would therefore be refused by the database, and there is no read function to call. Replacing these reads needs a new SECURITY DEFINER read function per list (a database migration, a separate approval),
// so it is documented, not changed, here. What this file does control, and now does: explicit column lists only (never the invitation token hash, which the database also hides from this client), and a stable
// answer on any failure: the database's error text is logged by code only and never returned to the administrator.
const LIST_UNAVAILABLE = { success: false, code: "STAFF_LIST_UNAVAILABLE", error: "The list could not be loaded. Please try again later." };
const listFailed = (res: import("express").Response, what: string, err: unknown) => {
  logger.error("Staff list read failed", { what, code: String((err as { code?: unknown } | null)?.code ?? "unknown") });
  res.status(500).json(LIST_UNAVAILABLE);
};

router.get("/members", async (_req, res) => {
  try {
    const { data, error } = await supabase.from("admin_users").select("id, user_id, role_id, is_active, created_at, admin_roles(name)").order("created_at", { ascending: true }).limit(500);
    if (error) { listFailed(res, "members", error); return; }
    res.json({ success: true, members: data ?? [] });
  } catch (err) { listFailed(res, "members", err); }
});

router.get("/positions", async (_req, res) => {
  try {
    const { data, error } = await supabase.from("founder_positions").select("position, status, admin_user_id, assigned_at, note").order("position");
    if (error) { listFailed(res, "positions", error); return; }
    res.json({ success: true, positions: data ?? [] });
  } catch (err) { listFailed(res, "positions", err); }
});

router.get("/invitations", async (_req, res) => {
  try {
    const { data, error } = await supabase.from("staff_invitations").select("id, invited_email, role_id, position, status, expires_at, invited_by, created_at, accepted_at, revoked_at").order("created_at", { ascending: false }).limit(200);
    if (error) { listFailed(res, "invitations", error); return; }
    res.json({ success: true, invitations: data ?? [] });
  } catch (err) { listFailed(res, "invitations", err); }
});

// The Operating Funds pre-checks read the TARGET role's permissions with the service-role client (same reason as above). A failed read must refuse, never pass: with no permissions in hand the check could not run.
async function targetRolePermissions(roleId: string): Promise<{ ok: true; permissions: Record<string, unknown> | undefined } | { ok: false }> {
  try {
    const { data, error } = await supabase.from("admin_roles").select("permissions").eq("id", roleId).maybeSingle();
    if (error) { logger.error("Role lookup for the funding policy failed", { code: String((error as { code?: unknown }).code ?? "unknown") }); return { ok: false }; }
    return { ok: true, permissions: (data as { permissions?: Record<string, unknown> } | null)?.permissions };
  } catch { logger.error("Role lookup for the funding policy failed", { code: "exception" }); return { ok: false }; }
}
const POLICY_CHECK_UNAVAILABLE = { success: false, code: "STAFF_POLICY_CHECK_UNAVAILABLE", error: "This change could not be checked against the funding policy, so it was not made. Please try again later." };

router.post("/invitations", async (req, res) => {
  try {
    const ttl = resolveInvitationTtlHours(process.env.STAFF_INVITATION_TTL_HOURS);
    if (!ttl.ok) { res.status(500).json({ error: "Staff invitations are unavailable: the invitation lifetime setting is invalid.", code: "STAFF_INVITATION_TTL_INVALID" }); return; }
    const { email, roleId, position } = (req.body ?? {}) as { email?: string; roleId?: string; position?: unknown };
    // a seat is never requested from here: the database refuses a founder invitation from this path, and a founder seat is created only by the database-owner bootstrap
    if (position !== undefined && position !== null) { res.status(400).json({ success: false, code: "FOUNDER_SEAT_DATABASE_BOOTSTRAP_ONLY", error: "A founder seat cannot be invited from here. It is created only by the database-owner bootstrap." }); return; }
    if (typeof email !== "string" || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 200) { res.status(400).json({ error: "A valid email address is required" }); return; }
    if (!roleId || !isUuid(roleId)) { res.status(400).json({ error: "roleId is required" }); return; }
    { const role = await targetRolePermissions(roleId);     // Operating Funds policy (a separate business rule): an invitation into a funding-approval role is a database-administrator action
      if (!role.ok) { res.status(503).json(POLICY_CHECK_UNAVAILABLE); return; }
      const refusal = refuseProtectedRoleAssignment(role.permissions) ?? refuseFrozenDebitRoleAssignment(role.permissions); if (refusal) { res.status(403).json({ error: refusal, code: "PROTECTED_FUNDING_PERMISSION" }); return; } }
    const token = crypto.randomBytes(32).toString("base64url");                       // shown ONCE, never stored; delivered to the invitee out of band
    const out = await asAdministrator(req, res, "staff_create_invitation", { p_email: email.trim().toLowerCase(), p_role_id: roleId, p_token_hash: sha256(token), p_ttl_hours: ttl.hours });
    if (!out) return;
    if (out.outcome !== "created") { answer(res, out); return; }
    res.status(201).json({ success: true, invitationId: out.invitation_id, token, expiresAt: out.expires_at, note: "Give this token to the invitee through a private channel. It is shown once and cannot be recovered; they redeem it while signed in as themselves." });
  } catch { res.status(500).json({ error: "Invitation failed" }); }
});

router.delete("/invitations/:id", async (req, res) => {
  try {
    if (!isUuid(req.params.id)) { res.status(400).json({ error: "Invalid id" }); return; }
    const out = await asAdministrator(req, res, "staff_revoke_invitation", { p_invitation_id: req.params.id, p_reason: (req.body ?? {}).reason ?? null });
    if (out) answer(res, out);
  } catch { res.status(500).json({ error: "Failed" }); }
});

router.post("/members/:adminUserId/revoke", async (req, res) => {
  if (!isUuid(req.params.adminUserId)) { res.status(400).json({ error: "Invalid id" }); return; }
  const out = await asAdministrator(req, res, "staff_revoke_admin", { p_admin_user_id: req.params.adminUserId, p_reason: (req.body ?? {}).reason ?? "" });
  if (out) answer(res, out);
});

router.post("/members/:adminUserId/role", async (req, res) => {
  if (!isUuid(req.params.adminUserId) || !isUuid((req.body ?? {}).roleId)) { res.status(400).json({ error: "adminUserId and roleId are required" }); return; }
  { const target = await targetRolePermissions(req.body.roleId);
    if (!target.ok) { res.status(503).json(POLICY_CHECK_UNAVAILABLE); return; }
    const refusal = refuseProtectedRoleAssignment(target.permissions) ?? refuseFrozenDebitRoleAssignment(target.permissions); if (refusal) { res.status(403).json({ error: refusal, code: "PROTECTED_FUNDING_PERMISSION" }); return; } }   // moving someone INTO a funding-approval role is refused; moving them out is not
  const out = await asAdministrator(req, res, "staff_change_member_role", { p_admin_user_id: req.params.adminUserId, p_role_id: req.body.roleId, p_reason: req.body.reason ?? "" });
  if (out) answer(res, out);
});

router.put("/roles/:roleId/permissions", async (req, res) => {
  if (!isUuid(req.params.roleId)) { res.status(400).json({ error: "Invalid id" }); return; }
  { // Day 31: a wildcard key ("*" / "all") must be the JSON Boolean true or false. The database constraint admin_roles_wildcard_keys_boolean is the final enforcement; this gives the clear answer first.
    const bad = malformedWildcardKeys((req.body ?? {}).permissions);
    if (bad.length) { res.status(400).json({ error: `The wildcard permission ${bad.map((k) => `"${k}"`).join(" and ")} must be true or false (a JSON Boolean), not text, a number, null, a list or an object.`, code: "INVALID_WILDCARD_VALUE", keys: bad }); return; } }
  { // refuse only an INCREASE of funding authority (a protected key the role does not already carry). Removing a key, keeping one and editing other permissions are ordinary role management and stay allowed.
    const current = await targetRolePermissions(req.params.roleId);
    if (!current.ok) { res.status(503).json(POLICY_CHECK_UNAVAILABLE); return; }
    const refusal = refuseProtectedPermissionGrant((req.body ?? {}).permissions, current.permissions) ?? refuseFrozenDebitPermissionGrant((req.body ?? {}).permissions, current.permissions);
    if (refusal) { res.status(403).json({ error: refusal, code: "PROTECTED_FUNDING_PERMISSION" }); return; } }
  const out = await asAdministrator(req, res, "staff_update_role_permissions", { p_role_id: req.params.roleId, p_permissions: (req.body ?? {}).permissions, p_reason: (req.body ?? {}).reason ?? "" });
  if (out) answer(res, out);
});

export default router;
