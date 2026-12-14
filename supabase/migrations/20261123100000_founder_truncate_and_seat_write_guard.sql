-- Day 56: FOUNDER AUTHORITY PROTECTION, CORRECTION "45b". PROPOSED. NOT APPLIED anywhere (tested on local disposable databases only). Requires 20261123090000_founder_authority_protection (Day 45).
--
-- WHY (found in the Day 56 design review of the Day 45 file against the hosted grants; reproduced on a disposable database, evidence in day56_day45_preflight_and_review/):
--  GAP 1  Row triggers never fire on TRUNCATE, and the hosted service_role holds TRUNCATE on founder_positions, admin_users and admin_roles. With a founder seated, `TRUNCATE public.admin_roles CASCADE` (or TRUNCATE
--         public.founder_positions) removes the seat, the founder and every administrator while bypassing every Day 45 guard.
--  GAP 2  The Day 45 guards validate a seat HOLDER but not HOW a seat is claimed. service_role holds INSERT/UPDATE on founder_positions, so a direct REST write with the service key can seat any administrator that holds a
--         founder_owner role row (reproduced: a second founder seated with no invitation). The backend never writes founder_positions directly (it only reads it); the seat is claimed by the SECURITY DEFINER redemption function.
--
-- WHAT THIS DOES (smallest correction; no function body, signature or existing trigger of Day 45 is changed):
--  1. statement-level BEFORE TRUNCATE guards on founder_positions, admin_users and admin_roles: refused while ANY founder seat is occupied (nothing to protect otherwise). The same pattern as the audit tables' no-truncate guards.
--  2. least privilege on the seat table: service_role keeps SELECT only on founder_positions (INSERT/UPDATE/DELETE/TRUNCATE/TRIGGER/REFERENCES revoked). Seats are written only by the owner-run functions (staff_accept_core) and by the database owner.
--  3. least privilege on admin_users and admin_roles: TRUNCATE, TRIGGER and REFERENCES revoked from service_role (SELECT/INSERT/UPDATE/DELETE are kept: existing tests and operator tooling use them; every row-level founder guard still applies).
--
-- NOT CHANGED: anon and authenticated already hold no privilege on these tables. BREAK-GLASS is unchanged: the DATABASE OWNER can still disable the guard triggers in a deliberate, reviewed maintenance step.
-- ROLLBACK: supabase/proposed/20261123100000_founder_truncate_and_seat_write_guard.down.sql (restores the exact previous privileges and removes the guards).
BEGIN;

DO $pre$
BEGIN
  IF to_regprocedure('public.guard_founder_positions()') IS NULL THEN RAISE EXCEPTION 'Refusing: Day 45 (20261123090000_founder_authority_protection) must be applied first.' USING ERRCODE = 'P0001'; END IF;
END
$pre$;

CREATE OR REPLACE FUNCTION public.guard_founder_truncate() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.founder_positions WHERE status = 'assigned') THEN
    RAISE EXCEPTION 'founder_protected: the tables that hold founder authority cannot be truncated while a founder seat is occupied' USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END $$;
COMMENT ON FUNCTION public.guard_founder_truncate() IS 'Day 56 (45b): statement-level TRUNCATE guard for founder_positions, admin_users and admin_roles. Not executable by any API role.';

CREATE TRIGGER guard_founder_positions_truncate BEFORE TRUNCATE ON public.founder_positions FOR EACH STATEMENT EXECUTE FUNCTION public.guard_founder_truncate();
CREATE TRIGGER guard_founder_admin_users_truncate BEFORE TRUNCATE ON public.admin_users FOR EACH STATEMENT EXECUTE FUNCTION public.guard_founder_truncate();
CREATE TRIGGER guard_founder_admin_roles_truncate BEFORE TRUNCATE ON public.admin_roles FOR EACH STATEMENT EXECUTE FUNCTION public.guard_founder_truncate();

REVOKE ALL ON FUNCTION public.guard_founder_truncate() FROM PUBLIC, anon, authenticated, service_role;

-- least privilege: the seat table is written only by the owner-run redemption function (and the database owner); the application credential can read it
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, TRIGGER, REFERENCES ON public.founder_positions FROM PUBLIC, anon, authenticated, service_role;
-- the application credential has no business truncating or attaching triggers to the administrator tables
REVOKE TRUNCATE, TRIGGER, REFERENCES ON public.admin_users, public.admin_roles FROM PUBLIC, anon, authenticated, service_role;

COMMIT;
