-- Rollback of 20261109140000_attempt_guard_reserve.sql: removes the atomic reserve function. The backend then falls back to its own in-process reserve (single instance only) and logs it;
-- revert the code change in backend/src/lib/attemptGuard.ts at the same time to restore the previous (racy) check-then-count behaviour. Counter data is not touched.
BEGIN;
DROP FUNCTION IF EXISTS public.attempt_guard_reserve(text, integer, integer, text, integer, integer);
COMMIT;
