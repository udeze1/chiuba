-- Phase 2 of the Notification Audit (Type 2 "Needs Wiring") — new event_type
-- enum values needed to wire the 9 of 16 remaining events that have no
-- existing raw event_type to hook into. The other 7 (RL-01, GS-09, GS-12,
-- MM-12, IG-01) reuse event types that already exist live (account_created,
-- contribution_failed, payout_failed, utility_reversed, kyc_submitted) or
-- reuse the existing contribution_due reminder mechanism (GS-26).
--
-- All in one file/transaction — safe, since none of these new values are
-- USED by any SQL statement in this same file (only ALTER TYPE ADD VALUE,
-- consumed later by application TypeScript code, never within this
-- transaction) — same rule this project has followed since 20260731b.

ALTER TYPE event_type ADD VALUE IF NOT EXISTS 'pin_changed';
ALTER TYPE event_type ADD VALUE IF NOT EXISTS 'first_contribution_completed';
ALTER TYPE event_type ADD VALUE IF NOT EXISTS 'first_payout_completed';
ALTER TYPE event_type ADD VALUE IF NOT EXISTS 'first_savings_cycle_completed';
ALTER TYPE event_type ADD VALUE IF NOT EXISTS 'identity_verification_completed';
ALTER TYPE event_type ADD VALUE IF NOT EXISTS 'group_member_contributed';
ALTER TYPE event_type ADD VALUE IF NOT EXISTS 'group_member_joined';
ALTER TYPE event_type ADD VALUE IF NOT EXISTS 'chargeback_opened';
ALTER TYPE event_type ADD VALUE IF NOT EXISTS 'payout_pool_insufficient';
