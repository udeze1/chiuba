-- Day 56 ROLLBACK of 20261123100000_founder_truncate_and_seat_write_guard.sql. Restores the exact previous service_role privileges and removes the TRUNCATE guards.
-- Local/disposable use. NEVER run against a hosted database without a separate approval. (Unlike the Day 45 rollback, this one does not remove founder protection that already exists: it only returns to the Day 45 state.)
BEGIN;
DROP TRIGGER IF EXISTS guard_founder_positions_truncate ON public.founder_positions;
DROP TRIGGER IF EXISTS guard_founder_admin_users_truncate ON public.admin_users;
DROP TRIGGER IF EXISTS guard_founder_admin_roles_truncate ON public.admin_roles;
DROP FUNCTION IF EXISTS public.guard_founder_truncate();
GRANT INSERT, UPDATE, DELETE, TRUNCATE, TRIGGER, REFERENCES ON public.founder_positions TO service_role;
GRANT TRUNCATE, TRIGGER, REFERENCES ON public.admin_users, public.admin_roles TO service_role;
COMMIT;
