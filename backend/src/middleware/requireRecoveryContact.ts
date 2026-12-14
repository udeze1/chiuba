import type { Request, Response, NextFunction } from "express";
import { supabase } from "../lib/supabase";

// Founder (Wave 8): a second, independently verified recovery contact is required before financial features. The only second contact the system can hold today is an email address the customer has
// confirmed (the generated "@chiuba.local" address is not a contact). Presence is checked here; whether it is truly separate from the primary phone cannot be known by software and is checked by the
// reviewer at recovery. This does NOT accept email as the 3 December confirmation channel (APPROVED_CONTACT_CHANNELS stays empty).
// Enforced in production, or wherever RECOVERY_CONTACT_REQUIRED=true; off elsewhere so synthetic testing is not blocked while no email delivery is set up.
export const recoveryContactRequired = (env: NodeJS.ProcessEnv = process.env): boolean => env.NODE_ENV === "production" || env.RECOVERY_CONTACT_REQUIRED === "true";

export async function requireRecoveryContact(req: Request, res: Response, next: NextFunction): Promise<void> {
  if (!recoveryContactRequired()) { next(); return; }
  try {
    const { data, error } = await supabase.auth.admin.getUserById(req.userId!);
    if (error || !data?.user) throw new Error(error?.message ?? "no user");
    const email = (data.user.email ?? "").toLowerCase();
    if (!email || email.endsWith("@chiuba.local") || !data.user.email_confirmed_at) {
      res.status(403).json({ error: "Please add and confirm an email address first. We need a second way to reach you before you can use money features.", code: "RECOVERY_CONTACT_REQUIRED" }); return;
    }
    next();
  } catch (err) {
    console.error("[RECOVERY] contact check failed:", err instanceof Error ? err.message : err);
    res.status(503).json({ error: "This isn't available right now. Please try again shortly.", code: "RECOVERY_CONTACT_CHECK_FAILED" });
  }
}
