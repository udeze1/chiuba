# Chiuba controlled installation sequence (PLAN ONLY, 2026-11-29)

Nothing here has been run or approved. Each step needs its own exact-file approval in a later phase. No `db push`. Target is Chiuba-dev (development data), never production. Hashes are sha256 of the file as it exists in the named worktree (identical raw and line-ending-normalised).

## Rules for every step
1. **Fresh verified encrypted backup first** (D-MF-55, D-MF-58): one encrypted `pg_dump -Fc` streamed into GnuPG with `.sha256`, restore-verified; custody deferral (D-MF-61) does not waive this. One backup can cover a single continuous session, but a new one is needed if the session spans a break or the database changes outside it.
2. Re-read hosted history immediately before: expect 249 rows, latest `20261129100000`, and re-run the baseline counts (ledger 19,063; transactions 16,235; outcomes 1,821; payout transactions 56 pending / 1,130 success; holds 0). Any difference stops the session.
3. Verify the file hash against this document before sending it.
4. One file per step, applied with `supabase db query --linked -f <file>`, then `supabase migration repair --status applied <version> --linked`, then the step's verification. An interrupted client does not stop the server, so never kill a running step; check the history and the objects before any retry.
5. Stop on the first failure; use the paired down file only with a separate approval.
6. Never apply `20261120100000`; never touch `20261104110000`.

## The sequence
| Step | File and version | sha256 (up) | sha256 (down) | What it changes | Why necessary | Depends on |
|---|---|---|---|---|---|---|
| 1 | `20261117130000_treasury_privilege_boundary.sql` (chiuba-treasury, c221379) | d13eaa3d9cadb065381397808b89d1f5ed58c4a32f93946843cf520b65532aa4 | 21f38e9de5f64afaace30cb5bf305e4290a90b81854dd4a767d3f3aab0b9b68b | adds truncate guards on treasury_accounts and liquidity_events; narrows service_role privileges on both | today service_role can UPDATE and DELETE liquidity_events and UPDATE the counter | none |
| 2 | `20261118110000_treasury_event_model.sql` | bf17f2ce9222e6b198bb286eed20374c75b933e235735c8093af5111008ef92e | 81db385c4373c97a53080366cebf777304243a7e34ff92cb00f7b622988a8dae (corrected lineage rollback; the main tree holds an older one, do not use it) | adds event columns, NOT VALID constraints, unique indexes, `treasury_float_derived`, `record_treasury_event`, append-only triggers | makes liquidity_events evidence and the counter derivable | step 1 |
| 3 | `20261129110000_treasury_event_gaps_coverage.sql` | 601d4c3e18aae238f746cc3ff6ad1638f34d7543b5911ca8ab07f01cb8fd0f7e | b5dfbfc923e0ec2998a99a03d06d0d93f85d89f5606f545ceff3e0b8766b11d2 | one read-only function `treasury_event_gaps_extended` | detector coverage (OW-97) | step 2 |
| 4 | **Backend release** containing c221379 (single counter writer) deployed against Chiuba-dev | n/a (code) | n/a | the writer inserts events and no longer updates the counter by hand | step 5 must not precede it | steps 1 to 3 |
| 5 | `20261118110500_treasury_balance_projection.sql` | 85e64cdec0d59ef7323139f21569a9f3fc51b192b9d2a0d6e68d5a0c1a9cbbca | 8598c15b8bd305f40995db644337edaef9b673cd6209bdfc3a038fd0a6a041e3 | trigger making the counter a projection of events | closes the counter-writer gap | steps 1 to 4 |
| 6 | `20261130100000_contribution_paid_requires_transaction.sql` (chiuba-pillar3, 1315b29 chain) | 67d5edb46d5b914090a751663b8c9acfbce1ac264ca2ca18c24298cda609e321 | 9bd1db3a13b71dc6989093ac4d8ece4606d6f4c6373d235afe81cdab7c7d43fb | trigger refusing a paid status without a matching contribution transaction | database-level protection of contribution records | integrated build recommended first (no schema dependency) |
| 7 | `20261201100000_remove_member_atomic.sql` (chiuba-pillar5, 531f5b3) | 0ef50a1525fe8ec586207b4662f35c1596120e49228c57e0fbcd854b62617fd1 | 965e2beaf8c3cd5d56a43554be30a139b033125bbaa1e1dda132bab6b4819fb3 | one function `remove_member_atomic` (service_role only) | fixes the lost group-count update on concurrent removals | none; the application falls back safely until installed |

## Per-step detail
| Step | Pre-installation checks | Existing-data compatibility | Rollback / recovery | Post-installation verification | Code release first? |
|---|---|---|---|---|---|
| 1 | history latest 20261129100000; service_role privileges recorded | no rows touched | down file `21f38e9d...`; privileges restore | catalog: service_role has no DELETE/UPDATE on the protected columns; truncate triggers present; counter -578,579 and 1,313 events unchanged | No |
| 2 | step 1 present; baseline counters | verified read-only today: 1,313 events, all amounts positive, all event types inside the file's allowed list, constraints are NOT VALID so old rows are tolerated; one known duplicate (event_type, reference_id) pair is tolerated by the date-cut index that already exists (OW-90); file 8's new columns are absent on `liquidity_events` today | down `81db385c...` (leaves the OW-90 index in place on purpose); whole-project restore as last resort | new columns, constraints and indexes present; counter and event totals unchanged; derived float -563,079 versus counter -578,579 (the accepted -15,500 exception, OW-93) unchanged | No |
| 3 | step 2 present | none | down `b5dfbfc9...` | function exists, executes read-only, returns no new gaps beyond the known pair | No |
| 4 | steps 1 to 3 present; release candidate built from the integration branch (Phase 5) | n/a | redeploy the previous build | a controlled deposit-sized test is NOT allowed without separate approval; verify through the drift check (exit 0) and an event written by the new writer on a disposable database first | This is the release |
| 5 | step 4 live | events already carry the data; the trigger acts on new events only | down `8598c15b...` | counter equals the projection after one approved test event; drift monitor exit 0 | **Yes: step 4** |
| 6 | integrated build; probe inside a rolled-back transaction | all 2,362 linked paid contributions already conform; legacy unbacked paid rows (1,287 on test data) are not touched because the trigger fires on new or changed paid status | down `9bd1db3a...` | trigger and function present; a rolled-back probe shows a paid row without a matching transaction is refused | Recommended |
| 7 | none beyond baseline | no rows touched | down `965e2bea...` | function present; PostgREST schema cache reloaded (otherwise the application silently uses the old path); one call proves it returns `not_found` for a random id | No (fallback exists) |

All seven steps: **fresh verified encrypted backup required: YES.**

## Separate track: operational financial SQL (never a migration)
| Item | sha256 | Status |
|---|---|---|
| `pillar4_36_payout_reconciliation.sql` v2 | b3213d920c4add6be5e0e92b375b9abf6866cd67e903e2cc38ae416639f7513b | terminal status change for 36 payout transactions (NGN 36,000), no ledger, balance, transaction or outbox change; own exact-file approval; runs uninterrupted after a fresh backup with before and after snapshots (`pillar4_36_payout_snapshot.sql`, 856ed343...4fb4). Expected: pending 56 to 20, success 1,130 to 1,166, outcomes 1,821 to 1,857, ledger and balances unchanged |
| the 18 superseded attempts and 2 fixtures | no SQL written | each needs the founder's decision first, then its own package |

## Retire, supersede or never install (no install; file handling only, needing an approved commit later)
| File | Action |
|---|---|
| 20261026000000_ledger_integrity_guards, 20261028000000_ef_debt_integrity | retire: superseded by installed 20261111110000 and 20261111120000 |
| 20261117100000_transactions_privilege_boundary, 20261118130000_transaction_evidence_guard | retire: already in effect through installed 20261119110000 |
| 20261119120000_success_requires_ledger_fee_like_types | retire: superseded by installed 20261120130000 |
| 20261120120000_atomic_posting_functions | retire: superseded by installed 20261125100000 (v2) |
| 20261120100000_audit_failure_writer_execute | NEVER APPLY (rejected Option A) |
| 36 stale duplicate copies in proposed/ | retire the copies; the installed copy in migrations/ remains the record |

## Deferred, with the condition that reopens them
| File | Condition |
|---|---|
| 20261027000000_reconciliation_subject_key | pre-launch hardening review; blocker largely cleared (34 open findings of 4,394) |
| 20261113100000_notification_delivery_priority_rank | founder approval for the frozen notification platform (OW-41) |
| 20261113120000_operating_account_controls | D-MF-29 operating floor and budget policy; its own review |
| 20261118100000_kyc_atomic_decision and 20261118100500_kyc_direct_write_lock | KYC route changes must be written first; the lock file never before the code (D-MF-42) |
| 20261126130000_frozen_debit_role_seed | needs a new, non-colliding version; only when staff are to be assigned |
| 20261104110000_financial_identity_dual_runs | held by the founder |

## Optional history housekeeping (each needs its own approval; no functional effect)
Rename the hosted history entry `20261120130000 fee_like_insert_guard.down` to `fee_like_insert_guard`; cosmetic `20260702` name.

## Unresolved questions
The optional unique index on `payment_references (provider, provider_reference)` was dropped from the promoted ledger-guard file; with 200 rows and 0 duplicates it could be created, but no decision exists: a candidate for the Pillar 1 review, not an install item. The three notification constraint names (reconciliation report section 4) remain UNVERIFIED.
