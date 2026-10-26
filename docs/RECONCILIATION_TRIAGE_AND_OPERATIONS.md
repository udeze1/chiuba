# Reconciliation: triage of open findings, and operations check

Run 2026-10-26 against the development project. Read-only: every figure below comes from SELECT queries; nothing was
written, resolved, or changed in this pass. Findings referred to are in `reconciliation_mismatches`.

## 1. Triage: 4,363 unresolved findings

**Bottom line: none of the 4,363 is a genuine customer-money discrepancy.** Every one is test or synthetic data, a
duplicate re-report, a mock-mode notice, or a finding the check no longer raises. One (a 2026-07-12 deposit) is a
historical orphan documented in its own record. The count is high because the same test data is re-reported on every run
and the log was never cleaned.

### By cause (rows; "subjects" are the distinct things being reported)

| Class | Findings | What it is |
|---|---|---|
| A. Test and dev users (`ZZ_TEST*`, `DEV ·*`) | 1,077 | Payouts, contributions, fees, bills, airtime and Emergency Fund debts created by test scripts |
| B. Emergency Fund disbursement fixtures | 2,287 | 845 "success" rows with no ledger entry and 1,410 with no entries at all; `initiated_by` null, reference null, metadata `{}`, ₦30 and similar. Created by the Emergency Fund tests that insert rows straight into `transactions`; dates run to 2026-10-03 |
| C. Synthetic 2026-09-21 rows | 15 | Debit-only "transfers" (`REAL-REF-*`, `ZZFAKE-*`, `SUS-*`) from a test run that wrote ledger rows outside the ledger functions. Same family as the 13 accounts already resolved |
| D. Test-reference rows | 35 | References containing `ZZ` or `TEST` (e.g. `INTEGRITY-TEST-*`) |
| F. Other null-user fixtures | 61 | Null-user deposits and transfers, Aug-Sep, ₦30 |
| G. Documented orphan | 7 | Deposit `DEP-1783885801933-GSAD1X` (2026-07-12): its own metadata records that the account and user were hard-deleted before the immutability trigger existed |
| Not tied to a transaction | 881 | 452 missing pool account (all `ZZ_TEST` groups), 9 missing Emergency Fund account, 361 Emergency Fund debt repayment-log mismatch (test groups or a debt with no group row), 14 Emergency Fund balance mismatch (`ZZ_TEST_EFD`, `DEV ·` groups funded directly: variance is exactly the seeded 50,000 / 12,000), 11 pool balance mismatch (2026-08-04), 12 `mfb_mirror` mismatch, 22 external-partner mismatch (severity low, labelled MOCK MODE) |

Cross-cutting:
* **Duplicates.** About 2,885 distinct subjects behind 4,363 rows: roughly 1,480 rows (34%) are the same subject
  re-reported by later runs.
* **Stale false positives.** 23 findings on 9 payouts that repaid Emergency Fund debt were raised by an older version of
  the unbalanced-transaction check (it expected one credit; the current code expects two when
  `deducted_for_debt > 0`). A fresh run would not raise them.
* **Customer-money exposure.** Customer balances agree with the ledger on all but 23 of 11,500 accounts (checked in the
  funds-segregation pass); those 23 accounts, whose ledger net differs from their stored balance, were the
  synthetic and deleted-ledger test accounts (no customer money).

### Root causes
1. **Test fixtures are written into the same project the reconciliation reads.** Fixtures with null user and null
   reference cannot be excluded by the existing name-based filter, so they are counted as real findings.
2. **Nothing de-duplicates open findings.** `writeMismatch` inserts a new row every run; only a previously RESOLVED
   finding for the same transaction and issue type is suppressed as an "accepted exception".
3. **Findings not tied to a transaction can never be suppressed** (the exception key is transaction id plus type), so
   pool / Emergency Fund / mirror / balance findings return on every run even after being resolved.
4. **The completed-transaction and unbalanced checks look only at the newest 500 transactions**, so what is reported
   changes from run to run and is never a full sweep.
5. **The log was never cleaned** after the test campaigns (the 2026-08 reconciliation hardening resolved only 9 rows).

### Recommended remediation (nothing done; each needs your approval)
1. Approve resolving classes A, B, C, D, F and G by class, with the reasons above and an audit row each. Reviewed script:
   `scripts/proposed_reconciliation_triage_resolution.sql` (step 0 is read-only and prints the counts per class). It changes
   only the `resolved` flag. Transaction-linked resolutions also suppress the same finding in future runs.
2. Resolve the 23 stale payout findings with the reason "raised by a superseded version of the check".
3. Do NOT bulk-resolve the 22 external-partner and 12 mirror findings: keep one standing "mock mode, not a live
   verification" notice and let the rest lapse once the data is separated.
4. Code fixes (proposed, not made): de-duplicate open findings per (type, subject); make non-transaction findings
   suppressible by a subject key; review all transactions (not the newest 500) in pages.
5. Stop the test suites that insert fixtures from writing to this project: point them at a separate test project, or give
   fixtures a labelled reference so the exclusion filter can see them. Until then every live test run re-creates this noise.

## 2. Operations check

### What the run covers (code, plus isolated tests in `coverage-and-failures.test.ts`)

| Area | Covered by | Evidence |
|---|---|---|
| Company operating account | `ledger_balance` (every account), `external_partner_balance` (included in the total) | tested: drift on the operating account is flagged critical. The account's *explanation* (fees in, expenses out) is verified only by the isolated segregation test, not by a nightly check |
| Customer funds (wallets) | `ledger_balance`, `unbalanced_transaction`, `transaction_state`, `hash_chain_integrity` | tested |
| Group pools and Emergency Funds | `ledger_balance`, `group_pool` (pool and fund against contribution / payout / disbursement history), `emergency_fund_debt` | tested for balances; the group check ran live and found the test-data mismatches above. Active / forming groups only |
| Liabilities vs bank | `external_partner_balance`: customer float + Suspense + operating against the provider's reported balance | structural only. Mock mode: the provider returns a placeholder, findings are labelled and low severity. Never verified against a live provider |
| Provider settlements | `provider_settlement` (payment references against the provider's status) | structural; no live provider |
| Suspense | included in float and in `ledger_balance`; the staged-versus-resolved arithmetic is tested in isolation | **gap:** no check on the AGE of unresolved Suspense items |
| Restricted funds (locked settlement reserves) | none | **gap:** no check that locked reserves agree with pending outflows. Treasury reports them; reconciliation does not compare them |
| Bank mirror | `mfb_mirror` against `liquidity_events` | tested logic; self-consistency only |

### Visible failure reporting (fixed in this pass)
* A check that could not read its data (accounts, transactions, groups, mirror) used to return "0 items, 0 problems" and the
  run was reported COMPLETED. Now each such check fails; the others still run; the run is FAILED with every reason, recorded
  in `reconciliation_runs.metadata.error` and the audit log and returned to the caller.
* The nightly job returned an empty error list when a run failed. It now reports "Reconciliation run <id> FAILED: <reason>".
  `reconciliation_run` is an essential job, so a failure pages the on-call admins (once per 6 hours).
* Tests: 18 passing in `coverage-and-failures.test.ts` and `chain-check-coverage.test.ts`: all six account kinds drift is
  flagged, 1,500 accounts all examined, unreadable data fails the run.

### Nightly job: configuration, logs, last run (read-only evidence)
* Configuration (`scheduler.ts`): `reconciliation_run`, cron `0 2 * * *` Africa/Lagos, runs `runReconciliation("full")`, job
  timeout 10 minutes, essential-job alerting on failure.
* **It has never completed on a schedule.** `scheduler_runs` holds exactly one `reconciliation_run` row ever (2026-08-16, status
  failed: "Abandoned — cleared manually after a real fetch-failed/timeout"). The scheduler's last activity of any kind is
  2026-10-13 18:43 (the development machine).
* `reconciliation_runs`: the last COMPLETED full run was 2026-08-20. On 2026-10-09 six full runs FAILED (each 15:19-15:52,
  about 30 minutes) while the individual checks completed when run one at a time that day. The full sweep (about 20-30
  minutes on this data, known as R-038) is longer than the job's 10-minute timeout, so the nightly job as configured would
  time out on a data set this size. Production data is smaller and has no test noise, but this is untested.
* Last successful run of each check (individually): ledger balance, group pool, unbalanced transaction, mirror, partner
  balance, Emergency Fund debt, provider settlement, transaction state and hash chain, all on 2026-10-09.
* `ledger_invariants` last ran 2026-10-09; `stranded_transaction_recovery` and `treasury_snapshot` ran up to 2026-10-13.
  `outward_payment_resolution` (added in this launch work) has never run because it is not deployed anywhere.
* **Production deployment evidence: none.** There is no production project or deployment in the repository or its
  tooling; everything above is the development project. Production verification is NOT claimed.

### Recommendations for the operation (not made)
1. Run the checks as separate scheduled jobs (or raise the timeout and page on timeout) so one slow check cannot sink the
   whole run; profile the slow check (R-038).
2. Add the two missing checks: Suspense item age, and locked reserves versus pending outflows.
3. Before launch: run a full reconciliation on a staging copy of production-shaped data, on the production host, and
   watch the first week (the existing docs already say this).
4. Show "last successful full run" on the operations dashboard with a red state when older than 36 hours.

## 3. Safety
No database writes, provider calls, migrations or `VFD_MOCK_MODE` changes in this pass. The proposed ledger-integrity
migration remains in `supabase/proposed/`, unapplied; its adoption gate is in `docs/LEDGER_INTEGRITY_GUARDS_REVIEW.md`.

---

# Update 2026-10-26: class-by-class resolution proposal (NOTHING EXECUTED)

Exact counts from the read-only step-0 query (rows = open findings; nothing has been resolved). Approve classes one by one.

| Class | Open findings | Breakdown | Proposed resolution reason |
|---|---|---|---|
| A. Test and dev users | 1,054 | 724 EF-debt orphaned-reference, 152 stuck-pending, 98 unbalanced-transaction, 78 success-without-ledger (to 2026-10-18, future-dated fixtures), 2 missing-external-statement | "Created by a test or dev user (ZZ_TEST / DEV): not customer money" |
| B. Null-user Emergency Fund disbursement fixtures | 2,287 | 1,410 unbalanced, 845 success-without-ledger, 32 EF-debt orphaned-reference | "Test fixture row inserted directly into transactions (no initiator, no reference, no ledger entries)" |
| C. Synthetic 2026-09-21 rows | 15 | 13 unbalanced-transaction, 2 EF-debt orphaned-reference | "Synthetic ledger rows from the 2026-09-21 test run, written outside the ledger functions" |
| D. Test-reference rows | 35 | 20 stuck-pending, 13 unbalanced, 2 success-without-ledger | "Reference marks it as a test row (ZZ / TEST / INTEGRITY-TEST)" |
| E. Stale check version | 23 | unbalanced-transaction on 9 payouts that repaid EF debt | "Raised by a superseded version of the check; the current check expects the two credits" |
| F. Other null-user fixtures | 61 | 43 EF-debt orphaned-reference, 11 unbalanced, 7 success-without-ledger | "Null-initiator test fixtures (EF tests, Aug-Oct)" |
| G. Documented orphan | 7 | deposit DEP-1783885801933-GSAD1X: 5 unbalanced, 2 success-without-ledger | "Account and user were hard-deleted before the immutability trigger; documented in the transaction's own metadata" |
| N1. Missing pool account | 452 | all ZZ_TEST groups | "Test group" |
| N2. Missing Emergency Fund account | 9 | 2026-07-19, one run | "Test groups from before the account was created with the group" (verify per group before approving) |
| N3. EF debt repayment-log mismatch | 361 | test groups / debts with no group row | "Test debts" |
| N4. EF balance mismatch | 14 | ZZ_TEST_EFD and DEV groups funded directly (variance = seeded 50,000 / 12,000) | "Group funded directly in a test, not through contributions" |
| N5. Pool balance mismatch | 11 | 2026-08-04, one run | "Test groups; 2026-08-04 hardening run" (verify per group) |
| N6. Bank-mirror mismatch | 12 | mirror vs liquidity history on directly funded dev data | KEEP OPEN (one standing notice) |
| N7. External-partner mismatch (mock) | 22 | severity low, labelled MOCK MODE | KEEP OPEN (one standing notice) |
| **Total** | **4,363** | 3,482 tied to a transaction, 881 not | |

No class contains an unexplained customer-money discrepancy. Anything that does not match a class predicate stays open (the
script resolves only what its predicate selects). Resolving transaction-linked classes also makes the check treat the same
finding as an accepted exception in future runs; resolving N1-N5 clears only today's rows (they are re-raised only if the same
discrepancy still exists, and are then ONE open row each, not one per night).

# Update 2026-10-26: reconciliation engine changes (approved, implemented, tested)

* **De-duplication.** An open finding for a subject is refreshed in place, not inserted again; the run still counts it, so the
  job report, the critical total and the page are exactly as loud. Test: three nights, one open row, count 1 each night.
* **Stable suppression keys.** Subject = the transaction, else an explicit key (account, group, debt, reserve, suspense item), else
  the id in the wording. A resolved finding suppresses a future one only when it is the identical discrepancy (transaction + type
  for transaction findings; subject + exact wording for the rest). The same account drifting by a different amount is a new,
  counted finding. A proposed migration (supabase/proposed/20261027000000_reconciliation_subject_key.sql, not applied) adds a real
  subject_key column and a unique index on open findings; today the key is a marker in the wording.
* **Full coverage.** The transaction-state and unbalanced-transaction checks now read every transaction, a page at a time with one
  batched ledger lookup per page (tests: 1,300, 1,200 and 1,100 rows, past the 1,000-row page cap and the old 500 limit; a problem
  at position 1 of 1,200 is found).
* **Suspense age.** Under 24 h normal; 24 h HIGH; 72 h CRITICAL (counted in the run's critical total, which pages the admins); 7 days
  CRITICAL and worded URGENT. One row per item, escalating in place. Plus: the Suspense account balance must equal its unresolved
  items (any difference is CRITICAL).
* **Locked reserves versus pending outflows.** A locked reserve no pending payment explains: HIGH past expiry (or 3 h for a
  withdrawal), CRITICAL a day past expiry. A pending withdrawal whose reserve is missing or released: HIGH. A reserve whose amount
  differs from its withdrawal: CRITICAL. An expired reserve that a still-pending withdrawal points at is not a leak.
* **Bounded jobs.** The single 10-minute job is replaced by five groups plus a settlement-batch job and a coverage watchdog:

| Job (WAT) | Checks | Budget / job timeout | Measured worst case (dev, with test noise) |
|---|---|---|---|
| recon_ledger 02:00 | ledger_balance, hash_chain_integrity | 25 / 27 min | 552 s + 76 s |
| recon_transactions 02:30 | transaction_state, unbalanced_transaction | 40 / 42 min | 289 s + 624 s |
| recon_groups 03:15 | group_pool, emergency_fund_debt | 8 / 10 min | 55 s + 51 s |
| recon_provider 03:30 | provider_settlement, external_partner_balance, mfb_mirror | 20 / 22 min | 421 s + 9 s + 2 s |
| recon_controls 03:55 | suspense_age, reserve_reconciliation | 5 / 7 min | not yet measured (small queries) |
| settlement_batch_processing 04:05 | moved from 02:30: it needs the fresh per-transaction verdicts | 5 min | |
| reconciliation_coverage_watchdog 04:15 | proves every required check COMPLETED in the last 30 h | 2 min | |

  Budgets are at least twice the measured worst case (a test enforces it) and the groups cannot overlap (a test enforces that too).
  **The runtimes were measured BEFORE the full-coverage change** (which reads more rows, in batches) and on test-noisy data: they
  must be re-measured on staging before launch. The run stops itself at its budget and records a failure naming the check as NOT
  verified; the scheduler's own timeout is only a backstop. Every group job is an essential job: a failure, a timeout, a skipped
  check or a critical finding fails the job and pages the admins. The watchdog fails (and pages) if any of the 11 required checks
  has no completed run in the last 30 hours, so a skipped, timed-out or never-scheduled check cannot pass quietly. The previous
  single job name no longer exists (the manual "full" run from the admin screen still does).

# Evidence still needed before production can be called verified
1. A production (or production-shaped staging) deployment where the scheduler runs unattended across at least one 02:00-04:15 WAT
   window, with scheduler_runs showing all five groups, the settlement-batch job and the watchdog completing.
2. reconciliation_runs showing each of the 11 required checks completed, and the measured runtime of each (to confirm or adjust the budgets).
3. A staging copy of production data run through the full set, with the open-findings count and its explanation.
4. Proof the admin paging works end to end (a deliberate critical finding on staging reaching a real admin device).
5. A dedicated, approved test project so the live suite can run; the production project ref added to the denied list.
6. The ledger-integrity migration's adoption gate completed (see LEDGER_INTEGRITY_GUARDS_REVIEW.md).

# Update 2026-10-26: final execution preview (NOT EXECUTED)

Approved by the owner: A, C, D outright; B, E, F and the test-only subset of N1-N5 conditional on this preview. Kept open: G, N6, N7.

* `scripts/reconciliation_triage_preview.sql` is read-only and was run against the linked project; `scripts/reconciliation_triage_resolution_final.sql`
  uses the byte-identical selection and has NOT been run. It is one atomic statement that writes only `reconciliation_mismatches.resolved` and
  one `audit_logs` row per finding, and updates nothing unless every class count equals its approved count (a guard refuses on any drift).
* `backend/tests/reconciliation/triage-script.test.ts` runs the real statement in an in-process Postgres over synthetic data (selection,
  first-match-wins, guard refusal on drift, second run is a no-op, ledger/accounts/transactions/profiles unchanged).
* Predicates were tightened from the earlier proposal: B is limited to three provable shapes (30-naira empty-metadata fixture with no initiator/reference,
  ZZEFD- reference, test-flagged), C to the 2026-09-21 fixtures, D to anchored test references, F to the 30-naira fixture or the flagged treasury test,
  N2/N3 to ZZ-prefixed groups, and every transaction-linked class carries a guard that no ledger entry sits on a customer wallet that is not test/fixture-named.
* Counts: E 23, A 1,054, B 2,287, C 15, D 35, F 61, N1 452, N2 3, N3 287, N4 14, N5 11 = 4,242 to resolve; 121 stay open
  (G 7, N6 12, N7 22, N2 non-test-named groups 6, N3 debts whose group row no longer exists 74).

# Update 2026-10-26: final approval conditions
* Class D now accepts a test prefix only with independent proof (script-generated idempotency key or invented group; id-matching `TEST-` reference
  plus the row's own integration-test note; the integrity-test row's own purpose metadata). Verified: all 35 findings qualify, none excluded; the four
  `TEST-` rows (including the 50,000 and 5,000 transfers, status failed, no ledger entries) record themselves as synthetic scripts/integration-test.ts fixtures.
* N1-N5 are limited to ZZ-prefixed groups (N4 also the two DEV groups). Ledger entries, balances, transactions and debt records are not changed.
  Because these findings are not tied to a transaction, **resolving them clears only today's rows: if the underlying discrepancy still exists the engine
  raises it again** (as one open row per subject, not one per night).
* Kept open: G (7), N6 (12), N7 (22), the six non-test-named N2 groups (6), the 74 N3 debts whose source row no longer exists (74): 121 in total.

# Update 2026-10-27: remaining safeguards, and what staging must still prove

## Changed in this phase (all in commit following 2e8cfc4)
* **Provider settlement** (`checkProviderSettlement`, `importExternalStatements`) rebuilt. It used to return "completed, 0 items" if the read failed, read
  unpaged, made one lookup per payment, never compared amounts, reported a duplicated settlement as "missing", and answered an unreachable provider from
  CHiUBA's own status (so it compared us with ourselves). Now: paged and batched; a failed read fails the check; an unreachable provider is
  `settlement_unverifiable` (medium) and a provider that answers nothing fails the whole check; new findings `settlement_duplicate`,
  `settlement_without_payment_reference`, `settlement_amount_mismatch` (critical, only when the provider supplied an amount), `settlement_unrecorded_internally`;
  settled-and-agreed payments older than 30 days are not re-asked every night (`SETTLEMENT_REQUERY_AFTER_MS`).
  **Tested against the mock provider only.** The `PaymentProvider` contract returns a status but no amount and cannot list the provider's own settlements, so
  "the provider holds a settlement we have no record of" and real amount comparison need a provider capability that does not exist yet (VFD work is on hold).
* **Suspense** now treats anything not resolved/refunded as unresolved (items with no `resolutionStatus` were invisible) and explains the account balance from
  the Suspense ledger entries those items posted, not from the amount a transaction row claims.
* **mfb_mirror** reads all `liquidity_events` (it read 1,000 of 1,017 and ignored read errors) and its finding says how many money-moving events have no mirror entry.
* **Locks.** A crashed process leaves a `running` row. Cleanup only ran at startup and only for rows older than 30 minutes, so after a crash and quick restart every later
  run (reconciliation) or later night's run of that job (scheduler) was refused/skipped as "already running". Both now reclaim a lock held longer than any legitimate run
  (reconciliation 50 min; scheduler job timeout + 5 min) and record the dead run as failed. An essential job that cannot even take its lock now pages.
* **Admin alerts**: `alertOpsAdmins` reports `reachedAnyone`; no active admin / unreadable admin list / every hand-off failing is logged as NOT SENT instead of silently returning zero.
* `FUND_COVERAGE` maps every account type (6) and every required check (11) to each other; a test fails if either side is missing.

## Staging tools (not yet run: no approved staging project exists)
| Tool | Writes? | Purpose |
|---|---|---|
| `scripts/measure_reconciliation_runtimes.ts` | yes (reconciliation tables); behind the target guard | Runs each of the 11 checks, prints seconds, suggests budgets (2x, 5-minute steps), saves JSON |
| `scripts/verify_scheduler_evidence.ts YYYY-MM-DD` | no | Judges a WAT night: each job once, on time, inside its timeout, no overlap, 11 checks completed, budget headroom |
| `scripts/verify_admin_alert_delivery.ts --confirm-send` | sends a real notification; behind the target guard | Hands a critical alert to every active admin, polls `notification_deliveries`, prints timestamps, exits non-zero unless every admin has a sent/delivered row |

Run `verify_scheduler_evidence.ts` against the dev project for any past date and it reports every job as "did not execute": there is no evidence of unattended runs anywhere yet.

## The 121 open findings (nothing resolved in this phase)
| Finding | Count | Assessment | Needs |
|---|---|---|---|
| G, orphan deposit DEP-1783885801933-GSAD1X (₦5,000, 2026-07-12) | 7 (5 on one transaction repeated by 5 nightly runs, 2 likewise) | Account and user were hard-deleted before the immutability trigger; the transaction documents it. No ledger entry can be added: there is no account. | Decision: keep as a documented exception, or confirm with the provider that no ₦5,000 arrived |
| N2, missing Emergency Fund account, 6 groups | 6 | Stale: all 6 groups now have both accounts at ₦0. The check would not raise them again. Not provably test groups by name. | Approval to resolve as "condition no longer true" |
| N3, repayment-log mismatch, source debt missing | 74 (29 debts) | No debt row and no repayment row exists for any of them. Test files and scripts delete the debt rows they create (`emergency-fund-debt-check.test.ts`, `ownership-attribution.test.ts`, `verify_intelligence_history_trigger_repair.ts`). `group_emergency_fund_debts` has no immutability trigger, so in production a debt record could be hard-deleted. | Approval to resolve as unrecoverable test debris; separately, a decision on protecting debt records from deletion (frozen layer) |
| N6, mfb_mirror vs liquidity history | 12 | GENUINE design gap, not only test noise. The mirror ledger is self-consistent (₦19 = its entries) but the 99 `withdrawal_processed` events (₦666,700) have only ₦35,900 of mirror debits behind them. `process_ledger_debit` refuses to take any account below zero, the mirror holds about ₦20k, and `recordLiquidityEvent` swallows the failed mirror posting (best effort, logs only). Two events have no reference and were never mirrored. In production the mirror would drift the first time a withdrawal exceeds its balance. | Decision on the mirror's design (frozen `treasury.ts`): seed an opening balance equal to the provider's real balance at go-live, allow the mirror to be debited below zero like `chiuba_operating`, and record a failed mirror posting durably (not only a log line) |
| N7, external partner balance, mock mode | 22 | Expected while `VFD_MOCK_MODE` is on: the mock provider reports ₦0. Cannot be verified until a real provider balance exists. | Stays open until live provider verification |

Also found, not changed: the shared dev project has 59 "active" admin users and a Suspense balance of ₦320,002 made of ten ₦32,000 test credits (`ledger-remediation-e2e`) plus two ₦1 credits posted directly to the account.
The new Suspense check will therefore raise one CRITICAL "unexplained balance" there every night; that is correct behaviour and needs a clean staging project, not a suppression.

## 2026-10-26 — Autonomous final reconciliation pass (read-only on the database)

No database writes were made. Baseline (Chiuba-dev, `pjvspgmciblnmmulkena`, `VFD_MOCK_MODE=true`): 121 open findings, 4,273 resolved; 19,044 ledger entries; 11,500 accounts; 16,217 transactions; 9,683 users.

**New finding class: balances that cannot be derived from the ledger.** `ledger_balance` compared an account only to its last entry's `balance_after`. A read-only recomputation found 23 `user_main` accounts whose balance differs from their ledger net (₦511,655): 10 accounts opened from ₦50,000 with no entry that put the money there (pre-ledger direct funding, ₦500,000), plus 13 `zz-test-notif-unbal-*` fixtures (₦11,655; also 2 mid-chain breaks and 15 entries with wrong arithmetic). `ledger_balance` now also checks, per account, that history starts at zero, that each entry continues from the previous one, and that each entry's arithmetic holds (`ledger_opening_balance_unexplained`, `ledger_continuity_break`, `ledger_entry_arithmetic`, all critical). The next run on Chiuba-dev will therefore raise these as new findings; that is correct and they are not to be suppressed. They cannot be repaired: the ledger is immutable and no replacement entries may be invented.

**Open findings (121), re-verified:** G 7 rows = one mock deposit (`a895a19a`, ₦5,000, provider "Deposit successful (mock)"), owning account hard-deleted before the immutability trigger; N2 6 are stale (all six groups now have pool and Emergency Fund accounts at ₦0); N3 74 rows = 29 debts that no longer exist (the 2,576 remaining debts all reconcile to their repayment logs); N6 12 = bank-mirror design gap (mirror ₦19 vs ≈ -₦641k implied by liquidity events); N7 22 = mock-mode structural check. None were resolved in this pass.

**Test-data cleanup is not safe and was not performed:** `ledger_entries` has a no-delete/no-update trigger and NO ACTION foreign keys to `accounts` and `transactions`; `transactions` is referenced by 19 tables; accounts have no key to users, so deleting users would cascade into identity data and orphan the accounts. 11 users are unclassified and were preserved.

**Backup:** not established. See the report; a partial file is kept as `INCOMPLETE-NOT-A-BACKUP-*` outside the repository.
