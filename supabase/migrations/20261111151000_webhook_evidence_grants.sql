-- D-MF-08 follow-up: the hosted platform grants a new table's full privileges to service_role by default. The append-only triggers already refuse
-- UPDATE, DELETE and TRUNCATE for every role (verified on Chiuba-dev), so this changes no behaviour; it removes the privileges as well so there are two locks, not one.
BEGIN;
REVOKE UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON public.provider_webhook_events, public.provider_webhook_event_outcomes FROM service_role;
COMMIT;
