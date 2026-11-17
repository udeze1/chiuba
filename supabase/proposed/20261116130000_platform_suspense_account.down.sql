-- Rollback for 20261116130000_platform_suspense_account.sql. Drops the one-active-suspense index and removes the suspense account ONLY IF this migration created it and it has never been used:
-- same label, balance 0, no ledger entry and no transaction referencing it. An account that exists for any other reason (including Chiuba-dev's existing one) is NEVER deleted by this script.
BEGIN;
SET LOCAL lock_timeout = '5s';
DROP INDEX IF EXISTS public.accounts_one_active_suspense;
DO $do$
DECLARE v_id uuid; v_used bigint;
BEGIN
  SELECT id INTO v_id FROM public.accounts WHERE account_type = 'suspense' AND account_number = '0000000001' AND balance = 0 AND label = 'CHiUBA Suspense Account (unmatched inbound credits)';
  IF v_id IS NULL THEN RAISE NOTICE 'no unused suspense account created by this migration: nothing removed'; RETURN; END IF;
  SELECT (SELECT count(*) FROM public.ledger_entries WHERE account_id = v_id) + (SELECT count(*) FROM public.transactions WHERE metadata::text LIKE '%' || v_id::text || '%') INTO v_used;
  IF v_used > 0 THEN RAISE NOTICE 'the suspense account has activity (% reference(s)); it is NOT removed', v_used; RETURN; END IF;
  DELETE FROM public.accounts WHERE id = v_id;
  RAISE NOTICE 'unused suspense account removed';
END $do$;
COMMIT;
