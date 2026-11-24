-- Day 58: FOUNDER AUTHORITY PROTECTION, CORRECTION "45d". PROPOSED. NOT APPLIED anywhere hosted (local disposable databases only). Requires Day 45 (20261123090000), 45b (20261123100000) and 45c (20261123110000), in that order. It does not edit them.
--
-- DECISIONS IMPLEMENTED (engineering decisions, not options):
--  1. Unrestricted ("wildcard") authority is never granted through the application credential. service_role (and every API role) cannot create, edit, delete or assign a wildcard role, move an administrator onto one,
--     re-activate a wildcard holder, or invite someone to one. Wildcard grants are a DATABASE-OWNER action (a direct owner session; the same break-glass actor as for the founder seat). The founder_owner role stays under Day 45/45c.
--     The test: the statement is an API request if current_user OR the session role setting (SET ROLE, as PostgREST does for every request) is one of anon / authenticated / service_role / authenticator. A statement reached through an API request, even inside a SECURITY DEFINER function owned by the owner, therefore is NOT an owner session; a direct owner session (SQL editor, psql, migration) is.
--     Reducing authority stays possible (a wildcard role can be reduced; a wildcard holder can be revoked or demoted by a verified wildcard administrator).
--  2. Staff administration is performed by narrowly scoped, audited, SECURITY DEFINER functions that derive the acting administrator from the VERIFIED JWT (staff_actor(): verified claims, real database role, aal2, active administrator
--     row, permissions read from the database). They take NO actor, owner or permission parameter. New functions (authenticated only): staff_create_invitation, staff_revoke_invitation, staff_revoke_admin, staff_change_member_role,
--     staff_update_role_permissions. None can grant wildcard or founder authority; none accepts a seat position. Each writes its audit_logs and admin_actions rows in the same transaction.
--  3. Because those replace the parameter-trusting paths, service_role loses: INSERT/UPDATE/DELETE on staff_invitations (the invitation functions are the only writers), and EXECUTE on the four legacy parameter-trusting functions
--     (accept_staff_invitation(text,uuid,text), revoke_staff_access, change_staff_role, update_role_permissions). The legacy functions are NOT dropped or edited (the rollback re-grants them).
--  4. Audit authenticity for security-sensitive events: BEFORE INSERT triggers on audit_logs and admin_actions refuse, for API roles, the reserved security events (staff bootstrap / invitation created, accepted, revoked / access revoked /
--     role changed / permissions changed) and any row carrying the database-derived identity marker or the database_owner source. Those rows can then only come from the SECURITY DEFINER functions. APPEND-ONLY TRIGGERS ALONE DO NOT PROVE
--     AUTHENTICITY; this narrows the forgeable set, it does not make every audit row trustworthy: events outside the reserved list remain the backend's own attestation.
--
--  5. Audit availability: TRUNCATE, TRIGGER and REFERENCES are removed from service_role on admin_actions (reproduced: with TRIGGER it could attach a blocking trigger function and make every admin-action audit write fail). audit_logs already grants INSERT and SELECT only.
--
-- NOT CHANGED (documented): MAINTAIN / LOCK TABLE (REST cannot issue LOCK; needs a SQL connection); the Auth admin API of the service key (outside the database); the database owner / platform administrator.
-- ROLLBACK: supabase/proposed/20261123120000_founder_authority_wildcard_and_audit_controls.down.sql
BEGIN;

DO $pre$
BEGIN
  IF to_regprocedure('public.guard_founder_api_staff_invitations()') IS NULL THEN RAISE EXCEPTION 'Refusing: 45c (20261123110000_founder_authority_api_write_guards) must be applied first.' USING ERRCODE = 'P0001'; END IF;
  IF to_regprocedure('public.staff_actor()') IS NULL OR to_regprocedure('public.staff_actor_state(uuid)') IS NULL THEN RAISE EXCEPTION 'Refusing: the Day 36 pilot and Day 45 must be applied first.' USING ERRCODE = 'P0001'; END IF;
END
$pre$;

-- ── A. wildcard authority is a database-owner action ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.guard_wildcard_admin_roles() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, public AS $$
BEGIN
  IF current_user IN ('anon', 'authenticated', 'service_role', 'authenticator') OR COALESCE(current_setting('role', true), '') IN ('anon', 'authenticated', 'service_role', 'authenticator') THEN
    IF (TG_OP = 'INSERT' AND public.is_wildcard_permissions(NEW.permissions) AND NEW.name <> 'founder_owner')
       OR (TG_OP = 'UPDATE' AND OLD.name <> 'founder_owner' AND NEW.name <> 'founder_owner' AND public.is_wildcard_permissions(NEW.permissions) AND (NOT public.is_wildcard_permissions(OLD.permissions) OR to_jsonb(NEW) IS DISTINCT FROM to_jsonb(OLD)))
       OR (TG_OP = 'DELETE' AND OLD.name <> 'founder_owner' AND public.is_wildcard_permissions(OLD.permissions)) THEN
      RAISE EXCEPTION 'wildcard_authority_database_owner_only: unrestricted authority can only be created, changed or removed in a database-owner session' USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $$;
COMMENT ON FUNCTION public.guard_wildcard_admin_roles() IS 'Day 58 (45d): no API request can create, edit or delete a wildcard role (reducing one is allowed). SECURITY INVOKER on purpose. Not executable by any API role.';
CREATE TRIGGER guard_wildcard_admin_roles BEFORE INSERT OR UPDATE OR DELETE ON public.admin_roles FOR EACH ROW EXECUTE FUNCTION public.guard_wildcard_admin_roles();

CREATE OR REPLACE FUNCTION public.guard_wildcard_admin_users() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, public AS $$
BEGIN
  IF (current_user IN ('anon', 'authenticated', 'service_role', 'authenticator') OR COALESCE(current_setting('role', true), '') IN ('anon', 'authenticated', 'service_role', 'authenticator')) AND NEW.role_id IS NOT NULL
     AND (TG_OP = 'INSERT' OR NEW.role_id IS DISTINCT FROM OLD.role_id OR (NEW.is_active IS TRUE AND OLD.is_active IS NOT TRUE))
     AND EXISTS (SELECT 1 FROM public.admin_roles r WHERE r.id = NEW.role_id AND r.name <> 'founder_owner' AND public.is_wildcard_permissions(r.permissions)) THEN
    RAISE EXCEPTION 'wildcard_authority_database_owner_only: nobody can be given or re-activated on a wildcard role except in a database-owner session' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
COMMENT ON FUNCTION public.guard_wildcard_admin_users() IS 'Day 58 (45d): no API request can assign or re-activate an administrator on a wildcard role. SECURITY INVOKER on purpose. Not executable by any API role.';
CREATE TRIGGER guard_wildcard_admin_users BEFORE INSERT OR UPDATE ON public.admin_users FOR EACH ROW EXECUTE FUNCTION public.guard_wildcard_admin_users();

CREATE OR REPLACE FUNCTION public.guard_wildcard_staff_invitations() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, public AS $$
BEGIN
  IF (current_user IN ('anon', 'authenticated', 'service_role', 'authenticator') OR COALESCE(current_setting('role', true), '') IN ('anon', 'authenticated', 'service_role', 'authenticator'))
     AND EXISTS (SELECT 1 FROM public.admin_roles r WHERE r.id = NEW.role_id AND r.name <> 'founder_owner' AND public.is_wildcard_permissions(r.permissions)) THEN
    RAISE EXCEPTION 'wildcard_authority_database_owner_only: nobody can be invited to a wildcard role except by a database-owner session' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
COMMENT ON FUNCTION public.guard_wildcard_staff_invitations() IS 'Day 58 (45d): no API request can create or edit an invitation to a wildcard role. SECURITY INVOKER on purpose. Not executable by any API role.';
CREATE TRIGGER guard_wildcard_staff_invitations BEFORE INSERT OR UPDATE ON public.staff_invitations FOR EACH ROW EXECUTE FUNCTION public.guard_wildcard_staff_invitations();

-- ── B. audit authenticity: reserved security events can only be written by the SECURITY DEFINER functions ──────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.guard_reserved_audit_logs() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, public AS $$
BEGIN
  IF current_user IN ('anon', 'authenticated', 'service_role', 'authenticator')
     AND (NEW.action IN ('staff_bootstrap_invitation_created', 'staff_invitation_created', 'staff_invitation_accepted', 'staff_invitation_revoked', 'staff_access_revoked', 'staff_role_changed', 'role_permissions_changed')
          OR NEW.source = 'database_owner' OR NEW.metadata ->> 'identity' = 'database_derived_verified_jwt' OR NEW.metadata ->> 'operation' = 'bootstrap_founder_invitation') THEN
    RAISE EXCEPTION 'reserved_audit_event: this security event is written only by the database function that performs the operation' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
COMMENT ON FUNCTION public.guard_reserved_audit_logs() IS 'Day 58 (45d): API roles cannot write the reserved staff/founder security events to audit_logs. Narrows the forgeable set; does not prove authenticity of other events. SECURITY INVOKER on purpose. Not executable by any API role.';
CREATE TRIGGER guard_reserved_audit_logs BEFORE INSERT ON public.audit_logs FOR EACH ROW EXECUTE FUNCTION public.guard_reserved_audit_logs();

CREATE OR REPLACE FUNCTION public.guard_reserved_admin_actions() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, public AS $$
BEGIN
  IF current_user IN ('anon', 'authenticated', 'service_role', 'authenticator')
     AND (NEW.action_type IN ('revoke_admin', 'change_admin_role', 'update_role_permissions', 'accept_staff_invitation', 'bootstrap_founder_invitation', 'create_staff_invitation', 'revoke_staff_invitation')
          OR NEW.metadata ->> 'identity' = 'database_derived_verified_jwt') THEN
    RAISE EXCEPTION 'reserved_audit_event: this security event is written only by the database function that performs the operation' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
COMMENT ON FUNCTION public.guard_reserved_admin_actions() IS 'Day 58 (45d): API roles cannot write the reserved staff/founder security events to admin_actions. SECURITY INVOKER on purpose. Not executable by any API role.';
CREATE TRIGGER guard_reserved_admin_actions BEFORE INSERT ON public.admin_actions FOR EACH ROW EXECUTE FUNCTION public.guard_reserved_admin_actions();

-- ── C. the narrow, audited, JWT-derived staff-administration functions (authenticated only; every one derives the actor with staff_actor() and takes no actor/owner/permission parameter) ──────────────
CREATE OR REPLACE FUNCTION public.staff_create_invitation(p_email text, p_role_id uuid, p_token_hash text, p_ttl_hours integer)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $fn$
DECLARE a record; r public.admin_roles%ROWTYPE; v_email text := lower(btrim(p_email)); v_id uuid; v_exp timestamptz; k text;
BEGIN
  SELECT * INTO a FROM public.staff_actor();
  IF NOT (a.actor_is_wildcard OR COALESCE(a.actor_permissions -> 'manage_admins' = 'true'::jsonb, false)) THEN RAISE EXCEPTION 'staff action not permitted' USING ERRCODE = '42501', DETAIL = 'missing_permission'; END IF;
  IF v_email IS NULL OR length(v_email) > 200 OR v_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' THEN RETURN jsonb_build_object('outcome', 'invalid_email'); END IF;
  IF p_token_hash IS NULL OR p_token_hash !~ '^[0-9a-f]{64}$' THEN RETURN jsonb_build_object('outcome', 'invalid_token_hash'); END IF;
  IF p_ttl_hours IS NULL OR p_ttl_hours < 1 OR p_ttl_hours > 168 THEN RETURN jsonb_build_object('outcome', 'invalid_ttl'); END IF;
  SELECT * INTO r FROM public.admin_roles WHERE id = p_role_id;
  IF NOT FOUND OR r.org_id IS DISTINCT FROM a.actor_org_id THEN RETURN jsonb_build_object('outcome', 'role_not_found'); END IF;
  IF r.name = 'founder_owner' THEN RETURN jsonb_build_object('outcome', 'founder_role_database_owner_only'); END IF;      -- a founder invitation is created only by bootstrap_founder_invitation (database owner)
  IF public.is_wildcard_permissions(r.permissions) THEN RETURN jsonb_build_object('outcome', 'wildcard_database_owner_only'); END IF;
  IF NOT a.actor_is_wildcard THEN                                                                                          -- least privilege: nobody can invite into a role holding a permission they do not hold
    FOR k IN SELECT key FROM jsonb_each(r.permissions) WHERE value = 'true'::jsonb LOOP
      IF NOT COALESCE(a.actor_permissions -> k = 'true'::jsonb, false) THEN RETURN jsonb_build_object('outcome', 'cannot_grant_unheld_permission', 'permission', k); END IF;
    END LOOP;
  END IF;
  v_exp := now() + make_interval(hours => p_ttl_hours);
  INSERT INTO public.staff_invitations (invited_email, role_id, position, token_hash, status, expires_at, invited_by) VALUES (v_email, r.id, NULL, p_token_hash, 'pending', v_exp, a.actor_user_id) RETURNING id INTO v_id;
  INSERT INTO public.audit_logs (action, outcome, actor_type, actor_id, entity_type, entity_id, source, after_state, metadata)
  VALUES ('staff_invitation_created', 'succeeded', 'staff', a.actor_user_id, 'staff_invitation', v_id, 'api', jsonb_build_object('role', r.name, 'position', NULL, 'expires_at', v_exp),
          jsonb_build_object('invited_email_domain', split_part(v_email, '@', 2), 'identity', 'database_derived_verified_jwt', 'actor_admin_user_id', a.actor_admin_id));
  INSERT INTO public.admin_actions (org_id, actor_id, action_type, target_entity_type, target_entity_id, after_state, metadata)
  VALUES (a.actor_org_id, a.actor_user_id, 'create_staff_invitation', 'staff_invitation', v_id, jsonb_build_object('role', r.name, 'position', NULL), jsonb_build_object('identity', 'database_derived_verified_jwt', 'actor_admin_user_id', a.actor_admin_id));
  RETURN jsonb_build_object('outcome', 'created', 'invitation_id', v_id, 'expires_at', v_exp);
END $fn$;
COMMENT ON FUNCTION public.staff_create_invitation(text, uuid, text, integer) IS 'Day 58 (45d): creates an ORDINARY (non-wildcard, non-founder, seat-less) staff invitation as the verified JWT subject, audited atomically. Founder invitations: bootstrap_founder_invitation only.';

CREATE OR REPLACE FUNCTION public.staff_revoke_invitation(p_invitation_id uuid, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $fn$
DECLARE a record; inv public.staff_invitations%ROWTYPE; r public.admin_roles%ROWTYPE; v_prot boolean;
BEGIN
  SELECT * INTO a FROM public.staff_actor();
  IF NOT (a.actor_is_wildcard OR COALESCE(a.actor_permissions -> 'manage_admins' = 'true'::jsonb, false)) THEN RAISE EXCEPTION 'staff action not permitted' USING ERRCODE = '42501', DETAIL = 'missing_permission'; END IF;
  SELECT * INTO inv FROM public.staff_invitations WHERE id = p_invitation_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('outcome', 'not_found'); END IF;
  SELECT * INTO r FROM public.admin_roles WHERE id = inv.role_id;
  IF r.org_id IS DISTINCT FROM a.actor_org_id THEN RETURN jsonb_build_object('outcome', 'not_found'); END IF;
  IF inv.status <> 'pending' THEN RETURN jsonb_build_object('outcome', 'not_pending', 'status', inv.status); END IF;
  v_prot := inv.position IS NOT NULL OR r.name = 'founder_owner' OR public.is_wildcard_permissions(r.permissions);
  IF v_prot AND NOT a.actor_is_wildcard THEN RETURN jsonb_build_object('outcome', 'owner_only'); END IF;                    -- founder and wildcard invitations are revoked only by a verified wildcard administrator
  UPDATE public.staff_invitations SET status = 'revoked', revoked_by = a.actor_user_id, revoked_at = now() WHERE id = inv.id AND status = 'pending';
  INSERT INTO public.audit_logs (action, outcome, actor_type, actor_id, entity_type, entity_id, source, reason, before_state, after_state, metadata)
  VALUES ('staff_invitation_revoked', 'succeeded', 'staff', a.actor_user_id, 'staff_invitation', inv.id, 'api', NULLIF(btrim(p_reason), ''), jsonb_build_object('status', 'pending'), jsonb_build_object('status', 'revoked'),
          jsonb_build_object('identity', 'database_derived_verified_jwt', 'actor_admin_user_id', a.actor_admin_id));
  INSERT INTO public.admin_actions (org_id, actor_id, action_type, target_entity_type, target_entity_id, reason, metadata)
  VALUES (a.actor_org_id, a.actor_user_id, 'revoke_staff_invitation', 'staff_invitation', inv.id, NULLIF(btrim(p_reason), ''), jsonb_build_object('identity', 'database_derived_verified_jwt', 'actor_admin_user_id', a.actor_admin_id));
  RETURN jsonb_build_object('outcome', 'revoked');
END $fn$;
COMMENT ON FUNCTION public.staff_revoke_invitation(uuid, text) IS 'Day 58 (45d): revokes a pending invitation as the verified JWT subject, audited atomically.';

CREATE OR REPLACE FUNCTION public.staff_revoke_admin(p_admin_user_id uuid, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $fn$
DECLARE a record; au public.admin_users%ROWTYPE; t_owner boolean;
BEGIN
  SELECT * INTO a FROM public.staff_actor();
  IF NOT (a.actor_is_wildcard OR COALESCE(a.actor_permissions -> 'manage_admins' = 'true'::jsonb, false)) THEN RAISE EXCEPTION 'staff action not permitted' USING ERRCODE = '42501', DETAIL = 'missing_permission'; END IF;
  IF p_reason IS NULL OR length(btrim(p_reason)) < 10 THEN RETURN jsonb_build_object('outcome', 'reason_required'); END IF;
  SELECT * INTO au FROM public.admin_users WHERE id = p_admin_user_id FOR UPDATE;
  IF NOT FOUND OR au.org_id IS DISTINCT FROM a.actor_org_id THEN RETURN jsonb_build_object('outcome', 'not_found'); END IF;
  IF au.user_id = a.actor_user_id THEN RETURN jsonb_build_object('outcome', 'self_revocation_forbidden'); END IF;
  IF au.is_active IS NOT TRUE THEN RETURN jsonb_build_object('outcome', 'already_revoked'); END IF;
  IF EXISTS (SELECT 1 FROM public.founder_positions fp WHERE fp.admin_user_id = au.id AND fp.status = 'assigned') THEN RETURN jsonb_build_object('outcome', 'founder_protected'); END IF;
  SELECT public.is_wildcard_permissions(r.permissions) INTO t_owner FROM public.admin_roles r WHERE r.id = au.role_id;
  IF COALESCE(t_owner, false) AND public.active_owner_count() <= 1 THEN RETURN jsonb_build_object('outcome', 'last_owner'); END IF;
  IF COALESCE(t_owner, false) AND NOT a.actor_is_wildcard THEN RETURN jsonb_build_object('outcome', 'owner_only'); END IF;
  UPDATE public.admin_users SET is_active = false WHERE id = au.id;
  INSERT INTO public.audit_logs (action, outcome, actor_type, actor_id, user_id, entity_type, entity_id, source, reason, before_state, after_state, metadata)
  VALUES ('staff_access_revoked', 'succeeded', 'staff', a.actor_user_id, au.user_id, 'admin_user', au.id, 'api', p_reason, jsonb_build_object('is_active', true, 'role_id', au.role_id), jsonb_build_object('is_active', false),
          jsonb_build_object('identity', 'database_derived_verified_jwt', 'actor_admin_user_id', a.actor_admin_id));
  INSERT INTO public.admin_actions (org_id, actor_id, action_type, target_entity_type, target_entity_id, before_state, after_state, reason, metadata)
  VALUES (au.org_id, a.actor_user_id, 'revoke_admin', 'user', au.user_id, jsonb_build_object('is_active', true), jsonb_build_object('is_active', false), p_reason, jsonb_build_object('identity', 'database_derived_verified_jwt', 'actor_admin_user_id', a.actor_admin_id));
  RETURN jsonb_build_object('outcome', 'revoked', 'user_id', au.user_id);
END $fn$;
COMMENT ON FUNCTION public.staff_revoke_admin(uuid, text) IS 'Day 58 (45d): revokes an administrator (a wildcard holder only by a verified wildcard administrator; never a seated founder; never the last owner) as the verified JWT subject.';

CREATE OR REPLACE FUNCTION public.staff_change_member_role(p_admin_user_id uuid, p_role_id uuid, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $fn$
DECLARE a record; au public.admin_users%ROWTYPE; newr public.admin_roles%ROWTYPE; oldr public.admin_roles%ROWTYPE; k text;
BEGIN
  SELECT * INTO a FROM public.staff_actor();
  IF NOT (a.actor_is_wildcard OR COALESCE(a.actor_permissions -> 'manage_admins' = 'true'::jsonb, false)) THEN RAISE EXCEPTION 'staff action not permitted' USING ERRCODE = '42501', DETAIL = 'missing_permission'; END IF;
  IF p_reason IS NULL OR length(btrim(p_reason)) < 10 THEN RETURN jsonb_build_object('outcome', 'reason_required'); END IF;
  SELECT * INTO au FROM public.admin_users WHERE id = p_admin_user_id FOR UPDATE;
  IF NOT FOUND OR au.org_id IS DISTINCT FROM a.actor_org_id THEN RETURN jsonb_build_object('outcome', 'not_found'); END IF;
  SELECT * INTO newr FROM public.admin_roles WHERE id = p_role_id;
  IF NOT FOUND OR newr.org_id IS DISTINCT FROM a.actor_org_id THEN RETURN jsonb_build_object('outcome', 'role_not_found'); END IF;
  SELECT * INTO oldr FROM public.admin_roles WHERE id = au.role_id;
  IF au.user_id = a.actor_user_id THEN RETURN jsonb_build_object('outcome', 'self_change_forbidden'); END IF;
  IF EXISTS (SELECT 1 FROM public.founder_positions fp WHERE fp.admin_user_id = au.id AND fp.status = 'assigned') THEN RETURN jsonb_build_object('outcome', 'founder_protected'); END IF;
  IF newr.name = 'founder_owner' THEN RETURN jsonb_build_object('outcome', 'founder_role_via_invitation_only'); END IF;
  IF public.is_wildcard_permissions(newr.permissions) THEN RETURN jsonb_build_object('outcome', 'wildcard_database_owner_only'); END IF;
  IF public.is_wildcard_permissions(oldr.permissions) AND NOT a.actor_is_wildcard THEN RETURN jsonb_build_object('outcome', 'owner_only'); END IF;
  IF public.is_wildcard_permissions(oldr.permissions) AND au.is_active IS TRUE AND public.active_owner_count() <= 1 THEN RETURN jsonb_build_object('outcome', 'last_owner'); END IF;
  IF NOT a.actor_is_wildcard THEN
    FOR k IN SELECT key FROM jsonb_each(newr.permissions) WHERE value = 'true'::jsonb LOOP
      IF NOT COALESCE(a.actor_permissions -> k = 'true'::jsonb, false) THEN RETURN jsonb_build_object('outcome', 'cannot_grant_unheld_permission', 'permission', k); END IF;
    END LOOP;
  END IF;
  UPDATE public.admin_users SET role_id = newr.id WHERE id = au.id;
  INSERT INTO public.audit_logs (action, outcome, actor_type, actor_id, user_id, entity_type, entity_id, source, reason, before_state, after_state, metadata)
  VALUES ('staff_role_changed', 'succeeded', 'staff', a.actor_user_id, au.user_id, 'admin_user', au.id, 'api', p_reason, jsonb_build_object('role', oldr.name, 'permissions', oldr.permissions), jsonb_build_object('role', newr.name, 'permissions', newr.permissions),
          jsonb_build_object('identity', 'database_derived_verified_jwt', 'actor_admin_user_id', a.actor_admin_id));
  INSERT INTO public.admin_actions (org_id, actor_id, action_type, target_entity_type, target_entity_id, before_state, after_state, reason, metadata)
  VALUES (au.org_id, a.actor_user_id, 'change_admin_role', 'user', au.user_id, jsonb_build_object('role_id', oldr.id, 'role', oldr.name), jsonb_build_object('role_id', newr.id, 'role', newr.name), p_reason, jsonb_build_object('identity', 'database_derived_verified_jwt', 'actor_admin_user_id', a.actor_admin_id));
  RETURN jsonb_build_object('outcome', 'changed');
END $fn$;
COMMENT ON FUNCTION public.staff_change_member_role(uuid, uuid, text) IS 'Day 58 (45d): moves an administrator to a NON-wildcard, non-founder role as the verified JWT subject (least privilege enforced). Wildcard and founder roles are never granted here.';

CREATE OR REPLACE FUNCTION public.staff_update_role_permissions(p_role_id uuid, p_permissions jsonb, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $fn$
DECLARE a record; r public.admin_roles%ROWTYPE; k text;
BEGIN
  SELECT * INTO a FROM public.staff_actor();
  IF NOT (a.actor_is_wildcard OR COALESCE(a.actor_permissions -> 'manage_admins' = 'true'::jsonb, false)) THEN RAISE EXCEPTION 'staff action not permitted' USING ERRCODE = '42501', DETAIL = 'missing_permission'; END IF;
  IF p_reason IS NULL OR length(btrim(p_reason)) < 10 THEN RETURN jsonb_build_object('outcome', 'reason_required'); END IF;
  IF p_permissions IS NULL OR jsonb_typeof(p_permissions) <> 'object' THEN RETURN jsonb_build_object('outcome', 'invalid_permissions'); END IF;
  SELECT * INTO r FROM public.admin_roles WHERE id = p_role_id FOR UPDATE;
  IF NOT FOUND OR r.org_id IS DISTINCT FROM a.actor_org_id THEN RETURN jsonb_build_object('outcome', 'role_not_found'); END IF;
  IF r.name = 'founder_owner' THEN RETURN jsonb_build_object('outcome', 'founder_role_protected'); END IF;
  IF public.is_wildcard_permissions(p_permissions) THEN RETURN jsonb_build_object('outcome', 'wildcard_database_owner_only'); END IF;    -- nobody makes a role unrestricted through the application
  IF public.is_wildcard_permissions(r.permissions) AND NOT a.actor_is_wildcard THEN RETURN jsonb_build_object('outcome', 'owner_only'); END IF;
  IF NOT a.actor_is_wildcard THEN
    FOR k IN SELECT key FROM jsonb_each(p_permissions) WHERE value = 'true'::jsonb LOOP
      IF NOT COALESCE(a.actor_permissions -> k = 'true'::jsonb, false) THEN RETURN jsonb_build_object('outcome', 'cannot_grant_unheld_permission', 'permission', k); END IF;
    END LOOP;
  END IF;
  IF public.is_wildcard_permissions(r.permissions) THEN                                                                              -- reducing a wildcard role must leave at least one active owner on a DIFFERENT role
    IF NOT EXISTS (SELECT 1 FROM public.admin_users au2 JOIN public.admin_roles ro ON ro.id = au2.role_id WHERE au2.is_active IS TRUE AND public.is_wildcard_permissions(ro.permissions) AND ro.id <> r.id) THEN RETURN jsonb_build_object('outcome', 'last_owner'); END IF;
  END IF;
  UPDATE public.admin_roles SET permissions = p_permissions WHERE id = r.id;
  INSERT INTO public.audit_logs (action, outcome, actor_type, actor_id, entity_type, entity_id, source, reason, before_state, after_state, metadata)
  VALUES ('role_permissions_changed', 'succeeded', 'staff', a.actor_user_id, 'admin_role', r.id, 'api', p_reason, jsonb_build_object('role', r.name, 'permissions', r.permissions), jsonb_build_object('role', r.name, 'permissions', p_permissions),
          jsonb_build_object('identity', 'database_derived_verified_jwt', 'actor_admin_user_id', a.actor_admin_id));
  INSERT INTO public.admin_actions (org_id, actor_id, action_type, target_entity_type, target_entity_id, before_state, after_state, reason, metadata)
  VALUES (r.org_id, a.actor_user_id, 'update_role_permissions', 'admin_role', r.id, jsonb_build_object('permissions', r.permissions), jsonb_build_object('permissions', p_permissions), p_reason, jsonb_build_object('identity', 'database_derived_verified_jwt', 'actor_admin_user_id', a.actor_admin_id));
  RETURN jsonb_build_object('outcome', 'updated');
END $fn$;
COMMENT ON FUNCTION public.staff_update_role_permissions(uuid, jsonb, text) IS 'Day 58 (45d): edits a NON-founder role to a NON-wildcard permission set as the verified JWT subject (least privilege enforced); a wildcard role may only be reduced.';

-- ── D. grants ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
REVOKE ALL ON FUNCTION public.guard_wildcard_admin_roles(), public.guard_wildcard_admin_users(), public.guard_wildcard_staff_invitations(), public.guard_reserved_audit_logs(), public.guard_reserved_admin_actions() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.staff_create_invitation(text, uuid, text, integer), public.staff_revoke_invitation(uuid, text), public.staff_revoke_admin(uuid, text), public.staff_change_member_role(uuid, uuid, text), public.staff_update_role_permissions(uuid, jsonb, text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.staff_create_invitation(text, uuid, text, integer), public.staff_revoke_invitation(uuid, text), public.staff_revoke_admin(uuid, text), public.staff_change_member_role(uuid, uuid, text), public.staff_update_role_permissions(uuid, jsonb, text) TO authenticated;
-- the parameter-trusting legacy functions are no longer reachable by the application credential (kept in the database for the owner; rollback re-grants)
REVOKE EXECUTE ON FUNCTION public.accept_staff_invitation(text, uuid, text), public.revoke_staff_access(uuid, uuid, text), public.change_staff_role(uuid, uuid, uuid, text, boolean), public.update_role_permissions(uuid, jsonb, uuid, text, boolean, jsonb) FROM service_role;
-- the invitation functions are the only writers of invitations
REVOKE INSERT, UPDATE, DELETE ON public.staff_invitations FROM PUBLIC, anon, authenticated, service_role;
-- audit availability: the application credential may only INSERT and SELECT audit evidence. With TRIGGER it could attach an existing blocking trigger function to admin_actions and make every admin-action audit write fail (reproduced locally).
REVOKE TRUNCATE, TRIGGER, REFERENCES ON public.admin_actions FROM PUBLIC, anon, authenticated, service_role;

COMMIT;
