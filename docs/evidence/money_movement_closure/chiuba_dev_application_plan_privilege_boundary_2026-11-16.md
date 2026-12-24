# Chiuba-dev application plan: financial-integrity privilege boundary (FOR FINAL APPROVAL; NOT APPLIED)

Date prepared: 2026-11-16. **Status: prepared and verified locally; nothing has been applied to Chiuba-dev. Production is not part of this plan.** Chiuba-dev project: `pjvspgmciblnmmulkena`. Founder approval of preparation: 2026-11-16; **founder approval of the actual application: NOT YET GIVEN.**

## 1. What would be applied
| Item | Value |
|---|---|
| Tracked migration | `supabase/migrations/20261116120000_financial_integrity_privilege_boundary.sql` |
| SHA-256 | `f309f7286239d7b06a1d8e2cdce4756e6fbca1f0bd39281f639c24fd56671bd5` |
| Verified | byte-identical (`cmp`) to `supabase/proposed/20261116120000_financial_integrity_privilege_boundary.sql`, the exact file whose hash appears in every local test log; the repository naming check and migration-integrity test pass |
| Rollback | `supabase/proposed/20261116120000_financial_integrity_privilege_boundary.down.sql`, sha256 `48a28135fc0f92c3d074e533c64dc50f67176697fa0629cdbba4ff32cb3127a9` |
| Effect | privileges, 4 triggers and 3 helper functions on `accounts`, `ledger_entries`, `audit_logs` only. **No row is read or written.** Runs in one transaction with a 5 s lock timeout. |
| Method (the project's recorded method) | a targeted single-file `supabase db query --linked -f <file>`, **never `supabase db push`**; then `supabase migration repair --status applied 20261116120000` |
**Do not run `supabase db push`** while this file is in `supabase/migrations/` and the Chiuba-dev history lacks it: `db push` would apply it. Chiuba-dev's history currently ends at `20261113110000`.

## 2. Evidence already in hand (local, disposable PostgreSQL 17.6 unless stated)
See `financial_integrity_privilege_boundary_2026-11-16.md` for the full matrix. Summary: fresh-schema path and upgrade path both apply cleanly with a byte-identical financial fingerprint (23,762 accounts, 39,002 ledger entries on the upgrade path); direct balance, account delete/insert, ledger edit/delete/insert and audit edit/delete refused for the real service-role credential over HTTP (19/19) and by `SET ROLE`; deposit, transfer, group contribution/payout, refund, fee charge/reversal, idempotency and status changes still work; rollback verified (catalog identical afterwards, no financial data touched).

## 3. Backup (prepared and verified; read-only)
* Method: `~/chiuba-tools/backup_privilege_boundary.mjs` (REST `GET`/`HEAD` only; docker is not installed so `supabase db dump` is unavailable). Verifier: `~/chiuba-tools/verify_privilege_backup.mjs`.
* **Backup taken 2026-11-16 15:27 UTC** into `~/chiuba-tools/backups/privilege_boundary_2026-11-16T15-27-03-479Z/` (26 MB): `accounts` 11,500 rows, `ledger_entries` 19,044, `transactions` 16,217, `audit_logs` 5,282, plus `manifest.json`.
* **Verification (13/13 PASS):** every file's SHA-256 equals the manifest; row counts equal the manifest and the server (before and after export); content hashes computed from the files with the database's own formula **equal the hashes Chiuba-dev's database returned** (accounts, ledger, transactions); balance total ₦190,237,408.
* **No money has moved since the previous backup (2026-11-10):** the balance total and the ledger count (19,044) are identical.
* **What this backup is and is not:** a logical data backup of the four protected tables. It is not a hosted backup or PITR (the founder register records hosted backups are still absent). The migration itself changes no data, so the realistic recovery path for a problem is the rollback script, not a data restore; the backup and the fingerprint exist to prove the data was not touched.
* **At application time** re-run `node backup_privilege_boundary.mjs` and `verify_privilege_backup.mjs` (about two minutes) so the backup is taken immediately before the change.

## 4. Baseline check (done)
`supabase/baseline/schema_fingerprint.sql` was run read-only on Chiuba-dev and on a fresh build (baseline + the 31 tracked migrations after its cutoff, pre-correction): **5,095 objects, 0 missing, 0 extra, 1 differing** (`ledger_entries_no_duplicate_posting`, which is the same predicate shown as `01:00+01` versus `00:00+00`, a session-time-zone presentation difference; `01:00+01` and `00:00+00` are the same instant). So a fresh database built from the repository **is equivalent to Chiuba-dev today**, and the correction was tested on exactly that shape.
**After application** the baseline must be regenerated (the README rule): `node scripts/generate-schema-baseline.js supabase/baseline/chiuba_schema_baseline_<date>.sql`, re-capture `chiuba_schema_fingerprint_<date>.json` with `supabase db query --linked -f supabase/baseline/schema_fingerprint.sql -o json`, raise `CUTOFF` in `scripts/build-fresh-database.sh` to `20261116120000`, and run `tests/migration/fresh-baseline.isolated.test.ts`, `api-role-write-privileges.isolated.test.ts` and `backend-operations-after-revoke.isolated.test.ts` (the last was already made tolerant of the new refusal message).

## 5. Pre-application gates (all must be true immediately before applying)
1. Founder's explicit written approval of this plan.
2. `sha256sum supabase/migrations/20261116120000_financial_integrity_privilege_boundary.sql` equals `f309f728…671bd5`.
3. `supabase/.temp/project-ref` is `pjvspgmciblnmmulkena`; a fresh identity query returns database `postgres` on PostgreSQL 17.6.
4. A fresh backup taken and verified (section 3), and a fresh Chiuba-dev fingerprint (`scripts/dev_fingerprint.sql`) saved as the "before".
5. Chiuba-dev migration history does not already contain `20261116120000`.
6. The test status table (section 8b) shows no unexplained failure, or the founder has accepted the one noted.

## 6. Application steps
1. `supabase db query --linked -f supabase/migrations/20261116120000_financial_integrity_privilege_boundary.sql` (one transaction; stops and rolls back by itself on any error).
2. `supabase migration repair --status applied 20261116120000`.
3. Confirm the history row exists (history count increases by one; name `financial_integrity_privilege_boundary`).

## 7. Post-application verification (read-only unless stated)
1. Re-run `scripts/dev_inspect.sql` and require: `accounts` `relacl` `service_role=r`; `ledger_entries` `service_role=r`; `audit_logs` `service_role=ar`; `accounts` column-level UPDATE only on `account_status` and `updated_at` (`has_column_privilege('service_role','public.accounts','balance','UPDATE')` is false); the four triggers (`trg_ledger_no_truncate`, `trg_accounts_no_truncate`, `trg_accounts_balance_matches_ledger`, `trg_accounts_born_empty`) enabled; the three helper functions present and executable by no API role; `anon`/`authenticated` still hold nothing.
2. Re-run `scripts/dev_fingerprint.sql`: accounts, ledger and transactions hashes and counts identical to the "before" (any difference must be explained by dev activity between the two, not by the migration).
3. Smoke tests with the real application on Chiuba-dev, each approved individually: admin freeze/unfreeze of one dev account (the only direct account write), one mock deposit, one internal transfer, one group contribution and payout on a dev group. Each must succeed and leave a matching ledger entry.
4. Regenerate the baseline and fingerprint (section 4) and run the three isolated suites.
5. Update the founder register and the launch trigger register with the evidence; mark the launch blocker closed only when steps 1–3 pass.

## 8. Rollback
If a legitimate operation breaks and cannot be repaired in place: run `…down.sql` with the same single-file method. **It re-opens the vulnerability** (restores `service_role` ALL on the three tables) and touches no data; record the reason and re-apply after the fix. It must never be used to alter or erase financial history, and it cannot: the immutability triggers are not part of the migration.

## 8b. Final test status (each run individually against a printed, checked disposable target; logs in `financial_integrity_verification_2026-11-16/test_logs/`)
| Test | Result | Database |
|---|---|---|
| `financial-integrity-boundary.live` | 9/9 (fresh) and 9/9 (upgrade); the real `service_role` credential path 19/19 | G, U |
| `money-flows-http.live` (deposit, transfer, withdrawal, bills, HTTP) | 33/33 | U |
| `ledger-remediation-e2e`, `nonnegative-balance-constraint`, `float-account-types`, `ownership-attribution` | 5/5, 7/7, 6/6, 6/6 | U |
| `audit-evidence.live`, `airtime-data-journey` | 23/23, 15/15 | U |
| `emergency-fund-debt`, `rotation-renewal.live`, `admin-dissolve-refund.live` | 16/16, 8/8, 6/6 | U |
| `money-outcome.live`, `decision-paths.live` (previously self-skipped; run through a proxy on port 54341) | 26/26, 8/8 | U |
| `operating-funding-identity.live`, `operating-account-controls.live` (reran after an unexplained 6-failure batch run) | 15/15, 17/17 | U |
| `withdrawal-controls.live` (earlier failure = wrong-database fixtures) | 3/3 | U |
| `transaction-status-guard.live`, `ledger-movement-key.live` | 13/13, 6/6 | `evid_matrix` (their designed scratch database) |
| `full-lifecycle-simulation` | **PASS 1/1** on a fresh schema with the correction; **could not complete on U** because a full reconciliation over its 6,326 historic no-ledger transactions cannot finish in the test's 60-minute limit (data volume, not the correction) | V (pass), U (incomplete) |
| `function-permission-matrix.live` | **NOT RUN**: it applies the R-053 SQL; needs your explicit approval | none |
| Isolated suites (typecheck; boundary text tests; target-database guard; migration integrity; baseline-based privilege tests) | pass | none (text/PGlite) |
Unexplained: the original 6 failures of `operating-account-controls` in the batch run (cause not provable from its log; passes 17/17 on rerun). Open prerequisite for any fresh environment: the platform `suspense` account has no tracked creator (see the main evidence document, section 8).

## 9. What I am asking you to approve
The application described in sections 5–7, at a time you choose, after you have seen the final test status (section 8b), the backup evidence (section 3) and the treasury/`transactions` assessment (kept separate and **not** part of this change).

## 10. Superseded and extended (2026-11-16)
Execution steps, gates, rollback hash `48a28135…127a9` and the verified route are in `chiuba_dev_final_execution_checklist_2026-11-16.md`; results in section 10 of `financial_integrity_privilege_boundary_2026-11-16.md`. Chiuba-dev still has not received the correction.
