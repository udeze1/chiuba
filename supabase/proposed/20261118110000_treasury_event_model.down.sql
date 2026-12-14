-- ROLLBACK of 20261118110000_treasury_event_model (OW-70 phase 1). Events are evidence: the additive columns are dropped only when no event uses them; the constraints, indexes, triggers and functions are always removed.
BEGIN;
SET LOCAL lock_timeout = '5s';
DROP TRIGGER IF EXISTS trg_liquidity_events_guard_ins ON public.liquidity_events;
DROP TRIGGER IF EXISTS trg_liquidity_events_append_only ON public.liquidity_events;
DROP FUNCTION IF EXISTS public.guard_liquidity_event_rows();
DROP FUNCTION IF EXISTS public.record_treasury_event(text, text, numeric, uuid, text, text, text, timestamptz, uuid, uuid, text, text);
DROP FUNCTION IF EXISTS public.treasury_float_derived(text, timestamptz, text);
DROP FUNCTION IF EXISTS public.liquidity_event_sign(text);
-- liquidity_events_once_per_reference is deliberately NOT dropped: where OW-90 (20261119100000) is installed that index is OW-90s own duplicate protection (file 8 only skips it with IF NOT EXISTS). Its owner removes it.
DROP INDEX IF EXISTS public.liquidity_events_idempotency_key_uniq, public.liquidity_events_one_opening_per_account, public.liquidity_events_one_reversal, public.liquidity_events_once_per_provider_reference;
ALTER TABLE public.liquidity_events DROP CONSTRAINT IF EXISTS liquidity_events_amount_positive, DROP CONSTRAINT IF EXISTS liquidity_events_currency_ngn, DROP CONSTRAINT IF EXISTS liquidity_events_known_type, DROP CONSTRAINT IF EXISTS liquidity_events_evidenced_types;
DO $d$ BEGIN
  IF EXISTS (SELECT 1 FROM public.liquidity_events WHERE provider IS NOT NULL OR provider_reference IS NOT NULL OR effective_at IS NOT NULL OR reverses_event_id IS NOT NULL OR authorised_by IS NOT NULL OR evidence_reference IS NOT NULL OR idempotency_key IS NOT NULL) THEN
    RAISE NOTICE 'liquidity_events holds events written with the new columns: the columns are kept (evidence is never destroyed)';
  ELSE
    ALTER TABLE public.liquidity_events DROP COLUMN IF EXISTS currency, DROP COLUMN IF EXISTS provider, DROP COLUMN IF EXISTS provider_reference, DROP COLUMN IF EXISTS effective_at, DROP COLUMN IF EXISTS reverses_event_id, DROP COLUMN IF EXISTS authorised_by, DROP COLUMN IF EXISTS evidence_reference, DROP COLUMN IF EXISTS idempotency_key;
  END IF;
END $d$;
COMMIT;
