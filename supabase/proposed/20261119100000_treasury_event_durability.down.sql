-- ROLLBACK of 20261119100000_treasury_event_durability: removes the two functions and the outbox table. Events already recorded stay (ordinary rows); any intent still pending is lost, so drain it (run the recovery job) first.
BEGIN;
SET LOCAL lock_timeout = '5s';
DROP FUNCTION IF EXISTS public.treasury_event_gaps(timestamptz);
DROP FUNCTION IF EXISTS public.apply_treasury_event(text, bigint, uuid, text, uuid);
DROP TABLE IF EXISTS public.treasury_event_outbox;
COMMIT;
