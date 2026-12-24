-- Rollback of 20261111100000_money_integrity_report.sql. Both functions are read-only; dropping them removes the report and nothing else.
BEGIN;
DROP FUNCTION IF EXISTS public.money_integrity_report(integer, integer, boolean);
DROP FUNCTION IF EXISTS public.canonical_transaction_outcome(uuid);
COMMIT;
