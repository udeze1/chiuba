-- AI Operational Layer V1, Phase 1 — Security Instrumentation
-- (docs/AI_OPERATIONAL_LAYER_V1_ARCHITECTURE.md, Section 3.4).
--
-- 4 new event_type enum values, reusing the existing `events` table exactly
-- the way pin_changed/biometric_setting_changed already do — no second
-- security/audit mechanism. All 4 are registered Internal in
-- eventRegistry.ts (never generate user-facing notification copy, per
-- Section 9 Rule 1 — matching MM-20/MM-21's existing precedent) and are
-- emitted only when a real, existing user can be reliably resolved:
--   failed_login_attempt    — POST /auth/login, on a wrong-password/OTP-style
--                              failure against a real, resolved user (never
--                              for an unresolvable phone/email — no
--                              enumeration signal, no invented event)
--   otp_verification_failed — POST /auth/verify-otp and /auth/verify-email-otp,
--                              same resolution rule
--   email_changed            — POST /auth/change-email, on success (this route
--                              previously wrote nothing to any audit trail —
--                              a real, confirmed gap, not a design choice)
--   phone_changed            — POST /auth/change-phone, on success (same gap)
--
-- Purely additive — existing enum values and all existing rows untouched.
-- Same pattern, same safety, as the precedent migrations
-- (20260713_add_admin_trust_support_event_types.sql,
-- 20260930b_ops_alert_event_types.sql).

ALTER TYPE event_type ADD VALUE IF NOT EXISTS 'failed_login_attempt';
ALTER TYPE event_type ADD VALUE IF NOT EXISTS 'otp_verification_failed';
ALTER TYPE event_type ADD VALUE IF NOT EXISTS 'email_changed';
ALTER TYPE event_type ADD VALUE IF NOT EXISTS 'phone_changed';
