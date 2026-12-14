# Day 38: A1 read-only Chiuba-dev preflight and migration integrity review

Date 2026-11-20. HEAD `2d383b8`, 0 staged, 47 tracked-modified and 101 untracked paths, all preserved. Day 36 sums 70/70 OK; Day 37 sums 13/13 OK.

## Verdict: **A2 BLOCKED** (no defect found; the hosted evidence A2 needs could not be obtained)

**No connection to Chiuba-dev or production was made.** A1 authorises read-only inspection but forbids the Supabase CLI, the only method this project has for hosted SQL. No database password or read-only role exists in the repository, and the service-role key is neither authorised for this nor able to read catalogs. The instruction was to stop before connecting if read-only cannot be guaranteed, so I did. Everything below is offline analysis.

## Item results
| Item | Status | Where |
|---|---|---|
| Preserve work; Day 36 70-file sums; Day 37 sums; HEAD | **PASS** | above, file 10 |
| Day 36 vs Day 37 "discrepancy" | **PASS (resolved)**: Day 37's "never executed" referred to the *preflight query file*, not the migration | file 02 |
| Exact tested migration identified | **PASS**: `supabase/proposed/20261122090000_staff_identity_pilot.sql`, sha256 `729420ba…0b27`; down `cc36c6a5…3527` | file 02 |
| Tested = proposed, down preserved, no edit after testing | **PASS** (same single file; last edit 14:06:20, before the final apply 14:07:26; function-body md5s computed from today's file equal the recorded tested ones). Caveat: no whole-file hash was written at apply time | file 02 |
| Active administrator count, duplicates (with ids), NULL/invalid user ids | **UNVERIFIED / BLOCKED** (not queried). NULL excluded by schema (`user_id NOT NULL`) in the baseline | file 03-06 |
| Pilot objects absent on hosted | **UNVERIFIED** (absent in the baseline) | file 03-06 |
| Schema matches migration assumptions | **PASS against the baseline** (every column the migration and snapshot use exists); **UNVERIFIED on hosted** | file 03-06 |
| TOTP aggregate readiness | **UNVERIFIED** | file 03-06 |
| Functions, indexes, grants, owners on hosted | **UNVERIFIED** (query prepared: Day 38 addendum) | file 07 |
| Before-snapshot (7 areas) and its hash | **BLOCKED**: none taken, none invented | file 03-06 |
| Prepared SQL is read-only | **PASS** (inspected statement by statement; keyword scan; read-only transaction) | file 03-06 |
| Ownership and execute rights of the 3 pilot functions | **PASS** from the migration text and local evidence; hosted owner **UNVERIFIED** | file 07 |
| `staff_actor` callable directly by an API role | **PASS (no)**: no API role may execute it | file 07 |
| `staff_whoami` / `staff_revoke_member` callable directly through PostgREST | **FINDING: yes, by any signed-in token** (gated inside) | file 07 |
| `staff_revoke_member` guarded by verified identity, aal2, current permissions, ordinary-target limits | **PASS** (local: 84 SQL checks, 34 live tests, mutation control) | file 07 |
| Can it affect founder-seat holders / wildcard holders | **PASS (no): refused.** Other staff (including other `manage_admins` holders) **can** be revoked; no hierarchy rule, same as the legacy route's permission check | file 07 |
| Audit writes and failure handling atomic | **PASS** (single function transaction; Day 36 proves no partial write) | file 07 |
| Migration operational safety (index semantics, objects, definer/search_path, replacement, data, lock) | **PASS**; one LOW observation: `CREATE OR REPLACE` would silently replace a same-named function if one existed on hosted (mitigated by the "absent" check just before apply) | file 08 |
| Down script restores prior state; cannot destroy data | **PASS (local)**; consequences: later callers of `staff_actor` would fail closed, dropped index loses the structural guarantee, rollback does not reactivate a revoked admin or delete audit rows | file 08 |
| Hosted rollback | **UNVERIFIED** | file 08 |

## The mandatory A2 gate: a write function reachable directly by `authenticated`
Yes, `staff_revoke_member` is. Exact risk, in plain terms: a signed-in user who is **not** an aal2 administrator with `manage_admins` (or wildcard) is refused. A stolen live aal2 staff token could deactivate ordinary staff by calling the database API directly, skipping the backend's rate limits and request logging. It could do the same through the backend today, so it is not a new capability. It cannot touch owners, founder seats, money or permissions, and the database audits every success with the verified actor. On Day 30's data only 2 wildcard holders could pass the gate, and only 3 role-less records could be targeted (stale; recheck).
**Recommendation (grants not changed):** apply the exact tested file, then in the same sitting remove `authenticated`'s EXECUTE on `staff_revoke_member` (a separately approved, reversible one-line statement, **rehearsed locally first**), because the hosted probe needs only `staff_whoami` and nothing needs the revoke function until Stage 3.2b. If you would rather accept the small exposure, record that as your decision.

## Corrections to earlier statements
* My Day 36 report said Day 30 "found no duplicates". **That is not supported:** Day 30's table lists 5 active record ids without user ids, so uniqueness per person cannot be derived from it. Treat duplicates as **unknown** until the query runs. (Day 36/37 files are unedited; this is the correction of record.)
* Day 37's sentence "the new SQL file was not executed even locally" meant the preflight query file, not the migration.

## What it takes to unblock
Name an access method with a server-side read-only guarantee, for example: allow the CLI `db query --linked` for **read-only SQL only** (every statement in `BEGIN READ ONLY … ROLLBACK`, project identity confirmed first, as Days 7/30/32), or provide a read-only DB role. Then A1 proper runs Day 37 section M and W-0 plus the Day 38 addendum (prepared, not run), and I report again.

## Boundaries
Not done and not crossed: no hosted connection, no migration applied (up or down), no identity probe, no secret-key control, no write SQL, no credential/key/env change, no MFA action, no token refresh, no admin/role/permission/founder-seat change, no schema change, no production access, no Day 36/37 file modified, nothing committed/staged/pushed/deployed, Stage 3.2b/3.3 not started.

## Files
`02_MIGRATION_HASH_COMPARISON_AND_PROVENANCE.md` · `03_to_06_HOSTED_PREFLIGHT_RESULTS_NOT_OBTAINED.md` · `07_DIRECT_RPC_GRANT_AND_EXPOSURE_ANALYSIS.md` · `08_MIGRATION_AND_ROLLBACK_SAFETY_REVIEW.md` · `09_A2_READINESS_RECOMMENDATION.md` · `10_COMMANDS_EXECUTED_AND_READ_ONLY_CONFIRMATION.md` · `a1_addendum_owner_defacl_PREPARED_NOT_RUN.sql` · `SHA256SUMS.txt`.

**A2 BLOCKED**: blockers B-1 (no approved read-only access method), B-2 (uniqueness unverified), B-3 (no before-snapshot), B-4 (hosted owner/privileges/TOTP unverified), B-5 (founder decision on the write-function grant). Stopped; waiting for explicit founder direction.
