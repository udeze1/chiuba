-- DAY 38: PREPARED, NOT RUN. Addendum to Day 37's hosted_readonly_checks_PREPARED_NOT_RUN.sql: the read-only facts Day 38's analysis could not get offline (function owners, default privileges, exposed schemas, which functions API roles can execute).
-- Same rules: ONE read-only transaction, SELECT only, nothing written, counts/booleans/names of database objects only (no emails, user ids, tokens). Needs an approved READ-ONLY access method first (the Supabase CLI is excluded in A1).
BEGIN READ ONLY;
SELECT jsonb_pretty(jsonb_build_object(
  'transaction_read_only', current_setting('transaction_read_only'),
  'database', current_database(),
  -- owners / SECURITY DEFINER / search_path / ACL of the existing staff functions and any pre-existing pilot-named object
  'staff_functions', (SELECT COALESCE(jsonb_agg(jsonb_build_object('fn', p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')', 'owner', pg_get_userbyid(p.proowner), 'secdef', p.prosecdef, 'config', p.proconfig, 'acl', p.proacl::text) ORDER BY p.proname), '[]'::jsonb)
      FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname IN ('revoke_staff_access','change_staff_role','update_role_permissions','active_owner_count','accept_staff_invitation','is_wildcard_permissions','staff_actor','staff_whoami','staff_revoke_member')),
  -- attributes of the roles that would own / call the new functions
  'roles', (SELECT jsonb_agg(jsonb_build_object('role', rolname, 'super', rolsuper, 'bypassrls', rolbypassrls, 'login', rolcanlogin, 'inherit', rolinherit) ORDER BY rolname) FROM pg_roles WHERE rolname IN ('postgres','supabase_admin','authenticator','anon','authenticated','service_role') OR rolname LIKE 'cli_login%'),
  -- default privileges that would give API roles EXECUTE on NEW public functions (the migration's explicit REVOKE overrides them, but the facts should be on record)
  'default_acl_public', (SELECT COALESCE(jsonb_agg(jsonb_build_object('for_role', pg_get_userbyid(d.defaclrole), 'objtype', d.defaclobjtype, 'acl', d.defaclacl::text)), '[]'::jsonb) FROM pg_default_acl d WHERE d.defaclnamespace = 'public'::regnamespace OR d.defaclnamespace = 0),
  -- schemas PostgREST exposes (role-level settings of authenticator)
  'authenticator_settings', (SELECT COALESCE(jsonb_agg(s.setconfig), '[]'::jsonb) FROM pg_db_role_setting s JOIN pg_roles r ON r.oid = s.setrole WHERE r.rolname = 'authenticator'),
  -- EVERY function in public that anon or authenticated can execute (names only): the set of things a direct caller can reach
  'executable_by_anon_or_authenticated', (SELECT COALESCE(jsonb_agg(p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')' ORDER BY p.proname), '[]'::jsonb)
      FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.prokind = 'f' AND (has_function_privilege('anon', p.oid, 'EXECUTE') OR has_function_privilege('authenticated', p.oid, 'EXECUTE'))),
  -- functions that could let a caller write the claims setting (set_config on request.* or dynamic SQL) among those
  'executable_functions_using_set_config_or_dynamic_sql', (SELECT COALESCE(jsonb_agg(p.proname ORDER BY p.proname), '[]'::jsonb)
      FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.prokind = 'f' AND (has_function_privilege('anon', p.oid, 'EXECUTE') OR has_function_privilege('authenticated', p.oid, 'EXECUTE')) AND (p.prosrc ILIKE '%set_config%' OR p.prosrc ~* '\mEXECUTE\M')),
  -- who may write the audit tables the pilot inserts into, and whether the owner role can
  'audit_table_triggers', (SELECT COALESCE(jsonb_agg(jsonb_build_object('table', c.relname, 'trigger', t.tgname, 'enabled', t.tgenabled)), '[]'::jsonb) FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid WHERE NOT t.tgisinternal AND c.relnamespace = 'public'::regnamespace AND c.relname IN ('admin_users','audit_logs','admin_actions','founder_positions')),
  -- the migration history head (to confirm ordering) and the current state of the three Stage 2/3 tables' counts
  'migration_history_tail', (SELECT COALESCE(jsonb_agg(version ORDER BY version DESC), '[]'::jsonb) FROM (SELECT version FROM supabase_migrations.schema_migrations ORDER BY version DESC LIMIT 5) m)
)) AS day38_addendum_facts;
ROLLBACK;
