-- Rollback of 20261130100000_contribution_paid_requires_transaction. Removes only the trigger and its function; no row is touched.
BEGIN;
DROP TRIGGER IF EXISTS trg_contribution_paid_requires_transaction ON public.group_cycle_contributions;
DROP FUNCTION IF EXISTS public.group_cycle_contributions_paid_requires_transaction();
COMMIT;
