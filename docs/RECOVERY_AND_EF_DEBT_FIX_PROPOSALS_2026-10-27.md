# Recovery-job safety and Emergency Fund debt integrity: investigation and proposals (2026-10-27)

**Update 2026-10-27 (later): Proposals A and B2 were approved and are now integrated into `backend/src/` (`strandedTransactionRecovery.ts`, `emergencyFundDebt.ts`, new `efDisbursementEvidence.ts`). B1 (the migration), B3, the payout-engine follow-up and the producer changes were NOT approved and are NOT applied; the sections below describe them as proposals. The text that follows is the original proposal as written before approval.**

**Original status: nothing under `backend/src/` and no live database was changed.** Both areas are frozen baselines (CLAUDE.md §17: Production Financial Hardening 2026-08-05 for the recovery job; Emergency Fund Debt 2026-08-01/02 for the debt module and its repayment functions), so each fix is delivered as a tested proposal with an exact patch, an impact analysis and a rollback, ready to adopt on your explicit approval. The migration is in `supabase/proposed/` and is **not applied**. Labels: **[verified]** read in code or measured this phase; **[inference]**; **[unknown]**.

## 1. Investigation

### 1.1 Where do transactions without a ledger entry show up?

| Surface | Reads | Shows the unexplained rows? |
|---|---|---|
| Mobile app: Home Recent Transactions, Activity, group dashboard | `GET /wallet/statement` (ledger entries by account) | **No** [verified: `HomeScreen`, `ActivityScreen`, `GroupDashboardScreen` call only `/wallet/statement`] |
| Statement and PDF/CSV download | ledger entries | **No** [verified: route comment and code] |
| `GET /wallet/ledger` | `ledger_entries` | No |
| `GET /wallet/transactions` | `transactions` by `initiated_by`, no status or ledger filter | **Yes** if called. No app screen calls it [verified by search of `src/`] [unknown: whether any other client does] |
| Ops dashboard transaction lists | `GET /admin/transactions`, `/admin-ops/transactions` (the `transactions` table) | **Yes** [verified in routes; I did not open the dashboard in a browser] |
| Payment-volume and success-rate metrics (`analytics.ts`) | `transactions` where `status='success'`, types in `tpv.ts` (deposit, withdrawal, transfer, contribution, payout, airtime, data, bill) | **Yes: ₦3,389,369** of unbacked success volume in dev |
| Reconciliation | ledger vs transactions | Flags them (3,588 not yet raised: the last dev run was 2026-10-09) |

So customers do not see them in the app; operations and business metrics do.

### 1.2 Recovery job, end to end [verified in code, with executable proof]
- **Who flags a transaction for recovery:** three producers, each only in the branch where the provider failed and the automatic reversal then failed: `wallet.ts` (withdrawal), `utilities.ts` (airtime/data/bill), `withdrawalRelease.ts` (admin-released withdrawal). They set `status='failed'`, `requiresManualReview`, `manualReviewReason='reversal_failed_after_provider_failure'`. In the real withdrawal path the debit is confirmed first (the ledger is inspected if the debit call throws), so in normal operation the flag implies a debit.
- **What the job trusts:** `strandedTransactionRecovery.ts` selects by that flag and credits `total_amount` to `metadata.account_id`. It never reads `ledger_entries` to confirm the debit, never looks for a refund already posted, never checks the provider record, never checks that the account belongs to the initiator, and does not restrict the transaction type.
- **Three ways it credits money that is not owed** (each reproduced with the real code, see section 5): (1) no debit exists (the live ZZORIG row: ₦500 created); (2) the reversal call threw after the database committed it (a lost answer; the producers then flag the row), and the job pays the customer a second time; (3) the provider recorded the payment as successful.
- **Concurrency:** `ledger_entries` has no unique constraint on (transaction, account, entry type) and the credit function has no duplicate guard [verified against the live catalog]. Two overlapping runs post two credits (five runs: five credits). Overlap is possible because the scheduler's timeout does not cancel the work, so a slow run can still be going when the next starts. The job's idempotency key only prevents a second *reversal row*, and the old code ignored the "this was a replay" flag.
- **Reporting defect (found on the way):** `scheduler.ts` `normalizeResult` treats any result without a `success` field as success with no errors. The job returns `{recovered, stillFailing, errors}`, so its failures were invisible: 59 of 59 live runs are `completed`.

### 1.3 Emergency Fund disbursement and debts, end to end [verified in code]
- **Disbursement:** `payoutEngine.ts` inserts the EF transaction pending, runs `transferBetweenAccounts`, then marks it `success`. Before 2026-10-03 (commit 1e0e343) it inserted the row as `success` first; the live `EFD-…` row from 2026-09-24 is exactly that bug. On a thrown transfer the catch marks the row `failed`, whether or not the ledger actually posted (a lost answer), and releases the claim.
- **Debt creation:** the **only** application writer is `reconcileEmergencyFundDebtsForCycle` (`emergencyFundDebt.ts`). It selects the cycle's disbursement rows **by type and metadata only**: no status filter, no ledger check. It uses the first row (by creation time) as the debt's `disbursement_transaction_id` and sums every row's amount. It runs after the top-up block on every payout attempt, including the attempt whose top-up just failed. So a **failed**, **pending** or **success-without-ledger** disbursement creates debts, and after a retry the debt keeps pointing at the failed first row.
- **Consequences of a false debt** [verified]: `triggerTrust` fires on creation (a permanent Trust penalty); the group schedule marks the cycle "EF covered"; `getOutstandingDebtSummary` feeds the eligibility gates for creating, joining or leading a group (`rules.ts`) **and the account-deletion guard** (`accountDeletionGuard.ts`: a false debt can stop a customer deleting their account); payout deduction passes the debt to `process_group_payout_with_debt_repayment`; the member can repay it voluntarily; weekly reminders nag the member; group health counts it. The two repayment functions (`process_group_payout_with_debt_repayment`, `process_emergency_fund_debt_voluntary_repayment`) never look at the disbursement [verified in the live function text].
- **In live dev data:** 1,542 of 2,576 debts (all outstanding, ₦47,230) point at a disbursement with no ledger entry; all in 10 test-named groups; source: a test that bulk-inserts ₦30 rows plus the 2026-09-24 pre-fix row. All 5,249 EF disbursement rows are `success`, so the failed and pending paths have **not** occurred in dev data; they are proven by the code and by the tests below, not by observed rows.
- **Deleting debts:** the table has no trigger; its service-role policy is `ALL`; the only protection is the repayments foreign key (shields the 430 debts with repayments; 2,146 are deletable). Two test files and one script delete debts (`tests/groupSavings/ownership-attribution.test.ts:26`, `tests/reconciliation/emergency-fund-debt-check.test.ts:24`, `scripts/verify_intelligence_history_trigger_repair.ts:195`). The 29 debts deleted left no event, audit or reconciliation trace (events exist for only 157 of 2,576 debts).

## 2. Proposal A: recovery job (priority 1)

**Files:** `backend/proposed/strandedTransactionRecovery.proposed.ts` (full replacement of `src/lib/strandedTransactionRecovery.ts`); patch `docs/proposed-patches/01-strandedTransactionRecovery.patch` (dry-run applied cleanly).

**What a recovery credit now requires (all must hold):**
1. type is withdrawal, airtime, data or bill; positive amount; account exists and is owned by the initiator;
2. no `payment_references` row with status `success` for the payment;
3. the ledger holds a **debit for this transaction on this account**; the amount owed is `min(debited, total_amount) − refunds already posted` (credits whose `reference_id` is the original and `reference_type='reversal'`), so a partial or complete earlier refund is respected;
4. the credit is claimed by a **compare-and-set on the reversal row's `updated_at`**: exactly one concurrent run wins; a fresh claim (< 10 minutes) by another run is respected; a stale one is taken over;
5. the ledger is **re-verified after the claim and before posting**, so a stale claim whose earlier run did post cannot double-pay;
6. a thrown credit is settled by asking the ledger (never by the error), and a post-credit read flags an over-refund loudly.

**Otherwise** the row is left untouched for a human (a `recoveryBlocked` reason is written once per distinct reason), the run returns `success:false` with the reason, and an unreadable ledger leaves the row to be retried. It returns an explicit `success` flag and error list, so the scheduler records and pages failures instead of "completed".

**Preserved behaviour:** a verified debit is refunded exactly once, the original is closed as `reversed`, events/signals/outcomes are emitted as before, a second run does nothing, and a lost-answer credit ends with one refund.

**Impact analysis:**
- A row that was refunded blindly before is now refused when the evidence is missing. That is the point, but it changes operations: such rows appear as failed job runs with a reason instead of silently "recovering".
- The job's run now reads more (account, payment records, ledger twice) per stuck row: negligible volume (a rare edge case).
- The result type gains fields; `scheduler.ts` already accepts any object with `success`. No migration. No other module imports this file except `scheduler.ts` and the scripts `verify_*` (which only call `recoverStrandedTransactions()`).
- **Residual risk:** until the unique ledger index (`ledger_entries_no_duplicate_posting`, in the unapplied `20261026000000_ledger_integrity_guards.sql`) exists, two overlapping runs are prevented by the claim, not by the database. A claim older than 10 minutes is taken over after re-verification; a credit that commits after a takeover's verification (a database call taking more than 10 minutes) is detected after the fact (over-refund error), not prevented. The three producers' lost-answer behaviour (flagging after a thrown reversal call) is unchanged; the durable fix there is ledger inspection in the producers (frozen, not proposed here).

**Rollback:** `git revert` of the adoption commit; no data migration; rows marked `recoveryBlocked` are ignored by the old code.

**Tests (executable now):** `backend/tests/recovery/stranded-recovery.test.ts`: 32 tests = 22 pass against the proposal, and 10 defects pinned against the current job (they pass as expected failures and turn red the moment the file is fixed; `SHOW_DEFECTS=1` runs them as plain tests). Reproduced on the current code: ₦500 credited with no debit; a second refund after a posted refund; ₦200 over-paid after a partial refund; credit despite provider success, wrong owner or wrong type; two runs → two refunds, five runs → five refunds; `success` undefined. Proposed: all pass, including lost answer, stale and fresh claims, partial failure while closing, unreadable ledger, missing account and missing metadata.

## 3. Proposal B: Emergency Fund debt integrity (priority 2)

**Invariant:** a debt cannot be created, re-pointed or repaid, and cannot remain payable or enforceable, without evidence of a successful disbursement: transaction `success` **and** a ledger debit on the group's Emergency Fund account **and** a credit on its pool account, each for the transaction's amount.

Three layers (smallest set that covers all consumers):

**B1. Database (migration, not applied):** `supabase/proposed/20261028000000_ef_debt_integrity.sql` (+ `.down.sql`).
- `ef_disbursement_is_backed(tx, group)`: the proof above.
- Trigger `trg_ef_debt_integrity`: **INSERT** refused unless proven; **UPDATE** refuses a change of group, cycle, member, user or contribution, a re-point to an unproven disbursement, and **any increase of `repaid_amount` on an unproven debt** (this makes an unproven debt non-payable *through the two frozen repayment functions without editing them*; their ledger postings roll back atomically with the refusal); **DELETE** always refused; **TRUNCATE** refused by a statement-level trigger.
- It changes **no data and edits no function**. The 1,542 existing unproven debts stay exactly as they are (not deleted, not voided, not rewritten); they simply cannot be repaid further. There is no "void" status (the table's check allows only outstanding, partially_repaid, repaid), so how to retire them is a separate decision.

**B2. Application (frozen file, minimal patch + one additive module):** `docs/proposed-patches/02-emergencyFundDebt.patch` and `03-efDisbursementEvidence.new-file.patch`.
- `reconcileEmergencyFundDebtsForCycle` uses `loadBackedDisbursements()`: only `success` **and** ledger-proven disbursements create a debt, point the debt, and enter the sum. Unreadable evidence creates no debt and does not throw; the function reruns on every payout attempt, so the debt is created later once readable.
- The five read sites keep unproven debts out of: payout deduction (**essential**: otherwise the trigger would abort the member's whole payout), eligibility gating, voluntary repayment (clear 409 before any transaction row is created), group health, reminders. Failure policy on unreadable evidence: eligibility and health behave as today; deduction and reminders do nothing.

**B3. Detective (not implemented, listed for approval):** add to the existing `emergency_fund_debt` reconciliation check a finding for any debt whose disbursement is not proven. It would raise 1,542 criticals on dev (all test fixtures) and is the check that would have caught the live rows; it needs your decision because it adds findings.

**Impact analysis:**
- Production behaviour: creation and repayment of real, proven debts is unchanged (tests below run the live repayment functions). Nothing in production should be affected if no unproven debt exists there; dev has 1,542.
- Frozen constraints touched: `emergencyFundDebt.ts` (about 50 changed lines, listed in the patch, all in read paths plus the one selection query). `payoutEngine.ts`, `rules.ts`, the two repayment functions and the ledger are **not** edited.
- Tests that delete debts (two test files and one script) can no longer clean up; they must run on a disposable project that is recreated (already the policy once staging exists). On the shared dev project the live tests are already blocked by the guard.
- Related gap not fixed here: `payoutEngine`'s catch marks the EF transaction `failed` even when the ledger posted (a lost answer). With B2 this yields *no debt* for money that did move (a safe failure, but a ledger/transaction mismatch reconciliation will flag). The fix is ledger inspection in the catch (`inspectLedgerEntries`, as the withdrawal route does); frozen file; not proposed in this patch.
- Lock/performance: the trigger runs two small aggregate queries per insert or repayment update; negligible.

**Rollback:** run the `.down.sql` (drops two triggers, two functions; proven to restore the original behaviour and leave data untouched); for B2, `git revert`.

**Tests (executable now):**
- `backend/tests/transactions/ef-debt-integrity.proposed.test.ts` (15 tests, real SQL in an in-process Postgres with the **live** repayment functions): failed, pending, success-without-ledger, partial ledger amount, another group's accounts, reversed money direction, wrong type, nonexistent transaction are all refused and leave no row; duplicate request; the application's ON CONFLICT refresh works toward a proven disbursement and is refused toward an unproven one; delete, broad delete and TRUNCATE refused; identity columns fixed; reminder stamp updates still work; voluntary and payout repayment of a proven debt work; an existing unproven debt is untouched by the migration, cannot be repaid, a payout including it aborts atomically with nothing posted, and the same payout without it succeeds; idempotent; no money function edited; rollback exact. Mutation-checked (removing the repayment rule or the insert rule fails 2 tests each).
- `backend/tests/recovery/ef-debt-evidence.test.ts` (30 tests = 21 pass against the proposal, 9 defects pinned against the current module): failed, pending and unbacked disbursements create a debt (reproduced); after a retry the debt points at the failed first row (reproduced); unproven debts are deducted from payouts, block eligibility, are repayable, get reminders, count against group health (reproduced). Proposed: none of these; plus a duplicate request leaves one debt and one notification, repayment progress is never reset, unreadable evidence is handled per policy, own-debt and unknown-debt checks stay.

## 4. How to adopt (when approved)

1. Branch; `git apply docs/proposed-patches/01-…patch`, `02-…patch`, `03-…new-file.patch` (they apply cleanly; `--ignore-whitespace` if CRLF gets in the way).
2. Delete `backend/proposed/*.proposed.ts`; change the two test files' imports to the `src` modules and flip the pinned `it.fails` to plain `it` (the pins fail loudly until you do).
3. Typecheck; run `tests/recovery`, `tests/transactions`, `tests/reconciliation` in batches.
4. Migration: on the staging project first, then dev, then production, each with a fresh dump and the restore recipe; check the NOTICE count of unproven debts.

## 5. Verification this phase

| Batch | Result |
|---|---|
| `tests/recovery` (2 files) | 43 passed, 19 expected failures (the pinned defects) |
| `tests/transactions` (11 files, includes the 15 migration tests) | 223 passed, 6 expected failures (already there) |
| `tests/reconciliation` (8 files) | 129 passed |
| `tests/utilities`, `tests/treasury`, `tests/dashboard/job-alerting` | 142 passed |
| Typecheck: `src` (project config) and the three proposed files (strict, separate invocation) | clean |

The shared in-memory database helper (`tests/helpers/fakeMoney.ts`) gained single-object upsert and an `or` filter; all suites that use it still pass. The full isolated suite and the live suite were not run (memory; no approved test project).

## 6. Approvals required

1. **Adopt Proposal A** (replace the frozen recovery job). Say "approve A".
2. **Adopt Proposal B2** (patch the frozen debt module plus the additive module). Say "approve B2".
3. **Apply Proposal B1** (the migration): to the staging project first. Not before staging exists, unless you instruct otherwise. Say "approve B1 on <project>".
4. **B3** (new detective finding for unproven debts): yes or no.
5. **Decision on the 1,542 existing unproven debts** (leave as non-payable and ignored by enforcement; or add a `voided` status through a separate migration).
6. Whether to propose the **payout-engine ledger inspection** follow-up and the **producer-side ledger inspection** for the three reversal branches (both frozen).
