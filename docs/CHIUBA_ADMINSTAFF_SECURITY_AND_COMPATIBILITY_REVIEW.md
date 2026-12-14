# Review: main-tree `adminStaff.ts` versus the integration branch (2026-11-29)

**Review only. The integration branch was not changed** (HEAD `faac0ec`, clean). To test the main-tree version I temporarily placed it and its tests in the integration worktree (uncommitted), ran the tests and restored the worktree exactly. Hosted access was read-only.

## 1. The two versions
| | Integration branch (lineage) | Main tree |
|---|---|---|
| Size | 128 lines, almost identical to the base 396f25e | 149 lines, plus `lib/forwardedUserRpc.ts` (already integrated in faac0ec) |
| How authority-changing actions work | the BACKEND (service-role client) calls database functions `revoke_staff_access`, `change_staff_role`, `update_role_permissions` passing `p_actor` (the user id) and `p_actor_is_owner` (computed in Node) and writes `staff_invitations` directly | the DATABASE derives who is acting: the caller's own access token is forwarded to `staff_create_invitation`, `staff_revoke_invitation`, `staff_revoke_admin`, `staff_change_member_role`, `staff_update_role_permissions`; the route sends no actor, owner flag or permission claim |
| Founder invitations | route can request a founder seat | refused at the route; seats only through the database-owner bootstrap |
| Policy lookup failure | falls through | fails closed (HTTP 503) |
| Error text | database messages returned | stable messages only; codes logged |

## 2. The decisive compatibility finding (Chiuba-dev, read-only)
The installed identity and founder-authority migrations (20261122090000, 20261123090000 to 20261123120000) have already removed the old path:
- `change_staff_role` and `revoke_staff_access` exist but **`service_role` can no longer execute them**; `update_role_permissions` is no longer present; the new `staff_*` functions are executable by `authenticated` only (and not `anon`, not `service_role`).
- `service_role` has **no table privilege at all on `staff_invitations`** except SELECT on twelve safe columns (the token hash is hidden); no INSERT or UPDATE.
**Therefore the lineage `adminStaff.ts` cannot work against Chiuba-dev for invitations (create, revoke), member revocation, role change or permission edits: each would fail with a permission error (HTTP 500).** The main-tree version matches the installed database (its list reads use exactly the granted columns).

## 3. Security assessment of the main-tree version
| Area | Evidence | Verdict |
|---|---|---|
| Server-side authorization | route gate `hasPermission(manage_admins)` on every route (kept); mounted behind the admin guard (valid JWT, active admin row, second factor, rate limit); the database functions re-check `manage_admins` themselves | sound |
| JWT-bound identity | `callAsSignedInUser` takes the token only from the `Authorization` header already validated by the auth middleware, uses only the project's publishable key and REFUSES a missing key, a key equal to the service-role key, an `sb_secret_` key or a JWT whose role is `service_role`; it never imports the service-role client; `staff_actor()` in the database requires a PostgREST-verified claim object, a claim role AND database role both `authenticated`, `aal2`, a matching active admin row | sound |
| Fail-closed | no token 401; refused 42501 to 403; check violation to 400; expired or invalid token to 401; transport or unknown error to 500 with no database text; funding-policy lookup failure to 503 | sound |
| Privilege escalation | least privilege (cannot grant a permission not held), only an owner can create or change an owner, last active owner protected, no self change or self revocation, founder roles and wildcard authority only by database-owner session, malformed wildcard values refused at the route and by a database constraint; the route cannot name an actor or owner flag, so a tampered request body cannot raise authority | no escalation path found in the route; see residual risks |
| Compatibility with workflows | invitations (create, revoke, list), revocation, role change, permission edit all supported; list reads still use the service-role client with explicit columns (documented in the file; they match the granted columns) | compatible with the installed database |
| Test coverage | with the main-tree version and the main-tree tests: `founder-authority-routes`, `wildcard-backend-surfaces`, `wildcard-write-validation`, `operating-funds-role-management`, `frozen-debit-authority`, `forwarded-user-rpc` (token missing, rejected, expired, refused, key-looks-secret, rejected-by-constraint): **164 passed, 1 failed**; `staff-reads-hardening`: **16 passed**. The one failure is a missing FILE, not behaviour: the test reads `supabase/proposed/20261126130000_frozen_debit_role_seed.sql`, a main-tree-only proposal file that the integration branch does not carry. Against the LINEAGE `adminStaff.ts` these tests fail (30 failures earlier), as expected. Live tests (`admin-authority-routes.*.live`, `staff-identity-pilot.live`, `staff-activation-jwt-redemption.live`) need a database and were not run |

## 4. Residual risks and limits (stated, not hidden)
1. **The Operating Funds policy is enforced in the route only.** The objects that would enforce it in the database (`guard_protected_funding_grants` and the funding functions in the deferred migration 20261113120000) are NOT installed on Chiuba-dev. An administrator holding `manage_admins` who calls `staff_change_member_role` or `staff_create_invitation` directly through the API with their own token would bypass the route-level funding-role refusal. This predates this review and is the recorded D-MF-29 control gap; it is not made worse by adopting the file.
2. List endpoints (members, positions, invitations) are service-role reads behind the route permission (accepted and documented by the author; replacing them needs a new database read function and a migration).
3. Live tests not run; the fixture-file mismatch above needs `supabase/proposed/20261126130000_frozen_debit_role_seed.sql` brought into the branch or the test pointed at it.
4. I did not execute any staff route against Chiuba-dev.

## 5. Recommendation
**ADOPT the main-tree `adminStaff.ts`, together with its six authority tests plus `staff-reads-hardening`, as one separately reviewed commit on the integration branch**, because (a) the lineage version cannot function against the installed database, (b) the main-tree version is strictly more restrictive and database-authoritative, and (c) its tests pass. Conditions: bring the one proposal file the frozen-debit test reads, keep the Operating Funds policy gap (risk 1) visible as an open finding, and run the live staff-identity tests on a disposable database before any reliance. **Nothing has been integrated; this needs your approval.** Proposed approval wording: "I approve integrating the main-tree `backend/src/routes/adminStaff.ts` and its authority tests (founder-authority-routes, wildcard-backend-surfaces, wildcard-write-validation, operating-funds-role-management, frozen-debit-authority, staff-reads-hardening) into `integration/release-candidate-1` as one local commit, with the proposal file `supabase/proposed/20261126130000_frozen_debit_role_seed.sql`."
