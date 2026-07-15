import rateLimit, { ipKeyGenerator } from "express-rate-limit";
import type { Request } from "express";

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

// ── Global default — all routes ────────────────────────────────────────────────
// 200 req/min per IP. Stops bulk scraping and basic DDoS.
export const generalLimiter = rateLimit({
  windowMs: 60 * 1000,
  max:      200,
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
  standardHeaders: true,
  legacyHeaders:   false,
  message: { error: "Transfer rate limit exceeded. Maximum 5 transfers per minute." },
});

// ── Group payout rate limit — per USER ────────────────────────────────────────
// Spec: "group payouts: max 1/10 min"
// One payout trigger per group per 10 minutes prevents double-payout race conditions.
export const groupPayoutLimiter = rateLimit({
  windowMs:     10 * 60 * 1000,
  max:          1,
  keyGenerator: userKey,
  standardHeaders: true,
  legacyHeaders:   false,
  message: { error: "Group payout rate limit exceeded. Only 1 payout per 10 minutes." },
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
  standardHeaders: true,
  legacyHeaders:   false,
  message: { error: "Too many statement requests. Please try again in 15 minutes." },
});

// ── Admin endpoints ────────────────────────────────────────────────────────────
// Looser than auth but still bounded. Admin abuse has high blast radius.
export const adminLimiter = rateLimit({
  windowMs: 60 * 1000,
  max:      60,
  standardHeaders: true,
  legacyHeaders:   false,
  message: { error: "Admin rate limit exceeded." },
});
