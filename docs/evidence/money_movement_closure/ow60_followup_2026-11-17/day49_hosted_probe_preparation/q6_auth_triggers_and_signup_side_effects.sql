-- DAY 49 q6: READ ONLY. Catalogue metadata only. Does creating an Auth user fire anything that would create a customer identity (profile / wallet) for the founder?
BEGIN READ ONLY;
SELECT jsonb_pretty(jsonb_build_object(
  'transaction_read_only', current_setting('transaction_read_only'), 'database', current_database(), 'current_user', current_user,
  'triggers_on_auth_users', (SELECT COALESCE(jsonb_agg(jsonb_build_object('trigger', t.tgname, 'enabled', t.tgenabled, 'function', p.proname, 'function_schema', n.nspname, 'timing_events', pg_get_triggerdef(t.oid)) ORDER BY t.tgname), '[]'::jsonb)
       FROM pg_trigger t JOIN pg_proc p ON p.oid = t.tgfoid JOIN pg_namespace n ON n.oid = p.pronamespace WHERE t.tgrelid = 'auth.users'::regclass AND NOT t.tgisinternal),
  'triggers_on_auth_identities_and_sessions', (SELECT COALESCE(jsonb_agg(jsonb_build_object('table', c.relname, 'trigger', t.tgname)), '[]'::jsonb) FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'auth' AND c.relname <> 'users' AND NOT t.tgisinternal),
  'public_functions_mentioning_auth_users_insert', (SELECT COALESCE(jsonb_agg(p.proname ORDER BY p.proname), '[]'::jsonb) FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.prosecdef AND p.prosrc ~* 'new\.id' AND p.prosrc ~* 'insert into public\.(users|profiles|accounts)'),
  'public_users_profiles_accounts_triggers', (SELECT COALESCE(jsonb_agg(jsonb_build_object('table', c.relname, 'trigger', t.tgname) ORDER BY c.relname, t.tgname), '[]'::jsonb) FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid WHERE c.relnamespace = 'public'::regnamespace AND c.relname IN ('users', 'profiles', 'accounts') AND NOT t.tgisinternal),
  'auth_users_total', (SELECT count(*) FROM auth.users)
)) AS day49_q6;
ROLLBACK;
