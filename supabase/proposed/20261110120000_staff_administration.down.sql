-- Rollback of 20261110120000_staff_administration.sql. Drops the functions and the invitation / founder-seat tables. The five role templates are KEPT if any member holds one (removing a role in use would break
-- access); unused templates are removed. Audit and admin_actions rows written by these functions are history and stay (append-only).
BEGIN;
DROP FUNCTION IF EXISTS public.update_role_permissions(uuid, jsonb, uuid, text, boolean, jsonb);
DROP FUNCTION IF EXISTS public.change_staff_role(uuid, uuid, uuid, text, boolean);
DROP FUNCTION IF EXISTS public.revoke_staff_access(uuid, uuid, text);
DROP FUNCTION IF EXISTS public.accept_staff_invitation(text, uuid, text);
DROP FUNCTION IF EXISTS public.active_owner_count();
DROP TABLE IF EXISTS public.staff_invitations;
DROP TABLE IF EXISTS public.founder_positions;
DELETE FROM public.admin_roles r WHERE r.name IN ('founder_owner', 'operations', 'finance_reconciliation', 'compliance_investigation', 'read_only_auditor') AND NOT EXISTS (SELECT 1 FROM public.admin_users au WHERE au.role_id = r.id);
COMMIT;
