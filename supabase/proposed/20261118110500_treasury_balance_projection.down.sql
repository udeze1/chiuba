-- ROLLBACK of 20261118110500_treasury_balance_projection: removes the projection trigger and gives service_role back UPDATE(balance) (the 20261117130000 state). The balance stays as it is (never rewritten); events recorded while the trigger existed are already in it.
BEGIN;
DROP TRIGGER IF EXISTS trg_liquidity_events_apply ON public.liquidity_events;
DROP FUNCTION IF EXISTS public.apply_liquidity_event_to_balance();
GRANT UPDATE (balance) ON public.treasury_accounts TO service_role;   -- restores the column privilege 20261117130000 gives today's compare-and-set writer
COMMIT;
