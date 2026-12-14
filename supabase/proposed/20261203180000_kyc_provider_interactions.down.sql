-- ROLLBACK for 20261203180000_kyc_provider_interactions.sql.
-- REFUSES to run while ANY row exists (rows are legal evidence once real; dropping the table would destroy it). With zero rows it removes the table, its triggers and the retention label row.
-- provider_interactions (payment evidence) is never touched.
BEGIN;
SET LOCAL lock_timeout = '5s';
DO $g$ BEGIN
  IF to_regclass('public.kyc_provider_interactions') IS NOT NULL AND EXISTS (SELECT 1 FROM public.kyc_provider_interactions) THEN
    RAISE EXCEPTION 'kyc_provider_interactions holds rows; they are kept as evidence. A rollback after real rows exist needs a separate founder decision.';
  END IF;
END $g$;
DROP TRIGGER IF EXISTS trg_kyc_provider_interactions_no_truncate ON public.kyc_provider_interactions;
DROP TRIGGER IF EXISTS trg_kyc_provider_interactions_append_only ON public.kyc_provider_interactions;
DROP TABLE IF EXISTS public.kyc_provider_interactions;
DELETE FROM public.data_retention_policies WHERE data_type = 'kyc_provider_interactions' AND retention_period_days IS NULL AND minimum_retention_days IS NULL;
COMMIT;
