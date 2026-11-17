select jsonb_build_object(
  'fn_exec_authenticated', (select coalesce(jsonb_agg(p.oid::regprocedure::text), '[]'::jsonb) from pg_proc p where p.pronamespace = 'public'::regnamespace and has_function_privilege('authenticated', p.oid, 'EXECUTE')),
  'fn_exec_anon', (select coalesce(jsonb_agg(p.oid::regprocedure::text), '[]'::jsonb) from pg_proc p where p.pronamespace = 'public'::regnamespace and has_function_privilege('anon', p.oid, 'EXECUTE')),
  'protective_trigger_definitions', (select coalesce(jsonb_agg(jsonb_build_object('table', c.relname, 'trigger', t.tgname, 'definition', pg_get_triggerdef(t.oid), 'enabled', t.tgenabled::text) order by c.relname, t.tgname), '[]'::jsonb) from pg_trigger t join pg_class c on c.oid = t.tgrelid where c.relnamespace = 'public'::regnamespace and c.relname in ('accounts','ledger_entries','audit_logs') and not t.tgisinternal),
  'prevent_ledger_mutation_source', (select left(prosrc, 700) from pg_proc where proname = 'prevent_ledger_mutation' and pronamespace = 'public'::regnamespace limit 1),
  'audit_block_mutation_source', (select left(prosrc, 500) from pg_proc where proname = 'audit_block_mutation' and pronamespace = 'public'::regnamespace limit 1),
  'accounts_constraints', (select coalesce(jsonb_agg(conname || ': ' || pg_get_constraintdef(oid)), '[]'::jsonb) from pg_constraint where conrelid = 'public.accounts'::regclass),
  'event_triggers', (select coalesce(jsonb_agg(jsonb_build_object('name', e.evtname, 'event', e.evtevent, 'enabled', e.evtenabled::text)), '[]'::jsonb) from pg_event_trigger e)
) as inspection;
