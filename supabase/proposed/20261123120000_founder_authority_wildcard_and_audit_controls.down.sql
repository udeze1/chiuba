-- Day 58 ROLLBACK of 20261123120000_founder_authority_wildcard_and_audit_controls.sql. Returns the schema and privileges to the state after Day 45 + 45b + 45c.
-- Local/disposable use. NEVER run against a hosted database without a separate approval. It removes protection that 45d added; it does not touch Day 45, 45b or 45c.
BEGIN;
DROP TRIGGER IF EXISTS guard_wildcard_admin_roles ON public.admin_roles;
DROP TRIGGER IF EXISTS guard_wildcard_admin_users ON public.admin_users;
DROP TRIGGER IF EXISTS guard_wildcard_staff_invitations ON public.staff_invitations;
DROP TRIGGER IF EXISTS guard_reserved_audit_logs ON public.audit_logs;
DROP TRIGGER IF EXISTS guard_reserved_admin_actions ON public.admin_actions;
DROP FUNCTION IF EXISTS public.guard_wildcard_admin_roles();
DROP FUNCTION IF EXISTS public.guard_wildcard_admin_users();
DROP FUNCTION IF EXISTS public.guard_wildcard_staff_invitations();
DROP FUNCTION IF EXISTS public.guard_reserved_audit_logs();
DROP FUNCTION IF EXISTS public.guard_reserved_admin_actions();
DROP FUNCTION IF EXISTS public.staff_create_invitation(text, uuid, text, integer);
DROP FUNCTION IF EXISTS public.staff_revoke_invitation(uuid, text);
DROP FUNCTION IF EXISTS public.staff_revoke_admin(uuid, text);
DROP FUNCTION IF EXISTS public.staff_change_member_role(uuid, uuid, text);
DROP FUNCTION IF EXISTS public.staff_update_role_permissions(uuid, jsonb, text);
GRANT EXECUTE ON FUNCTION public.accept_staff_invitation(text, uuid, text), public.revoke_staff_access(uuid, uuid, text), public.change_staff_role(uuid, uuid, uuid, text, boolean), public.update_role_permissions(uuid, jsonb, uuid, text, boolean, jsonb) TO service_role;
GRANT INSERT, UPDATE, DELETE ON public.staff_invitations TO service_role;
GRANT TRUNCATE, TRIGGER, REFERENCES ON public.admin_actions TO service_role;
COMMIT;
