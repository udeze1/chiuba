# Transactions without a ledger entry: read-only triage, and resolution proposals (2026-10-26)

Project Chiuba-dev (`pjvspgmciblnmmulkena`), `VFD_MOCK_MODE=true`. **Nothing was changed**: no financial record, finding, reconciliation rule, treasury code or data. Backup: `chiuba-dev-public-2026-10-26.dump` (restore-tested, see `RECONCILIATION_FINDINGS_DISPOSITION_2026-10-26.md`). Labels: **[verified]** = query or code read in this phase; **[inference]** = reasoned from verified facts; **[unknown]** = not established.

## 1. The population

4,788 transactions with status `success` or `reversed` and no ledger entry, face value ₦4,904,439. 3,588 have never produced a finding (the last reconciliation runs on dev were 2026-10-09, and the old check read only the newest 500 transactions); 1,200 have findings from earlier runs. **[verified]**

Initiator: 4,342 have no initiator (4,321 Emergency Fund rows and 21 deposits); 1 initiator's user row is gone (the G deposit); 445 were started by users classified as test by email/name; **none by any of the 11 unclassified users**. 
Provider footprint: only the G deposit has a `payment_references` row (a mock reference, `VFD-DEP-MOCK-…`); **none has a `transaction_attempts` row**; none has a `transaction_reversals` row; no duplicate references; no duplicate (initiator, type, amount, second) groups outside the ₦30 bulk. **[verified]**

### Classification (exhaustive; rows add to 4,788 and ₦4,904,439)

| Class | Rows | Amount | What it is | Root cause | Confidence |
|---|---|---|---|---|---|
| C1 Self-labelled fixtures: references `ZZ…`, `ZZT…`, `ZZEFD…`, `ZZORIG…` (deposit 15, airtime 9 [reversed], transfer 48, withdrawal 39 [7 reversed], contribution 9, fee/refund/reversal/reward 6 each, EF 3) | 147 | ₦3,917,689 | Test fixtures that label themselves | Scripts and live tests insert transactions directly, with no ledger movement; bursts on 2026-10-02/04/09 | verified |
| C2 Bulk ₦30 Emergency Fund rows: no initiator, no reference, no group, no metadata; 2,050 created on one day | 4,300 | ₦129,000 | Load fixtures for the debt check | `tests/reconciliation/emergency-fund-debt-check.test.ts` bulk-inserts N successful ₦30 `emergency_fund_disbursement` rows plus matching debts (read in this phase) | verified (code); high |
| C3 ₦30 unreferenced deposits, no initiator, 9 days from 2026-08-14 | 21 | ₦630 | Same signature as C2 | Not traced to a specific test file | inference |
| C4 EF rows with `test` in metadata and a group that no longer exists (₦500 ×11, ₦300 ×7) | 18 | ₦7,600 | Test rows of deleted test groups | Test fixtures | verified (metadata); high |
| C5 One `EFD-` row, group `ZZ_TEST_EFD_GROUP_…`, 2026-09-24, created and updated in the same instant as `success`, one debt linked | 1 | ₦970 | **A real instance of a real, since-fixed code defect** | The payout engine inserted the row as `success` before the transfer ran; the "pending-first" fix landed 2026-10-03 (commit 1e0e343). The transfer did not complete, leaving success with no ledger movement | verified |
| C6 Bills: `billType: electricity`, `customerId: CUST-REG-1`, 52 initiators, ₦1,000-₦5,100, `created_at` backdated to 2026-01-01..2026-10-18 (13 reversed) | 156 | ₦468,650 | Fixtures of the recurring-obligation detector | `tests/obligations/recurring-obligation-detection.test.ts` uses `CUST-REG-1` | verified (match); high |
| C7 Airtime `REF-…`, all ₦500, 43 initiators over 38 days | 129 | ₦64,500 | Fixture family (all initiators are test users) | Test files writing `REF-` transactions (the group-savings tests use this prefix); exact file not identified | inference |
| C8 Contributions without a reference: metadata `cycle`, `group_id`, `emergency_fund_amount` (the shape the real route stamps), ₦20,000 each, 13 different initiators (10 of the 13 initiators hold exactly ₦1.2M in their wallet, the other 3 show zero); groups are test-named (10) or deleted (3); **not linked from any `group_cycle_contributions` row** (0 of 13) + 1 `REF-` contribution ₦50,000 | 14 | ₦310,000 | Fixtures, but shaped like the real route | Not traced to a specific file; the real route does write null references (148 of 4,207 ledger-backed contributions have none), so shape alone does not prove test | inference; **medium** |
| C9 Deposit `REF-…`, 2026-08-01 | 1 | ₦400 | Fixture (group-savings tests use `REF-`) | `emergency-fund-debt.test.ts` creates `REF-…` deposit rows | inference |
| C10 G: mock deposit `DEP-1783885801933-GSAD1X` | 1 | ₦5,000 | Documented historical orphan (see disposition doc) | Account and user hard-deleted before the 2026-07-16 immutability trigger | verified |

By type (all statuses): emergency_fund_disbursement 4,322; bill 156; airtime 138; transfer 48; withdrawal 39; deposit 38; contribution 23; fee, refund, reversal, reward 6 each. Reversed: 29 (airtime 9, bill 13, withdrawal 7).

## 2. Potential customer impact

**Is money missing? No evidence of it. Is this harmless? Not entirely.**

1. **Balances: unaffected [verified].** Every account's stored balance equals its ledger net except the 23 accounts explained in the disposition doc (₦511,655, none of which is one of these transactions). A balance cannot reflect a transaction that has no ledger entry, so none of these rows moved any wallet through its own entry. The one related movement is the ZZORIG withdrawal (₦500): it has no debit entry, but a ₦500 recovery credit was posted against it (a separate, ledger-backed entry), see item 5.
2. **External money: none recorded [verified].** No provider reference (except G's mock one), no attempts. A real withdrawal, bill or airtime purchase would have a payment reference; none exists, so nothing was submitted to any provider.
3. **Statements: unaffected [verified in design].** The unified statement reads `ledger_entries`.
4. **Business metrics: inflated [verified].** `analytics.ts` computes volume from the `transactions` table (`status='success'`), and the volume types are deposit, withdrawal, transfer, contribution, payout, airtime, data and bill (`tpv.ts`). Unbacked success rows of those types sum to **₦3,389,369** (deposit 1,146,030; withdrawal 1,134,989; bill 429,650; contribution 400,000; transfer 214,200; airtime 64,500). In production the same pattern would overstate volume and success rates. Whether the customer-facing transaction history (as opposed to the statement) lists these rows: **[unknown]**, not checked.
5. **A defect candidate in the recovery job [verified by reading the code].** `recoverStrandedTransactions` (frozen 2026-08-05) credits the customer for any row that is `failed` with `requiresManualReview` and the right reason, **without checking that the original debit exists in the ledger**. It is safe only if that flag is set exclusively after a successful debit (true of the real branches in `wallet.ts`/`utilities.ts`/`withdrawalRelease.ts`). The ZZORIG row (₦500, a fixture with no debit) shows the consequence of an inconsistent row: the job credited ₦500 that was never debited (the ledger is internally consistent; the money simply was created). Impact in production would need an inconsistent row to exist first. **[inference]** that this is unlikely, **[verified]** that nothing prevents it.
6. **Emergency Fund debts: 1,542 of 2,576 point to a disbursement with no ledger entry [verified].** All are `outstanding`, ₦47,230 in total, in 10 existing test-named groups (C2 and C5). In production this would mean a member owes an obligation for money that never moved, and the debt check does not catch it (it checks the transaction's type, not its ledger entry). The two debts of the "DEV · E2E Circle" simulator groups are ledger-backed.
7. **Detection gap:** nothing today flags a debt whose disbursement has no ledger movement, or a reversal credit whose original transaction has no debit entry.

## 3. Uncertainties (not established)

- C3, C7, C8, C9: the exact creating test is not identified; the classification rests on test-user initiators, test-named/deleted groups, metadata and amount patterns. None is independently proven the way a `ZZ` reference is.
- Whether customer-facing transaction history shows these rows.
- Why 1 of the 3 post-creation mirror credits failed (N6).
- Whether the Supabase organisation is on the Free or Pro plan (inferred Free: the backups list returned no daily backups, and point-in-time recovery is off).

## 4. Resolution proposals (nothing executed; every one needs your approval)

### P1. Triage of the 3,588 never-flagged transactions (and the 1,200 already flagged)
- **Do not** change the check, hide rows or suppress. The next full run on dev will raise about 3,588 criticals; that is correct.
- Proposed method (same as 2026-10-26): preview first; derive the set by predicates, never typed ids; one atomic statement that sets `resolved=true` and writes an `audit_logs` row; guard that aborts if the selection differs from the previewed counts; a fresh dump first.
- Proposed scope, by evidence strength:
  - **Strong (resolve after a run raises them):** C1 (self-labelled), C2, C4, C5 (with the code-fix reference), C10 stays under G.
  - **Needs your explicit sign-off:** C3, C6, C7, C9 (inference from initiator class plus pattern; for each the predicate would require *all* of: initiator is a test user or null, amount/metadata signature, no provider footprint, no ledger entry, no linking record).
  - **Hold open:** C8 (shaped like the real route; confirm the creating test or inspect the 14 rows individually first).
- Each resolution reason must state "no balance effect; no provider footprint; test-created", and that **persistent underlying causes may raise the finding again**.

### P2. N2, six stale findings
Resolve all six with the stated reason. Predicate: group exists with both a `group_pool` and a `group_emergency_fund` account in status `active`. Expected effect: open findings 121 → 115. Verification: a `group_pool` run raises none of them again. Approval needed.

### P3. G (7 findings) and N3 (74 findings, 29 debts)
- G: documented accepted exception for transaction `a895a19a…` (mock reference, account gone, pre-trigger). Predicate: transaction id plus provider reference prefix `VFD-DEP-MOCK-`. 7 findings.
- N3: documented exception "subject no longer exists". Predicate: the debt id named in the finding is absent from `group_emergency_fund_debts` and has no repayment rows. 74 findings. **The finding stays recoverable in the audit log; the debts themselves cannot be reconstructed** (no event, audit or reconciliation record preserved them: verified for all 29).
- Neither alters any historical record. Approval needed.

### P4. The two ledger-derivability groups
- Group A1 (10 accounts, ₦500,000 opening balance): accepted exception citing the 2026-07-16 `CORR-` compensating batch and the fixed cleanup script. Predicate: first ledger entry is a `CORR-` reversal of that batch.
- Group A2 (13 fixture accounts, ₦11,655): accepted exception under the predicate already approved on 2026-10-26 (every entry a 2026-09-21 ₦777 debit from 0, stored balance 0).
- Both resolve only the *new* findings the next run raises; no ledger row is touched; never create replacement entries. Approval needed.

### P5. N6 treasury mirror
Decision document in `RECONCILIATION_FINDINGS_DISPOSITION_2026-10-26.md` section 5. Recommended: seed an opening balance at go-live (operational step), make a failed mirror posting durable, and decide whether the mirror may go below zero. Not implemented. Approval needed for any change to frozen `treasury.ts` or the ledger function.

### P6. Deleted-debt guard
Facts **[verified]**: `group_emergency_fund_debts` has **no trigger**; its service-role policy is `ALL`, so DELETE is allowed; the only protection is the NO ACTION foreign key from repayments, which shields the 430 debts that have repayments, leaving **2,146 deletable**; three test files delete debts. The 29 deleted debts left no trace anywhere (events exist for only 157 of 2,576 debts, so the event log is not a usable detective control).
Proposed (migration; **not written, not applied**), for a new staging project first:
1. `BEFORE DELETE` trigger on `group_emergency_fund_debts` that always raises (same pattern as `prevent_state_history_mutation`).
2. `BEFORE UPDATE` trigger that rejects changes to `original_amount`, `user_id`, `group_id`, `member_id`, `disbursement_transaction_id` (status and repaid/remaining amounts continue to move through the existing RPCs).
3. A reconciliation check that every debt's disbursement transaction has a ledger movement (detective cover for C2/C5-type rows).
4. Test cleanup changes: tests that delete debts must run against a disposable project that is recreated, not cleaned.
Risks: the guard blocks the three tests' cleanup (so they cannot run on a shared project, which is already the policy); the frozen Emergency Fund Debt feature is touched, so this needs the written impact analysis the freeze policy requires. Approval needed.

### P7. Recovery-job hardening (new, from this triage)
Before crediting, require a ledger debit for the original transaction on that account for at least the amount; otherwise leave the row for a human and alert. Plus a reconciliation check for "reversal credit whose original transaction has no debit entry". Touches frozen code (Double-Failure Recovery, 2026-08-05): needs the impact-analysis and your explicit approval. Not implemented.

## 5. Tests run this phase

No code changed in this phase. See the report for the batches run.

## Update 2026-10-27 (read-only follow-up)

- **Visibility, resolved.** The mobile app reads the ledger-based `/wallet/statement`; it does not call the raw `/wallet/transactions`. Unexplained rows appear in the ops dashboard transaction lists and in payment-volume metrics, not in the customer app or statements. Details: `RECOVERY_AND_EF_DEBT_FIX_PROPOSALS_2026-10-27.md` section 1.1.
- **C8 inspected individually** (`docs/evidence/ev_c8_contributions_to_inspect.tsv`): 13 of the 14 rows match exactly what `tests/systemIntegration/ledger-remediation-e2e.test.ts` inserts (₦20,000, `emergency_fund_amount: 600`, an initiator it funds with ₦1,200,000; ten in `ZZ_TEST_E2E_10M_<timestamp>` groups, three in deleted groups; none linked from a cycle-contribution row). The 14th (₦50,000, `REF-…`, 2026-08-01) is not traced and stays open. Nothing resolved; C8 remains held pending your decision.
- The recovery-job and debt proposals referred to above are now written, tested and delivered as patches: `RECOVERY_AND_EF_DEBT_FIX_PROPOSALS_2026-10-27.md`. Exact finding ids and predicates: `RECONCILIATION_DISPOSITIONS_EVIDENCE_2026-10-27.md`.
