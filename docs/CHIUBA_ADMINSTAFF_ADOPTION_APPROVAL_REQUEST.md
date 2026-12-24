# Approval request 1 of 4 — adopt main-tree `adminStaff.ts` (NOT integrated; 2026-11-29)

Review: `CHIUBA_ADMINSTAFF_SECURITY_AND_COMPATIBILITY_REVIEW.md`. Source diff (integration branch to main tree, 280 lines, about 150 added lines): `docs/evidence/money_movement_closure/stage4_session_a/adminStaff_main_vs_integration.diff`.

## Exact files
| File | Main-tree SHA-256 | State on `integration/release-candidate-1` (HEAD faac0ec) |
|---|---|---|
| backend/src/routes/adminStaff.ts | 7bbf62bb7e3d6321f97b0a4697e370cd56bbedbc1c89ef9017916d8d775d81b4 | differs (branch: 999e62cfee06549c33ee8eea639b6b8a2bbc2391053f7ca9c65c4488eb26ee55) |
| backend/tests/audit/founder-authority-routes.isolated.test.ts | 58927ce7b929c730fa6a515a92971880bdf054ae992998da18915ff702ff495e | differs |
| backend/tests/security/wildcard-backend-surfaces.isolated.test.ts | b618ba928511023c5f1397e532cc21ee5fd9a8111ab39e1da1067ba1401e17f3 | differs |
| backend/tests/security/wildcard-write-validation.isolated.test.ts | 085668992f7659e44964c107fd6e758cbeea2c8c83236a0c9f8b531f816f6f3b | differs |
| backend/tests/security/operating-funds-role-management.isolated.test.ts | 5f825f344852333ab5461ccb74abac10a5a74864854fb7f52ac1d30ec1e51f8d | differs |
| backend/tests/security/frozen-debit-authority.isolated.test.ts | 3a48dbcb570ea0e9ebfcafe799f0f428d463be17100c493cd5a9bb0fadee6525 | differs |
| backend/tests/security/forwarded-user-rpc.isolated.test.ts | 6d3821df2c3d679e5fd401e0c5384ab2976a3b2304323d2619d877b860a17eeb | differs |
| backend/tests/security/staff-reads-hardening.isolated.test.ts | 2f0706af6be15e1dc711c12988adbda117f1e28e315546a8b3349984762cfc48 | absent |
| supabase/proposed/20261126130000_frozen_debit_role_seed.sql (fixture read by the frozen-debit test; a proposal file, not a migration, not applied anywhere) | 80602ecefd9dace95ffd5bd3b72aec5076c5e4606368a174163328842eff1a8c | absent |

`lib/forwardedUserRpc.ts` is identical on both except line endings; no change needed.

## What the diff does
Replaces "the server tells the database who is acting" (actor id and owner flag sent from Node with the service-role key, direct writes to `staff_invitations`) with "the database learns who is acting from the administrator's own signed-in token" (`staff_create_invitation`, `staff_revoke_invitation`, `staff_revoke_admin`, `staff_change_member_role`, `staff_update_role_permissions`). It also adds: refusal of founder-role invitations at the route, a fail-closed 503 when the funding-policy lookup fails, stable error messages instead of database text, and explicit-column list reads matching the privileges Chiuba-dev already grants. It is required because Chiuba-dev already removed the old path (legacy staff functions not executable by service_role; no INSERT/UPDATE on `staff_invitations`).

## What it touches / does not touch
Touches one route file, seven test files and one proposal fixture, on a LOCAL branch only. Does not touch the database, hosted data, money movement, frozen financial logic, `.env`, any other route. No deployment.

## Verification already done (uncommitted trial, restored afterwards)
164 passed / 1 failed (the failure is the missing fixture above) plus staff-reads-hardening 16/16. After adoption I will re-run the full set and report any result other than all-pass without committing.

## Residual risks adoption does NOT fix (stay open)
1. Operating Funds funding-role policy is enforced in the route only (database guard migration 20261113120000 not installed): D-MF-29.
2. Live staff-identity tests (`staff-identity-pilot.live`, `staff-activation-jwt-redemption.live`, `admin-authority-routes.*.live`) not run; they need a disposable database.
3. List endpoints remain service-role reads behind the route permission.

## Proposed founder approval wording
"I approve integrating the main-tree backend/src/routes/adminStaff.ts (SHA-256 7bbf62bb7e3d6321f97b0a4697e370cd56bbedbc1c89ef9017916d8d775d81b4), the seven authority test files and the fixture supabase/proposed/20261126130000_frozen_debit_role_seed.sql listed in docs/CHIUBA_ADMINSTAFF_ADOPTION_APPROVAL_REQUEST.md into the local branch integration/release-candidate-1 as ONE commit, followed by a re-run of those tests. No push, no merge, no deployment, no database change. Residual risks 1 to 3 stay open."
