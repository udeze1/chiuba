import { Router } from "express";
import type { Response } from "express";
import { validate as isUuid } from "uuid";
import { callAsSignedInUser } from "../lib/forwardedUserRpc";

// Stage 3.2a pilot (Day 36). Mounted at /admin/staff-identity, i.e. behind the existing admin guard chain (valid JWT, active admin row with a role, MFA when required). The guard is NOT what authorises these actions: the
// DATABASE derives the actor from the forwarded, verified token and decides (staff_whoami / staff_revoke_member). These routes send no actor, owner, founder or permission value, and they never use the service-role client.
const router = Router();
const fail = (res: Response, r: { httpStatus: number; code: string }) => res.status(r.httpStatus).json({ success: false, code: r.code, error: r.httpStatus === 403 ? "Not authorised" : r.httpStatus === 401 ? "Authentication required" : r.httpStatus === 503 ? "Staff identity is not configured" : "Request could not be completed" });
const HTTP: Record<string, number> = { revoked: 200, reason_required: 400, not_found: 404, self_revocation_forbidden: 403, already_revoked: 409, pilot_unsupported_target: 409 };

router.get("/me", async (req, res) => {
  const r = await callAsSignedInUser(req, "staff_whoami", {});
  if (!r.ok) { fail(res, r); return; }
  res.json({ success: true, identity: r.data });
});

router.post("/members/:adminUserId/revoke", async (req, res) => {
  if (!isUuid(req.params.adminUserId)) { res.status(400).json({ success: false, error: "Invalid id" }); return; }
  const reason = (req.body ?? {}).reason;
  const r = await callAsSignedInUser(req, "staff_revoke_member", { p_admin_user_id: req.params.adminUserId, p_reason: typeof reason === "string" ? reason : "" });
  if (!r.ok) { fail(res, r); return; }
  const out = (r.data ?? {}) as { outcome?: string; [k: string]: unknown };
  res.status(HTTP[String(out.outcome)] ?? 400).json({ success: out.outcome === "revoked", ...out });
});

export default router;
