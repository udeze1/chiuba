-- Day 36 / Stage 3.2a: SQL proof of the database-derived administrator identity pilot. LOCAL DISPOSABLE DATABASE ONLY (built from the regenerated baseline, then 20261122090000_staff_identity_pilot.sql applied).
-- Always rolled back (the runner wraps nothing: this file BEGINs and ROLLBACKs itself). What "verified context" means here: PostgREST, after verifying a token, runs each request as the database role named in the token and sets
-- request.jwt.claims. pg_temp.run() reproduces exactly that (SET LOCAL ROLE + set_config) to feed the function a controlled context; the real signature verification is proved separately over HTTP (staff-identity-pilot.live.test.ts).
-- Output: RESULT|PASS|FAIL|name|detail and a SUMMARY line.
\set ON_ERROR_STOP off
\pset tuples_only on
BEGIN;
CREATE OR REPLACE FUNCTION pg_temp.chk(n text, cond boolean, d text) RETURNS void LANGUAGE plpgsql AS $$ BEGIN RAISE NOTICE 'RESULT|%|%|%', CASE WHEN COALESCE(cond, false) THEN 'PASS' ELSE 'FAIL' END, n, translate(COALESCE(d, ''), chr(10) || chr(13), '  '); END $$;
-- run one statement as a given database role with given request.jwt.claims text; returns {ok:true,result:..} or {ok:false,sqlstate,message,detail}
CREATE OR REPLACE FUNCTION pg_temp.run(p_role text, p_claims text, p_sql text) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE res jsonb; m text; dt text; st text;
BEGIN
  BEGIN
    EXECUTE format('SET LOCAL ROLE %I', p_role);
    PERFORM set_config('request.jwt.claims', COALESCE(p_claims, ''), true);
    EXECUTE p_sql INTO res;
    RESET ROLE; PERFORM set_config('request.jwt.claims', '', true);
    RETURN jsonb_build_object('ok', true, 'result', res);
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS m = MESSAGE_TEXT, dt = PG_EXCEPTION_DETAIL; st := SQLSTATE;
    RETURN jsonb_build_object('ok', false, 'sqlstate', st, 'message', m, 'detail', dt);
  END;
END $$;
CREATE TEMP TABLE t_id (k text PRIMARY KEY, id uuid, user_id uuid); GRANT ALL ON t_id TO PUBLIC;
CREATE OR REPLACE FUNCTION pg_temp.claims(p_sub text, p_over jsonb DEFAULT '{}') RETURNS text LANGUAGE sql AS $$ SELECT (jsonb_build_object('sub', p_sub, 'role', 'authenticated', 'aal', 'aal2', 'exp', extract(epoch FROM now())::bigint + 3600) || p_over)::text $$;
CREATE OR REPLACE FUNCTION pg_temp.uid(k text) RETURNS uuid LANGUAGE sql AS $$ SELECT user_id FROM t_id WHERE t_id.k = $1 $$;
CREATE OR REPLACE FUNCTION pg_temp.aid(k text) RETURNS uuid LANGUAGE sql AS $$ SELECT id FROM t_id WHERE t_id.k = $1 $$;

-- ── fixtures (synthetic; random ids; no auth.users rows: the helper must not depend on them) ──────────────────────────────────────────────────────────────────────────────
DO $$
DECLARE org uuid := gen_random_uuid(); org2 uuid := gen_random_uuid();
BEGIN
  INSERT INTO public.admin_roles (org_id, name, permissions) VALUES (org, 'ZZ_TEST d36 owner', '{"*": true}');
  INSERT INTO public.admin_roles (org_id, name, permissions) VALUES (org, 'ZZ_TEST d36 manager', '{"manage_admins": true, "manage_support": true}');
  INSERT INTO public.admin_roles (org_id, name, permissions) VALUES (org, 'ZZ_TEST d36 ordinary', '{"manage_support": true}');
  INSERT INTO public.admin_roles (org_id, name, permissions) VALUES (org, 'ZZ_TEST d36 non-object permissions', '[]');
  INSERT INTO public.admin_roles (org_id, name, permissions) VALUES (org, 'ZZ_TEST d36 manage_admins false', '{"manage_admins": false, "manage_support": true}');
  INSERT INTO public.admin_roles (org_id, name, permissions) VALUES (org, 'ZZ_TEST d36 manage_admins string', '{"manage_admins": "true"}');
  INSERT INTO public.admin_roles (org_id, name, permissions) VALUES (org, 'ZZ_TEST d36 star false plus manage_admins', '{"*": false, "manage_admins": true}');
  INSERT INTO t_id VALUES ('org', org, NULL), ('org2', org2, NULL);
END $$;
CREATE OR REPLACE FUNCTION pg_temp.mk(p_key text, p_org uuid, p_role uuid, p_active boolean) RETURNS void LANGUAGE plpgsql AS $$
DECLARE a uuid; u uuid := gen_random_uuid();
BEGIN INSERT INTO public.admin_users (org_id, user_id, role_id, is_active) VALUES (p_org, u, p_role, p_active) RETURNING id INTO a; INSERT INTO t_id VALUES (p_key, a, u); END $$;
SELECT pg_temp.mk('MGR', (SELECT id FROM t_id WHERE k = 'org'), (SELECT id FROM public.admin_roles WHERE name = 'ZZ_TEST d36 manager'), true);
SELECT pg_temp.mk('OWN', (SELECT id FROM t_id WHERE k = 'org'), (SELECT id FROM public.admin_roles WHERE name = 'ZZ_TEST d36 owner'), true);
SELECT pg_temp.mk('ORD', (SELECT id FROM t_id WHERE k = 'org'), (SELECT id FROM public.admin_roles WHERE name = 'ZZ_TEST d36 ordinary'), true);
SELECT pg_temp.mk('TGT1', (SELECT id FROM t_id WHERE k = 'org'), (SELECT id FROM public.admin_roles WHERE name = 'ZZ_TEST d36 ordinary'), true);
SELECT pg_temp.mk('TGT3', (SELECT id FROM t_id WHERE k = 'org'), (SELECT id FROM public.admin_roles WHERE name = 'ZZ_TEST d36 ordinary'), true);
SELECT pg_temp.mk('TGT2', (SELECT id FROM t_id WHERE k = 'org'), NULL, true);                                                  -- role-less ordinary target
SELECT pg_temp.mk('TGTOWN', (SELECT id FROM t_id WHERE k = 'org'), (SELECT id FROM public.admin_roles WHERE name = 'ZZ_TEST d36 owner'), true);
SELECT pg_temp.mk('SEAT', (SELECT id FROM t_id WHERE k = 'org'), (SELECT id FROM public.admin_roles WHERE name = 'ZZ_TEST d36 ordinary'), true);
SELECT pg_temp.mk('INACT', (SELECT id FROM t_id WHERE k = 'org'), (SELECT id FROM public.admin_roles WHERE name = 'ZZ_TEST d36 manager'), false);
SELECT pg_temp.mk('ROLELESS', (SELECT id FROM t_id WHERE k = 'org'), NULL, true);
SELECT pg_temp.mk('ARRAYROLE', (SELECT id FROM t_id WHERE k = 'org'), (SELECT id FROM public.admin_roles WHERE name = 'ZZ_TEST d36 non-object permissions'), true);
SELECT pg_temp.mk('FALSEKEY', (SELECT id FROM t_id WHERE k = 'org'), (SELECT id FROM public.admin_roles WHERE name = 'ZZ_TEST d36 manage_admins false'), true);
SELECT pg_temp.mk('STRKEY', (SELECT id FROM t_id WHERE k = 'org'), (SELECT id FROM public.admin_roles WHERE name = 'ZZ_TEST d36 manage_admins string'), true);
SELECT pg_temp.mk('STARFALSE', (SELECT id FROM t_id WHERE k = 'org'), (SELECT id FROM public.admin_roles WHERE name = 'ZZ_TEST d36 star false plus manage_admins'), true);
SELECT pg_temp.mk('OTHERORG', (SELECT id FROM t_id WHERE k = 'org2'), (SELECT id FROM public.admin_roles WHERE name = 'ZZ_TEST d36 ordinary'), true);
INSERT INTO public.founder_positions (position, status, admin_user_id, assigned_at) SELECT 'founder_1', 'assigned', id, now() FROM t_id WHERE k = 'SEAT';
INSERT INTO public.founder_positions (position, status) VALUES ('founder_2', 'unassigned');
INSERT INTO t_id VALUES ('CUSTOMER', NULL, gen_random_uuid()), ('NOBODY', NULL, gen_random_uuid());
CREATE TEMP TABLE t_base AS SELECT (SELECT count(*) FROM public.audit_logs) AS audit, (SELECT count(*) FROM public.admin_actions) AS actions, (SELECT count(*) FROM public.admin_users WHERE is_active IS TRUE) AS active, (SELECT string_agg(position || ':' || status || ':' || coalesce(admin_user_id::text, '-'), ',' ORDER BY position) FROM public.founder_positions) AS seats, (SELECT count(*) FROM public.admin_roles) AS roles, (SELECT md5(string_agg(id::text || permissions::text, ',' ORDER BY id)) FROM public.admin_roles) AS roles_fp;
GRANT ALL ON t_base TO PUBLIC;

-- ══ 0. object attributes and grants ═══════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════
SELECT pg_temp.chk('G1 the three pilot functions are SECURITY DEFINER with a pinned search_path (pg_temp last), owned by the migration owner', (SELECT count(*) FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname IN ('staff_actor','staff_whoami','staff_revoke_member') AND p.prosecdef AND p.proconfig = ARRAY['search_path=pg_catalog, public, pg_temp'] AND pg_get_userbyid(p.proowner) = current_user) = 3, 'attributes');
SELECT pg_temp.chk('G2 EXECUTE: the helper is executable by NO API role; the pilot pair by authenticated only', (SELECT bool_and(CASE p.proname WHEN 'staff_actor' THEN NOT (has_function_privilege('anon', p.oid, 'EXECUTE') OR has_function_privilege('authenticated', p.oid, 'EXECUTE') OR has_function_privilege('service_role', p.oid, 'EXECUTE') OR has_function_privilege('public', p.oid, 'EXECUTE'))
   ELSE has_function_privilege('authenticated', p.oid, 'EXECUTE') AND NOT (has_function_privilege('anon', p.oid, 'EXECUTE') OR has_function_privilege('service_role', p.oid, 'EXECUTE') OR has_function_privilege('public', p.oid, 'EXECUTE')) END) FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname IN ('staff_actor','staff_whoami','staff_revoke_member')), 'grants');
SELECT pg_temp.chk('G3 signatures contain no actor, owner, founder or permission parameter', (SELECT bool_and(pg_get_function_identity_arguments(p.oid) !~* '(actor|owner|founder|permission)') FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname IN ('staff_actor','staff_whoami','staff_revoke_member')), (SELECT string_agg(p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')', '; ') FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname IN ('staff_actor','staff_whoami','staff_revoke_member')));
SELECT pg_temp.chk('G4 unique index: one ACTIVE row per user (partial, is_active IS TRUE)', (SELECT indexdef FROM pg_indexes WHERE indexname = 'admin_users_one_active_per_user') LIKE '%UNIQUE%(user_id)%WHERE (is_active IS TRUE)%', (SELECT indexdef FROM pg_indexes WHERE indexname = 'admin_users_one_active_per_user'));

-- ══ 1. identity: claims ═══════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════
DO $$
DECLARE r jsonb; sub text := (SELECT user_id::text FROM t_id WHERE k = 'ORD'); mgr text := (SELECT user_id::text FROM t_id WHERE k = 'MGR'); c record;
BEGIN
  r := pg_temp.run('authenticated', pg_temp.claims(mgr), 'SELECT public.staff_whoami()');
  PERFORM pg_temp.chk('I1 genuine administrator, role authenticated, aal2: the database derives the identity', (r ->> 'ok')::boolean AND r #>> '{result,user_id}' = mgr AND r #>> '{result,role_name}' = 'ZZ_TEST d36 manager' AND (r #> '{result,permission_keys}') = '["manage_admins","manage_support"]'::jsonb AND r #>> '{result,derived_from}' = 'verified_jwt_claims_and_database_rows', r::text);
  FOR c IN SELECT * FROM (VALUES
     ('I2 no claims at all (empty request.jwt.claims)', NULL::text, 'no_verified_claims'),
     ('I3 claims that are not JSON', 'not json at all', 'no_verified_claims'),
     ('I4 claims that are a JSON array, not an object', '["sub","role"]', 'no_verified_claims'),
     ('I5 claims role "service_role" while the database role is authenticated (contradiction)', pg_temp.claims(mgr, '{"role":"service_role"}'), 'wrong_role'),
     ('I6 claims role "anon"', pg_temp.claims(mgr, '{"role":"anon"}'), 'wrong_role'),
     ('I7 claims role missing', (pg_temp.claims(mgr)::jsonb - 'role')::text, 'wrong_role'),
     ('I8 claims role is not a string', pg_temp.claims(mgr, '{"role":["authenticated"]}'), 'wrong_role'),
     ('I9 subject missing', (pg_temp.claims(mgr)::jsonb - 'sub')::text, 'bad_subject'),
     ('I10 subject empty string', pg_temp.claims('', '{}'), 'bad_subject'),
     ('I11 subject not a uuid', pg_temp.claims('not-a-uuid'), 'bad_subject'),
     ('I12 subject is 36 dashes (the loose pattern in the funding helper would let this reach a cast error)', pg_temp.claims(repeat('-', 36)), 'bad_subject'),
     ('I13 subject is the nil uuid', pg_temp.claims('00000000-0000-0000-0000-000000000000'), 'bad_subject'),
     ('I14 subject is a number', pg_temp.claims(mgr, '{"sub": 123}'), 'bad_subject'),
     ('I15 subject is an array', pg_temp.claims(mgr, '{"sub": ["x"]}'), 'bad_subject'),
     ('I16 aal missing', (pg_temp.claims(mgr)::jsonb - 'aal')::text, 'aal2_required'),
     ('I17 aal is aal1', pg_temp.claims(mgr, '{"aal":"aal1"}'), 'aal2_required'),
     ('I18 aal is "AAL2" (wrong case)', pg_temp.claims(mgr, '{"aal":"AAL2"}'), 'aal2_required'),
     ('I19 aal is the number 2', pg_temp.claims(mgr, '{"aal":2}'), 'aal2_required'),
     ('I20 exp missing', (pg_temp.claims(mgr)::jsonb - 'exp')::text, 'expired_or_no_exp'),
     ('I21 exp in the past', pg_temp.claims(mgr, '{"exp": 1000}'), 'expired_or_no_exp'),
     ('I22 exp is a string', pg_temp.claims(mgr, '{"exp": "9999999999"}'), 'expired_or_no_exp'),
     ('I23 anonymous session (is_anonymous true)', pg_temp.claims(mgr, '{"is_anonymous": true}'), 'anonymous_session')) v(n, cl, want) LOOP
    r := pg_temp.run('authenticated', c.cl, 'SELECT public.staff_whoami()');
    PERFORM pg_temp.chk(c.n || ' -> refused (42501, ' || c.want || ')', NOT (r ->> 'ok')::boolean AND r ->> 'sqlstate' = '42501' AND r ->> 'detail' = c.want AND r ->> 'message' = 'staff identity not established', r::text);
  END LOOP;
  -- values that must still be ACCEPTED (so the refusals above are about the claim, not about over-strictness)
  r := pg_temp.run('authenticated', pg_temp.claims(upper(mgr)), 'SELECT public.staff_whoami()');
  PERFORM pg_temp.chk('I24 an upper-case UUID subject is accepted (a valid UUID is case-insensitive)', (r ->> 'ok')::boolean, r::text);
  r := pg_temp.run('authenticated', pg_temp.claims(mgr, '{"is_anonymous": false, "amr": [{"method":"password"},{"method":"totp"}], "session_id": "x"}'), 'SELECT public.staff_whoami()');
  PERFORM pg_temp.chk('I25 additional ordinary claims (is_anonymous false, amr, session_id) do not disturb a valid session', (r ->> 'ok')::boolean, r::text);
  -- forged authority claims are IGNORED: identity is the subject only
  r := pg_temp.run('authenticated', pg_temp.claims(sub, jsonb_build_object('actor_id', mgr, 'actor', mgr, 'admin_user_id', (SELECT id FROM t_id WHERE k = 'OWN'), 'is_owner', true, 'is_founder', true, 'owner', true, 'permissions', '{"*": true}'::jsonb, 'user_metadata', '{"role":"admin","is_owner":true}'::jsonb, 'app_metadata', '{"permissions":{"*":true}}'::jsonb)), 'SELECT public.staff_whoami()');
  PERFORM pg_temp.chk('I26 forged actor / owner / founder / permission claims are ignored: the identity is the ordinary administrator named by sub, with no wildcard', (r ->> 'ok')::boolean AND r #>> '{result,user_id}' = sub AND (r #>> '{result,is_wildcard}') = 'false' AND r #>> '{result,role_name}' = 'ZZ_TEST d36 ordinary', r::text);
END $$;

-- ══ 2. identity: database role ═══════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════
DO $$
DECLARE r jsonb; mgr text := (SELECT user_id::text FROM t_id WHERE k = 'MGR'); role text;
BEGIN
  FOREACH role IN ARRAY ARRAY['service_role', 'anon'] LOOP
    r := pg_temp.run(role, pg_temp.claims(mgr), 'SELECT public.staff_whoami()');
    PERFORM pg_temp.chk('R-' || role || ' calling staff_whoami with a perfect admin claim set is DENIED by EXECUTE privilege', NOT (r ->> 'ok')::boolean AND r ->> 'sqlstate' = '42501' AND r ->> 'message' LIKE 'permission denied for function staff_whoami%', r::text);
    r := pg_temp.run(role, pg_temp.claims(mgr), format('SELECT public.staff_revoke_member(%L::uuid, ''pilot service-role attempt'')', pg_temp.aid('TGT1')));
    PERFORM pg_temp.chk('R-' || role || ' calling staff_revoke_member with a perfect admin claim set is DENIED', NOT (r ->> 'ok')::boolean AND r ->> 'sqlstate' = '42501' AND r ->> 'message' LIKE 'permission denied for function staff_revoke_member%', r::text);
  END LOOP;
  r := pg_temp.run('service_role', NULL, format('SELECT public.staff_revoke_member(%L::uuid, ''pilot service key alone'')', pg_temp.aid('TGT1')));
  PERFORM pg_temp.chk('R-service key alone (no human identity at all) cannot revoke anyone', NOT (r ->> 'ok')::boolean AND r ->> 'sqlstate' = '42501', r::text);
  r := pg_temp.run('authenticated', pg_temp.claims(mgr), 'SELECT to_jsonb(t) FROM public.staff_actor() t');
  PERFORM pg_temp.chk('R-authenticated cannot call the helper staff_actor() directly', NOT (r ->> 'ok')::boolean AND r ->> 'message' LIKE 'permission denied for function staff_actor%', r::text);
  r := pg_temp.run('authenticated', pg_temp.claims(mgr), 'SELECT public.staff_whoami()');
  PERFORM pg_temp.chk('R-contrast: the same claims as authenticated succeed', (r ->> 'ok')::boolean, r::text);
  -- the database role must match: claims say authenticated but the session role is the owner (postgres) with no SET ROLE: contradictory context
  PERFORM set_config('request.jwt.claims', pg_temp.claims(mgr), true);
  BEGIN PERFORM public.staff_whoami(); PERFORM pg_temp.chk('R-owner session (role postgres) with authenticated claims set by hand is refused', false, 'was accepted');
  EXCEPTION WHEN OTHERS THEN PERFORM pg_temp.chk('R-owner session (role postgres) with authenticated claims set by hand is refused (wrong_role)', SQLSTATE = '42501', SQLERRM); END;
  PERFORM set_config('request.jwt.claims', '', true);
END $$;

-- ══ 3. administrator eligibility ══════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════
DO $$
DECLARE r jsonb; c record;
BEGIN
  FOR c IN SELECT * FROM (VALUES
    ('E1 ordinary customer (valid signed-in identity, no administrator row)', (SELECT user_id::text FROM t_id WHERE k = 'CUSTOMER'), 'not_active_administrator'),
    ('E2 nonexistent administrator', (SELECT user_id::text FROM t_id WHERE k = 'NOBODY'), 'not_active_administrator'),
    ('E3 inactive administrator', (SELECT user_id::text FROM t_id WHERE k = 'INACT'), 'not_active_administrator'),
    ('E4 role-less administrator', (SELECT user_id::text FROM t_id WHERE k = 'ROLELESS'), 'role_required'),
    ('E5 administrator whose role permissions are not an object', (SELECT user_id::text FROM t_id WHERE k = 'ARRAYROLE'), 'role_required')) v(n, sub, want) LOOP
    r := pg_temp.run('authenticated', pg_temp.claims(c.sub), 'SELECT public.staff_whoami()');
    PERFORM pg_temp.chk(c.n || ' is refused (' || c.want || ')', NOT (r ->> 'ok')::boolean AND r ->> 'sqlstate' = '42501' AND r ->> 'detail' = c.want, r::text);
    r := pg_temp.run('authenticated', pg_temp.claims(c.sub), format('SELECT public.staff_revoke_member(%L::uuid, ''pilot ineligible caller'')', pg_temp.aid('TGT1')));
    PERFORM pg_temp.chk(c.n || ' cannot revoke either', NOT (r ->> 'ok')::boolean AND r ->> 'sqlstate' = '42501' AND r ->> 'detail' = c.want, r::text);
  END LOOP;
END $$;
SELECT pg_temp.chk('E6 refused callers wrote nothing: the target is still active, no audit row exists', (SELECT is_active FROM public.admin_users WHERE id = pg_temp.aid('TGT1')) AND (SELECT count(*) FROM public.audit_logs) = (SELECT audit FROM t_base) AND (SELECT count(*) FROM public.admin_actions) = (SELECT actions FROM t_base), 'no partial writes');

-- duplicate active records: the unique index forbids them; with the index removed (inside this rolled-back transaction only) the helper still fails closed
SAVEPOINT dup;
DO $$ DECLARE r jsonb; BEGIN
  BEGIN INSERT INTO public.admin_users (org_id, user_id, role_id, is_active) SELECT org_id, user_id, role_id, true FROM public.admin_users WHERE id = pg_temp.aid('MGR');
    PERFORM pg_temp.chk('E7 a second ACTIVE row for the same user is refused by the unique index', false, 'insert was accepted');
  EXCEPTION WHEN unique_violation THEN PERFORM pg_temp.chk('E7 a second ACTIVE row for the same user is refused by the unique index (23505)', SQLERRM LIKE '%admin_users_one_active_per_user%', SQLERRM); END;
  INSERT INTO public.admin_users (org_id, user_id, role_id, is_active) SELECT org_id, user_id, role_id, false FROM public.admin_users WHERE id = pg_temp.aid('MGR');
  PERFORM pg_temp.chk('E8 an extra INACTIVE history row for the same user is allowed', true, 'inserted');
END $$;
DROP INDEX public.admin_users_one_active_per_user;
INSERT INTO public.admin_users (org_id, user_id, role_id, is_active) SELECT org_id, user_id, role_id, true FROM public.admin_users WHERE id = pg_temp.aid('MGR');
DO $$ DECLARE r jsonb; BEGIN
  r := pg_temp.run('authenticated', pg_temp.claims((SELECT user_id::text FROM t_id WHERE k = 'MGR')), 'SELECT public.staff_whoami()');
  PERFORM pg_temp.chk('E9 two active rows for one user (index removed for this test): the helper fails closed (ambiguous_administrator)', NOT (r ->> 'ok')::boolean AND r ->> 'sqlstate' = '42501' AND r ->> 'detail' = 'ambiguous_administrator', r::text);
END $$;
ROLLBACK TO dup;
SELECT pg_temp.chk('E10 after rolling that test back the index exists again and the user has one active row', EXISTS (SELECT 1 FROM pg_indexes WHERE indexname = 'admin_users_one_active_per_user') AND (SELECT count(*) FROM public.admin_users WHERE user_id = pg_temp.uid('MGR') AND is_active IS TRUE) = 1, 'restored');

-- ══ 4. function authority: staff_revoke_member ═══════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════
DO $$
DECLARE r jsonb; mgr text := (SELECT user_id::text FROM t_id WHERE k = 'MGR'); own text := (SELECT user_id::text FROM t_id WHERE k = 'OWN'); ord text := (SELECT user_id::text FROM t_id WHERE k = 'ORD'); a_before bigint; x_before bigint; an record; ac record;
BEGIN
  -- insufficient permission (ordinary role without manage_admins): refused, nothing written
  a_before := (SELECT count(*) FROM public.audit_logs); x_before := (SELECT count(*) FROM public.admin_actions);
  r := pg_temp.run('authenticated', pg_temp.claims(ord), format('SELECT public.staff_revoke_member(%L::uuid, ''pilot insufficient permission'')', pg_temp.aid('TGT1')));
  PERFORM pg_temp.chk('A1 an administrator WITHOUT manage_admins is denied (42501 missing_permission)', NOT (r ->> 'ok')::boolean AND r ->> 'sqlstate' = '42501' AND r ->> 'detail' = 'missing_permission', r::text);
  PERFORM pg_temp.chk('A1b ...and the target is untouched, no audit rows', (SELECT is_active FROM public.admin_users WHERE id = pg_temp.aid('TGT1')) AND (SELECT count(*) FROM public.audit_logs) = a_before AND (SELECT count(*) FROM public.admin_actions) = x_before, 'unchanged');
  -- NULL-logic class of bug: an absent key, an explicit false and a string "true" must all DENY; a strict-false wildcard with an explicit manage_admins must ALLOW
  r := pg_temp.run('authenticated', pg_temp.claims((SELECT user_id::text FROM t_id WHERE k = 'FALSEKEY')), format('SELECT public.staff_revoke_member(%L::uuid, ''pilot manage_admins false'')', pg_temp.aid('TGT1')));
  PERFORM pg_temp.chk('A1c manage_admins explicitly false is denied', NOT (r ->> 'ok')::boolean AND r ->> 'detail' = 'missing_permission' AND (SELECT is_active FROM public.admin_users WHERE id = pg_temp.aid('TGT1')), r::text);
  r := pg_temp.run('authenticated', pg_temp.claims((SELECT user_id::text FROM t_id WHERE k = 'STRKEY')), format('SELECT public.staff_revoke_member(%L::uuid, ''pilot manage_admins string'')', pg_temp.aid('TGT1')));
  PERFORM pg_temp.chk('A1d manage_admins as the STRING true is denied (only Boolean true grants)', NOT (r ->> 'ok')::boolean AND r ->> 'detail' = 'missing_permission' AND (SELECT is_active FROM public.admin_users WHERE id = pg_temp.aid('TGT1')), r::text);
  r := pg_temp.run('authenticated', pg_temp.claims((SELECT user_id::text FROM t_id WHERE k = 'ORD')), format('SELECT public.staff_revoke_member(%L::uuid, ''pilot manage_admins absent'')', pg_temp.aid('TGT1')));
  PERFORM pg_temp.chk('A1e manage_admins ABSENT is denied (the original fail-open case)', NOT (r ->> 'ok')::boolean AND r ->> 'detail' = 'missing_permission' AND (SELECT is_active FROM public.admin_users WHERE id = pg_temp.aid('TGT1')), r::text);
  PERFORM pg_temp.chk('A1f denied calls wrote nothing', (SELECT count(*) FROM public.audit_logs) = a_before AND (SELECT count(*) FROM public.admin_actions) = x_before, 'no audit rows');
  -- caller cannot substitute another actor or supply authority: forged claims, extra named arguments, extra positional arguments
  r := pg_temp.run('authenticated', pg_temp.claims(ord, jsonb_build_object('actor_id', mgr, 'is_owner', true, 'permissions', '{"*":true,"manage_admins":true}'::jsonb)), format('SELECT public.staff_revoke_member(%L::uuid, ''pilot forged authority claims'')', pg_temp.aid('TGT1')));
  PERFORM pg_temp.chk('A2 forged actor/owner/permission CLAIMS in the token do not give an ordinary administrator authority', NOT (r ->> 'ok')::boolean AND r ->> 'detail' = 'missing_permission' AND (SELECT is_active FROM public.admin_users WHERE id = pg_temp.aid('TGT1')), r::text);
  r := pg_temp.run('authenticated', pg_temp.claims(ord), format('SELECT public.staff_revoke_member(p_admin_user_id => %L::uuid, p_reason => ''pilot substitute actor'', p_actor => %L::uuid)', pg_temp.aid('TGT1'), mgr));
  PERFORM pg_temp.chk('A3 a named p_actor argument cannot be passed: the function does not exist with that signature (42883)', NOT (r ->> 'ok')::boolean AND r ->> 'sqlstate' = '42883', r::text);
  r := pg_temp.run('authenticated', pg_temp.claims(ord), format('SELECT public.staff_revoke_member(%L::uuid, ''pilot substitute owner flag'', true)', pg_temp.aid('TGT1')));
  PERFORM pg_temp.chk('A4 an owner flag cannot be passed as a third argument (42883)', NOT (r ->> 'ok')::boolean AND r ->> 'sqlstate' = '42883', r::text);
  r := pg_temp.run('authenticated', pg_temp.claims(ord), format('SELECT public.staff_revoke_member(%L::uuid, ''pilot permission json'', ''{"*":true}''::jsonb)', pg_temp.aid('TGT1')));
  PERFORM pg_temp.chk('A5 a permission JSON cannot be passed (42883)', NOT (r ->> 'ok')::boolean AND r ->> 'sqlstate' = '42883', r::text);
  -- a valid authorised administrator succeeds; the audit actor is the AUTHENTICATED user
  r := pg_temp.run('authenticated', pg_temp.claims(mgr), format('SELECT public.staff_revoke_member(%L::uuid, ''pilot authorised revocation'')', pg_temp.aid('TGT1')));
  PERFORM pg_temp.chk('A6 an administrator holding manage_admins revokes an ordinary administrator', (r ->> 'ok')::boolean AND r #>> '{result,outcome}' = 'revoked' AND r #>> '{result,user_id}' = pg_temp.uid('TGT1')::text, r::text);
  PERFORM pg_temp.chk('A6b the target is now inactive; nobody else changed', (SELECT is_active IS NOT TRUE FROM public.admin_users WHERE id = pg_temp.aid('TGT1')) AND (SELECT count(*) FROM public.admin_users WHERE is_active IS TRUE) = (SELECT active FROM t_base) - 1, 'one deactivation');
  SELECT * INTO an FROM public.audit_logs ORDER BY created_at DESC, id DESC LIMIT 1;
  SELECT * INTO ac FROM public.admin_actions ORDER BY created_at DESC, id DESC LIMIT 1;
  PERFORM pg_temp.chk('A7 audit_logs.actor_id is the AUTHENTICATED subject (not a parameter), actor_type staff, action staff_access_revoked, target recorded', an.actor_id = mgr::uuid AND an.actor_type = 'staff' AND an.action = 'staff_access_revoked' AND an.entity_id = pg_temp.aid('TGT1') AND an.user_id = pg_temp.uid('TGT1') AND an.outcome = 'succeeded' AND an.reason = 'pilot authorised revocation', row_to_json(an)::text);
  PERFORM pg_temp.chk('A8 admin_actions.actor_id is the AUTHENTICATED subject and the metadata marks the database-derived identity', ac.actor_id = mgr::uuid AND ac.action_type = 'revoke_admin' AND ac.target_entity_id = pg_temp.uid('TGT1') AND ac.metadata ->> 'identity' = 'database_derived_verified_jwt' AND (ac.metadata ->> 'actor_admin_user_id')::uuid = pg_temp.aid('MGR'), row_to_json(ac)::text);
  PERFORM pg_temp.chk('A9 the audit actor is a real administrator row of the authenticated user (not a free-form id)', EXISTS (SELECT 1 FROM public.admin_users WHERE user_id = an.actor_id AND is_active IS TRUE), 'actor resolves');
  -- the revoked administrator is refused immediately afterwards (revoked == inactive)
  r := pg_temp.run('authenticated', pg_temp.claims(pg_temp.uid('TGT1')::text), 'SELECT public.staff_whoami()');
  PERFORM pg_temp.chk('A10 the just-revoked administrator is refused at once (not_active_administrator)', NOT (r ->> 'ok')::boolean AND r ->> 'detail' = 'not_active_administrator', r::text);
  r := pg_temp.run('authenticated', pg_temp.claims(mgr), format('SELECT public.staff_revoke_member(%L::uuid, ''pilot repeat revocation'')', pg_temp.aid('TGT1')));
  PERFORM pg_temp.chk('A11 revoking again returns already_revoked and writes nothing more', (r ->> 'ok')::boolean AND r #>> '{result,outcome}' = 'already_revoked' AND (SELECT count(*) FROM public.audit_logs) = a_before + 1, r::text);
  -- an owner (strict wildcard) may revoke an ordinary, role-less administrator
  r := pg_temp.run('authenticated', pg_temp.claims(own), format('SELECT public.staff_revoke_member(%L::uuid, ''pilot owner revokes role-less'')', pg_temp.aid('TGT2')));
  PERFORM pg_temp.chk('A12 a wildcard owner revokes a role-less administrator (the Day 33 recommended disposition)', (r ->> 'ok')::boolean AND r #>> '{result,outcome}' = 'revoked', r::text);
  r := pg_temp.run('authenticated', pg_temp.claims((SELECT user_id::text FROM t_id WHERE k = 'STARFALSE')), format('SELECT public.staff_revoke_member(%L::uuid, ''pilot star false with explicit permission'')', pg_temp.aid('TGT3')));
  PERFORM pg_temp.chk('A12b a role with a strict-false wildcard AND an explicit manage_admins true is allowed (explicit permission works, false wildcard is not wildcard)', (r ->> 'ok')::boolean AND r #>> '{result,outcome}' = 'revoked', r::text);
  -- business rules preserved
  r := pg_temp.run('authenticated', pg_temp.claims(mgr), format('SELECT public.staff_revoke_member(%L::uuid, ''short'')', pg_temp.aid('TGTOWN')));
  PERFORM pg_temp.chk('A13 a reason shorter than 10 characters is refused (reason_required) and writes nothing', (r ->> 'ok')::boolean AND r #>> '{result,outcome}' = 'reason_required', r::text);
  r := pg_temp.run('authenticated', pg_temp.claims(mgr), format('SELECT public.staff_revoke_member(%L::uuid, ''pilot self revocation attempt'')', pg_temp.aid('MGR')));
  PERFORM pg_temp.chk('A14 self-revocation is refused, compared with the DERIVED actor', (r ->> 'ok')::boolean AND r #>> '{result,outcome}' = 'self_revocation_forbidden' AND (SELECT is_active FROM public.admin_users WHERE id = pg_temp.aid('MGR')), r::text);
  r := pg_temp.run('authenticated', pg_temp.claims(mgr), format('SELECT public.staff_revoke_member(%L::uuid, ''pilot unknown target'')', gen_random_uuid()));
  PERFORM pg_temp.chk('A15 an unknown target is not_found', (r ->> 'ok')::boolean AND r #>> '{result,outcome}' = 'not_found', r::text);
  r := pg_temp.run('authenticated', pg_temp.claims(mgr), format('SELECT public.staff_revoke_member(%L::uuid, ''pilot other organisation'')', pg_temp.aid('OTHERORG')));
  PERFORM pg_temp.chk('A16 a target in another organisation is not_found and stays active', (r ->> 'ok')::boolean AND r #>> '{result,outcome}' = 'not_found' AND (SELECT is_active FROM public.admin_users WHERE id = pg_temp.aid('OTHERORG')), r::text);
  r := pg_temp.run('authenticated', pg_temp.claims(mgr), 'SELECT public.staff_revoke_member(NULL, ''pilot null target'')');
  PERFORM pg_temp.chk('A17 a NULL target is not_found', (r ->> 'ok')::boolean AND r #>> '{result,outcome}' = 'not_found', r::text);
  -- pilot boundary: wildcard-role holders and founder-seat holders are NOT touched
  r := pg_temp.run('authenticated', pg_temp.claims(mgr), format('SELECT public.staff_revoke_member(%L::uuid, ''pilot wildcard target'')', pg_temp.aid('TGTOWN')));
  PERFORM pg_temp.chk('A18 a holder of a wildcard role is refused by the pilot (pilot_unsupported_target / wildcard_role) and stays active', (r ->> 'ok')::boolean AND r #>> '{result,outcome}' = 'pilot_unsupported_target' AND r #>> '{result,reason_code}' = 'wildcard_role' AND (SELECT is_active FROM public.admin_users WHERE id = pg_temp.aid('TGTOWN')), r::text);
  r := pg_temp.run('authenticated', pg_temp.claims(own), format('SELECT public.staff_revoke_member(%L::uuid, ''pilot founder seat target'')', pg_temp.aid('SEAT')));
  PERFORM pg_temp.chk('A19 a founder-seat holder is refused by the pilot even for a wildcard owner (founder_seat) and stays active', (r ->> 'ok')::boolean AND r #>> '{result,outcome}' = 'pilot_unsupported_target' AND r #>> '{result,reason_code}' = 'founder_seat' AND (SELECT is_active FROM public.admin_users WHERE id = pg_temp.aid('SEAT')), r::text);
  PERFORM pg_temp.chk('A20 founder seats and every role are exactly as before', (SELECT string_agg(position || ':' || status || ':' || coalesce(admin_user_id::text, '-'), ',' ORDER BY position) FROM public.founder_positions) = (SELECT seats FROM t_base) AND (SELECT count(*) FROM public.admin_roles) = (SELECT roles FROM t_base) AND (SELECT md5(string_agg(id::text || permissions::text, ',' ORDER BY id)) FROM public.admin_roles) = (SELECT roles_fp FROM t_base), 'unchanged');
END $$;

-- ══ 5. failure handling ══════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════
-- the database fails while writing the second audit table: the whole operation must roll back (no deactivation, no first audit row)
SAVEPOINT failaudit;
CREATE FUNCTION public.d36_simulated_audit_failure() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'simulated audit failure' USING ERRCODE = 'XX000'; END $$;
CREATE TRIGGER d36_simulated_audit_failure BEFORE INSERT ON public.admin_actions FOR EACH ROW EXECUTE FUNCTION public.d36_simulated_audit_failure();
DO $$ DECLARE r jsonb; a0 bigint := (SELECT count(*) FROM public.audit_logs); BEGIN
  r := pg_temp.run('authenticated', pg_temp.claims((SELECT user_id::text FROM t_id WHERE k = 'MGR')), format('SELECT public.staff_revoke_member(%L::uuid, ''pilot audit failure'')', pg_temp.aid('ORD')));
  PERFORM pg_temp.chk('F1 a database error while auditing fails the call (nothing is reported as revoked)', NOT (r ->> 'ok')::boolean AND r ->> 'message' = 'simulated audit failure', r::text);
  PERFORM pg_temp.chk('F2 ...and NOTHING was written: the target is still active and no audit_logs row survived', (SELECT is_active FROM public.admin_users WHERE id = pg_temp.aid('ORD')) AND (SELECT count(*) FROM public.audit_logs) = a0, 'atomic');
END $$;
ROLLBACK TO failaudit;
-- missing identity context is a refusal, never a default identity
DO $$ DECLARE r jsonb; BEGIN
  r := pg_temp.run('authenticated', NULL, format('SELECT public.staff_revoke_member(%L::uuid, ''pilot missing context'')', pg_temp.aid('ORD')));
  PERFORM pg_temp.chk('F3 missing identity context denies access and revokes nobody', NOT (r ->> 'ok')::boolean AND r ->> 'detail' = 'no_verified_claims' AND (SELECT is_active FROM public.admin_users WHERE id = pg_temp.aid('ORD')), r::text);
END $$;
SELECT pg_temp.chk('F4 after every refused call in this file the only writes are the three legitimate revocations (audit rows = +3: A6, A12, A12b)', (SELECT count(*) FROM public.audit_logs) = (SELECT audit FROM t_base) + 3 AND (SELECT count(*) FROM public.admin_actions) = (SELECT actions FROM t_base) + 3, 'audit_logs +' || ((SELECT count(*) FROM public.audit_logs) - (SELECT audit FROM t_base)));
ROLLBACK;
