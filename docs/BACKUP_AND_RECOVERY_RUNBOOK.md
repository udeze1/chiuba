# Database backup and recovery runbook

**Status: a manual procedure that was run and restore-tested once (2026-10-26) on the development project. Automated backups are NOT verified to exist anywhere.** Written from what was actually done; nothing here describes a service that was not observed. Labels: **[verified]** observed with evidence; **[not verified]** not observable from the repository or the CLI; **[decision]** needs a person.

## 1. What exists today

| Item | Status |
|---|---|
| Supabase-managed daily backups | **[not verified]**. `supabase backups list --project-ref pjvspgmciblnmmulkena` returned `"backups": []`, `"pitr_enabled": false`, `"walg_enabled": true` on 2026-10-26 and again on 2026-10-27. Whether the organisation's plan includes backups is a dashboard fact (the CLI does not show the plan): `https://supabase.com/dashboard/org/qrmtiotyjscbiebovlxc/billing` |
| Point-in-time recovery | **[verified off]** on the development project |
| A manual logical backup of the `public` schema | **[verified]** `C:\Users\DELL\chiuba-backups\chiuba-dev-public-2026-10-26.dump`, 25,344,769 bytes, SHA-256 in the adjacent `.sha256` file (re-checked 2026-10-27: `OK`) |
| A restore test of that backup | **[verified]** 2026-10-26, into an isolated local PostgreSQL 17.6: all 148 table row counts identical to live; ledger net, balances, 49 functions, 462 constraints, 488 indexes, 363 policies identical; the ledger refused `UPDATE` and `DELETE` in the restored copy |
| Any copy of that backup off this computer | **No.** One copy, on one developer PC. That is a single point of failure **[decision]**: keep an encrypted second copy elsewhere |
| A production database or production backups | **None exists** (the organisation has one project, Chiuba-dev) |
| Defined recovery objectives (how much data may be lost, how fast to recover) | **None** **[decision]** |

## 2. How the manual backup is taken (the procedure that worked)

No Docker and no installation are needed; a PostgreSQL 17 client is enough (`pg_dump` and `pg_restore` 17.x, server is 17.6). On Windows the portable EDB zip works if the Visual C++ runtime DLLs sit beside the executables.

1. **Close other heavy programs.** The dump is light (about 20 MB of memory) but a machine with under 500 MB free kills background jobs; on 2026-10-26 three jobs were killed this way. Run the dump **alone**.
2. **Credential.** `supabase db dump --linked --dry-run` prints a script that contains `PGHOST`, `PGPORT`, `PGUSER` (a temporary role `cli_login_postgres.<project-ref>` via the pooler) and a short-lived `PGPASSWORD`. Load those `export` lines into the shell environment **without printing them**, run the dump at once (the credential is rejected after a short time or on reconnect), and delete the temporary file. Never write them to the repository or paste them anywhere.
3. **Dump:** `pg_dump -Fc -Z 6 --role postgres --schema=public --quote-all-identifiers -f <file>`. `--role postgres` is required (without it every table is "permission denied"). One connection only: a parallel dump (`-j`) fails with "authentication failed" when its workers reconnect. Time on 2026-10-26: about 2.5 minutes for a 218 MB database.
4. **Record** the SHA-256 (`sha256sum`), the table counts (see section 3) and a manifest next to the file; keep the file **outside the repository** (it contains customer-shaped data).
5. **Check the file is complete:** the process exit code (not the exit code of a pipe: an earlier run looked successful and produced a 0-byte file), then `pg_restore --list <file>` must show 148 `TABLE DATA` entries.

**What this backup does not contain:** the `auth` schema (users' passwords and sessions: the temporary role is denied it), storage objects (the `statements` and `ticket-attachments` buckets), project settings and secrets. A recovery from this file alone restores the application data, not the ability for users to log in.

## 3. How to prove a backup can be restored (do this before relying on it)

1. Start a throwaway PostgreSQL 17 on a private port (localhost only) with a new data directory.
2. Create a database; create a stub `auth` schema with `auth.users(id uuid primary key)` and functions `auth.uid()`, `auth.role()`, `auth.jwt()`; create roles `anon`, `authenticated`, `service_role`, `supabase_admin`, `authenticator` (each in its own statement: one existing role aborts a combined statement).
3. `pg_restore --no-owner --no-privileges` in three passes, **each exactly once**: `--section=pre-data`, then `--section=data`, then fill `auth.users` from the user-id columns of the restored tables (the foreign keys to `auth.users` need those ids), then `--section=post-data`. Re-running a section produces misleading "already exists / multiple primary keys" errors.
4. The only acceptable message is `schema "public" already exists`.
5. Compare with live: every table's row count, the ledger net and the account-balance sum, the number of functions, constraints, indexes and policies, and that `UPDATE`/`DELETE` on `ledger_entries` is refused.
6. Stop and delete the throwaway server.

## 4. Principles for using a backup (from CLAUDE.md §14)

- **Never restore a backup to undo one bad transaction.** A bad transaction gets a reversing entry. Restoring would erase every legitimate transaction made after the backup and break the audit trail.
- A restore is for losing the database (corruption, deletion, a bad migration). Restore into a **new** project or database, verify it as in section 3, and only then decide how to cut over.
- Every migration is preceded by a fresh backup and its restore check.

## 5. What production needs before real money (decisions and external steps)

1. **[decision] Plan and backups.** Read the plan from the billing page. Daily backups need a plan that includes them; point-in-time recovery is a paid add-on (priced on the Supabase pricing page; $100/month per 7 days of retention when fetched 2026-10-26). Choose the retention that satisfies "financial records must be reproducible during audits".
2. **[external] Enable it on the production project** (a dashboard setting; it cannot be done from this repository) and **test one restore from it**.
3. **[decision] Recovery objectives** (maximum data loss, maximum time to recover).
4. **[decision] A second, encrypted copy** of any manual backup, away from the developer PC.
5. **Attest it.** The production boot gate now requires the id `database-backups-verified` in `PRODUCTION_READINESS_ATTESTED` (backups enabled on that project and a restore tested). The server will not boot in production without it.
6. **[recommended] A restore drill** monthly, and before every migration.
