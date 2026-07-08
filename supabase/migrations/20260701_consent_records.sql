-- Migration: consent_records (baseline)
-- Recovers the original CREATE TABLE for consent_records, which was never
-- captured as a migration file — the table was created directly via the
-- Supabase SQL Editor before this repo's migration history began tracking
-- it (same root cause as the other manually-applied migrations recovered
-- in RECOVERY_STATUS.md). This file is reconstructed, not original; see
-- RECOVERY_STATUS.md for how each column/constraint was derived.
--
-- This is applied to production via `migration repair --status applied`
-- only (never executed against the live database) — the table already
-- exists there in its upgraded (v2) form. It exists so that a fresh
-- shadow-database replay (`supabase db pull --linked`) has a
-- consent_records table to run 20260702_consent_records_v2.sql against.

-- No FK on user_id: schema.ts records `Relationships: []` for this table,
-- meaning production has no foreign key constraint here (verified, not
-- assumed — an earlier draft of this file incorrectly copied the
-- `REFERENCES auth.users(id)` convention from a different table without
-- checking this one first).
CREATE TABLE consent_records (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      UUID NOT NULL,
  consent_type TEXT NOT NULL,
  granted      BOOLEAN NOT NULL DEFAULT FALSE,
  source       TEXT,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
