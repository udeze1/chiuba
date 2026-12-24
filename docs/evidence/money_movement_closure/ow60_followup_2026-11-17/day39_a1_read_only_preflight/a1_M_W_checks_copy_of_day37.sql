-- DAY 37: PREPARED, NOT RUN. Read-only catalog/aggregate checks for Chiuba-dev (project pjvspgmciblnmmulkena) used at three points of the hosted plan. Needs founder approval A1 (section M) and A3 (section W).
-- Method (Day 7): supabase db query --linked -f <this file>, project ref confirmed first. ONE read-only transaction, SELECT only, nothing written. COUNTS, BOOLEANS AND HASHES ONLY: no email, name, phone, id value, BVN/NIN, token.
-- Run the file whole at each point and keep the output as evidence:  M (before the migration)  |  W-before / W-after (around the probe: proves no writes occurred)  |  R (after a rollback, if one ever happens).
BEGIN READ ONLY;
SELECT jsonb_pretty(jsonb_build_object(
  'transaction_read_only', current_setting('transaction_read_only'),
  'database', current_database(),

  -- M1 unique-index precondition: people with more than one ACTIVE (is_active IS TRUE) administrator row. Must be 0 or the migration refuses (and nothing is changed by the refusal).
  'm1_people_with_more_than_one_active_admin_row', (SELECT count(*) FROM (SELECT user_id FROM public.admin_users WHERE is_active IS TRUE GROUP BY user_id HAVING count(*) > 1) d),
  'm1_active_admin_rows', (SELECT count(*) FROM public.admin_users WHERE is_active IS TRUE),
  'm1_admin_rows_with_null_is_active', (SELECT count(*) FROM public.admin_users WHERE is_active IS NULL),   -- NULL is NOT active under the application's own test; informational

  -- M2 expected baseline objects the migration and the helper depend on
  'm2_is_wildcard_permissions_exists', to_regprocedure('public.is_wildcard_permissions(jsonb)') IS NOT NULL,
  'm2_wildcard_check_constraint_present', EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'admin_roles_wildcard_keys_boolean' AND conrelid = 'public.admin_roles'::regclass),
  'm2_tables_present', (SELECT jsonb_object_agg(t, to_regclass('public.' || t) IS NOT NULL) FROM unnest(ARRAY['admin_users','admin_roles','founder_positions','audit_logs','admin_actions']) t),
  'm2_admin_users_is_active', (SELECT jsonb_build_object('type', data_type, 'nullable', is_nullable, 'default', column_default) FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'admin_users' AND column_name = 'is_active'),
  'm2_stage2_migrations_recorded', (SELECT COALESCE(jsonb_agg(version ORDER BY version), '[]'::jsonb) FROM supabase_migrations.schema_migrations WHERE version IN ('20261121090000','20261121100000')),
  'm2_pilot_migration_recorded', (SELECT count(*) FROM supabase_migrations.schema_migrations WHERE version = '20261122090000'),

  -- M3 pilot objects: absent before the migration, present after, absent again after a rollback
  'm3_pilot_functions_present', (SELECT COALESCE(jsonb_agg(proname ORDER BY proname), '[]'::jsonb) FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname IN ('staff_actor','staff_whoami','staff_revoke_member')),
  'm3_pilot_index_present', (SELECT count(*) FROM pg_indexes WHERE schemaname = 'public' AND indexname = 'admin_users_one_active_per_user'),
  'm3_pilot_grants', (SELECT COALESCE(jsonb_agg(jsonb_build_object('fn', p.proname, 'anon', has_function_privilege('anon', p.oid, 'EXECUTE'), 'authenticated', has_function_privilege('authenticated', p.oid, 'EXECUTE'), 'service_role', has_function_privilege('service_role', p.oid, 'EXECUTE')) ORDER BY p.proname), '[]'::jsonb)
      FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname IN ('staff_actor','staff_whoami','staff_revoke_member')),   -- expected after migration: actor none; whoami + revoke authenticated only
  'm3_old_staff_functions_md5', (SELECT jsonb_object_agg(p.proname, md5(p.prosrc)) FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname IN ('revoke_staff_access','change_staff_role','update_role_permissions','active_owner_count','accept_staff_invitation')),

  -- M4 MFA readiness (counts only; never factor ids or user ids)
  'm4_active_admins', (SELECT count(*) FROM public.admin_users WHERE is_active IS TRUE),
  'm4_active_admins_with_verified_totp', (SELECT count(*) FROM public.admin_users au WHERE au.is_active IS TRUE AND EXISTS (SELECT 1 FROM auth.mfa_factors f WHERE f.user_id = au.user_id AND f.factor_type = 'totp' AND f.status = 'verified')),
  'm4_active_founder_seat_holders_with_verified_totp', (SELECT count(*) FROM public.founder_positions fp JOIN public.admin_users au ON au.id = fp.admin_user_id WHERE au.is_active IS TRUE AND EXISTS (SELECT 1 FROM auth.mfa_factors f WHERE f.user_id = au.user_id AND f.factor_type = 'totp' AND f.status = 'verified')),
  'm4_founder_seat_holders_total', (SELECT count(*) FROM public.founder_positions),

  -- W no-write fingerprint: row counts and an order-independent hash of every table the pilot or the probe could touch. Identical W-before and W-after = no write. (Hashes are of ids/flags only.)
  'w_admin_users', (SELECT jsonb_build_object('rows', count(*), 'hash', md5(COALESCE(string_agg(id::text || COALESCE(user_id::text,'-') || COALESCE(role_id::text,'-') || COALESCE(is_active::text,'-') || COALESCE(org_id::text,'-'), ',' ORDER BY id), '')) ) FROM public.admin_users),
  'w_admin_roles', (SELECT jsonb_build_object('rows', count(*), 'hash', md5(COALESCE(string_agg(id::text || COALESCE(permissions::text,'-') || COALESCE(name,'-'), ',' ORDER BY id), ''))) FROM public.admin_roles),
  'w_founder_positions', (SELECT jsonb_build_object('rows', count(*), 'hash', md5(COALESCE(string_agg(fp::text, ',' ORDER BY fp::text), ''))) FROM public.founder_positions fp),
  'w_audit_logs', (SELECT jsonb_build_object('rows', count(*), 'max_created_at', max(created_at)) FROM public.audit_logs),
  'w_admin_actions', (SELECT jsonb_build_object('rows', count(*), 'max_created_at', max(created_at)) FROM public.admin_actions),
  'w_ledger_entries', (SELECT count(*) FROM public.ledger_entries),
  'w_accounts_balance_hash', (SELECT md5(COALESCE(string_agg(id::text || COALESCE(balance::text,'-'), ',' ORDER BY id), '')) FROM public.accounts)
)) AS day37_hosted_readonly_facts;
ROLLBACK;
