# 03-06. Hosted preflight results: NOT OBTAINED (access method blocked before connecting)

This one file covers deliverables 3 (active-administrator uniqueness), 4 (schema/object compatibility), 5 (TOTP readiness) and 6 (before-snapshot). **No hosted query was run. No number below is an A1 result.** Nothing is fabricated; where an earlier, older read-only observation exists it is shown labelled "historical, not an A1 result".

## Why nothing was run
The only method this project has used to reach Chiuba-dev for SQL is the Supabase CLI (`supabase db query --linked -f`, the Day 7/30/32 method, with identity confirmed by `supabase projects list`). **Day 38 forbids the Supabase CLI.** I searched for another authorised read-only method and found none:
* **Direct database connection (psql):** needs the database password. The repository holds none (the recovery runbook says "nothing in this repository uses a direct database connection"). Not available; not requested.
* **REST with the service-role key from `backend/.env`:** it is a full-privilege credential with no read-only mode; "read-only" would rest only on my discipline, not on the method. It cannot read `pg_catalog`, grants, function definitions, `auth.mfa_factors` or the migration table (not exposed through the API), so it could not run the prepared checks anyway. Using it was not authorised by A1 (Day 37 limited the secret key to one negative control, A4).
* **Anything that guarantees read-only at the server** (a read-only role, or `BEGIN READ ONLY` through an approved channel) exists only via the CLI or a DB connection, i.e. the two methods above.

Per the instruction ("if the access method cannot guarantee read-only behaviour, stop before connecting and report the limitation") I stopped **before any connection**. No hosted request of any kind was made today.

## 3. Active-administrator uniqueness
| Item | Result | Status |
|---|---|---|
| Active administrator records now | not queried | UNVERIFIED |
| Duplicate active `user_id` (and record ids) | not queried | UNVERIFIED |
| NULL or invalid active `user_id` | not queried. Offline: baseline defines `admin_users.user_id uuid NOT NULL`, so a NULL cannot exist; "invalid" (non-existent auth user) is not checkable offline | UNVERIFIED (NULL excluded by schema, if the hosted schema equals the baseline) |
| Historical, not an A1 result | Day 30 (2026-11-19/20, read-only): 111 admin records, **5 active**, 2 wildcard owners, 2 founder seats; its table lists 5 active admin-record ids (2 wildcard roles, 3 with `role_id` NULL, which `staff_actor()` would refuse as `role_required`) but **no user ids, so per-person uniqueness cannot be derived from it**; Day 32 changed no admin data. Days 30-32 are therefore not evidence for the duplicate check | HISTORICAL |

## 4. Schema/object compatibility
Checked **offline** against the repository's baseline `supabase/baseline/chiuba_schema_baseline_2026-11-20.sql` (the repo's record of Chiuba-dev; hosted equality not re-verified today):
| Assumption of the migration | Baseline says | Status |
|---|---|---|
| `admin_users` has `id, org_id, user_id, role_id, is_active` | all present; `is_active boolean DEFAULT true` (nullable); `user_id uuid NOT NULL`; `role_id uuid` nullable | PASS (baseline only) |
| `admin_roles` has `id, org_id, name, permissions` | present | PASS (baseline only) |
| `founder_positions.admin_user_id` | present | PASS (baseline only) |
| `audit_logs` columns written by the pilot (12) | all present | PASS (baseline only) |
| `admin_actions` columns written by the pilot (9) | all present | PASS (baseline only) |
| `accounts.balance`, `ledger_entries.id` (used by the snapshot) | present | PASS (baseline only) |
| `is_wildcard_permissions(jsonb)` exists | present (`public.is_wildcard_permissions(p jsonb)`) and Chiuba-dev's copy was md5-identical to the tested one on Day 32 | PASS (baseline) / HISTORICAL (hosted) |
| Wildcard CHECK `admin_roles_wildcard_keys_boolean` | present in baseline; applied to Chiuba-dev Day 32 | PASS (baseline) / HISTORICAL |
| Pilot objects absent (`staff_actor`, `staff_whoami`, `staff_revoke_member`, index `admin_users_one_active_per_user`) | absent in the baseline | PASS (baseline) / **UNVERIFIED on hosted** |
| No existing unique index on `admin_users(user_id)` | none in the baseline (only the primary key) | PASS (baseline) |
| Existing grants/owners/proacl of the five old staff functions | not queryable offline | UNVERIFIED |
| Hosted function owner, default privileges for new functions in `public`, PostgREST exposed schemas | not queryable offline | UNVERIFIED |

## 5. TOTP aggregate readiness
Not queried (`auth.mfa_factors` counts need the SQL channel). **UNVERIFIED.** Also unknown without the dashboard or the prepared config check: whether TOTP is enabled on the hosted Auth project (local config has it off). Historical: the Day 35 investigation recorded this as open (O-04).

## 6. Before-snapshot
**No snapshot exists.** Section W of `hosted_readonly_checks_PREPARED_NOT_RUN.sql` is the prepared snapshot; it was **not run**, so there is no hash to record. A snapshot is a precondition of the later steps (W-0); it remains to be taken when a read-only access method is approved.

## Prepared SQL was inspected statement by statement (offline)
`hosted_readonly_checks_PREPARED_NOT_RUN.sql` (Day 37): one `BEGIN READ ONLY; SELECT …; ROLLBACK;`. A keyword scan of its non-comment text for INSERT, UPDATE, DELETE, TRUNCATE, CREATE, ALTER, DROP, GRANT, REVOKE, COPY, CALL, DO, SET, nextval/setval, pg_terminate/pg_cancel, lo_*, dblink, PERFORM, EXECUTE found only the string literal `'EXECUTE'` passed to `has_function_privilege` (a privilege-name argument, not a statement). Functions called: `count, md5, string_agg, jsonb_*, to_regprocedure, to_regclass, has_function_privilege, current_setting, current_database, max, COALESCE`: all non-mutating. It is read-only by content **and** would run inside a read-only transaction. It has still never been executed (not even locally); a syntax error on first run would be harmless.
