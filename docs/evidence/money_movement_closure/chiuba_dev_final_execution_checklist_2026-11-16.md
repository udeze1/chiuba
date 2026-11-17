# Chiuba-dev: FINAL EXECUTION CHECKLIST for the financial-integrity privilege boundary

Prepared 2026-11-16. **EXECUTED on Chiuba-dev 2026-11-16 22:03 +01 after final founder approval; see `chiuba_dev_execution_report_2026-11-16.md` (this checklist is kept as approved).** Target: Chiuba-dev (`pjvspgmciblnmmulkena`) only. Production is out of scope and untouched. This document supersedes sections 5–8 of `chiuba_dev_application_plan_privilege_boundary_2026-11-16.md` (kept as the background record).
Paths are relative to `C:\Users\DELL\chiuba`; helper scripts are under `docs/evidence/money_movement_closure/financial_integrity_verification_2026-11-16/scripts/` (`S/`) and results under `…/results/` (`RES/`).

## A. Artifacts being approved (exact versions)
| Artifact | SHA-256 |
|---|---|
| UP: `supabase/migrations/20261116120000_financial_integrity_privilege_boundary.sql` (identical to `supabase/proposed/…`) | `f309f7286239d7b06a1d8e2cdce4756e6fbca1f0bd39281f639c24fd56671bd5` |
| DOWN: `supabase/proposed/20261116120000_financial_integrity_privilege_boundary.down.sql` **(revised today: now restores exactly)** | `48a28135fc0f92c3d074e533c64dc50f67176697fa0629cdbba4ff32cb3127a9` |
The UP file was **not changed** by the safety gate. Only the DOWN file changed (it previously left two harmless but non-identical column-level grants on `accounts`).
Out of scope for this execution (separate proposals): the suspense-account migration (`20261116130000…`), `transactions` and treasury permissions.

## B. The safety gate: what was demonstrated (all on disposable PostgreSQL 17.6; nothing on Chiuba-dev except read-only SELECTs)
| Requirement | Evidence | Result |
|---|---|---|
| **Transactional execution** | `RES/atomicity_tests.txt`. A failing statement injected at three points of the real migration (after the truncate guards; after the privileges, run as one multi-statement query string; in the middle of the grants) | each leaves the catalog **identical** (0 differences across protected tables, column grants, triggers, policies, functions, default privileges, other tables and triggers); the unmodified migration then applies |
| **Live-traffic safety** | same file, A4: another session holds `ACCESS EXCLUSIVE` on `accounts` | the migration gives up after exactly **5 s** (`lock_timeout`) and changes nothing |
| **Exact-version rollback** | `RES/gate_R0_pre.json` vs `RES/gate_R4_after_rollback_v2.json` (fresh schema); `RES/gate_X0_pre.json` vs `RES/gate_X2_after_rollback.json` (copy of a 23,762-account database) | **0 differences** after DOWN `48a28135…` in every section; DOWN `3af79c35…` (the earlier version) showed 2 differences, which is why it was replaced |
| **Schema / grant / trigger / function recoverability** | the pre-state of every protected object is captured in `RES/DEV_gate_state_before.json` (Chiuba-dev, read-only); a fresh pre-correction database equals it exactly (0 differences on the protected tables and function names) | the DOWN script restores precisely that state |
| **Data untouched** | `RES/X_fp0/1/2.txt`: accounts (23,762 rows, balances, ₦520,914,472), ledger (39,002), transactions (32,980), audit counts | identical before, applied and rolled back |
| **Speed at scale** | same copy of D | apply **349 ms**, rollback **205 ms** |
| **Immediate post-application verification** | `S/post_apply_verify.sql`: 13 explicit checks, one read-only query | on a pre-correction database it FAILS 9 checks; on an applied database all PASS; run read-only on Chiuba-dev today: 9 FAIL (expected) |
| **Four-table backup remains verified** | `RES/backup_verification_gate_recheck.txt` | **13/13 PASS** more than five hours after the backup; accounts, ledger and transactions content hashes still equal the live database's |
| **R-053 (test approval only)** | `RES/R053_transaction_harness.txt`: R-053 run inside ONE transaction on `evid_matrix`, then rolled back | catalog digests before and after rollback **identical**; Chiuba-dev, production and `twopin_rehearsal` untouched |
Linked-route status (checked later on 2026-11-16): the linked CLI (2.108.0, project `pjvspgmciblnmmulkena` = Chiuba-dev) successfully ran two READ-ONLY files via `supabase db query --linked -f`, so the route is available and authenticated. Still not demonstrated: the migration itself through that route (a hosted multi-statement transaction); local multi-statement testing is the evidence. Hosted backup/PITR work was not reopened.

## C. Pre-flight gates: ALL must be true immediately before applying (stop at the first failure)
1. **Founder's written approval** of this checklist.
2. **Hash**: `sha256sum supabase/migrations/20261116120000_financial_integrity_privilege_boundary.sql` equals `f309f728…671bd5`; and `sha256sum supabase/proposed/20261116120000_financial_integrity_privilege_boundary.down.sql` equals `48a28135…127a9`.
3. **Target**: `cat supabase/.temp/project-ref` prints `pjvspgmciblnmmulkena`; `supabase db query --linked -f S/dev_identity.sql -o json` returns database `postgres`, PostgreSQL 17.6.
4. **Not already applied**: `supabase db query --linked -f S/post_apply_verify.sql -o json` reports `all_pass: false` with P10 `0` rows (migration history lacks `20261116120000`).
5. **Fresh pre-change state saved**: `supabase db query --linked -f S/gate_state.sql -o json > RES/DEV_gate_state_PREAPPLY.json`, and `diff`/`node S/cmp_state.js RES/DEV_gate_state_before.json RES/DEV_gate_state_PREAPPLY.json tables,migration_functions` shows **0 differences** (Chiuba-dev unchanged since this evidence).
6. **Backup is current**: `node ~/chiuba-tools/backup_privilege_boundary.mjs` (about 2 minutes), then `node ~/chiuba-tools/verify_privilege_backup.mjs <new dir> <fingerprint json from S/dev_fingerprint.sql>` prints `BACKUP VERIFIED`. Record the new directory name and manifest. Save the "before" fingerprint: `supabase db query --linked -f S/dev_fingerprint.sql -o json > RES/DEV_fingerprint_PREAPPLY.json`.
7. **Quiet window**: no deployment or test run in progress against Chiuba-dev; the application's scheduler/job activity is acceptable (the migration holds locks for milliseconds and aborts after 5 s rather than wait).
8. **Rollback ready**: the DOWN file path and hash are on hand; the person applying knows the abort rules in section F.

## D. Execution (about one minute of work; each step's output is saved)
1. `supabase db query --linked -f supabase/migrations/20261116120000_financial_integrity_privilege_boundary.sql` (single file, one transaction; **never `supabase db push`**). Expected: no error. On any error the whole transaction rolls back; verify with step E1 and stop.
2. `supabase migration repair --status applied 20261116120000`.
3. Confirm the history row: `supabase migration list` shows `20261116120000` applied locally and remotely (history count +1; name `financial_integrity_privilege_boundary`).

## E. Immediate post-application verification (read-only; run in this order)
| Step | Command | Required result |
|---|---|---|
| E1 | `supabase db query --linked -f S/post_apply_verify.sql -o json` | `all_pass: true`; `failed: []`; all of P1–P10 PASS |
| E2 | `supabase db query --linked -f S/gate_state.sql -o json > RES/DEV_gate_state_POSTAPPLY.json` then `node S/cmp_state.js RES/DEV_gate_state_PREAPPLY.json RES/DEV_gate_state_POSTAPPLY.json all_public_functions,default_acl_md5,all_public_tables_acl_md5,all_public_triggers_md5` | **0 differences**: nothing outside the three tables was changed |
| E3 | `supabase db query --linked -f S/dev_fingerprint.sql -o json > RES/DEV_fingerprint_POSTAPPLY.json`, compare with `…PREAPPLY.json` | accounts, ledger and transactions hashes, counts and balance total identical (any difference must be explained by application activity between the two readings, never by the migration, which writes no data) |
| E4 | `supabase db query --linked -f S/dev_inspect.sql -o json` | `accounts` `relacl` `service_role=r`; `ledger_entries` `service_role=r`; `audit_logs` `service_role=ar`; `anon`/`authenticated` none; `accounts.balance` not updatable by `service_role`; 4 new triggers enabled |
| E5 | Application smoke, each **individually approved at that time**: admin freeze then unfreeze of one dev account (the only direct account write); one mock deposit; one internal transfer; one group contribution and one payout on a dev group | each succeeds and leaves a matching ledger entry; balances agree with the ledger |
| E6 | After E1–E5 pass: regenerate the baseline and fingerprint (`node scripts/generate-schema-baseline.js …`, `supabase db query --linked -f supabase/baseline/schema_fingerprint.sql -o json`), raise `CUTOFF` in `scripts/build-fresh-database.sh` to `20261116120000`, run `tests/migration/fresh-baseline.isolated.test.ts`, `api-role-write-privileges.isolated.test.ts`, `backend-operations-after-revoke.isolated.test.ts`; update the founder register and launch trigger register; close the launch blocker only now |
Optional, needs separate approval at that moment (it executes a no-row, rolled-back statement on Chiuba-dev): `begin; set local role service_role; update public.accounts set balance = balance where false; rollback;` must raise `permission denied for table accounts`. The catalog checks above already prove the privilege.

## F. Abort and rollback rules
* **Stop and do not proceed** if any pre-flight gate fails, step D1 errors, or E1 shows any FAIL.
* **Roll back** (re-opens the vulnerability; a reviewed administrator act) only if a legitimate operation (E5, or any production-like path) is refused and cannot be repaired in place within the same window: `supabase db query --linked -f supabase/proposed/20261116120000_financial_integrity_privilege_boundary.down.sql`, then `supabase migration repair --status reverted 20261116120000`.
* **After a rollback**: `S/gate_state.sql` compared with `RES/DEV_gate_state_PREAPPLY.json` over **all** sections must show **0 differences**; `S/post_apply_verify.sql` must show the original FAIL pattern; fingerprints unchanged. Record the reason and re-apply only after the cause is fixed.
* The rollback never touches financial data and cannot: the ledger/audit immutability triggers are not part of this migration.

## G. After execution
Remaining launch work is separate: the platform `suspense` account migration (proposal tested; Chiuba-dev would be a no-op plus one index), `transactions` and treasury permission follow-ups, hosted backup/PITR (founder register, not reopened here). Note: because the tracked migration now sits in `supabase/migrations/`, `scripts/build-fresh-database.sh` applies it to every NEW local build until the baseline is regenerated; re-applying is idempotent (verified).
