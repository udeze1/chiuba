-- Founder-approved policy (2026-11-08): the 24-hour new-device cap (20,000 NGN cumulative, first 24 hours after a REPLACEMENT device activation) also covers Chiuba-to-Chiuba
-- transfers (transaction_type 'transfer'), so a taken-over account cannot park money in another Chiuba (mule) account. Group contributions ('contribution'), payouts, deposits and
-- Emergency Fund repayments are deliberately NOT covered: a customer who changed phone must still meet their group commitments.
-- Only the list of covered types changes (in the trigger's WHEN clause and in the SUM inside the function). Cap, window, lock and duplicate-request handling are unchanged from
-- 20261004140000_new_device_cap_atomic.sql. Mirrors NEW_DEVICE_CAPPED_TRANSACTION_TYPES in backend/src/lib/deviceBinding.ts.
-- ROLLBACK: supabase/proposed/20261108120000_new_device_cap_internal_transfers.down.sql restores the four-type version.
BEGIN;

CREATE OR REPLACE FUNCTION public.enforce_new_device_outflow_cap()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  c_cap       CONSTANT numeric := 20000;
  v_activated timestamptz;
  v_used      numeric;
BEGIN
  IF NEW.idempotency_key IS NOT NULL
     AND EXISTS (SELECT 1 FROM public.transactions WHERE idempotency_key = NEW.idempotency_key) THEN
    RETURN NEW;
  END IF;

  SELECT activated_at INTO v_activated
    FROM public.devices
   WHERE user_id = NEW.initiated_by
     AND is_bound
     AND activation_kind = 'replacement'
     AND activated_at > now() - interval '24 hours';

  IF v_activated IS NULL THEN
    RETURN NEW;
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('new_device_outflow_cap:' || NEW.initiated_by::text, 0));

  IF NEW.idempotency_key IS NOT NULL
     AND EXISTS (SELECT 1 FROM public.transactions WHERE idempotency_key = NEW.idempotency_key) THEN
    RETURN NEW;
  END IF;

  SELECT COALESCE(SUM(total_amount), 0) INTO v_used
    FROM public.transactions
   WHERE initiated_by = NEW.initiated_by
     AND transaction_type IN ('withdrawal', 'airtime', 'data', 'bill', 'transfer')
     AND status::text IN ('pending', 'success')
     AND created_at >= v_activated;

  IF v_used + NEW.total_amount > c_cap THEN
    RAISE EXCEPTION 'NEW_DEVICE_CAP_EXCEEDED'
      USING ERRCODE = 'P0001',
            DETAIL  = format('used=%s requested=%s cap=%s', v_used, NEW.total_amount, c_cap);
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS transactions_new_device_outflow_cap ON public.transactions;
CREATE TRIGGER transactions_new_device_outflow_cap
  BEFORE INSERT ON public.transactions
  FOR EACH ROW
  WHEN (
    NEW.transaction_type IN ('withdrawal', 'airtime', 'data', 'bill', 'transfer')
    AND NEW.status::text IN ('pending', 'success')
    AND NEW.initiated_by IS NOT NULL
  )
  EXECUTE FUNCTION public.enforce_new_device_outflow_cap();

COMMIT;
