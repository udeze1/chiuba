# Chiuba migration history versus hosted schema reconciliation (read-only, 2026-11-29)

Target: Chiuba-dev (development data, not production), project pjvspgmciblnmmulkena, eu-west-1, PostgreSQL 17.6. Only SELECT queries were run. No migration, repair, operational SQL, commit, push or deletion occurred. No secrets are printed.

## 1. What was compared
Hosted: `supabase_migrations.schema_migrations` (249 rows, first `20260701`, latest `20261129100000`); catalog counts 195 public tables, 237 public functions, 154 non-internal triggers, 365 public policies; extensions pg_graphql, pg_stat_statements, pgcrypto, plpgsql, supabase_vault, uuid-ossp. Files: 414 unique migration-like SQL files across all refs and worktrees (see the inventory). Method: for every file, parse the objects it creates (functions, tables, indexes, triggers, columns, constraints) and test their presence; for the decisive files, targeted table-qualified checks (privileges, function bodies, column lists, row counts).

**Limits (stated plainly):** (1) Object presence for indexes, columns and constraints was tested by NAME across the whole schema, not qualified by table, so a name that exists on another table can look "present"; every file that drives a decision was re-checked with table-qualified queries, and where that changed the answer it is stated below (for example the Treasury file's columns). (2) 71 installed migrations create nothing parseable (data seeds, grants, alters): for these the history row is the only evidence, so they are "history-only". (3) RLS policies, grants and extensions were compared for the decisive objects only, not policy by policy for all 365 policies: UNVERIFIED in full. (4) A function can exist with a different body than a file declares; function bodies were compared only for the guard functions named below.

## 2. History versus files
| Check | Result |
|---|---|
| Hosted history rows with no file in migrations/ | 0 (the apparent 49 were my first parser mishandling letter-suffixed early versions such as 20260718b; corrected) |
| Files in migrations/ whose version is in hosted history | 249 of 250 |
| File in migrations/ not in history | 1: `20261104110000_financial_identity_dual_runs` (held by the founder; objects absent, consistent) |
| Name mismatches | `20260702`: hosted name `20260702_consent_records_v2` (date repeated in the name; cosmetic). `20261120130000`: hosted name `fee_like_insert_guard.down`, file name `fee_like_insert_guard`: the guard trigger `trg_transactions_fee_like_insert` and the broadened `guard_success_requires_ledger` (covers fee, fee_reversal, reversal, refund, reward) both EXIST, so the up effect is present and only the history NAME is wrong. A name repair is a history edit and needs its own approval; there is no functional gap |
| Version collisions | `20261126130000`: two files, `frozen_debit_authority_identity` (installed, in migrations/) and `frozen_debit_role_seed` (proposed only). The collision blocks tracking the seed under that version. The early letter-suffix versions (e.g. 20260718, 20260718b..f) are distinct hosted versions, not collisions |
| Stale duplicate files | 36 files in proposed/ share a name with an installed file in migrations/; 34 are byte-identical (ignoring line endings), 2 differ (`20261031120000_restrict_function_execute`, `20261031130000_transaction_status_guard`); the installed copy in migrations/ is the one that matches history. Divergent worktree copies also exist for `proposed/20261031130000_transaction_status_guard.sql` (main tree 84 lines versus 83 elsewhere) and `proposed/20261118110000_treasury_event_model.down.sql` (the main tree holds an older rollback, `c9d97dc6`; the lineage holds the corrected one, `81db385c`: the lineage copy is canonical) |

## 3. Effects present without their own history entry (applied "another way")
| Proposal (not in history) | Evidence the effect exists | Origin |
|---|---|---|
| 20261026000000 ledger_integrity_guards | assert_whole_naira, enforce_ledger_entry_integrity, ledger_entries_no_duplicate_posting, the two integrity triggers, all nine money functions | regenerated and installed as `20261111110000` |
| 20261028000000 ef_debt_integrity | ef_disbursement_is_backed, enforce_ef_debt_integrity, trg_ef_debt_integrity, trg_ef_debt_no_truncate | installed as `20261111120000` |
| 20261117100000 transactions_privilege_boundary | service_role: no DELETE, no TRUNCATE, no table UPDATE; UPDATE only on metadata, reference, settlement_batch_id, status, updated_at; trg_transactions_no_truncate | the identical GRANT is in installed `20261119110000` |
| 20261118130000 transaction_evidence_guard | payment_references UPDATE only on status, response_payload; transaction_attempts UPDATE only on status, error_code, error_message, metadata; no DELETE; guard_transaction_facts | installed `20261119110000` |
| 20261119120000 success_requires_ledger | hosted guard body lists fee, fee_reversal, reversal, refund, reward | installed `20261120130000` (broader than the reviewed proposal) |
| 20261120120000 atomic_posting_functions | _atomic_claim, post_fee_charge, post_reversal_credit, post_operating_credit, post_fee_reversal, post_suspense_refund_out | installed `20261125100000` (v2) |
No evidence was found of a manual schema change with no tracked source for these; each has an installed, tracked source.

## 4. Installed migrations whose declared objects are not all present (15 files)
| Version | Finding | Verdict |
|---|---|---|
| 20260701, 20260704b, 20260720c, 20260822, 20260916, 20260917, 20261002091118, 20261009130000, 20260804, 20261101100000, 20261111110000 | the "absent" object is a parser artefact (a word read as a name, a template or dynamic name in a comment) | no real gap |
| 20260830 savings_goals | table absent | intentional: created, then removed by installed `20260831_revert_savings_goals` |
| 20260912 platform_accounts_chiuba_operating_mfb_mirror | `process_operating_debit` absent | expected: referenced again by `20260912b`, i.e. replaced; which migration dropped it was not traced: UNVERIFIED, no functional impact found |
| 20260707 notification_platform_schema | three named CHECK constraints (valid_attempt_count, valid_delivery_timestamp_order, security_alerts_cannot_be_fully_disabled) not found under those names; only `valid_attempt_number` exists on notification_deliveries | UNVERIFIED: possibly inline or renamed; frozen platform; listed for later investigation, not a launch blocker found |
| 20261104110000 | tables and triggers absent | the held migration; correct |

## 5. Proposed migrations versus the schema (the decisive table)
| Version | Intended effect | Status (1 present, 2 partial, 3 absent, 4 superseded, 5 obsolete, 6 blocked, 7 uncertain) |
|---|---|---|
| 20261026000000 | whole-naira and integrity guards | 4 superseded by 20261111110000; the optional unique index `payment_references_provider_reference_key` is absent (200 rows, 0 duplicate references, so it could be created; it was deliberately left out of the promoted file) |
| 20261027000000 | reconciliation subject_key column | 3 absent (columns of reconciliation_mismatches: no subject_key); open findings now 34 of 4,394 (it was 4,363 open when the file was written), so its stated blocker has largely cleared |
| 20261028000000 | EF debt integrity | 4 superseded by 20261111120000 |
| 20261113100000 | notification priority_rank | 3 absent |
| 20261113120000 | operating-account controls | 3 absent (3 tables, about 20 functions, 14 triggers); its transaction-type list equals the hosted list plus operating_funding, so it is compatible today |
| 20261117100000, 20261118130000 | privileges / evidence guard | 1 present (via 20261119110000) |
| 20261117130000 | Treasury truncate triggers; privileges | 3 absent: service_role can still UPDATE and DELETE liquidity_events and UPDATE the counter |
| 20261118100000, 20261118100500 | KYC atomic decision, direct-write lock | 3 absent; no source code calls apply_kyc_decision (so the lock would break KYC writes if applied) |
| 20261118110000 | Treasury event model | 3 absent. CORRECTION: an earlier by-name count showed 8 of 23 objects present; the columns currency, provider, provider_reference, effective_at, reverses_event_id, idempotency_key, evidence_reference are NOT on `liquidity_events` (they exist on other tables): table-qualified check shows none of file 8's columns present. Existing data is compatible: 1,313 events, all amounts positive, all event types inside the file's known list (payout_disbursed 1,125; withdrawal_processed 109; utility_payment_processed 45; deposit_received 27; reversal_credit 7); its constraints are added NOT VALID; one known duplicate (event_type, reference_id) pair is tolerated by the date-cut unique index already present from OW-90 |
| 20261118110500 | balance projection trigger | 3 absent |
| 20261119120000 | success guard | 4 superseded by 20261120130000 |
| 20261120100000 | Option A audit writer execute | 5 obsolete: rejected option, never apply (Option B 20261120110000 installed) |
| 20261120120000 | atomic posting v1 | 4 superseded by 20261125100000 |
| 20261126130000 role seed | one data row (role) | 3 absent; version collision (section 2) |
| 20261129110000 | treasury_event_gaps_extended | 3 absent |
| 20261130100000 | paid contribution guard | 3 absent; all 2,362 linked paid contributions already conform |
| 20261201100000 | remove_member_atomic | 3 absent |

## 6. Unexplained discrepancies
None remain unexplained. Two items are explicitly UNVERIFIED rather than explained: the three missing notification constraint names (section 4) and the 71 history-only installs (no objects to test). One is a pure history-name anomaly (`20261120130000 ...down`).

## 7. Data and operational facts used
Ledger 19,063; transactions 16,235; operational outcomes 1,821; payout holds 0; payout transactions pending 56 (NGN 208,720; 36 have ledger entries) and success 1,130: identical to the previous reading, so nothing changed during the investigation. Support tickets 432, 0 linked to a transaction. Obligation exemptions 0 rows and failure attributions 0 rows (both tables exist and are installed).
