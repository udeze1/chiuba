-- DAY 49 (PREPARED, NOT RUN): read-only verification to run AFTER the Day 45 migration is applied (the pilot is already in). Expected: all_pass = true. Counts and fingerprints only.
BEGIN READ ONLY;
WITH expected(sig, anon, authenticated, service_role, pub) AS (VALUES
  ('public.staff_bootstrap_actor_id()', false, false, true, false),
  ('public.founder_role_ok(uuid)', false, false, false, false),
  ('public.staff_actor_state(uuid)', false, false, false, false),
  ('public.guard_founder_positions()', false, false, false, false),
  ('public.guard_founder_admin_users()', false, false, false, false),
  ('public.guard_founder_admin_roles()', false, false, false, false),
  ('public.staff_accept_core(text,uuid,text)', false, false, false, false),
  ('public.staff_invitee()', false, false, false, false),
  ('public.staff_accept_invitation(text)', false, true, false, false),
  ('public.bootstrap_founder_invitation(text,text,text,text)', false, false, false, false),
  ('public.accept_staff_invitation(text,uuid,text)', false, false, true, false),
  ('public.revoke_staff_access(uuid,uuid,text)', false, false, true, false),
  ('public.change_staff_role(uuid,uuid,uuid,text,boolean)', false, false, true, false),
  ('public.update_role_permissions(uuid,jsonb,uuid,text,boolean,jsonb)', false, false, true, false),
  ('public.staff_actor()', false, false, false, false),
  ('public.staff_whoami()', false, true, false, false),
  ('public.staff_revoke_member(uuid,text)', false, true, false, false)),
chk AS (SELECT e.sig, to_regprocedure(e.sig) IS NOT NULL AS exists_,
  has_function_privilege('anon', to_regprocedure(e.sig), 'EXECUTE') IS NOT DISTINCT FROM e.anon AS anon_ok,
  has_function_privilege('authenticated', to_regprocedure(e.sig), 'EXECUTE') IS NOT DISTINCT FROM e.authenticated AS auth_ok,
  has_function_privilege('service_role', to_regprocedure(e.sig), 'EXECUTE') IS NOT DISTINCT FROM e.service_role AS svc_ok,
  has_function_privilege('public', to_regprocedure(e.sig), 'EXECUTE') IS NOT DISTINCT FROM e.pub AS public_ok,
  (SELECT pg_get_userbyid(p.proowner) FROM pg_proc p WHERE p.oid = to_regprocedure(e.sig)) AS owner FROM expected e)
SELECT jsonb_pretty(jsonb_build_object('transaction_read_only', current_setting('transaction_read_only'), 'database', current_database(), 'current_user', current_user,
  'function_acl_mismatches', (SELECT COALESCE(jsonb_agg(c.sig), '[]'::jsonb) FROM chk c WHERE NOT (c.exists_ AND c.anon_ok AND c.auth_ok AND c.svc_ok AND c.public_ok AND c.owner = 'postgres')),
  'triggers', (SELECT COALESCE(jsonb_agg(tgname ORDER BY tgname), '[]'::jsonb) FROM pg_trigger WHERE tgname LIKE 'guard_founder%' AND NOT tgisinternal AND tgenabled = 'O'),
  'indexes_present', jsonb_build_object('one_seat_per_admin', to_regclass('public.founder_positions_one_seat_per_admin') IS NOT NULL, 'one_founder_owner_per_org', to_regclass('public.admin_roles_one_founder_owner_per_org') IS NOT NULL),
  'constraints_validated', (SELECT COALESCE(jsonb_object_agg(conname, convalidated), '{}'::jsonb) FROM pg_constraint WHERE conname IN ('founder_positions_admin_user_fk', 'staff_invitations_expiry_window')),
  'row_counts_unchanged', jsonb_build_object('admin_users', (SELECT count(*) FROM public.admin_users), 'admin_roles', (SELECT count(*) FROM public.admin_roles), 'staff_invitations', (SELECT count(*) FROM public.staff_invitations)),
  'founder_owner_role', (SELECT jsonb_build_object('count', count(*), 'perm_md5', min(md5(permissions::text))) FROM public.admin_roles WHERE name = 'founder_owner'),
  'seats_unassigned', NOT EXISTS (SELECT 1 FROM public.founder_positions WHERE status <> 'unassigned' OR admin_user_id IS NOT NULL),
  'all_pass', (SELECT bool_and(exists_ AND anon_ok AND auth_ok AND svc_ok AND public_ok AND owner = 'postgres') FROM chk)
     AND (SELECT count(*) FROM pg_trigger WHERE tgname LIKE 'guard_founder%' AND NOT tgisinternal AND tgenabled = 'O') = 3
     AND to_regclass('public.founder_positions_one_seat_per_admin') IS NOT NULL AND to_regclass('public.admin_roles_one_founder_owner_per_org') IS NOT NULL
     AND (SELECT convalidated FROM pg_constraint WHERE conname = 'founder_positions_admin_user_fk') IS TRUE AND (SELECT convalidated FROM pg_constraint WHERE conname = 'staff_invitations_expiry_window') IS FALSE
     AND (SELECT count(*) FROM public.admin_users) = 111 AND (SELECT count(*) FROM public.admin_roles) = 69 AND (SELECT count(*) FROM public.staff_invitations) = 0
     AND (SELECT md5(permissions::text) FROM public.admin_roles WHERE name = 'founder_owner') = '8470abb6d893af79d84cc3d19fccdbf7'
     AND NOT EXISTS (SELECT 1 FROM public.founder_positions WHERE status <> 'unassigned' OR admin_user_id IS NOT NULL))) AS day49_v2;
ROLLBACK;
