-- SUPERSEDED COPY (2026-11-17): this migration is APPLIED to Chiuba-dev (2026-10-31, register D-S1-R1; live catalog re-verified 2026-11-17). The canonical, tracked file is supabase/migrations/20261031120000_restrict_function_execute.sql (same body). This copy is kept only because tests/security/function-execute-proposal.isolated.test.ts and operating-funding-grants.isolated.test.ts read it, and for audit history. Its rollback (.down.sql) remains the only copy of the rollback. NOT applied to production.
-- (original header: PROPOSED, NOT APPLIED; docs/STAGE1_EVIDENCE_PROTECTION_DESIGN.md section 18, R-053; it touches the frozen Wallet & Ledger area.)
--
-- WHAT THE AUDIT FOUND (Chiuba-dev catalog, read-only; plus one read-only HTTP probe of verify_ledger_chain_integrity with the PUBLIC anon key, which answered 200):
--   * 43 functions in the public schema are executable by PUBLIC, anon and authenticated, and the Data API exposes the public schema, so anyone holding the anon key
--     can call them through /rest/v1/rpc/<name>. 9 move money; 10 create or delete accounts or change membership and leadership. None checks who the caller is: they trust the backend.
--   * 19 of the 21 SECURITY DEFINER functions among them have no fixed search_path.
--   * New functions inherit the same grant (default privileges for postgres and supabase_admin give EXECUTE to anon and authenticated).
-- WHO LEGITIMATELY CALLS THEM: only the backend, which uses the service_role key (backend/src/lib/supabase.ts is the only client; the mobile app never calls Supabase
--   directly: no createClient and no .rpc( under src/). No RLS policy, column default or view depends on any public function (checked in pg_policies, pg_attrdef,
--   pg_rewrite). A trigger function needs EXECUTE only when the trigger is created, not when it fires.
-- WHAT THIS DOES (no data, balance, ledger row or function body is touched):
--   1. Records the CURRENT grants and search_path of every public function in ops_function_acl_snapshot (so the rollback is exact).
--   2. REVOKE EXECUTE from PUBLIC, anon and authenticated on every function in the public schema (extension members and EVENT-TRIGGER functions such as rls_auto_enable excluded). service_role keeps EXACTLY the access it had (a function it
--      could not run, such as the Stage 1 evidence internals, stays out of its reach; one it could run only through PUBLIC gets an explicit grant so nothing the backend uses is lost).
--   3. Pins search_path = pg_catalog, public, extensions, pg_temp on every SECURITY DEFINER function that has none. 'extensions' is there because digest() lives in it (the ledger hash uses it);
--      pg_temp is last so a temporary object can never shadow a real one; 'public' cannot be written to by anon or authenticated (verified).
--   4. Changes the default privileges of the postgres role (the role migrations run as) so FUTURE functions are not executable by PUBLIC/anon/authenticated unless a migration
--      grants it on purpose (service_role keeps its existing default grant). Functions created by other roles (for example supabase_admin) are not covered by this statement.
--   5. FAILS the whole migration (rolled back) if any public function is still executable by anon or authenticated afterwards.
-- Reviewed inventory at the time of the audit (the sweep covers these and anything else present):
-- MONEY
--     public.process_emergency_fund_debt_voluntary_repayment(uuid,uuid,uuid,uuid,numeric,text)  [SECURITY DEFINER, no fixed search_path]
--     public.process_group_contribution_split(uuid,uuid,uuid,uuid,numeric,numeric,numeric,text)  [SECURITY DEFINER, no fixed search_path]
--     public.process_group_payout_with_debt_repayment(uuid,uuid,uuid,uuid,numeric,uuid[],text)  [SECURITY DEFINER, no fixed search_path]
--     public.process_ledger_credit(uuid,uuid,numeric,text,uuid,text,jsonb)  [SECURITY DEFINER, no fixed search_path]
--     public.process_ledger_debit(uuid,uuid,numeric,text,uuid,text,jsonb)  [SECURITY DEFINER, no fixed search_path]
--     public.process_platform_expense(uuid,uuid,uuid,numeric,text)  [SECURITY DEFINER, no fixed search_path]
--     public.process_platform_fee_charge(uuid,uuid,uuid,numeric,text)  [SECURITY DEFINER, no fixed search_path]
--     public.process_platform_fee_reversal(uuid,uuid,uuid,numeric,text)  [SECURITY DEFINER, no fixed search_path]
--     public.process_wallet_transfer(uuid,uuid,uuid,numeric,text)  [SECURITY DEFINER, no fixed search_path]
-- ACCOUNT / MEMBERSHIP
--     public.admit_member_atomic(uuid,uuid,integer,boolean)  [SECURITY DEFINER, no fixed search_path]
--     public.create_group_with_pool(uuid,text,uuid,numeric,text,integer,text,text,text,text,text)  [SECURITY DEFINER, no fixed search_path]
--     public.create_group_with_pool(uuid,text,uuid,numeric,text,integer,text,text,text,text)  [SECURITY DEFINER, no fixed search_path]
--     public.create_migrated_group_with_pool(uuid,uuid,uuid,text,numeric,text,integer,text,text,text)  [SECURITY DEFINER, no fixed search_path]
--     public.create_user_onboarding(uuid,text,text,text,text,text,text,text)  [SECURITY DEFINER, no fixed search_path]
--     public.delete_user_account(uuid,text)
--     public.join_group_atomic(uuid,uuid,uuid)  [SECURITY DEFINER, no fixed search_path]
--     public.leave_group_with_succession_atomic(uuid,uuid,uuid)  [SECURITY DEFINER, no fixed search_path]
--     public.remove_leader_with_succession_atomic(uuid,uuid,uuid,text)  [SECURITY DEFINER, no fixed search_path]
--     public.transfer_group_leadership_atomic(uuid,uuid,uuid)  [SECURITY DEFINER, no fixed search_path]
-- READ / ANALYTICS / OTHER
--     public.detect_fan_concentration(integer,integer)
--     public.detect_reciprocal_transfer_pairs(integer,integer)
--     public.list_stale_capital_intelligence_accounts()
--     public.process_capital_intelligence_ingestion(uuid)
--     public.rls_auto_enable()  [SECURITY DEFINER]
--     public.verify_ledger_chain_integrity(uuid)  [SECURITY DEFINER, no fixed search_path]
-- TRIGGER FUNCTIONS (never called through the API; revoking is for hygiene)
--     public.block_group_member_history_change()
--     public.enforce_leadership_cap_on_group_revival()
--     public.enforce_leadership_cap()
--     public.enforce_membership_limit_on_group_revival()
--     public.enforce_membership_limit()
--     public.enforce_new_device_outflow_cap()
--     public.enforce_security_alerts_not_fully_disabled()
--     public.fn_behavioral_metrics_history()
--     public.fn_behavioral_signals_history()
--     public.fn_capacity_metrics_history()
--     public.fn_group_behavior_metrics_history()
--     public.fn_rule_definitions_history()
--     public.fn_trust_engine_history()
--     public.notify_event()
--     public.prevent_ledger_mutation()
--     public.prevent_state_history_mutation()
--     public.record_group_member_status()  [SECURITY DEFINER]
--     public.set_updated_at()

BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS public.ops_function_acl_snapshot (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  taken_at    timestamptz NOT NULL DEFAULT now(),
  migration   text NOT NULL,
  function_sig text NOT NULL,
  old_acl     text,            -- proacl as it was (NULL = the defaults)
  old_config  text[],          -- proconfig as it was
  secdef      boolean NOT NULL,
  svc_before  boolean NOT NULL  -- could service_role execute it before this migration
);
ALTER TABLE public.ops_function_acl_snapshot ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.ops_function_acl_snapshot FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.ops_function_acl_snapshot TO service_role;

DO $do$
DECLARE
  r record;
  v_left integer;
  v_svc_lost integer;
BEGIN
  FOR r IN
    SELECT p.oid, p.oid::regprocedure::text AS sig, p.prosecdef, p.proacl::text AS acl, p.proconfig, has_function_privilege('service_role', p.oid, 'EXECUTE') AS svc
      FROM pg_proc p
     WHERE p.pronamespace = 'public'::regnamespace AND p.prokind IN ('f','p')
       AND p.prorettype <> 'event_trigger'::regtype              -- event-trigger functions (rls_auto_enable) are EXCLUDED until that path is independently tested
       AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = p.oid AND d.deptype = 'e')
  LOOP
    INSERT INTO public.ops_function_acl_snapshot (migration, function_sig, old_acl, old_config, secdef, svc_before)
    VALUES ('20261031120000_restrict_function_execute', r.sig, r.acl, r.proconfig, r.prosecdef, r.svc);
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', r.sig);
    IF r.svc THEN EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', r.sig); END IF;
    IF r.prosecdef AND NOT coalesce(array_to_string(r.proconfig, ',') ~ 'search_path', false) THEN
      EXECUTE format('ALTER FUNCTION %s SET search_path = pg_catalog, public, extensions, pg_temp', r.sig);
    END IF;
  END LOOP;

  SELECT count(*) INTO v_left FROM pg_proc p
   WHERE p.pronamespace = 'public'::regnamespace AND p.prokind IN ('f','p')
     AND p.prorettype <> 'event_trigger'::regtype
     AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = p.oid AND d.deptype = 'e')
     AND (has_function_privilege('anon', p.oid, 'EXECUTE') OR has_function_privilege('authenticated', p.oid, 'EXECUTE'));
  IF v_left > 0 THEN RAISE EXCEPTION 'R-053: % public function(s) are still executable by anon or authenticated; nothing was changed', v_left; END IF;

  SELECT count(*) INTO v_svc_lost FROM public.ops_function_acl_snapshot s
   WHERE s.migration = '20261031120000_restrict_function_execute' AND s.svc_before AND to_regprocedure(s.function_sig) IS NOT NULL
     AND NOT has_function_privilege('service_role', to_regprocedure(s.function_sig), 'EXECUTE');
  IF v_svc_lost > 0 THEN RAISE EXCEPTION 'R-053: % function(s) would have lost service_role access; nothing was changed', v_svc_lost; END IF;
END
$do$;

-- (a schema-level revoke alone cannot remove the global default, so both are issued; service_role keeps its existing default grant)
ALTER DEFAULT PRIVILEGES FOR ROLE postgres REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC, anon, authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC, anon, authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres GRANT EXECUTE ON FUNCTIONS TO service_role;

COMMIT;
