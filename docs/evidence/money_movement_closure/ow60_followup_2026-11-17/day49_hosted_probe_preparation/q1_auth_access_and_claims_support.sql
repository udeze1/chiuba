-- DAY 49 (identical to Day 46 for a like-for-like comparison) q1: READ ONLY. Auth-table access for the function owner + platform support for JWT claims. Aggregate counts / booleans / names of objects only. No user id, email, token or factor is selected.
BEGIN READ ONLY;
SELECT jsonb_pretty(jsonb_build_object(
  'transaction_read_only', current_setting('transaction_read_only'), 'database', current_database(), 'server_version', current_setting('server_version'), 'session_user', session_user, 'current_user', current_user,
  'in_recovery', pg_is_in_recovery(),
  'owner_role', (SELECT jsonb_build_object('rolsuper', rolsuper, 'rolbypassrls', rolbypassrls, 'rolcreaterole', rolcreaterole) FROM pg_roles WHERE rolname = 'postgres'),
  'current_user_attrs', (SELECT jsonb_build_object('rolsuper', rolsuper, 'rolbypassrls', rolbypassrls) FROM pg_roles WHERE rolname = current_user),
  -- can the role that WOULD own the migration's functions (postgres) read what accept_staff_core reads?
  'postgres_auth_schema_usage', has_schema_privilege('postgres', 'auth', 'USAGE'),
  'postgres_privileges_on_auth_users', jsonb_build_object('table_select', has_table_privilege('postgres', 'auth.users', 'SELECT'),
     'id', has_column_privilege('postgres', 'auth.users', 'id', 'SELECT'), 'email', has_column_privilege('postgres', 'auth.users', 'email', 'SELECT'),
     'email_confirmed_at', has_column_privilege('postgres', 'auth.users', 'email_confirmed_at', 'SELECT')),
  'auth_users_owner', (SELECT pg_get_userbyid(relowner) FROM pg_class WHERE oid = 'auth.users'::regclass),
  'auth_users_rls', (SELECT jsonb_build_object('enabled', relrowsecurity, 'forced', relforcerowsecurity) FROM pg_class WHERE oid = 'auth.users'::regclass),
  'auth_users_policies', (SELECT count(*) FROM pg_policy WHERE polrelid = 'auth.users'::regclass),
  'auth_users_required_columns_present', (SELECT jsonb_object_agg(c, EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'auth' AND table_name = 'users' AND column_name = c)) FROM unnest(ARRAY['id','email','email_confirmed_at','deleted_at','banned_until','is_anonymous']) c),
  -- run the EXACT shape of the migration's identity query against ONE arbitrary row and report only whether it returned a row and whether to_jsonb exposes the optional columns
  'migration_query_shape_executes', (SELECT jsonb_build_object('row_returned', count(*) = 1, 'jsonb_has_deleted_at_key', COALESCE(bool_and(j ? 'deleted_at'), false), 'jsonb_has_banned_until_key', COALESCE(bool_and(j ? 'banned_until'), false))
       FROM (SELECT u.id, u.email, u.email_confirmed_at, to_jsonb(u) AS j FROM auth.users u LIMIT 1) s),
  'auth_users_aggregates', (SELECT jsonb_build_object('total', count(*), 'email_confirmed', count(*) FILTER (WHERE email_confirmed_at IS NOT NULL), 'email_unconfirmed', count(*) FILTER (WHERE email_confirmed_at IS NULL),
       'deleted_flagged', count(*) FILTER (WHERE (to_jsonb(u) ->> 'deleted_at') IS NOT NULL), 'banned_now', count(*) FILTER (WHERE (to_jsonb(u) ->> 'banned_until') IS NOT NULL AND (to_jsonb(u) ->> 'banned_until')::timestamptz > now()),
       'anonymous', count(*) FILTER (WHERE (to_jsonb(u) ->> 'is_anonymous') = 'true')) FROM auth.users u),
  -- existing hosted SECURITY DEFINER functions that already read auth.users (names, owners, search_path only)
  'existing_definer_functions_reading_auth_users', (SELECT COALESCE(jsonb_agg(jsonb_build_object('fn', n.nspname || '.' || p.proname, 'owner', pg_get_userbyid(p.proowner), 'secdef', p.prosecdef, 'config', p.proconfig) ORDER BY n.nspname, p.proname), '[]'::jsonb)
       FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.prosecdef AND p.prosrc ~* 'auth\.users'),
  'auth_schema_helpers', (SELECT COALESCE(jsonb_agg(jsonb_build_object('fn', p.proname, 'owner', pg_get_userbyid(p.proowner), 'def_mentions_jwt_claims_guc', p.prosrc ~* 'request\.jwt\.claim', 'def_mentions_sub', p.prosrc ~* 'sub', 'def_mentions_role', p.prosrc ~* 'role') ORDER BY p.proname), '[]'::jsonb)
       FROM pg_proc p WHERE p.pronamespace = 'auth'::regnamespace AND p.proname IN ('uid', 'jwt', 'role', 'email')),
  'auth_jwt_body_uses_claims_guc_then_claim', (SELECT p.prosrc ~* 'request\.jwt\.claims' FROM pg_proc p WHERE p.pronamespace = 'auth'::regnamespace AND p.proname = 'jwt' LIMIT 1),
  -- API roles and how requests reach them
  'api_roles', (SELECT jsonb_agg(jsonb_build_object('role', rolname, 'login', rolcanlogin, 'bypassrls', rolbypassrls, 'inherit', rolinherit) ORDER BY rolname) FROM pg_roles WHERE rolname IN ('anon', 'authenticated', 'service_role', 'authenticator', 'supabase_auth_admin')),
  'authenticator_member_of', (SELECT jsonb_agg(pg_get_userbyid(m.roleid) ORDER BY pg_get_userbyid(m.roleid)) FROM pg_auth_members m WHERE m.member = 'authenticator'::regrole),
  'authenticator_role_settings', (SELECT COALESCE(jsonb_agg(s ORDER BY s), '[]'::jsonb) FROM (SELECT split_part(unnest(setconfig), '=', 1) AS s FROM pg_db_role_setting WHERE setrole = 'authenticator'::regrole) x),
  'authenticated_role_settings', (SELECT COALESCE(jsonb_agg(s ORDER BY s), '[]'::jsonb) FROM (SELECT split_part(unnest(setconfig), '=', 1) AS s FROM pg_db_role_setting WHERE setrole = 'authenticated'::regrole) x),
  -- evidence in hosted objects that the platform really delivers claims: policies / functions that already read the claim GUC or auth.jwt()/auth.uid() (counts and key names only, no data)
  'policies_using_auth_functions', (SELECT jsonb_build_object('total_policies', count(*), 'using_auth_uid', count(*) FILTER (WHERE COALESCE(pg_get_expr(polqual, polrelid), '') || COALESCE(pg_get_expr(polwithcheck, polrelid), '') ~* 'auth\.uid\(\)'),
       'using_auth_jwt', count(*) FILTER (WHERE COALESCE(pg_get_expr(polqual, polrelid), '') || COALESCE(pg_get_expr(polwithcheck, polrelid), '') ~* 'auth\.jwt\(\)'),
       'mentions_aal', count(*) FILTER (WHERE COALESCE(pg_get_expr(polqual, polrelid), '') || COALESCE(pg_get_expr(polwithcheck, polrelid), '') ~* 'aal')) FROM pg_policy),
  'public_functions_reading_claim_guc', (SELECT COALESCE(jsonb_agg(p.proname ORDER BY p.proname), '[]'::jsonb) FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.prosrc ~* 'request\.jwt'),
  'mfa_tables_present', (SELECT jsonb_agg(c.relname ORDER BY c.relname) FROM pg_class c WHERE c.relnamespace = 'auth'::regnamespace AND c.relname LIKE 'mfa_%'),
  'auth_sessions_has_aal_column', EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'auth' AND table_name = 'sessions' AND column_name = 'aal'),
  'verified_totp_factor_count', (SELECT count(*) FROM auth.mfa_factors WHERE factor_type = 'totp' AND status = 'verified'),
  'sessions_by_aal', (SELECT COALESCE(jsonb_object_agg(COALESCE(aal::text, 'null'), n), '{}'::jsonb) FROM (SELECT aal, count(*) n FROM auth.sessions GROUP BY aal) s)
)) AS day46_q1;
ROLLBACK;
