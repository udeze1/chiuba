-- Notification Inbox — production wiring.
--
-- notifications/notification_deliveries/device_tokens/notification_preferences
-- confirmed live (untracked baseline, same class as several other tables in
-- this repo) via direct schema query before writing this migration. No "read"
-- concept exists anywhere: notifications.status is a decision-lifecycle field
-- (generated/queued/dispatched/completed/dead_letter), not a read receipt;
-- notification_deliveries.opened_at exists but only in_app-primary
-- notifications (priority normal/low) ever get an in_app delivery row at all
-- — critical/high tier notifications (push primary, sms/whatsapp escalation,
-- per PRIORITY_TIER_DEFAULTS) never do. A per-delivery-channel read marker
-- can't represent "has the user seen this notification" uniformly across
-- every priority tier. Adding read_at directly on notifications instead —
-- one flag per notification, independent of which channels happened to
-- deliver it, matching the user's own mental model ("I've seen this").

ALTER TABLE notifications ADD COLUMN IF NOT EXISTS read_at timestamptz NULL;

CREATE INDEX IF NOT EXISTS idx_notifications_user_unread
  ON notifications (user_id, created_at DESC)
  WHERE read_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_notifications_user_created
  ON notifications (user_id, created_at DESC);
