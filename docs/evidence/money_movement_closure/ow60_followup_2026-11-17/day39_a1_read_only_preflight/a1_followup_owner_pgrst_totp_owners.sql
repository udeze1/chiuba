-- DAY 39 A1 follow-up (written after reading q1-q3). READ ONLY. BEGIN READ ONLY; SELECT; ROLLBACK. Counts/booleans/role names only; no user ids, emails or factor ids.
BEGIN READ ONLY;
SELECT jsonb_pretty(jsonb_build_object(
  'transaction_read_only', current_setting('transaction_read_only'),
  'session_user', session_user, 'current_user', current_user,
  -- who owns objects in public today (new objects created in this session would be owned by current_user when it is allowed to own them)
  'public_function_owners', (SELECT jsonb_object_agg(o, n) FROM (SELECT pg_get_userbyid(proowner) AS o, count(*) AS n FROM pg_proc WHERE pronamespace = 'public'::regnamespace GROUP BY 1) s),
  'public_table_owners', (SELECT jsonb_object_agg(o, n) FROM (SELECT pg_get_userbyid(relowner) AS o, count(*) AS n FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relkind IN ('r','p') GROUP BY 1) s),
  'objects_owned_by_cli_login_role_in_public', (SELECT count(*) FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace AND pg_get_userbyid(c.relowner) LIKE 'cli_login%') + (SELECT count(*) FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND pg_get_userbyid(p.proowner) LIKE 'cli_login%'),
  -- is the current user allowed to create functions in public and is it a member of postgres (so that created objects belong to postgres)
  'current_user_can_create_in_public', has_schema_privilege(current_user, 'public', 'CREATE'),
  'session_user_is_member_of_postgres', pg_has_role(session_user, 'postgres', 'MEMBER'),
  -- PostgREST configuration that lives in the database (exposed schemas are usually pgrst.db_schemas on the authenticator role; absent => configured elsewhere)
  'pgrst_settings_anywhere', (SELECT COALESCE(jsonb_agg(jsonb_build_object('role', COALESCE((SELECT rolname FROM pg_roles WHERE oid = s.setrole), '(all)'), 'db_is_set', s.setdatabase <> 0, 'keys', (SELECT jsonb_agg(split_part(x, '=', 1)) FROM unnest(s.setconfig) x WHERE x ILIKE 'pgrst.%'))), '[]'::jsonb) FROM pg_db_role_setting s WHERE EXISTS (SELECT 1 FROM unnest(s.setconfig) x WHERE x ILIKE 'pgrst.%')),
  'api_schemas_that_exist', (SELECT jsonb_agg(nspname ORDER BY nspname) FROM pg_namespace WHERE nspname IN ('public','graphql_public','api','private')),
  'anon_authenticated_usage_on_public', jsonb_build_object('anon', has_schema_privilege('anon', 'public', 'USAGE'), 'authenticated', has_schema_privilege('authenticated', 'public', 'USAGE')),
  -- who owns the 6 verified TOTP factors (aggregate categories only)
  'totp_factor_owner_categories', (SELECT jsonb_build_object(
      'factors_total', count(*),
      'owner_has_active_admin_row', count(*) FILTER (WHERE EXISTS (SELECT 1 FROM public.admin_users au WHERE au.user_id = f.user_id AND au.is_active IS TRUE)),
      'owner_has_only_inactive_admin_rows', count(*) FILTER (WHERE EXISTS (SELECT 1 FROM public.admin_users au WHERE au.user_id = f.user_id AND au.is_active IS NOT TRUE) AND NOT EXISTS (SELECT 1 FROM public.admin_users au WHERE au.user_id = f.user_id AND au.is_active IS TRUE)),
      'owner_has_no_admin_row', count(*) FILTER (WHERE NOT EXISTS (SELECT 1 FROM public.admin_users au WHERE au.user_id = f.user_id)),
      'distinct_owners', count(DISTINCT f.user_id)) FROM auth.mfa_factors f WHERE f.factor_type = 'totp' AND f.status = 'verified'),
  -- the two active wildcard holders: do they hold ANY mfa factor row, and are they the holders of the two founder seats (seat rows point at record ids)
  'founder_seats', (SELECT COALESCE(jsonb_agg(jsonb_build_object('status', fp.status, 'seat_has_holder', fp.admin_user_id IS NOT NULL, 'holder_row_active', COALESCE((SELECT au.is_active IS TRUE FROM public.admin_users au WHERE au.id = fp.admin_user_id), false))), '[]'::jsonb) FROM public.founder_positions fp)
)) AS day39_followup;
ROLLBACK;
