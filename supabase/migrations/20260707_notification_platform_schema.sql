-- ═══════════════════════════════════════════════════════════════════════════════
-- CHiUBA — Notification & Relationship Platform
-- Migration: 20260707_notification_platform_schema.sql
-- (Originally dated 20260706 — renamed to avoid a version collision with the
-- pre-existing 20260706_group_behavior_intelligence.sql. Content unchanged.)
--
-- Implementation Milestone 1 (Section 11, P0) of the Notification & Relationship
-- Platform v1.0 specification. Creates the four foundational tables everything
-- else in the platform depends on:
--
--   notifications             — one row per notification instance, attempted or sent
--   device_tokens             — push registration per device
--   notification_preferences  — per-user, per-category opt-in/opt-out
--   notification_dead_letter  — notifications that exhausted retry and still failed
--
-- No queue, worker, or provider integration lands in this migration — those are
-- Milestone 2+. This is schema only, idempotent, safe to run multiple times.
-- ═══════════════════════════════════════════════════════════════════════════════

-- ── 1. ENUMS ──────────────────────────────────────────────────────────────────

DO $$ BEGIN
  CREATE TYPE notification_priority_type AS ENUM (
    'critical',  -- bypasses quiet hours, escalates Push -> SMS -> WhatsApp
    'high',      -- Push + in-app, SMS fallback for money-received events only
    'normal',    -- in-app primary, Push mirrored, digest-eligible
    'low'        -- in-app only by default, digest or one-time announcement
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE notification_channel_type AS ENUM (
    'push', 'sms', 'whatsapp', 'email', 'in_app'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE notification_status_type AS ENUM (
    'queued', 'sent', 'delivered', 'opened', 'clicked', 'failed', 'dead_letter'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Matches the categories already presented in account/NotificationsScreen.tsx —
-- the settings toggles that screen mocks map 1:1 onto these values, no renaming.
DO $$ BEGIN
  CREATE TYPE notification_category_type AS ENUM (
    'group_contributions', 'payouts', 'group_activity', 'low_balance',
    'transaction_alerts', 'security_alerts', 'monthly_statements',
    'receipts', 'promotions'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- ── 2. TABLES ─────────────────────────────────────────────────────────────────

-- notifications: one row per notification instance, attempted or sent.
-- dedup_key enforces Section 8's dedup rule as a hard DB constraint, not just
-- application logic — one live notification per underlying incident, ever.
CREATE TABLE IF NOT EXISTS notifications (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id               UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  event_id              UUID REFERENCES events(id),        -- links back to the source event
  event_type            TEXT NOT NULL,                     -- Registry ID, e.g. 'MM-04', 'GS-11'
  category              notification_category_type NOT NULL,
  priority              notification_priority_type NOT NULL,
  channel               notification_channel_type NOT NULL,
  template_id           TEXT NOT NULL,
  template_variables    JSONB NOT NULL DEFAULT '{}',
  rendered_copy         TEXT NOT NULL,                     -- the actual sent text, immutable once sent
  status                notification_status_type NOT NULL DEFAULT 'queued',
  dedup_key             TEXT NOT NULL,
  attempt_count         INTEGER NOT NULL DEFAULT 0,
  quiet_hours_deferred  BOOLEAN NOT NULL DEFAULT FALSE,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  sent_at               TIMESTAMPTZ,
  delivered_at          TIMESTAMPTZ,
  opened_at             TIMESTAMPTZ,
  failed_reason         TEXT
);

-- device_tokens: push registration per device.
CREATE TABLE IF NOT EXISTS device_tokens (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  platform      TEXT NOT NULL,        -- ios | android
  token         TEXT NOT NULL,
  active        BOOLEAN NOT NULL DEFAULT TRUE,
  last_seen_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- notification_preferences: per-user, per-category opt-in/opt-out.
-- Security Alerts push/sms cannot both be disabled — enforced below in Section 3 —
-- matching Section 8's rule that Critical-tier alerts can be channel-adjusted but
-- never fully silenced.
CREATE TABLE IF NOT EXISTS notification_preferences (
  user_id        UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  category       notification_category_type NOT NULL,
  push_enabled   BOOLEAN NOT NULL DEFAULT TRUE,
  sms_enabled    BOOLEAN NOT NULL DEFAULT TRUE,
  email_enabled  BOOLEAN NOT NULL DEFAULT FALSE,
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, category)
);

-- notification_dead_letter: notifications that exhausted retry and still failed.
-- Ops-only table — feeds the Section 9 delivery-confirmation / escalation rule.
CREATE TABLE IF NOT EXISTS notification_dead_letter (
  id                     UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  notification_id        UUID NOT NULL REFERENCES notifications(id),
  final_failure_reason    TEXT NOT NULL,
  ops_alerted_at          TIMESTAMPTZ,
  resolved_at             TIMESTAMPTZ,
  created_at              TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ── 3. CONSTRAINTS ────────────────────────────────────────────────────────────
-- Wrapped in the same idempotent DO-block idiom this codebase already uses for
-- enum creation (EXCEPTION WHEN duplicate_object). Postgres has no native
-- ADD CONSTRAINT IF NOT EXISTS, and a bare ALTER TABLE ADD CONSTRAINT errors if
-- re-run — the 20260706_group_behavior_intelligence.sql migration in this same
-- backlog hits exactly that fragility. Guarding it here means this migration
-- stays safely re-runnable even if applied more than once.

-- Hard dedup enforcement — the platform cannot create two live rows for the
-- same underlying incident even if application logic has a bug.
DO $$ BEGIN
  ALTER TABLE notifications ADD CONSTRAINT notifications_dedup_key_unique UNIQUE (dedup_key);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE notifications ADD CONSTRAINT valid_attempt_count CHECK (attempt_count >= 0);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE notifications ADD CONSTRAINT valid_delivery_timestamp_order
    CHECK (
      (sent_at IS NULL OR delivered_at IS NULL OR delivered_at >= sent_at) AND
      (delivered_at IS NULL OR opened_at IS NULL OR opened_at >= delivered_at)
    );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE device_tokens ADD CONSTRAINT valid_platform CHECK (platform IN ('ios', 'android'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE device_tokens ADD CONSTRAINT device_tokens_token_unique UNIQUE (token);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Section 8/9 rule made structural: Security Alerts can never be fully silenced —
-- at least one of push or sms must remain enabled for that category.
DO $$ BEGIN
  ALTER TABLE notification_preferences ADD CONSTRAINT security_alerts_cannot_be_fully_disabled
    CHECK (
      category != 'security_alerts' OR (push_enabled OR sms_enabled)
    );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- ── 4. INDEXES ────────────────────────────────────────────────────────────────

-- Worker's primary read path: pick up queued notifications, oldest first.
CREATE INDEX IF NOT EXISTS idx_notifications_queued
  ON notifications (created_at)
  WHERE status = 'queued';

-- User-scoped reads (in-app notification inbox).
CREATE INDEX IF NOT EXISTS idx_notifications_user
  ON notifications (user_id, created_at DESC);

-- Links a notification back to its source event (traceability).
CREATE INDEX IF NOT EXISTS idx_notifications_event
  ON notifications (event_id)
  WHERE event_id IS NOT NULL;

-- Priority-scoped queries (e.g. ops dashboard filtering Critical sends).
CREATE INDEX IF NOT EXISTS idx_notifications_priority_status
  ON notifications (priority, status);

-- Active device lookups for dispatch.
CREATE INDEX IF NOT EXISTS idx_device_tokens_user_active
  ON device_tokens (user_id)
  WHERE active = TRUE;

-- Unresolved dead-letter entries — ops escalation queue.
CREATE INDEX IF NOT EXISTS idx_dead_letter_unresolved
  ON notification_dead_letter (created_at)
  WHERE resolved_at IS NULL;

-- ── 5. ROW LEVEL SECURITY ─────────────────────────────────────────────────────
-- Same shape as every other table in the platform: users read their own rows,
-- only service_role writes, nothing is ever deleted. All real access flows
-- through the Node.js backend (service_role), matching the existing
-- architecture rule — RLS here is defense-in-depth, not the primary gate.

ALTER TABLE notifications             ENABLE ROW LEVEL SECURITY;
ALTER TABLE device_tokens             ENABLE ROW LEVEL SECURITY;
ALTER TABLE notification_preferences  ENABLE ROW LEVEL SECURITY;
ALTER TABLE notification_dead_letter  ENABLE ROW LEVEL SECURITY;

-- notifications
DO $$ BEGIN CREATE POLICY notifications_user_read_own ON notifications FOR SELECT USING (auth.uid() = user_id); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE POLICY notifications_insert_service_only ON notifications FOR INSERT WITH CHECK (auth.role() = 'service_role'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE POLICY notifications_update_service_only ON notifications FOR UPDATE USING (auth.role() = 'service_role'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE POLICY notifications_no_delete ON notifications FOR DELETE USING (false); EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- device_tokens
DO $$ BEGIN CREATE POLICY device_tokens_user_read_own ON device_tokens FOR SELECT USING (auth.uid() = user_id); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE POLICY device_tokens_insert_service_only ON device_tokens FOR INSERT WITH CHECK (auth.role() = 'service_role'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE POLICY device_tokens_update_service_only ON device_tokens FOR UPDATE USING (auth.role() = 'service_role'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE POLICY device_tokens_no_delete ON device_tokens FOR DELETE USING (false); EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- notification_preferences
DO $$ BEGIN CREATE POLICY notification_preferences_user_read_own ON notification_preferences FOR SELECT USING (auth.uid() = user_id); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE POLICY notification_preferences_insert_service_only ON notification_preferences FOR INSERT WITH CHECK (auth.role() = 'service_role'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE POLICY notification_preferences_update_service_only ON notification_preferences FOR UPDATE USING (auth.role() = 'service_role'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE POLICY notification_preferences_no_delete ON notification_preferences FOR DELETE USING (false); EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- notification_dead_letter — ops-only, no end-user access at all.
DO $$ BEGIN CREATE POLICY dead_letter_service_only_select ON notification_dead_letter FOR SELECT USING (auth.role() = 'service_role'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE POLICY dead_letter_insert_service_only ON notification_dead_letter FOR INSERT WITH CHECK (auth.role() = 'service_role'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE POLICY dead_letter_update_service_only ON notification_dead_letter FOR UPDATE USING (auth.role() = 'service_role'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE POLICY dead_letter_no_delete ON notification_dead_letter FOR DELETE USING (false); EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- ── 6. SMOKE TEST ─────────────────────────────────────────────────────────────

SELECT COUNT(*) AS expected_zero_notifications FROM notifications;
SELECT COUNT(*) AS expected_zero_device_tokens FROM device_tokens;
SELECT COUNT(*) AS expected_zero_preferences FROM notification_preferences;
SELECT COUNT(*) AS expected_zero_dead_letter FROM notification_dead_letter;

SELECT tablename, COUNT(*) AS index_count
FROM pg_indexes
WHERE tablename IN ('notifications', 'device_tokens', 'notification_preferences', 'notification_dead_letter')
GROUP BY tablename;

SELECT relname AS table_name, relrowsecurity AS rls_enabled
FROM pg_class
WHERE relname IN ('notifications', 'device_tokens', 'notification_preferences', 'notification_dead_letter');
