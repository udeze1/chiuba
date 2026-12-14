-- Rollback for D-MF-08 (provider webhook evidence). This DROPS the evidence tables, so it is only for a database where they are empty or disposable.
-- On a database that holds real evidence the tables must NOT be dropped: disable the backend recording instead (it fails open) and keep the rows.
BEGIN;
DROP TABLE IF EXISTS public.provider_webhook_event_outcomes;
DROP TABLE IF EXISTS public.provider_webhook_events;
DROP FUNCTION IF EXISTS public.refuse_webhook_evidence_change();
COMMIT;
