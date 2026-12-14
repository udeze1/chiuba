-- ROLLBACK of 20261117130000_treasury_privilege_boundary: removes the two truncate guards and gives service_role back the privileges it had (ALL, the baseline default), on the ten treasury tables only.
BEGIN;
SET LOCAL lock_timeout = '5s';
DROP TRIGGER IF EXISTS trg_treasury_accounts_no_truncate ON public.treasury_accounts;
DROP TRIGGER IF EXISTS trg_liquidity_events_no_truncate ON public.liquidity_events;
REVOKE ALL ON public.treasury_accounts, public.liquidity_events, public.liquidity_health_snapshots, public.liquidity_intelligence, public.treasury_snapshots, public.liquidity_metrics,
              public.settlement_reserves, public.settlement_forecasts, public.settlement_batches, public.settlement_states FROM PUBLIC, anon, authenticated, service_role;
GRANT ALL ON public.treasury_accounts, public.liquidity_events, public.liquidity_health_snapshots, public.liquidity_intelligence, public.treasury_snapshots, public.liquidity_metrics,
             public.settlement_reserves, public.settlement_forecasts, public.settlement_batches, public.settlement_states TO service_role;
COMMIT;
