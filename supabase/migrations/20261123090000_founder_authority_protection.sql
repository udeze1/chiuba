-- Day 45: FOUNDER AUTHORITY PROTECTION. PROPOSED. Applied ONLY to the local disposable database opfund_verify_d45 so far. NOT applied to Chiuba-dev or production. Requires the Stage 3.2a pilot (20261122090000) first.
--
-- WHY: today "founder" is only "a wildcard holder". Any other wildcard holder, or a manage_admins holder, can revoke or demote the founder; the staff functions trust a caller-supplied actor id, owner flag and
-- permission object; a permission edit can remove the last owner; a seat can be vacated, re-pointed or double-held by a direct write; accept_staff_invitation accepts a user id that is not in auth.users.
--
-- WHAT THIS ADDS (everything is enforced IN THE DATABASE, for every writer including service_role; route checks are no longer the only defence)
--  1. Founder seat integrity: one admin per seat (existing PK), ONE SEAT PER ADMIN (unique partial index), a seat holder must EXIST (foreign key), be ACTIVE and hold the exact founder_owner role (trigger).
--     An OCCUPIED seat can never be vacated, re-pointed, re-assigned or deleted. Seat transfer is DISABLED (no function and no bypass flag exist): see "BREAK-GLASS" below.
--  2. Founder admin protection (trigger on admin_users): a row that holds an occupied seat cannot be deleted, deactivated (including is_active = NULL), re-pointed to another auth user or org, or moved off founder_owner.
--  3. founder_owner role protection (trigger on admin_roles + a unique partial index): the role is ALWAYS exactly {"*": true}; it cannot be renamed, deleted while seated, or duplicated.
--  4. The four legacy service_role functions (revoke_staff_access / change_staff_role / update_role_permissions / accept_staff_invitation) KEEP their signatures and grants but now DERIVE the actor's authority from
--     the database (p_actor must be an ACTIVE administrator; owner status and permissions are read from the actor's CURRENT role). The caller-supplied owner flag and permission object are IGNORED (kept only so the
--     signatures stay compatible). They refuse founders (founder_protected / founder_role_protected), refuse a manage_admins-only actor against wildcard accounts (owner_only), and a permission edit can no longer remove
--     the last owner.
--  5. accept_staff_invitation now PROVES identity in the database: the user must exist in auth.users, the email must be CONFIRMED, the account must not be deleted/banned, and the AUTH email (read from auth.users,
--     never from the caller) must equal the invitation email. A founder seat needs the exact founder_owner role, and a founder cannot redeem a second seat. Redemption is serialised per user (advisory lock).
--  6. NEW staff_accept_invitation(p_token_hash): redemption driven ONLY by the verified JWT (no user id, no email parameter). Executable by authenticated only. The JWT subject IS the account activated.
--  7. NEW bootstrap_founder_invitation(...): the honest first-founder invitation. Executable ONLY by the database owner (no PUBLIC/anon/authenticated/service_role grant). Hash only, 72 h fixed, audited as a SYSTEM actor
--     (not as the future founder), atomic with its audit row.
--  8. Invitation lifetime: CHECK (expires_at > created_at AND expires_at <= created_at + 168 h), NOT VALID (applies to every NEW or changed row; existing rows are not rewritten). Redemption additionally refuses a hand-made
--     row outside the window.
--
-- BREAK-GLASS (documented limitation): because transfer is disabled, removing or replacing a founder requires the DATABASE OWNER to disable the guard triggers inside a deliberate, reviewed maintenance step. No API role
-- can do it. A future audited founder-to-founder transfer needs its own design (two-founder consent) and is NOT implemented here.
--
-- HOSTED ASSUMPTIONS NOT PROVEN LOCALLY (need a Chiuba-dev read-only check before applying): the function owner can read auth.users (columns id, email, email_confirmed_at; deleted_at / banned_until are read via to_jsonb so
-- their absence is harmless); PostgREST sets request.jwt.claims with sub/aal/exp/role as in Day 36; no hosted admin holds two seats and every assigned seat holder is valid (the precondition below refuses otherwise).
-- ROLLBACK: supabase/proposed/20261123090000_founder_authority_protection.down.sql
BEGIN;

-- ── preconditions: refuse (change nothing) if existing data would violate the new rules ───────────────────────────────────────────────────────────────────────────────────────
DO $pre$
DECLARE n integer;
BEGIN
  IF to_regprocedure('public.staff_actor()') IS NULL THEN RAISE EXCEPTION 'Refusing: the Stage 3.2a pilot (20261122090000_staff_identity_pilot) must be applied first.' USING ERRCODE = 'P0001'; END IF;
  SELECT count(*) INTO n FROM (SELECT admin_user_id FROM public.founder_positions WHERE admin_user_id IS NOT NULL GROUP BY admin_user_id HAVING count(*) > 1) d;
  IF n > 0 THEN RAISE EXCEPTION 'Refusing: % administrator(s) hold more than one founder seat. Nothing was changed.', n USING ERRCODE = 'P0001'; END IF;
  SELECT count(*) INTO n FROM public.founder_positions fp WHERE fp.status = 'assigned' AND NOT EXISTS (SELECT 1 FROM public.admin_users au JOIN public.admin_roles r ON r.id = au.role_id WHERE au.id = fp.admin_user_id AND au.is_active IS TRUE AND r.name = 'founder_owner' AND r.permissions = '{"*": true}'::jsonb);
  IF n > 0 THEN RAISE EXCEPTION 'Refusing: % assigned founder seat(s) do not point to an ACTIVE administrator holding the exact founder_owner role. Nothing was changed.', n USING ERRCODE = 'P0001'; END IF;
  SELECT count(*) INTO n FROM public.admin_roles WHERE name = 'founder_owner' AND permissions IS DISTINCT FROM '{"*": true}'::jsonb;
  IF n > 0 THEN RAISE EXCEPTION 'Refusing: % role(s) named founder_owner are not exactly {"*": true}. Nothing was changed.', n USING ERRCODE = 'P0001'; END IF;
  SELECT count(*) INTO n FROM (SELECT org_id FROM public.admin_roles WHERE name = 'founder_owner' GROUP BY org_id HAVING count(*) > 1) d;
  IF n > 0 THEN RAISE EXCEPTION 'Refusing: an organisation has more than one founder_owner role. Nothing was changed.' USING ERRCODE = 'P0001'; END IF;
END
$pre$;

-- ── constants and helpers (no API grants) ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- the honest "inviter" recorded for the bootstrap: a fixed, documented constant that is NOT an account. It never appears in auth.users and holds no authority.
CREATE OR REPLACE FUNCTION public.staff_bootstrap_actor_id() RETURNS uuid LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$ SELECT '00000000-0000-4000-8000-00000000b007'::uuid $$;
COMMENT ON FUNCTION public.staff_bootstrap_actor_id() IS 'Day 45: constant recorded as invited_by / assigned_by for a database-owner bootstrap. Not an account; holds no authority.';

CREATE OR REPLACE FUNCTION public.founder_role_ok(p_role_id uuid) RETURNS boolean LANGUAGE sql STABLE SET search_path = pg_catalog, public AS $$
  SELECT COALESCE((SELECT r.name = 'founder_owner' AND r.permissions = '{"*": true}'::jsonb FROM public.admin_roles r WHERE r.id = p_role_id), false)
$$;

-- the acting administrator as the DATABASE sees them: active, role read from current state. No row => not an administrator.
CREATE OR REPLACE FUNCTION public.staff_actor_state(p_user_id uuid)
RETURNS TABLE (admin_id uuid, is_owner boolean, perms jsonb) LANGUAGE sql STABLE SET search_path = pg_catalog, public AS $$
  SELECT au.id, public.is_wildcard_permissions(r.permissions), r.permissions
  FROM public.admin_users au JOIN public.admin_roles r ON r.id = au.role_id
  WHERE au.user_id = p_user_id AND au.is_active IS TRUE AND p_user_id IS NOT NULL AND jsonb_typeof(r.permissions) = 'object'
  ORDER BY au.created_at DESC LIMIT 1
$$;

-- ── seat integrity: structure ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
CREATE UNIQUE INDEX founder_positions_one_seat_per_admin ON public.founder_positions (admin_user_id) WHERE admin_user_id IS NOT NULL;
ALTER TABLE public.founder_positions ADD CONSTRAINT founder_positions_admin_user_fk FOREIGN KEY (admin_user_id) REFERENCES public.admin_users (id) ON DELETE RESTRICT;
CREATE UNIQUE INDEX admin_roles_one_founder_owner_per_org ON public.admin_roles (org_id) WHERE name = 'founder_owner';
ALTER TABLE public.staff_invitations ADD CONSTRAINT staff_invitations_expiry_window CHECK (expires_at > created_at AND expires_at <= created_at + interval '168 hours') NOT VALID;

-- ── seat integrity: behaviour (SECURITY DEFINER so the guards can read tables whatever role performs the write) ──────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.guard_founder_positions() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE au public.admin_users%ROWTYPE;
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'founder_seat_protected: founder seat rows cannot be deleted' USING ERRCODE = '23514'; END IF;
  IF TG_OP = 'UPDATE' AND OLD.status = 'assigned' THEN
    IF NEW.position IS DISTINCT FROM OLD.position OR NEW.status IS DISTINCT FROM OLD.status OR NEW.admin_user_id IS DISTINCT FROM OLD.admin_user_id OR NEW.assigned_at IS DISTINCT FROM OLD.assigned_at OR NEW.assigned_by IS DISTINCT FROM OLD.assigned_by THEN
      RAISE EXCEPTION 'founder_seat_protected: an occupied founder seat cannot be vacated, re-assigned or changed' USING ERRCODE = '23514'; END IF;
    RETURN NEW;
  END IF;
  IF NEW.status = 'assigned' THEN
    SELECT * INTO au FROM public.admin_users WHERE id = NEW.admin_user_id FOR SHARE;       -- the share lock stops a concurrent deactivation until this seat claim commits
    IF NOT FOUND OR au.is_active IS NOT TRUE THEN RAISE EXCEPTION 'founder_seat_invalid_holder: a seat holder must be an existing ACTIVE administrator' USING ERRCODE = '23514'; END IF;
    IF NOT public.founder_role_ok(au.role_id) THEN RAISE EXCEPTION 'founder_seat_invalid_holder: a seat holder must hold the exact founder_owner role' USING ERRCODE = '23514'; END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER guard_founder_positions BEFORE INSERT OR UPDATE OR DELETE ON public.founder_positions FOR EACH ROW EXECUTE FUNCTION public.guard_founder_positions();

CREATE OR REPLACE FUNCTION public.guard_founder_admin_users() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.founder_positions fp WHERE fp.admin_user_id = OLD.id AND fp.status = 'assigned') THEN
    IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'founder_protected: a seated founder cannot be deleted' USING ERRCODE = '23514'; END IF;
    IF NEW.user_id IS DISTINCT FROM OLD.user_id OR NEW.org_id IS DISTINCT FROM OLD.org_id OR NEW.is_active IS NOT TRUE OR NOT public.founder_role_ok(NEW.role_id) THEN
      RAISE EXCEPTION 'founder_protected: a seated founder cannot be deactivated, re-pointed or moved off the founder_owner role' USING ERRCODE = '23514'; END IF;
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $$;
CREATE TRIGGER guard_founder_admin_users BEFORE UPDATE OR DELETE ON public.admin_users FOR EACH ROW EXECUTE FUNCTION public.guard_founder_admin_users();

CREATE OR REPLACE FUNCTION public.guard_founder_admin_roles() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE seated boolean;
BEGIN
  IF TG_OP IN ('INSERT', 'UPDATE') AND NEW.name = 'founder_owner' AND NEW.permissions IS DISTINCT FROM '{"*": true}'::jsonb THEN
    RAISE EXCEPTION 'founder_role_protected: founder_owner must be exactly {"*": true}' USING ERRCODE = '23514'; END IF;
  IF TG_OP = 'UPDATE' AND OLD.name = 'founder_owner' AND (NEW.name IS DISTINCT FROM OLD.name OR NEW.org_id IS DISTINCT FROM OLD.org_id) THEN
    RAISE EXCEPTION 'founder_role_protected: the founder_owner role cannot be renamed or moved' USING ERRCODE = '23514'; END IF;
  IF TG_OP IN ('UPDATE', 'DELETE') THEN
    SELECT EXISTS (SELECT 1 FROM public.admin_users au JOIN public.founder_positions fp ON fp.admin_user_id = au.id AND fp.status = 'assigned' WHERE au.role_id = OLD.id) INTO seated;
    IF seated AND (TG_OP = 'DELETE' OR NEW.name IS DISTINCT FROM OLD.name OR NEW.permissions IS DISTINCT FROM OLD.permissions OR NEW.org_id IS DISTINCT FROM OLD.org_id) THEN
      RAISE EXCEPTION 'founder_role_protected: a role held by a seated founder cannot be changed or deleted' USING ERRCODE = '23514'; END IF;
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $$;
CREATE TRIGGER guard_founder_admin_roles BEFORE INSERT OR UPDATE OR DELETE ON public.admin_roles FOR EACH ROW EXECUTE FUNCTION public.guard_founder_admin_roles();

-- ── invitation redemption core (internal: the user id it receives is proven here, then used) ───────────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.staff_accept_core(p_token_hash text, p_user_id uuid, p_claimed_email text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE inv public.staff_invitations%ROWTYPE; adm uuid; org uuid; ua record; seat_status text;
BEGIN
  IF p_user_id IS NULL THEN RETURN jsonb_build_object('outcome', 'invalid'); END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('chiuba.staff_accept.user:' || p_user_id::text, 0));      -- one redemption per user at a time: closes the "same admin, two seats" race
  SELECT * INTO inv FROM public.staff_invitations WHERE token_hash = p_token_hash FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('outcome', 'invalid'); END IF;
  IF inv.status = 'accepted' THEN RETURN jsonb_build_object('outcome', 'already_used'); END IF;
  IF inv.status = 'revoked' THEN RETURN jsonb_build_object('outcome', 'revoked'); END IF;
  IF inv.status = 'expired' OR inv.expires_at < now() THEN UPDATE public.staff_invitations SET status = 'expired' WHERE id = inv.id AND status = 'pending'; RETURN jsonb_build_object('outcome', 'expired'); END IF;
  IF inv.expires_at > inv.created_at + interval '168 hours' OR inv.expires_at <= inv.created_at THEN RETURN jsonb_build_object('outcome', 'invalid_expiry'); END IF;     -- authoritative even for a hand-made row
  -- identity: the account must really exist in Supabase Auth, be confirmed and enabled, and its AUTH email (never the caller's claim) must be the invited email
  SELECT u.id, u.email, u.email_confirmed_at, to_jsonb(u) AS j INTO ua FROM auth.users u WHERE u.id = p_user_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('outcome', 'auth_user_not_found'); END IF;
  IF ua.email_confirmed_at IS NULL THEN RETURN jsonb_build_object('outcome', 'email_not_confirmed'); END IF;
  IF (ua.j ->> 'deleted_at') IS NOT NULL OR ((ua.j ->> 'banned_until') IS NOT NULL AND (ua.j ->> 'banned_until')::timestamptz > now()) THEN RETURN jsonb_build_object('outcome', 'auth_user_disabled'); END IF;
  IF ua.email IS NULL OR lower(btrim(ua.email)) IS DISTINCT FROM lower(btrim(inv.invited_email)) OR (p_claimed_email IS NOT NULL AND lower(btrim(p_claimed_email)) IS DISTINCT FROM lower(btrim(ua.email))) THEN
    RETURN jsonb_build_object('outcome', 'email_mismatch'); END IF;
  -- staff identity is separate from customer identity
  IF EXISTS (SELECT 1 FROM public.accounts WHERE owner_id = p_user_id AND owner_type = 'user') OR EXISTS (SELECT 1 FROM public.profiles WHERE user_id = p_user_id) THEN RETURN jsonb_build_object('outcome', 'customer_identity'); END IF;
  -- a seat needs the exact founder_owner role and a free seat; an existing founder cannot redeem anything else
  IF inv.position IS NOT NULL THEN
    IF NOT public.founder_role_ok(inv.role_id) THEN RETURN jsonb_build_object('outcome', 'position_requires_founder_owner'); END IF;
    SELECT status INTO seat_status FROM public.founder_positions WHERE position = inv.position FOR UPDATE;
    IF seat_status IS NULL OR seat_status NOT IN ('unassigned', 'vacated') THEN RETURN jsonb_build_object('outcome', 'position_taken'); END IF;
  END IF;
  SELECT id INTO adm FROM public.admin_users WHERE user_id = p_user_id ORDER BY created_at DESC LIMIT 1;
  IF adm IS NOT NULL AND EXISTS (SELECT 1 FROM public.founder_positions WHERE admin_user_id = adm AND status = 'assigned') THEN RETURN jsonb_build_object('outcome', 'already_seated'); END IF;
  SELECT org_id INTO org FROM public.admin_roles WHERE id = inv.role_id;
  IF adm IS NULL THEN INSERT INTO public.admin_users (org_id, user_id, role_id, is_active) VALUES (org, p_user_id, inv.role_id, true) RETURNING id INTO adm;
  ELSE UPDATE public.admin_users SET role_id = inv.role_id, is_active = true WHERE id = adm; END IF;
  IF inv.position IS NOT NULL THEN UPDATE public.founder_positions SET admin_user_id = adm, status = 'assigned', assigned_at = now(), assigned_by = inv.invited_by WHERE position = inv.position; END IF;
  UPDATE public.staff_invitations SET status = 'accepted', accepted_by = p_user_id, accepted_at = now() WHERE id = inv.id;
  INSERT INTO public.audit_logs (action, outcome, actor_type, actor_id, user_id, entity_type, entity_id, source, reason, after_state)
  VALUES ('staff_invitation_accepted', 'succeeded', 'staff', p_user_id, p_user_id, 'admin_user', adm, 'api', 'invitation redeemed by the invitee', jsonb_build_object('role_id', inv.role_id, 'position', inv.position, 'invited_by', inv.invited_by, 'bootstrap', inv.invited_by = public.staff_bootstrap_actor_id()));
  INSERT INTO public.admin_actions (org_id, actor_id, action_type, target_entity_type, target_entity_id, after_state, reason)
  VALUES (org, p_user_id, 'accept_staff_invitation', 'admin_user', adm, jsonb_build_object('role_id', inv.role_id, 'is_active', true, 'position', inv.position), 'invited by ' || inv.invited_by::text);
  RETURN jsonb_build_object('outcome', 'accepted', 'admin_user_id', adm, 'role_id', inv.role_id, 'position', inv.position);
END $$;

-- legacy entry point (service_role, called by the backend after authMiddleware): same signature and grants, now identity-proving
CREATE OR REPLACE FUNCTION public.accept_staff_invitation(p_token_hash text, p_user_id uuid, p_email text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN RETURN public.staff_accept_core(p_token_hash, p_user_id, p_email); END $$;

-- the identity of a REDEEMER (who has no administrator row yet and often no second factor): verified claims + real database role; aal1 is enough because the redemption itself is what creates the administrator
CREATE OR REPLACE FUNCTION public.staff_invitee() RETURNS uuid LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE c jsonb;
BEGIN
  BEGIN c := NULLIF(current_setting('request.jwt.claims', true), '')::jsonb; EXCEPTION WHEN OTHERS THEN c := NULL; END;
  IF c IS NULL OR jsonb_typeof(c) <> 'object' THEN RAISE EXCEPTION 'invitee identity not established' USING ERRCODE = '42501', DETAIL = 'no_verified_claims'; END IF;
  IF jsonb_typeof(c -> 'role') IS DISTINCT FROM 'string' OR (c ->> 'role') <> 'authenticated' OR COALESCE(current_setting('role', true), '') <> 'authenticated' THEN RAISE EXCEPTION 'invitee identity not established' USING ERRCODE = '42501', DETAIL = 'wrong_role'; END IF;
  IF jsonb_typeof(c -> 'sub') IS DISTINCT FROM 'string' OR (c ->> 'sub') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' OR (c ->> 'sub') = '00000000-0000-0000-0000-000000000000' THEN RAISE EXCEPTION 'invitee identity not established' USING ERRCODE = '42501', DETAIL = 'bad_subject'; END IF;
  IF jsonb_typeof(c -> 'aal') IS DISTINCT FROM 'string' OR (c ->> 'aal') NOT IN ('aal1', 'aal2') THEN RAISE EXCEPTION 'invitee identity not established' USING ERRCODE = '42501', DETAIL = 'aal_required'; END IF;
  IF NOT COALESCE(CASE WHEN jsonb_typeof(c -> 'exp') = 'number' THEN (c ->> 'exp')::numeric > extract(epoch FROM now()) END, false) THEN RAISE EXCEPTION 'invitee identity not established' USING ERRCODE = '42501', DETAIL = 'expired_or_no_exp'; END IF;
  IF c -> 'is_anonymous' = 'true'::jsonb THEN RAISE EXCEPTION 'invitee identity not established' USING ERRCODE = '42501', DETAIL = 'anonymous_session'; END IF;
  RETURN (c ->> 'sub')::uuid;
END $$;

CREATE OR REPLACE FUNCTION public.staff_accept_invitation(p_token_hash text) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_sub uuid;
BEGIN v_sub := public.staff_invitee(); RETURN public.staff_accept_core(p_token_hash, v_sub, NULL); END $$;
COMMENT ON FUNCTION public.staff_accept_invitation(text) IS 'Day 45: redeems an invitation as the verified JWT subject. No user id, email or authority parameter. The subject must exist in auth.users with the invited, confirmed email.';

-- ── legacy staff functions: authority derived from the database; founders protected ───────────────────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.revoke_staff_access(p_admin_user_id uuid, p_actor uuid, p_reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE au public.admin_users%ROWTYPE; act record; t_owner boolean;
BEGIN
  IF p_reason IS NULL OR length(btrim(p_reason)) < 10 THEN RETURN jsonb_build_object('outcome', 'reason_required'); END IF;
  SELECT * INTO act FROM public.staff_actor_state(p_actor);
  IF act.admin_id IS NULL OR NOT (act.is_owner OR COALESCE(act.perms -> 'manage_admins' = 'true'::jsonb, false)) THEN RETURN jsonb_build_object('outcome', 'actor_not_authorised'); END IF;
  SELECT * INTO au FROM public.admin_users WHERE id = p_admin_user_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('outcome', 'not_found'); END IF;
  IF au.user_id = p_actor THEN RETURN jsonb_build_object('outcome', 'self_revocation_forbidden'); END IF;
  IF au.is_active IS NOT TRUE THEN RETURN jsonb_build_object('outcome', 'already_revoked'); END IF;
  IF EXISTS (SELECT 1 FROM public.founder_positions fp WHERE fp.admin_user_id = au.id AND fp.status = 'assigned') THEN RETURN jsonb_build_object('outcome', 'founder_protected'); END IF;
  SELECT public.is_wildcard_permissions(r.permissions) INTO t_owner FROM public.admin_roles r WHERE r.id = au.role_id;
  IF COALESCE(t_owner, false) AND public.active_owner_count() <= 1 THEN RETURN jsonb_build_object('outcome', 'last_owner'); END IF;     -- existing precedence kept: last_owner is answered before owner_only
  IF COALESCE(t_owner, false) AND NOT act.is_owner THEN RETURN jsonb_build_object('outcome', 'owner_only'); END IF;
  UPDATE public.admin_users SET is_active = false WHERE id = au.id;
  INSERT INTO public.audit_logs (action, outcome, actor_type, actor_id, user_id, entity_type, entity_id, source, reason, before_state, after_state)
  VALUES ('staff_access_revoked', 'succeeded', 'staff', p_actor, au.user_id, 'admin_user', au.id, 'api', p_reason, jsonb_build_object('is_active', true, 'role_id', au.role_id), jsonb_build_object('is_active', false));
  INSERT INTO public.admin_actions (org_id, actor_id, action_type, target_entity_type, target_entity_id, before_state, after_state, reason)
  VALUES (au.org_id, p_actor, 'revoke_admin', 'user', au.user_id, jsonb_build_object('is_active', true), jsonb_build_object('is_active', false), p_reason);
  RETURN jsonb_build_object('outcome', 'revoked', 'user_id', au.user_id);
END $$;

CREATE OR REPLACE FUNCTION public.change_staff_role(p_admin_user_id uuid, p_role_id uuid, p_actor uuid, p_reason text, p_actor_is_owner boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE au public.admin_users%ROWTYPE; newr public.admin_roles%ROWTYPE; oldr public.admin_roles%ROWTYPE; act record;
BEGIN   -- p_actor_is_owner is IGNORED: kept only so the signature stays compatible. Owner status is derived from the actor's current role.
  IF p_reason IS NULL OR length(btrim(p_reason)) < 10 THEN RETURN jsonb_build_object('outcome', 'reason_required'); END IF;
  SELECT * INTO act FROM public.staff_actor_state(p_actor);
  IF act.admin_id IS NULL OR NOT (act.is_owner OR COALESCE(act.perms -> 'manage_admins' = 'true'::jsonb, false)) THEN RETURN jsonb_build_object('outcome', 'actor_not_authorised'); END IF;
  SELECT * INTO au FROM public.admin_users WHERE id = p_admin_user_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('outcome', 'not_found'); END IF;
  SELECT * INTO newr FROM public.admin_roles WHERE id = p_role_id; IF NOT FOUND THEN RETURN jsonb_build_object('outcome', 'role_not_found'); END IF;
  SELECT * INTO oldr FROM public.admin_roles WHERE id = au.role_id;
  IF au.user_id = p_actor THEN RETURN jsonb_build_object('outcome', 'self_change_forbidden'); END IF;
  IF EXISTS (SELECT 1 FROM public.founder_positions fp WHERE fp.admin_user_id = au.id AND fp.status = 'assigned') THEN RETURN jsonb_build_object('outcome', 'founder_protected'); END IF;
  IF public.founder_role_ok(newr.id) THEN RETURN jsonb_build_object('outcome', 'founder_role_via_invitation_only'); END IF;     -- the founder_owner role is only ever given by redeeming a founder invitation
  IF (public.is_wildcard_permissions(newr.permissions) OR public.is_wildcard_permissions(oldr.permissions)) AND NOT act.is_owner THEN RETURN jsonb_build_object('outcome', 'owner_only'); END IF;
  IF public.is_wildcard_permissions(oldr.permissions) AND au.is_active IS TRUE AND NOT public.is_wildcard_permissions(newr.permissions) AND public.active_owner_count() <= 1 THEN RETURN jsonb_build_object('outcome', 'last_owner'); END IF;
  UPDATE public.admin_users SET role_id = p_role_id WHERE id = au.id;
  INSERT INTO public.audit_logs (action, outcome, actor_type, actor_id, user_id, entity_type, entity_id, source, reason, before_state, after_state)
  VALUES ('staff_role_changed', 'succeeded', 'staff', p_actor, au.user_id, 'admin_user', au.id, 'api', p_reason, jsonb_build_object('role', oldr.name, 'permissions', oldr.permissions), jsonb_build_object('role', newr.name, 'permissions', newr.permissions));
  INSERT INTO public.admin_actions (org_id, actor_id, action_type, target_entity_type, target_entity_id, before_state, after_state, reason)
  VALUES (au.org_id, p_actor, 'change_admin_role', 'user', au.user_id, jsonb_build_object('role_id', oldr.id, 'role', oldr.name), jsonb_build_object('role_id', newr.id, 'role', newr.name), p_reason);
  RETURN jsonb_build_object('outcome', 'changed');
END $$;

CREATE OR REPLACE FUNCTION public.update_role_permissions(p_role_id uuid, p_permissions jsonb, p_actor uuid, p_reason text, p_actor_is_owner boolean, p_actor_permissions jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE r public.admin_roles%ROWTYPE; k text; act record;
BEGIN   -- p_actor_is_owner and p_actor_permissions are IGNORED (signature compatibility only): authority is derived from the actor's current role.
  IF p_reason IS NULL OR length(btrim(p_reason)) < 10 THEN RETURN jsonb_build_object('outcome', 'reason_required'); END IF;
  IF jsonb_typeof(p_permissions) <> 'object' THEN RETURN jsonb_build_object('outcome', 'invalid_permissions'); END IF;
  SELECT * INTO act FROM public.staff_actor_state(p_actor);
  IF act.admin_id IS NULL OR NOT (act.is_owner OR COALESCE(act.perms -> 'manage_admins' = 'true'::jsonb, false)) THEN RETURN jsonb_build_object('outcome', 'actor_not_authorised'); END IF;
  SELECT * INTO r FROM public.admin_roles WHERE id = p_role_id FOR UPDATE; IF NOT FOUND THEN RETURN jsonb_build_object('outcome', 'role_not_found'); END IF;
  IF r.name = 'founder_owner' THEN RETURN jsonb_build_object('outcome', 'founder_role_protected'); END IF;
  IF (public.is_wildcard_permissions(r.permissions) OR public.is_wildcard_permissions(p_permissions)) AND NOT act.is_owner THEN RETURN jsonb_build_object('outcome', 'owner_only'); END IF;
  -- least privilege: nobody can hand out a permission they do not hold themselves (a genuine owner may grant anything)
  IF NOT act.is_owner THEN
    FOR k IN SELECT key FROM jsonb_each(p_permissions) WHERE value = 'true'::jsonb LOOP
      IF NOT COALESCE((act.perms ->> k)::boolean, false) THEN RETURN jsonb_build_object('outcome', 'cannot_grant_unheld_permission', 'permission', k); END IF;
    END LOOP;
  END IF;
  -- last owner: removing this role's wildcard must leave at least one active owner on a DIFFERENT role
  IF public.is_wildcard_permissions(r.permissions) AND NOT public.is_wildcard_permissions(p_permissions) THEN
    IF NOT EXISTS (SELECT 1 FROM public.admin_users au2 JOIN public.admin_roles ro ON ro.id = au2.role_id WHERE au2.is_active IS TRUE AND public.is_wildcard_permissions(ro.permissions) AND ro.id <> r.id) THEN RETURN jsonb_build_object('outcome', 'last_owner'); END IF;
  END IF;
  UPDATE public.admin_roles SET permissions = p_permissions WHERE id = r.id;
  INSERT INTO public.audit_logs (action, outcome, actor_type, actor_id, entity_type, entity_id, source, reason, before_state, after_state)
  VALUES ('role_permissions_changed', 'succeeded', 'staff', p_actor, 'admin_role', r.id, 'api', p_reason, jsonb_build_object('role', r.name, 'permissions', r.permissions), jsonb_build_object('role', r.name, 'permissions', p_permissions));
  INSERT INTO public.admin_actions (org_id, actor_id, action_type, target_entity_type, target_entity_id, before_state, after_state, reason)
  VALUES (r.org_id, p_actor, 'update_role_permissions', 'admin_role', r.id, jsonb_build_object('permissions', r.permissions), jsonb_build_object('permissions', p_permissions), p_reason);
  RETURN jsonb_build_object('outcome', 'updated');
END $$;

-- ── bootstrap of the very first founder invitation: database-owner level ONLY ─────────────────────────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.bootstrap_founder_invitation(p_invited_email text, p_token_hash text, p_position text, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE v_email text := lower(btrim(p_invited_email)); v_seat public.founder_positions%ROWTYPE; v_role uuid; v_roles integer; v_id uuid; v_org uuid; v_exp timestamptz := now() + interval '72 hours';
BEGIN
  IF v_email IS NULL OR v_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' THEN RETURN jsonb_build_object('outcome', 'invalid_email'); END IF;
  IF p_token_hash IS NULL OR p_token_hash !~ '^[0-9a-f]{64}$' THEN RETURN jsonb_build_object('outcome', 'invalid_token_hash'); END IF;     -- a raw token can never be passed in by mistake
  IF p_position IS NULL OR p_position NOT IN ('founder_1', 'founder_2') THEN RETURN jsonb_build_object('outcome', 'invalid_position'); END IF;
  IF p_reason IS NULL OR length(btrim(p_reason)) < 10 THEN RETURN jsonb_build_object('outcome', 'reason_required'); END IF;
  SELECT * INTO v_seat FROM public.founder_positions WHERE position = p_position FOR UPDATE;
  IF NOT FOUND OR v_seat.status = 'assigned' THEN RETURN jsonb_build_object('outcome', 'position_taken'); END IF;
  IF EXISTS (SELECT 1 FROM public.staff_invitations WHERE position = p_position AND status = 'pending' AND expires_at > now()) THEN RETURN jsonb_build_object('outcome', 'invitation_already_pending'); END IF;
  SELECT count(*), min(r.id::text)::uuid, min(r.org_id::text)::uuid INTO v_roles, v_role, v_org FROM public.admin_roles r WHERE public.founder_role_ok(r.id);
  IF v_roles <> 1 THEN RETURN jsonb_build_object('outcome', 'founder_role_unavailable'); END IF;
  INSERT INTO public.staff_invitations (invited_email, role_id, position, token_hash, status, expires_at, invited_by)
  VALUES (v_email, v_role, p_position, p_token_hash, 'pending', v_exp, public.staff_bootstrap_actor_id()) RETURNING id INTO v_id;
  INSERT INTO public.audit_logs (action, outcome, actor_type, actor_id, entity_type, entity_id, source, reason, after_state, metadata)
  VALUES ('staff_bootstrap_invitation_created', 'succeeded', 'system', NULL, 'staff_invitation', v_id, 'database_owner', p_reason,
          jsonb_build_object('role_id', v_role, 'position', p_position, 'expires_at', v_exp),
          jsonb_build_object('operation', 'bootstrap_founder_invitation', 'bootstrap', true, 'invited_email', v_email, 'position', p_position, 'ttl_hours', 72, 'db_session_user', session_user, 'db_current_user', current_user,
                             'token_hash_prefix', left(p_token_hash, 8), 'inviter', 'database_owner_bootstrap_no_human_actor'));
  INSERT INTO public.admin_actions (org_id, actor_id, action_type, target_entity_type, target_entity_id, after_state, reason)
  VALUES (v_org, public.staff_bootstrap_actor_id(), 'bootstrap_founder_invitation', 'staff_invitation', v_id, jsonb_build_object('position', p_position, 'invited_email', v_email, 'expires_at', v_exp), p_reason);
  RETURN jsonb_build_object('outcome', 'created', 'invitation_id', v_id, 'expires_at', v_exp);
END $$;
COMMENT ON FUNCTION public.bootstrap_founder_invitation(text, text, text, text) IS 'Day 45: database-owner-only bootstrap of the first founder invitation. Hash only; 72 h; audited as a system actor; atomic with its audit rows. Not executable by any API role.';

-- ── grants ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
REVOKE ALL ON FUNCTION public.staff_bootstrap_actor_id(), public.founder_role_ok(uuid), public.staff_actor_state(uuid), public.guard_founder_positions(), public.guard_founder_admin_users(), public.guard_founder_admin_roles(),
  public.staff_accept_core(text, uuid, text), public.staff_invitee(), public.staff_accept_invitation(text), public.bootstrap_founder_invitation(text, text, text, text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.staff_accept_invitation(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.staff_bootstrap_actor_id() TO service_role;   -- a constant, so the backend can recognise a bootstrap invitation in listings
REVOKE ALL ON FUNCTION public.accept_staff_invitation(text, uuid, text), public.revoke_staff_access(uuid, uuid, text), public.change_staff_role(uuid, uuid, uuid, text, boolean), public.update_role_permissions(uuid, jsonb, uuid, text, boolean, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.accept_staff_invitation(text, uuid, text), public.revoke_staff_access(uuid, uuid, text), public.change_staff_role(uuid, uuid, uuid, text, boolean), public.update_role_permissions(uuid, jsonb, uuid, text, boolean, jsonb) TO service_role;

COMMIT;
