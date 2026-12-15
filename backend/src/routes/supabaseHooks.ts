import { Router } from "express";
import { handleSendSmsHook } from "../lib/supabaseSmsHook";
import { handleSendEmailHook } from "../lib/supabaseEmailHook";

// Called by Supabase Auth only (signature-verified inside the handler). Not authMiddleware: Supabase has no user token. Per-phone OTP limits still apply
// upstream in /auth/request-otp, because Supabase only calls this after a /auth/request-otp passed them.
const router = Router();
router.post("/supabase/send-sms", async (req, res) => {
  const out = await handleSendSmsHook((req as unknown as { rawBody?: Buffer }).rawBody, req.headers as Record<string, string | string[] | undefined>);
  res.status(out.status).json(out.body);
});
// Supabase Auth "Send Email" hook: Supabase makes and verifies the code; this only DELIVERS it through Termii. Same Standard Webhooks signature rule, own secret.
router.post("/supabase/send-email", async (req, res) => {
  const out = await handleSendEmailHook((req as unknown as { rawBody?: Buffer }).rawBody, req.headers as Record<string, string | string[] | undefined>);
  res.status(out.status).json(out.body);
});
export default router;
