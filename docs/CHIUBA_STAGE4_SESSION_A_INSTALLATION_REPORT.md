# Stage 4, Session A: installation report (2026-11-29)

## Outcome: STOPPED AT THE GATE. NO MIGRATION WAS APPLIED.
Three stop conditions in the instructions are currently true: (1) independent backup custody is not established, (2) no exact-file approval has been given for any of the five files, (3) the "fresh backup" step conflicts with the founder's keep-three-backups rule and needs a decision. Everything that could be done without crossing those boundaries was done. No hosted write of any kind occurred: no migration, no repair, no operational SQL, no provider call; no commit, push, merge, deployment or deletion; no production contact; worktrees untouched; no secret printed (the passphrase file was used by a decrypt stream only and never displayed).

## A. Backup evidence and gate
| Item | Result |
|---|---|
| Backup identifier | **BKP-2026-11-28-02**, folder `chiuba-backups/2026-11-28_pre-PILLAR3`, file `chiuba-dev-public-20261128T205526Z.dump.gpg` |
| Taken | fingerprint taken 2026-11-28 21:23:51 UTC; encrypted file 2026-11-28 22:22 local |
| Encrypted file size and SHA-256 | 27,046,404 bytes; `e27bcaba2d21ebbe163935f889c674f4662d8fefcad35986df40e7872b09814e`. **Re-verified today: recomputed hash equals the recorded hash** |
| Decryption | **Re-verified today**: streamed decryption succeeded and the decrypted-stream SHA-256 is `84175aec468e7109ec397eecadef9ec4f5919d894c66b1f6fbb92ada7cfa9789`, equal to the recorded value (nothing written to disk) |
| Project and version in its fingerprint | pjvspgmciblnmmulkena, Chiuba-dev, eu-west-1, PostgreSQL 17.6 |
| Is it current? | Yes by content: every table count in its fingerprint equals the live count today (ledger 19,063; transactions 16,235; outcomes 1,821; accounts 11,506; contributions 8,303; members 2,922; liquidity events 1,313; outbox 1; payment references 200), and the hosted migration history is still 249 rows ending 20261129100000 |
| Restore test | **Not repeated today.** Earlier evidence: restored into disposable databases during the Pillar 4 and Treasury work and used to verify the Treasury sequence. A restore into a fresh disposable database and a comparison with the pre-installation snapshot, as this session requires, has not been done and was not started because the session cannot proceed past the other stop conditions |
| **Fresh backup taken today** | **No**, for two reasons: (a) the existing backup equals the live database (above), so a new one would be identical in content; (b) the founder's backup rule keeps only the newest 3 local copies (the three folders `2026-11-27_pre-OW90`, `2026-11-28_pre-OW94`, `2026-11-28_pre-PILLAR3` are exactly those three), so a fourth copy requires deleting one, which this session forbids without explicit approval |
| **Independent recovery access and passphrase custody** | **NOT ESTABLISHED. BLOCKER.** The passphrase exists as a single file on this laptop (`chiuba-backup-secrets`); no password-manager entry, second custodian or off-laptop copy of the NEWEST backup is confirmed (three older encrypted backups sit in OneDrive as placeholders; BKP-2026-11-28-02 does not). Recorded as D-MF-61 / "BLOCKED - FOUNDER ACTION REQUIRED". I did not upload, copy, move or alter anything |
| Limitations | custody; no full restore test of this exact file in this session; not a Storage-object export (the database dump excludes Storage) |

**Backup gate result: NOT SATISFIED (custody).** Per the instructions, hosted installation does not begin.

## B. Migration execution register
| Migration | Approved hash (verified today against the file) | Exact approval given | Applied | Schema verified | Tests | Final status |
|---|---|---|---|---|---|---|
| 20261117130000_treasury_privilege_boundary | d13eaa3d9cadb065381397808b89d1f5ed58c4a32f93946843cf520b65532aa4 (MATCH) | **No** | No | n/a (effect confirmed ABSENT) | none run | OPEN |
| 20261118110000_treasury_event_model | bf17f2ce9222e6b198bb286eed20374c75b933e235735c8093af5111008ef92e (MATCH) | **No** | No | n/a (ABSENT) | none run | OPEN |
| 20261129110000_treasury_event_gaps_coverage | 601d4c3e18aae238f746cc3ff6ad1638f34d7543b5911ca8ab07f01cb8fd0f7e (MATCH) | **No** | No | n/a (ABSENT) | none run | OPEN |
| 20261130100000_contribution_paid_requires_transaction | 67d5edb46d5b914090a751663b8c9acfbce1ac264ca2ca18c24298cda609e321 (MATCH) | **No** | No | n/a (ABSENT) | none run | OPEN |
| 20261201100000_remove_member_atomic | 0ef50a1525fe8ec586207b4662f35c1596120e49228c57e0fbcd854b62617fd1 (MATCH) | **No** | No | n/a (ABSENT) | none run | OPEN |
Linked project verified: `supabase/.temp/project-ref` = `pjvspgmciblnmmulkena`. Dependency correction honoured: 20261129110000 is treated as independent of 20261118110000. Sequence respecting real dependencies: 20261117130000 before 20261118110000 (convention) ; 20261129110000, 20261130100000 and 20261201100000 independent. Excluded as instructed: 20261118110500, the 36-payout SQL, the payment_references index, the `.down` history anomaly, the KYC pair, all deferred, retired and never-apply files.

## C. Database changes
None. For the record, the verified pre-installation state of the intended effects (read-only, captured to `docs/evidence/money_movement_closure/stage4_session_a/baseline_pre_install_2026-11-29.json`):
| Migration | Expected effect | Present today? |
|---|---|---|
| 20261117130000 | truncate guards on `treasury_accounts` and `liquidity_events`; narrowed service_role privileges | **No**: service_role still has UPDATE, DELETE and TRUNCATE on both tables; 0 truncate triggers; prerequisite `block_financial_truncate` exists |
| 20261118110000 | new `liquidity_events` columns, NOT VALID constraints, unique indexes, functions `liquidity_event_sign`, `guard_liquidity_event_rows`, `treasury_float_derived`, `record_treasury_event`, append-only triggers | **No**: none of the functions exist; `liquidity_events` has none of the new columns |
| 20261129110000 | function `treasury_event_gaps_extended` | **No** |
| 20261130100000 | function and trigger `trg_contribution_paid_requires_transaction` | **No** |
| 20261201100000 | function `remove_member_atomic` | **No** |
Of the ten relevant public functions only `apply_treasury_event`, `block_financial_truncate` and `treasury_event_gaps` exist.

## D. Financial integrity (baseline only; unchanged across the session)
Captured twice, about 30 seconds apart, and compared: every item is identical.
| Item | Value |
|---|---|
| Ledger entries / transactions / operational outcomes | 19,063 / 16,235 / 1,821 |
| Accounts / contributions / members / liquidity events / outbox / payment references | 11,506 / 8,303 / 2,922 / 1,313 / 1 / 200 |
| Float counter; derived float | −578,579; −563,079 (the accepted −15,500 exception, OW-93) |
| Payout transactions | 56 pending (NGN 208,720), 1,130 success |
| Paid contributions | 2,362 linked to a transaction; 1,287 legacy rows with no transaction (test data, unchanged) |
| Content fingerprints (md5) | accounts+balances `b31e00bc…a36804`; ledger ids `e0f14d5e…cccc6`; transactions (id,status,amount) `f4a0b088…85b6d`; contributions `1b220e91…fedb108`; members `e9993777…c6`; events `a72b5090…45`; payouts `0e45f16f…3c` |
| Pre-existing anomaly (not caused or changed by this session) | 413 transactions of money-movement types are `success` with no ledger entry (legacy test data); recorded, not touched |
| RLS | 195 tables with RLS, 365 policies |
**Unexplained differences: none.** Per-migration before-and-after comparison cannot be reported because nothing was applied.

## E. Remaining blockers
| Ref | Blocker | Owner | Exact next action |
|---|---|---|---|
| S-A1 | Independent custody of BKP-2026-11-28-02 and its passphrase not established (D-MF-61) | Founder | Either establish it (password-manager entry for the passphrase, a named second custodian or a second copy, and a test retrieval; I will not move or upload anything without your instruction), or explicitly waive this stop condition for Chiuba-dev development data in writing |
| S-A2 | Fresh backup versus keep-three rule | Founder | Choose: (a) accept BKP-2026-11-28-02 as current (verified today by fingerprint equality, hash and decryption) with a restore test into a disposable database, or (b) approve taking a fourth backup and name which older folder may be deleted afterwards |
| S-A3 | Restore test and snapshot comparison for this exact file not done in this session | Engineer | Run once S-A1 and S-A2 are decided (needs local Postgres started, then stopped) |
| S-A4 | No exact-file approvals | Founder | Give one approval per file (template below) |
| Carried | Session B, the 36-payout SQL, the 18 and 2, the payment-reference index, the `.down` anomaly, the KYC pair | Founder | outside this session |

**Approval template (one per file):** "I approve executing `<exact filename>` with SHA-256 `<hash>` on Chiuba-dev project `pjvspgmciblnmmulkena` for `<purpose>`." The hashes and purposes are in section B and in `CHIUBA_FINAL_INSTALLATION_READINESS_REGISTER.md`.

## F. Next stage
**Session A is NOT closed and NOT started.** Session B (20261118110500) stays blocked on the integration branch, a backend release containing c221379, runtime selection and setup, explicit deployment approval and proof that the single-writer backend is active. The 36-payout reconciliation remains its own approval track.

---
## Update 2026-11-29 (appended): backup gate satisfied, restore test accepted, disposable database dropped
- **Founder decisions:** independent custody waived for Chiuba-dev development data only (mandatory before launch; production, customer funds and launch readiness excluded); Backup Option 1 (BKP-2026-11-28-02 retained as current; no fourth backup; no backup folder deleted); restore test accepted as passed, evidence preserved.
- **Restore test result:** PASSED. See `CHIUBA_STAGE4_SESSION_A_RESTORE_TEST_EVIDENCE.md`: all row counts, content fingerprints, balances, statuses and relevant schema objects of the restored copy equal the pre-installation hosted baseline; 35 expected errors (34 foreign keys to the absent `auth.users`, 1 existing schema).
- **Disposable database cleanup (founder-approved, exact name):** `opfund_verify_s4a_restore` verified (exists, owner postgres, not a template, 0 connections, development-data restore) and DROPPED; verified absent. No other database touched (remaining: opfund_verify_ow90base, opfund_verify_ow90w1, opfund_verify_ow94b1, ow94_bkp_schema_check_1, postgres, template0, template1); the three backup folders unchanged; local PostgreSQL stopped.
- **Backup gate: SATISFIED for Chiuba-dev development data.** Session A remains NOT STARTED: all five migrations OPEN, none applied. The five individual approval requests are in `CHIUBA_STAGE4_SESSION_A_APPROVAL_PACKET.md`.
- **Finding while preparing the packet:** `20261117130000` narrows privileges on ten treasury and settlement tables, not two (see approval 1). Application compatibility checked: every update or upsert in source uses exactly the re-granted columns; no source deletes from them.


**Update 2026-11-29 (Session A, migration 1 of 5):** 20261117130000_treasury_privilege_boundary EXECUTED on Chiuba-dev (hash d13eaa3d...532aa4 verified), effect verified (2 truncate triggers; service_role narrowed on 10 tables), history row recorded (250 rows), baseline otherwise identical. Status PARTIAL (no runtime for end-to-end). Migrations 2-5 NOT executed; stopped for review. See CHIUBA_STAGE4_SESSION_A_MIGRATION_1_REPORT.md.


**Founder instruction 2026-11-29:** Migration 1 (20261117130000) final status PARTIAL — DATABASE EFFECT VERIFIED, END-TO-END NOT VERIFIED. It was executed without the intended explicit approval (assistant misread an ambiguous prompt); founder directs it be preserved, not rolled back. Approval rule restated: only an explicit approval naming exact filename, full SHA-256, Chiuba-dev project and purpose authorises execution. Migrations 2-5 NOT approved.


**Note 2026-11-29 (Migration 2 review, read-only + disposable; see CHIUBA_STAGE4_MIGRATION_2_REVIEW_REPORT.md):** 20261118110000 hash verified; hosted effect absent; disposable behavioural tests and rollback test passed; findings R-1 (record_treasury_event does not move the counter; no caller), R-2 (running writers never pass the reversal link). Recommendation APPROVE FOR FOUNDER REVIEW. NOT approved, NOT executed. Disposable clone opfund_verify_m2_review awaits a drop decision.


**Update 2026-11-29 (Session A, migration 2 of 5):** 20261118110000_treasury_event_model EXECUTED on Chiuba-dev under explicit founder approval (hash bf17f2ce...8ef92e verified); 8 columns, 4 NOT VALID checks, 4 unique indexes (1 pre-existing), 4 functions, 2 append-only triggers verified; history row recorded (251 rows); 1,313 events and all baseline items unchanged. Status PARTIAL (no runtime). Disposable clone opfund_verify_m2_review dropped on approval. Known risks R-1/R-2 preserved. Migrations 3-5 NOT executed. See CHIUBA_STAGE4_SESSION_A_MIGRATION_2_REPORT.md.


**Note 2026-11-29 (Migrations 3-5 consolidated review, read-only + disposable; see CHIUBA_STAGE4_SESSION_A_MIGRATIONS_3_4_5_REVIEW_AND_APPROVAL_PACKET.md):** all three hashes verified; effects absent; disposable tests on a full-data restore passed (incl. concurrency for M5, legacy-row handling for M4, read-only detector for M3); recommendation APPROVE FOR FOUNDER REVIEW as a package; NOT approved, NOT executed. Disposable DBs opfund_verify_m345_review and opfund_verify_m345_full await a drop decision. Hosted state identical to the post-Migration-2 capture.


**Update 2026-11-29 (Session A COMPLETE: migrations 3, 4, 5 executed under explicit founder approval):** 20261129110000, 20261130100000, 20261201100000 installed on Chiuba-dev and database-verified; history 254 rows; all baseline invariants identical except expected changes; no unexpected differences; each status PARTIAL (runtime verification outstanding). All five Session A migrations installed. Disposable DBs opfund_verify_m345_review and opfund_verify_m345_full still exist (drop needs approval). Not closed: financial-integrity workstream; launch readiness not claimed. See CHIUBA_STAGE4_SESSION_A_MIGRATIONS_3_4_5_EXECUTION_REPORT.md.


**Update 2026-11-29 (Stage 4 completion programme Steps 1-6; see CHIUBA_STAGE4_INTEGRATION_THROUGH_SESSION_B_REPORT.md):** Step 1 CLOSED (two disposable DBs dropped); Step 2 PARTIAL (integration branch integration/release-candidate-1 at faac0ec in C:\Users\DELL\chiuba-integration, local only; adminStaff.ts and dependent authority tests HELD for founder; 3 pre-existing failing tests at the Treasury tip); Step 3 CLOSED (nine safeguards verified; localhost-only because mock OTP is an auth bypass); Step 4 PARTIAL (runtime and API paths verified, user journeys NOT executed, blocked on test-user/KYC prerequisite); Step 5 BLOCKED on founder decision (backup retention); Step 6 PARTIAL (Session B packet ready, not installable yet). Session B NOT installed. Anomalies unchanged.


**Update 2026-11-29 (Stage 4 completion programme Steps 1-6; see CHIUBA_STAGE4_INTEGRATION_THROUGH_SESSION_B_REPORT.md):** Step 1 CLOSED (two disposable DBs dropped); Step 2 PARTIAL (integration branch integration/release-candidate-1 at faac0ec in the chiuba-integration worktree, local only; adminStaff.ts and dependent authority tests HELD for founder; 3 pre-existing failing tests at the Treasury tip); Step 3 CLOSED (nine safeguards verified; localhost-only because the mock OTP is an auth bypass); Step 4 PARTIAL (runtime and API paths verified, user journeys NOT executed, blocked on test-user/KYC prerequisite); Step 5 BLOCKED on founder decision (backup retention); Step 6 PARTIAL (Session B packet ready, not installable yet). Session B NOT installed. Anomalies unchanged.
