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
