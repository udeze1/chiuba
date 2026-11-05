-- Stage 3B Area 1: LEAST-PRIVILEGE PLAN for the leftover verification-run admin accounts on Chiuba-dev (pjvspgmciblnmmulkena). NOTHING IN THIS FILE HAS BEEN EXECUTED against any database.
-- Dependency analysis (2026-11-05): the repository's verify_* scripts create a NEW admin user on every run (createAdmin / admin_users INSERT) under a shared role and never remove it, so the accounts are accumulated leftovers.
-- No script, test, CI job or document refers to a specific leftover account by id or e-mail. What the scripts DO depend on is the ROLE: e.g. verify_suspense_deletion_recovery_reversal.ts and verify_chiuba_operating_mfb_mirror.ts
-- throw if role risk_officer lacks reverse_transactions; verify_layer20 / verify_maintenance_mode / verify_operational_intelligence read risk_officer's manage_system. Therefore:
--   * do NOT strip permissions from the ROLE risk_officer (its powers are the seeded definition of that function and the scripts need them);
--   * the least-privilege action is on the ACCOUNTS: deactivate the leftovers (reversible). Audit rows that reference them stay (admin_actions is append-only).
-- Authorisation: no written test-account management rule exists in the repository, and deactivating shared-environment admin accounts is an operational/security decision, so this stays a PLAN until the founder authorises it.
-- Safety properties of the statement below: only accounts that are recognisably test (e-mail on a '.test' domain) AND not holding the developer-edition role; never a wildcard-role account that is NOT recognisably test;
-- reversible (is_active); the next verification run simply creates fresh accounts as it always has.

-- 1. PREVIEW (read-only): what would be deactivated, by role
SELECT r.name AS role, count(*) AS accounts_to_deactivate
FROM public.admin_users u
JOIN public.admin_roles r ON r.id = u.role_id
JOIN auth.users a ON a.id = u.user_id
WHERE u.is_active AND a.email ILIKE '%.test' AND r.name <> 'dev_edition_super_admin'
GROUP BY r.name ORDER BY 2 DESC;

-- 2. THE ACTION (NOT EXECUTED) - uncomment only after authorisation; roll back with the reverse UPDATE shown below
-- UPDATE public.admin_users u SET is_active = false
-- FROM public.admin_roles r, auth.users a
-- WHERE r.id = u.role_id AND a.id = u.user_id AND u.is_active AND a.email ILIKE '%.test' AND r.name <> 'dev_edition_super_admin';
-- ROLLBACK STATEMENT: UPDATE public.admin_users SET is_active = true WHERE id IN (<ids saved from the preview run>);   -- capture the ids BEFORE running the action

-- 3. VERIFY AFTER (read-only): no active account remains that is recognisably test, and the two non-test accounts are untouched
-- SELECT count(*) FILTER (WHERE a.email ILIKE '%.test') AS test_still_active, count(*) FILTER (WHERE a.email NOT ILIKE '%.test') AS non_test_active FROM public.admin_users u JOIN auth.users a ON a.id = u.user_id WHERE u.is_active;
