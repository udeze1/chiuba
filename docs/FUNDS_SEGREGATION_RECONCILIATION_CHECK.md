# Funds segregation and reconciliation: focused check (Day 1)

Run 2026-10-25. Isolated: no live-database writes, no provider calls, no migrations, `VFD_MOCK_MODE` unchanged. Live
data was only READ (aggregate counts and sums, no personal data) to confirm two findings.

Tests: `backend/tests/transactions/funds-segregation.isolated.test.ts` (the real ledger functions in PGlite),
`backend/tests/reconciliation/chain-check-coverage.test.ts` (the real reconciliation run over a 1,000-row-capped fake).

## What is proven (passes)

A realistic lifecycle (deposits, contributions with fees, Emergency Fund cover, a payout, an unclaimed inbound transfer
staged in Suspense then matched and refunded, a reward, a withdrawal with fee, a company refund bigger than its earnings):

| Rule | Result |
|---|---|
| Bank cash (`mfb_mirror`) = customer wallets + group pools + Emergency Funds + Suspense + company money | holds to the naira |
| Every account's balance = net of its own ledger entries | holds |
| Customer-class accounts never negative; only `chiuba_operating` may be | holds |
| Company account is touched only by fee / reward / refund transactions | holds |
| Pool = contributions (net) + EF cover - payouts; Emergency Fund = 3% - cover | holds |
| Suspense = staged - matched - refunded, ends at 0 | holds |
| An overdraft is refused and writes nothing | holds |

## Gaps found (not changed; proposals need approval, both areas are frozen)

1. **The nightly hash-chain check does not cover every account (real, confirmed).** `checkHashChainIntegrity`
   (`reconciliation.ts:787`) reads `ledger_entries.account_id` with a bare select, which returns at most 1,000 rows, then
   passes those ids to an `.in()` filter. Live: the ledger has 19,044 entries over 4,085 accounts, and the last run
   (2026-10-09) reported 1,002 items checked. Accounts outside that slice are never chain-verified, with no error.
   The isolated test reproduces it (1,000 of 1,500 accounts checked). *Fix proposed:* page through accounts with the
   existing `readAll` helper (already used by `checkLedgerBalance`). No money moves.
2. **The database does not enforce which account types a ledger function may use.** A platform fee can be credited to a
   customer wallet, a platform expense can be funded from a group pool, a payout can be drawn from a wallet standing in
   for a pool (three `it.fails` tests). Today the routes always pass the right accounts, so this is defence in depth.
   *Fix proposed:* add type checks to the proposed (not applied) ledger-guards migration; it needs the same staging
   review as D4/D5.
3. **`treasury_accounts.balance` is a read-then-write** (`treasury.ts:140`): two simultaneous deposits can lose one
   update. This is the non-ledger treasury tracker, not customer balances (the ledger and `mfb_mirror` are atomic), but
   `checkMfbMirror` compares the mirror with `liquidity_events`, not with `treasury_accounts`, so nothing would flag it.
   Code-read only, not tested. *Fix proposed:* an atomic increment, or derive the figure from `liquidity_events`.
4. **Reconciliation has not run since 2026-10-09** on the development project. It is scheduled nightly; confirm it is
   running in production before launch.

## Live data observations (read-only)

* 23 accounts (all balance 0, test users and a few from 2026-07-04 / 2026-09-21) have a ledger net that is negative
  versus a stored balance of 0: balances created before the immutability trigger whose ledger rows were later deleted,
  then zeroed by documented compensating entries (`CORR-*`). Total difference ₦511,655, no customer money. This is the
  source of the 13 critical `ledger_balance` findings in the 2026-10-09 run. They stay as history; mark them
  resolved with a reason rather than editing anything.
* `mfb_mirror` is ₦19 against about ₦190M of balances because the development data was funded directly, not through
  bank deposits. The bank-equals-liabilities rule above holds only when money enters through the bank path, which is
  what production does. `external_partner_balance` correctly includes Suspense and the operating account.
* `chiuba_operating` is -₦86,076 (rewards and refunds paid before fees were earned): by design it may go negative, but
  in production a negative operating balance means CHiUBA is paying out of customer-backed cash and should be funded.

## Not covered

* The real provider's statement (no sandbox): `external_partner_balance` is structural only.
* Row-lock behavior under concurrent connections.

## Update 2026-10-26 (approved fixes)

1. Hash-chain coverage: FIXED (`reconciliation.ts` now pages through `ledger_entries` with `readAll`; a failed read fails the run
   visibly). Tests: 2,500 accounts / 7,500 entries all verified once each; a break beyond the first 1,000 entries is reported.
   Residual: the per-account chain function returns one row per entry, so an account with over 1,000 entries would be
   verified only in part. Live maximum today is 180.
2. Account-type checks: added to the PROPOSED migration as step 3b (not applied). See LEDGER_INTEGRITY_GUARDS_REVIEW.md.
3. Treasury race: FIXED with a compare-and-set loop (`applyTreasuryDelta`), no migration needed. 20 simultaneous deposits
   all counted (the previous code kept 1 of 20); mixed deposits and withdrawals net exactly.
4. The 13 old test-account findings: RESOLVED on the development project (22 rows: 21 balance mismatches plus 1 chain finding,
   all on the same 13 accounts), each with an audit_logs row stating the reason. Script: `scripts/resolve_2026_09_21_forged_entry_findings.sql`.
   These accounts carry synthetic 2026-09-21 test entries (a debit of 777 from 0 to 777). Ledger entries (19,044), account
   balances (sum 190,237,408) and transactions were verified unchanged afterwards. Correction to the earlier note: they are
   not the deleted-ledger accounts; those (balance 0, ledger net negative) are separate and documented by CORR-* entries.

## Still open in the reconciliation log (not part of the approval)
About 4,300 other unresolved critical findings remain, almost all repeated test-data findings (1,573 unbalanced_transaction,
934 success_without_ledger, 801 + 361 Emergency Fund debt reference/log, 452 missing_pool_account, 170 stuck_pending).
They need a triage pass before launch so a real alert is not lost among them.
