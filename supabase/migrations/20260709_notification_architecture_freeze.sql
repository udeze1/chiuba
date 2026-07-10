-- ═══════════════════════════════════════════════════════════════════════════════
-- CHiUBA — Notification & Relationship Platform
-- Migration: 20260710_notification_architecture_freeze.sql
--
-- Implements Section 3 (Notification Infrastructure) and Section 13 (Architecture
-- Freeze) of the Notification & Relationship Platform v1.1 specification.
--
-- Reviewed against three checks before approval: (1) does `notifications` stay
-- a complete decision record on its own, (2) are every FK target and cascade
-- rule verified against live precedent, (3) is every index tied to a concrete
-- query pattern. All three found real issues, fixed inline below (see "Review
-- fix" / "FK fix" comments) — this file reflects the corrected version.
--
-- Pre-migration facts verified directly against production before drafting this:
--   - notifications, notification_preferences, notification_dead_letter, and
--     device_tokens all have ZERO rows (Milestone 2 dispatch code was never built,
--     so nothing has ever written to these tables). This is a schema-only change —
--     there is no data to preserve or backfill.
--   - No triggers exist on any of these four tables.
--   - No functional backend code reads/writes the columns being removed or
--     restructured — only backend/src/lib/notificationTypes.ts (a types-only file,
--     not wired to any route) and a single code comment in eventProcessor.ts
--     reference the old shape. Both are updated in the same PR as this migration,
--     not by this migration itself.
--
-- What this migration does NOT touch: the Canonical Event Registry (no code
-- table represents it — it lives in the spec document only), device_tokens,
-- notification_dead_letter, the notification_channel_type /
-- notification_category_type / notification_priority_type enums (all reused
-- as-is, per the Freeze's explicit "channel values reuse the existing enum"
-- decision).
-- ═══════════════════════════════════════════════════════════════════════════════

BEGIN;

-- ── 1. NEW ENUMS ─────────────────────────────────────────────────────────────
-- Existing notification_status_type (queued|sent|delivered|opened|clicked|failed|
-- dead_letter) conflated decision-level and delivery-level state in one enum.
-- The Freeze splits these into two enums matching the two lifecycles (Section 8).

DO $$ BEGIN
  CREATE TYPE notification_decision_status_type AS ENUM (
    'generated',    -- decision row written, not yet handed to a channel
    'queued',        -- handed to the Realtime lane or cron sweep
    'dispatched',    -- at least one delivery attempt has been sent
    'completed',     -- resolved per the tier's delivery-confirmation rule (Section 9)
    'dead_letter'    -- every channel/retry exhausted; see notification_dead_letter
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE notification_delivery_status_type AS ENUM (
    'queued', 'sent', 'delivered', 'opened', 'clicked', 'failed'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE notification_channel_role_type AS ENUM (
    'primary', 'secondary', 'escalation'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Structured suppression reasons only — Section 3 explicitly rules out free text.
-- Matches the "Should We Generate?" gate (Section 8): only an exact duplicate,
-- a Preference Gate veto, a LOW-tier frequency-cap drop, or an Internal-only
-- event result in a true suppression (everything else in that gate defers,
-- it doesn't suppress — see Section 8's clarifying note).
DO $$ BEGIN
  CREATE TYPE suppression_reason_type AS ENUM (
    'redundant_no_new_information',
    'duplicate_within_dedup_window',
    'preference_disabled',
    'frequency_cap_reached',
    'internal_event_no_user_consequence'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- ── 2. ALTER notifications — decision-level fields only ────────────────────
-- Per-channel fields (channel, attempt_count, sent_at, delivered_at, opened_at,
-- failed_reason) move to the new notification_deliveries table below. This is
-- the direct fix for Architecture Review Finding #1: the old single-channel
-- column couldn't represent Primary → Secondary → Escalation (Section 8).
--
-- Review fix (Check 1): the parent must stay a complete decision record on its
-- own, not just a pointer to notification_deliveries — added updated_at so the
-- parent can answer "when did this decision last change state" without a join.
--
-- Review fix (Check 3): idx_notifications_queued's WHERE clause hardcodes a
-- cast to notification_status_type, the enum step 6 drops below. Left in place,
-- that DROP TYPE would fail. Dropped here, before the column's type changes,
-- and recreated after against the new enum.

DROP INDEX IF EXISTS idx_notifications_queued;

ALTER TABLE notifications
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

ALTER TABLE notifications
  ALTER COLUMN status DROP DEFAULT;

ALTER TABLE notifications
  ALTER COLUMN status TYPE notification_decision_status_type
  USING (
    CASE status::text
      WHEN 'queued'      THEN 'queued'
      WHEN 'sent'        THEN 'dispatched'
      WHEN 'delivered'   THEN 'completed'
      WHEN 'opened'      THEN 'completed'
      WHEN 'clicked'     THEN 'completed'
      WHEN 'failed'      THEN 'generated'   -- unreachable: table is empty, USING clause required for the ALTER regardless
      WHEN 'dead_letter' THEN 'dead_letter'
      ELSE 'generated'
    END
  )::notification_decision_status_type;

ALTER TABLE notifications
  ALTER COLUMN status SET DEFAULT 'generated';

CREATE INDEX IF NOT EXISTS idx_notifications_queued
  ON notifications (created_at)
  WHERE status = 'queued'::notification_decision_status_type;

ALTER TABLE notifications DROP COLUMN IF EXISTS channel;
ALTER TABLE notifications DROP COLUMN IF EXISTS attempt_count;
ALTER TABLE notifications DROP COLUMN IF EXISTS sent_at;
ALTER TABLE notifications DROP COLUMN IF EXISTS delivered_at;
ALTER TABLE notifications DROP COLUMN IF EXISTS opened_at;
ALTER TABLE notifications DROP COLUMN IF EXISTS failed_reason;

-- dedup_key: no change. The live notifications_dedup_key_unique index (full,
-- unconditional UNIQUE) already matches the Freeze's dedup contract exactly —
-- see Section 3, "Deduplication Contract". The derivation algorithm
-- (hash(user_id, events.id, template_id)) is an application-layer contract,
-- not a schema change.

-- ── 3. NEW notification_deliveries — one row per channel attempt ───────────
-- Fixes Finding #1. A notification can have many deliveries; retries and
-- channel escalation each add a new row here, never mutate the parent or a
-- prior attempt (Section 2's third architectural commitment: append-only).

-- FK note (Check 2): notification_id intentionally has no ON DELETE clause
-- (defaults to NO ACTION) — matches the live precedent already set by
-- notification_dead_letter → notifications, which also uses NO ACTION. A
-- notification decision should never actually be deleted (append-only,
-- Section 2); NO ACTION makes an accidental attempt fail loudly instead of
-- silently cascading away delivery history.
CREATE TABLE IF NOT EXISTS notification_deliveries (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  notification_id  UUID NOT NULL REFERENCES notifications(id),
  channel          notification_channel_type NOT NULL,
  channel_role     notification_channel_role_type NOT NULL,
  attempt_number   INTEGER NOT NULL DEFAULT 1,
  status           notification_delivery_status_type NOT NULL DEFAULT 'queued',
  sent_at          TIMESTAMPTZ,
  delivered_at     TIMESTAMPTZ,
  opened_at        TIMESTAMPTZ,
  failed_reason    TEXT,
  next_retry_at    TIMESTAMPTZ,   -- drives re-queueing; a retry is never a blocking in-process wait
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

DO $$ BEGIN
  ALTER TABLE notification_deliveries ADD CONSTRAINT valid_attempt_number CHECK (attempt_number >= 1);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Defense in depth: the same channel attempt should never be double-inserted.
DO $$ BEGIN
  ALTER TABLE notification_deliveries
    ADD CONSTRAINT notification_deliveries_unique_attempt
    UNIQUE (notification_id, channel, attempt_number);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE INDEX IF NOT EXISTS idx_deliveries_notification
  ON notification_deliveries (notification_id);

-- Retry sweep's primary read path (cron lane, Section 3).
CREATE INDEX IF NOT EXISTS idx_deliveries_retry_due
  ON notification_deliveries (next_retry_at)
  WHERE next_retry_at IS NOT NULL AND status = 'failed';

-- Review fix (Check 3): a plain index on status alone was dropped — it didn't
-- serve any concrete query pattern from the spec; idx_deliveries_retry_due
-- above already covers the one real hot-path (failed + due for retry) more
-- precisely. An unindexed status column is fine for occasional ad hoc queries
-- at this table's realistic scale.

ALTER TABLE notification_deliveries ENABLE ROW LEVEL SECURITY;

DO $$ BEGIN
  CREATE POLICY deliveries_user_read_own ON notification_deliveries FOR SELECT
    USING (EXISTS (
      SELECT 1 FROM notifications n
      WHERE n.id = notification_deliveries.notification_id AND n.user_id = auth.uid()
    ));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE POLICY deliveries_insert_service_only ON notification_deliveries FOR INSERT WITH CHECK (auth.role() = 'service_role'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE POLICY deliveries_update_service_only ON notification_deliveries FOR UPDATE USING (auth.role() = 'service_role'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE POLICY deliveries_no_delete ON notification_deliveries FOR DELETE USING (false); EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- ── 4. RESTRUCTURE notification_preferences — normalized, not fixed columns ─
-- Fixes Finding #3. Table verified empty (0 rows) above, so a clean drop and
-- recreate is used rather than a multi-step ALTER — the safe, low-complexity
-- choice specifically because there is no data to lose. If this table ever
-- held real user preferences, this section would need to be a backfill
-- migration instead; it does not today.

DROP TABLE IF EXISTS notification_preferences;

-- FK fix (Check 2): verified against the live database — every existing
-- user-owned notification table (notifications, device_tokens, and this table
-- as it stood before this migration) references auth.users(id) ON DELETE
-- CASCADE, not profiles(id). Matching that exactly, not inventing a new target.
CREATE TABLE notification_preferences (
  user_id     UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  category    notification_category_type NOT NULL,
  channel     notification_channel_type NOT NULL,
  enabled     BOOLEAN NOT NULL DEFAULT TRUE,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, category, channel)
);
-- Row absence = tier default applies (push/sms on, email/whatsapp off) —
-- deliberately sparse; users only get a row when they override a default.

ALTER TABLE notification_preferences ENABLE ROW LEVEL SECURITY;

DO $$ BEGIN CREATE POLICY preferences_user_read_own ON notification_preferences FOR SELECT USING (auth.uid() = user_id); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE POLICY preferences_user_write_own ON notification_preferences FOR INSERT WITH CHECK (auth.uid() = user_id); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE POLICY preferences_user_update_own ON notification_preferences FOR UPDATE USING (auth.uid() = user_id); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE POLICY preferences_no_delete ON notification_preferences FOR DELETE USING (false); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
-- Note: unlike notifications/deliveries, preferences are user-writable directly
-- (the user IS the authority on their own settings), matching the original
-- Milestone 1 design intent for this table — service_role is not required for
-- writes here the way it is for system-generated tables.

-- ── 5. NEW notification_suppressions — decisions NOT to generate ───────────
-- Fixes Finding #4. Kept fully separate from `notifications` (Section 8): a
-- suppressed decision has no rendered content and needs no dedup_key, so it
-- doesn't belong in a table whose contract is "real, sent content only".

-- FK note (Check 2): user_id → auth.users ON DELETE CASCADE, matching the
-- same live precedent as notification_preferences above. event_id → events
-- has no ON DELETE clause (defaults to NO ACTION), matching the existing
-- live notifications_event_id_fkey precedent exactly.
CREATE TABLE IF NOT EXISTS notification_suppressions (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id             UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  event_id            UUID REFERENCES events(id),
  event_type          TEXT NOT NULL,
  would_be_priority   notification_priority_type,
  would_be_category   notification_category_type,
  reason              suppression_reason_type NOT NULL,
  checked_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_suppressions_user
  ON notification_suppressions (user_id, checked_at DESC);

-- Review fix (Check 3): a plain index on reason alone was dropped — Section 10's
-- suppression-rate metric is a periodic batch rollup (matching the existing
-- runDailyAnalytics pattern), not a hot read path; a sequential scan for an
-- occasional GROUP BY at this table's realistic scale doesn't need a dedicated
-- index, and one keyed on reason alone wouldn't serve a time-bounded analytics
-- query well anyway.

ALTER TABLE notification_suppressions ENABLE ROW LEVEL SECURITY;

DO $$ BEGIN CREATE POLICY suppressions_user_read_own ON notification_suppressions FOR SELECT USING (auth.uid() = user_id); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE POLICY suppressions_insert_service_only ON notification_suppressions FOR INSERT WITH CHECK (auth.role() = 'service_role'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE POLICY suppressions_no_update ON notification_suppressions FOR UPDATE USING (false); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE POLICY suppressions_no_delete ON notification_suppressions FOR DELETE USING (false); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
-- No update policy needed beyond the explicit deny: a suppression record is a
-- one-shot fact ("we checked, and chose not to generate"), never revised.

-- ── 6. DROP the now-unused old enum ─────────────────────────────────────────
-- notification_status_type conflated decision- and delivery-level state; both
-- notifications.status and notification_deliveries.status now use their own
-- dedicated types (step 1 above). Nothing references the old type after step 2.

DROP TYPE IF EXISTS notification_status_type;

COMMIT;

-- ── 7. SMOKE TEST ────────────────────────────────────────────────────────────
-- Run manually after applying, before moving on to Milestone 2 code.

SELECT column_name, data_type FROM information_schema.columns
WHERE table_name = 'notifications' ORDER BY ordinal_position;

SELECT column_name, data_type FROM information_schema.columns
WHERE table_name = 'notification_deliveries' ORDER BY ordinal_position;

SELECT column_name, data_type FROM information_schema.columns
WHERE table_name = 'notification_preferences' ORDER BY ordinal_position;

SELECT column_name, data_type FROM information_schema.columns
WHERE table_name = 'notification_suppressions' ORDER BY ordinal_position;

SELECT tablename, COUNT(*) AS index_count
FROM pg_indexes
WHERE tablename IN ('notifications', 'notification_deliveries', 'notification_preferences', 'notification_suppressions')
GROUP BY tablename;

SELECT relname AS table_name, relrowsecurity AS rls_enabled
FROM pg_class
WHERE relname IN ('notification_deliveries', 'notification_preferences', 'notification_suppressions');

-- FK/cascade verification (Check 2) — confirm every target and delete rule matches this file's comments.
SELECT conname, conrelid::regclass AS table_name, confrelid::regclass AS references_table, confdeltype
FROM pg_constraint
WHERE contype = 'f'
  AND conrelid::regclass::text IN ('notifications', 'notification_deliveries', 'notification_preferences', 'notification_suppressions');

SELECT COUNT(*) AS expected_zero FROM notifications;
SELECT COUNT(*) AS expected_zero FROM notification_deliveries;
SELECT COUNT(*) AS expected_zero FROM notification_preferences;
SELECT COUNT(*) AS expected_zero FROM notification_suppressions;
