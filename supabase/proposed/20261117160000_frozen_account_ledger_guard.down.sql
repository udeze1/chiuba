-- ROLLBACK of 20261117160000_frozen_account_ledger_guard (OW-66, amended Day 73): removes the ledger-entry trigger and the authorisation function. The authorisation table is evidence: if ANY authorisation exists the table, its immutability guard and its rows are KEPT
-- (never dropped, never invalidated); only an EMPTY table is dropped.
-- CONSEQUENCE: after this rollback frozen and closed accounts are again enforced only by the application (route-level lookups), and the database enforces nothing. The pre-amendment 7-argument authorise function is also dropped if present.
BEGIN;
SET LOCAL lock_timeout = '5s';
DROP TRIGGER IF EXISTS trg_ledger_account_status ON public.ledger_entries;
DROP FUNCTION IF EXISTS public.enforce_account_status_on_ledger_entry();
DROP FUNCTION IF EXISTS public.authorise_restricted_account_debit(uuid, uuid, numeric, uuid, uuid, text, text, integer);
DROP FUNCTION IF EXISTS public.authorise_restricted_account_debit(uuid, uuid, numeric, uuid, text, text, integer);
DO $d$ BEGIN
  IF to_regclass('public.account_restriction_overrides') IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM public.account_restriction_overrides) THEN RAISE NOTICE 'account_restriction_overrides holds authorisation evidence: table and its immutability guard kept';
    ELSE DROP TABLE public.account_restriction_overrides; DROP FUNCTION IF EXISTS public.guard_account_restriction_override_rows(); END IF;
  END IF;
END $d$;
COMMIT;
