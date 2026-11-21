-- Day 31: the database constraint admin_roles_wildcard_keys_boolean, proven on disposable V ONLY, inside a transaction that is always rolled back (day31_run.sh loads the constraint migration first).
-- Session setting chiuba.with_functions = 'true' when the function migration is loaded too (enables R5). psql variable: label (printed in the SUMMARY line).
-- Output: "RESULT|PASS|FAIL|name|detail" then "SUMMARY|...".
\set ON_ERROR_STOP on
CREATE TEMP TABLE t_out (ord bigserial, name text, ok boolean, detail text);
CREATE OR REPLACE FUNCTION pg_temp.chk(n text, cond boolean, d text) RETURNS void LANGUAGE plpgsql AS $$ BEGIN INSERT INTO t_out (name, ok, detail) VALUES (n, COALESCE(cond, false), d); END $$;
CREATE TEMP TABLE t_fx (org uuid, seats text, admins bigint, active bigint);
INSERT INTO t_fx SELECT (SELECT org_id FROM public.admin_roles LIMIT 1), (SELECT string_agg(position || ':' || status || ':' || (admin_user_id IS NOT NULL)::text, ',' ORDER BY position) FROM public.founder_positions), (SELECT count(*) FROM public.admin_users), (SELECT count(*) FROM public.admin_users WHERE is_active);
-- inserts one role with the given permissions; returns what the database said
CREATE OR REPLACE FUNCTION pg_temp.try_insert(p jsonb) RETURNS text LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO public.admin_roles (org_id, name, permissions) VALUES ((SELECT org FROM t_fx), 'ZZ_TEST d31 ' || gen_random_uuid()::text, p);
  RETURN 'accepted';
EXCEPTION WHEN check_violation THEN
  RETURN CASE WHEN SQLERRM LIKE '%admin_roles_wildcard_keys_boolean%' THEN 'rejected' ELSE 'rejected-by-other:' || SQLERRM END;
WHEN OTHERS THEN RETURN 'error:' || SQLSTATE || ':' || SQLERRM;
END $$;

CREATE OR REPLACE FUNCTION pg_temp.try_insert_as(p jsonb, v_org uuid) RETURNS text LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO public.admin_roles (org_id, name, permissions) VALUES (v_org, 'ZZ_TEST d31 ' || gen_random_uuid()::text, p);
  RETURN 'accepted';
EXCEPTION WHEN check_violation THEN
  RETURN CASE WHEN SQLERRM LIKE '%admin_roles_wildcard_keys_boolean%' THEN 'rejected' ELSE 'rejected-by-other:' || SQLERRM END;
WHEN OTHERS THEN RETURN 'error:' || SQLSTATE || ':' || SQLERRM;
END $$;
-- ── constraint object ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
SELECT pg_temp.chk('K1 constraint exists, is a CHECK, is validated, has the documented name',
  (SELECT count(*) FROM pg_constraint WHERE conrelid = 'public.admin_roles'::regclass AND conname = 'admin_roles_wildcard_keys_boolean' AND contype = 'c' AND convalidated) = 1,
  (SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conname = 'admin_roles_wildcard_keys_boolean'));

-- ── acceptance / rejection matrix, both keys ──────────────────────────────────────────────────────────────────────────────────────────────────────────
DO $$
DECLARE k text; v record; got text;
BEGIN
  FOR k IN SELECT unnest(ARRAY['*','all']) LOOP
    FOR v IN SELECT * FROM (VALUES ('Boolean true','true','accepted'),('Boolean false','false','accepted'),('String "true"','"true"','rejected'),('String "false"','"false"','rejected'),('Number 1','1','rejected'),
        ('Number 0','0','rejected'),('Number 1.5','1.5','rejected'),('null','null','rejected'),('empty string','""','rejected'),('array','[true]','rejected'),('empty array','[]','rejected'),('object','{"v": true}','rejected'),('empty object','{}','rejected')) x(label, js, want) LOOP
      got := pg_temp.try_insert(jsonb_build_object(k, v.js::jsonb));
      PERFORM pg_temp.chk('M ' || k || ' = ' || v.label, got = v.want, 'expected ' || v.want || ', database said ' || got);
    END LOOP;
  END LOOP;
END $$;

-- ── shapes the invariant allows ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
DO $$
DECLARE c record; got text;
BEGIN
  FOR c IN SELECT * FROM (VALUES
    ('S1 wildcard keys absent (explicit permission only)', '{"manage_support": true}', 'accepted'),
    ('S2 empty object (both keys absent)', '{}', 'accepted'),
    ('S3 only "*" Boolean', '{"*": true}', 'accepted'),
    ('S4 only "all" Boolean', '{"all": false}', 'accepted'),
    ('S5 both Boolean, both true', '{"*": true, "all": true}', 'accepted'),
    ('S6 both Boolean, conflicting (true/false): no rule requires them equal', '{"*": true, "all": false}', 'accepted'),
    ('S7 both Boolean, conflicting (false/true)', '{"*": false, "all": true}', 'accepted'),
    ('S8 both Boolean, both false', '{"*": false, "all": false}', 'accepted'),
    ('S9 valid wildcard plus explicit permissions', '{"*": true, "manage_support": true, "view_audit_health": false}', 'accepted'),
    ('S10 one key Boolean, the other malformed', '{"*": true, "all": "true"}', 'rejected'),
    ('S11 other key Boolean, "*" malformed', '{"*": "x", "all": true}', 'rejected'),
    ('S12 both malformed', '{"*": 1, "all": null}', 'rejected'),
    ('E1 unrelated permissions may hold ANY value (not this constraint''s business)', '{"manage_admins": true, "a": false, "b": "yes", "c": 1, "d": null, "e": [1], "f": {"x": 1}}', 'accepted'),
    ('E2 look-alike keys are not wildcard keys', '{"ALL": "x", "All": 1, "* ": "x", "**": null, "wildcard": "true"}', 'accepted'),
    ('N1 non-object permissions (pre-existing, inert, outside this invariant): empty array', '[]', 'accepted'),
    ('N2 non-object permissions: array containing "*"', '["*"]', 'accepted'),
    ('N3 non-object permissions: JSON null', 'null', 'accepted'),
    ('N4 non-object permissions: string', '"x"', 'accepted')) x(n, js, want) LOOP
    got := pg_temp.try_insert(c.js::jsonb);
    PERFORM pg_temp.chk(c.n, got = c.want, 'expected ' || c.want || ', database said ' || got);
  END LOOP;
END $$;

-- ── every write path: the constraint is the boundary regardless of how the value arrives ──────────────────────────────────────────────────────────────────
CREATE TEMP TABLE t_role AS SELECT gen_random_uuid() AS id;
INSERT INTO public.admin_roles (id, org_id, name, permissions) SELECT id, (SELECT org FROM t_fx), 'ZZ_TEST d31 path role', '{"manage_support": true, "*": true}' FROM t_role;
CREATE OR REPLACE FUNCTION pg_temp.try_sql(stmt text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN EXECUTE stmt; RETURN 'accepted';
EXCEPTION WHEN check_violation THEN RETURN CASE WHEN SQLERRM LIKE '%admin_roles_wildcard_keys_boolean%' THEN 'rejected' ELSE 'rejected-by-other:' || SQLERRM END;
WHEN OTHERS THEN RETURN 'error:' || SQLSTATE || ':' || SQLERRM; END $$;
DO $$
DECLARE rid uuid := (SELECT id FROM t_role); got text; actor uuid := gen_random_uuid(); r jsonb; v_org uuid := (SELECT org FROM t_fx);
BEGIN
  got := pg_temp.try_sql(format($f$UPDATE public.admin_roles SET permissions = '{"*": "true"}' WHERE id = %L$f$, rid));
  PERFORM pg_temp.chk('W1 direct UPDATE to a string wildcard is refused', got = 'rejected', got);
  got := pg_temp.try_sql(format($f$UPDATE public.admin_roles SET permissions = permissions || '{"all": 1}'::jsonb WHERE id = %L$f$, rid));
  PERFORM pg_temp.chk('W2 jsonb concatenation (||) adding a numeric "all" is refused', got = 'rejected', got);
  got := pg_temp.try_sql(format($f$UPDATE public.admin_roles SET permissions = jsonb_set(permissions, '{*}', 'null'::jsonb) WHERE id = %L$f$, rid));
  PERFORM pg_temp.chk('W3 jsonb_set turning "*" into JSON null is refused', got = 'rejected', got);
  got := pg_temp.try_sql(format($f$UPDATE public.admin_roles SET permissions = jsonb_set(permissions, '{*}', 'false'::jsonb) WHERE id = %L$f$, rid));
  PERFORM pg_temp.chk('W4 jsonb_set turning "*" into Boolean false is accepted (a Boolean is valid)', got = 'accepted', got);
  PERFORM pg_temp.chk('W5 after the refused writes the role holds only the last ACCEPTED value (nothing half-written)', (SELECT permissions FROM public.admin_roles WHERE id = rid) = '{"manage_support": true, "*": false}', (SELECT permissions::text FROM public.admin_roles WHERE id = rid));
  got := pg_temp.try_sql(format($f$UPDATE public.admin_roles SET name = 'ZZ_TEST d31 renamed' WHERE id = %L$f$, rid));
  PERFORM pg_temp.chk('W6 unrelated column updates are not affected', got = 'accepted', got);
  got := pg_temp.try_sql($f$INSERT INTO public.admin_roles (org_id, name, permissions) SELECT org, 'ZZ_TEST d31 multi ' || g, CASE WHEN g = 3 THEN '{"all": "x"}'::jsonb ELSE '{"manage_support": true}'::jsonb END FROM t_fx, generate_series(1, 5) g$f$);
  PERFORM pg_temp.chk('W7 a multi-row INSERT with one malformed row is refused as a whole', got = 'rejected' AND (SELECT count(*) FROM public.admin_roles WHERE name LIKE 'ZZ_TEST d31 multi %') = 0, got);

  -- service role (bypasses row-level security): the constraint still applies
  SET LOCAL ROLE service_role;
  got := pg_temp.try_insert_as('{"*": "true"}', v_org); RESET ROLE;
  PERFORM pg_temp.chk('W8 the service role cannot write a malformed wildcard either', got = 'rejected', got);
  SET LOCAL ROLE service_role; got := pg_temp.try_insert_as('{"*": true, "x": 1}', v_org); RESET ROLE;
  PERFORM pg_temp.chk('W9 the service role can still write a valid role', got = 'accepted', got);

  -- the staff RPC (owner and non-owner callers)
  BEGIN
    r := public.update_role_permissions(rid, '{"*": "true"}', actor, 'day31 owner writes a string wildcard', true, '{"*": true}');
    PERFORM pg_temp.chk('R1 update_role_permissions (owner) with a string wildcard is refused', false, 'returned ' || r::text);
  EXCEPTION WHEN check_violation THEN PERFORM pg_temp.chk('R1 update_role_permissions (owner) with a string wildcard is refused by the constraint', SQLERRM LIKE '%admin_roles_wildcard_keys_boolean%', 'check_violation');
  WHEN OTHERS THEN PERFORM pg_temp.chk('R1 update_role_permissions (owner) with a string wildcard is refused by the constraint', false, SQLSTATE || ' ' || SQLERRM); END;
  PERFORM pg_temp.chk('R2 the role is unchanged after the refused RPC', (SELECT permissions FROM public.admin_roles WHERE id = rid) = '{"manage_support": true, "*": false}', (SELECT permissions::text FROM public.admin_roles WHERE id = rid));
  r := public.update_role_permissions(rid, '{"manage_support": true, "*": true}', actor, 'day31 owner writes a Boolean wildcard', true, '{"*": true}');
  PERFORM pg_temp.chk('R3 update_role_permissions (owner) with Boolean wildcard still works', r->>'outcome' = 'updated', r->>'outcome');
  r := public.update_role_permissions(rid, '{"manage_support": true}', actor, 'day31 owner writes explicit permission only', true, '{"*": true}');
  PERFORM pg_temp.chk('R4 update_role_permissions with explicit permissions only still works', r->>'outcome' = 'updated', r->>'outcome');
  IF current_setting('chiuba.with_functions', true) = 'true' THEN
    BEGIN
      r := public.update_role_permissions(rid, '{"*": "false"}', actor, 'day31 NON-owner stores an inert malformed value', false, '{"manage_support": true}');
      PERFORM pg_temp.chk('R5 [closes Day 29 D17] a NON-owner can no longer store an inert {"*": "false"}', false, 'returned ' || r::text);
    EXCEPTION WHEN check_violation THEN PERFORM pg_temp.chk('R5 [closes Day 29 D17] a NON-owner can no longer store an inert {"*": "false"}', SQLERRM LIKE '%admin_roles_wildcard_keys_boolean%', 'refused by the constraint');
    WHEN OTHERS THEN PERFORM pg_temp.chk('R5 [closes Day 29 D17] a NON-owner can no longer store an inert {"*": "false"}', false, SQLSTATE || ' ' || SQLERRM); END;
  END IF;
END $$;

-- ── bystanders: nothing else moved ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
SELECT pg_temp.chk('F1 founder seats identical to the start of the transaction', (SELECT string_agg(position || ':' || status || ':' || (admin_user_id IS NOT NULL)::text, ',' ORDER BY position) FROM public.founder_positions) = (SELECT seats FROM t_fx), (SELECT seats FROM t_fx));
SELECT pg_temp.chk('F2 no administrator record was added, removed or (de)activated', (SELECT count(*) FROM public.admin_users) = (SELECT admins FROM t_fx) AND (SELECT count(*) FROM public.admin_users WHERE is_active) = (SELECT active FROM t_fx), 'admin_users unchanged');
SELECT 'RESULT|' || CASE WHEN ok THEN 'PASS' ELSE 'FAIL' END || '|' || name || '|' || detail FROM t_out ORDER BY ord;
SELECT 'SUMMARY|' || :'label' || '|pass=' || count(*) FILTER (WHERE ok) || '|fail=' || count(*) FILTER (WHERE NOT ok) FROM t_out;
