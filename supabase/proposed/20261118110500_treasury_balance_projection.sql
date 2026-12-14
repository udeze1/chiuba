-- PROPOSED (2026-11-18, Day 4), OW-70 phase 2: NOT applied anywhere but disposable databases. Rollback: 20261118110500_treasury_balance_projection.down.sql. Requires 20261118110000.
-- Makes treasury_accounts.balance a PROJECTION of the events, maintained by the database in the SAME transaction as each event insert (no compare-and-set, no event-without-balance, no balance-without-event).
-- APPLY ONLY TOGETHER WITH the backend change that stops writing the counter (treasury.ts applyTreasuryDelta removed; recordLiquidityEvent only inserts the event) (20261117130000 deliberately KEEPS service_role UPDATE(balance) for today's compare-and-set, so THIS migration revokes it). Applied while the
-- backend still updates the counter, every event would be counted TWICE. The existing stored balance is NOT rewritten: the historical 15,500 difference stays visible to monitor F08; only events recorded from now on move the projection.
BEGIN;
SET LOCAL lock_timeout = '5s';
DO $g$ BEGIN IF to_regprocedure('public.liquidity_event_sign(text)') IS NULL THEN RAISE EXCEPTION 'prerequisite missing: 20261118110000'; END IF; END $g$;
CREATE OR REPLACE FUNCTION public.apply_liquidity_event_to_balance() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $fn$
BEGIN
  IF public.liquidity_event_sign(NEW.event_type) <> 0 THEN
    UPDATE public.treasury_accounts SET balance = balance + public.liquidity_event_sign(NEW.event_type) * NEW.amount WHERE id = NEW.treasury_account_id;
  END IF;
  RETURN NULL;
END $fn$;
REVOKE ALL ON FUNCTION public.apply_liquidity_event_to_balance() FROM PUBLIC, anon, authenticated, service_role;
DROP TRIGGER IF EXISTS trg_liquidity_events_apply ON public.liquidity_events;
CREATE TRIGGER trg_liquidity_events_apply AFTER INSERT ON public.liquidity_events FOR EACH ROW EXECUTE FUNCTION public.apply_liquidity_event_to_balance();
-- from now on the database alone changes the balance: the backend credential holds no UPDATE on treasury_accounts at all
REVOKE UPDATE ON public.treasury_accounts FROM service_role;
COMMIT;
