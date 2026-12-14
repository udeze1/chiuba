# Hosted backup and restore: status, rehearsal and founder checklist — 2026-11-12

**Status: OPEN (mandatory launch blocker D-S1-01). No hosted restore has been demonstrated, for any project.** Evidence below is labelled by what it is. Nothing was enabled, purchased, restored or overwritten; Chiuba-dev and production were not written to.

## 1. What was inspected on the hosted side (read-only, Supabase CLI)
| Fact | Value | How |
|---|---|---|
| Projects visible to this account | exactly one: **Chiuba-dev** `pjvspgmciblnmmulkena`, region eu-west-1, status ACTIVE_HEALTHY, Postgres 17.6, organisation "Papilo.JR Org" | `supabase projects list`, `supabase orgs list` |
| Production project | **none visible in this account** (no production project exists here to inspect) | same |
| Backup configuration of Chiuba-dev | `pitr_enabled: false`, `backups: []` (no restorable backup listed), `walg_enabled: true` (an infrastructure flag, not a usable backup) | `supabase backups list --project-ref pjvspgmciblnmmulkena` |
| Plan / billing tier | **not exposed by the CLI**; not determined | |
Classification: configured = no; enabled = no; scheduled = none shown; completed = none; restorable = **no**. The empty list means a restore from a Supabase backup is not possible for Chiuba-dev today. I did not run `supabase backups restore` (it would overwrite).

## 2. Cost and approval
Daily backups and point-in-time recovery are features of Supabase's paid tiers (PITR is a separate paid add-on and needs a compute size that supports it). I did not enable either, change a plan or create a project. **Current prices and plan requirements must be read from the Supabase billing page by the founder before approving**; this document states no price.

## 3. Rehearsal I could safely perform: logical dump and restore into a separate disposable database
Evidence level: **disposable-PostgreSQL rehearsal (logical `pg_dump`/`pg_restore`) on the local `twopin_rehearsal` database. It is NOT a Supabase backup, NOT PITR, and says nothing about Chiuba-dev or production restorability.** It proves that the procedure works and that the protections survive a restore.
- Source: `twopin_rehearsal`, 559 MB, 189 public tables, 1,104,255 rows. `pg_dump -Fc`: **20 s**, 75 MB, 0 errors. `pg_restore` into a fresh `restore_rehearsal` database: **100 s**, exit 0, **0 errors**.
- Compared with `compare_source_and_restored.sql` (this folder; results `result_source.txt`, `result_restored.txt`): identical row counts for all tables (md5 of per-table counts), 197 public functions with identical definitions, 94 triggers, 609 indexes, 679 constraints, 188 tables with row-level security and 363 policies (identical), 1,313 table grants (identical), accounts (22,607; balance sum 474,642,988), ledger entries (37,247; md5 over id, amount and entry hash), transactions (31,396), audit rows (58,788; md5 of ids), and the money-integrity report (same verdict and the same measures).
- One fingerprint differed (the raw function ACL text: entries listed in a different order and default ACLs shown as NULL after a dump). Checked properly: the **effective** `EXECUTE` privilege of `anon`, `authenticated`, `service_role` and PUBLIC on all 197 functions is identical (same md5, same count of 104 for anon on this unhardened local copy). Not a real difference.
- Append-only protections in the restored database: `UPDATE` and `DELETE` on `ledger_entries` refused; `UPDATE`, `DELETE` and `TRUNCATE` on `audit_logs` refused (same as the source); the ledger count was unchanged afterwards.
- Limits: the local copy is not hardened like Chiuba-dev (it still lets `anon` execute 104 functions; Chiuba-dev has the R-053 restriction), it has no Supabase-managed schemas (auth, storage), and the restore stayed on one machine. The restored database was dropped; the 75 MB dump was deleted (it is regenerable).

## 4. What a hosted restore needs (checklist for the founder; nothing below has been done)
1. **Decide the protection**: (a) enable daily backups (and PITR if the recovery point objective requires it) on the paid plan; (b) in addition, an interim logical backup: a scheduled `pg_dump -Fc` of the project over the direct connection, written to encrypted storage outside Supabase, with the database password held by the founder (never in chat). The dump/restore commands and the comparison SQL above are reusable as they are.
2. **Never restore in place on Chiuba-dev or production.** Restore into a NEW disposable project (or a disposable local database for a logical dump), then run `compare_source_and_restored.sql` against both and `append_only_check.sql` against the restored copy (the second is rolled back by design).
3. **For Supabase-managed backups**: confirm in the dashboard (Database → Backups) that a backup exists and its retention, restore it to a new project, then compare as in step 2. Record the restore time, the backup's data point, and any gap.
4. Prove that audit evidence, financial tables, functions, indexes, triggers, RLS and the append-only protections are preserved (the comparison does exactly this), including Supabase-managed schemas (auth users and sessions, storage) which the local rehearsal could not cover.
5. Record the custodians, the schedule, the retention, the restore-time objective and the date of the last successful restore test in the founder decision register.
Until step 3 or the logical-backup equivalent has been executed against a hosted project and the comparison is clean, **backups remain OPEN and the launch gate stays closed.**
