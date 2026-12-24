-- DAY 39 A1 supplement. READ ONLY. One transaction: BEGIN READ ONLY; SELECT; ROLLBACK. Output: counts, booleans, admin_users RECORD ids (not user ids), no emails/names/phones/user ids/factor ids/tokens.
BEGIN READ ONLY;
SELECT jsonb_pretty(jsonb_build_object(
  'transaction_read_only', current_setting('transaction_read_only'),
  'database', current_database(),
  'server_version', split_part(version(), ' on ', 1),
  'current_user', current_user,
  'in_recovery', pg_is_in_recovery(),
  'now_utc', to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
  'admin_users_total', (SELECT count(*) FROM public.admin_users),
  'active_true', (SELECT count(*) FROM public.admin_users WHERE is_active IS TRUE),
  'inactive_false', (SELECT count(*) FROM public.admin_users WHERE is_active IS FALSE),
  'is_active_null', (SELECT count(*) FROM public.admin_users WHERE is_active IS NULL),
  'user_id_null_any_row', (SELECT count(*) FROM public.admin_users WHERE user_id IS NULL),
  -- duplicate ACTIVE rows per person: number of people, and the exact admin_users record ids involved (record ids only)
  'people_with_more_than_one_active_row', (SELECT count(*) FROM (SELECT user_id FROM public.admin_users WHERE is_active IS TRUE GROUP BY user_id HAVING count(*) > 1) d),
  'duplicate_active_record_ids', (SELECT COALESCE(jsonb_agg(au.id ORDER BY au.id), '[]'::jsonb) FROM public.admin_users au WHERE au.is_active IS TRUE AND au.user_id IN (SELECT user_id FROM public.admin_users WHERE is_active IS TRUE GROUP BY user_id HAVING count(*) > 1)),
  -- invalid: an active row whose user_id has no auth.users row
  'active_rows_without_auth_user', (SELECT count(*) FROM public.admin_users au WHERE au.is_active IS TRUE AND NOT EXISTS (SELECT 1 FROM auth.users u WHERE u.id = au.user_id)),
  'active_rows_with_nil_uuid', (SELECT count(*) FROM public.admin_users WHERE is_active IS TRUE AND user_id = '00000000-0000-0000-0000-000000000000'::uuid),
  'active_rows_whose_auth_user_is_anonymous', (SELECT count(*) FROM public.admin_users au JOIN auth.users u ON u.id = au.user_id WHERE au.is_active IS TRUE AND u.is_anonymous IS TRUE),
  -- per ACTIVE record: record id, role state, wildcard/seat flags and whether the person has a verified TOTP factor (boolean; no user id, no email)
  'active_records', (SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'admin_user_record_id', au.id,
        'role_id_null', au.role_id IS NULL,
        'role_exists', EXISTS (SELECT 1 FROM public.admin_roles r WHERE r.id = au.role_id),
        'role_name', (SELECT r.name FROM public.admin_roles r WHERE r.id = au.role_id),
        'strict_wildcard', COALESCE((SELECT public.is_wildcard_permissions(r.permissions) FROM public.admin_roles r WHERE r.id = au.role_id), false),
        'has_manage_admins_true', COALESCE((SELECT r.permissions -> 'manage_admins' = 'true'::jsonb FROM public.admin_roles r WHERE r.id = au.role_id), false),
        'holds_founder_seat', EXISTS (SELECT 1 FROM public.founder_positions fp WHERE fp.admin_user_id = au.id),
        'verified_totp_factor', EXISTS (SELECT 1 FROM auth.mfa_factors f WHERE f.user_id = au.user_id AND f.factor_type = 'totp' AND f.status = 'verified'),
        'any_mfa_factor_rows', (SELECT count(*) FROM auth.mfa_factors f WHERE f.user_id = au.user_id)
      ) ORDER BY au.id), '[]'::jsonb) FROM public.admin_users au WHERE au.is_active IS TRUE),
  -- what the pilot would actually let through today: active rows that pass staff_actor's role test, and of those who would hold the revoke permission
  'would_pass_staff_actor_role_test', (SELECT count(*) FROM public.admin_users au JOIN public.admin_roles r ON r.id = au.role_id WHERE au.is_active IS TRUE AND r.permissions IS NOT NULL AND jsonb_typeof(r.permissions) = 'object'),
  'would_pass_revoke_permission_gate', (SELECT count(*) FROM public.admin_users au JOIN public.admin_roles r ON r.id = au.role_id WHERE au.is_active IS TRUE AND r.permissions IS NOT NULL AND jsonb_typeof(r.permissions) = 'object' AND (public.is_wildcard_permissions(r.permissions) OR r.permissions -> 'manage_admins' = 'true'::jsonb)),
  'founder_positions_total', (SELECT count(*) FROM public.founder_positions),
  'auth_mfa_factor_totals', (SELECT jsonb_build_object('rows', count(*), 'totp_verified', count(*) FILTER (WHERE factor_type = 'totp' AND status = 'verified'), 'totp_unverified', count(*) FILTER (WHERE factor_type = 'totp' AND status <> 'verified')) FROM auth.mfa_factors)
)) AS day39_supplement;
ROLLBACK;
