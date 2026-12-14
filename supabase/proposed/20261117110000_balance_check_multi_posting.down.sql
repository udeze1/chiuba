-- ROLLBACK of 20261117110000_balance_check_multi_posting: restores assert_balance_matches_ledger() to the exact body of migration 20261116120000 (OW-62). Local disposable databases only unless the founder approves otherwise.
BEGIN;
SET LOCAL lock_timeout = '5s';
CREATE OR REPLACE FUNCTION public.assert_balance_matches_ledger() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $fn$
DECLARE v_last timestamptz;
BEGIN
  SELECT max(e.created_at) INTO v_last FROM public.ledger_entries e WHERE e.account_id = NEW.id;
  IF v_last IS NULL THEN
    RAISE EXCEPTION 'account % balance changed from % to % but the ledger holds no entry for it: a balance is derived from the ledger and cannot be set directly', NEW.id, OLD.balance, NEW.balance USING ERRCODE = 'CG021';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.ledger_entries e WHERE e.account_id = NEW.id AND e.created_at = v_last AND e.balance_after = NEW.balance) THEN
    RAISE EXCEPTION 'account % balance % does not match its latest ledger entry: a balance is derived from the ledger and cannot be set directly (it changed from %)', NEW.id, NEW.balance, OLD.balance USING ERRCODE = 'CG021';
  END IF;
  RETURN NULL;
END $fn$;
REVOKE ALL ON FUNCTION public.assert_balance_matches_ledger() FROM PUBLIC, anon, authenticated, service_role;
COMMIT;
