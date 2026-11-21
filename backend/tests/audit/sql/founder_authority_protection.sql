-- Day 45: SQL proof of FOUNDER AUTHORITY PROTECTION. LOCAL DISPOSABLE DATABASE ONLY (built from the regenerated baseline + the Stage 3.2a pilot 20261122090000; then, for the "after" run,
-- 20261123090000_founder_authority_protection.sql). The file runs in ONE transaction and ALWAYS rolls back; every probe is additionally undone with a sub-transaction rollback, so each probe starts
-- from the same fixtures. It is written FAILING-FIRST: each test states the SAFE behaviour; run before the migration, the tests that expose a vulnerability FAIL; run after, they PASS.
-- Output: RESULT|PASS|FAIL|name|detail, then SUMMARY. Legacy functions and direct table writes are driven as role service_role (the real API-side role); JWT functions as role authenticated with request.jwt.claims.
-- Concurrency is NOT here (a single session cannot be concurrent): see run_founder_concurrency.sh.
\set ON_ERROR_STOP off
\pset tuples_only on
BEGIN;
CREATE TEMP TABLE t_res (n serial, name text, ok boolean, detail text); GRANT ALL ON t_res TO PUBLIC;
CREATE OR REPLACE FUNCTION pg_temp.chk(n text, cond boolean, d text) RETURNS void LANGUAGE plpgsql AS $$ BEGIN INSERT INTO t_res (name, ok, detail) VALUES (n, COALESCE(cond, false), d); RAISE NOTICE 'RESULT|%|%|%', CASE WHEN COALESCE(cond, false) THEN 'PASS' ELSE 'FAIL' END, n, translate(COALESCE(d, ''), chr(10) || chr(13), '  '); END $$;
CREATE OR REPLACE FUNCTION pg_temp.probe(p_role text, p_claims text, p_setup text, p_sql text, p_check text DEFAULT NULL) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE r jsonb; ck boolean; m text; st text;
BEGIN
  BEGIN
    BEGIN
      IF p_setup IS NOT NULL THEN BEGIN EXECUTE p_setup; EXCEPTION WHEN OTHERS THEN RAISE EXCEPTION 'probe setup failed: %', SQLERRM USING ERRCODE = 'P0098'; END; END IF;
      EXECUTE format('SET LOCAL ROLE %I', p_role);
      PERFORM set_config('request.jwt.claims', COALESCE(p_claims, ''), true);
      EXECUTE p_sql INTO r;
      RESET ROLE;
      r := jsonb_build_object('ok', true, 'result', r);
    EXCEPTION WHEN OTHERS THEN
      GET STACKED DIAGNOSTICS m = MESSAGE_TEXT; st := SQLSTATE;
      r := jsonb_build_object('ok', false, 'sqlstate', st, 'message', left(m, 160));
    END;
    PERFORM set_config('request.jwt.claims', '', true); RESET ROLE;
    IF p_check IS NOT NULL THEN
      BEGIN EXECUTE p_check INTO ck; EXCEPTION WHEN OTHERS THEN ck := NULL; END;   -- a check that cannot run (e.g. the function under test does not exist yet) counts as "not proven"
      r := r || jsonb_build_object('check', ck);
    END IF;
    RAISE EXCEPTION 'probe_undo' USING ERRCODE = 'P0099';
  EXCEPTION WHEN SQLSTATE 'P0099' THEN NULL;
  END;
  RETURN r;
END $$;
CREATE OR REPLACE FUNCTION pg_temp.oc(r jsonb) RETURNS text LANGUAGE sql AS $$ SELECT CASE WHEN (r->>'ok')::boolean THEN COALESCE(r->'result'->>'outcome', 'ok') ELSE 'ERR:' || COALESCE(r->>'sqlstate','?') || ':' || COALESCE(r->>'message','') END $$;
-- "refused" = the call raised, or returned an outcome other than the success outcome
CREATE OR REPLACE FUNCTION pg_temp.refused(r jsonb, success text) RETURNS boolean LANGUAGE sql AS $$ SELECT NOT ((r->>'ok')::boolean AND (r->'result'->>'outcome') = success) $$;
CREATE OR REPLACE FUNCTION pg_temp.h(t text) RETURNS text LANGUAGE sql AS $$ SELECT encode(sha256(convert_to(t, 'UTF8')), 'hex') $$;
CREATE TEMP TABLE t_id (k text PRIMARY KEY, id uuid, user_id uuid); GRANT ALL ON t_id TO PUBLIC;
CREATE OR REPLACE FUNCTION pg_temp.aid(k text) RETURNS uuid LANGUAGE sql AS $$ SELECT id FROM t_id WHERE t_id.k = $1 $$;
CREATE OR REPLACE FUNCTION pg_temp.uid(k text) RETURNS uuid LANGUAGE sql AS $$ SELECT user_id FROM t_id WHERE t_id.k = $1 $$;
CREATE OR REPLACE FUNCTION pg_temp.claims(p_sub text, p_over jsonb DEFAULT '{}') RETURNS text LANGUAGE sql AS $$ SELECT (jsonb_build_object('sub', p_sub, 'role', 'authenticated', 'aal', 'aal2', 'exp', extract(epoch FROM now())::bigint + 3600) || p_over)::text $$;

-- ── fixtures (synthetic, random ids) ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────
DO $$
DECLARE org uuid := gen_random_uuid(); fo uuid; ow uuid; mg uuid; orr uuid; or2 uuid; u uuid; a uuid; kk text;
BEGIN
  INSERT INTO public.admin_roles (org_id, name, permissions) VALUES (org, 'founder_owner', '{"*": true}') RETURNING id INTO fo;
  INSERT INTO public.admin_roles (org_id, name, permissions) VALUES (org, 'ZZ_TEST d45 other owner', '{"*": true}') RETURNING id INTO ow;
  INSERT INTO public.admin_roles (org_id, name, permissions) VALUES (org, 'ZZ_TEST d45 manager', '{"manage_admins": true, "manage_support": true}') RETURNING id INTO mg;
  INSERT INTO public.admin_roles (org_id, name, permissions) VALUES (org, 'ZZ_TEST d45 ordinary', '{"manage_support": true}') RETURNING id INTO orr;
  INSERT INTO public.admin_roles (org_id, name, permissions) VALUES (org, 'ZZ_TEST d45 ordinary two', '{"manage_disputes": true}') RETURNING id INTO or2;
  INSERT INTO t_id VALUES ('org', org, NULL), ('FO', fo, NULL), ('OW', ow, NULL), ('MG', mg, NULL), ('OR', orr, NULL), ('OR2', or2, NULL);
  FOREACH kk IN ARRAY ARRAY['F', 'OWN', 'MGR', 'ORD', 'TGT'] LOOP
    u := gen_random_uuid();
    INSERT INTO auth.users (id, email, email_confirmed_at) VALUES (u, lower(kk) || '@d45.test', now());
    INSERT INTO public.admin_users (org_id, user_id, role_id, is_active)
    VALUES (org, u, CASE kk WHEN 'F' THEN fo WHEN 'OWN' THEN ow WHEN 'MGR' THEN mg ELSE orr END, true) RETURNING id INTO a;
    INSERT INTO t_id VALUES (kk, a, u);
  END LOOP;
  INSERT INTO public.founder_positions (position, status) VALUES ('founder_1', 'unassigned'), ('founder_2', 'unassigned') ON CONFLICT (position) DO NOTHING;
  UPDATE public.founder_positions SET admin_user_id = (SELECT id FROM t_id WHERE k = 'F'), status = 'assigned', assigned_at = now(), assigned_by = (SELECT user_id FROM t_id WHERE k = 'F') WHERE position = 'founder_1';
  -- auth users for the invitation tests: a confirmed one, an unconfirmed one, a confirmed one with a different email (the "forger")
  INSERT INTO auth.users (id, email, email_confirmed_at) VALUES (gen_random_uuid(), 'invitee_ok@d45.test', now()), (gen_random_uuid(), 'invitee_unconf@d45.test', NULL), (gen_random_uuid(), 'attacker@d45.test', now()),
    (gen_random_uuid(), 'invitee_f2@d45.test', now()), (gen_random_uuid(), 'invitee_exp@d45.test', now()), (gen_random_uuid(), 'invitee_rev@d45.test', now()), (gen_random_uuid(), 'invitee_badpos@d45.test', now());
  INSERT INTO t_id SELECT 'AU_' || split_part(email, '@', 1), id, id FROM auth.users WHERE email LIKE '%@d45.test' AND email LIKE 'invitee_%' OR email = 'attacker@d45.test';
END $$;
-- invitations (token = 'tok-<key>')
CREATE OR REPLACE FUNCTION pg_temp.mkinv(p_key text, p_email text, p_role text, p_pos text, p_status text, p_age interval, p_life interval) RETURNS void LANGUAGE plpgsql AS $$
BEGIN INSERT INTO public.staff_invitations (invited_email, role_id, position, token_hash, status, expires_at, invited_by, created_at)
  VALUES (p_email, (SELECT id FROM t_id WHERE k = p_role), p_pos, pg_temp.h('tok-' || p_key), p_status, now() - p_age + p_life, (SELECT user_id FROM t_id WHERE k = 'OWN'), now() - p_age); END $$;
SELECT pg_temp.mkinv('ok',      'invitee_ok@d45.test',      'OR', NULL,        'pending', interval '1 hour', interval '72 hours');
SELECT pg_temp.mkinv('ghost',   'ghost@d45.test',           'OR', NULL,        'pending', interval '1 hour', interval '72 hours');
SELECT pg_temp.mkinv('unconf',  'invitee_unconf@d45.test',  'OR', NULL,        'pending', interval '1 hour', interval '72 hours');
SELECT pg_temp.mkinv('victim',  'victim@d45.test',          'OR', NULL,        'pending', interval '1 hour', interval '72 hours');
SELECT pg_temp.mkinv('exp',     'invitee_exp@d45.test',     'OR', NULL,        'pending', interval '4 days', interval '72 hours');
SELECT pg_temp.mkinv('rev',     'invitee_rev@d45.test',     'OR', NULL,        'revoked', interval '1 hour', interval '72 hours');
SELECT pg_temp.mkinv('badpos',  'invitee_badpos@d45.test',  'MG', 'founder_2', 'pending', interval '1 hour', interval '72 hours');
SELECT pg_temp.mkinv('f2',      'invitee_f2@d45.test',      'FO', 'founder_2', 'pending', interval '1 hour', interval '72 hours');
SELECT pg_temp.mkinv('p1',      'invitee_ok@d45.test',      'FO', 'founder_1', 'pending', interval '1 hour', interval '72 hours');
SELECT pg_temp.mkinv('dupseat', 'f@d45.test',               'FO', 'founder_2', 'pending', interval '1 hour', interval '72 hours');

DO $$
DECLARE r jsonb; ck text; sup text; svc text := 'service_role';
  F uuid := pg_temp.aid('F'); FU uuid := pg_temp.uid('F'); OWN uuid := pg_temp.aid('OWN'); OWNU uuid := pg_temp.uid('OWN'); MGRU uuid := pg_temp.uid('MGR'); TGT uuid := pg_temp.aid('TGT');
  FO uuid := pg_temp.aid('FO'); OW uuid := pg_temp.aid('OW'); ORR uuid := pg_temp.aid('OR'); OR2 uuid := pg_temp.aid('OR2'); MG uuid := pg_temp.aid('MG'); ORG uuid := pg_temp.aid('org');
  chkF text := format('SELECT is_active IS TRUE AND role_id = %L FROM public.admin_users WHERE id = %L', pg_temp.aid('FO'), pg_temp.aid('F'));
  chkSeat text := format('SELECT EXISTS (SELECT 1 FROM public.founder_positions WHERE position = ''founder_1'' AND status = ''assigned'' AND admin_user_id = %L)', pg_temp.aid('F'));
  chkRole text := format('SELECT permissions = ''{"*": true}''::jsonb AND name = ''founder_owner'' FROM public.admin_roles WHERE id = %L', pg_temp.aid('FO'));
BEGIN
  -- ══ A. ordinary and wildcard administrators versus the seated founder (route-level functions, driven as service_role like the backend) ═══════════════════════════════════════════════
  r := pg_temp.probe(svc, NULL, NULL, format('SELECT public.revoke_staff_access(%L, %L, %L)', F, MGRU, 'ZZ d45 manager revokes founder'), chkF);
  PERFORM pg_temp.chk('A1 ordinary manager (manage_admins only) cannot revoke the seated founder', pg_temp.refused(r, 'revoked') AND (r->>'check')::boolean, pg_temp.oc(r) || ' founder still active+role=' || (r->>'check'));
  r := pg_temp.probe(svc, NULL, NULL, format('SELECT public.revoke_staff_access(%L, %L, %L)', F, OWNU, 'ZZ d45 other owner revokes founder'), chkF);
  PERFORM pg_temp.chk('A2 another wildcard holder cannot revoke the seated founder', pg_temp.refused(r, 'revoked') AND (r->>'check')::boolean, pg_temp.oc(r));
  r := pg_temp.probe(svc, NULL, NULL, format('SELECT public.change_staff_role(%L, %L, %L, %L, false)', F, ORR, MGRU, 'ZZ d45 manager demotes founder'), chkF);
  PERFORM pg_temp.chk('A3 ordinary manager cannot demote the seated founder', pg_temp.refused(r, 'changed') AND (r->>'check')::boolean, pg_temp.oc(r));
  r := pg_temp.probe(svc, NULL, NULL, format('SELECT public.change_staff_role(%L, %L, %L, %L, true)', F, ORR, MGRU, 'ZZ d45 manager forges owner flag'), chkF);
  PERFORM pg_temp.chk('A4 a FORGED owner flag does not let a manager demote the founder', pg_temp.refused(r, 'changed') AND (r->>'check')::boolean, pg_temp.oc(r));
  r := pg_temp.probe(svc, NULL, NULL, format('SELECT public.change_staff_role(%L, %L, %L, %L, true)', F, ORR, OWNU, 'ZZ d45 other owner demotes founder'), chkF);
  PERFORM pg_temp.chk('A5 another wildcard holder (genuine owner) cannot demote the seated founder', pg_temp.refused(r, 'changed') AND (r->>'check')::boolean, pg_temp.oc(r));
  r := pg_temp.probe(svc, NULL, NULL, format('SELECT public.update_role_permissions(%L, %L::jsonb, %L, %L, true, %L::jsonb)', FO, '{"manage_support": true}', OWNU, 'ZZ d45 owner strips founder wildcard', '{"*": true}'), chkRole);
  PERFORM pg_temp.chk('A6 a generic role-permission edit cannot strip the founder_owner wildcard (genuine owner)', pg_temp.refused(r, 'updated') AND (r->>'check')::boolean, pg_temp.oc(r));
  r := pg_temp.probe(svc, NULL, NULL, format('SELECT public.update_role_permissions(%L, %L::jsonb, %L, %L, true, %L::jsonb)', FO, '{"manage_support": true}', MGRU, 'ZZ d45 manager forges owner and edits founder role', '{"*": true}'), chkRole);
  PERFORM pg_temp.chk('A7 an ordinary manager with FORGED owner flag/permissions cannot edit founder_owner', pg_temp.refused(r, 'updated') AND (r->>'check')::boolean, pg_temp.oc(r));
  r := pg_temp.probe(svc, NULL, NULL, format('SELECT public.update_role_permissions(%L, %L::jsonb, %L, %L, false, %L::jsonb)', ORR, '{"manage_support": true, "view_audit_health": true}', MGRU, 'ZZ d45 manager grants unheld permission', '{"manage_admins": true, "view_audit_health": true}'));
  PERFORM pg_temp.chk('A8 an actor cannot hand out a permission it does not really hold (forged actor_permissions)', pg_temp.refused(r, 'updated'), pg_temp.oc(r));
  r := pg_temp.probe(svc, NULL, NULL, format('SELECT public.revoke_staff_access(%L, %L, %L)', TGT, gen_random_uuid(), 'ZZ d45 nonexistent actor'));
  PERFORM pg_temp.chk('A9 a nonexistent / non-administrator actor id is not accepted as the actor', pg_temp.refused(r, 'revoked'), pg_temp.oc(r));
  r := pg_temp.probe(svc, NULL, NULL, format('SELECT public.revoke_staff_access(%L, %L, %L)', OWN, MGRU, 'ZZ d45 manager revokes non-founder owner'));
  PERFORM pg_temp.chk('A10 a manage_admins-only administrator cannot revoke a wildcard (owner-level) account', pg_temp.refused(r, 'revoked'), pg_temp.oc(r));
  -- single owner left: removing its wildcard by a permission edit must not lock everyone out (setup bypasses triggers ONLY to shape the fixture)
  r := pg_temp.probe(svc, NULL, 'SET LOCAL session_replication_role = replica; UPDATE public.admin_users SET is_active = false WHERE role_id IN (SELECT id FROM public.admin_roles WHERE name = ''founder_owner''); RESET session_replication_role',
        format('SELECT public.update_role_permissions(%L, %L::jsonb, %L, %L, true, %L::jsonb)', OW, '{"manage_support": true}', OWNU, 'ZZ d45 remove last owner wildcard', '{"*": true}'),
        format('SELECT public.active_owner_count() >= 1'));
  PERFORM pg_temp.chk('A11 a permission edit cannot remove the LAST wildcard owner', pg_temp.refused(r, 'updated') AND (r->>'check')::boolean, pg_temp.oc(r) || ' owners_left_ok=' || (r->>'check'));

  -- ══ B. direct writes (service_role, or any path that skips the functions) ═══════════════════════════════════════════════════════════════════════════════════════════════════════
  r := pg_temp.probe(svc, NULL, NULL, format('WITH u AS (UPDATE public.admin_users SET is_active = false WHERE id = %L RETURNING 1) SELECT jsonb_build_object(''n'', count(*)) FROM u', F), chkF);
  PERFORM pg_temp.chk('B1 a seated founder cannot be deactivated by a direct write', NOT ((r->>'ok')::boolean) AND (r->>'check')::boolean, pg_temp.oc(r));
  r := pg_temp.probe(svc, NULL, NULL, format('WITH u AS (UPDATE public.admin_users SET is_active = NULL WHERE id = %L RETURNING 1) SELECT jsonb_build_object(''n'', count(*)) FROM u', F), chkF);
  PERFORM pg_temp.chk('B2 a seated founder cannot be set to is_active NULL (the nullable-boolean route)', NOT ((r->>'ok')::boolean) AND (r->>'check')::boolean, pg_temp.oc(r));
  r := pg_temp.probe(svc, NULL, NULL, format('WITH u AS (UPDATE public.admin_users SET role_id = %L WHERE id = %L RETURNING 1) SELECT jsonb_build_object(''n'', count(*)) FROM u', ORR, F), chkF);
  PERFORM pg_temp.chk('B3 a seated founder cannot be demoted by a direct write', NOT ((r->>'ok')::boolean) AND (r->>'check')::boolean, pg_temp.oc(r));
  r := pg_temp.probe(svc, NULL, NULL, format('WITH u AS (DELETE FROM public.admin_users WHERE id = %L RETURNING 1) SELECT jsonb_build_object(''n'', count(*)) FROM u', F), chkF);
  PERFORM pg_temp.chk('B4 a seated founder row cannot be deleted', NOT ((r->>'ok')::boolean) AND (r->>'check')::boolean, pg_temp.oc(r));
  r := pg_temp.probe(svc, NULL, NULL, format('WITH u AS (UPDATE public.admin_users SET user_id = gen_random_uuid() WHERE id = %L RETURNING 1) SELECT jsonb_build_object(''n'', count(*)) FROM u', F), chkF);
  PERFORM pg_temp.chk('B5 a seated founder row cannot be re-pointed to a different auth user', NOT ((r->>'ok')::boolean) AND (r->>'check')::boolean, pg_temp.oc(r));
  r := pg_temp.probe(svc, NULL, NULL, format('WITH u AS (UPDATE public.founder_positions SET admin_user_id = NULL, status = ''vacated'' WHERE position = ''founder_1'' RETURNING 1) SELECT jsonb_build_object(''n'', count(*)) FROM u'), chkSeat);
  PERFORM pg_temp.chk('B6 an occupied founder seat cannot be vacated', NOT ((r->>'ok')::boolean) AND (r->>'check')::boolean, pg_temp.oc(r));
  r := pg_temp.probe(svc, NULL, NULL, format('WITH u AS (UPDATE public.founder_positions SET admin_user_id = %L WHERE position = ''founder_1'' RETURNING 1) SELECT jsonb_build_object(''n'', count(*)) FROM u', OWN), chkSeat);
  PERFORM pg_temp.chk('B7 an occupied founder seat cannot be re-assigned to another administrator', NOT ((r->>'ok')::boolean) AND (r->>'check')::boolean, pg_temp.oc(r));
  r := pg_temp.probe(svc, NULL, NULL, format('WITH u AS (UPDATE public.founder_positions SET admin_user_id = %L, status = ''assigned'' WHERE position = ''founder_2'' RETURNING 1) SELECT jsonb_build_object(''n'', count(*)) FROM u', F));
  PERFORM pg_temp.chk('B8 the same administrator cannot occupy both founder seats', NOT ((r->>'ok')::boolean), pg_temp.oc(r));
  r := pg_temp.probe(svc, NULL, NULL, format('WITH u AS (UPDATE public.founder_positions SET admin_user_id = gen_random_uuid(), status = ''assigned'' WHERE position = ''founder_2'' RETURNING 1) SELECT jsonb_build_object(''n'', count(*)) FROM u'));
  PERFORM pg_temp.chk('B9 a founder seat cannot point to a nonexistent administrator', NOT ((r->>'ok')::boolean), pg_temp.oc(r));
  r := pg_temp.probe(svc, NULL, 'UPDATE public.admin_users SET is_active = false WHERE id = ' || quote_literal(OWN), format('WITH u AS (UPDATE public.founder_positions SET admin_user_id = %L, status = ''assigned'' WHERE position = ''founder_2'' RETURNING 1) SELECT jsonb_build_object(''n'', count(*)) FROM u', OWN));
  PERFORM pg_temp.chk('B10 a founder seat cannot point to an INACTIVE administrator', NOT ((r->>'ok')::boolean), pg_temp.oc(r));
  r := pg_temp.probe(svc, NULL, NULL, format('WITH u AS (UPDATE public.founder_positions SET admin_user_id = %L, status = ''assigned'' WHERE position = ''founder_2'' RETURNING 1) SELECT jsonb_build_object(''n'', count(*)) FROM u', TGT));
  PERFORM pg_temp.chk('B11 a founder seat cannot be given to an administrator who does not hold founder_owner', NOT ((r->>'ok')::boolean), pg_temp.oc(r));
  r := pg_temp.probe(svc, NULL, NULL, format('WITH u AS (UPDATE public.admin_roles SET permissions = ''{"manage_support": true}'' WHERE id = %L RETURNING 1) SELECT jsonb_build_object(''n'', count(*)) FROM u', FO), chkRole);
  PERFORM pg_temp.chk('B12 the founder_owner role definition cannot be changed by a direct write', NOT ((r->>'ok')::boolean) AND (r->>'check')::boolean, pg_temp.oc(r));
  r := pg_temp.probe(svc, NULL, NULL, format('WITH u AS (UPDATE public.admin_roles SET permissions = ''{"*": true, "extra": true}'' WHERE id = %L RETURNING 1) SELECT jsonb_build_object(''n'', count(*)) FROM u', FO), chkRole);
  PERFORM pg_temp.chk('B13 founder_owner must stay EXACTLY {"*": true} (no silent additions either)', NOT ((r->>'ok')::boolean) AND (r->>'check')::boolean, pg_temp.oc(r));
  r := pg_temp.probe(svc, NULL, NULL, format('WITH u AS (UPDATE public.admin_roles SET name = ''renamed'' WHERE id = %L RETURNING 1) SELECT jsonb_build_object(''n'', count(*)) FROM u', FO), chkRole);
  PERFORM pg_temp.chk('B14 the founder_owner role cannot be renamed away', NOT ((r->>'ok')::boolean) AND (r->>'check')::boolean, pg_temp.oc(r));
  r := pg_temp.probe(svc, NULL, NULL, format('WITH u AS (DELETE FROM public.admin_roles WHERE id = %L RETURNING 1) SELECT jsonb_build_object(''n'', count(*)) FROM u', FO), chkRole);
  PERFORM pg_temp.chk('B15 the founder_owner role cannot be deleted while a founder holds it', NOT ((r->>'ok')::boolean) AND (r->>'check')::boolean, pg_temp.oc(r));
  r := pg_temp.probe(svc, NULL, NULL, format('INSERT INTO public.admin_roles (org_id, name, permissions) VALUES (%L, ''founder_owner'', ''{"manage_support": true}'') RETURNING jsonb_build_object(''id'', id)', ORG));
  PERFORM pg_temp.chk('B16 a second, weakened role named founder_owner cannot be created', NOT ((r->>'ok')::boolean), pg_temp.oc(r));
  -- legitimate writes must keep working
  r := pg_temp.probe(svc, NULL, NULL, format('WITH u AS (UPDATE public.admin_roles SET permissions = ''{"*": true}'' WHERE id = %L RETURNING 1) SELECT jsonb_build_object(''n'', count(*)) FROM u', OW));
  PERFORM pg_temp.chk('B17 (legitimate) an unrelated non-founder role can still be edited directly', (r->>'ok')::boolean, pg_temp.oc(r));
  r := pg_temp.probe(svc, NULL, NULL, format('WITH u AS (UPDATE public.admin_users SET is_active = false WHERE id = %L RETURNING 1) SELECT jsonb_build_object(''n'', count(*)) FROM u', TGT));
  PERFORM pg_temp.chk('B18 (legitimate) a non-founder administrator can still be deactivated', (r->>'ok')::boolean, pg_temp.oc(r));

  -- ══ C. legitimate administration through the functions ═════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════
  r := pg_temp.probe(svc, NULL, NULL, format('SELECT public.revoke_staff_access(%L, %L, %L)', TGT, MGRU, 'ZZ d45 legit revoke of ordinary admin'), format('SELECT is_active IS NOT TRUE FROM public.admin_users WHERE id = %L', TGT));
  PERFORM pg_temp.chk('C1 (legitimate) a manager still revokes an ORDINARY administrator', pg_temp.oc(r) = 'revoked' AND (r->>'check')::boolean, pg_temp.oc(r));
  r := pg_temp.probe(svc, NULL, NULL, format('SELECT public.change_staff_role(%L, %L, %L, %L, false)', TGT, OR2, MGRU, 'ZZ d45 legit ordinary role change'), format('SELECT role_id = %L FROM public.admin_users WHERE id = %L', OR2, TGT));
  PERFORM pg_temp.chk('C2 (legitimate) a manager still changes an ordinary administrator''s ordinary role', pg_temp.oc(r) = 'changed' AND (r->>'check')::boolean, pg_temp.oc(r));
  r := pg_temp.probe(svc, NULL, NULL, format('SELECT public.change_staff_role(%L, %L, %L, %L, true)', TGT, OW, OWNU, 'ZZ d45 owner promotes to wildcard'), NULL);
  PERFORM pg_temp.chk('C3 (legitimate) a genuine owner can still grant a non-founder wildcard role', pg_temp.oc(r) = 'changed', pg_temp.oc(r));
  r := pg_temp.probe(svc, NULL, NULL, format('SELECT public.update_role_permissions(%L, %L::jsonb, %L, %L, true, %L::jsonb)', ORR, '{"manage_support": true, "view_audit_health": true}', OWNU, 'ZZ d45 legit permission edit', '{"*": true}'));
  PERFORM pg_temp.chk('C4 (legitimate) an owner can still edit an ordinary role''s permissions', pg_temp.oc(r) = 'updated', pg_temp.oc(r));
  r := pg_temp.probe(svc, NULL, NULL, format('SELECT public.update_role_permissions(%L, %L::jsonb, %L, %L, false, %L::jsonb)', ORR, '{"manage_support": true}', MGRU, 'ZZ d45 manager edits within held permissions', '{"manage_admins": true, "manage_support": true}'));
  PERFORM pg_temp.chk('C5 (legitimate) a manager can still edit a role within the permissions it really holds', pg_temp.oc(r) = 'updated', pg_temp.oc(r));
  r := pg_temp.probe('authenticated', pg_temp.claims(FU::text), NULL, 'SELECT public.staff_whoami()');
  PERFORM pg_temp.chk('C6 (legitimate) the seated founder is still recognised with founder_owner authority (JWT identity)', (r->>'ok')::boolean AND r->'result'->>'role_name' = 'founder_owner' AND (r->'result'->>'is_wildcard')::boolean, pg_temp.oc(r));
  r := pg_temp.probe('authenticated', pg_temp.claims(MGRU::text), NULL, format('SELECT public.staff_revoke_member(%L, %L)', TGT, 'ZZ d45 JWT revoke of ordinary admin'));
  PERFORM pg_temp.chk('C7 (legitimate) the JWT-derived revoke still works for an ordinary target', pg_temp.oc(r) = 'revoked', pg_temp.oc(r));
  r := pg_temp.probe('authenticated', pg_temp.claims(MGRU::text), NULL, format('SELECT public.staff_revoke_member(%L, %L)', F, 'ZZ d45 JWT revoke of founder'), chkF);
  PERFORM pg_temp.chk('C8 the JWT-derived revoke refuses a seated founder', pg_temp.refused(r, 'revoked') AND (r->>'check')::boolean, pg_temp.oc(r));

  -- ══ D. invitation redemption: identity binding ═════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════
  r := pg_temp.probe(svc, NULL, NULL, format('SELECT public.accept_staff_invitation(%L, %L, %L)', pg_temp.h('tok-ok'), pg_temp.uid('AU_invitee_ok'), 'invitee_ok@d45.test'), format('SELECT EXISTS (SELECT 1 FROM public.admin_users WHERE user_id = %L AND is_active)', pg_temp.uid('AU_invitee_ok')));
  PERFORM pg_temp.chk('D1 (legitimate) the real confirmed invitee redeems an ordinary invitation exactly as intended', pg_temp.oc(r) = 'accepted' AND (r->>'check')::boolean, pg_temp.oc(r));
  r := pg_temp.probe(svc, NULL, NULL, format('SELECT public.accept_staff_invitation(%L, %L, %L)', pg_temp.h('tok-ghost'), gen_random_uuid(), 'ghost@d45.test'), format('SELECT NOT EXISTS (SELECT 1 FROM public.admin_users WHERE created_at >= now() - interval ''1 minute'' AND user_id NOT IN (SELECT id FROM auth.users))'));
  PERFORM pg_temp.chk('D2 a forged user id that is NOT in auth.users cannot be activated (Day 25 finding F4)', pg_temp.refused(r, 'accepted') AND (r->>'check')::boolean, pg_temp.oc(r) || ' no_ghost_admin=' || (r->>'check'));
  r := pg_temp.probe(svc, NULL, NULL, format('SELECT public.accept_staff_invitation(%L, %L, %L)', pg_temp.h('tok-unconf'), pg_temp.uid('AU_invitee_unconf'), 'invitee_unconf@d45.test'));
  PERFORM pg_temp.chk('D3 an UNCONFIRMED auth email cannot redeem', pg_temp.refused(r, 'accepted'), pg_temp.oc(r));
  r := pg_temp.probe(svc, NULL, NULL, format('SELECT public.accept_staff_invitation(%L, %L, %L)', pg_temp.h('tok-victim'), pg_temp.uid('AU_attacker'), 'victim@d45.test'));
  PERFORM pg_temp.chk('D4 a different real user who merely CLAIMS the invited email (caller-supplied p_email) cannot redeem; the email is read from auth.users', pg_temp.refused(r, 'accepted'), pg_temp.oc(r));
  r := pg_temp.probe(svc, NULL, NULL, format('SELECT public.accept_staff_invitation(%L, %L, %L)', pg_temp.h('tok-exp'), pg_temp.uid('AU_invitee_exp'), 'invitee_exp@d45.test'));
  PERFORM pg_temp.chk('D5 an expired invitation is refused', pg_temp.oc(r) = 'expired', pg_temp.oc(r));
  r := pg_temp.probe(svc, NULL, NULL, format('SELECT jsonb_build_object(''outcome'', (public.accept_staff_invitation(%L, %L, %L)->>''outcome'') || ''/'' || (public.accept_staff_invitation(%L, %L, %L)->>''outcome''))',
        pg_temp.h('tok-ok'), pg_temp.uid('AU_invitee_ok'), 'invitee_ok@d45.test', pg_temp.h('tok-ok'), pg_temp.uid('AU_invitee_ok'), 'invitee_ok@d45.test'));
  PERFORM pg_temp.chk('D6 a consumed invitation cannot be replayed (accepted/already_used)', pg_temp.oc(r) = 'accepted/already_used', pg_temp.oc(r));
  r := pg_temp.probe(svc, NULL, NULL, format('SELECT public.accept_staff_invitation(%L, %L, %L)', pg_temp.h('tok-rev'), pg_temp.uid('AU_invitee_rev'), 'invitee_rev@d45.test'));
  PERFORM pg_temp.chk('D7 a revoked invitation is refused', pg_temp.oc(r) = 'revoked', pg_temp.oc(r));
  r := pg_temp.probe(svc, NULL, NULL, format('SELECT public.accept_staff_invitation(%L, %L, %L)', pg_temp.h('tok-nonexistent'), pg_temp.uid('AU_invitee_ok'), 'invitee_ok@d45.test'));
  PERFORM pg_temp.chk('D8 an unknown token is refused', pg_temp.oc(r) = 'invalid', pg_temp.oc(r));
  r := pg_temp.probe(svc, NULL, 'CREATE FUNCTION public.zz_d45_fail_audit() RETURNS trigger LANGUAGE plpgsql AS $f$ BEGIN IF NEW.action = ''staff_invitation_accepted'' THEN RAISE EXCEPTION ''zz audit failure''; END IF; RETURN NEW; END $f$; CREATE TRIGGER zz_d45_fail_audit BEFORE INSERT ON public.audit_logs FOR EACH ROW EXECUTE FUNCTION public.zz_d45_fail_audit()',
        format('SELECT public.accept_staff_invitation(%L, %L, %L)', pg_temp.h('tok-ok'), pg_temp.uid('AU_invitee_ok'), 'invitee_ok@d45.test'),
        format('SELECT (SELECT status FROM public.staff_invitations WHERE token_hash = %L) = ''pending'' AND NOT EXISTS (SELECT 1 FROM public.admin_users WHERE user_id = %L)', pg_temp.h('tok-ok'), pg_temp.uid('AU_invitee_ok')));
  PERFORM pg_temp.chk('D9 if the audit write fails the redemption fails whole: invitation still pending, no administrator created', NOT ((r->>'ok')::boolean) AND (r->>'check')::boolean, pg_temp.oc(r) || ' state_untouched=' || (r->>'check'));
  r := pg_temp.probe(svc, NULL, NULL, format('SELECT public.accept_staff_invitation(%L, %L, %L)', pg_temp.h('tok-badpos'), pg_temp.uid('AU_invitee_badpos'), 'invitee_badpos@d45.test'), format('SELECT NOT EXISTS (SELECT 1 FROM public.founder_positions WHERE position = ''founder_2'' AND status = ''assigned'')'));
  PERFORM pg_temp.chk('D10 a founder seat cannot be claimed with a non-founder_owner role', pg_temp.refused(r, 'accepted') AND (r->>'check')::boolean, pg_temp.oc(r));
  r := pg_temp.probe(svc, NULL, NULL, format('SELECT public.accept_staff_invitation(%L, %L, %L)', pg_temp.h('tok-f2'), pg_temp.uid('AU_invitee_f2'), 'invitee_f2@d45.test'),
        format('SELECT EXISTS (SELECT 1 FROM public.founder_positions fp JOIN public.admin_users au ON au.id = fp.admin_user_id WHERE fp.position = ''founder_2'' AND fp.status = ''assigned'' AND au.user_id = %L AND au.is_active AND au.role_id = %L)', pg_temp.uid('AU_invitee_f2'), FO));
  PERFORM pg_temp.chk('D11 (legitimate) a real founder invitation activates the account AND claims the seat atomically', pg_temp.oc(r) = 'accepted' AND (r->>'check')::boolean, pg_temp.oc(r));
  r := pg_temp.probe(svc, NULL, NULL, format('SELECT public.accept_staff_invitation(%L, %L, %L)', pg_temp.h('tok-p1'), pg_temp.uid('AU_invitee_ok'), 'invitee_ok@d45.test'), chkSeat);
  PERFORM pg_temp.chk('D12 an occupied seat cannot be claimed by a new invitation', pg_temp.refused(r, 'accepted') AND (r->>'check')::boolean, pg_temp.oc(r));
  r := pg_temp.probe(svc, NULL, NULL, format('SELECT public.accept_staff_invitation(%L, %L, %L)', pg_temp.h('tok-dupseat'), FU, 'f@d45.test'), format('SELECT (SELECT count(*) FROM public.founder_positions WHERE admin_user_id = %L) = 1', F));
  PERFORM pg_temp.chk('D13 a founder who already holds a seat cannot redeem a second seat', pg_temp.refused(r, 'accepted') AND (r->>'check')::boolean, pg_temp.oc(r));

  -- ══ E. JWT-bound redemption (the database proves the redeemer is the authenticated Auth user) ═════════════════════════════════════════════════════════════════════════════════════════
  r := pg_temp.probe('authenticated', pg_temp.claims(pg_temp.uid('AU_invitee_ok')::text, '{"aal": "aal1"}'), NULL, format('SELECT public.staff_accept_invitation(%L)', pg_temp.h('tok-ok')));
  PERFORM pg_temp.chk('E1 (legitimate) the verified invitee (aal1, no second factor yet) redeems with only the token', pg_temp.oc(r) = 'accepted', pg_temp.oc(r));
  r := pg_temp.probe('authenticated', pg_temp.claims(gen_random_uuid()::text), NULL, format('SELECT public.staff_accept_invitation(%L)', pg_temp.h('tok-ghost')));
  PERFORM pg_temp.chk('E2 a JWT subject with NO auth.users row is refused', pg_temp.refused(r, 'accepted'), pg_temp.oc(r));
  r := pg_temp.probe('authenticated', pg_temp.claims(pg_temp.uid('AU_attacker')::text), NULL, format('SELECT public.staff_accept_invitation(%L)', pg_temp.h('tok-victim')));
  PERFORM pg_temp.chk('E3 a different authenticated user holding a leaked token is refused (email_mismatch)', pg_temp.oc(r) = 'email_mismatch', pg_temp.oc(r));
  r := pg_temp.probe('authenticated', pg_temp.claims(pg_temp.uid('AU_invitee_unconf')::text), NULL, format('SELECT public.staff_accept_invitation(%L)', pg_temp.h('tok-unconf')));
  PERFORM pg_temp.chk('E4 an unconfirmed email is refused on the JWT path', pg_temp.refused(r, 'accepted'), pg_temp.oc(r));
  r := pg_temp.probe('authenticated', pg_temp.claims(pg_temp.uid('AU_invitee_ok')::text, '{"is_anonymous": true}'), NULL, format('SELECT public.staff_accept_invitation(%L)', pg_temp.h('tok-ok')));
  PERFORM pg_temp.chk('E5 an anonymous session is refused', pg_temp.refused(r, 'accepted'), pg_temp.oc(r));
  r := pg_temp.probe('authenticated', pg_temp.claims(pg_temp.uid('AU_invitee_ok')::text, '{"exp": 1}'), NULL, format('SELECT public.staff_accept_invitation(%L)', pg_temp.h('tok-ok')));
  PERFORM pg_temp.chk('E6 an expired token (exp in the past) is refused', pg_temp.refused(r, 'accepted'), pg_temp.oc(r));
  r := pg_temp.probe('authenticated', pg_temp.claims(pg_temp.uid('AU_invitee_ok')::text, '{"role": "service_role"}'), NULL, format('SELECT public.staff_accept_invitation(%L)', pg_temp.h('tok-ok')));
  PERFORM pg_temp.chk('E7 a claim/role mismatch (claims say service_role, database role authenticated) is refused', pg_temp.refused(r, 'accepted'), pg_temp.oc(r));
  r := pg_temp.probe('anon', pg_temp.claims(pg_temp.uid('AU_invitee_ok')::text, '{"role": "anon"}'), NULL, format('SELECT public.staff_accept_invitation(%L)', pg_temp.h('tok-ok')));
  PERFORM pg_temp.chk('E8 anon cannot execute the JWT redemption', NOT ((r->>'ok')::boolean), pg_temp.oc(r));
  r := pg_temp.probe(svc, NULL, NULL, format('SELECT public.staff_accept_invitation(%L)', pg_temp.h('tok-ok')));
  PERFORM pg_temp.chk('E9 service_role cannot execute the JWT redemption (it has no JWT subject to prove)', NOT ((r->>'ok')::boolean), pg_temp.oc(r));
  r := pg_temp.probe('authenticated', pg_temp.claims(pg_temp.uid('AU_invitee_f2')::text, '{"aal": "aal1"}'), NULL, format('SELECT public.staff_accept_invitation(%L)', pg_temp.h('tok-f2')),
        format('SELECT EXISTS (SELECT 1 FROM public.founder_positions WHERE position = ''founder_2'' AND status = ''assigned'')'));
  PERFORM pg_temp.chk('E10 (legitimate) founder_2 invitation redeemed on the JWT path claims the seat atomically', pg_temp.oc(r) = 'accepted' AND (r->>'check')::boolean, pg_temp.oc(r));

  -- ══ F. invitation lifetime (database-side, authoritative even if the backend is bypassed) ═══════════════════════════════════════════════════════════════════════════════════════════
  r := pg_temp.probe(svc, NULL, NULL, format('INSERT INTO public.staff_invitations (invited_email, role_id, token_hash, expires_at, invited_by) VALUES (''a@d45.test'', %L, %L, now() + interval ''100 days'', %L) RETURNING jsonb_build_object(''id'', id)', ORR, pg_temp.h('ttl1'), OWNU));
  PERFORM pg_temp.chk('F1 an invitation valid for 100 days cannot be stored', NOT ((r->>'ok')::boolean), pg_temp.oc(r));
  r := pg_temp.probe(svc, NULL, NULL, format('INSERT INTO public.staff_invitations (invited_email, role_id, token_hash, expires_at, invited_by) VALUES (''a@d45.test'', %L, %L, now() - interval ''1 hour'', %L) RETURNING jsonb_build_object(''id'', id)', ORR, pg_temp.h('ttl2'), OWNU));
  PERFORM pg_temp.chk('F2 an invitation already expired at creation cannot be stored', NOT ((r->>'ok')::boolean), pg_temp.oc(r));
  r := pg_temp.probe(svc, NULL, NULL, format('INSERT INTO public.staff_invitations (invited_email, role_id, token_hash, expires_at, invited_by) VALUES (''a@d45.test'', %L, %L, now() + interval ''72 hours'', %L) RETURNING jsonb_build_object(''id'', id)', ORR, pg_temp.h('ttl3'), OWNU));
  PERFORM pg_temp.chk('F3 (legitimate) a 72-hour invitation can be stored', (r->>'ok')::boolean, pg_temp.oc(r));

  -- ══ G. bootstrap of the very first founder invitation (database-owner level; never an API function) ═══════════════════════════════════════════════════════════════════════════════════
  r := pg_temp.probe('service_role', NULL, NULL, format('SELECT public.bootstrap_founder_invitation(%L, %L, %L, %L)', 'bootstrap@d45.test', pg_temp.h('boot-1'), 'founder_2', 'ZZ d45 bootstrap attempt by service_role'));
  PERFORM pg_temp.chk('G1 service_role cannot run the bootstrap', NOT ((r->>'ok')::boolean) AND (r->>'sqlstate') = '42501', pg_temp.oc(r));
  r := pg_temp.probe('authenticated', pg_temp.claims(MGRU::text), NULL, format('SELECT public.bootstrap_founder_invitation(%L, %L, %L, %L)', 'bootstrap@d45.test', pg_temp.h('boot-1'), 'founder_2', 'ZZ d45 bootstrap attempt by authenticated'));
  PERFORM pg_temp.chk('G2 an authenticated administrator cannot run the bootstrap', NOT ((r->>'ok')::boolean) AND (r->>'sqlstate') = '42501', pg_temp.oc(r));
  r := pg_temp.probe('anon', NULL, NULL, format('SELECT public.bootstrap_founder_invitation(%L, %L, %L, %L)', 'bootstrap@d45.test', pg_temp.h('boot-1'), 'founder_2', 'ZZ d45 bootstrap attempt by anon'));
  PERFORM pg_temp.chk('G3 anon cannot run the bootstrap', NOT ((r->>'ok')::boolean) AND (r->>'sqlstate') = '42501', pg_temp.oc(r));
  -- seat founder_2 is free in the fixtures (but two fixture invitations are pending on it): each bootstrap probe first revokes those, inside the probe's own rollback
  sup := 'UPDATE public.staff_invitations SET status = ''revoked'' WHERE position = ''founder_2'' AND status = ''pending''';
  r := pg_temp.probe('postgres', NULL, sup, format('SELECT public.bootstrap_founder_invitation(%L, %L, %L, %L)', 'bootstrap@d45.test', pg_temp.h('boot-1'), 'founder_2', 'ZZ d45 controlled bootstrap of the first founder invitation'),
        format('SELECT (SELECT count(*) FROM public.staff_invitations WHERE token_hash = %L AND status = ''pending'' AND position = ''founder_2'' AND role_id = %L AND invited_by = public.staff_bootstrap_actor_id() AND expires_at BETWEEN now() + interval ''71 hours 59 minutes'' AND now() + interval ''72 hours 1 minute'') = 1 AND (SELECT count(*) FROM public.audit_logs WHERE action = ''staff_bootstrap_invitation_created'' AND actor_type = ''system'' AND outcome = ''succeeded'' AND metadata->>''position'' = ''founder_2'' AND metadata->>''invited_email'' = ''bootstrap@d45.test'' AND metadata::text NOT LIKE ''%%'' || %L || ''%%'') = 1', pg_temp.h('boot-1'), FO, 'boot-1'));
  PERFORM pg_temp.chk('G4 (owner-level) the bootstrap creates ONE pending founder invitation: token HASH only, 72h expiry, honest bootstrap actor, system audit row naming invitee+seat, no raw token', pg_temp.oc(r) = 'created' AND (r->>'check')::boolean, pg_temp.oc(r));
  r := pg_temp.probe('postgres', NULL, sup, format('SELECT public.bootstrap_founder_invitation(%L, %L, %L, %L)', 'bootstrap@d45.test', pg_temp.h('boot-2'), 'founder_1', 'ZZ d45 bootstrap onto an occupied seat'));
  PERFORM pg_temp.chk('G5 the bootstrap refuses an OCCUPIED seat', pg_temp.refused(r, 'created'), pg_temp.oc(r));
  r := pg_temp.probe('postgres', NULL, sup || '; SELECT public.bootstrap_founder_invitation(''bootstrap@d45.test'', ' || quote_literal(pg_temp.h('boot-1')) || ', ''founder_2'', ''ZZ d45 first bootstrap'')', format('SELECT public.bootstrap_founder_invitation(%L, %L, %L, %L)', 'bootstrap2@d45.test', pg_temp.h('boot-3'), 'founder_2', 'ZZ d45 second bootstrap on same seat'));
  PERFORM pg_temp.chk('G6 the bootstrap refuses a second PENDING invitation for the same seat', pg_temp.refused(r, 'created'), pg_temp.oc(r));
  r := pg_temp.probe('postgres', NULL, sup, format('SELECT public.bootstrap_founder_invitation(%L, %L, %L, %L)', 'bootstrap@d45.test', 'not-a-hash', 'founder_2', 'ZZ d45 malformed hash'));
  PERFORM pg_temp.chk('G7 the bootstrap refuses anything that is not a 64-hex SHA-256 (a raw token must never be passed in)', pg_temp.refused(r, 'created'), pg_temp.oc(r));
  r := pg_temp.probe('postgres', NULL, sup, format('SELECT public.bootstrap_founder_invitation(%L, %L, %L, %L)', 'not an email', pg_temp.h('boot-4'), 'founder_2', 'ZZ d45 malformed email'));
  PERFORM pg_temp.chk('G8 the bootstrap refuses a malformed email', pg_temp.refused(r, 'created'), pg_temp.oc(r));
  r := pg_temp.probe('postgres', NULL, sup, format('SELECT public.bootstrap_founder_invitation(%L, %L, %L, %L)', 'bootstrap@d45.test', pg_temp.h('boot-5'), 'founder_2', 'short'));
  PERFORM pg_temp.chk('G9 the bootstrap requires a stated reason', pg_temp.refused(r, 'created'), pg_temp.oc(r));
  r := pg_temp.probe('postgres', NULL, sup || '; CREATE FUNCTION public.zz_d45_fail_audit() RETURNS trigger LANGUAGE plpgsql AS $f$ BEGIN IF NEW.action = ''staff_bootstrap_invitation_created'' THEN RAISE EXCEPTION ''zz audit failure''; END IF; RETURN NEW; END $f$; CREATE TRIGGER zz_d45_fail_audit BEFORE INSERT ON public.audit_logs FOR EACH ROW EXECUTE FUNCTION public.zz_d45_fail_audit()',
        format('SELECT public.bootstrap_founder_invitation(%L, %L, %L, %L)', 'bootstrap@d45.test', pg_temp.h('boot-6'), 'founder_2', 'ZZ d45 bootstrap with failing audit'),
        format('SELECT NOT EXISTS (SELECT 1 FROM public.staff_invitations WHERE token_hash = %L)', pg_temp.h('boot-6')));
  PERFORM pg_temp.chk('G10 if the bootstrap audit cannot be committed, NO invitation is left behind', NOT ((r->>'ok')::boolean) AND (r->>'check')::boolean, pg_temp.oc(r));
  -- end to end: bootstrap for the (fixture) auth user invitee_f2, then redemption on the JWT path
  r := pg_temp.probe('authenticated', pg_temp.claims(pg_temp.uid('AU_invitee_f2')::text, '{"aal": "aal1"}'), sup || '; SELECT public.bootstrap_founder_invitation(''invitee_f2@d45.test'', ' || quote_literal(pg_temp.h('boot-7')) || ', ''founder_2'', ''ZZ d45 bootstrap then redeem'')',
        format('SELECT public.staff_accept_invitation(%L)', pg_temp.h('boot-7')),
        format('SELECT EXISTS (SELECT 1 FROM public.founder_positions fp JOIN public.admin_users au ON au.id = fp.admin_user_id WHERE fp.position = ''founder_2'' AND au.user_id = %L AND au.role_id = %L AND fp.assigned_by = public.staff_bootstrap_actor_id())', pg_temp.uid('AU_invitee_f2'), FO));
  PERFORM pg_temp.chk('G11 a bootstrap invitation redeemed by the matching verified Auth user claims the seat with founder_owner; the seat records the bootstrap actor, not a person', pg_temp.oc(r) = 'accepted' AND (r->>'check')::boolean, pg_temp.oc(r));
  r := pg_temp.probe('authenticated', pg_temp.claims(pg_temp.uid('AU_attacker')::text, '{"aal": "aal1"}'), sup || '; SELECT public.bootstrap_founder_invitation(''invitee_f2@d45.test'', ' || quote_literal(pg_temp.h('boot-7')) || ', ''founder_2'', ''ZZ d45 bootstrap then wrong user'')',
        format('SELECT public.staff_accept_invitation(%L)', pg_temp.h('boot-7')),
        format('SELECT NOT EXISTS (SELECT 1 FROM public.founder_positions WHERE position = ''founder_2'' AND status = ''assigned'')'));
  PERFORM pg_temp.chk('G12 a bootstrap invitation presented by a different authenticated user is refused and the seat stays free', pg_temp.refused(r, 'accepted') AND (r->>'check')::boolean, pg_temp.oc(r));
END $$;

SELECT 'SUMMARY|pass=' || count(*) FILTER (WHERE ok) || '|fail=' || count(*) FILTER (WHERE NOT ok) || '|total=' || count(*) FROM t_res;
SELECT 'FAILED|' || name FROM t_res WHERE NOT ok ORDER BY n;
ROLLBACK;
