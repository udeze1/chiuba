\pset tuples_only on
\pset format unaligned
\echo === FUNCTIONS (public): signature | owner | secdef | volatility | lang | config | acl | md5(body)
select p.oid::regprocedure::text || ' | ' || pg_get_userbyid(p.proowner) || ' | def=' || p.prosecdef::text || ' | vol=' || p.provolatile::text || ' | ' || l.lanname || ' | cfg=' || coalesce(array_to_string(p.proconfig, ','), '-') || ' | acl=' || coalesce(p.proacl::text, 'NULL') || ' | ' || md5(p.prosrc)
from pg_proc p join pg_namespace n on n.oid = p.pronamespace join pg_language l on l.oid = p.prolang where n.nspname = 'public' order by 1;
\echo === TABLES (public): name | owner | rls | forcerls | acl
select c.relname || ' | ' || pg_get_userbyid(c.relowner) || ' | rls=' || c.relrowsecurity::text || ' | force=' || c.relforcerowsecurity::text || ' | acl=' || coalesce(c.relacl::text, 'NULL') from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind in ('r','p') order by c.relname;
\echo === COLUMNS (public)
select table_name || '.' || column_name || ' ' || data_type || ' null=' || is_nullable || ' def=' || coalesce(column_default, '-') from information_schema.columns where table_schema = 'public' order by table_name, ordinal_position;
\echo === CONSTRAINTS (public)
select conrelid::regclass::text || ' | ' || conname || ' | ' || pg_get_constraintdef(oid) from pg_constraint where connamespace = 'public'::regnamespace order by 1;
\echo === INDEXES (public)
select indexdef from pg_indexes where schemaname = 'public' order by indexname;
\echo === TRIGGERS (public tables): def | enabled
select pg_get_triggerdef(t.oid) || ' | enabled=' || t.tgenabled::text from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_namespace n on n.oid = c.relnamespace where not t.tgisinternal and n.nspname = 'public' order by 1;
\echo === POLICIES (public)
select schemaname || '.' || tablename || ' | ' || policyname || ' | ' || cmd || ' | ' || roles::text || ' | ' || coalesce(qual, '-') || ' | ' || coalesce(with_check, '-') from pg_policies where schemaname = 'public' order by 1;
\echo === ROLE MEMBERSHIPS (authenticator, anon, authenticated, service_role)
select r.rolname || ' bypassrls=' || r.rolbypassrls::text || ' super=' || r.rolsuper::text from pg_roles r where r.rolname in ('authenticator','anon','authenticated','service_role','postgres') order by 1;
