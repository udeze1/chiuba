-- ═══════════════════════════════════════════════════════════════════════════════
-- CHiUBA — Notification & Relationship Platform
-- Migration: 20260709b_notification_category_expansion.sql
--
-- Adds two notification preference categories: account_verification and
-- support_updates. Fixes a real behavioral gap found while transcribing the
-- 131-event registry into backend/src/lib/eventRegistry.ts: 14 events had no
-- clean home among the original 9 categories and were force-mapped, two of
-- them incorrectly —
--   - 9 KYC/Identity events (IG-01..IG-09) + RL-02 landed under
--     security_alerts, which can never be fully disabled (Section 8's
--     Preference Gate) — meaning a routine "KYC submitted" confirmation would
--     have inherited the same "cannot be silenced" rule as "account frozen."
--   - 5 Support ticket events (SC-01,02,04,05,09) landed under
--     transaction_alerts — meaning muting "another airtime receipt" would
--     also silence "your support ticket got a reply."
--
-- Both are real trust/usability problems, not cosmetic ones. The other ~9
-- forced-fit events (system broadcasts, personal goal progress) are left as
-- they are — genuinely lower-stakes, and adding a toggle for every edge case
-- would be scope creep this app's MVP philosophy explicitly rejects.
--
-- Safe: notification_preferences has 0 rows (confirmed at the last migration),
-- so this only adds two new possible values to an existing enum — no data to
-- migrate. ALTER TYPE ... ADD VALUE cannot run in the same transaction as a
-- statement that uses the new value, so this migration does nothing else.
-- ═══════════════════════════════════════════════════════════════════════════════

ALTER TYPE notification_category_type ADD VALUE IF NOT EXISTS 'account_verification';
ALTER TYPE notification_category_type ADD VALUE IF NOT EXISTS 'support_updates';
