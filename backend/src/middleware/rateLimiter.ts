import rateLimit, { ipKeyGenerator } from "express-rate-limit";
import type { Request } from "express";
import { normalizeNigerianMobile } from "../lib/phone";

// ── Layer 18 — Rate Limiting (Spec: Layer D — Application Security) ───────────
//
// Rate limiting strategy from the CHiUBA security spec:
//   - Per-IP for public/auth endpoints (user identity not yet known)
//   - Per-USER for financial endpoints (blast radius minimization)
//   - transfers: max 5/min per user
//   - group payouts: max 1/10min per user
//
// express-rate-limit uses in-memory storage by default.
// At scale, replace store with a Redis-backed store (e.g. rate-limit-redis).

const userKey = (req: Request): string =>
  // After authMiddleware, req.userId is set. Fall back to IP if not (shouldn't happen on
  // guarded routes) — ipKeyGenerator normalizes IPv6 addresses so they can't bypass the limit.
  req.userId ?? ipKeyGenerator(req.ip ?? "") ?? "anonymous";

// ── Development-only bypass (Phase 10) ────────────────────────────────────────
//
// Repeated manual testing through the full onboarding flow (request-otp ->
// verify-otp -> verify-identity -> verify-liveness -> set-pin) burns through
// authLimiter's blanket 10/15min-per-IP budget in about two signup attempts
// from the same dev machine — a real, frequently-hit friction point
// (docs/TESTING.md's own manual test sequence), not a hypothetical one.
//
// This function is checked fresh on every single request (never cached) and
// can only return true when BOTH conditions hold:
//   1. NODE_ENV is not "production"
//   2. RATE_LIMIT_DEV_BYPASS is exactly the string "true"
// Condition 1 is unconditional — no value of RATE_LIMIT_DEV_BYPASS can ever
// defeat it, so this flag alone cannot silently weaken production rate
// limiting. Defense in depth beyond that: productionReadinessGate.ts
// separately refuses to even BOOT production at all if
// RATE_LIMIT_DEV_BYPASS is left set to "true" in the environment, treating
// it as a misconfiguration signal rather than trusting condition 1 alone.
//
// Deliberately applied uniformly to every limiter below, not just the
// onboarding-specific ones — a dev iterating on transfers/statements/admin
// routes hits the exact same "same IP, many requests in a row" friction, and
// one shared function is easier to audit than several different bypass
// mechanisms.
function isDevBypassActive(): boolean {
  return process.env.NODE_ENV !== "production" && process.env.RATE_LIMIT_DEV_BYPASS === "true";
}

// ── Global default — all routes ────────────────────────────────────────────────
// 200 req/min per IP. Stops bulk scraping and basic DDoS.
export const generalLimiter = rateLimit({
  windowMs: 60 * 1000,
  max:      200,
  skip:     isDevBypassActive,
  standardHeaders: true,
  legacyHeaders:   false,
  message: { error: "Too many requests. Please slow down." },
});

// ── Auth endpoints — strict ────────────────────────────────────────────────────
// OTP, login, register: 10 attempts per 15 min per IP.
// Prevents brute-force login and OTP enumeration.
export const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max:      10,
  skip:     isDevBypassActive,
  standardHeaders: true,
  legacyHeaders:   false,
  message: { error: "Too many authentication attempts. Try again in 15 minutes." },
});

// ── Transfer rate limit — per USER ────────────────────────────────────────────
// Spec: "transfers: max 5/min"
// Keyed by userId so the limit is per user, not per IP (shared IPs wouldn't block attacks).
export const transferLimiter = rateLimit({
  windowMs:     60 * 1000,
  max:          5,
  keyGenerator: userKey,
  skip:         isDevBypassActive,
  standardHeaders: true,
  legacyHeaders:   false,
  message: { error: "Transfer rate limit exceeded. Maximum 5 transfers per minute." },
});

// ── Group payout rate limit — per USER ────────────────────────────────────────
// Spec: "group payouts: max 1/10 min"
// No longer applied to any live route — payouts are fully system-driven now
// (Payout System item 1), there's no leader-triggered endpoint left to rate
// limit. Kept defined rather than deleted in case a future admin-triggered
// manual-override endpoint needs the exact same policy.
export const groupPayoutLimiter = rateLimit({
  windowMs:     10 * 60 * 1000,
  max:          1,
  keyGenerator: userKey,
  skip:         isDevBypassActive,
  standardHeaders: true,
  legacyHeaders:   false,
  message: { error: "Group payout rate limit exceeded. Only 1 payout per 10 minutes." },
});

// ── Paid Early Access purchase rate limit — per USER ──────────────────────────
// Payout System item 6: same protection real payouts already have —
// prevents duplicate requests / spam against the mark-paid endpoint. The
// unique (group_id, cycle_number, member_id) DB constraint already stops a
// true duplicate insert; this stops rapid repeated attempts from even
// reaching that far.
export const earlyAccessLimiter = rateLimit({
  windowMs:     10 * 60 * 1000,
  max:          1,
  keyGenerator: userKey,
  skip:         isDevBypassActive,
  standardHeaders: true,
  legacyHeaders:   false,
  message: { error: "Early access request rate limit exceeded. Only 1 request per 10 minutes." },
});

// ── Statement generation — per USER ───────────────────────────────────────────
// PDF/CSV generation is comparatively expensive (queries a full date range,
// renders a document, encrypts, uploads) — bounded well below transfer-level
// traffic. Duplicate-request prevention (statement_requests status check)
// handles the "double-tap Continue" case; this handles sustained abuse.
export const statementLimiter = rateLimit({
  windowMs:     15 * 60 * 1000,
  max:          5,
  keyGenerator: userKey,
  skip:         isDevBypassActive,
  standardHeaders: true,
  legacyHeaders:   false,
  message: { error: "Too many statement requests. Please try again in 15 minutes." },
});

// ── Admin endpoints ────────────────────────────────────────────────────────────
// Looser than auth but still bounded. Admin abuse has high blast radius.
export const adminLimiter = rateLimit({
  windowMs: 60 * 1000,
  max:      60,
  skip:     isDevBypassActive,
  standardHeaders: true,
  legacyHeaders:   false,
  message: { error: "Admin rate limit exceeded." },
});

// ── OTP request/verify — per IDENTIFIER (phone or email), not per IP ─────────
// The blanket authLimiter above (10/15min per IP, applied to all of /auth)
// already guards IP-level brute force and enumeration. This adds the
// protection IP-based limiting can't: it stops a single phone number or
// email address from being bombed with OTP requests from many different
// IPs, and doubles as the resend cooldown — after 3 requests for the same
// identifier, further attempts are blocked until the window rolls over, so
// tapping "resend" repeatedly can't become a spam/cost vector even from one
// legitimate device. Falls back to IP if the body has neither (shouldn't
// happen — the route handler validates phone/email presence first).
const otpIdentifierKey = (req: Request): string => {
  const body = req.body as { phone?: string; email?: string } | undefined;
  // The same number typed as 0803..., +234803... or 234803... is ONE identity for the limit (otherwise changing the format would dodge it).
  return normalizeNigerianMobile(body?.phone) || body?.phone || body?.email || ipKeyGenerator(req.ip ?? "") || "anonymous";
};

export const otpRequestLimiter = rateLimit({
  windowMs:     10 * 60 * 1000,
  max:          3,
  keyGenerator: otpIdentifierKey,
  skip:         isDevBypassActive,
  standardHeaders: true,
  legacyHeaders:   false,
  message: { error: "Too many verification code requests. Try again in a few minutes." },
});

// Separate, slightly looser limit on the verify step — a real user mistyping
// a 6-digit code a couple of times shouldn't get locked out of resending, but
// unlimited verify attempts against one pending code is a brute-force vector
// (1,000,000 possible 6-digit codes, and a code can live for several minutes).
export const otpVerifyLimiter = rateLimit({
  windowMs:     10 * 60 * 1000,
  max:          5,
  keyGenerator: otpIdentifierKey,
  skip:         isDevBypassActive,
  standardHeaders: true,
  legacyHeaders:   false,
  message: { error: "Too many verification attempts. Try again in a few minutes." },
});

// ── Liveness verification — per USER ──────────────────────────────────────────
// CBN Instant Payment Guidelines (12 March 2026) liveness check
// (POST /auth/verify-liveness). Runs after authMiddleware, so it can be keyed
// per user rather than per IP — the blanket authLimiter above (10/15min per
// IP, applied to all of /auth) already guards this route too, but it's
// IP-shared across every onboarding action, so on a shared/NAT'd network one
// person's retries can eat another's budget. This adds a dedicated per-user
// budget instead. 5/15min mirrors otpVerifyLimiter's generosity (a real user
// can genuinely need a few retries for bad lighting/angle) while bounding
// real cost — a real (non-mock) VFD liveness + image-match call is billed
// per attempt, so unbounded retries are a direct cost vector, not just noise.
export const livenessLimiter = rateLimit({
  windowMs:     15 * 60 * 1000,
  max:          5,
  keyGenerator: userKey,
  skip:         isDevBypassActive,
  standardHeaders: true,
  legacyHeaders:   false,
  message: { error: "Too many verification attempts. Please try again in 15 minutes, or contact support if this continues." },
});
