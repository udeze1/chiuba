-- SECURITY: API roles (anon, authenticated) must hold NO privilege on any public table through the Data API.
--
-- FOUND 2026-11-06 (individual database-object audit, reproduced on a database built from the baseline, which is catalog-identical to Chiuba-dev):
--   * Supabase's default privileges gave anon / authenticated ALL privileges (including UPDATE) on 151 of 166 public tables. Row level security was on for all of them, but 14 policies allow a logged-in
--     customer to change their OWN row with no column restriction (profiles ALL, users UPDATE, authentication UPDATE, devices / identity_documents / notification_preferences INSERT, ...).
--   * Proof of impact (local, rolled back): as role "authenticated" with their own user id a customer could set profiles.kyc_tier 0 -> 3, kyc_status -> verified, account_status frozen -> active,
--     users.status suspended -> active, users.identity_state -> verified, authentication.otp_enabled -> false and authentication.recovery_email -> an attacker's address.
--     rules.ts reads profiles.kyc_tier to gate money limits, so this was a KYC / account-restriction bypass for anyone holding the app's public key and a normal login.
--   * Nothing legitimate uses these privileges: every backend client uses the service-role key (including createAuthClient, which only calls the Auth API), the mobile app and the dashboards have no
--     database client, and no auth hook sets the org_id claim the six *_org_access policies compare with. So revoking cannot change any working behaviour.
--
-- WHAT THIS DOES (privileges only; no data, no policy, no function, no table is changed):
--   1. anon and authenticated lose EVERY privilege on every public table and sequence (REVOKE ALL: version-independent, so PostgreSQL 17's extra MAINTAIN privilege goes too). Reads were also reachable:
--      customers could read their own sanctions-screening and KYC check rows (sanctions_checks_self_read, kyc_profiles_self_read ...) through the Data API, and nothing legitimate does.
--   2. New tables and sequences stop being granted to the API roles by default. service_role is untouched.
-- Defence in depth that remains: RLS on every table (now doubly closed: the table privilege is checked first).
-- ROLLBACK: 20261106100000_revoke_api_role_table_writes.down.sql (re-grants the previous Supabase defaults). Not a data change: safe to run either way.
-- STATUS: PROPOSED, NOT APPLIED to any hosted environment. Applying it to the shared Chiuba-dev database was declined by the environment's permission layer on 2026-11-06 and was not retried or worked around;
-- it needs the founder's explicit go. It is tested on a real PostgreSQL engine (see tests/security/api-role-write-privileges.isolated.test.ts) and on a locally built database.
-- PRODUCTION HAS NOT BEEN CHECKED OR CHANGED: it must be audited and given the same change before real customers are onboarded (register: launch blocker B-SEC-01).
-- APPLY (when approved):  supabase db query --linked -f supabase/proposed/20261106100000_revoke_api_role_table_writes.sql   then   supabase migration repair --status applied 20261106100000   (move the file to supabase/migrations/ first).

BEGIN;
SET LOCAL lock_timeout = '10s';

REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon, authenticated;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM anon, authenticated;

ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM anon, authenticated;
-- the platform's own role may also hold default privileges; clear them where this session is allowed to (fail-soft: a managed role may not be alterable here)
DO $$ BEGIN
  ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public REVOKE ALL ON TABLES FROM anon, authenticated;
  ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public REVOKE ALL ON SEQUENCES FROM anon, authenticated;
EXCEPTION WHEN OTHERS THEN RAISE NOTICE 'default privileges of supabase_admin not changed here: %', SQLERRM;
END $$;

COMMIT;
