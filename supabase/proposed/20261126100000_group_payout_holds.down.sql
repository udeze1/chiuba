-- Rolls back 20261126100000_group_payout_holds (drops the table; only safe while it holds no rows that matter: a held payout would then no longer be recorded, and the backend must be rolled back too).
BEGIN;
DROP TABLE IF EXISTS public.group_payout_holds;
COMMIT;
