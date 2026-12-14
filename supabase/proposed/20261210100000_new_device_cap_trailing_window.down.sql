-- ROLLBACK for the PROPOSED 20261210100000_new_device_cap_trailing_window.sql (FG-41). NOT APPLIED.
-- Restores the EXACT 20261108120000 function and insert trigger and removes the update trigger this migration added.
-- SAFETY (11 December 2026): nothing is changed unless the three objects it is about to replace or drop are proven to be this migration's: each must exist under its exact identity, carry the marker 'fg41:v1', and match its expected definition
-- (function: language, return type and the md5 of its stored body with carriage returns removed; triggers: function, timing, level and events). If any is missing, unmarked or altered the script stops with an error BEFORE any change (run it as one transaction / with ON_ERROR_STOP).
-- It therefore also refuses on a database where the migration was never applied (the original objects carry no marker). No record, privilege or unrelated object is touched; no CASCADE.
-- The body hash below must change together with the function body in the UP file (a test enforces that).
BEGIN;
SET LOCAL lock_timeout = '5s';
LOCK TABLE public.transactions IN SHARE ROW EXCLUSIVE MODE;

DO $down$
DECLARE
  c_marker CONSTANT text := 'fg41:v1'; c_body_md5 CONSTANT text := 'deadb3e8eff38be42a561ef43008e75f';
  v_fn oid; v_ins oid; v_upd oid; v_problems text := '';
BEGIN
  v_fn := to_regprocedure('public.enforce_new_device_outflow_cap()');
  SELECT tr.oid INTO v_ins FROM pg_trigger tr WHERE tr.tgrelid = 'public.transactions'::regclass AND tr.tgname = 'transactions_new_device_outflow_cap' AND NOT tr.tgisinternal;
  SELECT tr.oid INTO v_upd FROM pg_trigger tr WHERE tr.tgrelid = 'public.transactions'::regclass AND tr.tgname = 'transactions_new_device_outflow_cap_update' AND NOT tr.tgisinternal;
  IF v_fn IS NULL OR v_ins IS NULL OR v_upd IS NULL THEN v_problems := v_problems || ' an expected object is missing (function, insert trigger or update trigger);'; END IF;
  IF v_fn IS NOT NULL AND obj_description(v_fn, 'pg_proc') IS DISTINCT FROM c_marker THEN v_problems := v_problems || ' the function has no ' || c_marker || ' marker;';
  ELSIF v_fn IS NOT NULL AND NOT EXISTS (SELECT 1 FROM pg_proc p WHERE p.oid = v_fn AND p.prolang = (SELECT oid FROM pg_language WHERE lanname = 'plpgsql') AND p.prorettype = 'pg_catalog.trigger'::regtype AND md5(replace(p.prosrc, E'\r', '')) = c_body_md5) THEN
    v_problems := v_problems || ' the function carries the marker but its definition is not the expected one;';
  END IF;
  IF v_ins IS NOT NULL AND obj_description(v_ins, 'pg_trigger') IS DISTINCT FROM c_marker THEN v_problems := v_problems || ' trigger transactions_new_device_outflow_cap has no ' || c_marker || ' marker;';
  ELSIF v_ins IS NOT NULL AND NOT EXISTS (SELECT 1 FROM pg_trigger tr WHERE tr.oid = v_ins AND tr.tgfoid = v_fn AND tr.tgtype = 7) THEN v_problems := v_problems || ' trigger transactions_new_device_outflow_cap carries the marker but its definition is not the expected one;'; END IF;
  IF v_upd IS NOT NULL AND obj_description(v_upd, 'pg_trigger') IS DISTINCT FROM c_marker THEN v_problems := v_problems || ' trigger transactions_new_device_outflow_cap_update has no ' || c_marker || ' marker;';
  ELSIF v_upd IS NOT NULL AND NOT EXISTS (SELECT 1 FROM pg_trigger tr WHERE tr.oid = v_upd AND tr.tgfoid = v_fn AND tr.tgtype = 19) THEN v_problems := v_problems || ' trigger transactions_new_device_outflow_cap_update carries the marker but its definition is not the expected one;'; END IF;
  IF v_problems <> '' THEN RAISE EXCEPTION 'FG-41 down refused; nothing was changed:%', v_problems; END IF;
END
$down$;

DROP TRIGGER transactions_new_device_outflow_cap_update ON public.transactions;
DROP TRIGGER transactions_new_device_outflow_cap ON public.transactions;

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

CREATE TRIGGER transactions_new_device_outflow_cap
  BEFORE INSERT ON public.transactions
  FOR EACH ROW
  WHEN (
    NEW.transaction_type IN ('withdrawal', 'airtime', 'data', 'bill', 'transfer')
    AND NEW.status::text IN ('pending', 'success')
    AND NEW.initiated_by IS NOT NULL
  )
  EXECUTE FUNCTION public.enforce_new_device_outflow_cap();

COMMENT ON FUNCTION public.enforce_new_device_outflow_cap() IS NULL;

COMMIT;
