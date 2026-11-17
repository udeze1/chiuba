\pset tuples_only on
\pset format unaligned
\echo === C1. migration functions: owner | SECURITY DEFINER | search_path | EFFECTIVE execute (PostgreSQL has_function_privilege) for PUBLIC,anon,authenticated,service_role
with f as (
  select p.oid, p.oid::regprocedure::text as sig, pg_get_userbyid(p.proowner) as owner, p.prosecdef, coalesce(array_to_string(p.proconfig, ','), '-') as cfg
  from pg_proc p where p.pronamespace = 'public'::regnamespace
   and p.proname in ('propose_operating_funding','approve_operating_funding','post_operating_funding','reject_operating_funding','cancel_operating_funding','list_operating_funding_requests',
     'operating_actor','operating_funds_holds_key','operating_funding_audit','operating_governance_mode','operating_governance_mode_locked','operating_active_key_holders','operating_is_sole_founder',
     'guard_operating_governance','guard_operating_funding_request','guard_operating_policy','guard_protected_funding_grants','is_discretionary_expense_type','assert_discretionary_spend_allowed','operating_spend_context',
     'process_platform_expense','process_ledger_credit','process_ledger_debit','process_wallet_transfer','process_platform_fee_charge','process_platform_fee_reversal'))
select sig || ' | owner=' || owner || ' | definer=' || prosecdef::text || ' | ' || cfg
  || ' | PUBLIC=' || coalesce((select bool_or(a.grantee = 0)::text from aclexplode((select proacl from pg_proc where oid = f.oid)) a where a.privilege_type = 'EXECUTE'), 'false (default PUBLIC only if acl NULL: ' || ((select proacl from pg_proc where oid = f.oid) is null)::text || ')')
  || ' | anon=' || has_function_privilege('anon', f.oid, 'EXECUTE')::text
  || ' | authenticated=' || has_function_privilege('authenticated', f.oid, 'EXECUTE')::text
  || ' | service_role=' || has_function_privilege('service_role', f.oid, 'EXECUTE')::text
from f order by sig;
\echo === C2. EVERY public function executable by authenticated, per PostgreSQL (drift guard: expected exactly the five funding actions)
select p.oid::regprocedure::text from pg_proc p where p.pronamespace = 'public'::regnamespace and has_function_privilege('authenticated', p.oid, 'EXECUTE') order by 1;
\echo === C3. EVERY public function executable by anon
select p.oid::regprocedure::text from pg_proc p where p.pronamespace = 'public'::regnamespace and has_function_privilege('anon', p.oid, 'EXECUTE') order by 1;
\echo === C4. PUBLIC pseudo-role EXECUTE on any operating/governance/guard function (expected none)
select p.oid::regprocedure::text from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a where p.pronamespace = 'public'::regnamespace and a.grantee = 0 and a.privilege_type = 'EXECUTE' and (p.proname like '%operating%' or p.proname like 'guard_%' or p.proname like 'process_%') order by 1;
\echo === C5. governance / policy / funding tables: owner | RLS | table privileges per API role (all four columns must be false)
select c.relname || ' | owner=' || pg_get_userbyid(c.relowner) || ' | rls=' || c.relrowsecurity::text || ' force=' || c.relforcerowsecurity::text
  || ' | anon=' || (has_table_privilege('anon', c.oid, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'))::text
  || ' | authenticated=' || (has_table_privilege('authenticated', c.oid, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'))::text
  || ' | service_role=' || (has_table_privilege('service_role', c.oid, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'))::text
  || ' | any-single: ' || coalesce((select string_agg(r || ':' || p, ',') from unnest(array['anon','authenticated','service_role']) r, unnest(array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE']) p where has_table_privilege(r, c.oid, p)), 'none')
from pg_class c where c.relnamespace = 'public'::regnamespace and c.relname in ('operating_governance','operating_policy','operating_funding_requests') order by 1;
\echo === C6. triggers on the operating tables and the grant guard: owner of function | enabled (O = enabled)
select t.tgname || ' on ' || c.relname || ' | fn=' || p.proname || ' | fn_owner=' || pg_get_userbyid(p.proowner) || ' | enabled=' || t.tgenabled::text
from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_proc p on p.oid = t.tgfoid where not t.tgisinternal and (c.relname like 'operating_%' or t.tgname like 'trg_guard_funding_grants%') order by 1;
\echo === C7. ledger_entries immutability triggers present and enabled, and API role write privileges on ledger_entries / accounts / transactions (expected all false)
select t.tgname || ' | enabled=' || t.tgenabled::text from pg_trigger t join pg_class c on c.oid = t.tgrelid where c.relname = 'ledger_entries' and not t.tgisinternal order by 1;
select c.relname || ' | ' || r || ' write-any=' || (has_table_privilege(r, c.oid, 'INSERT') or has_table_privilege(r, c.oid, 'UPDATE') or has_table_privilege(r, c.oid, 'DELETE') or has_table_privilege(r, c.oid, 'TRUNCATE'))::text
from pg_class c, unnest(array['anon','authenticated','service_role']) r where c.relnamespace = 'public'::regnamespace and c.relname in ('ledger_entries','accounts','audit_logs') order by 1;
\echo === C8. governance row and mode
select 'mode=' || mode || ' | note=' || coalesce(note, '-') from public.operating_governance;
select 'operating_governance_mode()=' || public.operating_governance_mode();
