# 05. Migration-readiness checklist (PREPARED; nothing queried, nothing applied)

Artifact under review: `supabase/proposed/20261122090000_staff_identity_pilot.sql` (sha256 `729420ba…0b27`) and `.down.sql` (sha256 `cc36c6a5…3527`). Both re-hashed today and equal to the Day 36 values. Status key: **KNOWN** (from existing evidence), **TO CHECK** (needs the approved read-only query), **DECISION**.

## A. What the migration does on hosted (so the founder can judge the write)
One transaction: (1) a precondition that **refuses** and names ids if two active admin rows share a user; (2) one partial unique index on `admin_users(user_id) WHERE is_active IS TRUE`; (3) three functions `staff_actor` (no API role may execute), `staff_whoami` and `staff_revoke_member` (`authenticated` only). No existing object, row, grant, role or founder seat is touched. The migration never `ALTER`s or `DROP`s anything that exists (the down script drops only what the up script created).

## B. Readiness checks
| # | Check | How | Needed result | Status |
|---|---|---|---|---|
| B1 | No person has two ACTIVE admin rows | SQL `m1_people_with_more_than_one_active_admin_row` | **0**. If not 0: STOP. The migration would refuse by itself and change nothing. Do not merge or deactivate anything to make it pass | TO CHECK (Day 30 saw none; Day 36 did not re-inspect Chiuba-dev) |
| B2 | `is_active` semantics match | `m2_admin_users_is_active`; and `m1_admin_rows_with_null_is_active` | boolean, nullable, default true (as in the baseline). NULL rows are *not active* in the app and are excluded by the index predicate | KNOWN from baseline; TO CHECK on hosted |
| B3 | Baseline objects present | `m2_is_wildcard_permissions_exists`, `m2_wildcard_check_constraint_present`, `m2_tables_present` | all true | TO CHECK |
| B4 | Stage 2 migrations present | `m2_stage2_migrations_recorded` | both `20261121090000`, `20261121100000` | KNOWN (applied Day 32); TO CHECK |
| B5 | Pilot not already present | `m3_*`, `m2_pilot_migration_recorded` | none present, 0 recorded | TO CHECK |
| B6 | Version ordering | the new version `20261122090000` is later than every applied version | yes | KNOWN (Day 32 head was `20261121100000`); TO CHECK against the migration table |
| B7 | PostgREST/hosted compatibility | the migration itself is plain PostgreSQL (partial index, plpgsql, SECURITY DEFINER with pinned `search_path`). The *runtime* assumption (claims, role, key behaviour) is what the probe tests | n/a for the DDL | PostgREST 14.5 observed on Day 35; claim propagation **UNVERIFIED** |
| B8 | `authenticated` can execute exposed `public` functions | the grant is explicit; the migration verifies nothing at runtime | `m3_pilot_grants` after apply shows anon/service_role false, authenticated true for whoami/revoke, all false for `staff_actor` | TO CHECK after apply |
| B9 | Index build blocks writes briefly | `CREATE UNIQUE INDEX` takes a SHARE lock on `admin_users` (a small table) for the duration of the build; reads continue | acceptable; run when no staff action is in flight | KNOWN (PostgreSQL behaviour) |
| B10 | The backend's existing `admin_users` writers still work | the index only forbids a second *active* row per user; the app never creates one (Day 35), invitations create new users' rows | no conflict expected; **an unexpected unique-violation after apply is a rollback trigger** | KNOWN (source); not exercised hosted |
| B11 | Old staff functions unchanged | `m3_old_staff_functions_md5` before = after, and equal to the Day 32 md5s | identical | KNOWN locally (Day 36 §10); TO CHECK hosted |

## C. DECISION for the founder (the one that decides what hosted will contain)
The prepared probe calls `staff_whoami()`, which exists only after the migration. Options:
1. **Apply the Day 36 file as is (recommended).** The tested artifact, byte-for-byte (hash recorded). It also installs `staff_revoke_member`, which on hosted is callable only by a verified **aal2 active administrator holding `manage_admins` (or a strict wildcard)**, only against **ordinary** targets (founder-seat holders and wildcard-role holders are refused). Nothing in the deployed backend calls it. No other code path reaches it.
2. **A reduced migration with only the index, `staff_actor` and `staff_whoami`.** Smaller hosted footprint, but it is a *new, different artifact* that must be written, tested locally again and hashed (a separate task); the Day 36 evidence would then not describe what runs on hosted. Not prepared here, because Day 37 must not modify the Day 36 implementation.
3. **Do not apply anything yet.** Then no hosted identity probe is possible. Nothing is learned about hosted claim propagation.

## D. Rollback
* Tested locally (Day 36): the down script drops the 3 functions and the index and restores the baseline fingerprint **exactly** (5,115 catalog entries, 159 public functions identical). Because the up script is purely additive, the down script needs no data repair.
* On hosted, rollback = run the down script the same way as the up script (not `db push`), then delete the migration-history row for `20261122090000` with `migration repair --status reverted`, then run section R of the read-only SQL (pilot objects absent, old function md5s unchanged, W fingerprint equal to W-0).
* What rollback **cannot** undo: nothing needs undoing in data (the probe writes nothing). If someone *used* `staff_revoke_member` between apply and rollback, its audit rows and the deactivated administrator would remain (those are legitimate business records and are never deleted). That is why the first probe never calls it, and why apply and probe should be done in one sitting.
* Rollback cannot be proven on hosted without performing it; it is proven locally only.

## E. Not done / not claimed
`supabase/schema.ts` is not regenerated (the new functions are not typed yet; the backend uses an untyped `rpc` cast). The Supabase CLI was not run. No hosted object was queried to fill in any "TO CHECK" cell.
