-- DAY 49 (identical to Day 46 for a like-for-like comparison) q2: READ ONLY. Every Day 36 and Day 45 migration precondition, as aggregate counts. No user id, email or token is selected (booleans/counts only; the founder's own address is compared inside the query, never returned).
-- Day 51 privacy note: the founder's e-mail address appears here as the placeholder <FOUNDER_EMAIL> (the original text is kept outside the repository). To re-run this script, replace the placeholder with the founder's address in lower case. The query logic is unchanged.
BEGIN READ ONLY;
SELECT jsonb_pretty(jsonb_build_object(
  'transaction_read_only', current_setting('transaction_read_only'), 'database', current_database(), 'current_user', current_user,
  -- ── Day 36 preconditions ──
  'admin_users', (SELECT jsonb_build_object('total', count(*), 'active_is_true', count(*) FILTER (WHERE is_active IS TRUE), 'is_active_null', count(*) FILTER (WHERE is_active IS NULL), 'inactive', count(*) FILTER (WHERE is_active IS FALSE),
       'active_without_role', count(*) FILTER (WHERE is_active IS TRUE AND role_id IS NULL),
       'active_role_row_missing', count(*) FILTER (WHERE is_active IS TRUE AND role_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.admin_roles r WHERE r.id = au.role_id)),
       'active_role_permissions_not_object', count(*) FILTER (WHERE is_active IS TRUE AND EXISTS (SELECT 1 FROM public.admin_roles r WHERE r.id = au.role_id AND jsonb_typeof(r.permissions) <> 'object')),
       'active_without_auth_user', count(*) FILTER (WHERE is_active IS TRUE AND NOT EXISTS (SELECT 1 FROM auth.users u WHERE u.id = au.user_id)),
       'active_auth_email_unconfirmed', count(*) FILTER (WHERE is_active IS TRUE AND EXISTS (SELECT 1 FROM auth.users u WHERE u.id = au.user_id AND u.email_confirmed_at IS NULL))) FROM public.admin_users au),
  'duplicate_active_user_ids', (SELECT count(*) FROM (SELECT user_id FROM public.admin_users WHERE is_active IS TRUE GROUP BY user_id HAVING count(*) > 1) d),
  'pilot_objects_present', jsonb_build_object('staff_actor', to_regprocedure('public.staff_actor()') IS NOT NULL, 'staff_whoami', to_regprocedure('public.staff_whoami()') IS NOT NULL,
       'staff_revoke_member', to_regprocedure('public.staff_revoke_member(uuid,text)') IS NOT NULL, 'one_active_index', to_regclass('public.admin_users_one_active_per_user') IS NOT NULL),
  -- ── Day 45 preconditions ──
  'founder_positions', (SELECT jsonb_build_object('rows', count(*), 'by_status', COALESCE(jsonb_object_agg(status, n), '{}'::jsonb)) FROM (SELECT status, count(*) n FROM public.founder_positions GROUP BY status) s),
  'founder_positions_detail', (SELECT COALESCE(jsonb_agg(jsonb_build_object('position', position, 'status', status, 'has_holder', admin_user_id IS NOT NULL) ORDER BY position), '[]'::jsonb) FROM public.founder_positions),
  'seat_holders_duplicate_admin', (SELECT count(*) FROM (SELECT admin_user_id FROM public.founder_positions WHERE admin_user_id IS NOT NULL GROUP BY 1 HAVING count(*) > 1) d),
  'seat_holders_not_active_founder_owner', (SELECT count(*) FROM public.founder_positions fp WHERE fp.status = 'assigned' AND NOT EXISTS (SELECT 1 FROM public.admin_users au JOIN public.admin_roles r ON r.id = au.role_id WHERE au.id = fp.admin_user_id AND au.is_active IS TRUE AND r.name = 'founder_owner' AND r.permissions = '{"*": true}'::jsonb)),
  'seat_holder_points_to_missing_admin', (SELECT count(*) FROM public.founder_positions fp WHERE fp.admin_user_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.admin_users au WHERE au.id = fp.admin_user_id)),
  'founder_owner_roles', (SELECT jsonb_build_object('count', count(*), 'exact_wildcard_true', count(*) FILTER (WHERE permissions = '{"*": true}'::jsonb), 'not_exact', count(*) FILTER (WHERE permissions IS DISTINCT FROM '{"*": true}'::jsonb),
       'orgs_with_more_than_one', (SELECT count(*) FROM (SELECT org_id FROM public.admin_roles WHERE name = 'founder_owner' GROUP BY org_id HAVING count(*) > 1) d),
       'active_holders', (SELECT count(*) FROM public.admin_users au JOIN public.admin_roles r2 ON r2.id = au.role_id WHERE r2.name = 'founder_owner' AND au.is_active IS TRUE)) FROM public.admin_roles WHERE name = 'founder_owner'),
  'roles_summary', (SELECT jsonb_build_object('total', count(*), 'wildcard_roles', count(*) FILTER (WHERE public.is_wildcard_permissions(permissions)), 'distinct_orgs', count(DISTINCT org_id)) FROM public.admin_roles),
  'role_template_names_present', (SELECT COALESCE(jsonb_agg(name ORDER BY name), '[]'::jsonb) FROM public.admin_roles WHERE name IN ('founder_owner', 'operations', 'finance_reconciliation', 'compliance_investigation', 'read_only_auditor')),
  'active_wildcard_holders', (SELECT count(*) FROM public.admin_users au JOIN public.admin_roles r ON r.id = au.role_id WHERE au.is_active IS TRUE AND public.is_wildcard_permissions(r.permissions)),
  'staff_invitations', (SELECT jsonb_build_object('total', count(*), 'by_status', COALESCE((SELECT jsonb_object_agg(status, n) FROM (SELECT status, count(*) n FROM public.staff_invitations GROUP BY status) s), '{}'::jsonb),
       'violating_expiry_window', count(*) FILTER (WHERE NOT (expires_at > created_at AND expires_at <= created_at + interval '168 hours')),
       'pending_total', count(*) FILTER (WHERE status = 'pending'), 'pending_and_unexpired', count(*) FILTER (WHERE status = 'pending' AND expires_at > now()),
       'pending_unexpired_for_a_seat', count(*) FILTER (WHERE status = 'pending' AND expires_at > now() AND position IS NOT NULL),
       'with_pending_whose_email_has_auth_user', count(*) FILTER (WHERE status = 'pending' AND EXISTS (SELECT 1 FROM auth.users u WHERE lower(btrim(u.email)) = lower(btrim(invited_email))))) FROM public.staff_invitations),
  'existing_new_objects_that_would_collide', jsonb_build_object('founder_role_ok', to_regprocedure('public.founder_role_ok(uuid)') IS NOT NULL, 'bootstrap', to_regprocedure('public.bootstrap_founder_invitation(text,text,text,text)') IS NOT NULL,
       'staff_accept_invitation_text', to_regprocedure('public.staff_accept_invitation(text)') IS NOT NULL, 'staff_accept_core', to_regprocedure('public.staff_accept_core(text,uuid,text)') IS NOT NULL, 'staff_invitee', to_regprocedure('public.staff_invitee()') IS NOT NULL,
       'staff_actor_state', to_regprocedure('public.staff_actor_state(uuid)') IS NOT NULL, 'staff_bootstrap_actor_id', to_regprocedure('public.staff_bootstrap_actor_id()') IS NOT NULL,
       'idx_one_seat_per_admin', to_regclass('public.founder_positions_one_seat_per_admin') IS NOT NULL, 'idx_one_founder_owner_per_org', to_regclass('public.admin_roles_one_founder_owner_per_org') IS NOT NULL,
       'fk_seat_admin', EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'founder_positions_admin_user_fk'), 'chk_expiry_window', EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_invitations_expiry_window'),
       'triggers_guard_founder', (SELECT COALESCE(jsonb_agg(tgname), '[]'::jsonb) FROM pg_trigger WHERE tgname LIKE 'guard_founder%')),
  -- ── the intended founder identity (booleans/counts only; the address never leaves the database) ──
  'founder_identity_readiness', (SELECT jsonb_build_object('auth_user_exists', count(*) > 0, 'matches', count(*), 'email_confirmed', COALESCE(bool_and(u.email_confirmed_at IS NOT NULL), false),
       'has_admin_row', EXISTS (SELECT 1 FROM public.admin_users au WHERE au.user_id IN (SELECT id FROM auth.users WHERE lower(btrim(email)) = '<FOUNDER_EMAIL>')),
       'has_customer_wallet', EXISTS (SELECT 1 FROM public.accounts a WHERE a.owner_type = 'user' AND a.owner_id IN (SELECT id FROM auth.users WHERE lower(btrim(email)) = '<FOUNDER_EMAIL>')),
       'has_customer_profile', EXISTS (SELECT 1 FROM public.profiles p WHERE p.user_id IN (SELECT id FROM auth.users WHERE lower(btrim(email)) = '<FOUNDER_EMAIL>')),
       'has_verified_totp', EXISTS (SELECT 1 FROM auth.mfa_factors f WHERE f.status = 'verified' AND f.factor_type = 'totp' AND f.user_id IN (SELECT id FROM auth.users WHERE lower(btrim(email)) = '<FOUNDER_EMAIL>'))) FROM auth.users u WHERE lower(btrim(u.email)) = '<FOUNDER_EMAIL>'),
  -- ── audit tables the bootstrap and redemption write to ──
  'audit_logs_actor_id_nullable', (SELECT is_nullable FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'audit_logs' AND column_name = 'actor_id'),
  'audit_logs_checks', (SELECT COALESCE(jsonb_agg(pg_get_constraintdef(oid) ORDER BY conname), '[]'::jsonb) FROM pg_constraint WHERE conrelid = 'public.audit_logs'::regclass AND contype = 'c'),
  'admin_actions_not_null_cols', (SELECT jsonb_agg(column_name ORDER BY ordinal_position) FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'admin_actions' AND is_nullable = 'NO')
)) AS day46_q2;
ROLLBACK;
