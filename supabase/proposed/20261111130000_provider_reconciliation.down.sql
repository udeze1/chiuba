-- Rollback of 20261111130000_provider_reconciliation.sql. Drops the matching function. The two statement tables are KEPT when they hold rows (they are evidence the provider delivered; dropping them would
-- destroy it); they are dropped only when empty. Findings already written into reconciliation_mismatches are untouched (they are the operators' queue).
BEGIN;
DROP FUNCTION IF EXISTS public.reconcile_provider_statement(uuid, interval);
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.provider_statement_lines) AND NOT EXISTS (SELECT 1 FROM public.provider_statement_batches) THEN
    DROP TABLE IF EXISTS public.provider_statement_lines;
    DROP TABLE IF EXISTS public.provider_statement_batches;
  ELSE
    RAISE NOTICE 'provider statement tables hold evidence and were kept';
  END IF;
END $$;
COMMIT;
