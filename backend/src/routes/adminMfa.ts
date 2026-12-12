import { Router } from "express";
import { newAuditKey, auditBestEffort, auditAsync } from "../lib/auditReliable";
import { authMiddleware } from "../middleware/auth";
import { supabase } from "../lib/supabase";
import { adminMfaRequired, decodeJwtClaims, listFactors, enrollTotp, verifyTotp } from "../lib/adminMfa";

// Admin MFA endpoints. Mounted at /admin-mfa (NOT under /admin) because an admin
// who has not yet passed the second factor must be able to reach them to enrol
// and to verify; every /admin route demands the second factor once it is
// required. They check that the caller is an active admin, nothing more.

const router = Router();
const bearer = (req: import("express").Request) => (req.headers.authorization ?? "").replace("Bearer ", "");

router.use(authMiddleware, async (req, res, next) => {
  const { data } = await supabase.from("admin_users").select("id").eq("user_id", req.userId).eq("is_active", true).maybeSingle();
  if (!data) { res.status(403).json({ error: "Admin access required" }); return; }
  next();
});

// Where this admin stands: is MFA required, do they have a verified factor, is this session already aal2.
router.get("/status", async (req, res) => {
  try {
    const token = bearer(req);
    const factors = await listFactors(token);
    res.json({
      success: true,
      required: adminMfaRequired(),
      sessionVerified: decodeJwtClaims(token).aal === "aal2",
      enrolled: factors.some((f) => f.status === "verified"),
      factors: factors.map((f) => ({ id: f.id, status: f.status, name: f.friendly_name ?? null })),
    });
  } catch (err: unknown) {
    res.status(502).json({ error: err instanceof Error ? err.message : "Could not read MFA status" });
  }
});

// Start enrolling an authenticator app. Returns the QR code and the secret.
router.post("/enroll", async (req, res) => {
  try {
    const token = bearer(req);
    if ((await listFactors(token)).some((f) => f.status === "verified")) {
      res.status(409).json({ error: "An authenticator app is already set up for this account." });
      return;
    }
    res.json({ success: true, ...(await enrollTotp(token)) });
  } catch (err: unknown) {
    res.status(502).json({ error: err instanceof Error ? err.message : "Could not start MFA setup" });
  }
});

// Verify a 6-digit code (finishes enrolment the first time, signs in with the
// second factor afterwards). Returns a NEW session that carries aal2.
router.post("/verify", async (req, res) => {
  const { factorId, code } = (req.body ?? {}) as { factorId?: string; code?: string };
  if (!factorId || typeof factorId !== "string" || !/^\d{6}$/.test(String(code ?? ""))) {
    res.status(400).json({ error: "factorId and a 6-digit code are required" });
    return;
  }
  try {
    const session = await verifyTotp(bearer(req), factorId, String(code));
    await auditAsync({ key: newAuditKey(),  actorId: req.userId, actionType: "mfa_verified", targetEntityType: "admin_user", targetEntityId: req.userId, metadata: { factorId } });
    res.json({ success: true, ...session });
  } catch (err: unknown) {
    await auditBestEffort({ key: newAuditKey(),  actorId: req.userId, actionType: "mfa_failed", targetEntityType: "admin_user", targetEntityId: req.userId, metadata: { factorId } });
    res.status(401).json({ error: err instanceof Error ? err.message : "That code was not accepted" });
  }
});

export default router;
