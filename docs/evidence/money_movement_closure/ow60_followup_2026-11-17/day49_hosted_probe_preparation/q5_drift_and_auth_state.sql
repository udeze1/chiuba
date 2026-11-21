-- DAY 49 q5: READ ONLY. Fingerprints and counts only; no email, id, token or personal row is returned. Detects drift since Day 46 in admin roles, admin users, invitations and Auth.
-- Day 51 privacy note: the founder's e-mail address appears here as the placeholder <FOUNDER_EMAIL> (the original text is kept outside the repository). To re-run this script, replace the placeholder with the founder's address in lower case. The query logic is unchanged.
BEGIN READ ONLY;
SELECT jsonb_pretty(jsonb_build_object(
  'transaction_read_only', current_setting('transaction_read_only'), 'database', current_database(), 'current_user', current_user, 'server_version', current_setting('server_version'),
  'admin_roles_fingerprint', (SELECT jsonb_agg(jsonb_build_object('name', name, 'perm_md5', md5(permissions::text), 'is_wildcard', public.is_wildcard_permissions(permissions)) ORDER BY name, md5(permissions::text)) FROM public.admin_roles),
  'admin_users_state', (SELECT jsonb_build_object('total', count(*), 'active', count(*) FILTER (WHERE is_active IS TRUE), 'latest_created', max(created_at)) FROM public.admin_users),
  'staff_invitations_state', (SELECT jsonb_build_object('total', count(*), 'latest_created', max(created_at)) FROM public.staff_invitations),
  'founder_positions_state', (SELECT COALESCE(jsonb_agg(jsonb_build_object('position', position, 'status', status, 'has_holder', admin_user_id IS NOT NULL) ORDER BY position), '[]'::jsonb) FROM public.founder_positions),
  'auth_users_state', (SELECT jsonb_build_object('total', count(*), 'latest_created', max(created_at), 'latest_sign_in', max(last_sign_in_at), 'founder_email_matches', count(*) FILTER (WHERE lower(btrim(email)) = '<FOUNDER_EMAIL>'),
       'anonymous_users', count(*) FILTER (WHERE COALESCE(is_anonymous, false))) FROM auth.users),
  'auth_users_columns_for_redemption', (SELECT COALESCE(jsonb_agg(column_name ORDER BY column_name), '[]'::jsonb) FROM information_schema.columns WHERE table_schema = 'auth' AND table_name = 'users' AND column_name IN ('id', 'email', 'email_confirmed_at', 'banned_until', 'deleted_at', 'is_anonymous')),
  'customer_identity_for_founder_email', (SELECT jsonb_build_object('profiles', (SELECT count(*) FROM public.profiles p WHERE p.user_id IN (SELECT id FROM auth.users WHERE lower(btrim(email)) = '<FOUNDER_EMAIL>')),
       'accounts', (SELECT count(*) FROM public.accounts a WHERE a.owner_id IN (SELECT id FROM auth.users WHERE lower(btrim(email)) = '<FOUNDER_EMAIL>'))) ),
  'migration_history_head', (SELECT jsonb_agg(version ORDER BY version DESC) FROM (SELECT version FROM supabase_migrations.schema_migrations ORDER BY version DESC LIMIT 4) m),
  'pilot_and_day45_applied_markers', jsonb_build_object('history_20261122090000', EXISTS (SELECT 1 FROM supabase_migrations.schema_migrations WHERE version = '20261122090000'), 'history_20261123090000', EXISTS (SELECT 1 FROM supabase_migrations.schema_migrations WHERE version = '20261123090000'),
       'staff_whoami', to_regprocedure('public.staff_whoami()') IS NOT NULL, 'staff_accept_invitation', to_regprocedure('public.staff_accept_invitation(text)') IS NOT NULL),
  'jwt_related_settings_visible', (SELECT COALESCE(jsonb_agg(name ORDER BY name), '[]'::jsonb) FROM pg_settings WHERE name IN ('request.jwt.claims', 'request.jwt.claim.sub'))
)) AS day49_q5;
ROLLBACK;
