-- Rollback of 20261122090000_staff_identity_pilot.sql (Stage 3.2a). NOT APPLIED anywhere except local disposable databases.
-- The pilot is purely additive, so rolling it back only REMOVES what it added: it cannot weaken any existing boundary and needs no acknowledgement. It changes no data, no existing function and no existing grant.
-- Dropping the unique index returns active-administrator uniqueness to application-level enforcement only (the state before the pilot).
-- Audit and admin_actions rows written by staff_revoke_member are history and stay (append-only); their metadata marks them 'stage3_2a'.
BEGIN;
DROP FUNCTION IF EXISTS public.staff_revoke_member(uuid, text);
DROP FUNCTION IF EXISTS public.staff_whoami();
DROP FUNCTION IF EXISTS public.staff_actor();
DROP INDEX IF EXISTS public.admin_users_one_active_per_user;
COMMIT;
