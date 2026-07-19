import crypto from "crypto";
import { Router } from "express";
import { supabase, createAuthClient } from "../lib/supabase";
import { emitEvent } from "../lib/events";
import { recordConsents, writeAuditLog } from "../lib/compliance";
import { authMiddleware } from "../middleware/auth";
import { generateUniqueCode } from "../lib/codes";
import { getKYCProvider } from "../lib/kyc";
import { runSanctionsScreening } from "../lib/sanctionsScreening";
import { paymentProvider } from "../lib/payments";

const router = Router();

// In mock/dev mode: auto-confirm phone/email so login works without real SMS
// OTP or an email verification link. In production: require both.
function isMockMode(): boolean {
  return process.env.VFD_MOCK_MODE === "true" || process.env.NODE_ENV !== "production";
}

type CreateAccountResult =
  | { success: true; userId: string; accountNumber: string; referralCode: string }
  | { success: false; statusCode: number; error: string };

// Shared by /auth/register and /auth/verify-identity — creates the Supabase
// auth user + all application records (users, profiles, accounts, kyc, etc.)
// atomically via the create_user_onboarding RPC, rolling back the auth user
// if the RPC (or, when verifiedIdentity is passed, virtual account creation)
// fails so no orphaned auth record is left behind.
//
// verifiedIdentity is only passed by /auth/verify-identity, the one real
// entry point in the app (confirmed by reading the actual frontend —
// VerifyNumberScreen's own comment: a user "only exists after
// /auth/verify-identity"; /auth/register is not wired into any onboarding
// screen). Only then does this function provision a REAL VFD virtual
// account — no placeholder account numbers for a verified user, per the
// Transfers & Payments production build. /auth/register's unverified path
// is left on the old synthetic generateAccountNumber() fallback, unchanged —
// there is no identity to back a real VFD account at that point, and
// building one anyway would be exactly the "placeholder account" this
// design deliberately avoids.
async function createUserAccount(input: {
  phone: string;
  email?: string | null;
  password: string;
  fullName?: string | null;
  verifiedIdentity?: { type: "BVN" | "NIN"; providerReference: string } | null;
}): Promise<CreateAccountResult> {
  const { phone, email, password, fullName, verifiedIdentity } = input;

  const { data: authData, error: authError } = await supabase.auth.admin.createUser({
    phone,
    email: email ?? undefined,
    password,
    phone_confirm: isMockMode(),
    email_confirm: isMockMode() && !!email,
  });

  if (authError || !authData.user) {
    return { success: false, statusCode: 400, error: authError?.message ?? "Failed to create auth user" };
  }

  const userId = authData.user.id;

  let accountNumber: string;
  let provider: string | null = null;
  let providerReference: string | null = null;

  if (verifiedIdentity) {
    try {
      const virtualAccount = await paymentProvider.createVirtualAccount(userId, `${verifiedIdentity.type}-${verifiedIdentity.providerReference}`);
      if (!virtualAccount.success) throw new Error("Virtual account creation was not successful");
      accountNumber = virtualAccount.accountNumber;
      provider = paymentProvider.name;
      providerReference = virtualAccount.providerReference;
    } catch (vaError) {
      // No real account to hand back — delete the auth user, same as an
      // RPC failure below. Never leave an auth user with nothing behind it.
      await supabase.auth.admin.deleteUser(userId);
      return { success: false, statusCode: 502, error: `Could not provision your account number: ${(vaError as Error).message}` };
    }
  } else {
    accountNumber = generateAccountNumber();
  }

  const referralCode = `CHB-${await generateUniqueCode(async (code) => {
    const { data } = await supabase.from("profiles").select("user_id").eq("referral_code", `CHB-${code}`).maybeSingle();
    return !!data;
  })}`;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { error: rpcError } = await (supabase as any).rpc("create_user_onboarding", {
    p_user_id: userId,
    p_phone: phone,
    p_email: email ?? null,
    p_full_name: fullName ?? null,
    p_account_number: accountNumber,
    p_referral_code: referralCode,
    p_provider: provider,
    p_provider_reference: providerReference,
  });

  if (rpcError) {
    // Application records failed — delete auth user to maintain consistency
    await supabase.auth.admin.deleteUser(userId);
    return { success: false, statusCode: 500, error: `Onboarding failed: ${rpcError.message}` };
  }

  return { success: true, userId, accountNumber, referralCode };
}

// POST /auth/register
// Creates auth user + all application records atomically, returns session token
router.post("/register", async (req, res) => {
  const { phone, email, password, fullName, consents } = req.body;

  if (!phone || !password) {
    res.status(400).json({ error: "Phone and password are required" });
    return;
  }

  try {
    const result = await createUserAccount({ phone, email, password, fullName });
    if (!result.success) {
      res.status(result.statusCode).json({ error: result.error });
      return;
    }
    const { userId, accountNumber, referralCode } = result;

    // Sign in immediately to return a session token
    // Phone+password may require explicit Supabase config, so we use email+password (reliable in all configs)
    // If no email provided in dev mode, token is null — user must call /auth/login separately
    let token: string | null = null;
    if (isMockMode() && email) {
      const { data: signInData } = await createAuthClient().auth.signInWithPassword({
        email,
        password,
      });
      token = signInData?.session?.access_token ?? null;
    }

    // Record consents — fire-and-forget (never block registration on consent write)
    recordConsents({
      userId,
      policyVersion:           consents?.policyVersion ?? "1.0.0",
      ipAddress:               req.ip ?? undefined,
      deviceId:                consents?.deviceId ?? undefined,
      marketingCommunications: consents?.marketingCommunications ?? false,
    }).catch(err => console.error("[COMPLIANCE] Consent recording failed:", (err as Error).message));

    // Emit audit event — only after confirmed full success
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

// POST /auth/verify-identity
// Verifies BVN/NIN through the KYC provider abstraction (backend/src/lib/kyc) and,
// only on success, creates the account using the provider-verified legal name —
// the app never asks the user to type a name, and nothing is created on failure.
router.post("/verify-identity", async (req, res) => {
  const { type, value, phoneNumber, email } = req.body as {
    type?: "BVN" | "NIN"; value?: string; phoneNumber?: string; email?: string;
  };

  if (!phoneNumber || !type || (type !== "BVN" && type !== "NIN")) {
    res.status(400).json({ error: "phoneNumber and type ('BVN' or 'NIN') are required" });
    return;
  }
  if (!value || !/^\d{11}$/.test(value)) {
    res.status(400).json({ error: `${type} must be exactly 11 digits` });
    return;
  }

  try {
    const provider = getKYCProvider();
    const result = type === "BVN" ? await provider.verifyBVN(value) : await provider.verifyNIN(value);

    if (!result.success) {
      res.status(422).json({ error: result.message ?? "We couldn't verify your identity. Please check your details and try again." });
      return;
    }

    // Never stored, never returned — only used transiently below to sign in
    // and issue a session. The PIN (set later via /auth/set-pin) becomes the
    // account's real credential.
    const placeholderPassword = crypto.randomBytes(24).toString("hex");

    const accountResult = await createUserAccount({
      phone: phoneNumber,
      email,
      password: placeholderPassword,
      fullName: result.verifiedFullName,
      verifiedIdentity: { type, providerReference: result.providerReference },
    });
    if (!accountResult.success) {
      res.status(accountResult.statusCode).json({ error: accountResult.error });
      return;
    }
    const { userId, accountNumber, referralCode } = accountResult;

    const valueHash = crypto.createHash("sha256").update(value).digest("hex");

    await supabase.from("identity_verification").upsert({
      user_id:             userId,
      bvn_verified:        type === "BVN",
      nin_verified:        type === "NIN",
      provider:            "vfd",
      provider_reference:  result.providerReference,
      verification_level:  1,
      verification_status: "verified",
      updated_at:          new Date().toISOString(),
    });

    const checksTable = type === "BVN" ? "bvn_checks" : "nin_checks";
    const hashColumn = type === "BVN" ? "bvn_hash" : "nin_hash";
    await supabase.from(checksTable).insert({
      user_id:      userId,
      [hashColumn]: valueHash,
      match_score:  result.matchScore ?? null,
      provider:     "vfd",
      status:       "verified",
    });

    await supabase.from("profiles").update({ [hashColumn]: valueHash }).eq("user_id", userId);

    // Sanctions/watchlist screening — must run before any tier is granted,
    // on the provider-verified legal name (never a user-typed one). A match
    // does NOT fail the request or reveal anything to the user (never tip
    // off a screening subject) — it simply withholds the tier grant below
    // and, via recomputeRiskProfile inside runSanctionsScreening, pushes
    // risk_state to "restricted", which enforceRules() already blocks all
    // money-moving actions for. The account and session still proceed
    // normally from the user's point of view.
    const screening = await runSanctionsScreening(userId, result.verifiedFullName ?? "");

    // Successful BVN/NIN verification is CBN Tier 1 — never downgrades an
    // already-higher tier (e.g. admin-approved Tier 2/3 via POST /admin/kyc/:id/approve).
    const { data: existingKyc } = await supabase
      .from("kyc_profiles")
      .select("kyc_tier")
      .eq("user_id", userId)
      .maybeSingle();
    if (screening.cleared && (!existingKyc || (existingKyc.kyc_tier ?? 0) < 1)) {
      // profiles.kyc_tier/kyc_status is a denormalized copy the admin dashboard
      // reads directly (admin.ts's GET /admin/kyc list and the approve/reject
      // routes keep both tables in sync) — this self-serve path must too, or
      // the dashboard shows a stale "unverified" user who is actually Tier 1.
      await Promise.all([
        supabase.from("kyc_profiles").upsert({
          user_id:     userId,
          kyc_tier:    1,
          kyc_status:  "tier1_verified",
          submitted_at: new Date().toISOString(),
          approved_at:  new Date().toISOString(),
        }),
        supabase.from("profiles").update({ kyc_tier: 1, kyc_status: "tier1_verified" }).eq("user_id", userId),
      ]);
    } else if (!screening.cleared) {
      // Held for compliance review — kyc_tier deliberately left untouched
      // (never silently granted, never silently downgraded). Visible to
      // compliance via kyc_profiles/profiles; invisible to the user, who
      // still gets a normal-looking session below.
      await Promise.all([
        supabase.from("kyc_profiles").upsert({ user_id: userId, kyc_status: "sanctions_review", submitted_at: new Date().toISOString() }),
        supabase.from("profiles").update({ kyc_status: "sanctions_review" }).eq("user_id", userId),
      ]);
    }

    let token: string | null = null;
    let refreshToken: string | null = null;
    if (email) {
      const { data: signInData } = await createAuthClient().auth.signInWithPassword({
        email,
        password: placeholderPassword,
      });
      token = signInData?.session?.access_token ?? null;
      refreshToken = signInData?.session?.refresh_token ?? null;
    }

    await emitEvent({
      eventType: "account_created",
      aggregateId: userId,
      aggregateType: "user",
      payload: { userId, accountNumber, phone: phoneNumber, referralCode },
      initiatedBy: userId,
      source: "onboarding",
    });

    await writeAuditLog({
      action:     "kyc_verified",
      userId,
      entityId:   userId,
      entityType: "user",
      metadata:   { type, provider: "vfd", providerReference: result.providerReference, ip: req.ip ?? null },
    });

    res.status(201).json({
      success:          true,
      userId,
      accountNumber,
      referralCode,
      token,
      refreshToken,
      verifiedFullName: result.verifiedFullName,
      message:          "Identity verified and account created",
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Identity verification failed";
    res.status(500).json({ error: message });
  }
});

// POST /auth/set-pin
// Turns the placeholder-password account created at /auth/verify-identity into
// one the user can actually log into with their real PIN. Body carries the
// PIN-derived password (derivePassword() client-side) — the raw PIN itself
// still never leaves the device.
router.post("/set-pin", authMiddleware, async (req, res) => {
  const { password } = req.body as { password?: string };

  if (!password) {
    res.status(400).json({ error: "password is required" });
    return;
  }

  try {
    const { error } = await supabase.auth.admin.updateUserById(req.userId, { password });
    if (error) {
      res.status(500).json({ error: `Failed to set PIN: ${error.message}` });
      return;
    }

    await supabase.from("profiles").update({ pin_set: true }).eq("user_id", req.userId);

    res.json({ success: true, message: "PIN set" });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Failed to set PIN";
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
    // Split into separate queries rather than one PostgREST embed — accounts.owner_id
    // is polymorphic (a user OR a group), so it carries no real foreign key for
    // PostgREST to auto-detect, and embedding it here always failed with PGRST200
    // ("no relationship found"), masked as a generic 404 by the check below. This
    // route had no real caller until now, so the bug went unnoticed.
    const { data: user, error } = await supabase
      .from("users")
      .select(`
        id, phone_number, email, status, created_at,
        identity_verification ( phone_verified, bvn_verified, nin_verified, verification_level, verification_status )
      `)
      .eq("id", req.userId)
      .single();

    if (error || !user) {
      res.status(404).json({ error: "User not found" });
      return;
    }

    // Verification state lives in Supabase Auth (email_confirmed_at), not our
    // own users table — read once here so callers (e.g. Download Statement's
    // "edit only if unverified" rule) don't each need their own admin lookup.
    const [{ data: authUser }, { data: profile }, { data: account }] = await Promise.all([
      supabase.auth.admin.getUserById(req.userId),
      supabase.from("profiles").select("address").eq("user_id", req.userId).maybeSingle(),
      supabase.from("accounts").select("id, account_number, balance, currency, account_status").eq("owner_id", req.userId).eq("owner_type", "user").maybeSingle(),
    ]);

    res.json({
      success: true,
      user: { ...user, accounts: account ? [account] : [] },
      emailVerified: !!authUser?.user?.email_confirmed_at,
      hasAddress: !!profile?.address,
    });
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

// DELETE /auth/account
// Permanently revokes login access and scrubs PII. Never touches accounts.balance,
// ledger_entries, transactions, or group_members — those stay intact for audit history
// (CLAUDE.md: the ledger is immutable). Ban happens first since it's the step that
// actually revokes access — public.users is our own mirror table, not the Supabase Auth
// credential record, so scrubbing it alone would not stop a login.
router.delete("/account", authMiddleware, async (req, res) => {
  const userId = req.userId;

  try {
    const { error: banError } = await supabase.auth.admin.updateUserById(userId, {
      ban_duration: "876000h", // ~100 years — effectively permanent
    });

    if (banError) {
      res.status(500).json({ error: `Failed to revoke access: ${banError.message}` });
      return;
    }

    const tombstonePhone = `deleted-${userId}`;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { error: rpcError } = await (supabase as any).rpc("delete_user_account", {
      p_user_id: userId,
      p_tombstone_phone: tombstonePhone,
    });

    if (rpcError) {
      // Access is already revoked (the guarantee that matters most), but PII
      // scrub failed — this is an audit gap that needs investigation, not a
      // reason to tell the user deletion failed when they can no longer log in.
      console.error("[AUDIT FAILURE] Account banned but PII scrub failed — requires investigation:", {
        userId,
        error: rpcError.message,
      });
    }

    await writeAuditLog({
      action:     "account_deleted",
      userId,
      entityId:   userId,
      entityType: "user",
      metadata:   { ip: req.ip ?? null, piiScrubFailed: !!rpcError },
    });

    res.json({ success: true, message: "Account deleted" });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Account deletion failed";
    res.status(500).json({ error: message });
  }
});

function generateAccountNumber(): string {
  return "9" + Math.floor(Math.random() * 9_000_000_000 + 1_000_000_000).toString();
}

export default router;
