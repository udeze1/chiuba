# Chiuba-dev execution report: financial-integrity privilege boundary (migration 20261116120000), 2026-11-16

Target: Chiuba-dev, project `pjvspgmciblnmmulkena`, **only**. Production untouched. Founder final approval given 2026-11-16. Paths: `S/` = `financial_integrity_verification_2026-11-16/scripts/`, `RES/` = `…/results/`.

## 1. Pre-application gates (all passed)
| Gate | Result |
|---|---|
| Migration SHA-256 | `f309f7286239d7b06a1d8e2cdce4756e6fbca1f0bd39281f639c24fd56671bd5` (computed from the file just before applying) |
| Project identity | `supabase/.temp/project-ref` = `pjvspgmciblnmmulkena`; `dev_identity.sql` = database `postgres`, PostgreSQL 17.6, 189 public tables, 151 public functions |
| Not already applied | `post_apply_verify.sql` all_pass false (RES/DEV_post_apply_verify_PREAPPLY.json) |
| Pre-change catalog state | RES/DEV_gate_state_PREAPPLY.json vs the saved expected RES/DEV_gate_state_before.json: **0 differences** |
| Transaction behaviour of the CLI route | rolled-back probe (earlier, approved): error aborts everything, nothing persisted |
| Fingerprint (21:00:37 UTC) | accounts 11,500 rows, md5 `7487091a…`, balance total 190,237,408; ledger_entries 19,044 `b0357e94…`; transactions 16,217 `546af4fa…`; audit_logs 5,282 (RES/DEV_fingerprint_PREAPPLY.json) |
| Fresh backup | `~/chiuba-tools/backups/privilege_boundary_2026-11-16T21-02-20-336Z/` (accounts 11,500; ledger_entries 19,044; transactions 16,217; audit_logs 5,282). manifest.json SHA-256 `6bb5a5de6c47d27aaacdc9c85f3fcead3bcc88a06445eda19239b86191ea45ec`. `verify_privilege_backup.mjs` printed **BACKUP VERIFIED**, 13/13 PASS |
| Comparison with the previous baseline | the four table-file SHA-256s of the new backup are **identical** to the 15:27 backup (e.g. accounts `0eec66d2…`, ledger `ae436c8d…`, transactions `a130352d…`): no ledger or audit row changed or disappeared |
Incident note: the first two backup attempts failed with a network `ConnectTimeoutError` (read-only GETs, nothing written to the database) and left two incomplete folders (`…T21-00-39-616Z`, `…T21-01-21-542Z`, each only accounts.json). They are NOT valid backups and were not used; the third attempt succeeded and is the verified backup. Nothing was deleted.

## 2. Execution
Command: `supabase db query --linked -f supabase/migrations/20261116120000_financial_integrity_privilege_boundary.sql -o json` at 22:03:38–22:03:44 (+01). **Exit code 0, no error**, no rows returned (RES/DEV_APPLY_output.json). No retry was needed. No other migration was applied. Migration files were not modified.

## 3. Post-application verification
| Check | Result |
|---|---|
| E1 `post_apply_verify.sql` (13 checks) before the history repair | 12 PASS; the only FAIL was P10 (history row), expected because the founder ordered the history repair last (RES/DEV_post_apply_verify_POSTAPPLY.json) |
| E1 after the repair | **all_pass true, failed [], 13/13** (RES/DEV_post_apply_verify_FINAL.json) |
| P1–P5 | accounts: service_role holds exactly SELECT + column UPDATE on `account_status`/`updated_at` only; ledger_entries SELECT; audit_logs INSERT+SELECT; anon/authenticated nothing |
| P6a–d | both TRUNCATE guards, the deferred balance-matches-ledger trigger and the born-empty trigger exist and are enabled; P7 pre-existing protections still enabled; P8 helper functions owned by postgres, not executable by API roles; P9 RLS still on |
| E2 catalog comparison | functions, default privileges and other-table grants: **0 differences**. The all-triggers hash differs by exactly one object: the new `trg_ledger_no_truncate` on `ledger_entries` (excluding it the hash equals the pre-change value `d8cce158…`; confirmed by a read-only query) |
| E3 fingerprints (pre vs post, and again after the probes) | accounts, ledger_entries, transactions, audit_logs **IDENTICAL** (RES/DEV_fingerprint_POSTAPPLY.json, RES/DEV_fingerprint_FINAL.json) |
| E4 inspection | RES/DEV_inspect_POSTAPPLY.json: `balance` and every column other than `account_status`/`updated_at` not updatable by service_role |
| Behaviour probes (rolled back; each block ends in RAISE EXCEPTION, so nothing is committed): `S/dev_postapply_behaviour_probe.sql`, `…probe2.sql`; RES/DEV_postapply_behaviour_probe*.txt | as service_role: `process_ledger_credit` works (balance 0→1, one ledger entry), `process_wallet_transfer` works (2 ledger entries), freeze then restore of `account_status` works; UPDATE `accounts.balance`, INSERT/DELETE `accounts`, UPDATE/DELETE/INSERT `ledger_entries`, UPDATE/DELETE `audit_logs`, TRUNCATE of both tables are all refused (`permission denied`); audit INSERT+SELECT privileges present. As the owner: TRUNCATE `ledger_entries` and `accounts` blocked by the guard ("financial records are never bulk-erased"); a new account with balance 500 blocked; a balance change with no ledger entry blocked by the deferred check |
| Residue | no probe tables, no idle-in-transaction sessions, fingerprints unchanged |
Probe 1 contained two probe artefacts, corrected by probe 2 and stated here for honesty: a type error in my freeze test, and its accounts TRUNCATE was stopped by PostgreSQL's pending-trigger-events rule rather than by our guard; probe 2 re-tested both cleanly and passed.

## 4. Application smoke tests: what was and was not run
The checklist E5 smoke tests were run as the **rolled-back database-level probes above**, calling the real production posting functions as `service_role` (credit, internal transfer, freeze/unfreeze). They were NOT run through the backend API, because that would write permanent, immutable ledger rows to Chiuba-dev. **Not run:** a mock deposit through the API, a group contribution and a payout on a dev group. These need separate approval or an explicit decision that the rolled-back probes suffice.

## 5. Migration history
`supabase migration repair --status applied 20261116120000` was run only after the checks passed. `supabase migration list --linked` shows `20261116120000 | 20261116120000` (local and remote). `supabase_migrations.schema_migrations` row: `20261116120000:financial_integrity_privilege_boundary`. P10 passes.

## 6. E6: baseline regeneration and repository follow-up (no staging, no commits)
* `node scripts/generate-schema-baseline.js` (read-only SELECTs on Chiuba-dev) wrote `supabase/baseline/chiuba_schema_baseline_2026-11-16.sql` (189 tables, 681 constraints), plus `chiuba_schema_fingerprint_2026-11-16.json` (5,103 objects). The 2026-11-06 files are kept; the tools select the newest by name. `scripts/build-fresh-database.sh` CUTOFF raised to `20261116120000`.
* The regenerated baseline carries migrations 20261107–20261113 and the correction, which the 2026-11-06 baseline did not. Two consequences, fixed without touching any migration or schema:
  1. `tests/migration/fresh-baseline.isolated.test.ts`: one index (`ledger_entries_no_duplicate_posting`) hashed differently only because the local test database rendered its timestamp literal in the machine's zone (`+01`) while the fingerprint came from a UTC session. The test build now sets `TIME ZONE 'UTC'`. This was a rendering artefact, not a schema difference.
  2. `tests/security/backend-operations-after-revoke.isolated.test.ts`: its fixture inserted accounts as service_role, which the correction now forbids; accounts are created by the owner, as production functions do (assertions unchanged).
  3. `docs/launch/CHIUBA_LAUNCH_TRIGGER_REGISTER.md`: two rows added so the register lists the three new trigger functions and ten pre-existing ones that the regenerated baseline exposed (`audit_block_mutation`, `events_protect`, `refuse_webhook_evidence_change`, `enforce_ledger_entry_integrity`, `enforce_ledger_fund_segregation`, `enforce_ef_debt_integrity`, `guard_success_requires_ledger`, three `guard_*_test_origin*`). The descriptions of the pre-existing ones are from their names and the earlier assessment, not re-read function bodies.
* Final runs: `tsc --noEmit` exit 0; migration-integrity 61/61; fresh-baseline 4/4; api-role-write-privileges 10/10; backend-operations-after-revoke 6/6; financial-integrity-boundary 13/13; test-db-target-guard 8/8; platform-suspense-account 7/7; trigger-register 21/21.

## 7. Boundaries observed
Production not accessed. Not applied: the suspense-account proposal, any treasury/`transactions` permission change, R-053. No customer balance, ledger entry or audit row changed (fingerprints identical). `twopin_rehearsal` and A–D databases untouched. Nothing staged, committed, pushed or deployed. Hosted backup/PITR (D-S1-01) remains OPEN and is not reopened.

## 8. Remaining items
Production application of this correction (needs its own approval and verification); API-level smoke tests (section 4); suspense-account migration; `transactions` and treasury permission follow-ups; G7 gap-register text; D-S1-01 hosted backup/PITR; the old rollback hash `3af79c35…` appears only where it explains the replacement.

## 9. Later the same day
API-level verification on a disposable database, the direct-write inventory, the trigger-register verification from function bodies, the G7 documentation correction and the closure recommendation (NOT CLOSED, with reasons) are in `money_movement_closure_report_2026-11-16.md`. Section 4 above (smoke tests) is superseded for the disposable level only; Chiuba-dev still received no API-level run.
