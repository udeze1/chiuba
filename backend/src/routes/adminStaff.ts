import { Router } from "express";
import crypto from "node:crypto";
import { validate as isUuid } from "uuid";
import { supabase } from "../lib/supabase";
import { hasPermission, logAdminAction, isWildcardRole, malformedWildcardKeys } from "../lib/security";
import { recordAudit, AuditUnavailableError } from "../lib/audit";
import { refuseProtectedPermissionGrant, refuseProtectedRoleAssignment } from "../lib/operatingFundsRbac";
import { refuseFrozenDebitPermissionGrant, refuseFrozenDebitRoleAssignment } from "../lib/frozenDebitAuthority";   // A1 (Day 78): the frozen-debit key is protected the same way (release set: A1 lines only)
import { resolveInvitationTtlHours } from "../lib/staffInvitationTtl";

// Staff administration: who may use Chiuba's operations tools, with which permissions, and how that changes. Mounted at /admin/staff (the admin guard covers every /admin path: valid JWT, active admin row,
// second factor, rate limit). Every route needs the existing permission manage_admins, enforced HERE on the server. People are added ONLY by invitation (single-use, expiring, token stored hashed) that the
// invitee redeems while authenticated as THEMSELVES (routes/staffActivation.ts); there is no public registration, no shared login and no placeholder account. The founder seats (founder_1, founder_2) start
// unassigned. Role changes, revocations and permission edits run as atomic database functions that write the audit trail and admin_actions in the same transaction (see migration 20261110120000):
// least privilege (nobody can grant a permission they do not hold; only an owner can create or change an owner), the last active owner cannot be removed, and nobody can change or revoke their own access.
const router = Router();
export const MANAGE_STAFF_PERMISSION = "manage_admins";
// Day 45: the invitation lifetime is validated on every creation (see lib/staffInvitationTtl.ts); a malformed value refuses the request BEFORE any token exists.
const sha256 = (s: string) => crypto.createHash("sha256").update(s).digest("hex");
const isOwner = (role: { permissions: Record<string, boolean> } | null | undefined) => isWildcardRole(role);   // same canonical rule as hasPermission and the database (Day 29)

router.use((req, res, next) => { if (!hasPermission(req.adminRole, MANAGE_STAFF_PERMISSION)) { res.status(403).json({ error: `Missing permission: ${MANAGE_STAFF_PERMISSION}` }); return; } next(); });

const HTTP: Record<string, number> = { changed: 200, updated: 200, revoked: 200, reason_required: 400, invalid_permissions: 400, not_found: 404, role_not_found: 404, self_revocation_forbidden: 403, self_change_forbidden: 403, owner_only: 403, cannot_grant_unheld_permission: 403, last_owner: 409, already_revoked: 409, founder_protected: 403, founder_role_protected: 403, founder_role_via_invitation_only: 403, actor_not_authorised: 403 };
const answer = (res: import("express").Response, out: { outcome: string; [k: string]: unknown }) => res.status(HTTP[out.outcome] ?? 400).json({ success: ["changed", "updated", "revoked"].includes(out.outcome), ...out });
const auditDown = (res: import("express").Response) => res.status(503).json({ error: "The audit trail is unavailable, so this change cannot be made right now.", code: "AUDIT_UNAVAILABLE" });

router.get("/members", async (_req, res) => {
  try {
    const { data, error } = await supabase.from("admin_users").select("id, user_id, role_id, is_active, created_at, admin_roles(name)").order("created_at", { ascending: true }).limit(500);
    if (error) throw error;
    res.json({ success: true, members: data ?? [] });
  } catch (err) { res.status(500).json({ error: err instanceof Error ? err.message : "Failed" }); }
});

router.get("/positions", async (_req, res) => {
  const { data, error } = await supabase.from("founder_positions").select("position, status, admin_user_id, assigned_at, note").order("position");
  if (error) { res.status(500).json({ error: error.message }); return; }
  res.json({ success: true, positions: data ?? [] });
});

router.get("/invitations", async (_req, res) => {
  const { data, error } = await supabase.from("staff_invitations").select("id, invited_email, role_id, position, status, expires_at, invited_by, created_at, accepted_at, revoked_at").order("created_at", { ascending: false }).limit(200);
  if (error) { res.status(500).json({ error: error.message }); return; }
  res.json({ success: true, invitations: data ?? [] });
});

router.post("/invitations", async (req, res) => {
  try {
    const ttl = resolveInvitationTtlHours(process.env.STAFF_INVITATION_TTL_HOURS);
    if (!ttl.ok) { res.status(500).json({ error: "Staff invitations are unavailable: the invitation lifetime setting is invalid.", code: "STAFF_INVITATION_TTL_INVALID" }); return; }
    const { email, roleId, position } = (req.body ?? {}) as { email?: string; roleId?: string; position?: string };
    if (typeof email !== "string" || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 200) { res.status(400).json({ error: "A valid email address is required" }); return; }
    if (!roleId || !isUuid(roleId)) { res.status(400).json({ error: "roleId is required" }); return; }
    if (position !== undefined && position !== "founder_1" && position !== "founder_2") { res.status(400).json({ error: "position must be founder_1 or founder_2" }); return; }
    const { data: role } = await supabase.from("admin_roles").select("id, name, permissions").eq("id", roleId).maybeSingle();
    if (!role) { res.status(404).json({ error: "Role not found" }); return; }
    const r = role as { id: string; name: string; permissions: Record<string, boolean> };
    if (isOwner(r) && !isOwner(req.adminRole)) { res.status(403).json({ error: "Only an owner can invite an owner" }); return; }
    { const refusal = refuseProtectedRoleAssignment(r.permissions) ?? refuseFrozenDebitRoleAssignment(r.permissions); if (refusal) { res.status(403).json({ error: refusal, code: "PROTECTED_FUNDING_PERMISSION" }); return; } }   // an invitation into a funding-approval role is a database-administrator action
    // least privilege: an inviter cannot hand out a role holding permissions they do not hold themselves
    if (!isOwner(req.adminRole)) for (const [k, v] of Object.entries(r.permissions)) if (v === true && req.adminRole?.permissions[k] !== true) { res.status(403).json({ error: `Cannot grant a role containing a permission you do not hold: ${k}` }); return; }
    if (position) {
      if (r.name !== "founder_owner" || !isOwner(r)) { res.status(400).json({ error: "A founder seat needs the founder_owner role" }); return; }   // the database enforces the exact role too (guard_founder_positions)
      const { data: seat } = await supabase.from("founder_positions").select("status").eq("position", position).maybeSingle();
      if (!seat || (seat as { status: string }).status === "assigned") { res.status(409).json({ error: "That founder seat is already assigned" }); return; }
    }
    const token = crypto.randomBytes(32).toString("base64url");                       // shown ONCE, never stored; delivered to the invitee out of band
    const expiresAt = new Date(Date.now() + ttl.hours * 3_600_000).toISOString();
    const { data: inv, error } = await supabase.from("staff_invitations").insert({ invited_email: email.trim().toLowerCase(), role_id: roleId, position: position ?? null, token_hash: sha256(token), expires_at: expiresAt, invited_by: req.userId }).select("id").single();
    if (error) throw error;
    await recordAudit({ action: "staff_invitation_created", outcome: "succeeded", entityType: "staff_invitation", entityId: (inv as { id: string }).id, after: { role: r.name, position: position ?? null, expires_at: expiresAt }, metadata: { invited_email_domain: email.split("@")[1] } }, { required: true });
    await logAdminAction({ actorId: req.userId!, actionType: "create_staff_invitation", targetEntityType: "staff_invitation", targetEntityId: (inv as { id: string }).id, afterState: { role: r.name, position: position ?? null } });
    res.status(201).json({ success: true, invitationId: (inv as { id: string }).id, token, expiresAt, note: "Give this token to the invitee through a private channel. It is shown once and cannot be recovered; they redeem it while signed in as themselves." });
  } catch (err) { if (err instanceof AuditUnavailableError) { auditDown(res); return; } res.status(500).json({ error: err instanceof Error ? err.message : "Invitation failed" }); }
});

router.delete("/invitations/:id", async (req, res) => {
  try {
    if (!isUuid(req.params.id)) { res.status(400).json({ error: "Invalid id" }); return; }
    const { data: before } = await supabase.from("staff_invitations").select("id, status").eq("id", req.params.id).maybeSingle();
    if (!before) { res.status(404).json({ error: "Invitation not found" }); return; }
    if ((before as { status: string }).status !== "pending") { res.status(409).json({ error: `Invitation is already ${(before as { status: string }).status}` }); return; }
    await recordAudit({ action: "staff_invitation_revoked", outcome: "succeeded", entityType: "staff_invitation", entityId: req.params.id, before: { status: "pending" }, after: { status: "revoked" } }, { required: true });
    const { data, error } = await supabase.from("staff_invitations").update({ status: "revoked", revoked_by: req.userId, revoked_at: new Date().toISOString() }).eq("id", req.params.id).eq("status", "pending").select("id").maybeSingle();
    if (error) throw error;
    if (!data) { res.status(409).json({ error: "Invitation is no longer pending" }); return; }
    await logAdminAction({ actorId: req.userId!, actionType: "revoke_staff_invitation", targetEntityType: "staff_invitation", targetEntityId: req.params.id });
    res.json({ success: true });
  } catch (err) { if (err instanceof AuditUnavailableError) { auditDown(res); return; } res.status(500).json({ error: err instanceof Error ? err.message : "Failed" }); }
});

router.post("/members/:adminUserId/revoke", async (req, res) => {
  if (!isUuid(req.params.adminUserId)) { res.status(400).json({ error: "Invalid id" }); return; }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (supabase as any).rpc("revoke_staff_access", { p_admin_user_id: req.params.adminUserId, p_actor: req.userId, p_reason: (req.body ?? {}).reason ?? "" });
  if (error) { res.status(500).json({ error: error.message }); return; }
  answer(res, data);
});

router.post("/members/:adminUserId/role", async (req, res) => {
  if (!isUuid(req.params.adminUserId) || !isUuid((req.body ?? {}).roleId)) { res.status(400).json({ error: "adminUserId and roleId are required" }); return; }
  { const { data: target } = await supabase.from("admin_roles").select("permissions").eq("id", req.body.roleId).maybeSingle();
    const refusal = refuseProtectedRoleAssignment((target as { permissions?: Record<string, unknown> } | null)?.permissions) ?? refuseFrozenDebitRoleAssignment((target as { permissions?: Record<string, unknown> } | null)?.permissions); if (refusal) { res.status(403).json({ error: refusal, code: "PROTECTED_FUNDING_PERMISSION" }); return; } }   // moving someone INTO a funding-approval role is refused; moving them out is not
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (supabase as any).rpc("change_staff_role", { p_admin_user_id: req.params.adminUserId, p_role_id: req.body.roleId, p_actor: req.userId, p_reason: req.body.reason ?? "", p_actor_is_owner: isOwner(req.adminRole) });
  if (error) { res.status(500).json({ error: error.message }); return; }
  answer(res, data);
});

router.put("/roles/:roleId/permissions", async (req, res) => {
  if (!isUuid(req.params.roleId)) { res.status(400).json({ error: "Invalid id" }); return; }
  { // Day 31: a wildcard key ("*" / "all") must be the JSON Boolean true or false. The database constraint admin_roles_wildcard_keys_boolean is the final enforcement; this gives the clear answer first.
    const bad = malformedWildcardKeys((req.body ?? {}).permissions);
    if (bad.length) { res.status(400).json({ error: `The wildcard permission ${bad.map((k) => `"${k}"`).join(" and ")} must be true or false (a JSON Boolean), not text, a number, null, a list or an object.`, code: "INVALID_WILDCARD_VALUE", keys: bad }); return; } }
  { // refuse only an INCREASE of funding authority (a protected key the role does not already carry). Removing a key, keeping one and editing other permissions are ordinary role management and stay allowed.
    const { data: current } = await supabase.from("admin_roles").select("permissions").eq("id", req.params.roleId).maybeSingle();
    const refusal = refuseProtectedPermissionGrant((req.body ?? {}).permissions, (current as { permissions?: Record<string, unknown> } | null)?.permissions) ?? refuseFrozenDebitPermissionGrant((req.body ?? {}).permissions, (current as { permissions?: Record<string, unknown> } | null)?.permissions);
    if (refusal) { res.status(403).json({ error: refusal, code: "PROTECTED_FUNDING_PERMISSION" }); return; } }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (supabase as any).rpc("update_role_permissions", { p_role_id: req.params.roleId, p_permissions: (req.body ?? {}).permissions, p_actor: req.userId, p_reason: (req.body ?? {}).reason ?? "", p_actor_is_owner: isOwner(req.adminRole), p_actor_permissions: req.adminRole?.permissions ?? {} });
  // 23514 = check_violation: the database refused a malformed wildcard value that got past the pre-check above (the constraint is the boundary)
  if (error && (error as { code?: string }).code === "23514" && /admin_roles_wildcard_keys_boolean/.test(String(error.message))) { res.status(400).json({ error: "The wildcard permission \"*\" / \"all\" must be true or false (a JSON Boolean).", code: "INVALID_WILDCARD_VALUE" }); return; }
  if (error) { res.status(500).json({ error: error.message }); return; }
  answer(res, data);
});

export default router;
