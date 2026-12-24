# Stage 3: definitive controlled installation plan (2026-11-29). PLAN ONLY: nothing is approved or executed

This plan supersedes `CHIUBA_CONTROLLED_INSTALLATION_SEQUENCE.md` (same hashes; this version adds the safeguard checklist, approval boundaries and the dependency findings from Stage 2). Target: **Chiuba-dev only** (project ref `pjvspgmciblnmmulkena`, confirmed in `supabase/.temp/project-ref`; development data; NOT production). Recorded separately for every step: (a) development installation, (b) application integration, (c) runtime deployment, (d) production readiness. Installing on Chiuba-dev proves none of (b) to (d).

## 1. Safeguards that apply to every material hosted write
| Safeguard | How it is satisfied | Status today |
|---|---|---|
| Fresh verified encrypted backup | One encrypted `pg_dump -Fc` into GnuPG with `.sha256` (runbook 0.2), integrity hash checked, `pg_restore -l` readable, fingerprint recorded. Latest on record: **BKP-2026-11-28-02**: encrypted SHA-256 `e27bcaba...814e`, decrypted-stream `84175aec...9789`, fingerprint history 249, ledger 19,063, transactions 16,235, counter −578,579 (not restore-tested in full). Hosted state today matches that fingerprint exactly (nothing has changed since), so it still describes the live database; but the rule says FRESH, so **the founder chooses: (a) re-verify its hashes and fingerprint immediately before the session and accept it, or (b) take a new backup.** | Founder decision needed |
| Recovery access and integrity confirmed | custody is deferred under D-MF-61 (laptop only; three older copies in OneDrive; passphrase on one laptop). The deferral does NOT waive the fresh-backup rule, but recovery today depends on this laptop and secrets folder surviving | Known limitation, accepted for development only |
| Preserve audit evidence | no step touches `audit_logs`, `ledger_entries`, `transactions` or `operational_outcomes`; row counts compared before and after | Built into every step |
| Exact target project | read `supabase/.temp/project-ref`; must equal `pjvspgmciblnmmulkena`; refuse otherwise | Confirmed today |
| Exact file and hash | recompute sha256 immediately before sending; must equal the table below | Hashes recorded |
| Separate founder approval per material installation | one approval per file; none implies another | Required |
| No blanket `db push` | one file per step, `supabase db query --linked -f <file>` | Rule |
| History repair only after evidence | `supabase migration repair --status applied <version> --linked` runs ONLY after the step's object checks pass; a failed or partial step gets no history row | Rule |
| Interrupted client | a killed client does not stop the server; never kill a running step; read history and objects before any retry | Rule |
| Pre-session baseline | history 249 rows (latest 20261129100000); ledger 19,063; transactions 16,235; outcomes 1,821; payout holds 0; payout transactions 56 pending / 1,130 success; counter −578,579; events 1,313. Any difference stops the session | Recorded |

## 2. Ordered installation sequence
| Order | Item | File / version | sha256 (up) | sha256 (down) | Application release first? | Approval needed |
|---|---|---|---|---|---|---|
| 1 | Treasury privileges | `20261117130000_treasury_privilege_boundary.sql` | d13eaa3d9cadb065381397808b89d1f5ed58c4a32f93946843cf520b65532aa4 | 21f38e9de5f64afaace30cb5bf305e4290a90b81854dd4a767d3f3aab0b9b68b | No | yes, this file |
| 2 | Treasury event model | `20261118110000_treasury_event_model.sql` | bf17f2ce9222e6b198bb286eed20374c75b933e235735c8093af5111008ef92e | 81db385c4373c97a53080366cebf777304243a7e34ff92cb00f7b622988a8dae (use THIS rollback; the main tree holds an older one) | No | yes, this file |
| 3 | Treasury gap coverage | `20261129110000_treasury_event_gaps_coverage.sql` | 601d4c3e18aae238f746cc3ff6ad1638f34d7543b5911ca8ab07f01cb8fd0f7e | b5dfbfc923e0ec2998a99a03d06d0d93f85d89f5606f545ceff3e0b8766b11d2 | No (install BEFORE the release: c221379 calls this function) | yes, this file |
| 4 | **Backend release** containing c221379 on an integration branch, deployed against Chiuba-dev | n/a | n/a | n/a | this IS the release | founder approvals for the integration branch (Phase 5), build and deployment; **BLOCKED until a runtime exists (OW-91)** |
| 5 | Treasury balance projection | `20261118110500_treasury_balance_projection.sql` | 85e64cdec0d59ef7323139f21569a9f3fc51b192b9d2a0d6e68d5a0c1a9cbbca | 8598c15b8bd305f40995db644337edaef9b673cd6209bdfc3a038fd0a6a041e3 | **YES: step 4, and no older writer anywhere** | yes, this file |
| 6 | Paid-contribution guard | `20261130100000_contribution_paid_requires_transaction.sql` | 67d5edb46d5b914090a751663b8c9acfbce1ac264ca2ca18c24298cda609e321 | 9bd1db3a13b71dc6989093ac4d8ece4606d6f4c6373d235afe81cdab7c7d43fb | Not required; integrated build recommended | yes, this file |
| 7 | Atomic member removal | `20261201100000_remove_member_atomic.sql` | 0ef50a1525fe8ec586207b4662f35c1596120e49228c57e0fbcd854b62617fd1 | 965e2beaf8c3cd5d56a43554be30a139b033125bbaa1e1dda132bab6b4819fb3 | Not required (code falls back); the code must be released to USE it | yes, this file |
| Separate track | 36-payout reconciliation (operational SQL, not a migration) | `pillar4_36_payout_reconciliation.sql` v2 | b3213d920c4add6be5e0e92b375b9abf6866cd67e903e2cc38ae416639f7513b | none (terminal status change; recovery only by whole-project restore) | No | its own exact approval; never in the same session step as a schema file |

Steps 1, 2, 3, 6 and 7 are database-only and could be installed without a runtime; their **application compatibility and end-to-end proof cannot be completed** until a backend exists. Step 5 cannot be installed at all until step 4.

## 3. Per-step detail
| Step | Pre-installation checks | Existing-data compatibility | Expected schema changes | Rollback or recovery | Post-installation verification | Financial and operational impact |
|---|---|---|---|---|---|---|
| 1 | baseline; service_role privileges on both tables recorded | no rows touched | 2 truncate triggers; service_role loses DELETE and non-balance UPDATE on `liquidity_events`/`treasury_accounts` | down `21f38e9d...`; whole-project restore last resort | catalog privileges; triggers; counter −578,579, events 1,313, balances unchanged | none on customers; closes evidence tampering |
| 2 | step 1 present; baseline | 1,313 events: all amounts > 0; all types inside the allowed list; constraints NOT VALID; one duplicate (event_type, reference_id) pair tolerated by the existing date-cut index | 8 columns on `liquidity_events`; 4 constraints; unique indexes (idempotency key, one opening per account, one reversal, once per provider reference); functions `liquidity_event_sign`, `guard_liquidity_event_rows`, `treasury_float_derived`, `record_treasury_event`; append-only triggers | down `81db385c...` (leaves the OW-90 index) | derived float −563,079, counter −578,579, difference −15,500 unchanged; objects present; `apply_treasury_event` still works with its dynamic column check | none on customers; the event ledger becomes evidence |
| 3 | step 2 present | none | one read-only function | down `b5dfbfc9...` | function callable; returns at most the known pair | none |
| 4 | steps 1 to 3 present; integration branch built; type-check and suites green on the integration branch | n/a | none | redeploy previous build | drift check exit 0; one event written by the new writer verified on a DISPOSABLE database first; hosted money movement only with separate approval | the writer path used by deposits, withdrawals and utilities |
| 5 | step 4 live; no old writer (script and source search repeated against the deployed commit) | events already carry data; trigger acts only on new events; existing balance not rewritten | function and trigger; REVOKE UPDATE on `treasury_accounts` from service_role | down `8598c15b...` | after one approved test event the counter moves exactly once; drift check exit 0; service_role has no UPDATE | HIGH if an old writer remains: double counts or failed writes |
| 6 | integrated build; rolled-back probe transaction | all 2,362 linked paid contributions conform; legacy unbacked paid rows untouched | 1 function, 1 trigger | down `9bd1db3a...` | trigger present; probe: paid row with no matching transaction refused, matching accepted (rolled back) | a writer outside the tested set would be refused: frozen Group Savings |
| 7 | baseline | no rows touched | 1 function | down `965e2bea...` | function present; schema cache reloaded; one call returns `not_found` for a random id | low |

## 4. Hold points where the plan stops for the founder
1. Choice of backup approach (re-verify BKP-2026-11-28-02 or take a new one).
2. Exact-file approval for each of steps 1, 2, 3 (these can be a single supervised session, one file at a time).
3. Runtime choice and integration branch approval before step 4.
4. Exact-file approval for 5, 6 and 7.
5. A separate approval for the 36-payout SQL (and further ones for the 18 and the 2, once decided).
6. Any push, merge or deployment.

## 5. What is intentionally NOT installed
Retire (already in effect or superseded, no install): 20261026000000, 20261028000000, 20261117100000, 20261118130000, 20261119120000, 20261120120000. NEVER APPLY: 20261120100000. Deferred with owner: 20261027000000, 20261113100000, 20261113120000, 20261126130000 role seed, the KYC pair (Stage 6), and the held 20261104110000.

**Stage 3 exit condition: MET.** Every proposed installation has an exact file, hash, dependency order, approval boundary and verification procedure. **Stopping for founder review before execution.**
