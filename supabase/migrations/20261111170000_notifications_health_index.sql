-- R-3 follow-up: a supporting index for the money-notification health check, which now reads the whole 48-hour window of high/critical notifications in deterministic keyset
-- pages ordered by (created_at, id). Partial: only high and critical notifications are indexed, which is exactly what the check reads. Additive: no table, row, balance or ledger entry
-- is changed; it only speeds reads. Rollback: DROP INDEX.
BEGIN;
CREATE INDEX IF NOT EXISTS idx_notifications_high_created_id ON public.notifications (created_at, id) WHERE priority IN ('high', 'critical');
COMMIT;
