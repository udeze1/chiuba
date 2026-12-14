-- Rollback of 20261105100000_intelligence_activation_evaluations.sql. Safe: nothing else depends on this table (the writer is fail-soft and behind a default-OFF switch).
-- The immutability triggers are ALWAYS-mode and also guard TRUNCATE/DELETE, so the table is dropped (not emptied). The activation log it references is untouched.
BEGIN;
SET LOCAL lock_timeout = '5s';
DROP TABLE IF EXISTS public.intelligence_activation_evaluations;
COMMIT;
