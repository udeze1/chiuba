-- ROLLBACK of 20261202100000_identity_event_once: removes the partial unique index. No row is changed.
BEGIN;
DROP INDEX IF EXISTS public.events_identity_once_per_user;
COMMIT;
