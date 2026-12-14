-- Rollback for the PROPOSED emergency_account_freeze.sql. Only while the table is EMPTY: evidence of a real freeze is never dropped. Accounts already frozen stay frozen.
BEGIN;
DO $f$ BEGIN
  IF EXISTS (SELECT 1 FROM public.emergency_account_freezes) THEN RAISE EXCEPTION 'emergency freeze records exist: do not roll back'; END IF;
END $f$;
DROP FUNCTION public.emergency_freeze_account(uuid, text, uuid, text, text);
DROP TABLE public.emergency_account_freezes;
DROP FUNCTION public.refuse_emergency_freeze_change();
COMMIT;
