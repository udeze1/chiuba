-- Rollback of 20261201100000_remove_member_atomic. Drops only the function; no row is touched. The application falls back to its previous two-write path when the function is absent.
BEGIN;
DROP FUNCTION IF EXISTS public.remove_member_atomic(uuid, uuid, text);
COMMIT;
