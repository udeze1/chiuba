-- DAY 49 (PREPARED, NOT RUN): read-only check AFTER the founder Auth account exists and AFTER the harmless identity probe. Nothing may have been created beyond the Auth user itself.
-- Day 51 privacy note: the founder's e-mail address appears here as the placeholder <FOUNDER_EMAIL> (the original text is kept outside the repository). To re-run this script, replace the placeholder with the founder's address in lower case. The query logic is unchanged.
-- Expected: the same counts as q5 (admin_users 111, 5 active, no invitation, no seat assigned, no staff audit rows), and the founder Auth user confirmed with no admin row, no profile and no account.
BEGIN READ ONLY;
SELECT jsonb_pretty(jsonb_build_object('transaction_read_only', current_setting('transaction_read_only'), 'database', current_database(),
  'admin_users', (SELECT jsonb_build_object('total', count(*), 'active', count(*) FILTER (WHERE is_active IS TRUE)) FROM public.admin_users),
  'staff_invitations_total', (SELECT count(*) FROM public.staff_invitations),
  'founder_seats_assigned', (SELECT count(*) FROM public.founder_positions WHERE status = 'assigned' OR admin_user_id IS NOT NULL),
  'staff_audit_rows_last_2_hours', (SELECT count(*) FROM public.audit_logs WHERE action LIKE 'staff_%' AND created_at > now() - interval '2 hours'),
  'founder_auth_user', (SELECT jsonb_build_object('matches', count(*), 'email_confirmed', COALESCE(bool_and(u.email_confirmed_at IS NOT NULL), false), 'banned_or_deleted', COALESCE(bool_or(u.banned_until > now() OR u.deleted_at IS NOT NULL), false),
       'is_anonymous', COALESCE(bool_or(COALESCE(u.is_anonymous, false)), false),
       'has_admin_row', EXISTS (SELECT 1 FROM public.admin_users au WHERE au.user_id IN (SELECT id FROM auth.users WHERE lower(btrim(email)) = '<FOUNDER_EMAIL>')),
       'has_customer_profile', EXISTS (SELECT 1 FROM public.profiles p WHERE p.user_id IN (SELECT id FROM auth.users WHERE lower(btrim(email)) = '<FOUNDER_EMAIL>')),
       'has_customer_account', EXISTS (SELECT 1 FROM public.accounts a WHERE a.owner_id IN (SELECT id FROM auth.users WHERE lower(btrim(email)) = '<FOUNDER_EMAIL>'))) FROM auth.users u WHERE lower(btrim(u.email)) = '<FOUNDER_EMAIL>'),
  'auth_users_total', (SELECT count(*) FROM auth.users),
  'migration_history_pilot_and_day45', (SELECT COALESCE(jsonb_agg(version ORDER BY version), '[]'::jsonb) FROM supabase_migrations.schema_migrations WHERE version IN ('20261122090000', '20261123090000')))) AS day49_v3;
ROLLBACK;
