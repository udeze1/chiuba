-- Rollback of 20261121100000_wildcard_strict_boolean.sql. NOT APPLIED anywhere by Day 29.
-- WARNING: this restores the WEAKER pre-Day-29 behaviour, where the mere presence of a "*" or "all" key (even {"*": false}) makes a role count as an owner. Consequences if it is ever needed:
--   * active_owner_count() can again be inflated by malformed roles, so the last REAL owner could be revoked or demoted while a malformed role holder is still "counted";
--   * the TypeScript side (lib/security.ts grantsWildcard) is NOT reverted by this file; the two layers would disagree again until the code is reverted too.
-- Because of that it is refused unless the operator states, in the same session, that they understand: run it with  PGOPTIONS="-c chiuba.acknowledge_weaker_wildcard_rollback=yes"  (or SET it first). Without it, it changes nothing.
-- The function bodies below are the originals from 20261110120000_staff_administration.sql, byte for byte. Owner, grants and search_path are unchanged by CREATE OR REPLACE.
BEGIN;
DO $ack$ BEGIN
  IF COALESCE(current_setting('chiuba.acknowledge_weaker_wildcard_rollback', true), '') <> 'yes' THEN
    RAISE EXCEPTION 'Refusing to restore the weaker wildcard rule without chiuba.acknowledge_weaker_wildcard_rollback=yes (see the header of this file).' USING ERRCODE = 'P0001';
  END IF;
  RAISE WARNING 'Restoring the weaker key-existence wildcard rule: malformed {"*": <non-true>} roles will again count as owners.';
END $ack$;

CREATE OR REPLACE FUNCTION public.active_owner_count() RETURNS integer LANGUAGE sql STABLE SET search_path = pg_catalog, public AS $$
  SELECT count(*)::integer FROM public.admin_users au JOIN public.admin_roles r ON r.id = au.role_id WHERE au.is_active AND (r.permissions ? '*' OR r.permissions ? 'all');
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
  SELECT (r.permissions ? '*' OR r.permissions ? 'all') INTO is_owner FROM public.admin_roles r WHERE r.id = au.role_id;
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
  IF (newr.permissions ? '*' OR newr.permissions ? 'all' OR oldr.permissions ? '*' OR oldr.permissions ? 'all') AND NOT p_actor_is_owner THEN RETURN jsonb_build_object('outcome', 'owner_only'); END IF;
  IF (oldr.permissions ? '*' OR oldr.permissions ? 'all') AND au.is_active AND NOT (newr.permissions ? '*' OR newr.permissions ? 'all') AND public.active_owner_count() <= 1 THEN RETURN jsonb_build_object('outcome', 'last_owner'); END IF;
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
  IF (r.permissions ? '*' OR r.permissions ? 'all' OR p_permissions ? '*' OR p_permissions ? 'all') AND NOT p_actor_is_owner THEN RETURN jsonb_build_object('outcome', 'owner_only'); END IF;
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

DROP FUNCTION IF EXISTS public.is_wildcard_permissions(jsonb);
COMMIT;
