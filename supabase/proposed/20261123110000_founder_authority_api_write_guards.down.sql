-- Day 57 ROLLBACK of 20261123110000_founder_authority_api_write_guards.sql. Returns the schema and the service_role privileges to the state after Day 45 + 45b.
-- Local/disposable use. NEVER run against a hosted database without a separate approval. It removes protection that 45c added; it does not touch Day 45 or 45b.
BEGIN;
DROP TRIGGER IF EXISTS guard_founder_api_admin_users ON public.admin_users;
DROP TRIGGER IF EXISTS guard_founder_api_admin_roles ON public.admin_roles;
DROP TRIGGER IF EXISTS guard_founder_api_staff_invitations ON public.staff_invitations;
DROP TRIGGER IF EXISTS guard_founder_staff_invitations_truncate ON public.staff_invitations;
DROP FUNCTION IF EXISTS public.guard_founder_api_admin_users();
DROP FUNCTION IF EXISTS public.guard_founder_api_admin_roles();
DROP FUNCTION IF EXISTS public.guard_founder_api_staff_invitations();
REVOKE SELECT (id, invited_email, role_id, position, status, expires_at, invited_by, created_at, accepted_by, accepted_at, revoked_by, revoked_at) ON public.staff_invitations FROM service_role;
GRANT SELECT ON public.staff_invitations TO service_role;
GRANT TRUNCATE, TRIGGER, REFERENCES ON public.staff_invitations TO service_role;
COMMIT;
