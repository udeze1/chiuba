-- DAY 49 (PREPARED, NOT RUN): read-only verification to run AFTER the Day 36 pilot migration is applied to Chiuba-dev. Expected: all_pass = true.
BEGIN READ ONLY;
WITH expected(sig, anon, authenticated, service_role, pub) AS (VALUES
  ('public.staff_actor()', false, false, false, false),
  ('public.staff_whoami()', false, true, false, false),
  ('public.staff_revoke_member(uuid,text)', false, true, false, false)),
chk AS (SELECT e.sig, to_regprocedure(e.sig) IS NOT NULL AS exists_,
  has_function_privilege('anon', to_regprocedure(e.sig), 'EXECUTE') IS NOT DISTINCT FROM e.anon AS anon_ok,
  has_function_privilege('authenticated', to_regprocedure(e.sig), 'EXECUTE') IS NOT DISTINCT FROM e.authenticated AS auth_ok,
  has_function_privilege('service_role', to_regprocedure(e.sig), 'EXECUTE') IS NOT DISTINCT FROM e.service_role AS svc_ok,
  has_function_privilege('public', to_regprocedure(e.sig), 'EXECUTE') IS NOT DISTINCT FROM e.pub AS public_ok,
  (SELECT p.prosecdef FROM pg_proc p WHERE p.oid = to_regprocedure(e.sig)) AS secdef,
  (SELECT pg_get_userbyid(p.proowner) FROM pg_proc p WHERE p.oid = to_regprocedure(e.sig)) AS owner FROM expected e)
SELECT jsonb_pretty(jsonb_build_object('transaction_read_only', current_setting('transaction_read_only'), 'database', current_database(), 'current_user', current_user,
  'functions', (SELECT jsonb_agg(to_jsonb(c)) FROM chk c),
  'one_active_index_exists', to_regclass('public.admin_users_one_active_per_user') IS NOT NULL,
  'one_active_index_def', (SELECT indexdef FROM pg_indexes WHERE indexname = 'admin_users_one_active_per_user'),
  'day45_objects_absent', jsonb_build_object('staff_invitee', to_regprocedure('public.staff_invitee()') IS NULL, 'guard_triggers', NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname LIKE 'guard_founder%')),
  'row_counts_unchanged', jsonb_build_object('admin_users', (SELECT count(*) FROM public.admin_users), 'admin_roles', (SELECT count(*) FROM public.admin_roles), 'staff_invitations', (SELECT count(*) FROM public.staff_invitations), 'expected', '111/69/0'),
  'founder_seats', (SELECT jsonb_agg(jsonb_build_object('position', position, 'status', status) ORDER BY position) FROM public.founder_positions),
  'all_pass', (SELECT bool_and(exists_ AND anon_ok AND auth_ok AND svc_ok AND public_ok AND secdef AND owner = 'postgres') FROM chk) AND to_regclass('public.admin_users_one_active_per_user') IS NOT NULL
     AND (SELECT count(*) FROM public.admin_users) = 111 AND (SELECT count(*) FROM public.admin_roles) = 69 AND (SELECT count(*) FROM public.staff_invitations) = 0
     AND NOT EXISTS (SELECT 1 FROM public.founder_positions WHERE status <> 'unassigned' OR admin_user_id IS NOT NULL))) AS day49_v1;
ROLLBACK;
