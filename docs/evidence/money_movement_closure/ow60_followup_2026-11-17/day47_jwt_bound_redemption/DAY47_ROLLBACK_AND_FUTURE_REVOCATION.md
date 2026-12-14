# Day 47: application rollback and the FUTURE legacy-grant revocation (documentation only; nothing here is applied)

## Application-level rollback (keeps founder protection)
The JWT-bound route changes ONLY `backend/src/routes/staffActivation.ts` and `backend/src/lib/forwardedUserRpc.ts` (+ tests). The database migrations (pilot + 20261123090000) are NOT touched by a rollback.
1. Revert those two source files to their previous content (previous route = `git show HEAD:backend/src/routes/staffActivation.ts`, which calls `accept_staff_invitation(text, uuid, text)` with the service role). Redeploy.
2. This is safe for founder protection: the legacy function was REPLACED by the Day 45 migration with a hardened body (derives nothing from the caller but verifies auth.users existence, confirmed email, auth-email = invitation email, founder_owner-only seats, one seat per user, per-user lock). The triggers and seat constraints are in the database and apply to every caller.
3. Never roll back by running the Day 45 `.down.sql` after a founder is seated: that restores the old functions and removes the triggers (see Day 46 section G). Fix forward instead.
4. While rolled back, the redemption is user-id-bound by the backend, not JWT-bound by the database: acceptable only temporarily.

## Future grant-revocation migration (NOT created, NOT applied; needs its own approval AFTER hosted verification of the JWT-bound route)
Preconditions: the Day 46 hosted identity probe passed; a real redemption through `staff_accept_invitation` succeeded on Chiuba-dev; the route has been in use with no fallback need.
```sql
BEGIN;
REVOKE EXECUTE ON FUNCTION public.accept_staff_invitation(text, uuid, text) FROM service_role;
COMMIT;
```
Rollback of that future migration: `GRANT EXECUTE ON FUNCTION public.accept_staff_invitation(text, uuid, text) TO service_role;` Note `staff_accept_core` stays callable by nobody; only `staff_accept_invitation(text)` (authenticated) and, until revoked, the legacy wrapper reach it.
Then also: remove the now-unused legacy wrapper in a later cleanup migration, and re-run the SQL suites on a throwaway database.

## Remaining references to the legacy function name
* `backend/src`: none (asserted by a static test).
* Database: the function itself (service_role EXECUTE retained as the rollback path).
* Tests/evidence: SQL suites (`founder_authority_protection.sql`, Day 25/36) call it directly on disposable databases; `tests/audit/admin-routes-http.live.test.ts` exercises the ROUTE (live, hosted-capable, NOT run today; it predates the JWT-bound route and needs the local rig + publishable key + real signed tokens to be updated and run).
