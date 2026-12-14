select jsonb_build_object(
  'identity', jsonb_build_object('db', current_database(), 'session_user', session_user),
  'tables', (select coalesce(jsonb_agg(jsonb_build_object(
      'table', c.relname, 'owner', pg_get_userbyid(c.relowner), 'rls', c.relrowsecurity, 'relacl', coalesce(c.relacl::text, 'NULL'),
      'effective_service_role', (select jsonb_object_agg(pp, has_table_privilege('service_role', c.oid, pp)) from unnest(array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']) pp),
      'effective_authenticated', (select coalesce(string_agg(pp, ','), 'none') from unnest(array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE']) pp where has_table_privilege('authenticated', c.oid, pp)),
      'effective_anon', (select coalesce(string_agg(pp, ','), 'none') from unnest(array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE']) pp where has_table_privilege('anon', c.oid, pp)),
      'column_level_acl_rows', (select count(*) from pg_attribute a where a.attrelid = c.oid and a.attacl is not null),
      'policies', (select coalesce(jsonb_agg(p.policyname || ' [' || p.cmd || ' ' || p.roles::text || ']'), '[]'::jsonb) from pg_policies p where p.schemaname = 'public' and p.tablename = c.relname),
      'triggers', (select coalesce(jsonb_agg(t.tgname || ' :: ' || regexp_replace(pg_get_triggerdef(t.oid), '^CREATE (CONSTRAINT )?TRIGGER [^ ]+ ', '') order by t.tgname), '[]'::jsonb) from pg_trigger t where t.tgrelid = c.oid and not t.tgisinternal),
      'check_constraints', (select coalesce(jsonb_agg(left(pg_get_constraintdef(k.oid), 160)), '[]'::jsonb) from pg_constraint k where k.conrelid = c.oid and k.contype = 'c'),
      'row_count', (select reltuples::bigint from pg_class where oid = c.oid)
    ) order by c.relname), '[]'::jsonb) from pg_class c where c.relnamespace = 'public'::regnamespace and c.relname in ('transactions','treasury_accounts','liquidity_events','settlement_reserves','settlement_forecasts','liquidity_health_snapshots')),
  'functions_that_write_treasury_or_transactions', (select coalesce(jsonb_agg(jsonb_build_object('function', p.oid::regprocedure::text, 'security_definer', p.prosecdef,
        'writes', concat_ws(',', case when p.prosrc ~* '(update|insert\s+into|delete\s+from)\s+(public\.)?transactions\y' then 'transactions' end, case when p.prosrc ~* '(update|insert\s+into|delete\s+from)\s+(public\.)?treasury_accounts\y' then 'treasury_accounts' end)) order by p.proname), '[]'::jsonb)
      from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prokind = 'f' and p.prosrc ~* '(update|insert\s+into|delete\s+from)\s+(public\.)?(transactions|treasury_accounts)\y'),
  'treasury_accounts_rows', (select coalesce(jsonb_agg(jsonb_build_object('type', account_type, 'status', status, 'balance', balance, 'currency', currency)), '[]'::jsonb) from public.treasury_accounts),
  'transactions_status_flip_guards', (select coalesce(jsonb_agg(t.tgname), '[]'::jsonb) from pg_trigger t where t.tgrelid = 'public.transactions'::regclass and not t.tgisinternal)
) as inspection;
