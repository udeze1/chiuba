-- Atomic enforcement of the CBN new-device cap (₦20,000 cumulative external
-- outflow in the first 24h after a REPLACEMENT device activation).
--
-- Why: enforceRules() (rules.ts Rule 1.1) checks the cap, but a route then does
-- more work (name enquiry, fee lookup, ...) before it inserts the pending
-- transaction row. N concurrent requests can all pass the check before any row
-- exists and together exceed the cap. The pending row IS the reservation (it
-- already counts toward the cap), so the check must happen atomically with that
-- insert. This trigger does exactly that: per-user advisory lock, re-sum the
-- window, reject if the new row would push it over.
--
-- enforceRules() stays as the friendly early rejection; this is the guarantee.
-- Constants (20000, 24 hours, the four types, pending+success) mirror
-- deviceBinding.ts; tests/security/new-device-cap-atomic.test.ts pins them.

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
  -- A retry/duplicate of a request that already has a row: do not judge it
  -- against the cap — the idempotency_key UNIQUE constraint answers it (the
  -- caller turns that into a graceful "already processed" replay).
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
    RETURN NEW;   -- first binding, same device, or window over: no cap
  END IF;

  -- Serialise this user's capped inserts. Held until the inserting statement's
  -- transaction commits, so the next one sees this row.
  PERFORM pg_advisory_xact_lock(hashtextextended('new_device_outflow_cap:' || NEW.initiated_by::text, 0));

  -- Same duplicate check again: an identical concurrent request may have
  -- committed while we waited for the lock.
  IF NEW.idempotency_key IS NOT NULL
     AND EXISTS (SELECT 1 FROM public.transactions WHERE idempotency_key = NEW.idempotency_key) THEN
    RETURN NEW;
  END IF;

  SELECT COALESCE(SUM(total_amount), 0) INTO v_used
    FROM public.transactions
   WHERE initiated_by = NEW.initiated_by
     AND transaction_type IN ('withdrawal', 'airtime', 'data', 'bill')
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
    NEW.transaction_type IN ('withdrawal', 'airtime', 'data', 'bill')
    AND NEW.status::text IN ('pending', 'success')
    AND NEW.initiated_by IS NOT NULL
  )
  EXECUTE FUNCTION public.enforce_new_device_outflow_cap();

COMMIT;
