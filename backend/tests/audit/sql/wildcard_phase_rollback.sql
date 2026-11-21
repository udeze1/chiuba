-- Day 31 rollback rehearsal (disposable V ONLY, always rolled back). psql variables: c_up c_down f_up f_down = stripped paths.
-- Up (constraint, then functions) -> down WITHOUT acknowledgement (both refused) -> down WITH acknowledgement in REVERSE order (functions, then constraint) -> compare with the starting state.
-- ON_ERROR_STOP is off on purpose: the refusals are EXPECTED errors, each wrapped in a savepoint.
\set ON_ERROR_STOP off
BEGIN;
UPDATE public.admin_roles SET permissions = permissions - '*' - 'all' WHERE jsonb_typeof(permissions) = 'object' AND ((permissions ? '*' AND jsonb_typeof(permissions -> '*') <> 'boolean') OR (permissions ? 'all' AND jsonb_typeof(permissions -> 'all') <> 'boolean'));
CREATE TEMP TABLE t_fp AS SELECT 'R0' AS tag, md5(string_agg(id::text || permissions::text, ',' ORDER BY id)) AS roles_fp, (SELECT md5(string_agg(id::text || role_id::text || is_active::text, ',' ORDER BY id)) FROM public.admin_users) AS admins_fp, (SELECT string_agg(position || ':' || status || ':' || coalesce(admin_user_id::text, '-'), ',' ORDER BY position) FROM public.founder_positions) AS seats, public.active_owner_count() AS owners FROM public.admin_roles;
\i :c_up
\i :f_up
INSERT INTO t_fp SELECT 'R1', md5(string_agg(id::text || permissions::text, ',' ORDER BY id)), (SELECT md5(string_agg(id::text || role_id::text || is_active::text, ',' ORDER BY id)) FROM public.admin_users), (SELECT string_agg(position || ':' || status || ':' || coalesce(admin_user_id::text, '-'), ',' ORDER BY position) FROM public.founder_positions), public.active_owner_count() FROM public.admin_roles;
SELECT 'UP_APPLIED|constraint=' || (SELECT count(*) FROM pg_constraint WHERE conname = 'admin_roles_wildcard_keys_boolean') || '|helper=' || (to_regprocedure('public.is_wildcard_permissions(jsonb)') IS NOT NULL);
-- refusals without acknowledgement
SAVEPOINT a;
\i :f_down
ROLLBACK TO a;
SELECT 'AFTER_FUNCTION_DOWN_WITHOUT_ACK|helper=' || (to_regprocedure('public.is_wildcard_permissions(jsonb)') IS NOT NULL) || '|new_active_owner_count_still_strict=' || (SELECT prosrc LIKE '%is_wildcard_permissions%' FROM pg_proc WHERE proname = 'active_owner_count' AND pronamespace = 'public'::regnamespace);
SAVEPOINT b;
\i :c_down
ROLLBACK TO b;
SELECT 'AFTER_CONSTRAINT_DOWN_WITHOUT_ACK|constraint=' || (SELECT count(*) FROM pg_constraint WHERE conname = 'admin_roles_wildcard_keys_boolean');
-- the guard still holds at this point
SAVEPOINT g;
INSERT INTO public.admin_roles (org_id, name, permissions) VALUES ((SELECT org_id FROM public.admin_roles LIMIT 1), 'ZZ_TEST d31 rollback probe 1', '{"*": "true"}');
ROLLBACK TO g;
SELECT 'PROBE_BEFORE_DOWN|string_true_rows=' || count(*) FROM public.admin_roles WHERE name = 'ZZ_TEST d31 rollback probe 1';
-- rollback WITH acknowledgement, reverse order
SET LOCAL chiuba.acknowledge_weaker_wildcard_rollback = 'yes';
\i :f_down
\i :c_down
SELECT 'DOWN|' || p.proname || '|md5=' || md5(p.prosrc) FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname IN ('active_owner_count','accept_staff_invitation','revoke_staff_access','change_staff_role','update_role_permissions') ORDER BY 1;
SELECT 'DOWN_ATTR|' || p.proname || '|' || pg_get_userbyid(p.proowner) || '|secdef=' || p.prosecdef::text || '|vol=' || p.provolatile::text || '|cfg=' || coalesce(p.proconfig::text, '') || '|acl=' || coalesce(p.proacl::text, '') FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname IN ('active_owner_count','accept_staff_invitation','revoke_staff_access','change_staff_role','update_role_permissions') ORDER BY 1;
SELECT 'DOWN_STATE|helper_exists=' || (to_regprocedure('public.is_wildcard_permissions(jsonb)') IS NOT NULL) || '|constraint=' || (SELECT count(*) FROM pg_constraint WHERE conname = 'admin_roles_wildcard_keys_boolean');
INSERT INTO t_fp SELECT 'R2', md5(string_agg(id::text || permissions::text, ',' ORDER BY id)), (SELECT md5(string_agg(id::text || role_id::text || is_active::text, ',' ORDER BY id)) FROM public.admin_users), (SELECT string_agg(position || ':' || status || ':' || coalesce(admin_user_id::text, '-'), ',' ORDER BY position) FROM public.founder_positions), public.active_owner_count() FROM public.admin_roles;
SELECT 'FP|' || tag || '|roles=' || roles_fp || '|admins=' || admins_fp || '|owners=' || owners || '|seats=' || seats FROM t_fp ORDER BY tag;
-- after the rollback the weaker state is back: the guard is gone (this is the documented consequence)
INSERT INTO public.admin_roles (org_id, name, permissions) VALUES ((SELECT org_id FROM public.admin_roles LIMIT 1), 'ZZ_TEST d31 rollback probe 2', '{"*": "true"}');
SELECT 'PROBE_AFTER_DOWN|string_true_rows=' || count(*) FROM public.admin_roles WHERE name = 'ZZ_TEST d31 rollback probe 2';
ROLLBACK;
