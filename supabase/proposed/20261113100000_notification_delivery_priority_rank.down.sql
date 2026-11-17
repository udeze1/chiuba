-- Rollback for the PROPOSED notification priority-rank change (never applied). Turn the application flag off first; nothing reads the column when the flag is off.
DROP INDEX CONCURRENTLY IF EXISTS public.notification_deliveries_queued_priority_idx;
DROP INDEX CONCURRENTLY IF EXISTS public.notification_deliveries_queued_age_idx;
ALTER TABLE public.notification_deliveries DROP CONSTRAINT IF EXISTS notification_deliveries_priority_rank_chk;
ALTER TABLE public.notification_deliveries DROP COLUMN IF EXISTS priority_rank;
