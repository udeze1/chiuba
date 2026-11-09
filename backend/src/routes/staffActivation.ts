import { Router } from "express";
import crypto from "node:crypto";
import { supabase } from "../lib/supabase";
import { authMiddleware } from "../middleware/auth";
import { consumeAllowance } from "../lib/attemptGuard";
import { recordAudit } from "../lib/audit";

// Staff activation: the invitee redeems a one-time invitation token WHILE SIGNED IN AS THEMSELVES. Not public registration: it needs a valid session (the person must already have their own authenticated
// account, which this route cannot create), a valid unexpired unused token, and an account email that matches the invitation. Staff identity is kept apart from customer identity: an account that is a
// customer (wallet or customer profile) is refused. The role then takes effect through the normal admin guard, which still requires a second factor. Attempts are rate limited and every refusal is audited.
const router = Router();
const sha256 = (s: string) => crypto.createHash("sha256").update(s).digest("hex");
const HTTP: Record<string, number> = { accepted: 200, invalid: 400, expired: 410, revoked: 410, already_used: 409, email_mismatch: 403, customer_identity: 403, position_taken: 409 };

router.post("/accept", authMiddleware, async (req, res) => {
  try {
    const userId = req.userId!; const token = (req.body ?? {}).token;
    const allowance = await consumeAllowance(`staff-activation:${userId}`, 3_600_000, 10);
    if (!allowance.allowed) { res.setHeader("Retry-After", String(allowance.retryAfterSeconds)); res.status(429).json({ error: "Too many attempts. Please wait." }); return; }
    if (typeof token !== "string" || token.length < 20 || token.length > 200) { res.status(400).json({ error: "That invitation is not valid.", code: "invalid" }); return; }
    const { data: authUser, error: userError } = await supabase.auth.admin.getUserById(userId);
    const email = authUser?.user?.email;
    if (userError || !email || !authUser?.user?.email_confirmed_at) { res.status(403).json({ error: "Your account needs a confirmed email address to accept an invitation.", code: "email_unconfirmed" }); return; }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data, error } = await (supabase as any).rpc("accept_staff_invitation", { p_token_hash: sha256(token), p_user_id: userId, p_email: email });
    if (error) throw new Error(error.message);
    const out = data as { outcome: string };
    if (out.outcome !== "accepted") await recordAudit({ action: "staff_invitation_refused", outcome: "rejected", actorType: "customer", subjectUserId: userId, entityType: "staff_invitation", reason: out.outcome }).catch(() => false);
    res.status(HTTP[out.outcome] ?? 400).json({ success: out.outcome === "accepted", ...out, ...(out.outcome === "accepted" ? { note: "Your access is active. Operations tools also require your second factor." } : { error: "This invitation cannot be used." }) });
  } catch (err) { res.status(500).json({ error: err instanceof Error ? err.message : "Activation failed" }); }
});

export default router;
