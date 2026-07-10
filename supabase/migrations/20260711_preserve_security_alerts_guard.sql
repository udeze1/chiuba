-- ═══════════════════════════════════════════════════════════════════════════════
-- CHiUBA — Notification & Relationship Platform
-- Migration: 20260711_preserve_security_alerts_guard.sql
--
-- Fixes a real gap found while building the Decision Engine: Milestone 1's
-- original notification_preferences (fixed boolean columns) had a CHECK
-- constraint — security_alerts_cannot_be_fully_disabled — enforcing Section
-- 8's Preference Gate rule: Security Alerts can be channel-adjusted (push-only
-- vs. push+SMS) but never fully silenced. The Architecture Freeze migration
-- (20260709) restructured this table to one row per (user, category,
-- channel), and a plain per-row CHECK can no longer express "at least one of
-- push/sms stays enabled" — that's a cross-row invariant now, which Postgres
-- CHECK constraints can't do. This was a silent regression, not a decision —
-- caught here, before the Decision Engine started relying on this guard
-- existing at the DB layer.
--
-- Enforced instead via a trigger: an attempt to explicitly disable one of
-- push/sms for security_alerts is blocked if the other is *also* explicitly
-- disabled. Absence of a row still means "enabled" (the sparse-override
-- default from Section 3) — the trigger only cares about explicit false rows,
-- consistent with that model.
-- ═══════════════════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION enforce_security_alerts_not_fully_disabled()
RETURNS TRIGGER AS $$
DECLARE
  other_channel notification_channel_type;
  other_enabled boolean;
BEGIN
  IF NEW.category != 'security_alerts' OR NEW.enabled != false THEN
    RETURN NEW;
  END IF;

  IF NEW.channel NOT IN ('push', 'sms') THEN
    RETURN NEW;
  END IF;

  other_channel := CASE WHEN NEW.channel = 'push' THEN 'sms' ELSE 'push' END;

  SELECT enabled INTO other_enabled
  FROM notification_preferences
  WHERE user_id = NEW.user_id AND category = 'security_alerts' AND channel = other_channel;

  -- No row for the other channel means it's still on the enabled-by-default
  -- path (Section 3's sparse-override model) — safe to allow.
  IF other_enabled IS NOT NULL AND other_enabled = false THEN
    RAISE EXCEPTION 'Security Alerts cannot be fully disabled — at least one of push or sms must stay enabled (Section 8, Preference Gate)'
      USING ERRCODE = '23514'; -- check_violation
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_security_alerts_guard ON notification_preferences;
CREATE TRIGGER trg_security_alerts_guard
  BEFORE INSERT OR UPDATE ON notification_preferences
  FOR EACH ROW
  EXECUTE FUNCTION enforce_security_alerts_not_fully_disabled();
