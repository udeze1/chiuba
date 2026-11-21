-- Day 45 ROLLBACK of 20261123090000_founder_authority_protection.sql. Restores the four legacy staff functions to their exact pre-change bodies (the Day 32 strict-wildcard forms, captured from the disposable baseline
-- database before the change) and removes every object the migration added. Local/disposable use. NEVER run against a hosted database without a separate approval.
BEGIN;
DROP TRIGGER IF EXISTS guard_founder_positions ON public.founder_positions;
DROP TRIGGER IF EXISTS guard_founder_admin_users ON public.admin_users;
DROP TRIGGER IF EXISTS guard_founder_admin_roles ON public.admin_roles;
ALTER TABLE public.staff_invitations DROP CONSTRAINT IF EXISTS staff_invitations_expiry_window;
ALTER TABLE public.founder_positions DROP CONSTRAINT IF EXISTS founder_positions_admin_user_fk;
DROP INDEX IF EXISTS public.founder_positions_one_seat_per_admin;
DROP INDEX IF EXISTS public.admin_roles_one_founder_owner_per_org;
DROP FUNCTION IF EXISTS public.bootstrap_founder_invitation(text, text, text, text);
DROP FUNCTION IF EXISTS public.staff_accept_invitation(text);
DROP FUNCTION IF EXISTS public.staff_invitee();
CREATE OR REPLACE FUNCTION public.accept_staff_invitation(p_token_hash text, p_user_id uuid, p_email text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE inv public.staff_invitations%ROWTYPE; adm uuid; org uuid;
BEGIN
  SELECT * INTO inv FROM public.staff_invitations WHERE token_hash = p_token_hash FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('outcome', 'invalid'); END IF;
  IF inv.status = 'accepted' THEN RETURN jsonb_build_object('outcome', 'already_used'); END IF;
  IF inv.status = 'revoked' THEN RETURN jsonb_build_object('outcome', 'revoked'); END IF;
  IF inv.status = 'expired' OR inv.expires_at < now() THEN UPDATE public.staff_invitations SET status = 'expired' WHERE id = inv.id AND status = 'pending'; RETURN jsonb_build_object('outcome', 'expired'); END IF;
  IF lower(btrim(p_email)) IS DISTINCT FROM lower(btrim(inv.invited_email)) THEN RETURN jsonb_build_object('outcome', 'email_mismatch'); END IF;
  -- staff identity is separate from customer identity: a person with a wallet or a customer profile cannot be activated as staff with that account
  IF EXISTS (SELECT 1 FROM public.accounts WHERE owner_id = p_user_id AND owner_type = 'user') OR EXISTS (SELECT 1 FROM public.profiles WHERE user_id = p_user_id) THEN RETURN jsonb_build_object('outcome', 'customer_identity'); END IF;
  IF inv.position IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.founder_positions WHERE position = inv.position AND status IN ('unassigned', 'vacated') FOR UPDATE) THEN RETURN jsonb_build_object('outcome', 'position_taken'); END IF;
  SELECT org_id INTO org FROM public.admin_roles WHERE id = inv.role_id;
  SELECT id INTO adm FROM public.admin_users WHERE user_id = p_user_id ORDER BY created_at DESC LIMIT 1;
  IF adm IS NULL THEN INSERT INTO public.admin_users (org_id, user_id, role_id, is_active) VALUES (org, p_user_id, inv.role_id, true) RETURNING id INTO adm;
  ELSE UPDATE public.admin_users SET role_id = inv.role_id, is_active = true WHERE id = adm; END IF;
  IF inv.position IS NOT NULL THEN UPDATE public.founder_positions SET admin_user_id = adm, status = 'assigned', assigned_at = now(), assigned_by = inv.invited_by WHERE position = inv.position; END IF;
  UPDATE public.staff_invitations SET status = 'accepted', accepted_by = p_user_id, accepted_at = now() WHERE id = inv.id;
  INSERT INTO public.audit_logs (action, outcome, actor_type, actor_id, user_id, entity_type, entity_id, source, reason, after_state)
  VALUES ('staff_invitation_accepted', 'succeeded', 'staff', p_user_id, p_user_id, 'admin_user', adm, 'api', 'invitation redeemed by the invitee', jsonb_build_object('role_id', inv.role_id, 'position', inv.position, 'invited_by', inv.invited_by));
  INSERT INTO public.admin_actions (org_id, actor_id, action_type, target_entity_type, target_entity_id, after_state, reason)
  VALUES (org, p_user_id, 'accept_staff_invitation', 'admin_user', adm, jsonb_build_object('role_id', inv.role_id, 'is_active', true, 'position', inv.position), 'invited by ' || inv.invited_by::text);
  RETURN jsonb_build_object('outcome', 'accepted', 'admin_user_id', adm, 'role_id', inv.role_id, 'position', inv.position);
END;
$function$
;
CREATE OR REPLACE FUNCTION public.revoke_staff_access(p_admin_user_id uuid, p_actor uuid, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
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
$function$
;
CREATE OR REPLACE FUNCTION public.change_staff_role(p_admin_user_id uuid, p_role_id uuid, p_actor uuid, p_reason text, p_actor_is_owner boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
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
$function$
;
CREATE OR REPLACE FUNCTION public.update_role_permissions(p_role_id uuid, p_permissions jsonb, p_actor uuid, p_reason text, p_actor_is_owner boolean, p_actor_permissions jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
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
$function$
;
DROP FUNCTION IF EXISTS public.staff_accept_core(text, uuid, text);
DROP FUNCTION IF EXISTS public.guard_founder_positions();
DROP FUNCTION IF EXISTS public.guard_founder_admin_users();
DROP FUNCTION IF EXISTS public.guard_founder_admin_roles();
DROP FUNCTION IF EXISTS public.staff_actor_state(uuid);
DROP FUNCTION IF EXISTS public.founder_role_ok(uuid);
DROP FUNCTION IF EXISTS public.staff_bootstrap_actor_id();
COMMIT;
