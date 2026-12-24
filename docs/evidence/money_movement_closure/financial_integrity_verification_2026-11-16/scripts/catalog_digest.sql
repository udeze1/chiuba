\pset tuples_only on
\pset format unaligned
select 'database=' || current_database();
select 'functions(public)=' || count(*) || ' acl_md5=' || md5(string_agg(p.oid::regprocedure::text || '|' || pg_get_userbyid(p.proowner) || '|' || p.prosecdef::text || '|' || coalesce(array_to_string(p.proconfig, ','), '') || '|' || coalesce(p.proacl::text, 'NULL') || '|' || md5(p.prosrc), E'\n' order by p.oid::regprocedure::text)) from pg_proc p where p.pronamespace = 'public'::regnamespace;
select 'default_acl=' || coalesce(string_agg(pg_get_userbyid(defaclrole) || ':' || defaclnamespace::regnamespace::text || ':' || defaclobjtype::text || ':' || defaclacl::text, ' ; ' order by 1), 'none') from pg_default_acl;
select 'tables_acl_md5=' || md5(string_agg(c.relname || '|' || coalesce(c.relacl::text, 'NULL'), E'\n' order by c.relname)) || ' tables=' || count(*) from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r','p','v','m','S');
select 'ops_function_acl_snapshot exists=' || (to_regclass('public.ops_function_acl_snapshot') is not null)::text;
select 'triggers_md5=' || md5(string_agg(pg_get_triggerdef(t.oid) || t.tgenabled::text, E'\n' order by t.oid::text)) from pg_trigger t join pg_class c on c.oid = t.tgrelid where c.relnamespace = 'public'::regnamespace and not t.tgisinternal;
