-- Stage 3.2a (Day 36): database-derived administrator identity, ADDITIVE LOCAL PILOT. NOT APPLIED to Chiuba-dev or production; the old staff functions are not touched.
--
-- WHAT IT ADDS
--  1. a unique index: at most ONE active admin_users row per Supabase user (active = is_active IS TRUE, the application's own test);
--  2. public.staff_actor(): the identity helper. It establishes WHO IS ACTING from the verified request context ONLY: PostgREST's request.jwt.claims (set by PostgREST after it verified the token's signature and
--     expiry) together with the actual database role, then finds the ONE active administrator row and its role. It accepts no argument. Any problem raises SQLSTATE 42501: fail closed. It is not executable by any API role.
--  3. a pilot pair that uses it, with NO actor / owner / founder / permission parameters:
--       public.staff_whoami()                                  (ordinary action: any active administrator; read-only; returns what the database itself derived)
--       public.staff_revoke_member(p_admin_user_id, p_reason)  (authority-sensitive: needs manage_admins read from the actor's CURRENT role, or a strict wildcard; ordinary targets only)
--     Pilot boundary: a target who holds a founder seat or a wildcard role is refused here (outcome pilot_unsupported_target); those stay on the legacy path until Stage 3.2b. Founder seats and wildcard permissions are never changed by this file.
--
-- WHAT IT DELIBERATELY DOES NOT DO: no change to revoke_staff_access / change_staff_role / update_role_permissions / accept_staff_invitation / active_owner_count, no grant or revoke on any existing object, no
-- concurrency design (Stage 3.3), no change to founder_positions, admin_roles or any data.
--
-- COMPATIBILITY QUESTION STILL OPEN (needs hosted proof, Stage 3.2 gate G-2): that the hosted PostgREST populates request.jwt.claims with sub/aal/exp/role exactly as the local PostgREST 12.2.3 does, and that a user token reaches the
-- database as role "authenticated" when the API key is the project's publishable key. The legacy auth.uid() is NOT used: the local stand-in returns NULL under PostgREST (Day 35, probe H12).
--
-- PRECONDITION: if ANY two active administrator rows share a user_id, this file REFUSES to run: it raises an exception naming the offending admin_users ids and changes nothing (no merging, no deactivation).
BEGIN;

DO $pre$
DECLARE bad uuid[];
BEGIN
  SELECT array_agg(au.id ORDER BY au.id) INTO bad
  FROM public.admin_users au
  WHERE au.is_active IS TRUE AND au.user_id IN (SELECT user_id FROM public.admin_users WHERE is_active IS TRUE GROUP BY user_id HAVING count(*) > 1);
  IF bad IS NOT NULL THEN
    RAISE EXCEPTION 'Refusing to create admin_users_one_active_per_user: % active administrator rows share a user_id. Offending admin_users ids: %. Nothing was changed.', cardinality(bad), bad USING ERRCODE = 'P0001';
  END IF;
END
$pre$;

CREATE UNIQUE INDEX admin_users_one_active_per_user ON public.admin_users (user_id) WHERE is_active IS TRUE;
COMMENT ON INDEX public.admin_users_one_active_per_user IS 'Stage 3.2a: one ACTIVE administrator row per Supabase user (is_active IS TRUE); inactive history rows are unrestricted. staff_actor() relies on it.';

-- ── the identity helper ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.staff_actor()
RETURNS TABLE (actor_admin_id uuid, actor_user_id uuid, actor_org_id uuid, actor_role_id uuid, actor_role_name text, actor_permissions jsonb, actor_is_wildcard boolean)
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $fn$
DECLARE c jsonb; v_sub uuid; v_n integer; v_admin public.admin_users%ROWTYPE; v_role public.admin_roles%ROWTYPE;
BEGIN
  -- 1. verified context: PostgREST sets request.jwt.claims only AFTER verifying the signature and expiry. Absent / unparsable / not an object => refuse.
  BEGIN c := NULLIF(current_setting('request.jwt.claims', true), '')::jsonb; EXCEPTION WHEN OTHERS THEN c := NULL; END;
  IF c IS NULL OR jsonb_typeof(c) <> 'object' THEN RAISE EXCEPTION 'staff identity not established' USING ERRCODE = '42501', DETAIL = 'no_verified_claims'; END IF;
  -- 2. the claimed role AND the real database role must both be "authenticated" (a contradictory pair, service_role, anon, postgres or no role at all, is refused)
  IF jsonb_typeof(c -> 'role') IS DISTINCT FROM 'string' OR (c ->> 'role') <> 'authenticated' OR COALESCE(current_setting('role', true), '') <> 'authenticated' THEN
    RAISE EXCEPTION 'staff identity not established' USING ERRCODE = '42501', DETAIL = 'wrong_role'; END IF;
  -- 3. subject: a string holding a canonical, non-nil UUID
  IF jsonb_typeof(c -> 'sub') IS DISTINCT FROM 'string' OR (c ->> 'sub') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' OR (c ->> 'sub') = '00000000-0000-0000-0000-000000000000' THEN
    RAISE EXCEPTION 'staff identity not established' USING ERRCODE = '42501', DETAIL = 'bad_subject'; END IF;
  v_sub := (c ->> 'sub')::uuid;
  -- 4. authentication assurance: exactly aal2 (second factor completed)
  IF jsonb_typeof(c -> 'aal') IS DISTINCT FROM 'string' OR (c ->> 'aal') <> 'aal2' THEN RAISE EXCEPTION 'staff identity not established' USING ERRCODE = '42501', DETAIL = 'aal2_required'; END IF;
  -- 5. defence in depth (PostgREST already checks expiry): a numeric exp in the future is required; anonymous sessions are refused
  IF NOT COALESCE(CASE WHEN jsonb_typeof(c -> 'exp') = 'number' THEN (c ->> 'exp')::numeric > extract(epoch FROM now()) END, false) THEN RAISE EXCEPTION 'staff identity not established' USING ERRCODE = '42501', DETAIL = 'expired_or_no_exp'; END IF;
  IF c -> 'is_anonymous' = 'true'::jsonb THEN RAISE EXCEPTION 'staff identity not established' USING ERRCODE = '42501', DETAIL = 'anonymous_session'; END IF;
  -- 6. exactly one ACTIVE administrator row for that user (the unique index makes more than one structurally impossible; this still fails closed if the index were ever dropped)
  SELECT count(*) INTO v_n FROM public.admin_users au WHERE au.user_id = v_sub AND au.is_active IS TRUE;
  IF v_n = 0 THEN RAISE EXCEPTION 'staff identity not established' USING ERRCODE = '42501', DETAIL = 'not_active_administrator'; END IF;
  IF v_n > 1 THEN RAISE EXCEPTION 'staff identity not established' USING ERRCODE = '42501', DETAIL = 'ambiguous_administrator'; END IF;
  SELECT * INTO v_admin FROM public.admin_users au WHERE au.user_id = v_sub AND au.is_active IS TRUE;
  -- 7. a usable role, read from CURRENT database state (never from the caller)
  IF v_admin.role_id IS NULL THEN RAISE EXCEPTION 'staff identity not established' USING ERRCODE = '42501', DETAIL = 'role_required'; END IF;
  SELECT * INTO v_role FROM public.admin_roles ro WHERE ro.id = v_admin.role_id;
  IF NOT FOUND OR v_role.permissions IS NULL OR jsonb_typeof(v_role.permissions) <> 'object' THEN RAISE EXCEPTION 'staff identity not established' USING ERRCODE = '42501', DETAIL = 'role_required'; END IF;
  RETURN QUERY SELECT v_admin.id, v_admin.user_id, v_admin.org_id, v_role.id, v_role.name, v_role.permissions, public.is_wildcard_permissions(v_role.permissions);
END
$fn$;
COMMENT ON FUNCTION public.staff_actor() IS 'Stage 3.2a internal helper. Establishes the acting administrator from verified request.jwt.claims + the real database role + current database rows. Takes no argument. Not executable by any API role.';

-- ── pilot function 1 (ordinary action): who does the database say I am? ─────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.staff_whoami()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $fn$
DECLARE a record;
BEGIN
  SELECT * INTO a FROM public.staff_actor();
  RETURN jsonb_build_object('admin_user_id', a.actor_admin_id, 'user_id', a.actor_user_id, 'role_id', a.actor_role_id, 'role_name', a.actor_role_name,
    'is_wildcard', a.actor_is_wildcard, 'permission_keys', COALESCE((SELECT jsonb_agg(k ORDER BY k) FROM jsonb_each(a.actor_permissions) e(k, v) WHERE v = 'true'::jsonb AND k NOT IN ('*', 'all')), '[]'::jsonb),
    'derived_from', 'verified_jwt_claims_and_database_rows');
END
$fn$;
COMMENT ON FUNCTION public.staff_whoami() IS 'Stage 3.2a pilot: returns the identity and authority the DATABASE derived for the caller. No parameters.';

-- ── pilot function 2 (authority-sensitive): revoke an ordinary administrator ──────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.staff_revoke_member(p_admin_user_id uuid, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $fn$
DECLARE a record; au public.admin_users%ROWTYPE; v_target_role public.admin_roles%ROWTYPE;
BEGIN
  SELECT * INTO a FROM public.staff_actor();                       -- identity: raises 42501 on any failure; nothing below runs without it
  IF NOT (a.actor_is_wildcard OR COALESCE(a.actor_permissions -> 'manage_admins' = 'true'::jsonb, false)) THEN   -- COALESCE: an absent key yields NULL, and IF NULL must mean refuse, never allow
    RAISE EXCEPTION 'staff action not permitted' USING ERRCODE = '42501', DETAIL = 'missing_permission'; END IF;
  IF p_reason IS NULL OR length(btrim(p_reason)) < 10 THEN RETURN jsonb_build_object('outcome', 'reason_required'); END IF;
  IF p_admin_user_id IS NULL THEN RETURN jsonb_build_object('outcome', 'not_found'); END IF;
  SELECT * INTO au FROM public.admin_users WHERE id = p_admin_user_id FOR UPDATE;
  IF NOT FOUND OR au.org_id IS DISTINCT FROM a.actor_org_id THEN RETURN jsonb_build_object('outcome', 'not_found'); END IF;
  IF au.user_id = a.actor_user_id THEN RETURN jsonb_build_object('outcome', 'self_revocation_forbidden'); END IF;   -- compared with the DERIVED actor, never a parameter
  IF au.is_active IS NOT TRUE THEN RETURN jsonb_build_object('outcome', 'already_revoked'); END IF;
  -- pilot boundary: founder seats and wildcard roles stay on the legacy path (Stage 3.2b)
  IF EXISTS (SELECT 1 FROM public.founder_positions fp WHERE fp.admin_user_id = au.id) THEN RETURN jsonb_build_object('outcome', 'pilot_unsupported_target', 'reason_code', 'founder_seat'); END IF;
  IF au.role_id IS NOT NULL THEN
    SELECT * INTO v_target_role FROM public.admin_roles WHERE id = au.role_id;
    IF FOUND AND public.is_wildcard_permissions(v_target_role.permissions) THEN RETURN jsonb_build_object('outcome', 'pilot_unsupported_target', 'reason_code', 'wildcard_role'); END IF;
  END IF;
  UPDATE public.admin_users SET is_active = false WHERE id = au.id AND is_active IS TRUE;
  INSERT INTO public.audit_logs (action, outcome, actor_type, actor_id, user_id, entity_type, entity_id, source, reason, before_state, after_state, metadata)
  VALUES ('staff_access_revoked', 'succeeded', 'staff', a.actor_user_id, au.user_id, 'admin_user', au.id, 'api', p_reason, jsonb_build_object('is_active', true, 'role_id', au.role_id), jsonb_build_object('is_active', false),
          jsonb_build_object('pilot', 'stage3_2a', 'identity', 'database_derived_verified_jwt', 'actor_admin_user_id', a.actor_admin_id));
  INSERT INTO public.admin_actions (org_id, actor_id, action_type, target_entity_type, target_entity_id, before_state, after_state, reason, metadata)
  VALUES (au.org_id, a.actor_user_id, 'revoke_admin', 'user', au.user_id, jsonb_build_object('is_active', true), jsonb_build_object('is_active', false), p_reason,
          jsonb_build_object('pilot', 'stage3_2a', 'identity', 'database_derived_verified_jwt', 'actor_admin_user_id', a.actor_admin_id));
  RETURN jsonb_build_object('outcome', 'revoked', 'user_id', au.user_id);
END
$fn$;
COMMENT ON FUNCTION public.staff_revoke_member(uuid, text) IS 'Stage 3.2a pilot: revokes an ORDINARY administrator. The actor is derived by staff_actor(); there is no actor, owner, founder or permission parameter.';

-- ── grants: nothing for PUBLIC / anon / service_role; the helper for nobody; the pilot pair for authenticated only (the functions refuse anyone who is not a verified active administrator) ──────────────────────────
REVOKE ALL ON FUNCTION public.staff_actor() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.staff_whoami() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.staff_revoke_member(uuid, text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.staff_whoami() TO authenticated;
GRANT EXECUTE ON FUNCTION public.staff_revoke_member(uuid, text) TO authenticated;

COMMIT;
