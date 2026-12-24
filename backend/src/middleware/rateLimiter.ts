import rateLimit, { ipKeyGenerator } from "express-rate-limit";
import type { Request } from "express";
import { normalizeNigerianMobile } from "../lib/phone";
import { sharedStore } from "../lib/rateLimitStore";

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
  store:    sharedStore("auth-ip:"),          // shared + persistent: a restart or a second instance does not reset it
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

// ── Referral invitation SMS — per USER ────────────────────────────────────────
// Each invitation is a real SMS (Termii) to a number the caller typed, paid by CHiUBA. Without a bound, one signed-in account could send unlimited SMS to arbitrary numbers
// (cost and harassment abuse). DEFAULT, for the founder to confirm: 10 invitations per user per hour.
export const referralInviteLimiter = rateLimit({
  windowMs:     60 * 60 * 1000,
  max:          10,
  keyGenerator: userKey,
  skip:         isDevBypassActive,
  store:        sharedStore("referral-invite:"),   // shared + persistent (rate_limit_hit): a restart, a Free-plan spin-down or a second instance does not reset the hourly count of paid SMS
  standardHeaders: true,
  legacyHeaders:   false,
  message: { error: "Too many invitations. Please try again later." },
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

// ── OTP request / verify (Onboarding Stage F4) ───────────────────────────────────────────────────────────────────────────────────────────────────────────
// Design, and the trade-offs behind it:
//  * Counters are SHARED and PERSISTENT (database, lib/rateLimitStore.ts): a restart does not reset them and two backend instances count together.
//  * The blanket authLimiter (10 per 15 min per IP, all of /auth) bounds one source. Malformed requests (no valid Nigerian number) only ever count there: they
//    cannot touch any customer's allowance.
//  * Per number AND source: 3 code requests / 10 min (verify: 5 / 10 min), keyed "number|ip". A stranger who spams a victim's number from their own IP burns only the
//    stranger's own allowance for that number, not the victim's, so the victim can still ask for a code from their own connection.
//  * Per number, all sources: a CEILING (10 code requests / hour; verify 20 / 10 min). This caps SMS cost if an attacker rotates IPs, and caps guesses at a 6-digit code
//    to a number no matter how many IPs are used. The unavoidable cost: an attacker with many IPs can still exhaust that ceiling and delay a victim. That cannot be removed
//    without authenticating the requester first; it is bounded (an hour at worst for requests, ten minutes for verify), needs many distinct IPs, and every block is
//    visible to support (429s in the logs). Do not raise a limit to "fix" lockouts without revisiting this note.
//  * The same Nigerian number typed as 0803..., +234803... or 234803... is one number.
//  * A blocked caller is told when to retry (Retry-After header and the message).
// The identity an OTP request is about: a valid Nigerian number (canonical) or a well-formed email address (lower-cased). Anything else has no identity to protect.
const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const validPhone = (req: Request): string | null => {
  const b = req.body as { phone?: unknown; email?: unknown } | undefined;
  const p = normalizeNigerianMobile(b?.phone);
  if (p) return p;
  return typeof b?.email === "string" && b.email.length <= 254 && EMAIL_SHAPE.test(b.email.trim()) ? b.email.trim().toLowerCase() : null;
};
const sourceKey = (req: Request): string => ipKeyGenerator(req.ip ?? "") || "anonymous";
const retryMessage = (what: string) => (req: Request, res: import("express").Response) => {
  const reset = (req as Request & { rateLimit?: { resetTime?: Date } }).rateLimit?.resetTime;
  const seconds = Math.max(1, Math.ceil(((reset?.getTime() ?? Date.now() + 60_000) - Date.now()) / 1000));
  const minutes = Math.ceil(seconds / 60);
  res.setHeader("Retry-After", String(seconds));
  res.status(429).json({ error: `Too many ${what}. Please try again in about ${minutes} minute${minutes === 1 ? "" : "s"}.`, retryAfterSeconds: seconds });
};
const otpLimiter = (opts: { prefix: string; windowMs: number; max: number; key: (req: Request) => string; what: string }) => rateLimit({
  windowMs: opts.windowMs, max: opts.max,
  keyGenerator: opts.key,
  skip: (req: Request) => isDevBypassActive() || validPhone(req) === null,   // malformed requests never consume a number's allowance
  store: sharedStore(opts.prefix),
  standardHeaders: true, legacyHeaders: false,
  handler: retryMessage(opts.what),
});

/** Code requests: 3 per 10 min per number+source, then a 10-per-hour ceiling per number. An array of middleware, in order. */
export const otpRequestLimiter = [
  otpLimiter({ prefix: "otp-req-pair:", windowMs: 10 * 60_000, max: 3,  key: req => `${validPhone(req)}|${sourceKey(req)}`, what: "verification code requests" }),
  otpLimiter({ prefix: "otp-req-num:",  windowMs: 60 * 60_000, max: 10, key: req => validPhone(req)!,                          what: "verification code requests for this number" }),
];
/** Code checks: 5 per 10 min per number+source, then a 20-per-10-min ceiling per number (caps online guessing of a 6-digit code across any number of IPs). */
export const otpVerifyLimiter = [
  otpLimiter({ prefix: "otp-ver-pair:", windowMs: 10 * 60_000, max: 5,  key: req => `${validPhone(req)}|${sourceKey(req)}`, what: "verification attempts" }),
  otpLimiter({ prefix: "otp-ver-num:",  windowMs: 10 * 60_000, max: 20, key: req => validPhone(req)!,                          what: "verification attempts for this number" }),
];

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
