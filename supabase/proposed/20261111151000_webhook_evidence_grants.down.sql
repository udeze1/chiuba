-- Rollback: restores the platform default (full privileges to service_role). The append-only triggers remain the real protection.
BEGIN;
GRANT UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON public.provider_webhook_events, public.provider_webhook_event_outcomes TO service_role;
COMMIT;
