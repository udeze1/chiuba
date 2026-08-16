# CHiUBA — Emergency Fund Debt Reconciliation Anomaly Investigation (2026-08-14)

Narrowly scoped forensic closure pass on the 11 remaining Emergency Fund debt
reconciliation anomalies carried forward from
`docs/archive/FINAL_TWO_BLOCKER_CLOSURE_REPORT.md` (2026-08-13). Scope: trace,
classify, and resolve or document all 11 — no redesign of reconciliation
logic, no blanket dismissal as "test data" without evidence.

---

## 1. Retrieval

`runReconciliation("emergency_fund_debt")` run live against production
Supabase (`backend/scripts/investigate_ef_debt_anomalies.ts`) returned **13
mismatches across 11 distinct `group_emergency_fund_debts` rows** (2 debts
each produced both a `repayment_log_mismatch` and an `orphaned_reference`;
9 debts produced exactly one of the two). All 13 were `critical` severity,
none previously `resolved`.

## 2. Full financial-chain trace (all 11)

Every debt row was traced end-to-end (`backend/scripts/trace_ef_debt_anomalies.ts`):
debt → group → member profile → disbursement transaction → ledger entries for
that transaction → linked contribution → repayment records.

| Debt ID (short) | Group | Profile | Disbursement tx type | Ledger entries | Contribution status | Repayment records |
|---|---|---|---|---|---|---|
| `8f2314ee` | `ZZ_TEST_REP_A_1786197784170` | `ZZ_TEST_REPUTATION_VERIFY (member-b)` | `emergency_fund_disbursement` | **0** | `paid_on_time` | **0** |
| `a0ca9d7f` | `ZZ_TEST_REP_A_1786197715803` | `ZZ_TEST_REPUTATION_VERIFY (member-b)` | `emergency_fund_disbursement` | **0** | `paid_on_time` | **0** |
| `8d7abbf6` | `ZZ_TEST_EFD_BATCH_GROUP_1786688170528` | `ZZ_TEST_FIXTURE (efd-batch-*)` | `deposit` | **0** | `missed` | **0** |
| `31e92c6d` | `ZZ_TEST_EFD_BATCH_GROUP_1786688251964` | `ZZ_TEST_FIXTURE (efd-batch-*)` | `deposit` | **0** | `missed` | **0** |
| `08096053` | `ZZ_TEST_EFD_BATCH_GROUP_1786688340690` | `ZZ_TEST_FIXTURE (efd-batch-*)` | `deposit` | **0** | `missed` | **0** |
| `c51b6134` | `ZZ_TEST_EFD_BATCH_GROUP_1786688647520` | `ZZ_TEST_FIXTURE (efd-batch-*)` | `deposit` | **0** | `missed` | **0** |
| `1c635eaf` | `ZZ_TEST_EFD_BATCH_GROUP_1786689631646` | `ZZ_TEST_FIXTURE (efd-batch-*)` | `deposit` | **0** | `missed` | **0** |
| `bedabb5d` | `ZZ_TEST_EFD_BATCH_GROUP_1786688251964` | `ZZ_TEST_FIXTURE (efd-batch-*)` | `emergency_fund_disbursement` | **0** | `missed` | **0** |
| `69345d4d` | `ZZ_TEST_EFD_BATCH_GROUP_1786688340690` | `ZZ_TEST_FIXTURE (efd-batch-*)` | `emergency_fund_disbursement` | **0** | `missed` | **0** |
| `377ee1cc` | `ZZ_TEST_EFD_BATCH_GROUP_1786688647520` | `ZZ_TEST_FIXTURE (efd-batch-*)` | `emergency_fund_disbursement` | **0** | `missed` | **0** |
| `c9cb1766` | `ZZ_TEST_EFD_BATCH_GROUP_1786689631646` | `ZZ_TEST_FIXTURE (efd-batch-*)` | `emergency_fund_disbursement` | **0** | `missed` | **0** |

Every disbursement transaction across all 11 rows had **zero** `ledger_entries`
— none of them, not even the ones typed correctly as
`emergency_fund_disbursement`, ever moved real money through the ledger.
That alone rules out a live financial-integrity defect for any of the 11:
whatever created them wrote directly to `transactions` /
`group_emergency_fund_debts` / `group_cycle_contributions`, bypassing the
real disbursement pipeline (`reconcileEmergencyFundDebtsForCycle()`) and the
atomic ledger RPCs entirely.

## 3. Root cause, traced to exact source

**9 of 11** (`8d7abbf6`, `31e92c6d`, `08096053`, `c51b6134`, `1c635eaf`,
`bedabb5d`, `69345d4d`, `377ee1cc`, `c9cb1766`) trace exactly to
`backend/tests/reconciliation/emergency-fund-debt-check.test.ts`'s
`setupBatchFixtures()` (added in the Final Two-Blocker Closure pass to
regression-test the `.in()`-batching fix). Its second test
("still detects a genuine orphaned reference...") deliberately breaks
fixture debt `[0]` (points `disbursement_transaction_id` at an unrelated
`deposit`-type transaction) and fixture debt `[1]` (sets `repaid_amount = 15`
with no matching repayment-log row) on every run, by design, to prove the
check still catches real problems at scale. **The file had no `afterEach`/
`afterAll` cleanup** — every run permanently left its 2 deliberately-broken
rows (plus ~348 correctly-linked filler rows) live in the database. The
group/user naming (`ZZ_TEST_EFD_BATCH_GROUP_<Date.now()>`, `ZZ_TEST_FIXTURE
(efd-batch-<Date.now()>)`) and the exact broken-field shapes (`deposit`-typed
disbursement tx; `repaid_amount = 15` on a 30-original-amount debt) match the
test's source lines exactly, including the timestamps embedded in the
group/user names lining up 1:1 with the 5 historical live-verification test
runs this file has been through since it was written.

**2 of 11** (`8f2314ee`, `a0ca9d7f`) — previously described in the
2026-08-13 closure report as "2 pre-existing real anomalies... not resolved
to a root cause" — trace exactly to
`backend/scripts/verify_group_reputation.ts` lines 198–236: a one-off manual
verification script for the Group Reputation feature that (a) inserts a
`group_cycle_contributions` row with `status: "paid_on_time"` (never
`"missed"`), then (b) manually inserts a `group_emergency_fund_debts` row
pointing at that already-paid-on-time contribution purely to test how
reputation scoring responds to an "attached EF debt" scenario — a state that
cannot arise through real production code (real debts are only ever created
by `reconcileEmergencyFundDebtsForCycle()` against a genuinely `missed`
contribution) — then (c) directly `.update()`s `repaid_amount: 1000,
status: "repaid"` on the debt row to simulate "fully repaid," without ever
inserting the matching `group_emergency_fund_debt_repayments` row a real
repayment RPC (`process_group_payout_with_debt_repayment` /
`process_emergency_fund_debt_voluntary_repayment`) would have created. This
is the exact shape observed live: `repaid_amount = 1000` vs. 0 real
repayment-log rows, and a `paid_on_time` (never `missed`/`recovered`)
contribution. The prior report's "real, pre-existing anomaly" classification
was **incorrect** — it did not check the group/profile naming
(`ZZ_TEST_REP_A_*` / `ZZ_TEST_REPUTATION_VERIFY`) or cross-reference the
exact row shapes against this script's source, which this pass did.

**Separately, a structural gap in `reconciliation.ts` itself** (not a data
bug) explains why these rows were ever visible to a live reconciliation run
in the first place: `checkEmergencyFundDebt()` is the one row-level check in
the file that never received the `getTestUserIds()` / `ZZ_TEST` exclusion
filter its three sibling checks (`checkTransactionStates`,
`checkUnbalancedTransactions`, `checkGroupPools`) already apply, per the
file's own documented convention. Logged as `docs/RECOMMENDATIONS.md` R-039
rather than fixed in this pass — `reconciliation.ts` is frozen, and this
pass's own instructions were explicit: do not modify reconciliation logic to
make anomalies disappear.

## 4. Classification

All 11 debt rows: **Historical/synthetic/test-data residue.** Zero real
users, zero real groups, zero ledger entries, zero real money movement.
None qualify as a "legitimate financial state reconciliation
misclassified" — the contribution/repayment states themselves are not
real production states at all, only reachable by direct-table test scripts.
None are "unresolved" — every one was traced to an exact source line in a
named file, not inferred from naming convention alone.

## 5. Action taken

1. **Cleanup (safe, confirmed-synthetic residue only).**
   `backend/scripts/cleanup_ef_debt_test_residue.ts` re-verified all 11 rows
   immediately before acting (ZZ_TEST-prefixed group, zero repayment
   records — aborts on any mismatch from the investigation's findings), then
   deleted the 11 `group_emergency_fund_debts` rows. Nothing else was
   touched: no `ledger_entries`, no `accounts`, no `transactions`, no
   `group_cycle_contributions`, no `groups`, no `profiles` row was modified
   or deleted. `group_emergency_fund_debts` carries no delete-blocking
   trigger and no dependent table other than
   `group_emergency_fund_debt_repayments` (empty for all 11) — confirmed
   safe against the schema (`supabase/migrations/20260904_emergency_fund_debt_tables.sql`)
   before running.
2. **Real (non-frozen) defect fixed.** Added `afterEach` cleanup to
   `backend/tests/reconciliation/emergency-fund-debt-check.test.ts` — its own
   fixture debts/contributions/transactions/group-members/groups are now
   deleted after every test, in FK-safe order (debts → contributions/
   transactions → group_members/groups). Without this, re-running this exact
   test (which Phase 5 verification below does) would have immediately
   recreated 2 fresh anomalies with new UUIDs, permanently defeating this
   pass's cleanup. This file is not part of any frozen boundary — only the
   test's own fixture bookkeeping changed; `reconciliation.ts` itself is
   untouched.
3. **`verify_group_reputation.ts`** was left untouched (a one-off manual
   script, not part of any automated suite, not auto-re-run) — noted as a
   recurrence risk only if manually re-run in the future without its own
   cleanup, not actioned this pass.
4. **Frozen-boundary proposal, documented not implemented:**
   `reconciliation.ts`'s `checkEmergencyFundDebt()` missing the
   `getTestUserIds()` exclusion filter its siblings already have — see
   `docs/RECOMMENDATIONS.md` R-039 for the full impact analysis. Requires
   explicit user authorization before any code is written.

## 6. Verification

| Check | Result |
|---|---|
| `emergency-fund-debt-check.test.ts` (2 scenarios) | **2/2 PASS** |
| Post-run fixture cleanup confirmed | New test-run fixtures no longer persist (`backend/scripts/verify_ef_cleanup.ts`) |
| Live `runReconciliation("emergency_fund_debt")`, re-run after cleanup | **0 mismatches, 0 critical** (down from 13/13) |
| `tsc --noEmit` | **PASS** — 0 errors |
| `tests/groupSavings/emergency-fund-debt.test.ts` (15 scenarios) | **14/15 PASS.** 1 failure (scenario 15, "repeated EF reliance... flags the member") traces entirely to `flag_as_ef_reliant` decision-logging in frozen `rules.ts` — a file this pass never touched, exercised by test users entirely unrelated to any of the 11 cleaned rows. This is the first time this specific 15-scenario file has been run to full completion in this engagement (the 2026-08-13 report explicitly deferred it as exceeding its own timeout at the pre-fix reconciliation runtime) — a genuinely new finding, not a regression from this pass, and out of this pass's scope (frozen `rules.ts`, unrelated feature). Flagged here for the user's attention; not fixed. |
| `git diff` audit | Only `backend/tests/reconciliation/emergency-fund-debt-check.test.ts` (cleanup fix) modified; 4 new one-off `backend/scripts/*.ts` forensic scripts added (following this codebase's existing `scripts/verify_*.ts` convention of keeping investigation scripts as a historical record). No frozen file (`reconciliation.ts`, `rules.ts`, `trust.ts`, `groupMembership.ts`, `emergencyFundDebt.ts`, the ledger, etc.) was touched. |

## 7. Genuinely remaining, out of this pass's scope

- `docs/RECOMMENDATIONS.md` R-039 — `checkEmergencyFundDebt()`'s missing test
  exclusion filter. Not a launch blocker (zero real anomalies were ever
  hidden by its absence — every flagged row this pass found was individually
  traced and confirmed synthetic). Optional, requires explicit authorization
  to touch frozen `reconciliation.ts`.
- `tests/groupSavings/emergency-fund-debt.test.ts` scenario 15 failure
  (`flag_as_ef_reliant` decision row not found) — newly surfaced, frozen
  `rules.ts`, unrelated feature, requires separate investigation and explicit
  authorization before any code in that file is touched.
- ~2,021 harmless (never-flagged) `group_emergency_fund_debts` filler rows
  and 11+ stray `ZZ_TEST_EFD_BATCH_GROUP_*` groups remain from this test
  file's pre-fix run history — a DB-hygiene item, not a reconciliation
  anomaly (none of them are flagged by any check), explicitly out of this
  pass's narrow scope.
