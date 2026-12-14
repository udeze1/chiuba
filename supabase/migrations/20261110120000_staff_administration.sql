-- Founder and staff administration (stage 4). EXTENDS the existing admin_users / admin_roles (permissions jsonb, enforced server-side by hasPermission) instead of replacing them. ADDITIVE.
--   * Five role templates with explicit least-privilege permission sets: founder_owner, operations, finance_reconciliation, compliance_investigation, read_only_auditor. They are templates: no account is created.
--   * New distinct permission keys (no role gets them except through these templates or the super-admin wildcard): view_financial_trace, view_audit_health, investigate_audit_discrepancies, investigate_signals,
--     view_sensitive_identity, view_retention, manage_retention, manage_legal_holds, approve_erasure. Investigating signals or findings carries NO money-moving permission.
--   * staff_invitations: a person is added only through a single-use, expiring invitation (token stored hashed) that the invitee redeems while authenticated as THEMSELVES; there is no public registration.
--   * founder_positions: founder_1 and founder_2 as seats. Both start UNASSIGNED; a seat is filled only by a real person redeeming an invitation for that seat. No account, credential or shared login is created.
--   * accept_staff_invitation / revoke_staff_access / change_staff_role / update_role_permissions: atomic, each writes the audit trail and admin_actions in the same transaction; the last active owner cannot be removed;
--     an account that is a CUSTOMER (has a wallet or customer profile) cannot become staff (staff identity and customer identity stay separate).
-- ROLLBACK: supabase/proposed/20261110120000_staff_administration.down.sql
BEGIN;

-- ── role templates ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
DO $$
DECLARE org uuid; r record;
BEGIN
  SELECT org_id INTO org FROM public.admin_roles WHERE permissions ? '*' ORDER BY created_at LIMIT 1;
  IF org IS NULL THEN SELECT org_id INTO org FROM public.admin_roles ORDER BY created_at LIMIT 1; END IF;
  IF org IS NULL THEN RETURN; END IF;                                  -- no org yet: nothing to attach templates to (they are created when the first role exists)
  FOR r IN SELECT * FROM (VALUES
    ('founder_owner',          '{"*": true}'::jsonb),
    ('operations',             '{"manage_support": true, "manage_disputes": true, "flag_transactions": true, "view_audit_health": true, "view_financial_trace": true}'::jsonb),
    ('finance_reconciliation', '{"manage_finance_inputs": true, "reverse_transactions": true, "release_withdrawal": true, "resolve_chargebacks": true, "view_financial_trace": true, "view_audit_health": true, "investigate_audit_discrepancies": true}'::jsonb),
    ('compliance_investigation','{"review_kyc": true, "manage_aml_cases": true, "manage_risk_flags": true, "resolve_fraud": true, "review_str": true, "investigate_signals": true, "view_financial_trace": true, "view_sensitive_identity": true, "view_audit_health": true}'::jsonb),
    ('read_only_auditor',      '{"view_financial_trace": true, "view_audit_health": true, "view_retention": true}'::jsonb)
  ) AS t(name, permissions) LOOP
    IF NOT EXISTS (SELECT 1 FROM public.admin_roles WHERE name = r.name AND org_id = org) THEN
      INSERT INTO public.admin_roles (org_id, name, permissions) VALUES (org, r.name, r.permissions);
    END IF;
  END LOOP;
END $$;

-- ── invitations and founder seats ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.staff_invitations (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  invited_email     text NOT NULL,
  role_id           uuid NOT NULL REFERENCES public.admin_roles(id),
  position          text CHECK (position IS NULL OR position IN ('founder_1', 'founder_2')),
  token_hash        text NOT NULL UNIQUE,                       -- sha256 of the one-time token; the token itself is never stored
  status            text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'revoked', 'expired')),
  expires_at        timestamptz NOT NULL,
  invited_by        uuid NOT NULL,
  created_at        timestamptz NOT NULL DEFAULT now(),
  accepted_by       uuid,
  accepted_at       timestamptz,
  revoked_by        uuid,
  revoked_at        timestamptz
);
CREATE INDEX IF NOT EXISTS staff_invitations_status_idx ON public.staff_invitations (status, expires_at);
ALTER TABLE public.staff_invitations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.staff_invitations FROM PUBLIC, anon, authenticated;

CREATE TABLE IF NOT EXISTS public.founder_positions (
  position       text PRIMARY KEY CHECK (position IN ('founder_1', 'founder_2')),
  admin_user_id  uuid,
  status         text NOT NULL DEFAULT 'unassigned' CHECK (status IN ('unassigned', 'assigned', 'vacated')),
  assigned_at    timestamptz,
  assigned_by    uuid,
  note           text,
  CHECK ((status = 'assigned') = (admin_user_id IS NOT NULL))
);
INSERT INTO public.founder_positions (position, status, note) VALUES
  ('founder_1', 'unassigned', 'Primary founder seat. Filled by the founder redeeming an invitation (or the one-time bootstrap) with their OWN authenticated account.'),
  ('founder_2', 'unassigned', 'Second founder seat. Intentionally unassigned until a real person is invited and verified. No placeholder account exists.')
ON CONFLICT (position) DO NOTHING;
ALTER TABLE public.founder_positions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.founder_positions FROM PUBLIC, anon, authenticated;

-- ── helpers ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.active_owner_count() RETURNS integer LANGUAGE sql STABLE SET search_path = pg_catalog, public AS $$
  SELECT count(*)::integer FROM public.admin_users au JOIN public.admin_roles r ON r.id = au.role_id WHERE au.is_active AND (r.permissions ? '*' OR r.permissions ? 'all');
$$;

-- ── accept an invitation (the ONLY way a person is added) ───────────────────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.accept_staff_invitation(p_token_hash text, p_user_id uuid, p_email text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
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

REVOKE ALL ON FUNCTION public.active_owner_count(), public.accept_staff_invitation(text, uuid, text), public.revoke_staff_access(uuid, uuid, text), public.change_staff_role(uuid, uuid, uuid, text, boolean), public.update_role_permissions(uuid, jsonb, uuid, text, boolean, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.active_owner_count(), public.accept_staff_invitation(text, uuid, text), public.revoke_staff_access(uuid, uuid, text), public.change_staff_role(uuid, uuid, uuid, text, boolean), public.update_role_permissions(uuid, jsonb, uuid, text, boolean, jsonb) TO service_role;

COMMIT;
