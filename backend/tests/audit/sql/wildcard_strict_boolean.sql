-- Day 29 Step 2: SQL proof of the canonical wildcard rule, for disposable V ONLY. Run by day29_run.sh inside BEGIN ... ROLLBACK; this file never commits and never touches an existing row.
-- psql variables:  phase = before | after   (after = the migration 20261121100000_wildcard_strict_boolean.sql has been loaded INSIDE the open transaction)
-- Output lines: "RESULT|<PASS|FAIL>|<name>|<detail>".
\set ON_ERROR_STOP on
CREATE TEMP TABLE t_out (ord bigserial, name text, ok boolean, detail text);
CREATE OR REPLACE FUNCTION pg_temp.chk(n text, cond boolean, d text) RETURNS void LANGUAGE plpgsql AS $$ BEGIN INSERT INTO t_out (name, ok, detail) VALUES (n, COALESCE(cond, false), d); END $$;
\if :is_after
-- ── A. the helper itself: every value for both keys ───────────────────────────────────────────────────────────────────────────────────────────────────
DO $$
DECLARE k text; v record;
BEGIN
  FOR k IN SELECT unnest(ARRAY['*','all']) LOOP
    FOR v IN SELECT * FROM (VALUES ('Boolean true','true',true),('Boolean false','false',false),('String "true"','"true"',false),('String "false"','"false"',false),('Number 1','1',false),('Number 0','0',false),
                                   ('null','null',false),('empty string','""',false),('array','[true]',false),('object','{"v": true}',false)) x(label, js, want) LOOP
      PERFORM pg_temp.chk('A helper ' || k || ' = ' || v.label, public.is_wildcard_permissions(jsonb_build_object(k, v.js::jsonb)) IS NOT DISTINCT FROM v.want, 'expected ' || v.want);
    END LOOP;
  END LOOP;
  PERFORM pg_temp.chk('A helper: missing key', public.is_wildcard_permissions('{"manage_support": true}') = false, 'no wildcard key');
  PERFORM pg_temp.chk('A helper: empty object', public.is_wildcard_permissions('{}') = false, '');
  PERFORM pg_temp.chk('A helper: SQL NULL', public.is_wildcard_permissions(NULL) = false, 'NULL is not a wildcard');
  PERFORM pg_temp.chk('A helper: non-object shapes', NOT public.is_wildcard_permissions('[]') AND NOT public.is_wildcard_permissions('true') AND NOT public.is_wildcard_permissions('"*"') AND NOT public.is_wildcard_permissions('["*"]') AND NOT public.is_wildcard_permissions('[{"*": true}]'), 'array/scalar inputs');
  PERFORM pg_temp.chk('A helper: both keys present, one valid', public.is_wildcard_permissions('{"*": false, "all": true}') AND public.is_wildcard_permissions('{"*": true, "all": "false"}'), 'either key at Boolean true grants');
  PERFORM pg_temp.chk('A helper: explicit permission true does not make a wildcard', NOT public.is_wildcard_permissions('{"manage_admins": true, "view_audit_health": true}'), 'explicit only');
  PERFORM pg_temp.chk('A helper: explicit-only protected keys are not wildcard', NOT public.is_wildcard_permissions('{"operating_funds_founder": true, "operating_funds_controller": true}'), 'protected keys carry no wildcard');
END $$;
\endif

-- ── fixtures (all inside the rolled-back transaction) ─────────────────────────────────────────────────────────────────────────────────────────────────
CREATE TEMP TABLE t_fx (org uuid, base_count int, seats_before text, roles_before bigint, admins_before bigint);
INSERT INTO t_fx SELECT (SELECT org_id FROM public.admin_roles LIMIT 1), public.active_owner_count(),
  (SELECT string_agg(position || ':' || status || ':' || (admin_user_id IS NOT NULL)::text, ',' ORDER BY position) FROM public.founder_positions),
  (SELECT count(*) FROM public.admin_roles), (SELECT count(*) FROM public.admin_users);
SELECT pg_temp.chk('0 fixture: V starts with no active owners (so counts below are exact)', (SELECT base_count FROM t_fx) = 0, 'base owner count = ' || (SELECT base_count FROM t_fx));

CREATE OR REPLACE FUNCTION pg_temp.mkrole(n text, p jsonb) RETURNS uuid LANGUAGE sql AS $$ INSERT INTO public.admin_roles (org_id, name, permissions) VALUES ((SELECT org FROM t_fx), 'ZZ_TEST d29 ' || n, p) RETURNING id $$;
CREATE OR REPLACE FUNCTION pg_temp.mkadmin(r uuid, active boolean) RETURNS uuid LANGUAGE sql AS $$ INSERT INTO public.admin_users (org_id, user_id, role_id, is_active) VALUES ((SELECT org FROM t_fx), gen_random_uuid(), r, active) RETURNING id $$;

-- ── C. active_owner_count: malformed wildcard values never count, valid ones do, inactive ones do not ──────────────────────────────────────────────────
DO $$
DECLARE k text; v record; n int; m1 uuid; i int := 0;
BEGIN
  -- every malformed value, both keys, ACTIVE administrators (20 malformed holders in total)
  FOR k IN SELECT unnest(ARRAY['*','all']) LOOP
    FOR v IN SELECT * FROM (VALUES ('false','false'),('strtrue','"true"'),('strfalse','"false"'),('one','1'),('zero','0'),('null','null'),('empty','""'),('arr','[true]'),('obj','{"v": true}')) x(l, js) LOOP
      i := i + 1; PERFORM pg_temp.mkadmin(pg_temp.mkrole('mal ' || k || ' ' || v.l, jsonb_build_object(k, v.js::jsonb)), true);
    END LOOP;
  END LOOP;
  n := public.active_owner_count();
  PERFORM pg_temp.chk('C1 ' || i || ' active holders of malformed wildcard values add nothing to the owner count', n = 0, 'owner count = ' || n || ' (strict rule: 0; the key-existence rule counted ' || i || ')');
  -- an inactive valid wildcard holder
  PERFORM pg_temp.mkadmin(pg_temp.mkrole('valid inactive', '{"*": true}'), false);
  n := public.active_owner_count(); PERFORM pg_temp.chk('C2 an INACTIVE valid wildcard administrator is not counted', n = 0, 'owner count = ' || n);
  -- an active administrator with only explicit permissions
  PERFORM pg_temp.mkadmin(pg_temp.mkrole('explicit only', '{"manage_admins": true, "manage_system": true}'), true);
  n := public.active_owner_count(); PERFORM pg_temp.chk('C3 explicit permissions do not make an owner', n = 0, 'owner count = ' || n);
  -- valid wildcard holders are counted
  PERFORM pg_temp.mkadmin(pg_temp.mkrole('valid star', '{"*": true}'), true);
  n := public.active_owner_count(); PERFORM pg_temp.chk('C4 one active valid "*": true administrator is counted (with the 18 malformed ones around)', n = 1, 'owner count = ' || n);
  PERFORM pg_temp.mkadmin(pg_temp.mkrole('valid all', '{"all": true}'), true);
  n := public.active_owner_count(); PERFORM pg_temp.chk('C5 the "all" alias at Boolean true is counted too', n = 2, 'owner count = ' || n);
  PERFORM pg_temp.mkadmin(pg_temp.mkrole('valid with malformed twin', '{"*": true, "all": "false"}'), true);
  n := public.active_owner_count(); PERFORM pg_temp.chk('C6 a role with one valid and one malformed key is counted once', n = 3, 'owner count = ' || n);
END $$;

-- ── D. the staff functions use the same rule (identity / actor-trust behaviour is NOT under test here, only what counts as an owner) ──────────────────────
UPDATE public.admin_users SET is_active = false WHERE role_id IN (SELECT id FROM public.admin_roles WHERE name LIKE 'ZZ_TEST d29 %');   -- clean slate inside the transaction
DO $$
DECLARE actor uuid := gen_random_uuid(); r jsonb; n int; m uuid; o uuid; o2 uuid; ord_role uuid; star_role uuid; all_role uuid; mal_role uuid; mal2_role uuid;
BEGIN
  n := public.active_owner_count(); PERFORM pg_temp.chk('D0 clean slate: no active owners', n = 0, 'count = ' || n);
  ord_role := pg_temp.mkrole('D ordinary', '{"manage_support": true}'); star_role := pg_temp.mkrole('D star', '{"*": true}'); all_role := pg_temp.mkrole('D all', '{"all": true}');
  mal_role := pg_temp.mkrole('D malformed', '{"*": "false"}'); mal2_role := pg_temp.mkrole('D malformed2', '{"all": false, "manage_support": true}');

  -- revoke_staff_access
  m := pg_temp.mkadmin(mal_role, true);
  r := public.revoke_staff_access(m, actor, 'day29 malformed holder revocation');
  PERFORM pg_temp.chk('D1 revoke: the only holder of a MALFORMED wildcard role is not "the last owner" and can be revoked', r->>'outcome' = 'revoked', 'outcome = ' || (r->>'outcome') || ' (key-existence rule: last_owner)');
  o := pg_temp.mkadmin(star_role, true); m := pg_temp.mkadmin(mal_role, true);
  r := public.revoke_staff_access(o, actor, 'day29 sole valid owner revoke');
  PERFORM pg_temp.chk('D2 revoke: the sole VALID owner is still protected (malformed holders do not count as a second owner)', r->>'outcome' = 'last_owner' AND (SELECT is_active FROM public.admin_users WHERE id = o), 'outcome = ' || (r->>'outcome'));
  o2 := pg_temp.mkadmin(all_role, true);
  r := public.revoke_staff_access(o2, actor, 'day29 second valid owner revoke');
  PERFORM pg_temp.chk('D3 revoke: with two valid owners one can be revoked', r->>'outcome' = 'revoked', 'outcome = ' || (r->>'outcome'));
  UPDATE public.admin_users SET is_active = false WHERE id IN (o, m);   -- reset

  -- change_staff_role (non-owner actor: p_actor_is_owner = false)
  m := pg_temp.mkadmin(mal_role, true);
  r := public.change_staff_role(m, ord_role, actor, 'day29 move malformed holder', false);
  PERFORM pg_temp.chk('D4 change role: a non-owner may move someone OUT of a malformed wildcard role (it was never an owner role)', r->>'outcome' = 'changed', 'outcome = ' || (r->>'outcome') || ' (key-existence rule: owner_only)');
  r := public.change_staff_role(m, star_role, actor, 'day29 grant valid star', false);
  PERFORM pg_temp.chk('D5 change role: a non-owner still cannot move someone INTO a valid "*": true role', r->>'outcome' = 'owner_only', 'outcome = ' || (r->>'outcome'));
  r := public.change_staff_role(m, all_role, actor, 'day29 grant valid all', false);
  PERFORM pg_temp.chk('D6 change role: a non-owner still cannot move someone INTO a valid "all": true role', r->>'outcome' = 'owner_only', 'outcome = ' || (r->>'outcome'));
  r := public.change_staff_role(m, mal2_role, actor, 'day29 move into malformed', false);
  PERFORM pg_temp.chk('D7 change role: moving someone into a malformed (inert) role confers no owner authority and needs no owner', r->>'outcome' = 'changed', 'outcome = ' || (r->>'outcome'));
  o := pg_temp.mkadmin(star_role, true);
  r := public.change_staff_role(o, ord_role, actor, 'day29 demote valid owner by non-owner', false);
  PERFORM pg_temp.chk('D8 change role: a non-owner still cannot demote a valid owner', r->>'outcome' = 'owner_only', 'outcome = ' || (r->>'outcome'));
  r := public.change_staff_role(o, ord_role, actor, 'day29 demote the sole valid owner', true);
  PERFORM pg_temp.chk('D9 change role: the sole VALID owner cannot be demoted even by an owner (malformed holders do not count)', r->>'outcome' = 'last_owner' AND (SELECT role_id FROM public.admin_users WHERE id = o) = star_role, 'outcome = ' || (r->>'outcome'));
  o2 := pg_temp.mkadmin(all_role, true);
  r := public.change_staff_role(o, ord_role, actor, 'day29 demote one of two owners', true);
  PERFORM pg_temp.chk('D10 change role: with two valid owners an owner may demote one', r->>'outcome' = 'changed', 'outcome = ' || (r->>'outcome'));
  UPDATE public.admin_users SET is_active = false WHERE id IN (o, o2, m);

  -- update_role_permissions
  r := public.update_role_permissions(ord_role, '{"*": true}', actor, 'day29 non-owner grants star', false, '{"manage_support": true}');
  PERFORM pg_temp.chk('D11 edit permissions: a non-owner still cannot write "*": true', r->>'outcome' = 'owner_only', 'outcome = ' || (r->>'outcome'));
  r := public.update_role_permissions(ord_role, '{"all": true}', actor, 'day29 non-owner grants all', false, '{"manage_support": true}');
  PERFORM pg_temp.chk('D12 edit permissions: a non-owner still cannot write "all": true', r->>'outcome' = 'owner_only', 'outcome = ' || (r->>'outcome'));
  r := public.update_role_permissions(star_role, '{"manage_support": true}', actor, 'day29 non-owner edits valid star role', false, '{"manage_support": true}');
  PERFORM pg_temp.chk('D13 edit permissions: a non-owner still cannot edit a valid wildcard role', r->>'outcome' = 'owner_only' AND (SELECT permissions FROM public.admin_roles WHERE id = star_role) = '{"*": true}', 'outcome = ' || (r->>'outcome'));
  r := public.update_role_permissions(mal_role, '{"manage_support": true}', actor, 'day29 non-owner edits malformed role', false, '{"manage_support": true}');
  PERFORM pg_temp.chk('D14 edit permissions: a malformed wildcard role is an ordinary role, a non-owner may edit it', r->>'outcome' = 'updated', 'outcome = ' || (r->>'outcome') || ' (key-existence rule: owner_only)');
  r := public.update_role_permissions(ord_role, '{"manage_support": true, "manage_system": true}', actor, 'day29 grant unheld permission', false, '{"manage_support": true}');
  PERFORM pg_temp.chk('D15 edit permissions: least-privilege (cannot grant an unheld permission) is unchanged', r->>'outcome' = 'cannot_grant_unheld_permission', 'outcome = ' || (r->>'outcome'));
  r := public.update_role_permissions(ord_role, '{"manage_support": true}', actor, 'day29 grant held permission', false, '{"manage_support": true}');
  PERFORM pg_temp.chk('D16 edit permissions: granting a held explicit permission still works', r->>'outcome' = 'updated', 'outcome = ' || (r->>'outcome'));
  r := public.update_role_permissions(ord_role, '{"*": "false"}', actor, 'day29 non-owner writes inert value', false, '{"manage_support": true}');
  PERFORM pg_temp.chk('D17 [OBSERVATION] edit permissions: a non-owner may now store an INERT {"*": "false"}; it confers nothing in TypeScript or SQL', r->>'outcome' = 'updated' AND public.active_owner_count() = 0, 'outcome = ' || (r->>'outcome') || '; recorded as a follow-up (reject non-Boolean wildcard values at write time), not changed here');
  PERFORM pg_temp.chk('D18 the valid wildcard roles are unchanged by everything above', (SELECT permissions FROM public.admin_roles WHERE id = star_role) = '{"*": true}' AND (SELECT permissions FROM public.admin_roles WHERE id = all_role) = '{"all": true}', 'star/all roles intact');
END $$;

-- ── F. founder seats are untouched and nothing is inferred from a wildcard ─────────────────────────────────────────────────────────────────────────────
SELECT pg_temp.chk('F1 founder seats identical to the start of the transaction (no seat assigned, modified or inferred)',
  (SELECT string_agg(position || ':' || status || ':' || (admin_user_id IS NOT NULL)::text, ',' ORDER BY position) FROM public.founder_positions) = (SELECT seats_before FROM t_fx),
  (SELECT seats_before FROM t_fx));
SELECT pg_temp.chk('F2 valid wildcard holders exist but no seat is assigned', EXISTS (SELECT 1 FROM public.admin_users au JOIN public.admin_roles r ON r.id = au.role_id WHERE r.name LIKE 'ZZ_TEST d29 %' AND r.permissions @> '{"*": true}') AND NOT EXISTS (SELECT 1 FROM public.founder_positions WHERE status <> 'unassigned'), 'wildcard is not founder identity');

SELECT 'RESULT|' || CASE WHEN ok THEN 'PASS' ELSE 'FAIL' END || '|' || name || '|' || detail FROM t_out ORDER BY ord;
SELECT 'SUMMARY|phase=' || :'phase' || '|pass=' || count(*) FILTER (WHERE ok) || '|fail=' || count(*) FILTER (WHERE NOT ok) FROM t_out;
