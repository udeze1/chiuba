-- FG-41 (founder-approved 10 December 2026, extended 11 December 2026): the new-device outflow cap in the DATABASE now measures the SAME trailing 24 hours as the application (lib/rules.ts), counts the same three states as the daily limit
-- (pending, processing, success), and can no longer be bypassed by inserting a payment directly as 'processing' or by moving a payment back into flight.
-- Without the first change, a second replacement an hour after the first reset the database's count and allowed another 20,000.
-- WHAT CHANGES vs 20261108120000: (1) the SUM counts created_at >= now() - interval '24 hours' (not "since activation") and status pending, processing, success; (2) the SUM excludes the row being checked (id <> NEW.id) and the idempotent-replay
-- shortcut applies to INSERTS only (on an UPDATE the row itself carries the key, which would have switched the check off); (3) the insert trigger's WHEN clause now also fires for status 'processing'; (4) NEW second trigger transactions_new_device_outflow_cap_update
-- (BEFORE UPDATE OF status) checks a payment that moves from a state that is not counted (failed, reversed) back INTO pending or processing, i.e. back into flight. A move into 'success' from a state that is not counted (a late provider confirmation after the payment was
-- marked failed) is deliberately NOT refused: the money has already left, and refusing the status change would leave the ledger and the records disagreeing about real money; the amount counts from then on. FOUNDER DECISION (11 December 2026, W26): a genuine provider confirmation takes precedence over the cap and opens no other door (no new customer payment, no ledger movement).
-- CONFIRMED OUTFLOW AFTER REVERSAL (founder decisions, 11 December 2026): the check also counts a payment that stays 'reversed' (Day-100 policy) but carries a flag proving a VERIFIED PROVIDER success (metadata.successAfterReversal.source 'webhook' or 'poller': the
-- Day-100 flag, or the older held-payment flag that a payment keeps after it is later closed as reversed; an operator-sourced or unknown-source flag is ambiguous and never counts), unless recorded as returned (metadata.outflowReturned; the original evidence is never edited).
-- It counts against WHEN THE MONEY LEFT: confirmedAt, else detectedAt (the verified confirmation's receipt), never the payment's creation time; invalid or unparseable times are ignored (the flag then does not count). The read is bounded by updated_at (never by creation: a payment created long ago can be confirmed today), a superset prefilter with a 10-minute margin; the exact time rule is applied to each row. Reads only: no status,
-- ledger movement or debit changes. The application counts the same rows (lib/confirmedOutflow.ts); parity tests compare them.
-- Unchanged: the restriction condition (a bound replacement device activated in the last 24 hours), the per-user advisory lock, the idempotency check on inserts, the 20,000 cap, the five covered types, the exclusions.
-- LOCK ORDER: the daily-limit triggers (proposed 20261210110000) take their own advisory lock first (trigger names run alphabetically: transactions_daily_outflow_limit* before transactions_new_device_outflow_cap*), then this one; the same order on INSERT and on UPDATE, so no deadlock.
-- Both locks are transaction-scoped (released at commit or rollback) and nothing here waits on anything else.
-- Objects created or replaced here carry the marker 'fg41:v1' (COMMENT); the DOWN file verifies marker and definition before restoring the exact 20261108120000 objects.
-- NOT APPLIED to any database by this file's authoring. PLACEHOLDERS below must be replaced with fingerprints reproduced on an authorised disposable baseline before any apply; with the placeholders in place the guard aborts, by design.
-- ROLLBACK: supabase/proposed/20261210100000_new_device_cap_trailing_window.down.sql restores the exact 20261108120000 function and trigger.
BEGIN;

DO $guard$
DECLARE
  -- Fingerprints use the repository convention (supabase/baseline/schema_fingerprint.sql). Historical reference values, NOT claimed reproduced:
  --   function 1fbe4e67586356d254a26a46ef8f8535, trigger 967160ff9552d34a7374f8f886f1d690.
  c_function_fp CONSTANT text := '1fbe4e67586356d254a26a46ef8f8535';
  c_trigger_fp  CONSTANT text := '967160ff9552d34a7374f8f886f1d690';
  v_fn_count int; v_trg_count int; v_fn_fp text; v_trg_fp text; v_oid oid; v_owner oid; v_acl aclitem[]; r record;
BEGIN
  SELECT count(*) INTO v_fn_count FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'enforce_new_device_outflow_cap';
  IF v_fn_count <> 1 THEN RAISE EXCEPTION 'FG-41 guard: expected exactly one public.enforce_new_device_outflow_cap, found %', v_fn_count; END IF;
  SELECT count(*) INTO v_trg_count FROM pg_trigger t WHERE t.tgrelid = 'public.transactions'::regclass AND NOT t.tgisinternal AND t.tgname = 'transactions_new_device_outflow_cap';
  IF v_trg_count <> 1 THEN RAISE EXCEPTION 'FG-41 guard: expected exactly one non-internal trigger transactions_new_device_outflow_cap, found %', v_trg_count; END IF;
  IF EXISTS (SELECT 1 FROM pg_trigger t WHERE t.tgrelid = 'public.transactions'::regclass AND NOT t.tgisinternal AND t.tgname = 'transactions_new_device_outflow_cap_update') THEN RAISE EXCEPTION 'FG-41 guard: trigger transactions_new_device_outflow_cap_update already exists; refusing'; END IF;

  SELECT p.oid, p.proowner, p.proacl, md5(regexp_replace(pg_get_functiondef(p.oid), '\mextensions\.', '', 'g'))
    INTO v_oid, v_owner, v_acl, v_fn_fp
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'enforce_new_device_outflow_cap';
  IF v_fn_fp IS DISTINCT FROM c_function_fp THEN RAISE EXCEPTION 'FG-41 guard: function fingerprint % does not match the expected %; the live function has drifted (or the placeholder was not replaced)', v_fn_fp, c_function_fp; END IF;

  SELECT md5(regexp_replace(pg_get_triggerdef(t.oid), '\mextensions\.', '', 'g') || '|' || t.tgenabled::text) INTO v_trg_fp
    FROM pg_trigger t WHERE t.tgrelid = 'public.transactions'::regclass AND NOT t.tgisinternal AND t.tgname = 'transactions_new_device_outflow_cap';
  IF v_trg_fp IS DISTINCT FROM c_trigger_fp THEN RAISE EXCEPTION 'FG-41 guard: trigger fingerprint % does not match the expected %; the live trigger has drifted (or the placeholder was not replaced)', v_trg_fp, c_trigger_fp; END IF;

  -- ACL: CREATE OR REPLACE keeps the existing ACL, so it must already be the intended one. A NULL ACL means the default (PUBLIC may execute): refuse.
  IF v_acl IS NULL THEN RAISE EXCEPTION 'FG-41 guard: the function has no explicit ACL (default PUBLIC execute); refusing'; END IF;
  FOR r IN SELECT a.grantee, a.privilege_type FROM aclexplode(v_acl) a LOOP
    IF r.grantee = 0 THEN RAISE EXCEPTION 'FG-41 guard: PUBLIC holds a privilege on the function; refusing'; END IF;
    IF r.grantee <> v_owner AND r.grantee <> COALESCE((SELECT oid FROM pg_roles WHERE rolname = 'service_role'), 0) THEN
      RAISE EXCEPTION 'FG-41 guard: unexpected grantee % on the function; only the owner and service_role may hold privileges', r.grantee::regrole::text;
    END IF;
  END LOOP;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') OR NOT has_function_privilege('service_role', v_oid, 'EXECUTE') THEN RAISE EXCEPTION 'FG-41 guard: service_role must hold EXECUTE'; END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') AND has_function_privilege('anon', v_oid, 'EXECUTE') THEN RAISE EXCEPTION 'FG-41 guard: anon has effective EXECUTE'; END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') AND has_function_privilege('authenticated', v_oid, 'EXECUTE') THEN RAISE EXCEPTION 'FG-41 guard: authenticated has effective EXECUTE'; END IF;
END
$guard$;

CREATE OR REPLACE FUNCTION public.enforce_new_device_outflow_cap()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  c_cap       CONSTANT numeric := 20000;
  v_activated timestamptz;
  v_used      numeric;
  v_confirmed numeric;
  v_txt       text;
  v_ts        timestamptz;
  v_at        timestamptz;
  r           record;
BEGIN
  IF TG_OP = 'INSERT' AND NEW.idempotency_key IS NOT NULL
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

  IF TG_OP = 'INSERT' AND NEW.idempotency_key IS NOT NULL
     AND EXISTS (SELECT 1 FROM public.transactions WHERE idempotency_key = NEW.idempotency_key) THEN
    RETURN NEW;
  END IF;

  SELECT COALESCE(SUM(total_amount), 0) INTO v_used
    FROM public.transactions
   WHERE initiated_by = NEW.initiated_by
     AND id <> NEW.id
     AND transaction_type IN ('withdrawal', 'airtime', 'data', 'bill', 'transfer')
     AND status::text IN ('pending', 'processing', 'success')
     AND created_at >= now() - interval '24 hours';

  -- Provider-confirmed outflows of payments that stayed 'reversed' (founder decisions, 11 December 2026): counted against the date the money left (confirmedAt, else detectedAt: the verified confirmation's receipt), only when the flag's source is the provider itself
  -- (webhook or poller), never when an operator's ruling or an unknown source wrote it, never once recorded as returned. A time is valid only if it parses, is not more than 5 minutes ahead and is not before the payment was created; an unparseable value is ignored, never an error.
  v_confirmed := 0;
  FOR r IN
    SELECT total_amount, created_at, metadata -> 'successAfterReversal' AS f
      FROM public.transactions
     WHERE initiated_by = NEW.initiated_by
       AND id <> NEW.id
       AND status::text = 'reversed'
       AND transaction_type IN ('withdrawal', 'airtime', 'data', 'bill', 'transfer')
       AND updated_at >= now() - interval '24 hours' - interval '10 minutes'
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
    IF v_at IS NOT NULL AND v_at >= now() - interval '24 hours' THEN v_confirmed := v_confirmed + r.total_amount; END IF;
  END LOOP;
  v_used := v_used + v_confirmed;

  IF v_used + NEW.total_amount > c_cap THEN
    RAISE EXCEPTION 'NEW_DEVICE_CAP_EXCEEDED'
      USING ERRCODE = 'P0001',
            DETAIL  = format('used=%s requested=%s cap=%s', v_used, NEW.total_amount, c_cap);
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER transactions_new_device_outflow_cap ON public.transactions;
CREATE TRIGGER transactions_new_device_outflow_cap
  BEFORE INSERT ON public.transactions
  FOR EACH ROW
  WHEN (
    NEW.transaction_type IN ('withdrawal', 'airtime', 'data', 'bill', 'transfer')
    AND NEW.status::text IN ('pending', 'processing', 'success')
    AND NEW.initiated_by IS NOT NULL
  )
  EXECUTE FUNCTION public.enforce_new_device_outflow_cap();

CREATE TRIGGER transactions_new_device_outflow_cap_update
  BEFORE UPDATE OF status ON public.transactions
  FOR EACH ROW
  WHEN (
    NEW.transaction_type IN ('withdrawal', 'airtime', 'data', 'bill', 'transfer')
    AND NEW.status::text IN ('pending', 'processing')
    AND OLD.status::text NOT IN ('pending', 'processing', 'success')
    AND NEW.initiated_by IS NOT NULL
  )
  EXECUTE FUNCTION public.enforce_new_device_outflow_cap();

COMMENT ON FUNCTION public.enforce_new_device_outflow_cap() IS 'fg41:v1';
COMMENT ON TRIGGER transactions_new_device_outflow_cap ON public.transactions IS 'fg41:v1';
COMMENT ON TRIGGER transactions_new_device_outflow_cap_update ON public.transactions IS 'fg41:v1';

COMMIT;
