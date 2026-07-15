import { Router } from "express";
import { supabase } from "../lib/supabase";
import { authMiddleware } from "../middleware/auth";
import { generateUniqueCode } from "../lib/codes";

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
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to fetch referral code" });
  }
});

export default router;
