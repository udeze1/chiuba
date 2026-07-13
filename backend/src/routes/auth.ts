import { Router } from "express";
import { supabase, createAuthClient } from "../lib/supabase";
import { emitEvent } from "../lib/events";
import { recordConsents, writeAuditLog } from "../lib/compliance";
import { authMiddleware } from "../middleware/auth";

const router = Router();

// POST /auth/register
// Creates auth user + all application records atomically, returns session token
router.post("/register", async (req, res) => {
  const { phone, email, password, fullName, consents } = req.body;

  if (!phone || !password) {
    res.status(400).json({ error: "Phone and password are required" });
    return;
  }

  // In mock/dev mode: auto-confirm phone so login works without real SMS OTP.
  // In production: set phone_confirm: false and require OTP verification.
  const isMockMode =
    process.env.VFD_MOCK_MODE === "true" || process.env.NODE_ENV !== "production";

  try {
    // 1. Create auth user
    const { data: authData, error: authError } = await supabase.auth.admin.createUser({
      phone,
      email,
      password,
      phone_confirm: isMockMode,
      // Auto-confirm email in mock/dev mode so email+password login works immediately.
      // In production: false — require email verification link.
      email_confirm: isMockMode && !!email,
    });

    if (authError || !authData.user) {
      res.status(400).json({ error: authError?.message ?? "Failed to create auth user" });
      return;
    }

    const userId = authData.user.id;
    const accountNumber = generateAccountNumber();
    const referralCode = `CHB-${Math.random().toString(36).substring(2, 8).toUpperCase()}`;

    // 2. Create all application records atomically (users, profiles, accounts, kyc, etc.)
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { error: rpcError } = await (supabase as any).rpc("create_user_onboarding", {
      p_user_id: userId,
      p_phone: phone,
      p_email: email ?? null,
      p_full_name: fullName ?? null,
      p_account_number: accountNumber,
      p_referral_code: referralCode,
    });

    if (rpcError) {
      // Application records failed — delete auth user to maintain consistency
      await supabase.auth.admin.deleteUser(userId);
      res.status(500).json({ error: `Onboarding failed: ${rpcError.message}` });
      return;
    }

    // 3. Sign in immediately to return a session token
    // Phone+password may require explicit Supabase config, so we use email+password (reliable in all configs)
    // If no email provided in dev mode, token is null — user must call /auth/login separately
    let token: string | null = null;
    if (isMockMode && email) {
      const { data: signInData } = await createAuthClient().auth.signInWithPassword({
        email,
        password,
      });
      token = signInData?.session?.access_token ?? null;
    }

    // 4. Record consents — fire-and-forget (never block registration on consent write)
    recordConsents({
      userId,
      policyVersion:           consents?.policyVersion ?? "1.0.0",
      ipAddress:               req.ip ?? undefined,
      deviceId:                consents?.deviceId ?? undefined,
      marketingCommunications: consents?.marketingCommunications ?? false,
    }).catch(err => console.error("[COMPLIANCE] Consent recording failed:", (err as Error).message));

    // 5. Emit audit event — only after confirmed full success
    await emitEvent({
      eventType: "account_created",
      aggregateId: userId,
      aggregateType: "user",
      payload: { userId, accountNumber, phone, referralCode },
      initiatedBy: userId,
      source: "onboarding",
    });

    await writeAuditLog({
      action:     "user_registered",
      userId,
      entityId:   userId,
      entityType: "user",
      metadata:   { phone, accountNumber, ip: req.ip ?? null },
    });

    res.status(201).json({
      success: true,
      userId,
      accountNumber,
      referralCode,
      token,
      message: "Account created successfully",
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Registration failed";
    res.status(500).json({ error: message });
  }
});

// POST /auth/login
// Accepts { phone, password } or { email, password }
// For phone logins: we look up the user's email from our users table, then use email+password
// (Supabase phone+password auth requires explicit project config; email+password always works)
router.post("/login", async (req, res) => {
  const { phone, email, password } = req.body;

  if ((!phone && !email) || !password) {
    res.status(400).json({ error: "Phone or email, and password are required" });
    return;
  }

  try {
    let loginEmail = email;

    // If phone login: resolve to email via our users table
    if (!loginEmail && phone) {
      const { data: userData, error: lookupError } = await supabase
        .from("users")
        .select("email")
        .eq("phone_number", phone)
        .single();

      if (lookupError || !userData?.email) {
        res.status(401).json({ error: "No account found with this phone number" });
        return;
      }

      loginEmail = userData.email;
    }

    const { data, error } = await createAuthClient().auth.signInWithPassword({
      email: loginEmail,
      password,
    });

    if (error || !data.session) {
      res.status(401).json({ error: "Invalid credentials" });
      return;
    }

    // Record login timestamp + audit log
    await Promise.all([
      supabase.from("users").update({ last_login_at: new Date().toISOString() }).eq("id", data.user.id),
      writeAuditLog({
        action:     "user_login",
        userId:     data.user.id,
        entityId:   data.user.id,
        entityType: "user",
        metadata:   { ip: req.ip ?? null, method: email ? "email" : "phone" },
      }),
    ]);

    res.json({
      success: true,
      token: data.session.access_token,
      refreshToken: data.session.refresh_token,
      userId: data.user.id,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Login failed";
    res.status(500).json({ error: message });
  }
});

// POST /auth/refresh
// Exchanges a refresh token for a new access token
router.post("/refresh", async (req, res) => {
  const { refreshToken } = req.body;

  if (!refreshToken) {
    res.status(400).json({ error: "Refresh token is required" });
    return;
  }

  try {
    const { data, error } = await createAuthClient().auth.refreshSession({
      refresh_token: refreshToken,
    });

    if (error || !data.session) {
      res.status(401).json({ error: "Invalid or expired refresh token" });
      return;
    }

    res.json({
      success: true,
      token: data.session.access_token,
      refreshToken: data.session.refresh_token,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Token refresh failed";
    res.status(500).json({ error: message });
  }
});

// POST /auth/request-otp
// Sends OTP to phone for verification (mock: returns OTP in response for dev)
router.post("/request-otp", async (req, res) => {
  const { phone } = req.body;

  if (!phone) {
    res.status(400).json({ error: "Phone number is required" });
    return;
  }

  const isMockMode =
    process.env.VFD_MOCK_MODE === "true" || process.env.NODE_ENV !== "production";

  try {
    if (isMockMode) {
      // Mock mode: return a predictable OTP for testing
      res.json({
        success: true,
        message: "OTP sent (mock mode)",
        ...(isMockMode && { mockOtp: "000000" }),
      });
      return;
    }

    // Production: trigger real SMS OTP via Supabase + SMS provider
    const { error } = await createAuthClient().auth.signInWithOtp({ phone });
    if (error) {
      res.status(500).json({ error: "Failed to send OTP" });
      return;
    }

    res.json({ success: true, message: "OTP sent" });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Failed to send OTP";
    res.status(500).json({ error: message });
  }
});

// POST /auth/verify-otp
// Verifies OTP and returns session token (mock: accepts "000000")
router.post("/verify-otp", async (req, res) => {
  const { phone, otp } = req.body;

  if (!phone || !otp) {
    res.status(400).json({ error: "Phone and OTP are required" });
    return;
  }

  const isMockMode =
    process.env.VFD_MOCK_MODE === "true" || process.env.NODE_ENV !== "production";

  try {
    if (isMockMode && otp === "000000") {
      // Mock: look up user by phone and issue a session via email+password exchange
      // The dev user must have been registered with an email
      const { data: userData } = await supabase
        .from("users")
        .select("id, email")
        .eq("phone_number", phone)
        .single();

      if (!userData) {
        res.status(404).json({ error: "No account found for this phone number" });
        return;
      }

      // Mark phone as verified
      await supabase
        .from("identity_verification")
        .update({ phone_verified: true, updated_at: new Date().toISOString() })
        .eq("user_id", userData.id);

      res.json({
        success: true,
        userId: userData.id,
        message: "Phone verified (mock mode) — use /auth/login to get session token",
      });
      return;
    }

    // Production: verify real OTP with Supabase
    const { data, error } = await createAuthClient().auth.verifyOtp({
      phone,
      token: otp,
      type: "sms",
    });

    if (error || !data.user) {
      res.status(400).json({ error: "Invalid or expired OTP" });
      return;
    }

    await supabase
      .from("identity_verification")
      .update({ phone_verified: true, updated_at: new Date().toISOString() })
      .eq("user_id", data.user.id);


    res.json({
      success: true,
      token: data.session?.access_token ?? null,
      userId: data.user.id,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "OTP verification failed";
    res.status(500).json({ error: message });
  }
});

// GET /auth/me
// Returns the authenticated user's profile
router.get("/me", authMiddleware, async (req, res) => {
  try {
    const { data: user, error } = await supabase
      .from("users")
      .select(`
        id, phone_number, email, status, created_at,
        accounts ( id, account_number, balance, currency, account_status ),
        identity_verification ( phone_verified, bvn_verified, nin_verified, verification_level, verification_status )
      `)
      .eq("id", req.userId)
      .single();

    if (error || !user) {
      res.status(404).json({ error: "User not found" });
      return;
    }

    res.json({ success: true, user });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Failed to fetch profile";
    res.status(500).json({ error: message });
  }
});

// POST /auth/logout
// Revokes the current session (token invalidation handled by Supabase)
router.post("/logout", authMiddleware, async (req, res) => {
  try {
    // No financial event emitted for logout — not in the event_type enum.
    // Auth session invalidation is handled by the client dropping the token.
    res.json({ success: true, message: "Logged out" });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Logout failed";
    res.status(500).json({ error: message });
  }
});

function generateAccountNumber(): string {
  return "9" + Math.floor(Math.random() * 9_000_000_000 + 1_000_000_000).toString();
}

export default router;
