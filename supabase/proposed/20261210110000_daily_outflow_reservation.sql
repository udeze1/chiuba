-- PROPOSED, NOT APPLIED, NEVER EXECUTED (FG-30, founder-approved design request 10 December 2026, revised 11 December 2026): a DATABASE-LEVEL RESERVATION for the daily outflow limit.
-- WHY: the application checks the daily limit (lib/rules.ts getDailyOutflow, which counts pending, processing and success payments) and inserts the transaction in two separate steps with no lock, so two requests that read the history at the same
-- instant can both pass the same remaining budget. THE MECHANISM (smallest compatible, no new table): the pending transaction row IS the reservation. A BEFORE INSERT trigger takes a per-user advisory lock for the rest of the transaction, then recomputes today's counted
-- spending from the committed rows and refuses the insert if it would pass the customer's tier limit. A second request for the same customer waits at the lock until the first transaction commits or rolls back, then sees its row. Same pattern as the new-device cap trigger
-- (proposed 20261210100000). A second trigger (BEFORE UPDATE OF status) applies the same check when a payment moves from a state that is not counted (failed, reversed) back INTO pending or processing. A move into 'success' from an uncounted state (a late provider confirmation
-- after the payment was marked failed) is deliberately NOT refused: the money has already left and the records must say so; the amount counts from then on (FOUNDER DECISION, 11 December 2026, W26: a genuine provider confirmation takes precedence over the limit and opens no other door).
-- LOCK ORDER AND LIFETIME: the lock is transaction-scoped (pg_advisory_xact_lock): released at commit or rollback, never held across requests. Trigger names run alphabetically, so on INSERT and on UPDATE this lock (transactions_daily_outflow_limit*) is taken before the
-- new-device cap lock (transactions_new_device_outflow_cap*): the same order everywhere, with different keys, so the two cannot deadlock each other. The checks themselves only read (no row locks), so they cannot join a lock cycle with the ledger functions' account-row locks.
-- CONFIRMED OUTFLOW AFTER REVERSAL (founder decisions, 11 December 2026): the check also counts a payment that stays 'reversed' (Day-100 policy) but carries a flag proving a VERIFIED PROVIDER success (metadata.successAfterReversal.source 'webhook' or 'poller': the
-- Day-100 flag, or the older held-payment flag that a payment keeps after it is later closed as reversed; an operator-sourced or unknown-source flag is ambiguous and never counts), unless recorded as returned (metadata.outflowReturned; the original evidence is never edited).
-- It counts against WHEN THE MONEY LEFT: confirmedAt, else detectedAt (the verified confirmation's receipt), never the payment's creation time; invalid or unparseable times are ignored (the flag then does not count). The read is bounded by updated_at (never by creation: a payment created long ago can be confirmed today), a superset prefilter with a 10-minute margin; the exact time rule is applied to each row. Reads only: no status,
-- ledger movement or debit changes. The application counts the same rows (lib/confirmedOutflow.ts); parity tests compare them.
-- WHAT IT ENFORCES (mirrors lib/rules.ts; a test compares the constants): tier limits 50,000 / 200,000 / 5,000,000 (tier 2 and 3 as stored; any other or missing tier uses the Tier 1 limit, as the application does); counted states pending, processing, success; counted types
-- transfer, withdrawal, contribution, airtime, bill, data; the limit applies to payments of type transfer, withdrawal, airtime, data and bill (never contribution, deposit, payout, fee, reversal). THE DAY: backend/src/index.ts sets process.env.TZ = 'Africa/Lagos' before anything else, and getDailyOutflow
-- uses the process's local midnight, so the application's day starts at 00:00 Africa/Lagos (UTC+1, no daylight saving). This trigger uses the same boundary explicitly. An idempotent replay (an existing idempotency key, INSERT only) is never refused; the row being checked is excluded from its own sum.
-- REFUSAL: RAISE EXCEPTION 'DAILY_LIMIT_EXCEEDED' (SQLSTATE P0001, DETAIL used/requested/limit). lib/idempotency.ts and the outward-payment routes now translate it into a 403 daily-limit answer (local change, 11 December 2026). DO NOT APPLY BEFORE: a verified backup exists and the migration is rehearsed on an
-- authorised disposable baseline, including a two-connection concurrency test (the in-memory engine used by the local tests has one connection and cannot show two sessions waiting on each other).
-- Every object is marked 'fg30:v1'. Exact-object collision policy as FG-04: refuse only if one of the exact targets exists; never CREATE OR REPLACE. ROLLBACK: 20261210110000_daily_outflow_reservation.down.sql (marker- and definition-verified).
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $pre$
DECLARE v_missing text;
BEGIN
  SELECT string_agg(c, ', ') INTO v_missing FROM unnest(ARRAY['id', 'initiated_by', 'transaction_type', 'status', 'total_amount', 'created_at', 'idempotency_key', 'metadata']) AS c
   WHERE NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'transactions' AND column_name = c);
  IF v_missing IS NOT NULL THEN RAISE EXCEPTION 'FG-30 precheck: public.transactions is missing columns: %', v_missing; END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'kyc_profiles' AND column_name = 'kyc_tier')
     OR NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'kyc_profiles' AND column_name = 'user_id') THEN
    RAISE EXCEPTION 'FG-30 precheck: public.kyc_profiles(user_id, kyc_tier) is missing';
  END IF;
  IF to_regprocedure('public.enforce_daily_outflow_limit()') IS NOT NULL THEN RAISE EXCEPTION 'FG-30 precheck: function public.enforce_daily_outflow_limit() already exists'; END IF;
  IF EXISTS (SELECT 1 FROM pg_trigger t WHERE t.tgrelid = 'public.transactions'::regclass AND t.tgname = 'transactions_daily_outflow_limit' AND NOT t.tgisinternal) THEN RAISE EXCEPTION 'FG-30 precheck: trigger transactions_daily_outflow_limit already exists'; END IF;
  IF EXISTS (SELECT 1 FROM pg_trigger t WHERE t.tgrelid = 'public.transactions'::regclass AND t.tgname = 'transactions_daily_outflow_limit_update' AND NOT t.tgisinternal) THEN RAISE EXCEPTION 'FG-30 precheck: trigger transactions_daily_outflow_limit_update already exists'; END IF;
END
$pre$;

CREATE FUNCTION public.enforce_daily_outflow_limit() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $f$
DECLARE
  v_tier  int;
  v_limit numeric;
  v_start timestamptz;
  v_used  numeric;
  v_confirmed numeric;
  v_txt   text;
  v_ts    timestamptz;
  v_at    timestamptz;
  r       record;
BEGIN
  IF TG_OP = 'INSERT' AND NEW.idempotency_key IS NOT NULL AND EXISTS (SELECT 1 FROM public.transactions WHERE idempotency_key = NEW.idempotency_key) THEN RETURN NEW; END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('daily_outflow_limit:' || NEW.initiated_by::text, 0));

  IF TG_OP = 'INSERT' AND NEW.idempotency_key IS NOT NULL AND EXISTS (SELECT 1 FROM public.transactions WHERE idempotency_key = NEW.idempotency_key) THEN RETURN NEW; END IF;

  SELECT kyc_tier INTO v_tier FROM public.kyc_profiles WHERE user_id = NEW.initiated_by;
  v_limit := CASE COALESCE(v_tier, 1) WHEN 2 THEN 200000 WHEN 3 THEN 5000000 ELSE 50000 END;
  v_start := date_trunc('day', now() AT TIME ZONE 'Africa/Lagos') AT TIME ZONE 'Africa/Lagos';

  SELECT COALESCE(SUM(total_amount), 0) INTO v_used
    FROM public.transactions
   WHERE initiated_by = NEW.initiated_by
     AND id <> NEW.id
     AND status::text IN ('pending', 'processing', 'success')
     AND transaction_type IN ('transfer', 'withdrawal', 'contribution', 'airtime', 'bill', 'data')
     AND created_at >= v_start;

  -- Provider-confirmed outflows of payments that stayed 'reversed' (founder decisions, 11 December 2026): counted against the date the money left (confirmedAt, else detectedAt: the verified confirmation's receipt), only when the flag's source is the provider itself
  -- (webhook or poller), never when an operator's ruling or an unknown source wrote it, never once recorded as returned. A time is valid only if it parses, is not more than 5 minutes ahead and is not before the payment was created; an unparseable value is ignored, never an error.
  v_confirmed := 0;
  FOR r IN
    SELECT total_amount, created_at, metadata -> 'successAfterReversal' AS f
      FROM public.transactions
     WHERE initiated_by = NEW.initiated_by
       AND id <> NEW.id
       AND status::text = 'reversed'
       AND transaction_type IN ('transfer', 'withdrawal', 'contribution', 'airtime', 'bill', 'data')
       AND updated_at >= v_start - interval '10 minutes'
       AND metadata -> 'successAfterReversal' ->> 'source' IN ('webhook', 'poller')
       AND NOT (metadata ? 'outflowReturned')
  LOOP
    v_at := NULL;
    FOREACH v_txt IN ARRAY ARRAY[r.f ->> 'confirmedAt', r.f ->> 'detectedAt'] LOOP
      BEGIN
        v_ts := v_txt::timestamptz;
        IF v_ts <= now() + interval '5 minutes' AND v_ts >= r.created_at THEN v_at := v_ts; EXIT; END IF;
      EXCEPTION WHEN others THEN NULL;
      END;
    END LOOP;
    IF v_at IS NOT NULL AND v_at >= v_start THEN v_confirmed := v_confirmed + r.total_amount; END IF;
  END LOOP;
  v_used := v_used + v_confirmed;

  IF v_used + NEW.total_amount > v_limit THEN
    RAISE EXCEPTION 'DAILY_LIMIT_EXCEEDED' USING ERRCODE = 'P0001', DETAIL = format('used=%s requested=%s limit=%s', v_used, NEW.total_amount, v_limit);
  END IF;
  RETURN NEW;
END $f$;

CREATE TRIGGER transactions_daily_outflow_limit BEFORE INSERT ON public.transactions FOR EACH ROW
  WHEN (NEW.transaction_type IN ('withdrawal', 'airtime', 'data', 'bill', 'transfer') AND NEW.status::text IN ('pending', 'processing', 'success') AND NEW.initiated_by IS NOT NULL)
  EXECUTE FUNCTION public.enforce_daily_outflow_limit();

CREATE TRIGGER transactions_daily_outflow_limit_update BEFORE UPDATE OF status ON public.transactions FOR EACH ROW
  WHEN (NEW.transaction_type IN ('withdrawal', 'airtime', 'data', 'bill', 'transfer') AND NEW.status::text IN ('pending', 'processing')
        AND OLD.status::text NOT IN ('pending', 'processing', 'success') AND NEW.initiated_by IS NOT NULL)
  EXECUTE FUNCTION public.enforce_daily_outflow_limit();

REVOKE ALL ON FUNCTION public.enforce_daily_outflow_limit() FROM PUBLIC;
DO $acl$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN GRANT EXECUTE ON FUNCTION public.enforce_daily_outflow_limit() TO service_role; END IF; END $acl$;

COMMENT ON FUNCTION public.enforce_daily_outflow_limit() IS 'fg30:v1';
COMMENT ON TRIGGER transactions_daily_outflow_limit ON public.transactions IS 'fg30:v1';
COMMENT ON TRIGGER transactions_daily_outflow_limit_update ON public.transactions IS 'fg30:v1';
COMMIT;
