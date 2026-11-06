import { Router } from "express";
import { handleSendSmsHook } from "../lib/supabaseSmsHook";

// Called by Supabase Auth only (signature-verified inside the handler). Not authMiddleware: Supabase has no user token. Per-phone OTP limits still apply
// upstream in /auth/request-otp, because Supabase only calls this after a /auth/request-otp passed them.
const router = Router();
router.post("/supabase/send-sms", async (req, res) => {
  const out = await handleSendSmsHook((req as unknown as { rawBody?: Buffer }).rawBody, req.headers as Record<string, string | string[] | undefined>);
  res.status(out.status).json(out.body);
});
export default router;
