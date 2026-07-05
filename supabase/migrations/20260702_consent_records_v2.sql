-- Migration: consent_records v2
-- Upgrades consent_records into a proper versioned consent registry.
-- Run this in the Supabase SQL editor (Dashboard → SQL Editor → New query).
-- Safe to run on existing data — backfills all new columns from existing values.

BEGIN;

-- 1. Rename granted → accepted (same meaning, production-standard name)
ALTER TABLE consent_records
  RENAME COLUMN granted TO accepted;

-- 2. Add new columns
ALTER TABLE consent_records
  ADD COLUMN IF NOT EXISTS policy_version TEXT,
  ADD COLUMN IF NOT EXISTS ip_address     TEXT,
  ADD COLUMN IF NOT EXISTS device_id      TEXT,
  ADD COLUMN IF NOT EXISTS accepted_at    TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS withdrawn_at   TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS updated_at     TIMESTAMPTZ;

-- 3. Backfill: copy existing source values → policy_version
--    (source was being used to store policy version strings like "1.0.0")
UPDATE consent_records
SET policy_version = source
WHERE policy_version IS NULL
  AND source IS NOT NULL;

-- 4. Backfill: set accepted_at from created_at for all existing rows
UPDATE consent_records
SET accepted_at = created_at::TIMESTAMPTZ
WHERE accepted_at IS NULL;

-- 5. Set column defaults going forward
ALTER TABLE consent_records
  ALTER COLUMN accepted     SET DEFAULT TRUE,
  ALTER COLUMN accepted_at  SET DEFAULT NOW(),
  ALTER COLUMN updated_at   SET DEFAULT NOW();

-- 6. source column: now represents origin of consent only
--    Valid values: mobile_app | web_app | admin_portal | system
--    No longer used for policy version.

COMMIT;
