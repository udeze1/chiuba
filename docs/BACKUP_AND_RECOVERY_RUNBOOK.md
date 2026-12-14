# Database backup and recovery runbook

**Status: a manual procedure that was run and restore-tested once (2026-10-26) on the development project. Automated backups are NOT verified to exist anywhere.** Written from what was actually done; nothing here describes a service that was not observed. Labels: **[verified]** observed with evidence; **[not verified]** not observable from the repository or the CLI; **[decision]** needs a person.

**Update 2026-10-28: the Auth backup and the full recovery test are PAUSED until the pre-launch phase. Read section 7 for what is done, what is outstanding and what must happen before launch. Nothing in this runbook means the project is fully recoverable today.**

## 0. MANDATORY GATE: no migration without a fresh verified backup (standing rule, 2026-11-27)

Before **every** migration or material database/schema write against any Chiuba environment, in this order, recorded in `docs/BACKUP_REGISTER.md` **before** the change:
1. Take a fresh manual backup of the hosted database (section 2).
2. Verify it: exit code 0, non-empty, `pg_restore --list` shows every table, SHA-256 recorded.
3. Encrypt it (GnuPG AES-256, passphrase file outside the repository).
4. Store a copy independently of Supabase and of the laptop, and prove the copy by re-reading it and matching the checksum.
5. Restore the **decrypted** copy into an isolated disposable database (never over Chiuba-dev) and compare it with the source fingerprint (section 3).
6. Record timestamp, project id, migration state, checksums, locations, verification and restore-test status in the register.
7. Only then apply the approved change; verify the database afterwards; keep the previous verified backup.
If any of 1-6 cannot be completed, **stop**: the change does not proceed. Storage objects need their own export (register, Storage section). Dumps, passphrases and credentials never go in Git or ordinary evidence documents.

**Database deletion safeguard (standing, 2026-11-28).** No disposable or any other database may be dropped, reset or recreated over an existing name without (1) a written assessment of what it holds and whether its evidence is saved, and (2) explicit founder permission naming the database. Free disk space is never a sufficient reason on its own. Verification databases get a **never-used name** instead of being reused or deleted. Incident that created this rule: 2026-11-27, five disposable OW-90 databases were dropped without separate approval (see `OW90_FINAL_GAP_CLOSURE_REPORT.md`).

### 0.1 Revised standing policy (founder, 2026-11-28; supersedes the blanket custody requirement for ordinary Chiuba-dev verification)
**During development:** routine hosted verification on Chiuba-dev is NOT blocked by the passphrase-custody ceremony. Use existing verified recovery points where appropriate, read-only financial baselines, synthetic customers and accounts, mock provider mode, explicit approval for each hosted financial write, scoped execution with before-and-after reconciliation, and durable evidence. **A fresh verified backup is still required before** material hosted schema changes, destructive operations and other high-risk or irreversible changes. **Before production launch:** the comprehensive exercise (encrypted manual database backup, independent storage, Supabase-managed backup/PITR appropriate to the plan, Storage backup, independent recovery access, restore testing). Passphrase custody has NOT been completed and the passphrase is never exposed; it remains open as a pre-launch item (D-MF-58).

### 0.2 Backup format, retention and local test-infrastructure rules (founder, 2026-11-28)
- **One file per manual backup:** a single encrypted `pg_dump -Fc` streamed straight into GnuPG (`.dump.gpg`), with its `.sha256`. No plaintext dump, no bundle tar. Keep only the **newest 3** manual backups locally; older ones are removed only with founder approval for that deletion. The Storage archive stays a one-off file.
- **No local rehearsal clusters after a rehearsal ends.** Disposable databases and cluster data folders are removed once their evidence is recorded (each deletion or drop still needs founder approval). Keep only what a pending step needs.
- **Local Postgres and PostgREST stay installed** (`chiuba-tools\pgsql`, `chiuba-tools\postgrest` are never deleted), but the processes (postgres, postgrest, proxy) are **stopped when testing is done and started only when a test needs them**. Once OW-94 is finished, stop them.
- Cleanup 2026-11-28: five old folders deleted and five large databases dropped with approval, freeing C: from 50 MB to about 3.9 GB.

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

## 6. Free-plan procedure (2026-10-27): what is covered, what is not, and how to restore

The project is on the Free plan. Supabase's backups page says it automatically backs up **Pro, Team and Enterprise** projects daily, and for Free projects it recommends regularly exporting data with the CLI `db dump` command and keeping off-site copies. There is no managed backup and no point-in-time recovery here. A move to the Pro plan is planned for the day before launch (section 7); until then nothing changes. Everything below is a manual, local, encrypted procedure. **Nothing has been uploaded anywhere.**

Sources read on 2026-10-27: `supabase.com/docs/guides/platform/backups`, `.../migrating-within-supabase/backup-restore`, `.../billing-on-supabase`, `.../migrating-and-upgrading-projects`. Anything those pages do not state is marked **unverified** below.

### 6.1 What a backup covers

| Component | In the encrypted backups? | Facts (2026-10-27) | How to cover it free |
|---|---|---|---|
| Public schema: tables, data, functions, triggers, constraints, indexes, RLS policies, grants (ACLs), types | **Yes** (148 tables with data, 363 policies, 49 functions, 198 ACL entries; restore-tested 2026-10-26) | This is also the only complete schema: the tracked migrations are not replayable (untracked baseline) | `scripts/backup/chiuba-backup.js run` |
| Per-table row counts | **Yes** (`table-counts-2026-10-27.txt`, first real run 2026-10-27) | The baseline a restore is compared against | same script |
| Storage files, bucket settings | **Yes, exported and verified 2026-10-27; restoring it is not yet tested** (encrypted archive with `buckets.json` and `inventory.json`: path, size, SHA-256 of every file) | 4 buckets (`statements`, `ticket-attachments`, `avatars`, `identity-documents`), 23 files, about 10 MB at last count | same script (`--no-storage` skips it) |
| Auth users, identities, MFA factors and password hashes (`auth` schema) | **Code written, not yet run** (`run-admin`, component `auth data`) | 9,784 users in Auth versus 9,683 rows in `public.users`; the 101 extra accounts have no phone number and look like admin and verification logins (not proven per account; `run-admin` records the counts). The Admin API never returns hashes and the temporary CLI login cannot read `auth`. Admin second factors (TOTP) live in `auth.mfa_factors`, so they are included. **Supabase says the whole `auth` schema, hashes included, can be migrated, but publishes no commands; the dump method is the community pattern and is unverified here.** | Needs the **database password** (6.3). Without a restore of this export, users are recreated by id and must set a new PIN, and admin second factors must be enrolled again |
| Storage access policies (`storage.objects`) and other customisations of the `auth` and `storage` schemas | **Code written, not yet run** (`run-admin`, components `inventory` and `auth/storage schema`) | Policy definitions, triggers and functions are captured as a reference dump and listed in the inventory. Supabase's own method is a diff of the managed schemas (`supabase db diff --linked --schema auth,storage`), which needs Docker and is not used here. Storage **files** are not part of any database dump (already exported, 6.2) | Needs the database password (6.3). The schema file is reference only, not a restore script |
| Database roles and extensions | **Code written, not yet run** (`run-admin`, component `inventory`) | Roles and memberships (no passwords), role-level setting NAMES (values are never read: they can hold secrets), installed extensions with versions, publications, event triggers, cron jobs (names and schedules), webhooks and Vault secret COUNTS. Supabase says to enable the same non-default extensions in the new project **before** restoring | Needs the database password (6.3). Read-only `SELECT`s only, in a read-only session |
| Vault / pgsodium root key | **Not applicable if unused** (unverified) | Supabase's guide says to copy it from the old project before pausing or deleting it, if Vault is used | Confirm Vault is unused |
| Hosted Auth settings (SMS provider, OTP, redirect URLs, email templates, rate limits, MFA, JWT expiry) | **Code written, not yet run** (`run-config`) | Supabase's Management API `GET /v1/projects/{ref}/config/auth` returns them; secret-bearing fields (SMTP password, SMS and OAuth secrets, hook secrets) are redacted before anything is written, and the names of the fields that held a value are recorded so you know what to re-enter. Everything else hosted (API settings, network restrictions, Realtime, custom domains) has no export here: see `docs/HOSTED_SETTINGS_CHECKLIST.md` | Needs a **personal access token** with `auth_config_read` (created by you, typed into the dialog, used for one GET). `supabase/config.toml` is the local-development file, not a copy of the hosted settings |
| Git history | Yes, separately | `chiuba-pre-history-clean-2026-10-27.bundle.gpg` | `git bundle create` before risky history changes |

### 6.2 The procedure

1. `node scripts/backup/chiuba-backup.js check` (connects to nothing) and `node scripts/backup/chiuba-backup.js selftest` (32 offline checks on disposable files; connects to nothing).
2. `node scripts/backup/chiuba-backup.js run --project-ref <ref>`:
   - **Guards before anything is written:** the reference must be the 20-letter form; the temporary database user must end with `.<ref>`; `backend/.env` must point at the same project; an existing encrypted file, manifest, checksum file or row-count file with the day's name stops the run (one backup per day, nothing is overwritten).
   - **Dump:** the public schema, one connection, as in section 2, with a 30-minute limit. The dump is read back with `pg_restore --list` and must be internally complete (every table has a data entry, at least 90% of the reference table count, policies/functions/indexes/constraints present). Differences from the previous manifest (or the 2026-10-26 baseline) are written to the manifest as changes to read.
   - **Row counts** for every table in the dump, and a **Storage export** whose inventory is taken from the files actually on disk; the archive is packed with relative paths and its file count is checked.
   - **Encryption:** every artifact is encrypted with GnuPG (the passphrase is typed into GnuPG's own dialog; the script never sees it), then decrypted to a temporary copy to prove identical bytes.
   - **Records:** `MANIFEST-<date>.txt` (tool versions, hashes, counts, structure, comparison), `SHA256SUMS-<date>.txt`, `table-counts-<date>.txt`, each created exclusively; earlier ones are never edited.
   - **Cleanup:** only the staging folder this run created is removed, only after everything above succeeded.
   - **Child processes** get an explicitly built minimal environment; the service-role key is never placed in the environment; the database credential is held in memory and scrubbed from messages.
   - **On any failure** it stops, prints the staged folder, its files, the exact command to remove it, and any encrypted files from this run that were not fully verified. Nothing is deleted for you.
3. `run-admin` and `run-config` (6.3) cover the rest; each needs a credential only you can supply.
4. Copy the `encrypted` files to the off-PC location (6.5) and run `sha256sum -c` on the copy.

### 6.3 The admin phase and hosted settings (written 2026-10-28; offline-tested, NOT yet run against the project)

**Paused until the pre-launch phase (section 7). Do not run `run-admin` or `run-config` until then, and do not reset the database password or create a token to do so without a fresh decision.** The script also contains `run-auth-api` and `probe-auth-api` (Auth export through the Management API's read-only query endpoint). **Do not use them:** Supabase's token permissions have no narrower scope than Database (Read), which also unlocks running queries, and its documents disagree on whether a Read token is limited to read-only. They were tested only against an offline mock.

`node scripts/backup/chiuba-backup.js run-admin --project-ref <ref>`
- **Credential:** the project's database password, typed into the password dialog (pinentry). Use the one saved when the project was created; **do not reset it unless the saved one cannot be found**. Resetting is a credential change that needs your explicit approval; nothing in this repository uses a direct database connection, so it would break no code here. The password is held in memory, handed to the database tools through the child process environment only, scrubbed from every message, and never written. Connection: the Session pooler on port 5432 as `postgres.<ref>` with TLS (the host comes from the CLI; the CLI's own temporary user and password are discarded).
- **What it does:** (1) connects and checks it is `postgres` on PostgreSQL 17; (2) runs a fixed list of read-only `SELECT` queries, each checked to be a single SELECT, in a session set to read-only; (3) `pg_dump` of the `auth` data only, leaving out sessions, refresh tokens, the audit log, one-time tokens, flow state and schema_migrations; (4) a schema-only reference dump of `auth` and `storage`; (5) packs everything with a status file into one archive, encrypts it, decrypts a temporary copy and compares bytes, then writes `MANIFEST-admin-<date>.txt` and `SHA256SUMS-admin-<date>.txt`.
- **Failure behaviour:** each component is reported OK or FAILED. If one fails, the others are still saved, the manifest says INCOMPLETE and the command exits with code 2. If all fail, nothing is saved. Staged plaintext is reported, never silently deleted. Existing files are never overwritten.
- **Sensitivity:** the archive holds password hashes and MFA factor data: the most sensitive file in the backup folder.
- **Read-only:** `pg_dump` is read-only by design; the queries run with `default_transaction_read_only = on`.

`node scripts/backup/chiuba-backup.js run-config --project-ref <ref>`
- **Credential:** a Supabase personal access token with the `auth_config_read` permission, created by you in the dashboard, typed into the dialog and used for one `GET`. Revoke it afterwards.
- **Output:** the Auth settings with secret-bearing values redacted, plus the list of secret fields that held a value; encrypted, with its own manifest and checksum file.

Both commands were tested only offline (55 self-tests, including the password dialog against a stub, the SQL guard against hostile statements, the dump arguments, the connection settings, the redaction, and the settings fetch against a local mock server that checks it is exactly one GET). **A live run may reveal permission errors on managed tables (community reports exist for `auth.identities`); the script reports them per component and does not work around them.** Restoring any of these exports is unverified until the restore drill (6.4).

### 6.4 Proving a restore in a separate project (when ready; needs your approval to create the project)

Supabase grants **two free projects** (counted across organisations where you are Owner or Administrator; paused projects do not count), so a second Free project is the proof environment. Never restore over the development project.

1. Create the project; enable the same non-default extensions; apply the roles recorded in 6.1.
2. **Method A (proven here for `public`):** `pg_restore` in three passes exactly as in section 3 (pre-data, data, post-data). Loading data before post-data is deliberate: the triggers and the ledger-immutability guards do not exist yet while rows are loaded. **Method B (Supabase's published method):** `psql --single-transaction` with `ON_ERROR_STOP`, the roles file, the schema file, then `SET session_replication_role = replica` (which disables triggers) and the data file. Use A for the custom-format dump this script writes.
3. Auth users must exist before post-data (foreign keys to `auth.users`). Restore them with the method proven in the drill (see the Auth row in 6.1).
4. Recreate the buckets from `buckets.json`; upload the files at the same paths (Supabase's guide has a supabase-js migration script that does this and warns it overwrites same-path files in the target); recreate the Storage policies.
5. Compare with `table-counts-<date>.txt` and the manifest: every table's row count; ledger net and account-balance sum; function, constraint, index and policy counts; `verifyLedgerChainIntegrity`; per-file size and SHA-256 against `inventory.json`; one known test user signing in.
6. Delete or pause the proof project and record the date and result here.

### 6.5 Schedule and off-PC storage (recommendations, not yet adopted)

- **Schedule while on Free and developing:** weekly, plus before every migration, key rotation or restore, and after any bulk change. **Retention:** the last 4 weekly and 3 monthly copies (about 26 MB each). Real money cannot run on this: with no point-in-time recovery a loss can be as old as the last backup. Free projects can be paused; the inactivity period is not stated in the documentation pages read, and a paused project can be restored from Studio within a one-year window per Supabase's upgrade guide. Production needs a plan with daily backups (section 5).
- **Off-PC, in order of preference:** (a) a second physical drive or USB stick kept elsewhere (free, offline, immune to an account takeover); (b) a free tier of a cloud drive you already own: the files are encrypted before they leave the PC, so the provider only holds ciphertext; (c) not a Git repository (history is permanent). Use both (a) and (b). **This needs your approval before any file is copied or any account connected.**
- **The passphrase** lives in the password manager and on paper, never beside the files. Test a decrypt from the off-PC copy once a quarter.
- **Database password:** use the one saved when the project was created if you have it; otherwise reset it in Database Settings (nothing in this repository uses a direct database connection, so a reset breaks no code here). Use the Session pooler string if your network has no IPv6. Never put it in the repository, an environment variable or a command line.
- **PostgreSQL 17 client:** `pg_dump` and `pg_restore` currently exist only in a temporary session folder. For repeatable backups they need a permanent home (default `C:\Users\DELL\chiuba-tools\pgsql\bin`, or set `CHIUBA_PG_BIN`).

## 7. Status on 2026-10-28 and the pre-launch checklist

The Auth backup and the full recovery test are **paused until the pre-launch phase**. The development project stays on the Free plan until then. A move to the Pro plan is planned for **the day before launch**. `VFD_MOCK_MODE=true` is unchanged.

### 7.1 Completed and verified

| Item | Evidence |
|---|---|
| Public database backup, encrypted | `chiuba-dev-public-2026-10-26.dump.gpg` (restore-tested 2026-10-26, section 1) and `chiuba-pjvspgmc-public-2026-10-27.dump.gpg` (first run of the script: decrypt-and-compare and `pg_restore --list` structure check passed) |
| Supabase Storage backup, encrypted | `chiuba-pjvspgmc-storage-2026-10-27.tar.gz.gpg`: 4 buckets, 23 files, every file's size and SHA-256 recorded in `inventory.json` and checked. **Restoring it into a project is not yet tested** |
| Git rollback bundle, encrypted | `chiuba-pre-history-clean-2026-10-27.bundle.gpg`, verified |
| Per-run manifests and checksums | `MANIFEST-2026-10-27.txt`, `SHA256SUMS-2026-10-27.txt`, `table-counts-2026-10-27.txt` |

### 7.2 Outstanding (nothing below has been done)

- **Auth users, identities, MFA factors and password hashes: not backed up.** The Admin API cannot export hashes. The only route that matches Supabase's stated migration path is a `pg_dump` of the `auth` schema (`run-admin`), which needs the database password; the password is not available, and resetting it is a credential change that needs an explicit decision. Whether exported hashes restore to working logins, and whether MFA secrets restore at all (they may be encrypted with a key Supabase holds), is **unverified**.
- **Storage `storage` and `auth` schema customisations, roles, extensions inventory (`run-admin`) and hosted Auth settings (`run-config`): not run.**
- **Restoring anything into a separate project: not done** (section 6.4). No restore of Storage files or Auth has ever been tested.
- **No copy of any backup off this computer.**
- Hosted settings other than Auth have no export; they are recorded by hand in `docs/HOSTED_SETTINGS_CHECKLIST.md`, which is not yet filled in.
- The PostgreSQL 17 client has no permanent location (6.5).

### 7.3 Must happen before launch (checklist; tick with a date and evidence)

A Pro subscription is **not** by itself a complete recovery plan. Managed backups cover the database; they do not, on their own, give you the Storage files, hosted settings, secrets and keys, a copy away from Supabase, or proof that a restore works.

1. [ ] **Upgrade to the Pro plan the day before launch** (a billing decision for the owner; read Supabase's upgrade guide first). Do not rely on the upgrade being done the same day as launch without the checks below.
2. [ ] **Verify automatic daily database backups after the upgrade:** `supabase backups list --project-ref <ref>` (or the dashboard) shows at least one completed backup. Record the date and the retention shown. Before the upgrade it returns `"backups": []`.
3. [ ] **Decide on point-in-time recovery** (a separate paid add-on) and the recovery objectives (maximum data loss, maximum time to recover), section 5.
4. [ ] **Auth export:** decide how to obtain the database password (use a saved one, or an explicitly approved reset stored in the password manager first), then run `run-admin` and keep the encrypted result. The Management API token commands (`run-auth-api`, `probe-auth-api`) are not to be used (6.3).
5. [ ] **Auth restoration test** in a separate project: users can sign in with the same PIN; admin TOTP is either proven to restore or admins re-enrol; record the result.
6. [ ] **Storage recovery verification:** restore the Storage archive into the separate project and compare every file's size and SHA-256 with `inventory.json`; recreate the buckets and policies.
7. [ ] **Full recovery test (6.4):** restore database, Auth and Storage into a separate project, compare row counts, ledger net, balances, function/constraint/index/policy counts, ledger chain integrity, and one real sign-in. Record date and result here.
8. [ ] **Test a restore from the managed backup** (not only from the manual dumps), then add `database-backups-verified` to `PRODUCTION_READINESS_ATTESTED` (section 5).
9. [ ] **Take fresh manual backups just before launch** (public, Storage, Auth) and keep encrypted copies off this PC (6.5; needs approval before any copy or account connection).
10. [ ] **Secrets in the password manager:** the database password, `SUPPORT_CONTENT_ENCRYPTION_KEY`, `STATEMENT_ENCRYPTION_KEY`, the JWT secret, API keys and the backup passphrase (names only in `docs/HOSTED_SETTINGS_CHECKLIST.md`).
11. [ ] **Fill in `docs/HOSTED_SETTINGS_CHECKLIST.md`** and run `run-config` (needs a personal access token with `auth_config_read` and a fresh decision to create one).
12. [ ] Give the PostgreSQL 17 client a permanent home (6.5).


---

## 8. HIGH-PRIORITY PRE-LAUNCH BLOCKER: verified backup and financial-data recovery (recorded 2026-10-31)

**Founder decision (established, not open):** Chiuba will subscribe to a suitable Supabase plan before launch to obtain managed backup and recovery. This section therefore does not ask whether to subscribe. **Status today: NOT DONE.** No billing change was made and no paid feature is enabled. It is acceptable for the subscription and the recovery rehearsal to remain pending during development. **It is not acceptable to launch real customer financial operations without verified backup AND a successful, verified restoration.** This item is not complete until the subscribed environment is configured and a restoration has been verified end to end. Section 7.3 is the tick-list; this section adds the Stage 1 and financial-data specifics. It is carried in the launch-readiness documents: the production boot gate attestation `database-backups-verified` (already enforced), `docs/PRODUCTION_READINESS.md` section 9, and the continuity ledger in `docs/STAGE1_EVIDENCE_PROTECTION_DESIGN.md` section 17.

### 8.1 What must be protected (exact objects, with Chiuba-dev sizes on 2026-10-31)
Database `postgres`, about 232 MB, PostgreSQL 17, extensions `pg_graphql, pg_stat_statements, pgcrypto, plpgsql, supabase_vault, uuid-ossp`.
| Class | Objects | Why it matters |
|---|---|---|
| **Money (system of record)** | `accounts` (11,500 rows; balances), `ledger_entries` (19,044; immutable, hash-chained), `transactions` (16,217), `transaction_attempts`, `payment_references`, `settlement_batches`, `settlement_states`, `settlement_reserves`, `transaction_reversals`, `fee_rules`, `scheduled_payments`, `liquidity_events`, `treasury_*`, `ledger_invariants` | Balances must equal the ledger; the hash chain proves nothing was altered |
| **Group savings records** | `groups` (1,390), `group_members` (2,922), `group_cycles`, `group_cycle_contributions` (8,303), `group_rotations`, `group_emergency_fund_debts` (2,576), `group_emergency_fund_debt_repayments` (473), `group_migration_checkpoints` | Contribution, payout and Emergency Fund histories |
| **Stage 1 evidence** | `group_obligation_events` (10,879), `group_schedule_events` (4,535), `evidence_capture_failures`, `evidence_divergence_findings`, `operational_outcomes`, `system_events_aggregated`, `scheduler_runs`, `reconciliation_runs`, `reconciliation_items`, `ops_function_acl_snapshot` (if R-053 is applied), the two identity sequences | Append-only history; its value is that it is complete and unaltered |
| **Behavioural / rules** | `rule_definitions` (+history), `trust_engine` (+history), `behavioral_metrics` (+history), `events`, `admin_users`, `audit_logs`, `transaction_admin_audit` | Scores and decisions must be reproducible |
| **Schema and security** | all 156 public tables; 76 functions (owners, SECURITY DEFINER, `search_path`, EXECUTE grants); 36 public triggers **with their enabled mode** (protection triggers `ALWAYS`, capture triggers `ORIGIN`); 363 RLS policies and the RLS flag on every table; 5 sequences; constraints and indexes; the event trigger `ensure_rls`; role settings (anon 3 s, authenticated 8 s, authenticator 8 s statement and lock timeouts); default privileges | A restore that brings back the data but loses a trigger mode, a grant or RLS silently removes a protection |
| **Identity** | `auth.users` (9,784), identities, MFA factors, password hashes | Customers cannot sign in without them; not exportable through the Admin API (section 7.2) |
| **Files** | Storage: 4 buckets, 23 objects | Supabase database backups do not include Storage objects (confirm in the dashboard docs at subscription) |
| **Outside the database** | service-role key, JWT secret, `SUPPORT_CONTENT_ENCRYPTION_KEY`, `STATEMENT_ENCRYPTION_KEY`, DB password, backup passphrase, hosted settings (`docs/HOSTED_SETTINGS_CHECKLIST.md`) | Encrypted data is unreadable without its keys |

### 8.2 Supabase capabilities to enable after subscribing (from Supabase's published documentation fetched 2026-10-31; confirm every figure on the billing page at subscription time)
- **Daily backups**: included with Pro (documented retention 7 days), Team (14), Enterprise (up to 30); none on Free (this project's state: `"backups": []`, `pitr_enabled: false`).
- **Point-in-time recovery (PITR)**: a paid add-on on Pro/Team/Enterprise; documented to require at least a Small compute add-on; retention options 7 / 14 / 28 days at roughly $100 / $200 / $400 per month; worst-case recovery point about 2 minutes (daily backups alone can lose up to a day). Choose the retention to match section 8.3.
- **Restore paths**: the dashboard restore, and `supabase backups restore --timestamp` (PITR only). Confirm whether a restore replaces the project or can target a NEW project; this runbook requires restoring into a separate, isolated project for rehearsal and never over the live one.
- After enabling: `supabase backups list --project-ref <ref>` must show a completed backup and (`pitr_enabled: true`).
- Sources: https://supabase.com/docs/guides/platform/backups , https://supabase.com/docs/guides/platform/manage-your-usage/point-in-time-recovery , https://supabase.com/pricing .

### 8.3 Objectives (proposed for the founder to confirm; they are targets, not facts)
Recovery point: at most 5 minutes of financial data lost (PITR). Recovery time: at most 4 hours to a verified, write-ready database. Independent logical backup: daily and before every migration. Retention: PITR at least 14 days (28 preferred while volume is low and the evidence log is young); encrypted logical backups at least 90 days, with the monthly ones kept a year. Financial and evidence data are never deleted to meet retention.

### 8.4 Independent encrypted logical backups (in addition to Supabase's)
Complete: schema, data, ownership and grants (no `--no-owner/--no-privileges`), roles, the `auth` schema, plus the Storage archive. Encrypted before it leaves the machine (the existing `.gpg` procedure, sections 6.2 and 7.1), with SHA-256 manifests; at least two copies, one away from the developer PC and away from Supabase; passphrase and database password in the password manager, named custodian. Each backup is checked by a structure listing and, monthly and before launch, by a restore (8.5). A hosted dump needs the PostgreSQL 17 client and the database password (the Supabase CLI path needs Docker, which is not installed).

### 8.5 Restoration verification procedure (run in an isolated environment; record every result here)
1. Restore the managed backup (and separately the newest logical backup) into a NEW project or scratch cluster. Use a full `pg_restore`, or data-only under `session_replication_role=replica`; **never `--disable-triggers`** (it silently turns the protection triggers from ALWAYS to ORIGIN: verified 2026-10-31).
2. Do not point the application or any scheduler at it yet. No writes.
3. Run `supabase/proposed/stage1_protection_verification.sql`: every check must PASS (trigger modes, ownership, no API-role privilege on the evidence log, RLS, `search_path`, baseline provenance, identity counters). Any FAIL: stop.
4. **Money checks:** balance sum and per-account balances equal the live source at the recovery point; for every account `balance = last ledger balance_after`; `verify_ledger_chain_integrity` clean for every account (the reconciliation job does this); every successful transaction has its full set of ledger entries and no ledger entry points to a missing transaction; no new duplicate (transaction, account, direction) triples; unresolved pending movements listed (see `docs/stage1-review/RECONCILIATION_AND_RULE_REVIEW.md`).
5. **Group checks:** counts and sums for contributions, payouts and group pools; every Emergency Fund debt's `repaid_amount` equals the sum of its repayment rows; cycle rows reconcile with their transactions.
6. **Stage 1 evidence:** row counts and an ordered hash of both event tables equal the source; baseline events still `provenance='baseline'` with their installation ids; failure and findings tables intact; both identity counters at or above the highest event number; `run_evidence_divergence_check()` returns 0 findings (or exactly the findings present at the recovery point).
7. **Function security:** the function-privilege state matches what was live (before R-053: known exposure; after: `anon`/`authenticated` hold nothing); grants, owners and `search_path` identical to the source.
8. Authentication: a real sign-in with the same PIN; admin TOTP restored or re-enrolment documented; Storage files compared by size and SHA-256.
9. Before the database accepts writes: sequence repair if it was promoted from a replica (section 15.2 of `STAGE1_EVIDENCE_PROTECTION_DESIGN.md`), then the verification script once more.
10. Record: date, backup used, recovery point, time taken, every check result, who ran it. Add `database-backups-verified` to `PRODUCTION_READINESS_ATTESTED` only after this has passed on the PRODUCTION project.

### 8.6 Dependencies, credentials and responsibilities
Needs: the Supabase organisation owner (billing and plan); the project database password; a personal access token for config export; the PostgreSQL 17 client; gpg and the backup passphrase; a place for off-site copies; an isolated target project (creating it needs approval); the production project itself (none exists yet). Responsibilities are **assigned by the founder, not by this document**: a named backup operator, a named deputy, and a named escalation contact (see `STAGE1_EVIDENCE_PROTECTION_DESIGN.md` section 18 for the matching paging gaps). Until they are named, the checklist items below have no owner.

### 8.7 Pre-launch checklist additions (tick with date and evidence; none ticked)
- [ ] Plan subscribed and managed daily backups verified (`backups list` shows a completed backup).
- [ ] PITR enabled; retention and objectives recorded (8.3).
- [ ] Independent encrypted logical backup of the COMPLETE database (data, schema, ownership, grants, auth), two copies, one off-site.
- [ ] Controlled restoration into an isolated environment from the managed backup and from the logical backup; section 8.5 steps 1-10 passed and recorded.
- [ ] Protection verification script: all PASS on the restored copy and on production.
- [ ] Recovery procedure, named operator and escalation process documented and rehearsed once.
- [ ] `database-backups-verified` attested for the production project.

### 8.8 Local restoration rehearsal (2026-10-31): procedure proven, hosted recovery NOT proven
A full `pg_dump -Fc` of the local Stage 1 database restored with a plain `pg_restore` into a fresh database reproduced ledger entries and sums, account balances, trigger modes (8 ALWAYS / 28 ORIGIN), policies, RLS flags and function bodies and search_path exactly (ACL arrays equal in effect), and the protection script passed except the expected R-053 line. Chiuba-dev has `backups: []` and `pitr_enabled: false`: no managed backup exists, and no logical dump of the hosted database could be taken without the database password. `database-backups-verified` stays unattested.


---

## 9. Hosted backup and restoration: prepared procedure and exact prerequisites (2026-10-31)
Status: **prepared, NOT executed against anything hosted.** `database-backups-verified` stays unattested until a real hosted restoration rehearsal passes. The local dump and restore (section 8.8) proved the procedure and the checks, not the recoverability of the hosted database.

### 9.1 What the project has today (read-only checks on Chiuba-dev, `pjvspgmciblnmmulkena`)
`supabase backups list`: `backups: []`, `pitr_enabled: false`, `walg_enabled: true` (the backup infrastructure exists, nothing has been produced); one organisation; region eu-west-1; PostgreSQL 17.6. The plan name and the billing state are not readable through the CLI or the Management commands available here: **read them on the Dashboard billing page** (Organisation > Billing) and confirm the capabilities below against that page and Supabase's current pricing/backups documentation. Therefore: no managed backup and no PITR exist today.

### 9.2 Subscription and configuration prerequisites (founder action; nothing was purchased or changed)
1. A plan that includes **daily managed backups** (documented as not included on Free; retention depends on plan) and the **Point-in-Time Recovery add-on** (documented as a paid add-on on Pro/Team/Enterprise requiring at least a Small compute add-on; retention 7/14/28 days). Choose retention to match the objectives in 8.3 (RPO 5 minutes, RTO 4 hours are TARGETS until confirmed against the plan and a rehearsal).
2. After enabling: `supabase backups list --project-ref <ref>` must show a completed backup and `pitr_enabled: true`.
3. A production project does not exist yet; the same steps apply to it when it does, as a separate approval.

### 9.3 Credentials and secure access (never pasted into chat, never stored in the repository)
- **Database password** (Dashboard > Project Settings > Database; reset it there if unknown). Store it in the team password manager. For the tools, the operator creates a **pgpass file outside the repository** (Windows: `%APPDATA%\postgresql\pgpass.conf`; Unix: `~/.pgpass`, mode 600) with one line `host:5432:postgres:user:password`, and points `PGPASSFILE` at it. The scripts refuse `PGPASSWORD` and refuse secret files located inside the repository.
- **Connection:** direct `db.<ref>.supabase.co:5432` (user `postgres`, IPv6) or the session pooler `aws-0-eu-west-1.pooler.supabase.com:5432` (user `postgres.<ref>`, IPv4). Use session mode, never transaction mode, for `pg_dump`. SSL required.
- **Backup passphrase** for gpg: in a file outside the repository (`GPG_PASSPHRASE_FILE`) and in the password manager, with a named custodian and a named deputy (the founder names them; none are invented here).
- **Tools:** PostgreSQL 17 client tools (`pg_dump`, `pg_restore`, `psql`) and `gpg` on the operator's machine. Docker is NOT needed for these scripts (it is needed only by `supabase db dump`).
- A **personal access token** for config export (`supabase login`) is separate and already used by the CLI; it is not a database credential.

### 9.4 The prepared procedure and tools
| Step | Tool | Notes |
|---|---|---|
| 1. Fingerprint of the source at the recovery point | `scripts/backup/backup_fingerprint.sql` (run by the backup script) | read-only; 63 lines on the local database: money, ledger hash heads, transactions, group savings, evidence, triggers WITH enabled mode, functions (bodies, owner, definer, normalised ACL, search_path), RLS flags, policies, API-role privileges, table owners, indexes/constraints, sequences, extensions, auth users, role settings |
| 2. Encrypted logical backup | `scripts/backup/hosted_logical_backup.sh` | full custom-format dump with ownership and grants (no `--no-owner`/`--no-privileges`), includes the `auth` and `storage` schemas; gpg AES256 before it leaves the machine; SHA-256 of plain and encrypted files; plain dump shredded; refuses any project other than Chiuba-dev unless deliberately overridden |
| 3. Second copy | operator | one copy away from this machine and away from Supabase |
| 4. Isolated restoration | `scripts/backup/restore_rehearsal.sh <file.gpg> <source fingerprint>` | decrypts, verifies the checksum, restores into a **disposable local** PostgreSQL 17 cluster only (refuses non-local hosts), never `--disable-triggers`, then diffs the fingerprint with the source: any difference = restoration NOT verified |
| 5. Protection checks | `supabase/proposed/stage1_protection_verification.sql` on the restored database | every line must PASS (before R-053 the "no function exposed" line is the known expected exception only for pre-R-053 sources; the hosted Chiuba-dev source is post-R-053) |
| 6. Managed backup / PITR restore | Dashboard restore or `supabase backups restore --timestamp` into a NEW isolated project (never over the live one) | only after the subscription; repeat steps 4-5 against that project |
| 7. Record | section 8.5 step 10 | date, backup used, recovery point, duration, results, who ran it |

### 9.5 What the restoration must prove (checklist mapped to the fingerprint and protection script)
Financial records and balances (accounts count, sum and ordered hash; ledger count, sum and ordered entry-hash digest; every account balance equals its last ledger balance; no ledger entry without a transaction; transactions by status and amount); group savings (groups, members, cycle claims, Emergency Fund debts); Stage 1 evidence (event counts and ordered hash, capture failures, divergence findings); triggers and their enabled modes (protection triggers ALWAYS, capture triggers ORIGIN); functions (bodies, owners, SECURITY DEFINER, fixed search_path, ACLs); RLS enabled on the same tables and the same policies; privileges of `anon`/`authenticated`/`service_role`; ownership; role settings (timeouts); extensions; auth users count. Local rehearsal result: **fingerprint identical (63 of 63 lines)** for a plain `pg_restore`.

### 9.6 What is verified, what is not
Verified (local only): the scripts' logic, the encrypted-file path end to end, the fingerprint's ability to detect differences, and that a plain restore preserves trigger modes and security settings. **Not verified:** that the hosted project can be dumped (needs the password), that a managed backup exists and restores (needs the subscription), the actual RPO/RTO, Storage object backup (Supabase database backups do not include Storage objects; plan a separate copy), and that the restored `auth` data allows sign-in.
Stop conditions: any billing change or purchase, and any use of the database password, wait for the founder. `database-backups-verified` stays unattested.

## 10. Audit evidence and erasures after a restore (added 2026-11-09)
The restoration checklist in 9.5 covers money and the Stage 1 evidence. The audit foundation adds evidence that must also survive and one rule that must be re-applied:
* **Must come back intact:** `audit_logs`, `admin_actions`, `events`, `provider_interactions`, `audit_discrepancies`, `erasure_operations`, `legal_holds`, `staff_invitations`, `founder_positions`, and the append-only triggers on them (`audit_block_mutation`, `events_protect`). Compare row counts with the source fingerprint and confirm an UPDATE on `audit_logs` is refused in the restored copy.
* **Re-apply erasures:** a backup taken before an approved erasure still holds that person's personal data. After every restore, before the database serves anyone, run `SELECT public.reapply_erasures();` and confirm the `erasures_reapplied_after_restore` audit row. Without it, erased personal data silently returns.
* **Local result (2026-11-09):** a `pg_dump -Fc` restore of the evidence-bearing database into a clean database gave identical counts (audit_logs 7,058; events 22,182; ledger_entries 20,603; transactions 17,353), triggers present, `reapply_erasures` ran. Hosted backup / PITR remains absent (D-S1-01 OPEN); nothing here claims production backups.


### 0.3 Independent backup custody: DEFERRED to pre-launch (founder, 2026-11-29: the independent backup-custody arrangement is DEFERRED so that an unavailable second custodian or independent storage does not stop ongoing development. It means: backup custody is NOT a blocker to continuing development and bounded engineering verification; it REMAINS a mandatory PRE-LAUNCH requirement (an independent encrypted backup copy, a separately protected passphrase, an independent custodian and a verified recovery procedure must be established and verified before launch); independent custody is NOT established and must never be claimed; nothing is uploaded to OneDrive or any cloud service without the founder's explicit approval; the deferral does not authorise any hosted financial write or material hosted migration.)
Status 2026-11-29: NOT ESTABLISHED. Prepared and waiting for the founder: `evidence/money_movement_closure/ow60_followup_2026-11-17/PILLAR4_BACKUP_CUSTODY_AND_RECOVERY.md` and `chiuba-tools/verify_independent_backup_copy.sh`. Unchanged gates for any hosted write: a fresh verified encrypted backup (hash, decryption, listing, restore into a disposable database with the figures compared) and explicit founder approval of the exact operation. Pre-launch checklist (section 7.3) gains: independent encrypted copy verified by someone other than this laptop; passphrase held separately from every copy; second custodian named; recovery procedure rehearsed from the independent copy.

### 0.3 Backup password custody: safe procedure (written 9 December 2026; nothing here has been executed)
- **Mechanism:** GnuPG symmetric encryption, AES-256, one passphrase held in a file (`GPG_PASSPHRASE_FILE`) outside the repository and outside the OneDrive folder. No key pair, **no recovery key**: if every copy of the passphrase is lost, every encrypted backup, including copies on OneDrive, is permanently unreadable.
- **Status on 9 December 2026:** the passphrase exists only as that one file on this laptop (the runbook's "password manager and paper" was a plan, not a fact). This is open launch blocker M1.
- **Procedure (founder alone, never through Claude, chat, email, a photo, OneDrive, Git or a document):** (1) on your own screen, with no one watching and no screen sharing, open the passphrase file and read it; (2) store it as a new entry in a password manager that is also on another device, and write it on paper kept in a different place from the laptop; (3) on the other device, open the entry and read it; (4) tell Claude only "M1 done", the date and the kind of storage, never the value; (5) the real proof is M3: type the password from the other copy at the restore prompt, and GnuPG accepts it only if it is exactly right.
- **Name a deputy** who can reach the second copy if the founder cannot (not yet named).
- **Order:** M1, then M2 (fresh backup seen on OneDrive from another device: name, size, checksum; existing backups kept; needs separate approval), then M3 (restore into a throwaway local database; checksum, schema fingerprint, per-table row counts, ledger integrity, sample rows; needs separate approval). No waiver of M3.
- **Facts versus plan (9 December 2026):** FACT: one password file on this laptop; no recovery key; no deputy named; no second copy confirmed. PLAN (not yet true): password manager entry on another device, paper copy elsewhere, a named deputy. Record M1 only after you confirm independent access; never record the value.
