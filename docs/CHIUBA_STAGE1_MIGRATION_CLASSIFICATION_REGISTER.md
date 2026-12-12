# Stage 1: authoritative migration classification register (2026-11-29)

Read-only. No migration file was retired, deleted, renamed or modified. Full per-file rows (all 414 files with version, filename, location, purpose, hosted and schema status, dependency, validity, blocker, risk, recommendation and evidence) are in `CHIUBA_COMPLETE_MIGRATION_INVENTORY.md`; the history-versus-schema comparison is in `CHIUBA_MIGRATION_VS_HOSTED_SCHEMA_RECONCILIATION.md`. This register is the closing layer: it resolves the previously "unclassified six" and every remaining discrepancy, each with an explicit blocker and owner.

## 1. The "six unclassified" files
The earlier summary classified 13 of the 19 proposed-only files (6 install + 6 retire + 1 never-apply). The remaining six are the DEFERRED files. They were classified "Defer" but without a resolved blocker and owner; that is now done.

| # | Version / file | Final classification | Exact blocker | Owner | Reopens when | Needed for financial-integrity closure? |
|---|---|---|---|---|---|---|
| 1 | 20261027000000_reconciliation_subject_key | DEFERRED, valid, optional | No application code writes the `subject_key` column (the app still writes a text marker, `reconciliation.ts`); installing it changes nothing until code does. Its original blocker (4,363 open findings) has cleared: 34 open of 4,394 | Engineer proposes, founder approves scope | pre-launch hardening list is decided | No (database-enforced de-duplication of open findings is hardening, not a closure requirement). Founder to confirm |
| 2 | 20261113100000_notification_delivery_priority_rank | DEFERRED, valid, optional | Frozen Notification Platform; needs founder approval (OW-41); column and 2 indexes absent | Founder | notification backlog becomes a real problem or the founder approves | No |
| 3 | 20261113120000_operating_account_controls | DEFERRED, valid, large; **an open financial control** | D-MF-29 is AWAITING DECISION: seven rules approved as direction, but the operating floor, monthly discretionary budget and second officer are unconfigured; "applied on Chiuba-dev: no"; the application needs its own approval; the file is 528 lines (3 tables, about 20 functions, 14 triggers) and rebuilds the transaction-type constraint (compatible today: hosted list plus `operating_funding`) | Founder (numbers and approval) | founder sets floor, budget and second officer and approves the application release | **Yes, as a recorded gap**: referral rewards, chargeback refunds and admin reversals are paid from `chiuba_operating` with no floor or budget gate hosted. It must be either installed, or accepted as a launch risk by the founder. It is not an install candidate in this programme without the founder's numbers |
| 4 | 20261118100000_kyc_atomic_decision | DEFERRED: transferred to Stage 6 (KYC gap workstream) | Not inspected further, by instruction; classification as already recorded: valid, absent, deferred under D-MF-42 | Founder (Stage 6) | founder starts the KYC workstream | No, handled in Stage 6 |
| 5 | 20261118100500_kyc_direct_write_lock | DEFERRED: transferred to Stage 6; **must never precede the route change** | as above; recorded danger: applying it before the code change breaks KYC writes silently | Founder (Stage 6) | KYC workstream | No, handled in Stage 6 |
| 6 | 20261126130000_frozen_debit_role_seed | DEFERRED, valid | Version collision with the installed `20261126130000_frozen_debit_authority_identity`, so it cannot be tracked under that version; it only creates one role row assigned to nobody; no named staff are assigned yet | Engineer renumbers; founder decides who is assigned | the founder names the individuals who will hold the frozen-debit permission | No (access administration, not money movement) |

## 2. Resolution of every other discrepancy
| Discrepancy | Resolution and evidence | Status |
|---|---|---|
| 2 stale duplicate pairs with differing content (`20261031120000_restrict_function_execute`, `20261031130000_transaction_status_guard`) | Diffed: the proposed/ copies differ only by a header comment ("SUPERSEDED COPY 2026-11-17") and, for the status guard, the absence of the `BEGIN;`/`COMMIT;` wrapper; no functional difference. Both migrations are installed (history). The migrations/ copies are canonical | RESOLVED |
| Divergent worktree copies (`proposed/20261031130000...` main 84 lines vs 83; `20261118110000...down.sql` main `c9d97dc6` vs lineage `81db385c`) | First is the same header/wrapper difference. Second: the lineage file is the corrected rollback (it deliberately leaves the OW-90 index in place); the main tree holds an older rollback and must not be used | RESOLVED (lineage canonical) |
| `20260707_notification_platform_schema`: 3 named constraints absent (valid_attempt_count, valid_delivery_timestamp_order, security_alerts_cannot_be_fully_disabled) | The `notifications` table no longer has an `attempt_count` column; delivery attempts moved to `notification_deliveries`, which carries `valid_attempt_number`; the security-alert protection was reworked by the installed `20260711_preserve_security_alerts_guard`. The constraints are obsolete by redesign. (The 20260711 guard's body was not inspected here.) | RESOLVED (obsolete by design) |
| `20260912` `process_operating_debit` absent | Explicitly dropped by installed `20260912b_platform_fee_atomic_rpcs` ("superseded by the atomic RPCs") | RESOLVED |
| History name `20261120130000 fee_like_insert_guard.down` | The up effect is present (trigger and broadened guard exist); name only. A name repair is a history edit | RESOLVED functionally; the rename is OPTIONAL and needs its own founder approval |
| Cosmetic name `20260702` (`20260702_consent_records_v2`) | no functional effect | RESOLVED (no action) |
| Version collision `20261126130000` | see row 6 above | OWNED (engineer, on demand) |
| 36 stale duplicate copies in proposed/ | each has an installed copy in migrations/ with a history row | RESOLVED; copies are retirement candidates for a later approved commit |
| 6 retire-class proposals | effects verified present in installed migrations (inventory section 1) | RESOLVED; file retirement needs an approved commit later |
| `20261120100000` | rejected Option A; NEVER APPLY | RESOLVED |
| 10 historical paths in no ref | promoted/renamed/superseded (inventory section 6) | RESOLVED |
| Optional unique index `payment_references (provider, provider_reference)` (in the stale 2026-10-25 proposal, left out of the promoted file) | Hosted: 200 rows, 0 duplicate references, so it could be created; it was marked OPTIONAL in the original and deliberately omitted | OPEN (a founder/Pillar 1 choice, not an install item); owner: founder; reopens at Stage 5 payment-verification review |
| 71 installed migrations create nothing parseable (seeds, grants, alters) | Cannot be verified by object presence; the history row is the only evidence. A fingerprint comparison of the hosted schema against `supabase/baseline/chiuba_schema_baseline_2026-11-20.sql` is the stronger check and has NOT been run | UNVERIFIED by method limit; owner: engineer; resolution path: run the fingerprint comparison read-only in Stage 4 pre-checks if the founder wants it |
| RLS policies (365) compared only for decisive objects | not compared policy by policy | UNVERIFIED by method limit; same owner and path |

## 3. Final counts after this register
| Class | Count | Files |
|---|---|---|
| Installed, in hosted history | 249 | |
| Held by the founder, in migrations/, not installed | 1 | 20261104110000 |
| Proposed-only: INSTALL candidates (necessary) | 6 | 20261117130000, 20261118110000, 20261129110000, 20261118110500, 20261130100000, 20261201100000 |
| Proposed-only: RETIRE (already in effect or superseded) | 6 | 20261026000000, 20261028000000, 20261117100000, 20261118130000, 20261119120000, 20261120120000 |
| Proposed-only: NEVER APPLY | 1 | 20261120100000 |
| Proposed-only: DEFERRED with owner and condition | 6 | section 1 |
| Unversioned verification scripts (not migrations) | 3 | counter_drift_report, stage1_protection_verification, stage2_snapshot_verification |
| Stale duplicate copies | 36 | |
| Baseline reference files | 5 | |
| Operational financial SQL (not a migration) | 1 package | `pillar4_36_payout_reconciliation.sql` (b3213d92...513b) |

## 4. Exit condition check
No unexplained migration file, proposed-only migration or history discrepancy remains. Items that cannot be fully resolved are carried with an explicit blocker and owner: the optional payment-reference index (founder), the two method limits (engineer), the optional history rename (founder), and the operating-account controls (founder, a recorded financial-control gap). **Stage 1: MET.**
