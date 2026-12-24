\set ON_ERROR_STOP on
\pset tuples_only on
\pset format unaligned
DO $$ BEGIN IF current_database() <> 'evid_matrix' THEN RAISE EXCEPTION 'REFUSED: this harness runs on evid_matrix only (connected to %)', current_database(); END IF; END $$;
\echo ===== BEFORE (no transaction open)
\i C:/Users/DELL/AppData/Local/Temp/claude/d48295bb99944d65/a9035ef1-ceb0-4ce6-ae01-7cd417b7d23e/scratchpad/catalog_digest.sql
\echo ===== INSIDE ONE TRANSACTION: R-053 up script (its own BEGIN/COMMIT lines removed; everything else byte-identical)
BEGIN;
\i C:/Users/DELL/AppData/Local/Temp/claude/d48295bb99944d65/a9035ef1-ceb0-4ce6-ae01-7cd417b7d23e/scratchpad/r053_up_without_txn_lines.sql
\echo ----- state INSIDE the transaction after R-053
select 'public functions executable by anon: ' || count(*) from pg_proc p where p.pronamespace = 'public'::regnamespace and has_function_privilege('anon', p.oid, 'EXECUTE');
select 'public functions executable by authenticated: ' || count(*) from pg_proc p where p.pronamespace = 'public'::regnamespace and has_function_privilege('authenticated', p.oid, 'EXECUTE');
select 'public functions executable by service_role: ' || count(*) || ' of ' || (select count(*) from pg_proc where pronamespace = 'public'::regnamespace) from pg_proc p where p.pronamespace = 'public'::regnamespace and has_function_privilege('service_role', p.oid, 'EXECUTE');
select 'ops_function_acl_snapshot rows (the exact-rollback record R-053 writes): ' || count(*) from public.ops_function_acl_snapshot;
select 'default ACL entries now: ' || coalesce(string_agg(pg_get_userbyid(defaclrole) || ':' || defaclobjtype::text || ':' || defaclacl::text, ' ; '), 'none') from pg_default_acl;
ROLLBACK;
\echo ===== AFTER ROLLBACK (no transaction open)
\i C:/Users/DELL/AppData/Local/Temp/claude/d48295bb99944d65/a9035ef1-ceb0-4ce6-ae01-7cd417b7d23e/scratchpad/catalog_digest.sql
