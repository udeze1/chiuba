# Day 36 — Stage 3.2a: database-derived administrator identity, additive LOCAL pilot (implementation report)

**Result: the pilot works on the disposable database and the database identifies the real administrator without trusting the backend's claims about that person.** One real defect (a fail-open permission check) was found by the tests in my own first version, fixed, and proven fixed (§8). Nothing outside the local disposable database was touched.

Labels: **[LOCAL]** verified locally by execution; **[SOURCE]** verified by reading code only; **[NOT TESTED]**; **[BLOCKED]** needs hosted Supabase.
Boundary statement: HEAD `2d383b8`, 0 staged, nothing committed/pushed/deployed. **No Chiuba-dev or production access; the Supabase CLI was not invoked; the prepared hosted checklist was not run; no hosted probe; no migration applied anywhere except the local disposable database `opfund_verify_d36` (built from the regenerated baseline); no credential rotated.** Old staff functions, authority records, founder seats, service-role privileges: unchanged (§10).

## 0. Continuity (done before changing anything)
Read: Day 35 report, evidence, prepared hosted checklist (not run) and manifest (22/22 OK); the preserved Day 26 design extract; Day 33/34 evidence (73/73, 113/113 OK); the operating-funds identity migration (`20261113120000`, proposed, never applied) and `userScopedClient.ts`; the actual schema (`admin_users.is_active` is a **nullable boolean, default true**; the application treats only `= true` as active: `requireAdmin` uses `.eq("is_active", true)`, `active_owner_count` uses `au.is_active`); the existing staff functions; the backend clients (`lib/supabase.ts`: one service-role client; `middleware/auth.ts`); `supabase/schema.ts` (generated types: **not regenerated**, see §11).
**Critical review of `operating_actor()` (not assumed correct):** it is a sound pattern (claims from `request.jwt.claims`, `authenticated`, `aal2`) but I did NOT copy it as is. Differences: (1) its UUID test `^[0-9a-fA-F-]{36}$` accepts 36 dashes, which then fails with a cast error instead of a refusal; mine is a canonical, non-nil UUID; (2) it does not check the actual database role, only the claim (mine requires both to be `authenticated`, rejecting contradictory contexts); (3) it ignores `exp` and anonymous sessions (mine requires a numeric future `exp` as defence in depth and refuses `is_anonymous`); (4) search path `public, pg_temp` vs mine `pg_catalog, public, pg_temp`; (5) it does not locate the administrator at all (separate helpers); mine resolves exactly one active row and a usable role. The proposed file was not modified.

## 1. Change inventory (all uncommitted)
| File | Kind | Purpose |
|---|---|---|
| `supabase/proposed/20261122090000_staff_identity_pilot.sql` (sha256 `729420ba…`) | NEW migration | precondition, unique index, `staff_actor()`, `staff_whoami()`, `staff_revoke_member()`, grants |
| `supabase/proposed/20261122090000_staff_identity_pilot.down.sql` (`cc36c6a5…`) | NEW | rollback |
| `backend/src/lib/forwardedUserRpc.ts` | NEW | forwards the user's own token with the publishable key; fails closed |
| `backend/src/routes/adminStaffIdentityPilot.ts` | NEW | `GET /admin/staff-identity/me`, `POST /admin/staff-identity/members/:adminUserId/revoke` |
| `backend/src/index.ts` | EDIT (2 lines, in a file already modified by earlier uncommitted work, which I preserved) | import + mount |
| `backend/tests/audit/sql/staff_identity_pilot.sql` | NEW test | 84 SQL checks |
| `backend/tests/security/forwarded-user-rpc.isolated.test.ts` | NEW test | 49 isolated checks |
| `backend/tests/audit/staff-identity-pilot.live.test.ts` | NEW test | 34 live HTTP checks |
| `backend/tests/isolation-manifest.json` | EDIT (2 entries added) | classify the new tests |
Not changed: every existing migration, function, grant, route, test and evidence file; the Day 25/28/33/34 tests; `.env` and every credential; `supabase/schema.ts`.

## 2. Pilot selection (explained before implementing)
`staff_whoami()` (ordinary action: any active administrator, read-only, returns exactly what the database derived) + `staff_revoke_member(p_admin_user_id, p_reason)` (authority-sensitive: the smallest state-changing staff function: one update and the two audit rows, no role-validation machinery). **Pilot boundary:** a target who holds a founder seat or a wildcard role is refused (`pilot_unsupported_target`), so founder seats and wildcard permissions are never touched; those stay on the legacy path until Stage 3.2b. Revoking a role-less administrator (the Day 33 recommended disposition) is allowed.

## 3. Identity helper design (`public.staff_actor()`)
No arguments; SECURITY DEFINER; owner `postgres` (the existing convention); `search_path = pg_catalog, public, pg_temp`; **EXECUTE for no API role** (PUBLIC, anon, authenticated, service_role all revoked); it is reached only through the two pilot functions. Order of checks, each failing with SQLSTATE 42501, message `staff identity not established` and a `DETAIL` reason code:
1. `no_verified_claims`: `request.jwt.claims` absent, unparsable, or not a JSON object. (PostgREST sets it only after verifying signature and expiry; **a decoded payload is never trusted by itself**; the helper reads no token.)
2. `wrong_role`: claim `role` must be the string `authenticated` **and** the real database role (`current_setting('role')`) must be `authenticated`: a contradictory pair, `service_role`, `anon`, the owner role, or no role is refused.
3. `bad_subject`: `sub` must be a string holding a canonical, non-nil UUID.
4. `aal2_required`: `aal` must be exactly the string `aal2` (missing, `aal1`, `AAL2`, number 2 refused).
5. `expired_or_no_exp` (defence in depth) and `anonymous_session` (`is_anonymous` true).
6. `not_active_administrator` / `ambiguous_administrator`: exactly one `admin_users` row with `user_id = sub AND is_active IS TRUE`.
7. `role_required`: role id not NULL, role exists, permissions a JSON object.
It returns the actor's admin id, user id, org, role and **current** permissions read from the database, plus the Stage 2 strict-wildcard flag. Nothing the caller sends can supply any of these. `auth.uid()` is not used (Day 35: the local stand-in returns NULL under PostgREST). **Compatibility with hosted `request.jwt.claims` is [BLOCKED], §11.**

## 4. Active-administrator uniqueness precondition
Index: `admin_users_one_active_per_user ON admin_users (user_id) WHERE is_active IS TRUE` (existing active semantics; inactive history rows unrestricted). Results (`uniqueness_precondition_*_RESULT.txt`):
* Disposable V (read-only): 234 rows, **0 active**, 234 inactive, `is_active` NULL 0, `user_id` NULL 0 (NOT NULL by schema), **0 duplicate active user_ids**, 0 users with more than one row.
* Fresh baseline database: empty: 0 conflicts.
* **Chiuba-dev: not inspected (forbidden this task).** The only evidence is Day 30's earlier authorised read-only result (5 active, `duplicate_person_rows: []`), which is a past observation, not re-run. **The migration protects itself:** if any two active rows share a user_id it raises an exception naming the offending `admin_users` ids and changes nothing (no merge, no deactivation). Tested **[LOCAL]** with a duplicate fixture: refused, both active ids named, the inactive history row not named, administrator-table fingerprint identical, no index, no function created (`precondition_duplicate_fixture_output.txt`). No conflict existed, so no record was touched.

## 5. Pilot function security and grants
* `staff_whoami()`: STABLE, SECURITY DEFINER, pinned search path. Returns admin id, user id, role id/name, strict-wildcard flag, the Boolean-true permission keys and `derived_from`.
* `staff_revoke_member(uuid, text)`: SECURITY DEFINER, pinned search path. Order: identity (`staff_actor()`) → permission → reason ≥ 10 chars → target `FOR UPDATE`, same organisation as the actor → not self (compared with the **derived** actor) → active → pilot boundary → one `UPDATE` → `audit_logs` row and `admin_actions` row, both with `actor_id` = the derived user id, `actor_type` staff, and metadata `{pilot: stage3_2a, identity: database_derived_verified_jwt, actor_admin_user_id}`. Permission = `manage_admins` held as Boolean `true` in the actor's CURRENT role, or a strict wildcard (the same semantics as `hasPermission`).
* **No parameter named actor / owner / founder / permission exists** (test G3). Business outcomes preserved (`reason_required`, `not_found`, `self_revocation_forbidden`, `already_revoked`).
* Grants **[LOCAL]** (`pilot_function_execute.txt`): `staff_actor`: no API role; `staff_whoami`, `staff_revoke_member`: `authenticated` only; `anon`, `PUBLIC`, `service_role`: no. The service role is denied even with a perfect set of claims (R-tests), and the service key alone denied over HTTP (live group 4).
* Ownership is the migration owner (`postgres`), consistent with the existing staff functions; creating a narrower owner role is out of scope. **Exposure note:** because `authenticated` may execute the pair, any signed-in customer can *call* them through the public API; they refuse in the database (tested: customer, nonexistent, inactive, role-less, aal1, forged) and the route returns a generic 403.

## 6. Backend token-forwarding trace (`lib/forwardedUserRpc.ts`, `routes/adminStaffIdentityPilot.ts`)
1. `/admin/staff-identity/*` is behind the existing guard chain (`/admin` path; `index.ts:1470` is after `installAdminGuards` at `:245`): valid JWT (`getUser`), active admin row with a role. **This is not what authorises the action.** **[SOURCE]**
2. The route calls `callAsSignedInUser(req, fn, args)` (`routes/…:13,21`). Arguments are exactly `{}` or `{p_admin_user_id, p_reason}`; nothing from the body/query/headers other than those two values is forwarded. **[LOCAL]** (isolated test sends hostile body/query/header fields; the captured request body is exactly the two arguments).
3. `bearerToken(req)` (`:20`) reads **only** `Authorization: Bearer <token>`; none → 401 `STAFF_IDENTITY_TOKEN_REQUIRED`, **nothing sent**.
4. `resolvePublishableKey()` (`:32`) requires `SUPABASE_PUBLISHABLE_KEY`; missing, an `sb_secret_` key, a key equal to the service-role key, or a JWT whose role is `service_role` → 503 `STAFF_IDENTITY_NOT_CONFIGURED`, **nothing sent**. It does **not** fall back to `SUPABASE_ANON_KEY` or the secret key.
5. A fresh `createClient(url, publishableKey, { global.headers.Authorization: "Bearer <user token>" })` (`:49`): apikey = publishable key, bearer = the user's own token. The shared service-role client (`lib/supabase.ts`) is **not imported** by either new file (source-guard test).
6. PostgREST verifies signature and expiry and sets `request.jwt.claims`; the function runs `staff_actor()`.
7. Errors: `42501` → 403 `STAFF_IDENTITY_REFUSED`; `PGRST301/302` → 401; anything else → 500 generic. Database messages and details are never returned; **no token, key or secret is logged** (isolated + live tests capture console/stdout/stderr). **[LOCAL]**
Real-request evidence: live groups 1–5 drive this exact path against a PostgREST that verifies signatures.

## 7. Tests: commands and exact counts
| Suite | Command | Result |
|---|---|---|
| SQL (84 checks, rolled back) | `psql -f backend/tests/audit/sql/staff_identity_pilot.sql` on `opfund_verify_d36` | **84 PASS / 0 FAIL** (`sql_tests_run3.log`) |
| Isolated forwarding + route | `npx vitest run tests/security/forwarded-user-rpc.isolated.test.ts tests/guard/guard.test.ts` | **73 passed** (49 + 24) |
| Live regression with the pilot installed | `day36_run.sh` phase R: Day 34 suite | **41 passed / 0 failed / 0 skipped** |
| Live pilot (real PostgREST) | `day36_run.sh` phase P: `staff-identity-pilot.live.test.ts` | **34 passed / 0 failed / 0 skipped** |
| Mutation control (live) | `day36_mutation_control.sh` | with the fail-open bug re-introduced: **2 failed / 32 passed** (exactly the "without manage_admins" and "cannot substitute authority" tests); real function restored, md5 identical |
| TypeScript regression set (17 files incl. wildcard, step-1 admin, operating-funds, guards, migration-integrity) | `npx vitest run …` | **421 passed / 0 failed** |
| `tsc --noEmit` | | **0 errors** |
Attempts kept as evidence, nothing concealed: SQL attempt 1 failed on a syntax error in my test file (my `$$` was mangled by a patching script); **SQL attempt 2: 73 PASS / 6 FAIL: it exposed the fail-open bug (§8)**; isolated attempt 1: 48/49 (a bug in my test helper: `undefined` triggered a default parameter).

### Required coverage map
* **Identity [LOCAL]:** genuine aal2 admin (SQL I1, live 1); missing token (live: 401, nothing sent; SQL I2); forged payload / wrong signature / expired / unsigned / garbage (live, 401 by PostgREST); missing/empty/malformed/nil/number/array subject (SQL I9–I15 + live); wrong database role: claims `service_role`, `anon`, role missing/non-string, token role `service_role`/`anon` signed with the real secret (SQL I5–I8, R-tests, live); missing aal, aal1, AAL2, numeric 2 (SQL I16–I19, live); exp missing/past/string (SQL I20–I22); anonymous session; forged actor/owner/founder/permission/metadata claims ignored (SQL I26).
* **Eligibility [LOCAL]:** valid admin; ordinary customer; nonexistent; inactive; revoked (refused immediately after the pilot revokes them: SQL A10, live); role-less; role with non-object permissions; duplicate active rows (index refuses the insert: SQL E7 + live; with the index removed inside a rolled-back transaction the helper still refuses: `ambiguous_administrator`, SQL E9).
* **Authority [LOCAL]:** authorised admin succeeds; manage_admins absent / explicitly false / string "true" denied; strict-false wildcard + explicit manage_admins allowed; wildcard owner allowed; substitution impossible (no such parameter: 42883 for named, extra positional and JSON arguments; PGRST202 over HTTP; forged claims; body/query/header fields ignored); owner/founder authority not obtainable; **audit actor = the authenticated subject** in `audit_logs` and `admin_actions` (SQL A7–A9, live group 3); service-role-only and service key + injected headers denied; injected claim headers cannot override verified claims (live: identity stays the token's subject).
* **Failure handling [LOCAL]:** missing context denies; a database error while auditing fails the call and leaves **no** partial write (trigger-induced failure: target still active, no audit row survives); every refused call wrote nothing (counts unchanged: SQL E6/A1f/F4, live).

## 8. The defect found, and why it matters
First SQL run: an administrator **without** `manage_admins` could revoke. Cause: `IF NOT (a.actor_is_wildcard OR a.actor_permissions -> 'manage_admins' = 'true'::jsonb)`: for a role lacking the key the lookup is NULL, the whole condition is NULL, and PL/pgSQL treats `IF NULL` as false, so the refusal did not fire (fail-open). Fix: `COALESCE(… , false)`; the `exp` check was also rewritten with a guarded `CASE` so a malformed `exp` cannot fail with a cast error. Regression tests added for the class (absent key, explicit false, string "true"). The live mutation control proves the live suite would also have caught it. This is exactly why "database independently checks permissions" had to be tested, not assumed.

## 9. Before/after schema and function fingerprints [LOCAL]
`schema_delta_final_vs_baseline.txt`: catalog fingerprint 5,115 → 5,121: **6 ADDED, 0 REMOVED, 0 CHANGED** (3 functions, 2 function grants for `authenticated`, 1 index); public functions 159 → 162: 3 added, **0 changed**. The test runs themselves changed nothing (`fingerprint_before_tests` = `fingerprint_after_tests`; functions identical). The six staff-related existing functions are **byte-identical to Chiuba-dev's recorded Day 32 definitions** (`old_functions_vs_chiuba_dev_day32.txt`). Note: my first post-migration capture (`fingerprint_after_migration.txt`) was taken before the fail-open fix, so it differs from the final one only in the pilot function bodies.

## 10. Old functions and unrelated work unchanged
`accept_staff_invitation`, `active_owner_count`, `change_staff_role`, `revoke_staff_access`, `update_role_permissions`, `is_wildcard_permissions`: identical bodies, owners, SECURITY DEFINER flags, search paths and grants. `20261110120000_staff_administration.sql` hash unchanged (`6f074a2b…`). Day 33 and Day 34 recorded source/baseline hashes: all OK. No founder seat, role, permission or administrator record changed (founder_positions: 0 rows before and after in the baseline database; roles/administrators created only by tests, deactivated, never deleted). Scheduler, reconciliation, ledger, financial-integrity code: untouched. Service-role privileges on every authority table: unchanged (revoking them is Stage 3.2c).

## 11. Known limitations (honest)
* **[BLOCKED] hosted compatibility:** that hosted PostgREST (14.5; local 12.2.3) sets `request.jwt.claims` with `sub`/`aal`/`exp`/`role` and `current_setting('role')` = `authenticated` inside the SECURITY DEFINER function; that the backend's opaque `sb_secret_`-era project accepts a **publishable key** as `apikey` while a user JWT is the bearer; that real staff tokens carry `aal2`, `exp`, and no `is_anonymous: true`; that the `authenticated` role can execute public functions as exposed. `SUPABASE_PUBLISHABLE_KEY` is not defined in `backend/.env` (I did not add or change any credential); until it is configured the routes answer 503 (fail closed).
* The requirement of a numeric future `exp` is stricter than PostgREST; hosted Supabase tokens always carry it, but that is **[UNVERIFIED]**.
* `DETAIL` reason codes are visible to a caller who talks to PostgREST directly (they confirm only the caller's own status, never anyone else's); the route returns none of them.
* **No concurrency design (Stage 3.3):** only the target row is locked; the actor row is not, so "actor revoked mid-request" is not yet decided under a lock; no advisory lock, no last-owner logic in the pilot (owners/seats are refused instead).
* The pilot route still runs behind the backend's `requireAdmin` (existing); the database decides regardless (live group 2 shows the DB refusing without it).
* `supabase/schema.ts` (generated types) was not regenerated (no access to Chiuba-dev); RPC calls are untyped, as the existing staff calls are.
* The migration lives in `supabase/proposed/`, so a baseline-built database does not contain it; the live runner applies it explicitly. Not recorded in any migration history.
* The Day 34 live test copy and the pilot live test both select the disposable database through `TEST_DB_NAME`/`testDb()` (allow-list `opfund_verify_<x>`).

## 12. Rollback plan (additive local pilot)
`20261122090000_staff_identity_pilot.down.sql` drops the two pilot functions, the helper and the unique index; no acknowledgement is needed because it only removes what was added (it returns active-administrator uniqueness to application-level enforcement). **Rehearsed [LOCAL]:** after the down script the catalog fingerprint is IDENTICAL to the fresh baseline build (5,115 entries) and all 159 public functions are identical; audit rows already written (metadata `stage3_2a`) stay (append-only). Backend rollback: remove the mount lines in `index.ts` and delete the two new source files; no other code references them.

## 13. Evidence manifest and status
`SHA256SUMS.txt` in this folder. Verified locally vs source-only vs not tested vs blocked are marked above. Completion criteria: additive pilot works **[LOCAL]**; identity derived from verified claims **[LOCAL: real PostgREST signature verification]**; forged / invalid / insufficient / service-role-only requests rejected **[LOCAL]**; database independently checks eligibility and permissions **[LOCAL]**; audit actor cannot be substituted **[LOCAL]**; unique-index precondition satisfied on the disposable databases **[LOCAL]** (Chiuba-dev not re-inspected); existing functions and founder records unchanged **[LOCAL]**; tests and `tsc` pass; evidence and hashes complete. **Stage 3.2b, Stage 3.3 and hosted verification were not started.**
