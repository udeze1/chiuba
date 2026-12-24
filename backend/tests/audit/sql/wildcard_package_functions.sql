-- Day 31: the FULL package on disposable V ONLY (constraint migration, then function migration, both loaded INSIDE a transaction that is always rolled back). With the constraint in place a malformed wildcard
-- can no longer exist, so these tests use only VALID roles (Boolean true / Boolean false / absent). The malformed-value behaviour of the functions was proven in Day 29 (wildcard_strict_boolean.sql) and is re-run
-- unchanged as a regression by day31_run.sh. Output: "RESULT|..." and "SUMMARY|...".
\set ON_ERROR_STOP on
CREATE TEMP TABLE t_out (ord bigserial, name text, ok boolean, detail text);
CREATE OR REPLACE FUNCTION pg_temp.chk(n text, cond boolean, d text) RETURNS void LANGUAGE plpgsql AS $$ BEGIN INSERT INTO t_out (name, ok, detail) VALUES (n, COALESCE(cond, false), d); END $$;
CREATE TEMP TABLE t_fx (org uuid, seats text, admins bigint, active bigint);
INSERT INTO t_fx SELECT (SELECT org_id FROM public.admin_roles LIMIT 1), (SELECT string_agg(position || ':' || status || ':' || (admin_user_id IS NOT NULL)::text, ',' ORDER BY position) FROM public.founder_positions), (SELECT count(*) FROM public.admin_users), (SELECT count(*) FROM public.admin_users WHERE is_active);
CREATE OR REPLACE FUNCTION pg_temp.mkrole(n text, p jsonb) RETURNS uuid LANGUAGE sql AS $$ INSERT INTO public.admin_roles (org_id, name, permissions) VALUES ((SELECT org FROM t_fx), 'ZZ_TEST d31 ' || n, p) RETURNING id $$;
CREATE OR REPLACE FUNCTION pg_temp.mkadmin(r uuid, active boolean) RETURNS uuid LANGUAGE sql AS $$ INSERT INTO public.admin_users (org_id, user_id, role_id, is_active) VALUES ((SELECT org FROM t_fx), gen_random_uuid(), r, active) RETURNING id $$;
SELECT pg_temp.chk('P0 both migrations are loaded: constraint present, helper present', (SELECT count(*) FROM pg_constraint WHERE conname = 'admin_roles_wildcard_keys_boolean') = 1 AND to_regprocedure('public.is_wildcard_permissions(jsonb)') IS NOT NULL, 'constraint + helper');
SELECT pg_temp.chk('P1 clean slate: no active owner', public.active_owner_count() = 0, 'count = ' || public.active_owner_count());

DO $$
DECLARE actor uuid := gen_random_uuid(); r jsonb; n int; m uuid; o uuid; o2 uuid; ord_role uuid; star uuid; allr uuid; falser uuid; mix1 uuid; mix2 uuid; i int;
BEGIN
  ord_role := pg_temp.mkrole('ordinary', '{"manage_support": true}'); star := pg_temp.mkrole('star', '{"*": true}'); allr := pg_temp.mkrole('all', '{"all": true}');
  falser := pg_temp.mkrole('star false', '{"*": false, "manage_support": true}'); mix1 := pg_temp.mkrole('mix true/false', '{"*": true, "all": false}'); mix2 := pg_temp.mkrole('mix false/true', '{"*": false, "all": true}');
  -- owner count
  FOR i IN 1..3 LOOP PERFORM pg_temp.mkadmin(falser, true); END LOOP;
  n := public.active_owner_count(); PERFORM pg_temp.chk('C1 three ACTIVE holders of a Boolean-false wildcard role are not owners', n = 0, 'count = ' || n);
  PERFORM pg_temp.mkadmin(star, false); n := public.active_owner_count(); PERFORM pg_temp.chk('C2 an INACTIVE valid wildcard administrator is not counted', n = 0, 'count = ' || n);
  PERFORM pg_temp.mkadmin(ord_role, true); n := public.active_owner_count(); PERFORM pg_temp.chk('C3 explicit permissions do not make an owner', n = 0, 'count = ' || n);
  PERFORM pg_temp.mkadmin(star, true); n := public.active_owner_count(); PERFORM pg_temp.chk('C4 an active "*": true administrator is counted', n = 1, 'count = ' || n);
  PERFORM pg_temp.mkadmin(allr, true); n := public.active_owner_count(); PERFORM pg_temp.chk('C5 an active "all": true administrator is counted', n = 2, 'count = ' || n);
  PERFORM pg_temp.mkadmin(mix1, true); n := public.active_owner_count(); PERFORM pg_temp.chk('C6 {"*": true, "all": false} is counted once', n = 3, 'count = ' || n);
  PERFORM pg_temp.mkadmin(mix2, true); n := public.active_owner_count(); PERFORM pg_temp.chk('C7 {"*": false, "all": true} is counted once', n = 4, 'count = ' || n);
  UPDATE public.admin_users SET is_active = false WHERE role_id IN (SELECT id FROM public.admin_roles WHERE name LIKE 'ZZ_TEST d31 %');
  PERFORM pg_temp.chk('C8 reset: no active owner', public.active_owner_count() = 0, '');

  -- revoke
  m := pg_temp.mkadmin(falser, true);
  r := public.revoke_staff_access(m, actor, 'day31 revoke a false-wildcard holder'); PERFORM pg_temp.chk('S1 revoke: a holder of a Boolean-false wildcard role is not "the last owner"', r->>'outcome' = 'revoked', r->>'outcome');
  o := pg_temp.mkadmin(star, true); m := pg_temp.mkadmin(falser, true);
  r := public.revoke_staff_access(o, actor, 'day31 revoke the sole valid owner'); PERFORM pg_temp.chk('S2 revoke: the sole valid owner is protected', r->>'outcome' = 'last_owner' AND (SELECT is_active FROM public.admin_users WHERE id = o), r->>'outcome');
  o2 := pg_temp.mkadmin(allr, true);
  r := public.revoke_staff_access(o2, actor, 'day31 revoke one of two owners'); PERFORM pg_temp.chk('S3 revoke: with two valid owners one can be revoked', r->>'outcome' = 'revoked', r->>'outcome');
  UPDATE public.admin_users SET is_active = false WHERE id IN (o, m);
  -- change role
  m := pg_temp.mkadmin(falser, true);
  r := public.change_staff_role(m, ord_role, actor, 'day31 move a false-wildcard holder', false); PERFORM pg_temp.chk('S4 change role: a non-owner may move someone out of a Boolean-false wildcard role', r->>'outcome' = 'changed', r->>'outcome');
  r := public.change_staff_role(m, star, actor, 'day31 move into valid star', false); PERFORM pg_temp.chk('S5 change role: a non-owner cannot move someone into "*": true', r->>'outcome' = 'owner_only', r->>'outcome');
  r := public.change_staff_role(m, allr, actor, 'day31 move into valid all', false); PERFORM pg_temp.chk('S6 change role: a non-owner cannot move someone into "all": true', r->>'outcome' = 'owner_only', r->>'outcome');
  r := public.change_staff_role(m, falser, actor, 'day31 move into false star', false); PERFORM pg_temp.chk('S7 change role: moving into a Boolean-false wildcard role confers no owner authority and needs no owner', r->>'outcome' = 'changed', r->>'outcome');
  o := pg_temp.mkadmin(star, true);
  r := public.change_staff_role(o, ord_role, actor, 'day31 non-owner demotes an owner', false); PERFORM pg_temp.chk('S8 change role: a non-owner cannot demote a valid owner', r->>'outcome' = 'owner_only', r->>'outcome');
  r := public.change_staff_role(o, ord_role, actor, 'day31 demote the sole owner', true); PERFORM pg_temp.chk('S9 change role: the sole valid owner cannot be demoted even by an owner', r->>'outcome' = 'last_owner', r->>'outcome');
  o2 := pg_temp.mkadmin(allr, true);
  r := public.change_staff_role(o, ord_role, actor, 'day31 demote one of two owners', true); PERFORM pg_temp.chk('S10 change role: with two valid owners an owner may demote one', r->>'outcome' = 'changed', r->>'outcome');
  UPDATE public.admin_users SET is_active = false WHERE id IN (o, o2, m);
  -- edit permissions
  r := public.update_role_permissions(ord_role, '{"*": true}', actor, 'day31 non-owner writes star', false, '{"manage_support": true}'); PERFORM pg_temp.chk('S11 edit permissions: a non-owner cannot write "*": true', r->>'outcome' = 'owner_only', r->>'outcome');
  r := public.update_role_permissions(ord_role, '{"all": true}', actor, 'day31 non-owner writes all', false, '{"manage_support": true}'); PERFORM pg_temp.chk('S12 edit permissions: a non-owner cannot write "all": true', r->>'outcome' = 'owner_only', r->>'outcome');
  r := public.update_role_permissions(star, '{"manage_support": true}', actor, 'day31 non-owner edits star role', false, '{"manage_support": true}'); PERFORM pg_temp.chk('S13 edit permissions: a non-owner cannot edit a valid wildcard role', r->>'outcome' = 'owner_only' AND (SELECT permissions FROM public.admin_roles WHERE id = star) = '{"*": true}', r->>'outcome');
  r := public.update_role_permissions(falser, '{"manage_support": true, "*": false}', actor, 'day31 non-owner edits false-star role', false, '{"manage_support": true}'); PERFORM pg_temp.chk('S14 edit permissions: a Boolean-false wildcard role is an ordinary role a non-owner may edit', r->>'outcome' = 'updated', r->>'outcome');
  r := public.update_role_permissions(ord_role, '{"manage_support": true, "manage_system": true}', actor, 'day31 grant unheld permission', false, '{"manage_support": true}'); PERFORM pg_temp.chk('S15 edit permissions: least privilege unchanged (cannot grant an unheld permission)', r->>'outcome' = 'cannot_grant_unheld_permission', r->>'outcome');
  r := public.update_role_permissions(ord_role, '{"manage_support": true}', actor, 'day31 grant held permission', false, '{"manage_support": true}'); PERFORM pg_temp.chk('S16 edit permissions: granting a held explicit permission still works', r->>'outcome' = 'updated', r->>'outcome');
  r := public.update_role_permissions(star, '{"*": true, "manage_support": true}', actor, 'day31 owner keeps wildcard and adds explicit', true, '{"*": true}'); PERFORM pg_temp.chk('S17 a valid wildcard role keeps its wildcard and its explicit permission after an owner edit', r->>'outcome' = 'updated' AND (SELECT permissions FROM public.admin_roles WHERE id = star) = '{"*": true, "manage_support": true}', r->>'outcome');
  PERFORM pg_temp.chk('S18 is_wildcard_permissions agrees with the stored roles', public.is_wildcard_permissions((SELECT permissions FROM public.admin_roles WHERE id = star)) AND NOT public.is_wildcard_permissions((SELECT permissions FROM public.admin_roles WHERE id = falser)) AND NOT public.is_wildcard_permissions((SELECT permissions FROM public.admin_roles WHERE id = ord_role)), 'star yes, false-star no, ordinary no');
END $$;
SELECT pg_temp.chk('F1 founder seats identical to the start of the transaction', (SELECT string_agg(position || ':' || status || ':' || (admin_user_id IS NOT NULL)::text, ',' ORDER BY position) FROM public.founder_positions) = (SELECT seats FROM t_fx), (SELECT seats FROM t_fx));
SELECT pg_temp.chk('F2 valid wildcard holders existed during the test but no seat was assigned or inferred', NOT EXISTS (SELECT 1 FROM public.founder_positions WHERE status <> 'unassigned' OR admin_user_id IS NOT NULL), 'both seats still unassigned');
SELECT 'RESULT|' || CASE WHEN ok THEN 'PASS' ELSE 'FAIL' END || '|' || name || '|' || detail FROM t_out ORDER BY ord;
SELECT 'SUMMARY|' || :'label' || '|pass=' || count(*) FILTER (WHERE ok) || '|fail=' || count(*) FILTER (WHERE NOT ok) FROM t_out;
