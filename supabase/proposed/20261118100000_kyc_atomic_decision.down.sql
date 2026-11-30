-- ROLLBACK of 20261118100000_kyc_atomic_decision (OW-69): drops the function and the unique index. The five additive kyc_actions columns are dropped only when no audit row uses them (audit evidence is never destroyed).
BEGIN;
SET LOCAL lock_timeout = '5s';
DROP FUNCTION IF EXISTS public.apply_kyc_decision(uuid, text, integer, uuid, uuid, text, text);
DROP INDEX IF EXISTS public.kyc_actions_idempotency_key_uniq;
DO $d$ BEGIN
  IF EXISTS (SELECT 1 FROM public.kyc_actions WHERE idempotency_key IS NOT NULL OR tier_before IS NOT NULL OR tier_after IS NOT NULL OR status_before IS NOT NULL OR status_after IS NOT NULL) THEN
    RAISE NOTICE 'kyc_actions holds decisions written by apply_kyc_decision: the additive columns are kept';
  ELSE
    ALTER TABLE public.kyc_actions DROP COLUMN IF EXISTS idempotency_key, DROP COLUMN IF EXISTS tier_before, DROP COLUMN IF EXISTS tier_after, DROP COLUMN IF EXISTS status_before, DROP COLUMN IF EXISTS status_after;
  END IF;
END $d$;
COMMIT;
