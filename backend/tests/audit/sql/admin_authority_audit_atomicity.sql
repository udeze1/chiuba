-- DAY 25 audit-atomicity test for the four staff-administration functions, with the failure injected INSIDE the database transaction at the audit-insert boundary (not by dropping an HTTP request).
-- DISPOSABLE opfund_verify_v ONLY (refused elsewhere). Every case runs in its own BEGIN ... ROLLBACK, so the injection trigger, its function and every synthetic record disappear with the rollback; nothing persists and no audit table or function is changed.
-- METHOD: inside the case transaction a test-only BEFORE INSERT trigger is attached to audit_logs (or admin_actions) that raises D25_INJECTED_AUDIT_FAILURE for exactly the row the function under test writes. The function is then called inside a plpgsql sub-block, and the
--   state afterwards is read: the authority change must be absent and neither audit row may remain. For an admin_actions failure the message also records how many first-audit rows were visible at the moment of failure, to show the first insert really happened before the second failed.
--   CONTROL cases ('none') run the same call with no injection and require the change and exactly one row in each audit table, so a PASS above cannot be an artefact of the observation method.
-- LIMITS (also stated in the report): the failure is a raised error at BEFORE INSERT; a failure at COMMIT time (deferred constraint), a crash, or a lost connection are not simulated. Postgres statement atomicity does most of the work: the test shows the four functions add nothing that swallows the error (no exception handler).
-- Run:  psql -X -h 127.0.0.1 -p 5432 -U postgres -d opfund_verify_v -v ON_ERROR_STOP=1 -f backend/tests/audit/sql/admin_authority_audit_atomicity.sql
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

CREATE FUNCTION pg_temp.d25_setup(p_second_owner boolean DEFAULT true) RETURNS jsonb LANGUAGE plpgsql AS $f$
DECLARE
  org uuid; r_owner uuid; r_mgr uuid; r_low uuid; r_fin uuid; sfx text := substr(md5(random()::text), 1, 8);
  u_f uuid := gen_random_uuid(); u_o2 uuid := gen_random_uuid(); u_m uuid := gen_random_uuid(); u_l uuid := gen_random_uuid(); u_i uuid := gen_random_uuid();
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
  RETURN jsonb_build_object('org', org, 'sfx', sfx, 'r_owner', r_owner, 'r_mgr', r_mgr, 'r_low', r_low, 'r_fin', r_fin, 'u_f', u_f, 'u_o2', u_o2, 'u_m', u_m, 'u_l', u_l, 'u_i', u_i, 'a_f', a_f, 'a_o2', a_o2, 'a_m', a_m, 'a_l', a_l, 'a_i', a_i);
END $f$;

CREATE FUNCTION pg_temp.d25_atomicity(p_op text, p_tbl text) RETURNS void LANGUAGE plpgsql AS $f$
DECLARE
  s jsonb; r jsonb; err text; fired boolean; act_al text; act_aa text; sfx text; u_new uuid := gen_random_uuid(); role_before uuid; perms_before jsonb; changed boolean;
  al0 int; aa0 int; al1 int; aa1 int; ok boolean; verdict text; detail text; label text; first_seen text;
BEGIN
  label := 'AT ' || p_op || ' | failure at ' || CASE p_tbl WHEN 'none' THEN 'no table (control)' ELSE p_tbl END;
  s := pg_temp.d25_setup(true); sfx := s->>'sfx';
  act_al := CASE p_op WHEN 'accept' THEN 'staff_invitation_accepted' WHEN 'revoke' THEN 'staff_access_revoked' WHEN 'change' THEN 'staff_role_changed' ELSE 'role_permissions_changed' END;
  act_aa := CASE p_op WHEN 'accept' THEN 'accept_staff_invitation' WHEN 'revoke' THEN 'revoke_admin' WHEN 'change' THEN 'change_admin_role' ELSE 'update_role_permissions' END;
  IF p_op = 'accept' THEN
    INSERT INTO auth.users (id) VALUES (u_new);
    INSERT INTO public.staff_invitations (invited_email, role_id, token_hash, expires_at, invited_by) VALUES ('d25acc' || sfx || '@y.test', (s->>'r_low')::uuid, 'd25a_' || sfx, now() + interval '1 hour', (s->>'u_m')::uuid);
  END IF;
  role_before := (SELECT role_id FROM public.admin_users WHERE id = (s->>'a_l')::uuid);
  perms_before := (SELECT permissions FROM public.admin_roles WHERE id = (s->>'r_low')::uuid);
  al0 := (SELECT count(*) FROM public.audit_logs WHERE action = act_al); aa0 := (SELECT count(*) FROM public.admin_actions WHERE action_type = act_aa);
  IF p_tbl <> 'none' THEN
    EXECUTE format('CREATE FUNCTION public.zz_d25_fail() RETURNS trigger LANGUAGE plpgsql AS %L',
      'BEGIN RAISE EXCEPTION ''D25_INJECTED_AUDIT_FAILURE first_audit_rows_visible=%'', (SELECT count(*) FROM public.audit_logs WHERE action = ' || quote_literal(act_al) || ') USING ERRCODE = ''AU999''; END');
    EXECUTE format('CREATE TRIGGER zz_d25_inject BEFORE INSERT ON public.%I FOR EACH ROW WHEN (NEW.%I = %L) EXECUTE FUNCTION public.zz_d25_fail()', p_tbl, CASE p_tbl WHEN 'audit_logs' THEN 'action' ELSE 'action_type' END, CASE p_tbl WHEN 'audit_logs' THEN act_al ELSE act_aa END);
  END IF;
  BEGIN
    r := CASE p_op
      WHEN 'accept' THEN public.accept_staff_invitation('d25a_' || sfx, u_new, 'd25acc' || sfx || '@y.test')
      WHEN 'revoke' THEN public.revoke_staff_access((s->>'a_l')::uuid, (s->>'u_o2')::uuid, 'D25 audit atomicity probe')
      WHEN 'change' THEN public.change_staff_role((s->>'a_l')::uuid, (s->>'r_mgr')::uuid, (s->>'u_o2')::uuid, 'D25 audit atomicity probe', true)
      ELSE public.update_role_permissions((s->>'r_low')::uuid, '{"view_audit_health": true, "manage_support": true}'::jsonb, (s->>'u_o2')::uuid, 'D25 audit atomicity probe', true, '{"*": true}'::jsonb) END;
  EXCEPTION WHEN OTHERS THEN err := SQLERRM; END;
  fired := coalesce(err, '') LIKE '%D25_INJECTED_AUDIT_FAILURE%';
  changed := CASE p_op
    WHEN 'accept' THEN EXISTS (SELECT 1 FROM public.admin_users WHERE user_id = u_new) OR (SELECT status FROM public.staff_invitations WHERE token_hash = 'd25a_' || sfx) <> 'pending'
    WHEN 'revoke' THEN NOT (SELECT is_active FROM public.admin_users WHERE id = (s->>'a_l')::uuid)
    WHEN 'change' THEN (SELECT role_id FROM public.admin_users WHERE id = (s->>'a_l')::uuid) <> role_before
    ELSE (SELECT permissions FROM public.admin_roles WHERE id = (s->>'r_low')::uuid) <> perms_before END;
  al1 := (SELECT count(*) FROM public.audit_logs WHERE action = act_al) - al0; aa1 := (SELECT count(*) FROM public.admin_actions WHERE action_type = act_aa) - aa0;
  first_seen := coalesce(substring(err from 'first_audit_rows_visible=([0-9]+)'), 'n/a');
  IF p_tbl = 'none' THEN
    ok := (r->>'outcome') IN ('accepted', 'revoked', 'changed', 'updated') AND changed AND al1 = 1 AND aa1 = 1;
    verdict := CASE WHEN ok THEN 'PASS' ELSE 'FAIL' END;
    detail := 'outcome=' || coalesce(r->>'outcome', 'null') || ' authority_changed=' || changed || ' audit_logs_rows_added=' || al1 || ' admin_actions_rows_added=' || aa1;
    PERFORM pg_temp.d25_out(label, verdict, 'control: without injection the change happens and exactly one row lands in each audit table', detail);
  ELSIF NOT fired THEN
    PERFORM pg_temp.d25_out(label, 'ERROR', 'injection must fire at the audit insert', 'injection did not fire; err=' || coalesce(err, 'none') || ' outcome=' || coalesce(r->>'outcome', 'null'));
  ELSE
    ok := NOT changed AND al1 = 0 AND aa1 = 0;
    verdict := CASE WHEN ok THEN 'PASS' ELSE 'FAIL' END;
    detail := 'injected_failure_fired=true authority_change_present_after=' || changed || ' audit_logs_rows_left=' || al1 || ' admin_actions_rows_left=' || aa1 || ' first_audit_rows_visible_at_failure=' || first_seen || ' (baseline ' || al0 || ')';
    PERFORM pg_temp.d25_out(label, verdict, 'an audit-insert failure rolls back the authority change and leaves no audit row in either table', detail);
  END IF;
EXCEPTION WHEN OTHERS THEN
  PERFORM pg_temp.d25_out(label, 'ERROR', 'case must run', SQLSTATE || ' ' || SQLERRM);
END $f$;

BEGIN; SELECT pg_temp.d25_atomicity('accept', 'none'); ROLLBACK;
BEGIN; SELECT pg_temp.d25_atomicity('revoke', 'none'); ROLLBACK;
BEGIN; SELECT pg_temp.d25_atomicity('change', 'none'); ROLLBACK;
BEGIN; SELECT pg_temp.d25_atomicity('update', 'none'); ROLLBACK;
BEGIN; SELECT pg_temp.d25_atomicity('accept', 'audit_logs'); ROLLBACK;
BEGIN; SELECT pg_temp.d25_atomicity('accept', 'admin_actions'); ROLLBACK;
BEGIN; SELECT pg_temp.d25_atomicity('revoke', 'audit_logs'); ROLLBACK;
BEGIN; SELECT pg_temp.d25_atomicity('revoke', 'admin_actions'); ROLLBACK;
BEGIN; SELECT pg_temp.d25_atomicity('change', 'audit_logs'); ROLLBACK;
BEGIN; SELECT pg_temp.d25_atomicity('change', 'admin_actions'); ROLLBACK;
BEGIN; SELECT pg_temp.d25_atomicity('update', 'audit_logs'); ROLLBACK;
BEGIN; SELECT pg_temp.d25_atomicity('update', 'admin_actions'); ROLLBACK;

-- MUTATION CONTROL (test-only; a temporary function that exists only inside this rolled-back transaction, never in the schema): a deliberately NON-atomic copy of the revoke path that SWALLOWS an audit failure.
-- The same observation must flag it. 'PASS' below means the method DETECTED the broken implementation (authority change kept, audit rows gone); it says nothing about the real functions.
CREATE FUNCTION pg_temp.d25_mutant_revoke(p_admin_user_id uuid, p_actor uuid) RETURNS jsonb LANGUAGE plpgsql AS $f$
DECLARE au public.admin_users%ROWTYPE;
BEGIN
  SELECT * INTO au FROM public.admin_users WHERE id = p_admin_user_id FOR UPDATE;
  UPDATE public.admin_users SET is_active = false WHERE id = au.id;
  BEGIN
    INSERT INTO public.audit_logs (action, outcome, actor_type, actor_id, user_id, entity_type, entity_id, source, reason) VALUES ('staff_access_revoked', 'succeeded', 'staff', p_actor, au.user_id, 'admin_user', au.id, 'api', 'mutant');
    INSERT INTO public.admin_actions (org_id, actor_id, action_type, target_entity_type, target_entity_id, reason) VALUES (au.org_id, p_actor, 'revoke_admin', 'user', au.user_id, 'mutant');
  EXCEPTION WHEN OTHERS THEN NULL;
  END;
  RETURN jsonb_build_object('outcome', 'revoked');
END $f$;
BEGIN;
DO $$ DECLARE s jsonb; r jsonb; al0 int; aa0 int; al1 int; aa1 int; changed boolean; BEGIN
  s := pg_temp.d25_setup(true);
  al0 := (SELECT count(*) FROM public.audit_logs WHERE action = 'staff_access_revoked'); aa0 := (SELECT count(*) FROM public.admin_actions WHERE action_type = 'revoke_admin');
  EXECUTE 'CREATE FUNCTION public.zz_d25_fail() RETURNS trigger LANGUAGE plpgsql AS $b$ BEGIN RAISE EXCEPTION ''D25_INJECTED_AUDIT_FAILURE'' USING ERRCODE = ''AU999''; END $b$';
  EXECUTE 'CREATE TRIGGER zz_d25_inject BEFORE INSERT ON public.admin_actions FOR EACH ROW WHEN (NEW.action_type = ''revoke_admin'') EXECUTE FUNCTION public.zz_d25_fail()';
  r := pg_temp.d25_mutant_revoke((s->>'a_l')::uuid, (s->>'u_o2')::uuid);
  changed := NOT (SELECT is_active FROM public.admin_users WHERE id = (s->>'a_l')::uuid);
  al1 := (SELECT count(*) FROM public.audit_logs WHERE action = 'staff_access_revoked') - al0; aa1 := (SELECT count(*) FROM public.admin_actions WHERE action_type = 'revoke_admin') - aa0;
  PERFORM pg_temp.d25_out('MUT swallowing mutant is flagged non-atomic', CASE WHEN changed AND al1 = 0 AND aa1 = 0 THEN 'PASS' ELSE 'FAIL' END, 'mutation control: the observation method must flag an implementation that keeps the change but loses the audit rows', 'mutant_outcome=' || (r->>'outcome') || ' authority_change_kept=' || changed || ' audit_logs_rows=' || al1 || ' admin_actions_rows=' || aa1);
EXCEPTION WHEN OTHERS THEN PERFORM pg_temp.d25_out('MUT swallowing mutant is flagged non-atomic', 'ERROR', 'mutation control', SQLSTATE || ' ' || SQLERRM); END $$;
ROLLBACK;
