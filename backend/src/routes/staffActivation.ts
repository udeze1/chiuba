import { Router } from "express";
import crypto from "node:crypto";
import { authMiddleware } from "../middleware/auth";
import { consumeAllowance } from "../lib/attemptGuard";
import { recordAudit } from "../lib/audit";
import { callAsSignedInUser } from "../lib/forwardedUserRpc";

// Staff activation: the invitee redeems a one-time invitation token WHILE SIGNED IN AS THEMSELVES. Not public registration: it needs a valid session (the person must already have their own authenticated
// account, which this route cannot create), a valid unexpired unused token, and an account email that matches the invitation. Staff identity is kept apart from customer identity: an account that is a
// customer (wallet or customer profile) is refused. The role then takes effect through the normal admin guard, which still requires a second factor. Attempts are rate limited and every refusal is audited.
//
// Day 47: IDENTITY IS DERIVED BY THE DATABASE FROM THE VERIFIED JWT. The caller's own access token is forwarded unchanged (lib/forwardedUserRpc.ts) to staff_accept_invitation(p_token_hash); the ONLY argument is the SHA-256
// of the invitation token. No user id, email, actor, owner flag or permission is sent, the service-role client is not imported here, and there is no fallback to the legacy accept_staff_invitation(text, uuid, text).
// The raw token and its hash are never logged, audited or returned. Database and PostgREST error text never reaches the client.
const router = Router();
const sha256 = (s: string) => crypto.createHash("sha256").update(s).digest("hex");
const HTTP: Record<string, number> = { accepted: 200, invalid: 400, expired: 410, revoked: 410, already_used: 409, email_mismatch: 403, customer_identity: 403, position_taken: 409, auth_user_not_found: 403, email_not_confirmed: 403, auth_user_disabled: 403, position_requires_founder_owner: 403, already_seated: 409, invalid_expiry: 400 };
const FAILURE_MESSAGE: Record<number, string> = { 401: "Your session is not valid. Please sign in again.", 403: "This session cannot be used to accept an invitation.", 503: "Invitations cannot be accepted right now. Please try again later." };

router.post("/accept", authMiddleware, async (req, res) => {
  try {
    const userId = req.userId!; const token = (req.body ?? {}).token;
    const allowance = await consumeAllowance(`staff-activation:${userId}`, 3_600_000, 10);
    if (!allowance.allowed) { res.setHeader("Retry-After", String(allowance.retryAfterSeconds)); res.status(429).json({ error: "Too many attempts. Please wait." }); return; }
    if (typeof token !== "string" || token.length < 20 || token.length > 200) { res.status(400).json({ error: "That invitation is not valid.", code: "invalid" }); return; }
    // the database reads the verified JWT (subject, role, expiry, not anonymous) and the Auth email; this server sends only the hash
    const r = await callAsSignedInUser(req, "staff_accept_invitation", { p_token_hash: sha256(token) });
    if (!r.ok) { res.status(r.httpStatus).json({ success: false, code: r.code, error: FAILURE_MESSAGE[r.httpStatus] ?? "Invitation could not be processed. Please try again later." }); return; }
    const out = r.data as { outcome?: unknown } | null;
    if (!out || typeof out !== "object" || typeof out.outcome !== "string") { res.status(500).json({ success: false, code: "STAFF_ACTIVATION_UNAVAILABLE", error: "Invitation could not be processed. Please try again later." }); return; }
    const outcome = out.outcome;
    if (outcome !== "accepted") await recordAudit({ action: "staff_invitation_refused", outcome: "rejected", actorType: "customer", subjectUserId: userId, entityType: "staff_invitation", reason: outcome }).catch(() => false);
    res.status(HTTP[outcome] ?? 400).json({ success: outcome === "accepted", ...out,
      ...(outcome === "accepted" ? { note: "Your access is active. Operations tools also require your second factor." } : { error: "This invitation cannot be used.", ...(outcome === "email_not_confirmed" ? { code: "email_unconfirmed" } : {}) }) });
  } catch {
    res.status(500).json({ success: false, code: "STAFF_ACTIVATION_UNAVAILABLE", error: "Invitation could not be processed. Please try again later." });   // never the raw error text
  }
});

export default router;
