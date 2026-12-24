-- Day 57: FOUNDER AUTHORITY PROTECTION, CORRECTION "45c". PROPOSED. NOT APPLIED anywhere hosted (tested on local disposable databases only). Requires Day 45 (20261123090000) AND the 45b proposal (20261123100000) to be applied first.
-- It does NOT replace or edit 45b: 45b stays exactly as written; this file adds what the Day 57 adversarial review showed 45b leaves open.
--
-- WHY (Day 57 review, evidence in docs/evidence/money_movement_closure/ow60_followup_2026-11-17/day57_day45b_security_review/):
--  With Day 45 + 45b applied, the ordinary application credential (service_role) can STILL, reproduced on disposable databases:
--   1. FORGE a founder invitation: staff_invitations has no trigger and service_role may INSERT any row. A forged row (position founder_2 or any role named founder_owner, an attacker email, a hash the attacker knows, invited_by = anyone,
--      even the bootstrap constant) is redeemed by a signed-in attacker through staff_accept_invitation(text): a second founder is seated with NO database-owner action. (Also redeemable with a founder_owner role and no seat.)
--   2. HIJACK the pending bootstrap invitation: UPDATE token_hash / invited_email / expires_at / status, then redeem it.
--   3. DESTROY invitation evidence: TRUNCATE (also CASCADE) and DELETE on staff_invitations (the table keeps full privileges for service_role and has no guard).
--   4. MANUFACTURE a founder-role holder without a seat: UPDATE admin_users SET role_id = <founder_owner>, INSERT admin_users with that role, INSERT/rename an admin_roles row to name 'founder_owner' in another organisation
--      (which also makes the single-founder-role bootstrap refuse: founder_role_unavailable), DELETE the founder_owner role while it is unreferenced.
--   5. READ token_hash: the redemption functions take the HASH as the credential, so a service_role that can read staff_invitations can redeem any pending invitation for which it controls an Auth account with the invited email.
--   6. Attach triggers (TRIGGER privilege) to staff_invitations.
--
-- WHAT THIS DOES (smallest correction; no Day 45 or 45b function body, signature, trigger or grant is changed or removed; legitimate staff administration keeps working):
--  A. API-role guard triggers. A row is written by an "API role" when current_user is anon, authenticated, service_role or authenticator. The same statement run INSIDE the owner-owned SECURITY DEFINER functions
--     (bootstrap_founder_invitation, staff_accept_core and the legacy staff functions) has current_user = the function owner, so the approved paths are unaffected. The database owner (SQL editor / migrations) is the documented break-glass actor and is not an API role.
--       admin_users:        an API role cannot give anyone the founder_owner role (INSERT or role change).
--       admin_roles:        an API role cannot create a role named founder_owner, rename a role to it, or change or delete a founder_owner role (even when nobody is seated).
--       staff_invitations:  an API role cannot INSERT a founder invitation (position set, founder_owner role, or the bootstrap constant as inviter), cannot DELETE one, and may change one only by the legitimate revocation
--                           (status pending -> revoked, setting revoked_by / revoked_at, every other column unchanged). Ordinary invitations are untouched.
--  B. staff_invitations: statement-level TRUNCATE guard (reuses the 45b function: refused while any founder seat is occupied) and TRUNCATE, TRIGGER and REFERENCES revoked from every API role.
--  C. token_hash is no longer readable by service_role: table-level SELECT is replaced by column-level SELECT on every OTHER column (the backend lists and revokes invitations with explicit column lists and inserts with returning id).
--
-- NOT CHANGED, DOCUMENTED RESIDUAL RISK (a decision, not an oversight): service_role can still create or edit ORDINARY wildcard ({"*": true}) roles, move an administrator onto one, and invite someone to one. That is generic administrator
-- management that the owner role legitimately uses (hosted already has two non-founder wildcard holders); it is not founder-seat authority. Closing it means removing direct DML on admin_roles / admin_users / staff_invitations from service_role,
-- which breaks the invitation route and the existing verification scripts and needs a founder decision. Also not changed: Auth admin API powers of the service key (outside the database), forged audit rows (append-only blocks edits, not inserts),
-- and the MAINTAIN privilege of PostgreSQL 17 (LOCK TABLE: availability only).
-- BACKEND NOTE: POST /admin/staff/invitations with a position now fails in the database (42501) instead of creating a founder invitation. A founder seat is created ONLY by bootstrap_founder_invitation (database owner). The route's position branch becomes dead code (a separate backend change, not made here).
-- ROLLBACK: supabase/proposed/20261123110000_founder_authority_api_write_guards.down.sql
BEGIN;

DO $pre$
BEGIN
  IF to_regprocedure('public.guard_founder_positions()') IS NULL THEN RAISE EXCEPTION 'Refusing: Day 45 (20261123090000_founder_authority_protection) must be applied first.' USING ERRCODE = 'P0001'; END IF;
  IF to_regprocedure('public.guard_founder_truncate()') IS NULL THEN RAISE EXCEPTION 'Refusing: 45b (20261123100000_founder_truncate_and_seat_write_guard) must be applied first.' USING ERRCODE = 'P0001'; END IF;
END
$pre$;

-- A1. admin_users: no API role may give the founder_owner role
CREATE OR REPLACE FUNCTION public.guard_founder_api_admin_users() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, public AS $$
BEGIN
  IF current_user IN ('anon', 'authenticated', 'service_role', 'authenticator') AND NEW.role_id IS NOT NULL AND (TG_OP = 'INSERT' OR NEW.role_id IS DISTINCT FROM OLD.role_id)
     AND EXISTS (SELECT 1 FROM public.admin_roles r WHERE r.id = NEW.role_id AND r.name = 'founder_owner') THEN
    RAISE EXCEPTION 'founder_role_via_redemption_only: the founder_owner role is only ever given by redeeming a founder invitation' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
COMMENT ON FUNCTION public.guard_founder_api_admin_users() IS 'Day 57 (45c): API roles cannot give the founder_owner role. SECURITY INVOKER on purpose: current_user is the function owner inside the approved SECURITY DEFINER paths. Not executable by any API role.';
CREATE TRIGGER guard_founder_api_admin_users BEFORE INSERT OR UPDATE ON public.admin_users FOR EACH ROW EXECUTE FUNCTION public.guard_founder_api_admin_users();

-- A2. admin_roles: no API role may create, rename into, change or delete a founder_owner role
CREATE OR REPLACE FUNCTION public.guard_founder_api_admin_roles() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, public AS $$
BEGIN
  IF current_user IN ('anon', 'authenticated', 'service_role', 'authenticator') THEN
    IF (TG_OP = 'INSERT' AND NEW.name = 'founder_owner')
       OR (TG_OP = 'UPDATE' AND (OLD.name = 'founder_owner' OR NEW.name = 'founder_owner') AND to_jsonb(NEW) IS DISTINCT FROM to_jsonb(OLD))
       OR (TG_OP = 'DELETE' AND OLD.name = 'founder_owner') THEN
      RAISE EXCEPTION 'founder_role_protected: the founder_owner role can only be created or changed by the database owner' USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $$;
COMMENT ON FUNCTION public.guard_founder_api_admin_roles() IS 'Day 57 (45c): API roles cannot create, rename into, change or delete a founder_owner role. SECURITY INVOKER on purpose. Not executable by any API role.';
CREATE TRIGGER guard_founder_api_admin_roles BEFORE INSERT OR UPDATE OR DELETE ON public.admin_roles FOR EACH ROW EXECUTE FUNCTION public.guard_founder_api_admin_roles();

-- A3. staff_invitations: founder invitations are written only by the database owner (bootstrap_founder_invitation) and the redemption core; an API role may only revoke one
CREATE OR REPLACE FUNCTION public.guard_founder_api_staff_invitations() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, public AS $$
DECLARE f_new boolean := false; f_old boolean := false;
BEGIN
  IF current_user IN ('anon', 'authenticated', 'service_role', 'authenticator') THEN
    IF TG_OP IN ('INSERT', 'UPDATE') THEN
      f_new := NEW.position IS NOT NULL OR NEW.invited_by = public.staff_bootstrap_actor_id() OR EXISTS (SELECT 1 FROM public.admin_roles r WHERE r.id = NEW.role_id AND r.name = 'founder_owner');
    END IF;
    IF TG_OP IN ('UPDATE', 'DELETE') THEN
      f_old := OLD.position IS NOT NULL OR OLD.invited_by = public.staff_bootstrap_actor_id() OR EXISTS (SELECT 1 FROM public.admin_roles r WHERE r.id = OLD.role_id AND r.name = 'founder_owner');
    END IF;
    IF (TG_OP = 'INSERT' AND f_new) OR (TG_OP = 'DELETE' AND f_old) THEN
      RAISE EXCEPTION 'founder_invitation_protected: a founder invitation can only be created by the database-owner bootstrap and cannot be deleted' USING ERRCODE = '42501';
    END IF;
    IF TG_OP = 'UPDATE' AND (f_new OR f_old) THEN
      IF NOT (OLD.status = 'pending' AND NEW.status = 'revoked' AND NEW.revoked_at IS NOT NULL
              AND (to_jsonb(NEW) - 'status' - 'revoked_by' - 'revoked_at') = (to_jsonb(OLD) - 'status' - 'revoked_by' - 'revoked_at')) THEN
        RAISE EXCEPTION 'founder_invitation_protected: a founder invitation can only be revoked (pending to revoked); nothing else about it can be changed' USING ERRCODE = '42501';
      END IF;
    END IF;
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $$;
COMMENT ON FUNCTION public.guard_founder_api_staff_invitations() IS 'Day 57 (45c): API roles cannot forge, edit or delete a founder invitation; they may only revoke one. SECURITY INVOKER on purpose. Not executable by any API role.';
CREATE TRIGGER guard_founder_api_staff_invitations BEFORE INSERT OR UPDATE OR DELETE ON public.staff_invitations FOR EACH ROW EXECUTE FUNCTION public.guard_founder_api_staff_invitations();

REVOKE ALL ON FUNCTION public.guard_founder_api_admin_users(), public.guard_founder_api_admin_roles(), public.guard_founder_api_staff_invitations() FROM PUBLIC, anon, authenticated, service_role;

-- B. invitation evidence cannot be truncated while a seat is occupied, and the application credential cannot truncate or attach triggers to the table at all
CREATE TRIGGER guard_founder_staff_invitations_truncate BEFORE TRUNCATE ON public.staff_invitations FOR EACH STATEMENT EXECUTE FUNCTION public.guard_founder_truncate();
REVOKE TRUNCATE, TRIGGER, REFERENCES ON public.staff_invitations FROM PUBLIC, anon, authenticated, service_role;

-- C. the stored hash is the redemption credential: the application credential reads every column EXCEPT token_hash
REVOKE SELECT ON public.staff_invitations FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT (id, invited_email, role_id, position, status, expires_at, invited_by, created_at, accepted_by, accepted_at, revoked_by, revoked_at) ON public.staff_invitations TO service_role;

COMMIT;
