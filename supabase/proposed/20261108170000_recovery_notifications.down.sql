-- Rollback of 20261108170000_recovery_notifications.sql (delivery records are dropped with the table; no case or financial data is involved).
BEGIN;
DROP FUNCTION IF EXISTS public.record_recovery_notification_result(uuid, text, text, boolean, text);
DROP FUNCTION IF EXISTS public.claim_recovery_notification(text, uuid, text, text, text);
DROP TABLE IF EXISTS public.recovery_notifications;
COMMIT;
