-- DAY 39: LOCAL DISPOSABLE DATABASE ONLY (opfund_verify_d39). Tests the NARROWED grant state: the pilot migration is applied and then `REVOKE EXECUTE ON FUNCTION public.staff_revoke_member(uuid, text) FROM authenticated;` has been applied by the runner.
-- Everything here happens in one transaction that is ROLLED BACK. Roles and claims are simulated exactly as in the Day 36 harness (SET LOCAL ROLE + request.jwt.claims). Output: RESULT|PASS/FAIL|name|detail and a SUMMARY.
\set ON_ERROR_STOP off
\pset tuples_only on
BEGIN;
CREATE OR REPLACE FUNCTION pg_temp.chk(n text, cond boolean, d text) RETURNS void LANGUAGE plpgsql AS $$ BEGIN RAISE NOTICE 'RESULT|%|%|%', CASE WHEN COALESCE(cond, false) THEN 'PASS' ELSE 'FAIL' END, n, translate(COALESCE(d, ''), chr(10) || chr(13), '  '); END $$;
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
    RESET ROLE;
    RETURN jsonb_build_object('ok', false, 'sqlstate', st, 'message', m, 'detail', dt);
  END;
END $$;
CREATE TEMP TABLE t_id (k text PRIMARY KEY, id uuid, user_id uuid); GRANT ALL ON t_id TO PUBLIC;
CREATE OR REPLACE FUNCTION pg_temp.claims(p_sub uuid, p_over jsonb DEFAULT '{}') RETURNS text LANGUAGE sql AS $$ SELECT (jsonb_build_object('sub', p_sub::text, 'role', 'authenticated', 'aal', 'aal2', 'exp', extract(epoch FROM now())::bigint + 3600) || p_over)::text $$;
CREATE OR REPLACE FUNCTION pg_temp.uid(k text) RETURNS uuid LANGUAGE sql AS $$ SELECT user_id FROM t_id WHERE t_id.k = $1 $$;
CREATE OR REPLACE FUNCTION pg_temp.aid(k text) RETURNS uuid LANGUAGE sql AS $$ SELECT id FROM t_id WHERE t_id.k = $1 $$;
CREATE OR REPLACE FUNCTION pg_temp.mk(p_key text, p_org uuid, p_role uuid, p_active boolean) RETURNS void LANGUAGE plpgsql AS $$
DECLARE a uuid; u uuid := gen_random_uuid(); BEGIN INSERT INTO public.admin_users (org_id, user_id, role_id, is_active) VALUES (p_org, u, p_role, p_active) RETURNING id INTO a; INSERT INTO t_id VALUES (p_key, a, u); END $$;

-- fixtures (synthetic)
DO $$ DECLARE org uuid := gen_random_uuid(); BEGIN
  INSERT INTO public.admin_roles (org_id, name, permissions) VALUES (org, 'ZZ_TEST d39 owner', '{"*": true}'), (org, 'ZZ_TEST d39 manager', '{"manage_admins": true}'), (org, 'ZZ_TEST d39 ordinary', '{"manage_support": true}');
  INSERT INTO t_id VALUES ('org', org, NULL);
END $$;
SELECT pg_temp.mk('OWN', (SELECT id FROM t_id WHERE k='org'), (SELECT id FROM public.admin_roles WHERE name='ZZ_TEST d39 owner'), true);
SELECT pg_temp.mk('MGR', (SELECT id FROM t_id WHERE k='org'), (SELECT id FROM public.admin_roles WHERE name='ZZ_TEST d39 manager'), true);
SELECT pg_temp.mk('TGT', (SELECT id FROM t_id WHERE k='org'), (SELECT id FROM public.admin_roles WHERE name='ZZ_TEST d39 ordinary'), true);
SELECT pg_temp.mk('TGT2', (SELECT id FROM t_id WHERE k='org'), (SELECT id FROM public.admin_roles WHERE name='ZZ_TEST d39 ordinary'), true);
INSERT INTO t_id VALUES ('CUST', NULL, gen_random_uuid());
CREATE TEMP TABLE t_counts AS SELECT (SELECT count(*) FROM public.audit_logs) AS al, (SELECT count(*) FROM public.admin_actions) AS aa;

-- A. privilege matrix of the three pilot functions in the narrowed state
DO $$
DECLARE rn text; f text; roles text[] := ARRAY['anon','authenticated','service_role','postgres'];
BEGIN
  FOR f IN SELECT unnest(ARRAY['staff_actor()','staff_whoami()','staff_revoke_member(uuid,text)']) LOOP
    FOREACH rn IN ARRAY roles LOOP
      PERFORM pg_temp.chk('A-matrix ' || f || ' ' || rn,
        has_function_privilege(rn, 'public.' || f, 'EXECUTE') = (rn = 'postgres' OR (f = 'staff_whoami()' AND rn = 'authenticated')),
        'execute=' || has_function_privilege(rn, 'public.' || f, 'EXECUTE'));
    END LOOP;
    PERFORM pg_temp.chk('A-matrix ' || f || ' PUBLIC has no execute', NOT EXISTS (SELECT 1 FROM pg_proc p, aclexplode(p.proacl) a WHERE p.oid = ('public.' || f)::regprocedure AND a.grantee = 0), 'no PUBLIC entry');
  END LOOP;
END $$;
SELECT pg_temp.chk('A-acl staff_whoami unchanged: owner + authenticated', (SELECT proacl::text FROM pg_proc WHERE oid = 'public.staff_whoami()'::regprocedure) = '{postgres=X/postgres,authenticated=X/postgres}', (SELECT proacl::text FROM pg_proc WHERE oid = 'public.staff_whoami()'::regprocedure));
SELECT pg_temp.chk('A-acl staff_revoke_member narrowed: owner only', (SELECT proacl::text FROM pg_proc WHERE oid = 'public.staff_revoke_member(uuid,text)'::regprocedure) = '{postgres=X/postgres}', (SELECT proacl::text FROM pg_proc WHERE oid = 'public.staff_revoke_member(uuid,text)'::regprocedure));
SELECT pg_temp.chk('A-acl staff_actor unchanged: owner only', (SELECT proacl::text FROM pg_proc WHERE oid = 'public.staff_actor()'::regprocedure) = '{postgres=X/postgres}', (SELECT proacl::text FROM pg_proc WHERE oid = 'public.staff_actor()'::regprocedure));

-- B. POSITIVE: staff_whoami still works for authenticated administrators (aal2) and still refuses the others
SELECT pg_temp.chk('B1 whoami: wildcard owner aal2 -> ok, derived user id matches', (SELECT (j ->> 'ok')::boolean AND (j -> 'result' ->> 'user_id') = pg_temp.uid('OWN')::text FROM (SELECT pg_temp.run('authenticated', pg_temp.claims(pg_temp.uid('OWN')), 'SELECT public.staff_whoami()') j) s), 'ok');
SELECT pg_temp.chk('B2 whoami: manager aal2 -> ok, is_wildcard=false', (SELECT (j ->> 'ok')::boolean AND (j -> 'result' ->> 'is_wildcard') = 'false' FROM (SELECT pg_temp.run('authenticated', pg_temp.claims(pg_temp.uid('MGR')), 'SELECT public.staff_whoami()') j) s), 'ok');
SELECT pg_temp.chk('B3 whoami: aal1 refused 42501 aal2_required', (SELECT j ->> 'sqlstate' = '42501' AND j ->> 'detail' = 'aal2_required' FROM (SELECT pg_temp.run('authenticated', pg_temp.claims(pg_temp.uid('OWN'), '{"aal":"aal1"}'), 'SELECT public.staff_whoami()') j) s), 'refused');
SELECT pg_temp.chk('B4 whoami: signed-in non-administrator (aal2) refused 42501 not_active_administrator', (SELECT j ->> 'sqlstate' = '42501' AND j ->> 'detail' = 'not_active_administrator' FROM (SELECT pg_temp.run('authenticated', pg_temp.claims(pg_temp.uid('CUST')), 'SELECT public.staff_whoami()') j) s), 'refused');
SELECT pg_temp.chk('B5 whoami: no claims refused 42501', (SELECT j ->> 'sqlstate' = '42501' FROM (SELECT pg_temp.run('authenticated', NULL, 'SELECT public.staff_whoami()') j) s), 'refused');

-- C. NEGATIVE: staff_revoke_member is no longer callable by authenticated, even for callers who WOULD pass every in-function check
SELECT pg_temp.chk('C1 revoke: manager (has manage_admins, aal2) -> permission denied 42501 at the privilege layer', (SELECT j ->> 'sqlstate' = '42501' AND j ->> 'message' ILIKE 'permission denied for function staff_revoke_member%' FROM (SELECT pg_temp.run('authenticated', pg_temp.claims(pg_temp.uid('MGR')), format('SELECT public.staff_revoke_member(%L::uuid, %L)', pg_temp.aid('TGT'), 'rehearsal reason long enough')) j) s), 'denied before the body runs');
SELECT pg_temp.chk('C2 revoke: wildcard owner aal2 -> permission denied 42501', (SELECT j ->> 'sqlstate' = '42501' AND j ->> 'message' ILIKE 'permission denied for function staff_revoke_member%' FROM (SELECT pg_temp.run('authenticated', pg_temp.claims(pg_temp.uid('OWN')), format('SELECT public.staff_revoke_member(%L::uuid, %L)', pg_temp.aid('TGT'), 'rehearsal reason long enough')) j) s), 'denied');
SELECT pg_temp.chk('C3 revoke: customer / no claims -> permission denied', (SELECT j ->> 'sqlstate' = '42501' FROM (SELECT pg_temp.run('authenticated', NULL, format('SELECT public.staff_revoke_member(%L::uuid, %L)', pg_temp.aid('TGT'), 'rehearsal reason long enough')) j) s), 'denied');
SELECT pg_temp.chk('C4 nothing changed by the denied calls: target still active, no pilot audit rows', (SELECT is_active FROM public.admin_users WHERE id = pg_temp.aid('TGT')) AND (SELECT count(*) FROM public.audit_logs) = (SELECT al FROM t_counts) AND (SELECT count(*) FROM public.admin_actions) = (SELECT aa FROM t_counts), 'unchanged');
SELECT pg_temp.chk('C5 service_role cannot call staff_revoke_member', (SELECT j ->> 'sqlstate' = '42501' AND j ->> 'message' ILIKE 'permission denied%' FROM (SELECT pg_temp.run('service_role', pg_temp.claims(pg_temp.uid('OWN'), '{"role":"service_role"}'), format('SELECT public.staff_revoke_member(%L::uuid, %L)', pg_temp.aid('TGT'), 'rehearsal reason long enough')) j) s), 'denied');
SELECT pg_temp.chk('C6 anon cannot call staff_revoke_member', (SELECT j ->> 'sqlstate' = '42501' AND j ->> 'message' ILIKE 'permission denied%' FROM (SELECT pg_temp.run('anon', NULL, format('SELECT public.staff_revoke_member(%L::uuid, %L)', pg_temp.aid('TGT'), 'rehearsal reason long enough')) j) s), 'denied');
SELECT pg_temp.chk('C7 service_role cannot call staff_whoami', (SELECT j ->> 'sqlstate' = '42501' AND j ->> 'message' ILIKE 'permission denied%' FROM (SELECT pg_temp.run('service_role', pg_temp.claims(pg_temp.uid('OWN'), '{"role":"service_role"}'), 'SELECT public.staff_whoami()') j) s), 'denied');
SELECT pg_temp.chk('C8 anon cannot call staff_whoami', (SELECT j ->> 'sqlstate' = '42501' AND j ->> 'message' ILIKE 'permission denied%' FROM (SELECT pg_temp.run('anon', NULL, 'SELECT public.staff_whoami()') j) s), 'denied');
SELECT pg_temp.chk('C9 no API role can call staff_actor', (SELECT bool_and(j ->> 'sqlstate' = '42501' AND j ->> 'message' ILIKE 'permission denied%') FROM (SELECT pg_temp.run(r, pg_temp.claims(pg_temp.uid('OWN')), 'SELECT to_jsonb(a) FROM public.staff_actor() a') j FROM unnest(ARRAY['anon','authenticated','service_role']) r) s), 'all denied');
SELECT pg_temp.chk('C10 the function body itself still refuses an identity-less caller (owner session, no claims)', (SELECT j ->> 'sqlstate' = '42501' AND j ->> 'detail' = 'no_verified_claims' FROM (SELECT pg_temp.run('postgres', NULL, format('SELECT public.staff_revoke_member(%L::uuid, %L)', pg_temp.aid('TGT'), 'rehearsal reason long enough')) j) s), 'body guard intact');

-- D. everything else unchanged: the legacy path still works for service_role, and is still closed to anon/authenticated
SELECT pg_temp.chk('D1 legacy revoke_staff_access still works for service_role', (SELECT (j ->> 'ok')::boolean AND j -> 'result' ->> 'outcome' = 'revoked' FROM (SELECT pg_temp.run('service_role', NULL, format('SELECT public.revoke_staff_access(%L::uuid, %L::uuid, %L)', pg_temp.aid('TGT2'), pg_temp.uid('OWN'), 'legacy path rehearsal reason')) j) s), 'legacy ok');
SELECT pg_temp.chk('D2 legacy staff functions: service_role yes, anon no, authenticated no', (SELECT bool_and(has_function_privilege('service_role', p.oid, 'EXECUTE') AND NOT has_function_privilege('anon', p.oid, 'EXECUTE') AND NOT has_function_privilege('authenticated', p.oid, 'EXECUTE')) FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname IN ('revoke_staff_access','change_staff_role','update_role_permissions','active_owner_count','accept_staff_invitation')), 'unchanged');

-- E. the grant restriction is reversible in place: re-grant inside this transaction, the original behaviour returns, then everything rolls back
GRANT EXECUTE ON FUNCTION public.staff_revoke_member(uuid, text) TO authenticated;
SELECT pg_temp.chk('E1 after GRANT the ACL equals the original pilot ACL exactly', (SELECT proacl::text FROM pg_proc WHERE oid = 'public.staff_revoke_member(uuid,text)'::regprocedure) = '{postgres=X/postgres,authenticated=X/postgres}', (SELECT proacl::text FROM pg_proc WHERE oid = 'public.staff_revoke_member(uuid,text)'::regprocedure));
SELECT pg_temp.chk('E2 after GRANT the manager can revoke an ordinary target again (original behaviour)', (SELECT (j ->> 'ok')::boolean AND j -> 'result' ->> 'outcome' = 'revoked' FROM (SELECT pg_temp.run('authenticated', pg_temp.claims(pg_temp.uid('MGR')), format('SELECT public.staff_revoke_member(%L::uuid, %L)', pg_temp.aid('TGT'), 'rehearsal reason long enough')) j) s), 'restored');
SELECT pg_temp.chk('E3 after GRANT a wildcard-role target is still refused (pilot boundary intact)', (SELECT (j ->> 'ok')::boolean AND j -> 'result' ->> 'outcome' = 'pilot_unsupported_target' FROM (SELECT pg_temp.run('authenticated', pg_temp.claims(pg_temp.uid('MGR')), format('SELECT public.staff_revoke_member(%L::uuid, %L)', pg_temp.aid('OWN'), 'rehearsal reason long enough')) j) s), 'boundary');
ROLLBACK;
