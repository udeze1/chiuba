import { requireBoundPhoneForStageBReads } from "../middleware/requireBoundPhoneForStageBReads";
import { referralInviteLimiter } from "../middleware/rateLimiter";
import { Router } from "express";
import { supabase } from "../lib/supabase";
import { authMiddleware } from "../middleware/auth";
import { generateUniqueCode } from "../lib/codes";
import { sendReferralInvitation } from "../lib/referrals";
import { safeClientMessage } from "../lib/customerErrors";

const router = Router();
router.use(authMiddleware);

// GET /referrals/me
// Get-or-create: registration should already set profiles.referral_code, but its
// RPC (create_user_onboarding) isn't guaranteed here, so this backfills lazily
// rather than assuming every account has one.
router.get("/me", async (req, res) => {
  try {
    const { data: profile, error } = await supabase
      .from("profiles")
      .select("referral_code")
      .eq("user_id", req.userId)
      .single();

    if (error || !profile) {
      res.status(404).json({ error: "Profile not found" });
      return;
    }

    if (profile.referral_code) {
      res.json({ success: true, referralCode: profile.referral_code });
      return;
    }

    const referralCode = `CHB-${await generateUniqueCode(async (code) => {
      const { data } = await supabase.from("profiles").select("user_id").eq("referral_code", `CHB-${code}`).maybeSingle();
      return !!data;
    })}`;

    const { error: updateError } = await supabase
      .from("profiles")
      .update({ referral_code: referralCode })
      .eq("user_id", req.userId);

    if (updateError) {
      res.status(500).json({ error: `Failed to generate referral code: ${updateError.message}` });
      return;
    }

    res.json({ success: true, referralCode });
  } catch (err: unknown) {
    res.status(500).json({ error: safeClientMessage(err, "Failed to fetch referral code") });
  }
});

// POST /referrals/invite (RW-04, Roadmap continuation Feature 8/9)
// Body: { phone }
// referralInviteLimiter: every invitation is a real SMS to a number the caller chose, paid by CHiUBA, so it is bounded per user (SMS-cost abuse).
router.post("/invite", referralInviteLimiter, async (req, res) => {
  const { phone } = req.body as { phone?: string };
  if (!phone) {
    res.status(400).json({ error: "phone is required" });
    return;
  }

  try {
    const result = await sendReferralInvitation(req.userId!, phone);
    if (!result.success) {
      res.status(result.providerFailure ? 502 : 400).json({ error: result.error, ...(result.providerFailure ? { code: "INVITE_SMS_NOT_SENT" } : {}) });
      return;
    }
    res.status(201).json({ success: true, message: "Invitation sent" });
  } catch (err: unknown) {
    res.status(500).json({ error: safeClientMessage(err, "Failed to send invitation") });
  }
});

// GET /referrals — the current user's own sent invitations/referrals and
// what's been earned from them.
router.get("/", requireBoundPhoneForStageBReads, async (req, res) => {
  try {
    const { data, error } = await supabase
      .from("referrals")
      .select("id, referred_phone, status, reward_amount, invited_at, joined_at, rewarded_at")
      .eq("referrer_user_id", req.userId)
      .order("invited_at", { ascending: false });
    if (error) throw error;
    res.json({ success: true, referrals: data ?? [] });
  } catch (err: unknown) {
    res.status(500).json({ error: safeClientMessage(err, "Failed to fetch referrals") });
  }
});

export default router;
