-- Day 29 (Step 2): ONE wildcard rule across TypeScript and PostgreSQL.
-- Rule: a permission set is a wildcard ONLY when its "*" key (or its "all" alias) holds the JSON Boolean true. "true", "false", 1, 0, null, "", arrays, objects and a missing key grant nothing.
-- Before: the four functions below tested key EXISTENCE (permissions ? '*'), so a role holding {"*": false} or {"*": "false"} was counted as an owner. The TypeScript twin is lib/security.ts grantsWildcard().
-- ADDITIVE. Replaces function BODIES only (CREATE OR REPLACE keeps owner, grants and pinned search_path; each is restated here anyway). Adds one helper function. No table, data, founder seat or role is touched;
-- accept_staff_invitation has no wildcard logic and is not touched; actor-trust parameters, outcomes and concurrency behaviour of every function are unchanged. Founder identity is NOT wildcard: nothing here reads or writes founder_positions.
-- NOT APPLIED to any database by this change. Rollback: 20261121100000_wildcard_strict_boolean.down.sql (refuses to run without an explicit acknowledgement, because it restores the weaker rule).
BEGIN;

CREATE OR REPLACE FUNCTION public.is_wildcard_permissions(p jsonb) RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public AS $$
  SELECT COALESCE(jsonb_typeof(p) = 'object' AND (p -> '*' = 'true'::jsonb OR p -> 'all' = 'true'::jsonb), false);
$$;
REVOKE ALL ON FUNCTION public.is_wildcard_permissions(jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.is_wildcard_permissions(jsonb) TO service_role;

CREATE OR REPLACE FUNCTION public.active_owner_count() RETURNS integer LANGUAGE sql STABLE SET search_path = pg_catalog, public AS $$
  SELECT count(*)::integer FROM public.admin_users au JOIN public.admin_roles r ON r.id = au.role_id WHERE au.is_active AND public.is_wildcard_permissions(r.permissions);
$$;

-- ── revoke ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.revoke_staff_access(p_admin_user_id uuid, p_actor uuid, p_reason text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE au public.admin_users%ROWTYPE; is_owner boolean;
BEGIN
  IF p_reason IS NULL OR length(btrim(p_reason)) < 10 THEN RETURN jsonb_build_object('outcome', 'reason_required'); END IF;
  SELECT * INTO au FROM public.admin_users WHERE id = p_admin_user_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('outcome', 'not_found'); END IF;
  IF au.user_id = p_actor THEN RETURN jsonb_build_object('outcome', 'self_revocation_forbidden'); END IF;
  IF NOT au.is_active THEN RETURN jsonb_build_object('outcome', 'already_revoked'); END IF;
  SELECT public.is_wildcard_permissions(r.permissions) INTO is_owner FROM public.admin_roles r WHERE r.id = au.role_id;
  IF is_owner AND public.active_owner_count() <= 1 THEN RETURN jsonb_build_object('outcome', 'last_owner'); END IF;
  UPDATE public.admin_users SET is_active = false WHERE id = au.id;
  UPDATE public.founder_positions SET admin_user_id = NULL, status = 'vacated' WHERE admin_user_id = au.id;
  INSERT INTO public.audit_logs (action, outcome, actor_type, actor_id, user_id, entity_type, entity_id, source, reason, before_state, after_state)
  VALUES ('staff_access_revoked', 'succeeded', 'staff', p_actor, au.user_id, 'admin_user', au.id, 'api', p_reason, jsonb_build_object('is_active', true, 'role_id', au.role_id), jsonb_build_object('is_active', false));
  INSERT INTO public.admin_actions (org_id, actor_id, action_type, target_entity_type, target_entity_id, before_state, after_state, reason)
  VALUES (au.org_id, p_actor, 'revoke_admin', 'user', au.user_id, jsonb_build_object('is_active', true), jsonb_build_object('is_active', false), p_reason);
  RETURN jsonb_build_object('outcome', 'revoked', 'user_id', au.user_id);
END;
$$;

-- ── change a member's role ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.change_staff_role(p_admin_user_id uuid, p_role_id uuid, p_actor uuid, p_reason text, p_actor_is_owner boolean)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE au public.admin_users%ROWTYPE; newr public.admin_roles%ROWTYPE; oldr public.admin_roles%ROWTYPE;
BEGIN
  IF p_reason IS NULL OR length(btrim(p_reason)) < 10 THEN RETURN jsonb_build_object('outcome', 'reason_required'); END IF;
  SELECT * INTO au FROM public.admin_users WHERE id = p_admin_user_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('outcome', 'not_found'); END IF;
  SELECT * INTO newr FROM public.admin_roles WHERE id = p_role_id; IF NOT FOUND THEN RETURN jsonb_build_object('outcome', 'role_not_found'); END IF;
  SELECT * INTO oldr FROM public.admin_roles WHERE id = au.role_id;
  IF au.user_id = p_actor THEN RETURN jsonb_build_object('outcome', 'self_change_forbidden'); END IF;
  IF (public.is_wildcard_permissions(newr.permissions) OR public.is_wildcard_permissions(oldr.permissions)) AND NOT p_actor_is_owner THEN RETURN jsonb_build_object('outcome', 'owner_only'); END IF;
  IF public.is_wildcard_permissions(oldr.permissions) AND au.is_active AND NOT public.is_wildcard_permissions(newr.permissions) AND public.active_owner_count() <= 1 THEN RETURN jsonb_build_object('outcome', 'last_owner'); END IF;
  UPDATE public.admin_users SET role_id = p_role_id WHERE id = au.id;
  INSERT INTO public.audit_logs (action, outcome, actor_type, actor_id, user_id, entity_type, entity_id, source, reason, before_state, after_state)
  VALUES ('staff_role_changed', 'succeeded', 'staff', p_actor, au.user_id, 'admin_user', au.id, 'api', p_reason, jsonb_build_object('role', oldr.name, 'permissions', oldr.permissions), jsonb_build_object('role', newr.name, 'permissions', newr.permissions));
  INSERT INTO public.admin_actions (org_id, actor_id, action_type, target_entity_type, target_entity_id, before_state, after_state, reason)
  VALUES (au.org_id, p_actor, 'change_admin_role', 'user', au.user_id, jsonb_build_object('role_id', oldr.id, 'role', oldr.name), jsonb_build_object('role_id', newr.id, 'role', newr.name), p_reason);
  RETURN jsonb_build_object('outcome', 'changed');
END;
$$;

-- ── edit a role's permissions ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.update_role_permissions(p_role_id uuid, p_permissions jsonb, p_actor uuid, p_reason text, p_actor_is_owner boolean, p_actor_permissions jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE r public.admin_roles%ROWTYPE; k text;
BEGIN
  IF p_reason IS NULL OR length(btrim(p_reason)) < 10 THEN RETURN jsonb_build_object('outcome', 'reason_required'); END IF;
  IF jsonb_typeof(p_permissions) <> 'object' THEN RETURN jsonb_build_object('outcome', 'invalid_permissions'); END IF;
  SELECT * INTO r FROM public.admin_roles WHERE id = p_role_id FOR UPDATE; IF NOT FOUND THEN RETURN jsonb_build_object('outcome', 'role_not_found'); END IF;
  IF (public.is_wildcard_permissions(r.permissions) OR public.is_wildcard_permissions(p_permissions)) AND NOT p_actor_is_owner THEN RETURN jsonb_build_object('outcome', 'owner_only'); END IF;
  -- least privilege: nobody can hand out a permission they do not hold themselves (the owner wildcard may grant anything)
  IF NOT p_actor_is_owner THEN
    FOR k IN SELECT key FROM jsonb_each(p_permissions) WHERE value = 'true'::jsonb LOOP
      IF NOT COALESCE((p_actor_permissions->>k)::boolean, false) THEN RETURN jsonb_build_object('outcome', 'cannot_grant_unheld_permission', 'permission', k); END IF;
    END LOOP;
  END IF;
  UPDATE public.admin_roles SET permissions = p_permissions WHERE id = r.id;
  INSERT INTO public.audit_logs (action, outcome, actor_type, actor_id, entity_type, entity_id, source, reason, before_state, after_state)
  VALUES ('role_permissions_changed', 'succeeded', 'staff', p_actor, 'admin_role', r.id, 'api', p_reason, jsonb_build_object('role', r.name, 'permissions', r.permissions), jsonb_build_object('role', r.name, 'permissions', p_permissions));
  INSERT INTO public.admin_actions (org_id, actor_id, action_type, target_entity_type, target_entity_id, before_state, after_state, reason)
  VALUES (r.org_id, p_actor, 'update_role_permissions', 'admin_role', r.id, jsonb_build_object('permissions', r.permissions), jsonb_build_object('permissions', p_permissions), p_reason);
  RETURN jsonb_build_object('outcome', 'updated');
END;
$$;

COMMIT;
