-- Rollback for the R-3 health-check index. Drops the index only; no data is touched.
BEGIN;
DROP INDEX IF EXISTS public.idx_notifications_high_created_id;
COMMIT;
