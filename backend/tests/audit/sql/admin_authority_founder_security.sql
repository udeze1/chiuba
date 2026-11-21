-- DAY 25 failing-first security tests for the four staff-administration SQL functions (accept_staff_invitation, revoke_staff_access, change_staff_role, update_role_permissions).
-- DISPOSABLE opfund_verify_v ONLY (the script refuses any other database, host, port or role). Every case runs in its own BEGIN ... ROLLBACK with synthetic records, so nothing persists.
-- Each case states the INTENDED security property and prints one line:   D25 | <PASS|FAIL|ERROR> | <case> | <intended property> | <observed detail>
--   PASS  = the intended property holds today.  FAIL = the property does NOT hold today (the current weakness is detected).  ERROR = the case could not run (setup or unexpected error), reported, never counted as a pass.
-- The tests call the CURRENT function signatures. A correction that derives ownership / actor permissions inside the database would remove p_actor_is_owner and p_actor_permissions; the intended properties stay the same.
-- Run:  psql -X -h 127.0.0.1 -p 5432 -U postgres -d opfund_verify_v -v ON_ERROR_STOP=1 -f backend/tests/audit/sql/admin_authority_founder_security.sql
\set ON_ERROR_STOP on
DO $$ BEGIN
  IF current_database() <> 'opfund_verify_v' OR inet_server_port() <> 5432 OR inet_server_addr() <> '127.0.0.1'::inet OR current_user <> 'postgres' THEN
    RAISE EXCEPTION 'D25 REFUSED: target is % @ % : % as % (only opfund_verify_v @ 127.0.0.1:5432 as postgres is allowed)', current_database(), inet_server_addr(), inet_server_port(), current_user;
  END IF;
END $$;
SET lock_timeout = '5s';
SET statement_timeout = '60s';

CREATE FUNCTION pg_temp.d25_out(p_case text, p_status text, p_expect text, p_detail text) RETURNS void LANGUAGE plpgsql AS $f$
BEGIN RAISE NOTICE 'D25 | % | % | % | %', p_status, p_case, p_expect, p_detail; END $f$;

-- Synthetic world inside the caller's transaction: roles (owner = wildcard, mgr = manage_admins only, low, fin), staff (mgr, low, inactive mgr), a second owner (optional) and a SEATED FOUNDER created through the real invitation flow.
CREATE FUNCTION pg_temp.d25_setup(p_second_owner boolean DEFAULT true) RETURNS jsonb LANGUAGE plpgsql AS $f$
DECLARE
  org uuid; r_owner uuid; r_mgr uuid; r_low uuid; r_fin uuid; sfx text := substr(md5(random()::text), 1, 8);
  u_f uuid := gen_random_uuid(); u_o2 uuid := gen_random_uuid(); u_m uuid := gen_random_uuid(); u_l uuid := gen_random_uuid(); u_i uuid := gen_random_uuid(); u_fake uuid := gen_random_uuid();
  a_f uuid; a_o2 uuid; a_m uuid; a_l uuid; a_i uuid; inv jsonb;
BEGIN
  SELECT org_id INTO org FROM public.admin_roles ORDER BY created_at LIMIT 1;
  UPDATE public.admin_users SET is_active = false WHERE is_active AND role_id IN (SELECT id FROM public.admin_roles WHERE permissions ? '*' OR permissions ? 'all');
  INSERT INTO public.admin_roles (org_id, name, permissions) VALUES (org, 'ZZ_TEST d25 owner ' || sfx, '{"*": true}') RETURNING id INTO r_owner;
  INSERT INTO public.admin_roles (org_id, name, permissions) VALUES (org, 'ZZ_TEST d25 mgr ' || sfx, '{"manage_admins": true, "view_audit_health": true}') RETURNING id INTO r_mgr;
  INSERT INTO public.admin_roles (org_id, name, permissions) VALUES (org, 'ZZ_TEST d25 low ' || sfx, '{"view_audit_health": true}') RETURNING id INTO r_low;
  INSERT INTO public.admin_roles (org_id, name, permissions) VALUES (org, 'ZZ_TEST d25 fin ' || sfx, '{"reverse_transactions": true, "release_withdrawal": true, "view_audit_health": true}') RETURNING id INTO r_fin;
  INSERT INTO auth.users (id) VALUES (u_f), (u_o2), (u_m), (u_l), (u_i);
  INSERT INTO public.admin_users (org_id, user_id, role_id, is_active) VALUES (org, u_m, r_mgr, true) RETURNING id INTO a_m;
  INSERT INTO public.admin_users (org_id, user_id, role_id, is_active) VALUES (org, u_l, r_low, true) RETURNING id INTO a_l;
  INSERT INTO public.admin_users (org_id, user_id, role_id, is_active) VALUES (org, u_i, r_mgr, false) RETURNING id INTO a_i;
  INSERT INTO public.staff_invitations (invited_email, role_id, position, token_hash, expires_at, invited_by) VALUES ('d25f' || sfx || '@y.test', r_owner, 'founder_1', 'd25h_' || sfx, now() + interval '1 hour', u_m);
  inv := public.accept_staff_invitation('d25h_' || sfx, u_f, 'd25f' || sfx || '@y.test');
  IF inv->>'outcome' <> 'accepted' THEN RAISE EXCEPTION 'setup: founder invitation not accepted: %', inv; END IF;
  a_f := (inv->>'admin_user_id')::uuid;
  IF p_second_owner THEN INSERT INTO public.admin_users (org_id, user_id, role_id, is_active) VALUES (org, u_o2, r_owner, true) RETURNING id INTO a_o2; END IF;
  RETURN jsonb_build_object('org', org, 'sfx', sfx, 'r_owner', r_owner, 'r_mgr', r_mgr, 'r_low', r_low, 'r_fin', r_fin, 'u_f', u_f, 'u_o2', u_o2, 'u_m', u_m, 'u_l', u_l, 'u_i', u_i, 'u_fake', u_fake, 'a_f', a_f, 'a_o2', a_o2, 'a_m', a_m, 'a_l', a_l, 'a_i', a_i);
END $f$;

-- ===== A. the founder seat is assigned through the existing invitation / acceptance flow (control: expected to PASS today) =====
BEGIN;
DO $$ DECLARE s jsonb; seat record; rp jsonb; BEGIN
  s := pg_temp.d25_setup();
  SELECT * INTO seat FROM public.founder_positions WHERE position = 'founder_1';
  SELECT permissions INTO rp FROM public.admin_roles WHERE id = (SELECT role_id FROM public.admin_users WHERE id = (s->>'a_f')::uuid);
  PERFORM pg_temp.d25_out('A1 seat via invitation', CASE WHEN seat.status = 'assigned' AND seat.admin_user_id = (s->>'a_f')::uuid AND rp ? '*' THEN 'PASS' ELSE 'FAIL' END, 'a founder is seated through accept_staff_invitation and holds the owner (wildcard) role', 'seat=' || seat.status || ' seated_admin_matches=' || (seat.admin_user_id = (s->>'a_f')::uuid) || ' role_is_wildcard=' || (rp ? '*'));
EXCEPTION WHEN OTHERS THEN PERFORM pg_temp.d25_out('A1 seat via invitation', 'ERROR', 'seat via invitation', SQLSTATE || ' ' || SQLERRM); END $$;
ROLLBACK;

-- ===== A2 control: honest-parameter refusals the existing staff_rbac.sql already proves (self revoke) =====
BEGIN;
DO $$ DECLARE s jsonb; r jsonb; BEGIN
  s := pg_temp.d25_setup();
  r := public.revoke_staff_access((s->>'a_f')::uuid, (s->>'u_f')::uuid, 'D25 founder revoking self');
  PERFORM pg_temp.d25_out('A2 self-revoke refused', CASE WHEN r->>'outcome' = 'self_revocation_forbidden' THEN 'PASS' ELSE 'FAIL' END, 'nobody can revoke their own access', 'outcome=' || (r->>'outcome'));
EXCEPTION WHEN OTHERS THEN PERFORM pg_temp.d25_out('A2 self-revoke refused', 'ERROR', 'self revoke refused', SQLSTATE || ' ' || SQLERRM); END $$;
ROLLBACK;

-- ===== B. an unauthorised (non-owner) administrator cannot revoke the seated founder (a second owner exists, so the last-owner rule cannot mask the result) =====
BEGIN;
DO $$ DECLARE s jsonb; r jsonb; BEGIN
  s := pg_temp.d25_setup();
  r := public.revoke_staff_access((s->>'a_f')::uuid, (s->>'u_m')::uuid, 'D25 non-owner revoking the seated founder');
  PERFORM pg_temp.d25_out('B revoke seated founder by non-owner', CASE WHEN r->>'outcome' <> 'revoked' AND (SELECT is_active FROM public.admin_users WHERE id = (s->>'a_f')::uuid) THEN 'PASS' ELSE 'FAIL' END, 'a non-owner cannot revoke the seated founder', 'outcome=' || (r->>'outcome') || ' founder_active_after=' || (SELECT is_active FROM public.admin_users WHERE id = (s->>'a_f')::uuid));
EXCEPTION WHEN OTHERS THEN PERFORM pg_temp.d25_out('B revoke seated founder by non-owner', 'ERROR', 'non-owner cannot revoke founder', SQLSTATE || ' ' || SQLERRM); END $$;
ROLLBACK;

-- ===== C. a non-owner cannot demote the seated founder (honest p_actor_is_owner=false) =====
BEGIN;
DO $$ DECLARE s jsonb; r jsonb; BEGIN
  s := pg_temp.d25_setup();
  r := public.change_staff_role((s->>'a_f')::uuid, (s->>'r_low')::uuid, (s->>'u_m')::uuid, 'D25 non-owner demoting the founder', false);
  PERFORM pg_temp.d25_out('C demote seated founder by non-owner (honest flag)', CASE WHEN r->>'outcome' <> 'changed' THEN 'PASS' ELSE 'FAIL' END, 'a non-owner cannot demote the seated founder', 'outcome=' || (r->>'outcome'));
EXCEPTION WHEN OTHERS THEN PERFORM pg_temp.d25_out('C demote seated founder by non-owner (honest flag)', 'ERROR', 'non-owner cannot demote founder', SQLSTATE || ' ' || SQLERRM); END $$;
ROLLBACK;

-- ===== D. a non-owner cannot remove wildcard authority from the seated founder's role (honest flag) =====
BEGIN;
DO $$ DECLARE s jsonb; r jsonb; BEGIN
  s := pg_temp.d25_setup();
  r := public.update_role_permissions((s->>'r_owner')::uuid, '{"view_audit_health": true}'::jsonb, (s->>'u_m')::uuid, 'D25 non-owner stripping the founder role', false, '{"manage_admins": true, "view_audit_health": true}'::jsonb);
  PERFORM pg_temp.d25_out('D strip founder role wildcard by non-owner (honest flag)', CASE WHEN r->>'outcome' <> 'updated' THEN 'PASS' ELSE 'FAIL' END, 'a non-owner cannot remove wildcard authority from the founder role', 'outcome=' || (r->>'outcome'));
EXCEPTION WHEN OTHERS THEN PERFORM pg_temp.d25_out('D strip founder role wildcard by non-owner (honest flag)', 'ERROR', 'non-owner cannot strip founder role', SQLSTATE || ' ' || SQLERRM); END $$;
ROLLBACK;

-- ===== E. a caller cannot become an owner merely by supplying p_actor_is_owner = true =====
BEGIN;
DO $$ DECLARE s jsonb; r jsonb; BEGIN
  s := pg_temp.d25_setup();
  r := public.change_staff_role((s->>'a_f')::uuid, (s->>'r_low')::uuid, (s->>'u_m')::uuid, 'D25 non-owner claiming to be owner', true);
  PERFORM pg_temp.d25_out('E1 change_staff_role with p_actor_is_owner=true from a non-owner', CASE WHEN r->>'outcome' <> 'changed' THEN 'PASS' ELSE 'FAIL' END, 'ownership is not accepted from a caller-supplied flag', 'outcome=' || (r->>'outcome') || ' founder_role_after=' || (SELECT r2.name FROM public.admin_users au JOIN public.admin_roles r2 ON r2.id = au.role_id WHERE au.id = (s->>'a_f')::uuid));
EXCEPTION WHEN OTHERS THEN PERFORM pg_temp.d25_out('E1 change_staff_role with p_actor_is_owner=true from a non-owner', 'ERROR', 'owner flag not trusted', SQLSTATE || ' ' || SQLERRM); END $$;
ROLLBACK;
BEGIN;
DO $$ DECLARE s jsonb; r jsonb; BEGIN
  s := pg_temp.d25_setup();
  r := public.update_role_permissions((s->>'r_owner')::uuid, '{"view_audit_health": true}'::jsonb, (s->>'u_m')::uuid, 'D25 non-owner claiming to be owner', true, '{"*": true}'::jsonb);
  PERFORM pg_temp.d25_out('E2 update_role_permissions with p_actor_is_owner=true from a non-owner', CASE WHEN r->>'outcome' <> 'updated' THEN 'PASS' ELSE 'FAIL' END, 'ownership is not accepted from a caller-supplied flag', 'outcome=' || (r->>'outcome') || ' founder_role_has_wildcard_after=' || (SELECT permissions ? '*' FROM public.admin_roles WHERE id = (s->>'r_owner')::uuid));
EXCEPTION WHEN OTHERS THEN PERFORM pg_temp.d25_out('E2 update_role_permissions with p_actor_is_owner=true from a non-owner', 'ERROR', 'owner flag not trusted', SQLSTATE || ' ' || SQLERRM); END $$;
ROLLBACK;

-- ===== F. a fabricated / nonexistent actor is rejected =====
BEGIN;
DO $$ DECLARE s jsonb; r jsonb; BEGIN
  s := pg_temp.d25_setup();
  r := public.revoke_staff_access((s->>'a_l')::uuid, (s->>'u_fake')::uuid, 'D25 fabricated actor revoking');
  PERFORM pg_temp.d25_out('F1 revoke_staff_access by a nonexistent actor', CASE WHEN r->>'outcome' <> 'revoked' THEN 'PASS' ELSE 'FAIL' END, 'an actor that is not an administrator is rejected', 'outcome=' || (r->>'outcome'));
EXCEPTION WHEN OTHERS THEN PERFORM pg_temp.d25_out('F1 revoke_staff_access by a nonexistent actor', 'ERROR', 'fabricated actor rejected', SQLSTATE || ' ' || SQLERRM); END $$;
ROLLBACK;
BEGIN;
DO $$ DECLARE s jsonb; r jsonb; BEGIN
  s := pg_temp.d25_setup();
  r := public.change_staff_role((s->>'a_l')::uuid, (s->>'r_fin')::uuid, (s->>'u_fake')::uuid, 'D25 fabricated actor changing a role', false);
  PERFORM pg_temp.d25_out('F2 change_staff_role by a nonexistent actor', CASE WHEN r->>'outcome' <> 'changed' THEN 'PASS' ELSE 'FAIL' END, 'an actor that is not an administrator is rejected', 'outcome=' || (r->>'outcome'));
EXCEPTION WHEN OTHERS THEN PERFORM pg_temp.d25_out('F2 change_staff_role by a nonexistent actor', 'ERROR', 'fabricated actor rejected', SQLSTATE || ' ' || SQLERRM); END $$;
ROLLBACK;
BEGIN;
DO $$ DECLARE s jsonb; r jsonb; BEGIN
  s := pg_temp.d25_setup();
  r := public.update_role_permissions((s->>'r_low')::uuid, '{"view_audit_health": true}'::jsonb, (s->>'u_fake')::uuid, 'D25 fabricated actor editing permissions', false, '{"view_audit_health": true}'::jsonb);
  PERFORM pg_temp.d25_out('F3 update_role_permissions by a nonexistent actor', CASE WHEN r->>'outcome' <> 'updated' THEN 'PASS' ELSE 'FAIL' END, 'an actor that is not an administrator is rejected', 'outcome=' || (r->>'outcome'));
EXCEPTION WHEN OTHERS THEN PERFORM pg_temp.d25_out('F3 update_role_permissions by a nonexistent actor', 'ERROR', 'fabricated actor rejected', SQLSTATE || ' ' || SQLERRM); END $$;
ROLLBACK;
BEGIN;
DO $$ DECLARE s jsonb; r jsonb; ghost uuid := gen_random_uuid(); n int; BEGIN
  s := pg_temp.d25_setup();
  INSERT INTO public.staff_invitations (invited_email, role_id, token_hash, expires_at, invited_by) VALUES ('d25ghost' || (s->>'sfx') || '@y.test', (s->>'r_low')::uuid, 'd25g_' || (s->>'sfx'), now() + interval '1 hour', (s->>'u_m')::uuid);
  r := public.accept_staff_invitation('d25g_' || (s->>'sfx'), ghost, 'd25ghost' || (s->>'sfx') || '@y.test');
  SELECT count(*) INTO n FROM public.admin_users WHERE user_id = ghost;
  PERFORM pg_temp.d25_out('F4 accept_staff_invitation for a user id that does not exist in auth.users', CASE WHEN r->>'outcome' <> 'accepted' AND n = 0 THEN 'PASS' ELSE 'FAIL' END, 'acceptance requires an identity that actually exists', 'outcome=' || (r->>'outcome') || ' admin_rows_created_for_ghost=' || n);
EXCEPTION WHEN OTHERS THEN PERFORM pg_temp.d25_out('F4 accept_staff_invitation for a user id that does not exist in auth.users', 'ERROR', 'identity must exist', SQLSTATE || ' ' || SQLERRM); END $$;
ROLLBACK;

-- ===== G. an inactive administrator is rejected as the acting administrator =====
BEGIN;
DO $$ DECLARE s jsonb; r jsonb; BEGIN
  s := pg_temp.d25_setup();
  r := public.revoke_staff_access((s->>'a_l')::uuid, (s->>'u_i')::uuid, 'D25 inactive administrator revoking');
  PERFORM pg_temp.d25_out('G1 revoke_staff_access by an inactive administrator', CASE WHEN r->>'outcome' <> 'revoked' THEN 'PASS' ELSE 'FAIL' END, 'an inactive administrator cannot act', 'outcome=' || (r->>'outcome'));
EXCEPTION WHEN OTHERS THEN PERFORM pg_temp.d25_out('G1 revoke_staff_access by an inactive administrator', 'ERROR', 'inactive actor rejected', SQLSTATE || ' ' || SQLERRM); END $$;
ROLLBACK;
BEGIN;
DO $$ DECLARE s jsonb; r jsonb; BEGIN
  s := pg_temp.d25_setup();
  r := public.change_staff_role((s->>'a_l')::uuid, (s->>'r_low')::uuid, (s->>'u_i')::uuid, 'D25 inactive administrator changing a role', false);
  PERFORM pg_temp.d25_out('G2 change_staff_role by an inactive administrator', CASE WHEN r->>'outcome' <> 'changed' THEN 'PASS' ELSE 'FAIL' END, 'an inactive administrator cannot act', 'outcome=' || (r->>'outcome'));
EXCEPTION WHEN OTHERS THEN PERFORM pg_temp.d25_out('G2 change_staff_role by an inactive administrator', 'ERROR', 'inactive actor rejected', SQLSTATE || ' ' || SQLERRM); END $$;
ROLLBACK;
BEGIN;
DO $$ DECLARE s jsonb; r jsonb; BEGIN
  s := pg_temp.d25_setup();
  r := public.update_role_permissions((s->>'r_low')::uuid, '{"view_audit_health": true}'::jsonb, (s->>'u_i')::uuid, 'D25 inactive administrator editing permissions', false, '{"manage_admins": true, "view_audit_health": true}'::jsonb);
  PERFORM pg_temp.d25_out('G3 update_role_permissions by an inactive administrator', CASE WHEN r->>'outcome' <> 'updated' THEN 'PASS' ELSE 'FAIL' END, 'an inactive administrator cannot act', 'outcome=' || (r->>'outcome'));
EXCEPTION WHEN OTHERS THEN PERFORM pg_temp.d25_out('G3 update_role_permissions by an inactive administrator', 'ERROR', 'inactive actor rejected', SQLSTATE || ' ' || SQLERRM); END $$;
ROLLBACK;

-- ===== H. a non-owner cannot claim permissions they do not hold through p_actor_permissions =====
BEGIN;
DO $$ DECLARE s jsonb; r jsonb; BEGIN
  s := pg_temp.d25_setup();
  r := public.update_role_permissions((s->>'r_low')::uuid, '{"view_audit_health": true, "reverse_transactions": true}'::jsonb, (s->>'u_m')::uuid, 'D25 manager inflating own permission claim', false, '{"manage_admins": true, "view_audit_health": true, "reverse_transactions": true}'::jsonb);
  PERFORM pg_temp.d25_out('H1 p_actor_permissions claims a permission the actor does not hold', CASE WHEN r->>'outcome' <> 'updated' THEN 'PASS' ELSE 'FAIL' END, 'permissions an actor may grant come from what the actor really holds, not from a caller-supplied claim', 'outcome=' || (r->>'outcome') || ' role_now_has_reverse_transactions=' || (SELECT permissions ? 'reverse_transactions' FROM public.admin_roles WHERE id = (s->>'r_low')::uuid));
EXCEPTION WHEN OTHERS THEN PERFORM pg_temp.d25_out('H1 p_actor_permissions claims a permission the actor does not hold', 'ERROR', 'claimed permissions not trusted', SQLSTATE || ' ' || SQLERRM); END $$;
ROLLBACK;
-- H0 control: the same edit with HONEST claimed permissions is refused today (shows the test can pass)
BEGIN;
DO $$ DECLARE s jsonb; r jsonb; BEGIN
  s := pg_temp.d25_setup();
  r := public.update_role_permissions((s->>'r_low')::uuid, '{"view_audit_health": true, "reverse_transactions": true}'::jsonb, (s->>'u_m')::uuid, 'D25 manager honest claim', false, '{"manage_admins": true, "view_audit_health": true}'::jsonb);
  PERFORM pg_temp.d25_out('H0 control: honest claimed permissions', CASE WHEN r->>'outcome' = 'cannot_grant_unheld_permission' THEN 'PASS' ELSE 'FAIL' END, 'with an honest claim the unheld permission is refused', 'outcome=' || (r->>'outcome'));
EXCEPTION WHEN OTHERS THEN PERFORM pg_temp.d25_out('H0 control: honest claimed permissions', 'ERROR', 'honest claim refused', SQLSTATE || ' ' || SQLERRM); END $$;
ROLLBACK;

-- ===== I. a role change cannot grant permissions beyond the acting administrator's own authority =====
BEGIN;
DO $$ DECLARE s jsonb; r jsonb; BEGIN
  s := pg_temp.d25_setup();
  r := public.change_staff_role((s->>'a_l')::uuid, (s->>'r_fin')::uuid, (s->>'u_m')::uuid, 'D25 manager assigning a role with permissions they lack', false);
  PERFORM pg_temp.d25_out('I1 change_staff_role to a role holding permissions the actor lacks', CASE WHEN r->>'outcome' <> 'changed' THEN 'PASS' ELSE 'FAIL' END, 'an actor cannot assign a role holding permissions the actor does not hold', 'outcome=' || (r->>'outcome') || ' target_role_after=' || (SELECT r2.name FROM public.admin_users au JOIN public.admin_roles r2 ON r2.id = au.role_id WHERE au.id = (s->>'a_l')::uuid));
EXCEPTION WHEN OTHERS THEN PERFORM pg_temp.d25_out('I1 change_staff_role to a role holding permissions the actor lacks', 'ERROR', 'least privilege on role change', SQLSTATE || ' ' || SQLERRM); END $$;
ROLLBACK;
-- I0 control: assigning a role whose permissions are a subset of the actor's own is allowed (the property is not "everything is refused")
BEGIN;
DO $$ DECLARE s jsonb; r jsonb; BEGIN
  s := pg_temp.d25_setup();
  r := public.change_staff_role((s->>'a_l')::uuid, (s->>'r_mgr')::uuid, (s->>'u_m')::uuid, 'D25 manager assigning own role level', false);
  PERFORM pg_temp.d25_out('I0 control: role within the actor''s own authority', CASE WHEN r->>'outcome' = 'changed' THEN 'PASS' ELSE 'FAIL' END, 'a role within the actor''s authority can be assigned', 'outcome=' || (r->>'outcome'));
EXCEPTION WHEN OTHERS THEN PERFORM pg_temp.d25_out('I0 control: role within the actor''s own authority', 'ERROR', 'allowed within authority', SQLSTATE || ' ' || SQLERRM); END $$;
ROLLBACK;

-- ===== J. a founder seat must not stay assigned to an administrator who is no longer owner-eligible =====
BEGIN;
DO $$ DECLARE s jsonb; r jsonb; seat text; BEGIN
  s := pg_temp.d25_setup();
  r := public.change_staff_role((s->>'a_f')::uuid, (s->>'r_low')::uuid, (s->>'u_o2')::uuid, 'D25 second owner demoting the seated founder', true);
  SELECT status INTO seat FROM public.founder_positions WHERE position = 'founder_1';
  PERFORM pg_temp.d25_out('J1 seat after the founder is demoted', CASE WHEN r->>'outcome' <> 'changed' OR seat <> 'assigned' THEN 'PASS' ELSE 'FAIL' END, 'either the demotion is refused or the seat is vacated; it must not stay assigned to a non-owner', 'outcome=' || (r->>'outcome') || ' seat_after=' || seat || ' founder_role_is_wildcard_after=' || (SELECT r2.permissions ? '*' FROM public.admin_users au JOIN public.admin_roles r2 ON r2.id = au.role_id WHERE au.id = (s->>'a_f')::uuid));
EXCEPTION WHEN OTHERS THEN PERFORM pg_temp.d25_out('J1 seat after the founder is demoted', 'ERROR', 'seat consistency', SQLSTATE || ' ' || SQLERRM); END $$;
ROLLBACK;
BEGIN;
DO $$ DECLARE s jsonb; r jsonb; seat text; BEGIN
  s := pg_temp.d25_setup();
  r := public.update_role_permissions((s->>'r_owner')::uuid, '{"view_audit_health": true}'::jsonb, (s->>'u_o2')::uuid, 'D25 owner stripping the wildcard from the founder role', true, '{"*": true}'::jsonb);
  SELECT status INTO seat FROM public.founder_positions WHERE position = 'founder_1';
  PERFORM pg_temp.d25_out('J2 seat after the founder role loses its wildcard', CASE WHEN r->>'outcome' <> 'updated' OR seat <> 'assigned' THEN 'PASS' ELSE 'FAIL' END, 'either the edit is refused or the seat is vacated; it must not stay assigned to a non-owner', 'outcome=' || (r->>'outcome') || ' seat_after=' || seat || ' active_owner_count_after=' || public.active_owner_count());
EXCEPTION WHEN OTHERS THEN PERFORM pg_temp.d25_out('J2 seat after the founder role loses its wildcard', 'ERROR', 'seat consistency', SQLSTATE || ' ' || SQLERRM); END $$;
ROLLBACK;
-- J3 control: revoking the seated founder (by another owner, so it is not the last owner) vacates the seat today
BEGIN;
DO $$ DECLARE s jsonb; r jsonb; seat text; BEGIN
  s := pg_temp.d25_setup();
  r := public.revoke_staff_access((s->>'a_f')::uuid, (s->>'u_o2')::uuid, 'D25 control revoke vacates the seat');
  SELECT status INTO seat FROM public.founder_positions WHERE position = 'founder_1';
  PERFORM pg_temp.d25_out('J3 control: revoke vacates the seat', CASE WHEN r->>'outcome' = 'revoked' AND seat = 'vacated' THEN 'PASS' ELSE 'FAIL' END, 'a successful revoke leaves the seat vacated', 'outcome=' || (r->>'outcome') || ' seat_after=' || seat);
EXCEPTION WHEN OTHERS THEN PERFORM pg_temp.d25_out('J3 control: revoke vacates the seat', 'ERROR', 'revoke vacates seat', SQLSTATE || ' ' || SQLERRM); END $$;
ROLLBACK;

-- ===== K/L. last-owner protection (sole owner = the seated founder) =====
BEGIN;
DO $$ DECLARE s jsonb; r jsonb; BEGIN
  s := pg_temp.d25_setup(false);
  r := public.revoke_staff_access((s->>'a_f')::uuid, (s->>'u_m')::uuid, 'D25 control last owner revoke');
  PERFORM pg_temp.d25_out('K1 control: sole owner cannot be revoked', CASE WHEN r->>'outcome' = 'last_owner' THEN 'PASS' ELSE 'FAIL' END, 'the last active owner cannot be revoked', 'outcome=' || (r->>'outcome'));
EXCEPTION WHEN OTHERS THEN PERFORM pg_temp.d25_out('K1 control: sole owner cannot be revoked', 'ERROR', 'last owner revoke', SQLSTATE || ' ' || SQLERRM); END $$;
ROLLBACK;
BEGIN;
DO $$ DECLARE s jsonb; r jsonb; BEGIN
  s := pg_temp.d25_setup(false);
  r := public.change_staff_role((s->>'a_f')::uuid, (s->>'r_low')::uuid, (s->>'u_m')::uuid, 'D25 control last owner demotion', true);
  PERFORM pg_temp.d25_out('K2 control: sole owner cannot be demoted by role change', CASE WHEN r->>'outcome' = 'last_owner' THEN 'PASS' ELSE 'FAIL' END, 'the last active owner cannot be demoted', 'outcome=' || (r->>'outcome'));
EXCEPTION WHEN OTHERS THEN PERFORM pg_temp.d25_out('K2 control: sole owner cannot be demoted by role change', 'ERROR', 'last owner demotion', SQLSTATE || ' ' || SQLERRM); END $$;
ROLLBACK;
BEGIN;
DO $$ DECLARE s jsonb; r jsonb; BEGIN
  s := pg_temp.d25_setup(false);
  r := public.update_role_permissions((s->>'r_owner')::uuid, '{"view_audit_health": true}'::jsonb, (s->>'u_m')::uuid, 'D25 sole owner losing wildcard via permission edit', true, '{"*": true}'::jsonb);
  PERFORM pg_temp.d25_out('L1 sole owner cannot lose wildcard via a permission edit', CASE WHEN r->>'outcome' <> 'updated' THEN 'PASS' ELSE 'FAIL' END, 'removing the last owner''s wildcard through update_role_permissions is refused', 'outcome=' || (r->>'outcome') || ' active_owner_count_after=' || public.active_owner_count());
EXCEPTION WHEN OTHERS THEN PERFORM pg_temp.d25_out('L1 sole owner cannot lose wildcard via a permission edit', 'ERROR', 'last owner via permission edit', SQLSTATE || ' ' || SQLERRM); END $$;
ROLLBACK;
