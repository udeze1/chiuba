import crypto from "crypto";
import { Router } from "express";
import { supabase, createAuthClient } from "../lib/supabase";
import { emitEvent } from "../lib/events";
import { recordVerifiedEmailChange } from "../lib/recoveryEmailChannel";
import { requireBoundPhoneForStageBReads } from "../middleware/requireBoundPhoneForStageBReads";
import { replacementRuleFor, replacementPendingAnswer, replacementPendingFor } from "../lib/deviceReplacement";
import { recordConsents, writeAuditLog } from "../lib/compliance";
import { requirePinVerified } from "../middleware/requirePinVerified";
import { authMiddleware } from "../middleware/auth";
import { generateUniqueCode } from "../lib/codes";
import { getKYCProvider } from "../lib/kyc";
import { claimIdentity, claimIdentityDual, IDENTITY_REVIEW_MESSAGE } from "../lib/identityClaims";
import { identityHashes, IdentityHashConfigError } from "../lib/identityHash";
import { applyKycDecision, emitEventOnce, recordIdentityEvidence, kycStepComplete, kycAlert } from "../lib/kycDecision";
import { evaluateOnboardingLiveness } from "../lib/kyc/onboardingLivenessPolicy";
import { runSanctionsScreening } from "../lib/sanctionsScreening";
import { sanctionsRowTrustedForClearance } from "../lib/sanctions";
import { runIdentityLookup, runLivenessAndMatch } from "../lib/kyc/adapter";
import { paymentProvider } from "../lib/payments";
import { otpProvider } from "../lib/otpProvider";
import { otpRequestLimiter, otpVerifyLimiter, livenessLimiter } from "../middleware/rateLimiter";
import { trackLoginDeviceAndSession, removeDevice, decodeSupabaseSessionId } from "../lib/deviceTracking";
import { linkReferralOnSignup, creditReferralRewardIfEligible } from "../lib/referrals";
import { checkFinancialObligations } from "../lib/accountDeletionGuard";
import { isMockOtpEnabled, MOCK_OTP_CODE } from "../lib/otpMode";
import { normalizeNigerianMobile, parseNigerianMobile, phoneRejectionMessage, toBareInternational, legacyPhoneForms } from "../lib/phone";
import { checkLock, recordFailure, recordSuccess, lockedMessage, consumeAllowance } from "../lib/attemptGuard";
import { normaliseEmail, requestEmailChange, verifyEmailChangeCode } from "../lib/emailChange";
import { bearerToken } from "../lib/forwardedUserRpc";
import { livenessJsonParser } from "../lib/bodyParsers";
import { loadOnboardingState } from "../lib/onboardingState";
import { sessionIdOf, sessionPinState, recordPasswordSession, sessionHasPhoneCodeRecord, getPinRecord, createAccountPin, checkAccountPin, markPinVerified, recordOtpProof, attachDeviceToProof, peppersOrNull } from "../lib/pinService";
import { isAcceptableNewLoginPin } from "../lib/pinPolicy";
import { checkSelfieBase64 } from "../lib/selfieImage";
import { safeClientMessage } from "../lib/customerErrors";
import {
  issueDeviceChallenge, parseDeviceProof, verifyDeviceProof, activateDevice,
  getBoundDevice, hasEverBoundDevice, getNewDeviceRestriction, bindDeviceOnSessionIssue, consumeChallengeNonce, type DeviceProof,
} from "../lib/deviceBinding";
import { requireBoundDevice } from "../middleware/requireBoundDevice";
import { sensitiveActionGuards, sensitiveActionGuardsWhen } from "../middleware/sensitiveAction";

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const OTP_CODE_REGEX = /^\d{6}$/;

const router = Router();

// Phone numbers: ONE canonical form everywhere in Chiuba's own tables, E.164 with the plus (+2348012345678); see lib/phone.ts. Supabase Auth keeps its own
// copy as digits without the plus (2348012345678), produced by toBareInternational(). Local input (0801...) is accepted by the routes and converted on the way in.

// In mock/dev mode: auto-confirm phone/email so login works without real SMS
// OTP or an email verification link. In production: require both.

// Development-only helper for the mock-OTP branch of /verify-otp (never reached
// unless isMockOtpEnabled()). admin.listUsers() returns only ONE page (50 users by
// default), so scanning just that page silently failed to find any customer past the
// first 50 — a dev database with thousands of users could not sign an existing
// customer in through the mock OTP at all. Pages through every user instead.
async function findAuthUserByPhone(e164Phone: string): Promise<{ user: { id: string; email?: string | null } | null; failed: boolean }> {
  const perPage = 1000;
  for (let page = 1; page <= 100; page++) {
    const { data, error } = await supabase.auth.admin.listUsers({ page, perPage });
    if (error || !data) return { user: null, failed: true };
    const hit = data.users.find(u => u.phone === e164Phone);
    if (hit) return { user: hit, failed: false };
    if (data.users.length < perPage) break;
  }
  return { user: null, failed: false };
}

type CreateAccountResult =
  | { success: true; userId: string; accountNumber: string; referralCode: string }
  | { success: false; statusCode: number; error: string };

// ── Auth identity vs. CHiUBA account (Onboarding Remediation Phase 1) ─────────
//
// Two things used to be conflated under one name: the Supabase Auth identity
// (proof of phone control) and the CHiUBA financial account (profiles/
// accounts/kyc_profiles). provisionChiubaAccount() is the part shared by both
// real callers — it never creates or deletes an auth user; by the time it
// runs, one already exists and, for /verify-identity's real onboarding path,
// must survive any failure here so the user can resume without redoing OTP.
//
// create_user_onboarding is a single Postgres function, one transaction
// (confirmed against its real, current SQL —
// supabase/migrations/20260731_account_provider_fields.sql — before writing
// this): six INSERTs (users/profiles/accounts/kyc_profiles/
// identity_verification/authentication). Postgres itself rolls back all six
// on any failure inside it, so no manual cleanup is needed here for that
// failure mode. VA-provisioning failure happens strictly before any DB
// write, so there's nothing to clean up there either. This function is NOT
// idempotent for a given user_id (plain INSERTs, no upsert) — callers are
// responsible for not invoking it twice for the same user; /verify-identity
// below guards this explicitly.
async function provisionChiubaAccount(input: {
  userId: string;
  phone: string;
  email?: string | null;
  fullName?: string | null;
  verifiedIdentity?: { type: "BVN" | "NIN"; providerReference: string } | null;
}): Promise<CreateAccountResult> {
  const { userId, phone, email, fullName, verifiedIdentity } = input;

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
    // A second simultaneous first-time request for the same customer loses the race on the account's primary key (Postgres rolled its attempt back, nothing was
    // half-written, and the winning request is finishing the verification). Say that, instead of exposing the database's constraint name; the customer's retry
    // takes the normal "already verified" path.
    if ((rpcError as { code?: string }).code === "23505") {
      return { success: false, statusCode: 409, error: "Your account is already being set up. Please wait a moment and try again." };
    }
    return { success: false, statusCode: 500, error: `Onboarding failed: ${rpcError.message}` };
  }

  return { success: true, userId, accountNumber, referralCode };
}


// POST /auth/register — RETIRED (Onboarding Stage, F2). It created a customer record (profiles, users, wallet account) for any phone number WITHOUT proof the caller
// held it: a squatting / pre-hijack risk and a second way to create the same person under a different phone format. The app never called it and no script, test, dashboard
// or website does. The only routes that create a customer are now the OTP-first ones: /auth/request-otp -> /auth/verify-otp -> /auth/verify-identity.
// It is removed outright (not stubbed), so it answers like any unknown path; tests/auth/onboarding-routes.isolated.test.ts pins that.

// POST /auth/verify-identity
// Verifies BVN/NIN through the KYC provider abstraction (backend/src/lib/kyc) and,
// only on success, attaches the CHiUBA financial account (profiles/accounts/kyc)
// to the CALLER'S ALREADY-AUTHENTICATED identity — never creates a new auth
// user itself.
//
// Onboarding Remediation Phase 1: the auth identity (auth.users + session) is
// established earlier, at OTP verification (/auth/verify-otp) — this route
// only ever adds data onto that existing identity. Phone and email are
// derived from the authenticated session itself (supabase.auth.admin.getUserById),
// never trusted from the request body — a valid session for one phone can no
// longer be used to write a different phone's identity record, which the old
// client-supplied phoneNumber/email fields allowed.
router.post("/verify-identity", authMiddleware, async (req, res) => {
  const { type, value, referredByCode, consents } = req.body as {
    type?: "BVN" | "NIN"; value?: string; referredByCode?: string;
    consents?: { policyVersion?: string; deviceId?: string };
  };

  if (!type || (type !== "BVN" && type !== "NIN")) {
    res.status(400).json({ error: "type ('BVN' or 'NIN') is required" });
    return;
  }
  if (!value || !/^\d{11}$/.test(value)) {
    res.status(400).json({ error: `${type} must be exactly 11 digits` });
    return;
  }

  try {
    const userId = req.userId;

    // Idempotency guard — create_user_onboarding's INSERTs are not
    // idempotent, and calling it twice for the same user_id would surface as
    // a confusing 500 (duplicate-key violation). A profiles row already
    // existing means this exact step already completed successfully for
    // this identity; treat a retry as a clean, side-effect-free success
    // rather than attempting it again.
    // "Already done" means the records SAY the identity was verified (a verified BVN/NIN), not merely that a profile row exists. The account is created before the
    // verification flags are written, so a profile without them is a half-finished earlier attempt: it must be completed, never reported as verified.
    const onboarding = await loadOnboardingState(userId);
    // Stage 2 (FI-013): "verified" also means the KYC decision and the identity evidence were actually recorded. A customer whose verification flag was written but whose tier decision or
    // evidence write failed is FINISHED here (no second provider call: that check was already paid for), never reported as verified over a missing decision.
    let storedVerification: { verifiedFullName: string | null; providerReference: string } | null = null;
    if (onboarding.profileExists && onboarding.identityVerified) {
      const step = await kycStepComplete(userId);
      if (step === null) { res.status(503).json({ error: "We couldn't verify your identity right now. Please try again in a moment.", code: "IDENTITY_UNAVAILABLE" }); return; }
      if (step.complete) {
        // crash-gap repair: the decision committed but the process stopped before the event. A LATER request emits it (once); a replay never emits twice.
        if (step.tier >= 1 && onboarding.selfieVerified && await emitEventOnce(userId, "identity_verification_completed", { type }, userId, "onboarding")) {
          creditReferralRewardIfEligible(userId, "kyc_verified").catch(err => console.error("[REFERRALS] creditReferralRewardIfEligible failed:", (err as Error).message));
        }
        res.status(200).json({ success: true, alreadyVerified: true, stage: onboarding.stage, message: step.tier >= 1 ? "Identity already verified for this account" : "Your details have been received. We will confirm your verification shortly." });
        return;
      }
      const [ivRow, profRow] = await Promise.all([
        supabase.from("identity_verification").select("provider_reference").eq("user_id", userId).maybeSingle(),
        supabase.from("profiles").select("full_name").eq("user_id", userId).maybeSingle(),
      ]);
      if (ivRow.error || profRow.error) { res.status(503).json({ error: "We couldn't verify your identity right now. Please try again in a moment.", code: "IDENTITY_UNAVAILABLE" }); return; }
      storedVerification = { verifiedFullName: (profRow.data as { full_name?: string | null } | null)?.full_name ?? null, providerReference: (ivRow.data as { provider_reference?: string | null } | null)?.provider_reference ?? "" };
    }
    const resumingPartial = onboarding.profileExists;

    const { data: authUserData, error: authUserError } = await supabase.auth.admin.getUserById(userId);
    if (authUserError || !authUserData.user?.phone) {
      res.status(401).json({ error: "Could not resolve your authenticated phone number. Please verify your number again." });
      return;
    }
    const phoneNumber = normalizeNigerianMobile(`+${authUserData.user.phone.replace(/^\+/, "")}`);
    if (!phoneNumber) {
      res.status(422).json({ error: "The phone number on this sign-in is not a valid Nigerian mobile number. Please verify your number again." });
      return;
    }
    const email = authUserData.user.email ?? `${toBareInternational(phoneNumber)}@chiuba.local`;

    // A2 (kyc.v1): the provider answer is validated by the adapter. Only a COMPLETED, valid, affirmative lookup verifies the customer; success:true with a missing name or reference is ambiguous; a thrown error,
    // a pending or ambiguous answer holds (the customer retries, nothing is created); Chiuba-side input problems are refused before any provider call.
    let result: { success: boolean; verifiedFullName: string | null; providerReference: string; matchScore?: number; message?: string };
    if (storedVerification) {
      result = { success: true, ...storedVerification };
    } else {
      const lookup = await runIdentityLookup(getKYCProvider(), type, value, undefined, { subjectUserId: userId, provider: "vfd" });
      if (lookup.outcome === "rejected_input") { res.status(422).json({ error: "Please check the number and try again.", code: "IDENTITY_INPUT_INVALID" }); return; }
      if (lookup.outcome !== "completed") {
        console.error("[ONBOARDING] verify-identity: the provider result was not usable:", lookup.outcome, lookup.failureClass);
        res.status(500).json({ error: "We couldn't verify your identity right now. Please try again in a moment.", code: "IDENTITY_UNAVAILABLE" });
        return;
      }
      if (lookup.decision !== "positive") { res.status(422).json({ error: lookup.message ?? "We couldn't verify your identity. Please check your details and try again." }); return; }
      result = { success: true, verifiedFullName: lookup.verifiedFullName, providerReference: lookup.providerReference as string, ...(lookup.matchScore !== null ? { matchScore: lookup.matchScore } : {}) };
    }

    // One verified BVN / NIN per Chiuba account. Claimed BEFORE anything is created or marked verified, atomically in the database. A conflict is never merged or overwritten and never
    // says who else holds it: it goes to staff review and the customer stays where they are (they can come back; nothing is lost).
    // Stage 3 (Batch 5): with no key configured (today, everywhere) this is EXACTLY the legacy unkeyed hash and claim_identity; with a key active the dual-lookup claim is used.
    let hashes: ReturnType<typeof identityHashes>;
    try { hashes = identityHashes(type as "BVN" | "NIN", value); }
    catch (e) { console.error("[IDENTITY] hashing is not configured safely; the request was refused:", e instanceof IdentityHashConfigError ? e.problems.length + " problem(s)" : "unexpected"); res.status(503).json({ error: "We couldn't verify your identity right now. Please try again in a moment.", code: "IDENTITY_UNAVAILABLE" }); return; }
    const valueHash = hashes.current ? hashes.current.hash : hashes.legacy;
    const hashVersion = hashes.current ? hashes.current.version : 1;
    const claim = hashes.current ? await claimIdentityDual(userId, type as "BVN" | "NIN", { legacy: hashes.legacy, current: hashes.current }) : await claimIdentity(userId, type as "BVN" | "NIN", valueHash);
    if (claim === "conflict") { res.status(409).json({ error: IDENTITY_REVIEW_MESSAGE, code: "IDENTITY_UNDER_REVIEW" }); return; }
    if (claim === "error") { res.status(503).json({ error: "We couldn't verify your identity right now. Please try again in a moment.", code: "IDENTITY_UNAVAILABLE" }); return; }

    // Legal consent — required before ANY CHiUBA record is created, not a
    // best-effort side effect. Moved to run BEFORE account provisioning
    // (previously ran after, with a rollback that deleted the auth user on
    // failure): under this architecture the auth identity must survive a
    // failure here so the user can resume, and since nothing else has been
    // written yet at this point, a consent failure now needs no rollback at
    // all — there's nothing to unwind.
    try {
      await recordConsents({
        userId,
        policyVersion: consents?.policyVersion ?? "1.0.0",
        versionDefaulted: !consents?.policyVersion,
        ipAddress: req.ip ?? undefined,
        deviceId: consents?.deviceId ?? undefined,
        // Marketing consent is never bundled with required legal consent —
        // it defaults false here and is opted into separately, later, from
        // Settings → Notifications.
        marketingCommunications: false,
      });
    } catch (consentError) {
      console.error("[COMPLIANCE] Consent recording failed — identity verification not completed:", {
        userId,
        error: (consentError as Error).message,
      });
      res.status(500).json({ error: "We couldn't record your consent. Please try again." });
      return;
    }

    let accountNumber: string; let referralCode: string;
    if (resumingPartial) {
      // The account, wallet and profile were created by an earlier attempt that stopped before the identity flags were written. They are NOT created again
      // (the provisioning function is not repeatable); this attempt only finishes the verification and reports the existing account.
      const [{ data: acct }, { data: prof }] = await Promise.all([
        supabase.from("accounts").select("account_number").eq("owner_id", userId).eq("owner_type", "user").eq("account_type", "user_main").limit(1).maybeSingle(),
        supabase.from("profiles").select("referral_code").eq("user_id", userId).maybeSingle(),
      ]);
      accountNumber = (acct as { account_number?: string } | null)?.account_number ?? "";
      referralCode = (prof as { referral_code?: string } | null)?.referral_code ?? "";
    } else {
      const accountResult = await provisionChiubaAccount({
        userId,
        phone: phoneNumber,
        email,
        fullName: result.verifiedFullName,
        verifiedIdentity: { type, providerReference: result.providerReference },
      });
      if (!accountResult.success) {
        // No rollback needed: provisionChiubaAccount() never partially writes
        // (VA failure precedes any DB write; RPC failure is rolled back by
        // Postgres itself) — the auth identity is untouched either way, and
        // the user can simply retry.
        res.status(accountResult.statusCode).json({ error: accountResult.error });
        return;
      }
      ({ accountNumber, referralCode } = accountResult);
      // The account row now exists, so this session's phone-code record can finally be stored (it could not be at /verify-otp). Only a session that just CREATED the account gets it; a failure leaves no record, and binding then asks for a fresh code.
      await recordOtpProof(sessionIdOf(req.headers.authorization), userId);

      // RW-04/RL-07 (Roadmap continuation, Feature 8/9) — never blocks or
      // fails verification; an invalid/unknown code is silently ignored.
      linkReferralOnSignup(userId, phoneNumber, referredByCode).catch(err =>
        console.error("[REFERRALS] linkReferralOnSignup failed:", (err as Error).message)
      );
    }

    // Stage 2 (FI-013, FI-026): evidence first (checked, idempotent), then the verification marker, then ONE atomic KYC decision. Nothing after a failed step reports success, emits an
    // identity event or starts a reward; the customer retries and the step is finished from where it stopped (no second provider check, no duplicate rows).
    const evidence = await recordIdentityEvidence({ userId, type: type as "BVN" | "NIN", valueHash, hashVersion, matchScore: result.matchScore ?? null });
    if (!evidence.ok) {
      kycAlert("identity evidence could not be recorded", { userId, type, message: evidence.message });
      res.status(500).json({ error: "We couldn't save your verification just now. Please try again.", code: "IDENTITY_NOT_SAVED" });
      return;
    }
    // The verification record is what every later step relies on, so a failure to write it is a failure of this request (the customer retries and the step completes),
    // never silently ignored.
    const { error: ivError } = await supabase.from("identity_verification").upsert({
      user_id:             userId,
      // Stage 3 (Batch 1): only the flag for the type just verified is written, and only to true: a verified flag is never set back to false (the database now refuses that).
      ...(type === "BVN" ? { bvn_verified: true } : { nin_verified: true }),
      provider:            "vfd",
      provider_reference:  result.providerReference,
      verification_level:  1,
      verification_status: "verified",
      updated_at:          new Date().toISOString(),
    });
    if (ivError) {
      console.error("[ONBOARDING] could not record the identity verification:", ivError.message);
      res.status(500).json({ error: "We couldn't save your verification just now. Please try again.", code: "IDENTITY_NOT_SAVED" });
      return;
    }

    // IG-01 - KYC submitted: the provider confirmed the BVN/NIN and the verification record exists. Emitted once per customer (a retry never repeats it).
    await emitEventOnce(userId, "kyc_submitted", { type }, userId, "onboarding");

    // Sanctions/watchlist screening runs on the provider-verified legal name before any tier is granted. A match never fails the request or tips off the customer: it withholds the tier.
    const screening = await runSanctionsScreening(userId, result.verifiedFullName ?? "");
    // S56-08: a provider outage is NOT a sanctions match. Nothing is recorded as a hold or a clearance; the customer gets a plain retryable answer (the resume path finishes this step on retry without a second
    // paid lookup) and operations are alerted by the screening layer. A genuine match still goes through the hold below.
    if (screening.outcome === "unavailable") {
      res.status(503).json({ error: "We couldn't verify your identity right now. Please try again in a moment.", code: "IDENTITY_UNAVAILABLE" });
      return;
    }

    // THE decision: one transaction for kyc_profiles, the profiles copy and the audit row (function installed) or a checked fallback (function pending). Idempotent by key.
    const cleared = screening.cleared;
    // Stage 4 (KYC-12, D-K5): a CLEARED customer gets NO tier here. Tier 1 is granted by /auth/verify-liveness, after the selfie also succeeds (the database refuses a tier of 1 without both),
    // and the completion event and referral reward follow that grant, never this step. Only the sanctions HOLD is recorded at this step.
    if (!cleared) {
      const decision = await applyKycDecision({
        userId, action: "sanctions_hold", tier: null, actor: null, notes: null,
        key: `kyc-hold:${userId}:${result.providerReference || type}`,
      });
      if (decision.kind === "error") {
        res.status(500).json({ error: "We couldn't finish verifying your account right now. Please try again in a moment.", code: "KYC_DECISION_FAILED" });
        return;
      }
      if (decision.kind === "diverged") {
        res.status(409).json({ error: IDENTITY_REVIEW_MESSAGE, code: "IDENTITY_UNDER_REVIEW" });
        return;
      }
    }

    // No new session is issued here — the caller already authenticated at
    // /auth/verify-otp, and that same session carries forward through this
    // step and into Liveness/PIN. This also removes the old failure class
    // where the frontend could navigate into an authenticated-only screen
    // (LivenessCheck) with no session, if this re-sign-in silently failed —
    // there is no re-sign-in left to fail.
    // Once per customer: a resumed verification (the account was created by an earlier attempt) must not announce a second account creation.
    await emitEventOnce(userId, "account_created", { userId, accountNumber, phone: phoneNumber, referralCode }, userId, "onboarding");

    await writeAuditLog({
      action:     "kyc_verified",
      userId,
      entityId:   userId,
      entityType: "user",
      metadata:   { type, provider: "vfd", providerReference: result.providerReference, ip: req.ip ?? null },
    });

    // A customer held for screening is never told they are verified, and is not told why either (no tip-off): the response stays a success for the app's flow, with neutral wording.
    res.status(201).json({
      success:          true,
      userId,
      accountNumber,
      referralCode,
      verifiedFullName: cleared ? result.verifiedFullName : null,
      message:          cleared ? "Identity verified and account created" : "Your details have been received. We will confirm your verification shortly.",
    });
  } catch (err: unknown) {
    // A provider outage or an unexpected failure: log the detail for operators, tell the customer something safe. (The raw message used to be returned, which could expose provider or
    // configuration text.) Nothing was created before the provider answered, so the customer can simply try again.
    console.error("[ONBOARDING] verify-identity failed:", err instanceof Error ? err.message : err);
    res.status(500).json({ error: "We couldn't verify your identity right now. Please try again in a moment.", code: "IDENTITY_UNAVAILABLE" });
  }
});

// POST /auth/verify-liveness
// CBN Instant Payment Guidelines (12 March 2026) — a liveness check is
// required before an online account can move money. Sits between
// /auth/verify-identity and /auth/set-pin in the real onboarding sequence
// (the account and session already exist by this point — same reason
// /auth/set-pin below is authMiddleware-gated, not the pre-session pattern
// /auth/verify-identity uses). Failure is never destructive: this never
// deletes the account or the session — identity_verification.selfie_verified
// simply stays false and the user can retry. rules.ts's enforceRules() is
// what actually keeps an unverified account from moving money; this route
// only ever writes to identity_verification.
// Body parsing order matters here: authenticate, rate-limit per user, and ONLY THEN parse the (up to 3 MB) JSON body (lib/bodyParsers.ts). The global 1 MB parser skips this path.
router.post("/verify-liveness", authMiddleware, livenessLimiter, livenessJsonParser, async (req, res) => {
  const { selfieImageBase64 } = (req.body ?? {}) as { selfieImageBase64?: unknown };

  // Order is enforced here, not only by the app's screens: the liveness check follows a verified BVN/NIN, never replaces it.
  const before = await loadOnboardingState(req.userId!);
  if (!before.identityVerified) {
    res.status(409).json({ error: "Please finish verifying your identity first.", code: "IDENTITY_REQUIRED", stage: before.stage });
    return;
  }

  if (!selfieImageBase64) {
    res.status(400).json({ error: "A photo is required.", code: "SELFIE_REQUIRED" });
    return;
  }
  const photo = checkSelfieBase64(selfieImageBase64);
  if (!photo.ok) {
    // never echo, log or store the image; only the reason
    res.status(photo.reason === "too_large" ? 413 : 422).json({ error: photo.message, code: "SELFIE_INVALID", reason: photo.reason });
    return;
  }

  try {
    // A2 (kyc.v1): liveness and image match are separate operations; one provider call that returns both is split into two results. An unusable answer (unavailable, ambiguous, malformed, thrown) is recorded as
    // an attempt that did not pass and answered 503: never a pass, never the customer's fault.
    const lm = await runLivenessAndMatch(getKYCProvider(), selfieImageBase64, undefined, { subjectUserId: req.userId!, provider: "vfd" });
    if (!lm.validated) {
      const { error: unusableEvidenceError } = await supabase.from("identity_liveness_evidence").insert({
        user_id: req.userId, provider: "vfd", provider_reference: null, provider_mode: lm.liveness.mode, liveness_score: null, match_score: null, passed: false, reason: "provider_" + lm.liveness.outcome, min_liveness: null, min_match: null,
      });
      if (unusableEvidenceError) console.error("[LIVENESS] could not record the unusable attempt:", unusableEvidenceError.code ?? "unknown");
      kycAlert("liveness provider result was not usable", { userId: req.userId, outcome: lm.liveness.outcome, failureClass: lm.liveness.failureClass });
      res.status(503).json({ error: "This isn't available right now. Please try again shortly.", code: "LIVENESS_UNAVAILABLE" });
      return;
    }
    const result = { success: lm.validated.success, livenessScore: lm.validated.livenessScore, matchScore: lm.validated.matchScore, providerReference: lm.validated.providerReference ?? undefined };

    // Stage 4 (KYC-03): the attempt is judged against the configured thresholds (fail closed in live mode when they are unset) and EVERY attempt, passed or not, is kept as evidence.
    const verdict = evaluateOnboardingLiveness(result);
    const { error: evidenceError } = await supabase.from("identity_liveness_evidence").insert({
      user_id: req.userId, provider: "vfd", provider_reference: result.providerReference ?? null, provider_mode: verdict.mode,
      liveness_score: result.livenessScore ?? null, match_score: result.matchScore ?? null, passed: verdict.passed, reason: verdict.passed ? null : verdict.reason,
      min_liveness: verdict.thresholds?.minLiveness ?? null, min_match: verdict.thresholds?.minMatch ?? null,
    });
    if (evidenceError) {
      console.error("[LIVENESS] could not record the attempt evidence:", evidenceError.code ?? "unknown");
      res.status(500).json({ error: "We couldn't record your verification right now. Please try again in a moment." });
      return;
    }
    if (!verdict.passed) {
      if (verdict.reason === "policy_unset") {
        kycAlert("liveness policy is not configured; the selfie step cannot pass in live mode", { userId: req.userId });
        res.status(503).json({ error: "This isn't available right now. Please try again shortly.", code: "LIVENESS_UNAVAILABLE" });
        return;
      }
      res.status(422).json({ error: "We couldn't verify your selfie. Please try again in good lighting, facing the camera directly.", code: "LIVENESS_NOT_PASSED" });
      return;
    }

    // provider_reference is NOT written here: it belongs to the BVN/NIN verification and used to be overwritten by this step; the liveness reference lives in the evidence row.
    const { error: upsertError } = await supabase.from("identity_verification").upsert({
      user_id:                req.userId,
      selfie_verified:        true,
      liveness_score:         result.livenessScore,
      match_score:            result.matchScore ?? null,
      liveness_provider_mode: verdict.mode,
      updated_at:             new Date().toISOString(),
    });
    if (upsertError) {
      console.error("[LIVENESS] could not record the verification:", upsertError.code ?? "unknown");   // detail for operators only; the customer gets a plain message
      res.status(500).json({ error: "We couldn't record your verification right now. Please try again in a moment." });
      return;
    }

    // Stage 4 (KYC-12, KYC-06, D-K5): Tier 1 is granted HERE, only after the BVN/NIN and the selfie have both succeeded (the database refuses a tier of 1 without both). A customer held for sanctions
    // screening is never given a tier and is not told why. The completion event and the referral reward follow only a recorded decision, once per customer.
    const userId = req.userId!;
    const [kycRow, ivRow] = await Promise.all([
      supabase.from("kyc_profiles").select("kyc_tier, kyc_status").eq("user_id", userId).maybeSingle(),
      supabase.from("identity_verification").select("bvn_verified, nin_verified").eq("user_id", userId).maybeSingle(),
    ]);
    if (kycRow.error || ivRow.error) { res.status(503).json({ error: "We couldn't finish verifying your account right now. Please try again in a moment.", code: "KYC_DECISION_FAILED" }); return; }
    const kyc = kycRow.data as { kyc_tier?: number; kyc_status?: string } | null;
    const flags = ivRow.data as { bvn_verified?: boolean; nin_verified?: boolean } | null;
    let tier = kyc?.kyc_tier ?? 0;
    if (kyc?.kyc_status !== "sanctions_review" && tier < 1) {
      // The screening must have been run and must not be a match: a customer whose identity step stopped before screening is sent back to finish it, never given a tier unscreened.
      // F5-7: in production the stored row must come from a REGISTERED LIVE provider (mock, null, unknown and legacy labels are rejected; historical rows are never trusted by label). Outside production any non-match row is accepted, as before.
      const screen = await supabase.from("sanctions_checks").select("result, provider").eq("user_id", userId).order("checked_at", { ascending: false }).limit(1).maybeSingle();
      const screenRow = screen.data as { result?: string | null; provider?: string | null } | null;
      if (screen.error || !sanctionsRowTrustedForClearance(screenRow)) {
        res.status(409).json({ error: "Please finish verifying your identity first.", code: "IDENTITY_REQUIRED" });
        return;
      }
      const idType = flags?.bvn_verified ? "BVN" : "NIN";
      const decision = await applyKycDecision({ userId, action: "verify_cleared", tier: 1, actor: null, notes: null, key: `kyc-verify:${userId}:${idType}` });
      if (decision.kind === "error") { res.status(500).json({ error: "We couldn't finish verifying your account right now. Please try again in a moment.", code: "KYC_DECISION_FAILED" }); return; }
      if (decision.kind === "diverged") { res.status(409).json({ error: IDENTITY_REVIEW_MESSAGE, code: "IDENTITY_UNDER_REVIEW" }); return; }
      tier = decision.tierAfter ?? 0;
    }
    if (tier >= 1 && kyc?.kyc_status !== "sanctions_review") {
      const idType = flags?.bvn_verified ? "BVN" : "NIN";
      if (await emitEventOnce(userId, "identity_verification_completed", { type: idType }, userId, "onboarding")) {
        creditReferralRewardIfEligible(userId, "kyc_verified").catch(err => console.error("[REFERRALS] creditReferralRewardIfEligible failed:", (err as Error).message));
      }
    }

    // providerMode keeps the mock honest: while VFD_MOCK_MODE is on, this "verification" only checks that a well-formed photo arrived. It is NOT a real liveness check.
    res.json({ success: true, message: "Identity verification complete", providerMode: verdict.mode });
  } catch (err: unknown) {
    const message = safeClientMessage(err, "Liveness verification failed");
    res.status(500).json({ error: message });
  }
});

// POST /auth/set-pin  { pin }
// The FIRST PIN of a new customer: becomes the ACCOUNT PIN (checked by the server, usable on any phone). Requires a verified BVN/NIN and a verified liveness check first (the order is
// enforced here, not only by the screens), completes onboarding, and marks the PIN verified for this session. Never overwrites an existing PIN: a repeat with the SAME PIN (a lost
// response) completes the step; a different PIN is refused and the customer is asked for the PIN they already chose. Changing or resetting a PIN uses /auth/pin/change and /auth/pin/reset.
// FG-33 (2026-12-03): onboarding cannot finish on an unbound phone. The app binds (POST /auth/device/bind) before this step.
router.post("/set-pin", authMiddleware, requireBoundDevice, async (req, res) => {
  try {
    const pin = (req.body as { pin?: unknown })?.pin;
    if (!isAcceptableNewLoginPin(pin)) { res.status(400).json({ error: "Your PIN must be 6 digits and not an easy guess (like 123456 or 111111).", code: "PIN_FORMAT" }); return; }
    if (!peppersOrNull()) { res.status(503).json({ error: "This isn't available right now. Please try again shortly.", code: "PIN_UNAVAILABLE" }); return; }

    const state = await loadOnboardingState(req.userId!);
    if (!state.identityVerified) {
      res.status(409).json({ error: "Please finish verifying your identity first.", code: "IDENTITY_REQUIRED", stage: state.stage });
      return;
    }
    if (!state.selfieVerified) {
      res.status(409).json({ error: "Please finish the selfie check first.", code: "LIVENESS_REQUIRED", stage: state.stage });
      return;
    }

    // FG-34 (2026-12-03): an account ALREADY marked as having a PIN but holding no server record is not a new customer finishing onboarding. Creating a PIN for it here would
    // accept a new PIN with no proof of the old one, so it is refused; the authorised route is the recovery review.
    const { data: prior, error: priorError } = await supabase.from("profiles").select("pin_set").eq("user_id", req.userId!).maybeSingle();
    if (priorError) throw new Error(priorError.message);
    if ((prior as { pin_set?: boolean } | null)?.pin_set === true && !(await getPinRecord(req.userId!))) {
      res.status(403).json({ error: "For your security, setting up your PIN again needs a review. Please use \"Forgot PIN\" or contact support.", code: "RECOVERY_REQUIRED" });
      return;
    }

    const sid = sessionIdOf(req.headers.authorization);
    let version = await createAccountPin(req.userId!, pin);
    if (version === null) {
      // a PIN already exists (the earlier attempt's response was lost): only the same PIN completes the step
      const check = await checkAccountPin(req.userId!, pin);
      if (check.kind === "locked") { res.status(429).json({ error: lockedMessage(check.lock), code: "PIN_LOCKED", retryAfterSeconds: check.lock.retryAfterSeconds }); return; }
      if (check.kind !== "ok") { res.status(409).json({ error: "You already chose a PIN. Please enter it to continue.", code: "PIN_ALREADY_SET" }); return; }
      version = check.record.pin_version;
    }

    const { error: profileError } = await supabase.from("profiles").update({ pin_set: true, onboarding_completed: true }).eq("user_id", req.userId!);
    if (profileError) {
      res.status(500).json({ error: "We couldn't save your PIN just now. Please try again.", code: "PIN_NOT_SAVED" });
      return;
    }
    await markPinVerified(sid, req.userId!, version, pin);

    res.json({ success: true, message: "PIN set", stage: "complete", pinVersion: version });
  } catch (err: unknown) {
    console.error("[ONBOARDING] set-pin failed:", err instanceof Error ? err.message : err);
    res.status(500).json({ error: "We couldn't save your PIN just now. Please try again.", code: "PIN_NOT_SAVED" });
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

  // Any accepted spelling of a number is the same customer. A phone that is not a valid Nigerian mobile cannot match anyone.
  const loginPhone = phone ? normalizeNigerianMobile(phone) : null;
  if (phone && !email && !loginPhone) {
    res.status(401).json({ error: "No account found with this phone number" });
    return;
  }

  // Per-ACCOUNT lockout (Onboarding Stage F5): the password is derived from a 4-digit PIN, so wrong tries are counted whatever IP they come from.
  const guardKey = `login:${loginPhone ?? String(email).trim().toLowerCase()}`;
  const lock = await checkLock(guardKey);
  if (lock.locked) { res.setHeader("Retry-After", String(lock.retryAfterSeconds)); res.status(429).json({ error: lockedMessage(lock), retryAfterSeconds: lock.retryAfterSeconds }); return; }

  try {
    let loginEmail = email;

    // If phone login: resolve to email via our users table. Rows written before the canonical form was enforced may still be stored as 0801.../234801...,
    // so look up every shape of this ONE number; if that ever yields more than one customer the login is refused, never guessed.
    if (!loginEmail && loginPhone) {
      const { data: matches, error: lookupError } = await supabase
        .from("users")
        .select("email")
        .in("phone_number", legacyPhoneForms(loginPhone))
        .limit(2);

      if (lookupError || !matches || matches.length !== 1 || !matches[0].email) {
        if (matches && matches.length > 1) console.error("[AUTH] ambiguous phone identity at login: more than one record for one number; refused for manual review");
        await recordFailure(guardKey);
        res.status(401).json({ error: "No account found with this phone number" });
        return;
      }

      loginEmail = matches[0].email;
    }

    const { data, error } = await createAuthClient().auth.signInWithPassword({
      email: loginEmail,
      password,
    });

    if (error || !data.session) {
      // AI Operational Layer V1, Phase 1 (Security Instrumentation) — SR-20.
      // Fire-and-forget, never blocks or delays the response, and never
      // changes it: the exact same generic 401 is returned below regardless
      // of whether this resolves a real user, preserving the existing
      // anti-enumeration behavior of this route untouched. Only emitted
      // when loginEmail resolves to a real, existing user — an attempt
      // against a wholly unknown identifier is not attributable to anyone
      // and is deliberately left uninstrumented (see events.ts's own
      // comment on this event type).
      if (loginEmail) {
        Promise.resolve(supabase.from("users").select("id").eq("email", loginEmail).maybeSingle())
          .then(({ data: candidate }) => {
            if (candidate?.id) {
              emitEvent({
                eventType: "failed_login_attempt",
                aggregateId: candidate.id,
                aggregateType: "user",
                payload: { method: email ? "email" : "phone" },
                source: "auth",
              }).catch((err: Error) => console.error("[EVENTS] failed_login_attempt failed:", err.message));
            }
          })
          .catch((err: Error) => console.error("[EVENTS] failed_login_attempt user lookup failed:", err.message));
      }

      await recordFailure(guardKey);
      res.status(401).json({ error: "Invalid credentials" });
      return;
    }

    // CBN device binding. A device proof, or an already-bound account, sends this
    // login through activation: same bound device → fine; a different device is
    // refused here (password alone never replaces a device — that takes the
    // phone-OTP step-up at /verify-otp) and the just-created session is ended.
    // Accounts with no bound device and no proof behave exactly as before.
    const loginProofRaw = (req.body as { device?: unknown }).device;
    const alreadyBound = await getBoundDevice(data.user.id);
    // FG-33 (Step 2.2): a password sign-in never claims an account's FIRST device. It only passes through activation when a device is already bound, or the account has had one before (the database
    // then refuses a different device without a phone code). A never-bound account gets its session with no device; money routes refuse it until a code-verified binding.
    const bindingApplies = alreadyBound !== null || (loginProofRaw !== undefined && await hasEverBoundDevice(data.user.id));
    if (!bindingApplies) await recordPasswordSession(data.user.id, decodeSupabaseSessionId(data.session.access_token) ?? null);      // never bound: remember this session started with a password
    if (bindingApplies) {
      const sessionExpiresIso = data.session.expires_at ? new Date(data.session.expires_at * 1000).toISOString() : null;
      // Keep the session row + new-location detection (SR-16) the existing
      // tracking provides; activation then attaches the device to that row.
      await trackLoginDeviceAndSession({
        userId: data.user.id,
        ip: req.ip ?? null,
        sessionExpiresAt: sessionExpiresIso,
        sessionId: decodeSupabaseSessionId(data.session.access_token),
      }).catch(err => console.error("[DEVICE_TRACKING] login tracking failed:", (err as Error).message));

      const loginBinding = await bindDeviceOnSessionIssue({
        userId: data.user.id,
        rawProof: loginProofRaw,
        context: `login:${loginPhone ?? email}`,
        allowReplacement: false,
        accessToken: data.session.access_token,
        ip: req.ip ?? null,
        sessionExpiresAt: sessionExpiresIso,
        skipIfNoUserRow: false,
      });
      if (!loginBinding.ok) {
        await supabase.auth.admin.signOut(data.session.access_token, "local").catch(() => undefined);
        await recordFailure(guardKey);          // right password, wrong device: still tells a guesser the PIN was right, so it counts
        res.status(loginBinding.status).json({ error: loginBinding.error, code: loginBinding.code });
        return;
      }
    }
    await recordSuccess(guardKey);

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

    // SR-09/SR-11/SR-16 (Roadmap continuation, Feature 2 of 9) — never blocks
    // or fails login; deviceFingerprint is optional until the frontend sends
    // one (device_type/os_version are informational only, ignored without it).
    const { deviceFingerprint, deviceType, osVersion } = req.body as {
      deviceFingerprint?: string; deviceType?: "ios" | "android"; osVersion?: string;
    };
    if (!bindingApplies) {
      trackLoginDeviceAndSession({
        userId: data.user.id,
        ip: req.ip ?? null,
        deviceFingerprint,
        deviceType,
        osVersion,
        sessionExpiresAt: data.session.expires_at ? new Date(data.session.expires_at * 1000).toISOString() : null,
        sessionId: decodeSupabaseSessionId(data.session.access_token),
      }).catch(err => console.error("[DEVICE_TRACKING] login tracking failed:", (err as Error).message));
    }

    res.json({
      success: true,
      token: data.session.access_token,
      refreshToken: data.session.refresh_token,
      userId: data.user.id,
    });
  } catch (err: unknown) {
    const message = safeClientMessage(err, "Login failed");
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
    const message = safeClientMessage(err, "Token refresh failed");
    res.status(500).json({ error: message });
  }
});

// POST /auth/request-otp
// Sends a phone verification code (mock: returns a predictable code for dev).
// Routed through otpProvider, not Supabase directly — swapping the provider
// later doesn't touch this handler. Rate limited per-phone (otpRequestLimiter,
// also serves as the resend cooldown) on top of the blanket per-IP
// authLimiter already applied to all of /auth.
router.post("/request-otp", ...otpRequestLimiter, async (req, res) => {
  // Accept 0803..., 803..., 234803... or +234803... (see lib/phone.ts), validate once, and work in the canonical form (+234803...) from here on.
  const parsed = parseNigerianMobile((req.body as { phone?: unknown }).phone);
  if (!parsed.ok) {
    res.status(400).json({ error: phoneRejectionMessage(parsed.reason), code: "PHONE_INVALID", reason: parsed.reason });
    return;
  }
  const phone = parsed.e164;

  try {
    if (isMockOtpEnabled()) {
      // Mock mode: return a predictable OTP for testing
      res.json({ success: true, message: "OTP sent (mock mode)", mockOtp: MOCK_OTP_CODE });
      return;
    }

    const result = await otpProvider.sendPhoneOtp(phone);
    if (!result.success) {
      res.status(500).json({ error: "Failed to send verification code" });
      return;
    }

    res.json({ success: true, message: "Verification code sent" });
  } catch (err: unknown) {
    const message = safeClientMessage(err, "Failed to send verification code");
    res.status(500).json({ error: message });
  }
});

// POST /auth/verify-otp
// Verifies a phone code and returns a session token (mock: accepts "000000").
// Rate limited per-phone (otpVerifyLimiter) — bounds brute-forcing the
// 6-digit code independent of the IP it's attempted from.
router.post("/verify-otp", ...otpVerifyLimiter, async (req, res) => {
  const { otp } = req.body as { otp?: string };
  const parsed = parseNigerianMobile((req.body as { phone?: unknown }).phone);
  if (!parsed.ok) {
    res.status(400).json({ error: phoneRejectionMessage(parsed.reason), code: "PHONE_INVALID", reason: parsed.reason });
    return;
  }
  const phone = parsed.e164;
  if (!otp || !OTP_CODE_REGEX.test(otp)) {
    res.status(400).json({ error: "A valid 6-digit code is required" });
    return;
  }

  try {
    if (isMockOtpEnabled() && otp === MOCK_OTP_CODE) {
      // Onboarding Remediation Phase 1 — mock-mode mirror of what real mode
      // does (otpProvider.verifyPhoneOtp → Supabase's real
      // signInWithOtp/verifyOtp): resolve-or-create the Supabase Auth
      // identity for this phone and return a real session. Deliberately does
      // NOT look up (or require) a `users`/`profiles` row — under this
      // architecture neither exists yet for a brand-new phone at this point,
      // and that is the correct, intended state (profiles/accounts/kyc are
      // created later, at /auth/verify-identity). The identity_verification
      // "mark phone as verified" write this replaced is likewise deferred —
      // that table's row doesn't exist yet either pre-BVN/NIN, and
      // create_user_onboarding will insert it fresh at that step.
      const e164Phone = toBareInternational(phone);
      const syntheticEmail = `${e164Phone}@chiuba.local`;
      const placeholderPassword = crypto.randomBytes(24).toString("hex");
      let userId: string;
      let signInEmail = syntheticEmail;

      const { data: created, error: createError } = await supabase.auth.admin.createUser({
        phone: e164Phone,
        email: syntheticEmail,
        password: placeholderPassword,
        phone_confirm: true,
        email_confirm: true,
      });

      if (created?.user) {
        userId = created.user.id;
      } else if (createError?.message?.toLowerCase().includes("registered")) {
        // Phone already has an auth identity — either a genuine existing
        // customer, or someone resuming an abandoned onboarding (OTP'd
        // before, never finished BVN/NIN). Reuse it rather than erroring;
        // /verify-identity's own idempotency guard (profiles-row check) is
        // what actually distinguishes those two cases, not this route.
        const { user: existing, failed: listError } = await findAuthUserByPhone(e164Phone);
        if (listError || !existing) {
          res.status(500).json({ error: "Could not resolve your phone identity" });
          return;
        }
        userId = existing.id;
        signInEmail = existing.email ?? syntheticEmail;
        await supabase.auth.admin.updateUserById(userId, { password: placeholderPassword });
      } else {
        console.error("[AUTH] could not create the phone user:", (createError as { code?: string } | null)?.code ?? "unknown");
        res.status(500).json({ error: "We couldn't verify your phone number right now. Please try again in a moment." });
        return;
      }

      const { data: signInData, error: signInError } = await createAuthClient().auth.signInWithPassword({
        email: signInEmail,
        password: placeholderPassword,
      });
      if (signInError || !signInData.session) {
        res.status(500).json({ error: "Could not establish a session" });
        return;
      }

      // CBN device binding (see bindDeviceOnSessionIssue). Existing customers
      // must present a device proof; brand-new signups have no users row yet.
      // G1 (Option B; the switch in lib/deviceReplacementPolicy.ts is OFF, so today this still replaces by a code alone): with it on, a code never replaces a phone the account has had.
      const mockRule = await replacementRuleFor(userId);
      const mockBinding = await bindDeviceOnSessionIssue({
        userId,
        rawProof: (req.body as { device?: unknown }).device,
        context: `otp:${phone}`,
        allowReplacement: mockRule.allowReplacement,
        pendingInsteadOfRefusal: mockRule.pendingInsteadOfRefusal,
        accessToken: signInData.session.access_token,
        ip: req.ip ?? null,
        sessionExpiresAt: signInData.session.expires_at ? new Date(signInData.session.expires_at * 1000).toISOString() : null,
        skipIfNoUserRow: true,
      });
      if (!mockBinding.ok) {
        await supabase.auth.admin.signOut(signInData.session.access_token, "local").catch(() => undefined);
        res.status(mockBinding.status).json({ error: mockBinding.error, code: mockBinding.code });
        return;
      }

      await recordOtpProof(sessionIdOf("Bearer " + signInData.session.access_token), userId);
      res.json({
        success: true,
        userId,
        token: signInData.session.access_token,
        refreshToken: signInData.session.refresh_token,
        message: "Phone verified (mock mode)",
        ...(mockBinding.activation ? { deviceActivation: mockBinding.activation } : {}),
        ...(mockBinding.activation === "replacement_pending" ? await replacementPendingAnswer(userId) : {}),
        ...(mockBinding.restrictedUntil ? { newDeviceRestrictedUntil: mockBinding.restrictedUntil } : {}),
      });
      return;
    }

    const result = await otpProvider.verifyPhoneOtp(phone, otp);
    if (!result.success || !result.userId) {
      // AI Operational Layer V1, Phase 1 (Security Instrumentation) — SR-21.
      // Same fire-and-forget, response-unchanged, resolved-user-only
      // discipline as failed_login_attempt above.
      Promise.resolve(supabase.from("users").select("id").eq("phone_number", phone).maybeSingle())
        .then(({ data: candidate }) => {
          if (candidate?.id) {
            emitEvent({
              eventType: "otp_verification_failed",
              aggregateId: candidate.id,
              aggregateType: "user",
              payload: { channel: "phone" },
              source: "auth",
            }).catch((err: Error) => console.error("[EVENTS] otp_verification_failed failed:", err.message));
          }
        })
        .catch((err: Error) => console.error("[EVENTS] otp_verification_failed user lookup failed:", err.message));

      res.status(400).json({ error: "Invalid or expired code" });
      return;
    }

    // CBN device binding — the OTP just verified is the new-device step-up, so
    // a different device than the bound one is a replacement activation here.
    // Checked before any side effect below so a rejected sign-in changes nothing.
    // G1 (Option B; switch OFF today): see the mock branch above.
    const realRule = await replacementRuleFor(result.userId);
    const realBinding = await bindDeviceOnSessionIssue({
      userId: result.userId,
      rawProof: (req.body as { device?: unknown }).device,
      context: `otp:${phone}`,
      allowReplacement: realRule.allowReplacement,
      pendingInsteadOfRefusal: realRule.pendingInsteadOfRefusal,
      accessToken: result.token ?? null,
      ip: req.ip ?? null,
      skipIfNoUserRow: true,
    });
    if (!realBinding.ok) {
      if (result.token) await supabase.auth.admin.signOut(result.token, "local").catch(() => undefined);
      res.status(realBinding.status).json({ error: realBinding.error, code: realBinding.code });
      return;
    }

    await supabase
      .from("identity_verification")
      .update({ phone_verified: true, updated_at: new Date().toISOString() })
      .eq("user_id", result.userId);

    // IG-04 — phone verified (Notification Roadmap Phase 1.6). This route
    // was already production-ready (Step 2 OTP hardening); the only real
    // gap was that nothing emitted for it — same "orphaned real capability"
    // shape as several other Phase 1 wins.
    await emitEvent({
      eventType: "phone_verified",
      aggregateId: result.userId,
      aggregateType: "user",
      payload: {},
      initiatedBy: result.userId,
      source: "auth",
    }).catch(err => console.error("[EVENTS] phone_verified failed:", (err as Error).message));

    if (result.token) await recordOtpProof(sessionIdOf("Bearer " + result.token), result.userId);
    res.json({
      success: true,
      token: result.token ?? null,
      refreshToken: result.refreshToken ?? null,
      userId: result.userId,
      ...(realBinding.activation ? { deviceActivation: realBinding.activation } : {}),
      ...(realBinding.activation === "replacement_pending" ? await replacementPendingAnswer(result.userId) : {}),
      ...(realBinding.restrictedUntil ? { newDeviceRestrictedUntil: realBinding.restrictedUntil } : {}),
    });
  } catch (err: unknown) {
    const message = safeClientMessage(err, "OTP verification failed");
    res.status(500).json({ error: message });
  }
});

// POST /auth/request-email-otp
// Sends an email verification code. Symmetric to /request-otp — same
// validation/rate-limit/mock-mode conventions, different channel and
// identifier. shouldCreateUser is forced off inside otpProvider — this is a
// verification step for an existing flow (e.g. confirming a new email before
// /auth/change-email commits it), never an implicit signup path.
router.post("/request-email-otp", ...otpRequestLimiter, async (req, res) => {
  const { email } = req.body as { email?: string };

  if (!email || !EMAIL_REGEX.test(email)) {
    res.status(400).json({ error: "A valid email address is required" });
    return;
  }

  try {
    if (isMockOtpEnabled()) {
      res.json({ success: true, message: "OTP sent (mock mode)", mockOtp: MOCK_OTP_CODE });
      return;
    }

    const result = await otpProvider.sendEmailOtp(email);
    if (!result.success) {
      res.status(500).json({ error: "Failed to send verification code" });
      return;
    }

    res.json({ success: true, message: "Verification code sent" });
  } catch (err: unknown) {
    const message = safeClientMessage(err, "Failed to send verification code");
    res.status(500).json({ error: message });
  }
});

// POST /auth/verify-email-otp
// Verifies an email code and returns a session token (mock: accepts "000000").
// Unlike phone verification, this does not flip any "email_verified" column
// on its own — no such column exists today (identity_verification tracks
// phone, not email). The caller decides what a verified email is used for;
// nothing currently calls this from change-email — see the summary for why
// that's a flagged gap, not a silent fix made here.
router.post("/verify-email-otp", ...otpVerifyLimiter, async (req, res) => {
  const { email, otp } = req.body as { email?: string; otp?: string };

  if (!email || !EMAIL_REGEX.test(email)) {
    res.status(400).json({ error: "A valid email address is required" });
    return;
  }
  if (!otp || !OTP_CODE_REGEX.test(otp)) {
    res.status(400).json({ error: "A valid 6-digit code is required" });
    return;
  }

  try {
    if (isMockOtpEnabled() && otp === MOCK_OTP_CODE) {
      const { data: userData } = await supabase
        .from("users")
        .select("id")
        .eq("email", email)
        .maybeSingle();

      if (!userData) {
        res.status(404).json({ error: "No account found for this email address" });
        return;
      }

      res.json({ success: true, userId: userData.id, message: "Email verified (mock mode)" });
      return;
    }

    const result = await otpProvider.verifyEmailOtp(email, otp);
    if (!result.success || !result.userId) {
      // AI Operational Layer V1, Phase 1 (Security Instrumentation) — SR-21.
      // Same fire-and-forget, response-unchanged, resolved-user-only
      // discipline as failed_login_attempt/the phone-OTP branch above.
      Promise.resolve(supabase.from("users").select("id").eq("email", email).maybeSingle())
        .then(({ data: candidate }) => {
          if (candidate?.id) {
            emitEvent({
              eventType: "otp_verification_failed",
              aggregateId: candidate.id,
              aggregateType: "user",
              payload: { channel: "email" },
              source: "auth",
            }).catch((err: Error) => console.error("[EVENTS] otp_verification_failed failed:", err.message));
          }
        })
        .catch((err: Error) => console.error("[EVENTS] otp_verification_failed user lookup failed:", err.message));

      res.status(400).json({ error: "Invalid or expired code" });
      return;
    }

    res.json({
      success: true,
      token: result.token ?? null,
      refreshToken: result.refreshToken ?? null,
      userId: result.userId,
    });
  } catch (err: unknown) {
    const message = safeClientMessage(err, "Verification failed");
    res.status(500).json({ error: message });
  }
});

// GET /auth/me
// Returns the authenticated user's profile
// GET /auth/onboarding-status
// The single answer to "where is this customer in onboarding?", read from the database (never from anything the phone says). The app calls it on launch and after every step,
// then opens the first screen that is still outstanding. Read-only, authenticated.
router.get("/onboarding-status", authMiddleware, async (req, res) => {
  try {
    const state = await loadOnboardingState(req.userId!);
    const { data: authUser } = await supabase.auth.admin.getUserById(req.userId!);
    const phone = authUser?.user?.phone ? normalizeNigerianMobile("+" + authUser.user.phone.replace(/^\+/, "")) : null;
    const pin = await sessionPinState(req.userId!, sessionIdOf(req.headers.authorization));
    // G1: server-derived (the app never decides it, so an app kill and restart resumes correctly). Always "not pending" while the switch is off. A lookup failure fails the whole answer (never "not pending").
    const replacement = await replacementPendingFor(req.userId!, sessionIdOf(req.headers.authorization));
    res.json({ stage: state.stage, phone, identityVerified: state.identityVerified, livenessVerified: state.selfieVerified, pinSet: state.pinSet, pinEnrolled: pin.enrolled, pinLength: pin.pinLength, pinVersion: pin.pinVersion, pinVerifiedThisSession: pin.verifiedThisSession,
      deviceReplacementPending: replacement.pending, ...(replacement.pending ? { deviceReplacementPath: replacement.path } : {}) });
  } catch (err: unknown) {
    console.error("[ONBOARDING] status failed:", err instanceof Error ? err.message : err);
    res.status(500).json({ error: "We couldn't check your progress just now. Please try again.", code: "STATUS_UNAVAILABLE" });
  }
});

router.get("/me", authMiddleware, requireBoundPhoneForStageBReads, async (req, res) => {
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
        identity_verification ( phone_verified, bvn_verified, nin_verified, verification_level, verification_status, updated_at )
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
    //
    // Profile Production Pass (2026-07-22): extended with the full profile
    // (name/DOB/gender/address/occupation/avatar — profiles.profile_image_url
    // existed since before this pass, provisioned but never read by any
    // route) plus real stats (trust score, group count, transaction count,
    // profile completion) that PersonalProfileScreen previously hardcoded.
    // Purely additive — DownloadStatementScreen, this route's only existing
    // caller, only ever reads `user.email`/`emailVerified`/`hasAddress`, all
    // still present unchanged.
    const [{ data: authUser }, { data: profile }, { data: account }, { data: trustSnapshot }, { count: groupsCount }, { count: transactionsCount }] = await Promise.all([
      supabase.auth.admin.getUserById(req.userId),
      supabase.from("profiles").select("full_name, date_of_birth, gender, address, occupation, profile_image_url").eq("user_id", req.userId).maybeSingle(),
      supabase.from("accounts").select("id, account_number, balance, currency, account_status").eq("owner_id", req.userId).eq("owner_type", "user").maybeSingle(),
      supabase.from("financial_identity_snapshots").select("trust_score").eq("user_id", req.userId).order("created_at", { ascending: false }).limit(1).maybeSingle(),
      supabase.from("group_members").select("*", { count: "exact", head: true }).eq("user_id", req.userId).eq("status", "active"),
      supabase.from("transactions").select("*", { count: "exact", head: true }).eq("initiated_by", req.userId).eq("status", "success"),
    ]);

    const identityRaw = (user as { identity_verification?: unknown }).identity_verification;
    const identity = (Array.isArray(identityRaw) ? identityRaw[0] : identityRaw) as
      | { bvn_verified?: boolean; nin_verified?: boolean; phone_verified?: boolean; verification_level?: number; verification_status?: string; updated_at?: string }
      | undefined;
    const bvnVerified = !!identity?.bvn_verified;
    const ninVerified = !!identity?.nin_verified;
    const phoneVerified = !!identity?.phone_verified;
    const emailVerified = !!authUser?.user?.email_confirmed_at;

    // Real completion signal, not a hardcoded percentage — 7 fields that
    // together represent "a genuinely usable, verified profile".
    const completionSignals = [
      !!profile?.full_name, !!user.email, !!profile?.date_of_birth,
      !!profile?.address, !!profile?.profile_image_url, bvnVerified, ninVerified,
    ];
    const profileCompletionPercent = Math.round(
      (completionSignals.filter(Boolean).length / completionSignals.length) * 100
    );

    res.json({
      success: true,
      user: { ...user, accounts: account ? [account] : [] },
      emailVerified,
      hasAddress: !!profile?.address,
      profile: {
        fullName: profile?.full_name ?? null,
        email: user.email,
        phone: user.phone_number,
        dateOfBirth: profile?.date_of_birth ?? null,
        gender: profile?.gender ?? null,
        address: profile?.address ?? null,
        occupation: profile?.occupation ?? null,
        profileImageUrl: profile?.profile_image_url ?? null,
        accountNumber: account?.account_number ?? null,
        memberSince: user.created_at,
        phoneVerified,
        emailVerified,
        bvnVerified,
        ninVerified,
        verificationLevel: identity?.verification_level ?? 0,
        verificationStatus: identity?.verification_status ?? "pending",
        identityUpdatedAt: identity?.updated_at ?? null,
        // trust_engine's native 0-100 scale (see CLAUDE.md's Analytics layer
        // entry on the trust_metrics scale-mismatch bug this pass took care
        // to match, not reintroduce) — null until the pipeline has scored
        // this user at least once, not defaulted to a fake number.
        trustScore: trustSnapshot?.trust_score != null ? Math.round(trustSnapshot.trust_score) : null,
        groupsCount: groupsCount ?? 0,
        transactionsCount: transactionsCount ?? 0,
        profileCompletionPercent,
      },
    });
  } catch (err: unknown) {
    const message = safeClientMessage(err, "Failed to fetch profile");
    res.status(500).json({ error: message });
  }
});

// PATCH /auth/profile
// Updates editable metadata fields — name, DOB, gender, address, occupation.
// Email/phone deliberately excluded: both double as login identity (email
// for Supabase Auth sign-in, phone feeds derivePassword()), so they go
// through their own dedicated, more careful endpoints below rather than a
// generic partial update.
router.patch("/profile", authMiddleware, async (req, res) => {
  const { fullName, dateOfBirth, gender, address, occupation } = req.body as {
    fullName?: string; dateOfBirth?: string; gender?: string; address?: string; occupation?: string;
  };

  const updates: Record<string, unknown> = {};
  // Stage 4 (KYC-02, D-K3): once a BVN/NIN is verified, the name and date of birth are the VERIFIED facts. An ordinary edit may repeat the stored value (the app sends the whole form) but
  // never change it; a change goes through a staff correction with evidence. The database enforces the same rule for every writer.
  const lockedFieldsRequested = fullName !== undefined || dateOfBirth !== undefined;
  let verifiedStored: { full_name: string | null; date_of_birth: string | null } | null = null;
  if (lockedFieldsRequested) {
    const [ivRes, profRes] = await Promise.all([
      supabase.from("identity_verification").select("bvn_verified, nin_verified").eq("user_id", req.userId).maybeSingle(),
      supabase.from("profiles").select("full_name, date_of_birth").eq("user_id", req.userId).maybeSingle(),
    ]);
    if (ivRes.error || profRes.error) { res.status(503).json({ error: "We couldn't update your profile right now. Please try again in a moment." }); return; }
    const iv = ivRes.data as { bvn_verified?: boolean; nin_verified?: boolean } | null;
    if (iv?.bvn_verified || iv?.nin_verified) verifiedStored = (profRes.data as { full_name: string | null; date_of_birth: string | null } | null) ?? { full_name: null, date_of_birth: null };
  }
  if (fullName !== undefined) {
    if (!fullName.trim()) {
      res.status(400).json({ error: "Full name cannot be empty" });
      return;
    }
    if (verifiedStored) {
      if (fullName.trim() !== (verifiedStored.full_name ?? "")) { res.status(403).json({ error: "Your name was confirmed during identity verification and can't be changed here. Contact support if it is wrong.", code: "VERIFIED_IDENTITY_LOCKED" }); return; }
    } else updates.full_name = fullName.trim();
  }
  if (dateOfBirth !== undefined) {
    if (verifiedStored) {
      if ((dateOfBirth || null) !== (verifiedStored.date_of_birth ?? null)) { res.status(403).json({ error: "Your date of birth was confirmed during identity verification and can't be changed here. Contact support if it is wrong.", code: "VERIFIED_IDENTITY_LOCKED" }); return; }
    } else updates.date_of_birth = dateOfBirth || null;
  }
  if (gender !== undefined) updates.gender = gender || null;
  if (address !== undefined) updates.address = address || null;
  if (occupation !== undefined) updates.occupation = occupation || null;

  if (Object.keys(updates).length === 0) {
    if (lockedFieldsRequested) { res.json({ success: true }); return; }   // only unchanged verified values were repeated
    res.status(400).json({ error: "No fields to update" });
    return;
  }
  updates.updated_at = new Date().toISOString();

  try {
    const { error } = await supabase.from("profiles").update(updates).eq("user_id", req.userId);
    if (error) throw error;
    res.json({ success: true });
  } catch (err: unknown) {
    res.status(500).json({ error: safeClientMessage(err, "Failed to update profile") });
  }
});

// ─── Avatar ─────────────────────────────────────────────────────────────────
// Same server-mediated-signed-URL pattern as support.ts's ticket-attachment
// uploads: the client never gets write access to the bucket directly, only a
// short-lived signed URL scoped to a path under its own user id. Unlike
// ticket-attachments, the "avatars" bucket is public (see the migration's own
// comment for why) — reads never need a signed URL, so there's no read-side
// route at all, just PATCH-to-save and DELETE-to-remove.
const AVATAR_ALLOWED_TYPES = ["image/png", "image/jpeg", "image/jpg"];

router.get("/avatar-upload-url", authMiddleware, async (req, res) => {
  const { contentType } = req.query as { contentType?: string };
  if (!contentType || !AVATAR_ALLOWED_TYPES.includes(contentType)) {
    res.status(400).json({ error: "Content type must be PNG or JPG" });
    return;
  }

  const ext = contentType === "image/png" ? "png" : "jpg";
  const path = `${req.userId}/${Date.now()}.${ext}`;

  try {
    const { data, error } = await supabase.storage.from("avatars").createSignedUploadUrl(path);
    if (error) throw error;
    res.json({ success: true, uploadUrl: data.signedUrl, path, token: data.token });
  } catch (err: unknown) {
    res.status(500).json({ error: safeClientMessage(err, "Failed to generate upload URL") });
  }
});

// PATCH /auth/avatar — call after the client has PUT the file to uploadUrl.
router.patch("/avatar", authMiddleware, async (req, res) => {
  const { path } = req.body as { path?: string };
  if (!path || !path.startsWith(`${req.userId}/`)) {
    res.status(403).json({ error: "File path does not belong to this user" });
    return;
  }

  try {
    const { data } = supabase.storage.from("avatars").getPublicUrl(path);
    const { error } = await supabase
      .from("profiles")
      .update({ profile_image_url: data.publicUrl, updated_at: new Date().toISOString() })
      .eq("user_id", req.userId);
    if (error) throw error;
    res.json({ success: true, profileImageUrl: data.publicUrl });
  } catch (err: unknown) {
    res.status(500).json({ error: safeClientMessage(err, "Failed to save avatar") });
  }
});

// DELETE /auth/avatar — reverts to the client's generated default avatar.
// The now-orphaned storage file is left in place rather than deleted: avatar
// files are small (3MB cap) and this keeps the endpoint simple and fast;
// low-priority storage cleanup is recorded in docs/RECOMMENDATIONS.md.
router.delete("/avatar", authMiddleware, async (req, res) => {
  try {
    const { error } = await supabase
      .from("profiles")
      .update({ profile_image_url: null, updated_at: new Date().toISOString() })
      .eq("user_id", req.userId);
    if (error) throw error;
    res.json({ success: true });
  } catch (err: unknown) {
    res.status(500).json({ error: safeClientMessage(err, "Failed to remove avatar") });
  }
});

// ── Identity Documents (IG-07) ───────────────────────────────────────────────
// Roadmap continuation, Feature 1 of 9. `identity_documents` already existed
// live (pre-provisioned, named in CHIUBA_ARCHITECTURE.md's Layer 2 core
// systems and in the compliance retention-policy seed) but had never been
// wired to any route — same "provisioned but unfinished" pattern as
// groups.emergency_fund_balance before it. Distinct from the real BVN/NIN
// check above (/kyc/verify): that's an automated provider lookup against a
// government database, never an uploaded image. This is for evidentiary
// documents a provider check can't produce — a photo ID, proof of address —
// same signed-upload-URL pattern as avatars/ticket-attachments, private
// bucket (matches ticket-attachments, not avatars — these are sensitive PII,
// never a public URL).
const IDENTITY_DOCUMENT_ALLOWED_TYPES = ["image/png", "image/jpeg", "image/jpg", "application/pdf"];
const IDENTITY_DOCUMENT_TYPES = ["national_id", "passport", "drivers_license", "proof_of_address", "other"] as const;

router.get("/identity-document-upload-url", authMiddleware, async (req, res) => {
  const { contentType, documentType } = req.query as { contentType?: string; documentType?: string };
  if (!contentType || !IDENTITY_DOCUMENT_ALLOWED_TYPES.includes(contentType)) {
    res.status(400).json({ error: "Content type must be PNG, JPG, or PDF" });
    return;
  }
  if (!documentType || !IDENTITY_DOCUMENT_TYPES.includes(documentType as typeof IDENTITY_DOCUMENT_TYPES[number])) {
    res.status(400).json({ error: `documentType must be one of: ${IDENTITY_DOCUMENT_TYPES.join(", ")}` });
    return;
  }

  const ext = contentType === "application/pdf" ? "pdf" : contentType === "image/png" ? "png" : "jpg";
  const path = `${req.userId}/${documentType}/${Date.now()}.${ext}`;

  try {
    const { data, error } = await supabase.storage.from("identity-documents").createSignedUploadUrl(path);
    if (error) throw error;
    res.json({ success: true, uploadUrl: data.signedUrl, path, token: data.token });
  } catch (err: unknown) {
    res.status(500).json({ error: safeClientMessage(err, "Failed to generate upload URL") });
  }
});

// POST /auth/identity-documents — call after the client has PUT the file to
// uploadUrl. Records the evidentiary row (status defaults 'pending', an
// admin reviews it separately — see PATCH /admin/kyc/documents/:id/review)
// and fires IG-07. Confirmation-tier, low-priority per the registry — this
// is "we received it," not a KYC decision.
router.post("/identity-documents", authMiddleware, async (req, res) => {
  const { path, documentType, documentNumber } = req.body as { path?: string; documentType?: string; documentNumber?: string };
  if (!path || !path.startsWith(`${req.userId}/`)) {
    res.status(403).json({ error: "File path does not belong to this user" });
    return;
  }
  if (!documentType || !IDENTITY_DOCUMENT_TYPES.includes(documentType as typeof IDENTITY_DOCUMENT_TYPES[number])) {
    res.status(400).json({ error: `documentType must be one of: ${IDENTITY_DOCUMENT_TYPES.join(", ")}` });
    return;
  }

  try {
    const { data: doc, error } = await supabase
      .from("identity_documents")
      .insert({
        user_id:         req.userId,
        document_type:   documentType,
        document_number: documentNumber ?? null,
        document_url:    path,
      })
      .select("id, document_type, status, uploaded_at")
      .single();
    if (error) throw error;

    await emitEvent({
      eventType: "identity_documents_uploaded",
      aggregateId: req.userId!,
      aggregateType: "user",
      payload: {},
      source: "auth",
    }).catch(err => console.error("[EVENTS] identity_documents_uploaded failed:", (err as Error).message));

    res.json({ success: true, document: doc });
  } catch (err: unknown) {
    res.status(500).json({ error: safeClientMessage(err, "Failed to record identity document") });
  }
});

// GET /auth/identity-documents — the current user's own upload history/status.
router.get("/identity-documents", authMiddleware, requireBoundDevice, async (req, res) => {
  try {
    const { data, error } = await supabase
      .from("identity_documents")
      .select("id, document_type, status, uploaded_at, reviewed_at")
      .eq("user_id", req.userId)
      .order("uploaded_at", { ascending: false });
    if (error) throw error;
    res.json({ success: true, documents: data ?? [] });
  } catch (err: unknown) {
    res.status(500).json({ error: safeClientMessage(err, "Failed to fetch identity documents") });
  }
});

// ── CBN device binding ───────────────────────────────────────────────────────
// GET /auth/device/challenge — a short-lived, HMAC-signed challenge the phone
// signs with its device key. Unauthenticated (it is needed before sign-in);
// stateless, so it costs nothing to issue; covered by the blanket /auth limiter.
router.get("/device/challenge", (_req, res) => {
  try {
    res.json({ success: true, ...issueDeviceChallenge() });
  } catch (err: unknown) {
    res.status(500).json({ error: safeClientMessage(err, "Could not issue a challenge") });
  }
});

// POST /auth/device/bind — authenticated. Binds (or re-confirms) THIS device for
// the signed-in session. Allowed outcomes: first-ever binding for the account
// (new signup, or an existing account's first launch of the updated app), or
// the same device that is already bound. A different device than the bound one
// is refused with NEW_DEVICE_VERIFICATION_REQUIRED — replacing a device takes a
// fresh OTP at /auth/verify-otp, never a bare bearer token.
router.post("/device/bind", authMiddleware, async (req, res) => {
  try {
    const proof = parseDeviceProof(req.body);
    if (proof === null || proof === "invalid") {
      res.status(400).json({ error: "A device proof is required", code: "INVALID_DEVICE_PROOF" });
      return;
    }
    const verification = verifyDeviceProof(proof, `bind:${req.userId}`);
    if (!verification.ok) {
      res.status(400).json({ error: "We couldn't verify this device. Please try again.", code: "INVALID_DEVICE_PROOF" });
      return;
    }
    if (await consumeChallengeNonce(proof.challenge, req.userId, "bind") === "replayed") {
      res.status(400).json({ error: "We couldn't verify this device. Please try again.", code: "INVALID_DEVICE_PROOF" });
      return;
    }

    // FG-33 (2026-12-03): a LATE first binding (the account already finished onboarding and has never had a device) needs a phone code accepted on this session in the last 10 minutes,
    // so a session token alone cannot claim the account's first device. The code only shows control of the number; money still needs the Login PIN and per-payment approval.
    // FG-33 (9 December 2026): an account still in onboarding binds only from a session RECORDED as started with a phone code (written at /auth/verify-otp, or when /auth/verify-identity creates the account). A password session, a missing record and an unknown origin are all refused.
    if (!(await hasEverBoundDevice(req.userId))) {
      const { data: prof, error: profError } = await supabase.from("profiles").select("pin_set").eq("user_id", req.userId).maybeSingle();
      if (profError) throw new Error(profError.message);
      const sid = sessionIdOf(req.headers.authorization);
      const proven = (prof as { pin_set?: boolean } | null)?.pin_set === true ? (await sessionPinState(req.userId, sid)).otpFresh : await sessionHasPhoneCodeRecord(req.userId, sid);
      if (!proven) {
        res.status(403).json({ error: "Please verify with a code sent to your phone to set up this device.", code: "NEW_DEVICE_VERIFICATION_REQUIRED" });
        return;
      }
    }

    const token = req.headers.authorization?.replace("Bearer ", "") ?? null;
    const activation = await activateDevice({
      userId: req.userId,
      proof,
      fingerprint: verification.fingerprint,
      allowReplacement: false,
      accessToken: token,
      ip: req.ip ?? null,
    });

    if (activation.outcome === "verification_required") {
      res.status(403).json({
        error: "This looks like a new device. Please verify with a code sent to your phone to continue.",
        code: "NEW_DEVICE_VERIFICATION_REQUIRED",
      });
      return;
    }
    if (activation.outcome === "user_not_found") {
      res.status(409).json({ error: "Your account setup isn't finished yet", code: "ACCOUNT_NOT_READY" });
      return;
    }

    if (activation.deviceId) await attachDeviceToProof(sessionIdOf(req.headers.authorization), req.userId, activation.deviceId);
    const restriction = await getNewDeviceRestriction(req.userId);
    res.json({
      success: true,
      outcome: activation.outcome,
      newDeviceRestrictedUntil: restriction?.windowEndsAt ?? null,
    });
  } catch (err: unknown) {
    res.status(500).json({ error: safeClientMessage(err, "Could not bind this device") });
  }
});

// ── Devices (SR-09/SR-11/SR-12/SR-16) ────────────────────────────────────────
// Real logic lives in deviceTracking.ts; POST /login is the actual writer
// (via trackLoginDeviceAndSession). These are the self-service "Security
// settings > devices" list + remove actions.
router.get("/devices", authMiddleware, requireBoundPhoneForStageBReads, async (req, res) => {
  try {
    const { data, error } = await supabase
      .from("devices")
      .select("device_id, device_type, os_version, last_seen, trusted, created_at, is_bound, activated_at")
      .eq("user_id", req.userId)
      .order("last_seen", { ascending: false });
    if (error) throw error;
    res.json({ success: true, devices: data ?? [] });
  } catch (err: unknown) {
    res.status(500).json({ error: safeClientMessage(err, "Failed to fetch devices") });
  }
});

router.delete("/devices/:deviceId", authMiddleware, ...sensitiveActionGuards, async (req, res) => {
  try {
    const result = await removeDevice(req.userId!, String(req.params.deviceId));
    if (!result.success) {
      res.status(404).json({ error: result.error ?? "Device not found" });
      return;
    }
    res.json({ success: true });
  } catch (err: unknown) {
    res.status(500).json({ error: safeClientMessage(err, "Failed to remove device") });
  }
});

// POST /auth/change-email  and  POST /auth/change-email/confirm
// Day 60: an email address is changed ONLY after the customer proves they hold the NEW address. The previous version called the Auth admin API with email_confirm: true, so any
// signed-in session could claim any unused address as a CONFIRMED one with no proof (and an address that is not yet registered could be taken over before its real owner signed up).
//   1. /change-email   (signed in) forwards the customer's own token to Auth, which records the new address as PENDING and sends a code to it. Nothing in Auth or the users table
//      changes. An address that already belongs to another account gets the SAME answer as a free one and no code is sent (no account enumeration).
//   2. /change-email/confirm   (signed in) Auth verifies the code; only when Auth itself then reports this account's address equal to the new one AND confirmed is the users table
//      updated. A wrong, expired or reused code is one stable answer; a retry after success is idempotent.
// The service-role client is used only to READ the account back from Auth and to copy the verified address into the users table. It never sets or confirms an address.
// In development mock-OTP mode only (the triple-gated isMockOtpEnabled), the code 000000 is accepted so the flow can be exercised without an email provider; that path is impossible
// in any other environment. Since 8 December 2026 both steps require the server-checked Login PIN, because the address can serve as a recovery confirmation channel.
const EMAIL_CHANGE_GENERIC = { success: true, pending: true, message: "If that address can be used, we have sent a code to it. Enter the code to finish changing your email." };
const EMAIL_CODE_BAD = { error: "That code didn't work or has expired. Please request a new one.", code: "EMAIL_CODE_INVALID" };

async function emailInUseByAnother(email: string, userId: string): Promise<boolean> {
  const { data } = await supabase.from("users").select("id").ilike("email", email.replace(/[\\%_]/g, "\\$&")).neq("id", userId).limit(1).maybeSingle();
  return !!data;
}

router.post("/change-email", authMiddleware, requirePinVerified, async (req, res) => {
  const newEmail = normaliseEmail((req.body as { newEmail?: unknown } | undefined)?.newEmail);
  if (!newEmail) { res.status(400).json({ error: "A valid email address is required" }); return; }
  try {
    const { data: me } = await supabase.from("users").select("email").eq("id", req.userId!).maybeSingle();
    if (((me as { email?: string } | null)?.email ?? "").toLowerCase() === newEmail) { res.status(400).json({ error: "That is already your email address.", code: "EMAIL_UNCHANGED" }); return; }

    const perUser = await consumeAllowance(`emailchange-req-user:${req.userId}`, 3600_000, 5);
    const perAddress = await consumeAllowance(`emailchange-req-addr:${newEmail}`, 3600_000, 3);
    if (!perUser.allowed || !perAddress.allowed) {
      const retry = Math.max(perUser.retryAfterSeconds, perAddress.retryAfterSeconds); res.setHeader("Retry-After", String(retry));
      res.status(429).json({ error: "Too many attempts. Please try again later.", code: "EMAIL_CHANGE_RATE_LIMITED", retryAfterSeconds: retry }); return;
    }

    if (await emailInUseByAnother(newEmail, req.userId!)) { res.json(EMAIL_CHANGE_GENERIC); return; }     // same answer as a free address; nothing is sent

    if (isMockOtpEnabled()) { res.json({ ...EMAIL_CHANGE_GENERIC, mockOtp: MOCK_OTP_CODE }); return; }     // development only; no address is stored or changed

    const r = await requestEmailChange(bearerToken(req), newEmail);
    if (!r.ok) {
      if (r.kind === "already_registered") { res.json(EMAIL_CHANGE_GENERIC); return; }                   // Auth holds the address for another account: same answer, nothing sent
      res.status(r.httpStatus).json({ error: "We couldn't start the email change. Please try again.", code: r.code }); return;
    }
    res.json(EMAIL_CHANGE_GENERIC);
  } catch (err: unknown) {
    res.status(500).json({ error: safeClientMessage(err, "Failed to start the email change") });
  }
});

router.post("/change-email/confirm", authMiddleware, requirePinVerified, async (req, res) => {
  const body = (req.body ?? {}) as { newEmail?: unknown; otp?: unknown };
  const newEmail = normaliseEmail(body.newEmail);
  if (!newEmail) { res.status(400).json({ error: "A valid email address is required" }); return; }
  if (typeof body.otp !== "string" || !OTP_CODE_REGEX.test(body.otp)) { res.status(400).json({ error: "A valid 6-digit code is required" }); return; }
  try {
    const attempts = await consumeAllowance(`emailchange-confirm-user:${req.userId}`, 15 * 60_000, 8);
    if (!attempts.allowed) { res.setHeader("Retry-After", String(attempts.retryAfterSeconds)); res.status(429).json({ error: "Too many attempts. Please try again later.", code: "EMAIL_CHANGE_RATE_LIMITED", retryAfterSeconds: attempts.retryAfterSeconds }); return; }

    { const { data: me } = await supabase.from("users").select("email").eq("id", req.userId!).maybeSingle();       // a retry after success (lost response) is idempotent: the address is already this customer's own
      if (((me as { email?: string } | null)?.email ?? "").toLowerCase() === newEmail) { res.json({ success: true, email: newEmail }); return; } }

    if (!isMockOtpEnabled()) {
      const v = await verifyEmailChangeCode(newEmail, body.otp);
      if (!v.ok) { res.status(v.httpStatus).json(v.kind === "invalid_code" ? EMAIL_CODE_BAD : { error: "We couldn't confirm the change. Please try again.", code: v.code }); return; }
    } else if (body.otp !== MOCK_OTP_CODE) { res.status(400).json(EMAIL_CODE_BAD); return; }

    // The proof is Auth's own record, not this request: copy the address only if Auth now shows THIS account with the new address, confirmed, and nothing still pending.
    if (!isMockOtpEnabled()) {
      const { data: au } = await supabase.auth.admin.getUserById(req.userId!);
      const u = au?.user as { email?: string | null; email_confirmed_at?: string | null; new_email?: string | null } | undefined;
      if ((u?.email ?? "").toLowerCase() !== newEmail || !u?.email_confirmed_at) {
        res.status(202).json({ success: false, pending: true, message: "Your new address is confirmed but the change is not complete yet. Check your current email for a second confirmation.", code: "EMAIL_CHANGE_PENDING_SECOND_CONFIRMATION" }); return;
      }
    }
    if (await emailInUseByAnother(newEmail, req.userId!)) { res.status(409).json({ error: "This email address can't be used.", code: "EMAIL_CHANGE_NOT_POSSIBLE" }); return; }

    const changeStartedAt = new Date().toISOString();
    const { error: userErr } = await supabase.from("users").update({ email: newEmail }).eq("id", req.userId!);
    if (userErr) throw userErr;

    // FG-38 (E1): the verified-change event is what makes this address usable for recovery later. emitEvent does not throw when its insert fails, so its answer is CHECKED (and one safe retry is made); a failure that
    // survives is reported to operations by name. It never changes the customer's answer: the change itself has already been verified and applied.
    await recordVerifiedEmailChange(req.userId!, { sinceIso: changeStartedAt }).catch(err => console.error("[EVENTS] email_changed record failed:", (err as Error).message));

    res.json({ success: true, email: newEmail });
  } catch (err: unknown) {
    res.status(500).json({ error: safeClientMessage(err, "Failed to update email address") });
  }
});

// POST /auth/change-phone was removed: it marked a new number confirmed without proving the customer holds it. Changing the number now requires a fresh code to the current number,
// the account PIN, and a code to the NEW number: see routes/phoneChange.ts (/auth/phone-change/*).

// POST /auth/change-pin was removed: PIN changes now go through POST /auth/pin/change (current PIN verified on the server). See routes/authPin.ts.

// PATCH /auth/biometric
// Toggles fingerprint/face login. authentication.biometric_enabled has
// existed since onboarding (create_user_onboarding always inserts it false)
// but nothing has ever read or written it until now (Notification Roadmap
// Phase 1.3, SR-15) — this is a real, previously-dead column, not a new one.
router.patch("/biometric", authMiddleware, sensitiveActionGuardsWhen(req => (req.body as { enabled?: unknown } | undefined)?.enabled !== false), async (req, res) => {
  const { enabled } = req.body as { enabled?: boolean };
  if (typeof enabled !== "boolean") {
    res.status(400).json({ error: "enabled (boolean) is required" });
    return;
  }

  try {
    const { error: updateErr } = await supabase
      .from("authentication")
      .update({ biometric_enabled: enabled })
      .eq("user_id", req.userId!);
    if (updateErr) throw updateErr;

    await emitEvent({
      eventType: "biometric_setting_changed",
      aggregateId: req.userId!,
      aggregateType: "user",
      payload: { status: enabled ? "enabled" : "disabled" },
      initiatedBy: req.userId!,
      source: "auth",
    }).catch(err => console.error("[EVENTS] biometric_setting_changed failed:", (err as Error).message));

    res.json({ success: true, biometricEnabled: enabled });
  } catch (err: unknown) {
    res.status(500).json({ error: safeClientMessage(err, "Failed to update biometric setting") });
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
    const message = safeClientMessage(err, "Logout failed");
    res.status(500).json({ error: message });
  }
});

// DELETE /auth/account
// Permanently revokes login access and scrubs PII. Never touches accounts.balance,
// ledger_entries, transactions, or group_members — those stay intact for audit history
// (CLAUDE.md: the ledger is immutable). Ban happens first since it's the step that
// actually revokes access — public.users is our own mirror table, not the Supabase Auth
// credential record, so scrubbing it alone would not stop a login.
//
// Financial Integrity Audit finding (2026-08-05), §5: this route previously
// had no financial-obligation check at all — a user with a real positive
// balance could ban themselves and close their account, and that money
// would become permanently unreachable (every account lookup elsewhere in
// this codebase filters to account_status='active'). checkFinancialObligations()
// blocks deletion until every obligation — balance, in-flight transactions,
// unresolved Suspense items addressed to this account, active group
// memberships, outstanding Emergency Fund debt, open disputes — is settled.
router.delete("/account", authMiddleware, ...sensitiveActionGuards, async (req, res) => {
  const userId = req.userId;

  try {
    const obligations = await checkFinancialObligations(userId);
    if (obligations.blocked) {
      res.status(409).json({
        error: "Account cannot be deleted while financial obligations remain unsettled.",
        reasons: obligations.reasons,
      });
      return;
    }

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
    const message = safeClientMessage(err, "Account deletion failed");
    res.status(500).json({ error: message });
  }
});

function generateAccountNumber(): string {
  return "9" + Math.floor(Math.random() * 9_000_000_000 + 1_000_000_000).toString();
}

export default router;
