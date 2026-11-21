-- DAY 49 (identical to Day 46 for a like-for-like comparison) q3: READ ONLY. Hosted definitions of the objects the Day 36 / Day 45 migrations touch, to compare with the repository and the local disposable database. Catalog metadata only; no table data.
BEGIN READ ONLY;
SELECT jsonb_pretty(jsonb_build_object(
  'transaction_read_only', current_setting('transaction_read_only'), 'database', current_database(), 'current_user', current_user,
  -- body hash + owner + secdef + config + ACL of the five legacy functions and helpers (md5(prosrc) is the same measure used in the local function inventories)
  'functions', (SELECT jsonb_agg(jsonb_build_object('sig', p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')', 'md5_prosrc', md5(p.prosrc), 'owner', pg_get_userbyid(p.proowner), 'secdef', p.prosecdef,
         'config', COALESCE(p.proconfig::text, ''), 'acl', COALESCE(p.proacl::text, ''), 'volatility', p.provolatile) ORDER BY p.proname)
       FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname IN ('accept_staff_invitation', 'revoke_staff_access', 'change_staff_role', 'update_role_permissions', 'active_owner_count', 'is_wildcard_permissions', 'staff_actor', 'staff_whoami', 'staff_revoke_member')),
  -- every other public function an API role can execute (the exposure surface that must not grow)
  'api_executable_public_functions', (SELECT COALESCE(jsonb_agg(jsonb_build_object('sig', p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')', 'anon', has_function_privilege('anon', p.oid, 'EXECUTE'), 'authenticated', has_function_privilege('authenticated', p.oid, 'EXECUTE')) ORDER BY p.proname), '[]'::jsonb)
       FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND (has_function_privilege('anon', p.oid, 'EXECUTE') OR has_function_privilege('authenticated', p.oid, 'EXECUTE'))),
  'default_acl', (SELECT COALESCE(jsonb_agg(jsonb_build_object('for_role', pg_get_userbyid(d.defaclrole), 'schema', COALESCE(n.nspname, '(all)'), 'objtype', d.defaclobjtype::text, 'acl', d.defaclacl::text) ORDER BY 1), '[]'::jsonb)
       FROM pg_default_acl d LEFT JOIN pg_namespace n ON n.oid = d.defaclnamespace),
  'tables', (SELECT jsonb_object_agg(t, jsonb_build_object(
       'owner', (SELECT pg_get_userbyid(relowner) FROM pg_class WHERE oid = ('public.' || t)::regclass),
       'rls_enabled', (SELECT relrowsecurity FROM pg_class WHERE oid = ('public.' || t)::regclass),
       'columns', (SELECT jsonb_agg(a.attname || ' ' || format_type(a.atttypid, a.atttypmod) || CASE WHEN a.attnotnull THEN ' NOT NULL' ELSE '' END || COALESCE(' DEFAULT ' || pg_get_expr(d.adbin, d.adrelid), '') ORDER BY a.attnum)
            FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum WHERE a.attrelid = ('public.' || t)::regclass AND a.attnum > 0 AND NOT a.attisdropped),
       'constraints', (SELECT COALESCE(jsonb_agg(conname || ': ' || pg_get_constraintdef(oid) ORDER BY conname), '[]'::jsonb) FROM pg_constraint WHERE conrelid = ('public.' || t)::regclass),
       'indexes', (SELECT COALESCE(jsonb_agg(indexdef ORDER BY indexname), '[]'::jsonb) FROM pg_indexes WHERE schemaname = 'public' AND tablename = t),
       'triggers', (SELECT COALESCE(jsonb_agg(pg_get_triggerdef(oid) ORDER BY tgname), '[]'::jsonb) FROM pg_trigger WHERE tgrelid = ('public.' || t)::regclass AND NOT tgisinternal),
       'api_table_privileges', jsonb_build_object('anon', (SELECT COALESCE(jsonb_agg(privilege_type), '[]'::jsonb) FROM information_schema.role_table_grants WHERE table_schema = 'public' AND table_name = t AND grantee = 'anon'),
            'authenticated', (SELECT COALESCE(jsonb_agg(privilege_type), '[]'::jsonb) FROM information_schema.role_table_grants WHERE table_schema = 'public' AND table_name = t AND grantee = 'authenticated'),
            'service_role', (SELECT COALESCE(jsonb_agg(privilege_type ORDER BY privilege_type), '[]'::jsonb) FROM information_schema.role_table_grants WHERE table_schema = 'public' AND table_name = t AND grantee = 'service_role'))))
       FROM unnest(ARRAY['admin_users', 'admin_roles', 'founder_positions', 'staff_invitations', 'audit_logs', 'admin_actions']) t),
  'audit_triggers_function_names', (SELECT COALESCE(jsonb_agg(p.proname ORDER BY p.proname), '[]'::jsonb) FROM pg_trigger t JOIN pg_proc p ON p.oid = t.tgfoid WHERE t.tgrelid IN ('public.audit_logs'::regclass, 'public.admin_actions'::regclass) AND NOT t.tgisinternal),
  'migration_history_head', (SELECT jsonb_agg(version ORDER BY version DESC) FROM (SELECT version FROM supabase_migrations.schema_migrations ORDER BY version DESC LIMIT 8) m),
  'history_has_20261110120000_20261121100000_20261121090000', (SELECT jsonb_object_agg(v, EXISTS (SELECT 1 FROM supabase_migrations.schema_migrations WHERE version = v)) FROM unnest(ARRAY['20261110120000', '20261121090000', '20261121100000', '20261122090000', '20261123090000']) v),
  'exposed_schema_settings_in_db', (SELECT COALESCE(jsonb_agg(jsonb_build_object('role', COALESCE((SELECT rolname FROM pg_roles WHERE oid = s.setrole), '(all)'), 'keys', (SELECT jsonb_agg(split_part(c, '=', 1)) FROM unnest(s.setconfig) c WHERE c ~* '^pgrst')) ), '[]'::jsonb)
       FROM pg_db_role_setting s WHERE EXISTS (SELECT 1 FROM unnest(s.setconfig) c WHERE c ~* '^pgrst')),
  'pg_extensions_relevant', (SELECT jsonb_agg(extname || ' ' || extversion ORDER BY extname) FROM pg_extension WHERE extname IN ('pgcrypto', 'pg_graphql', 'pg_net', 'supabase_vault', 'pg_stat_statements'))
)) AS day46_q3;
ROLLBACK;
