# Stage 4 — financial-write approval package (compact; NOTHING EXECUTED; 2026-11-30)

Reconciled against the live implementation and live database (fresh read-only capture 2026-11-30, `capture_final_closure.json`, `s4_final_tables.json`). Replaces the planning assumptions of `CHIUBA_STAGE4_STEP6_FINANCIAL_WRITES_FOR_REVIEW.md`.

## 1. Reconciliation result: Part A (contribution, removal) cannot run, and why
| Review document assumed | Live reality | Evidence |
|---|---|---|
| A group with 5 members and cycles | `ZZ_TEST_STAGE4_GROUP` is `forming`, 1 member (the leader), 0 cycles, 0 contribution rows, pool 0, EF 0 | database, 2026-11-30 |
| MEMBER_A can contribute | `POST /groups/contribute` refuses unless group status is `active` ("Group is not active") and the caller is an ACTIVE member (A, B, C, D are not members) | `routes/groups.ts` lines 345-368 |
| MEMBER_B can be removed | B is not a member of any group, so there is nothing to remove | database |
| Members admitted by a route | Both admission switches are compiled false (`ENABLE_PUBLIC_GROUP_JOINING`, `ENABLE_GROUP_INVITATIONS`); founder decision 2026-11-30: admission DEFERRED to real-device testing, switches untouched | config, founder decision |
| Fee 100 on contribution | Confirmed: the only active fee rule is `Group contribution platform fee`, flat 100 (no active withdrawal, airtime, data or bill fee rule, so those fees are 0) | `fee_rules` |
| 97/3 split | Confirmed in code: EF = round(1000 x 0.03) = 30, pool 970 | `groupAccounts.ts`, route |
| Contribution not subject to per-payment authorisation | Confirmed | middleware header comment |
Conclusion: **Part A is DEFERRED by dependency** (group activation requires admission, which the founder deferred). Its content stands unchanged as the design of the later device test; it needs NO approval now and must not be run. Status: `DEFERRED — REAL-DEVICE TESTING REQUIRED` (contribution, duplicate-cycle, paid-without-transaction probe on a real group, member removal). The installed protections are database-verified: `trg_contribution_paid_requires_transaction`, `remove_member_atomic`, the atomic contribution claim (Session A evidence and earlier tests).

## 2. Part B: the one set of executable financial writes (OPTIONAL; needs your explicit approval)
Purpose: close the only remaining hosted evidence gap of the money-movement scope: post-Session-B behaviour of the OUTWARD treasury event types (`withdrawal_processed`, `utility_payment_processed`) through the real routes. Today they are verified on a disposable copy only (matrix and concurrency tests); hosted runtime covers only `deposit_received`. Mock provider only, synthetic accounts only, backend on localhost only.
| # | Operation (order) | User | Amount | Fee | Ledger and transaction effects (expected; exact rows from the live diff) | Treasury effect |
|---|---|---|---|---|---|---|
| 1 | `POST /wallet/withdraw` to a mock bank account, full per-payment authorisation (begin, PIN confirm, device-signed request), strict idempotency key `stage4-wd-0001` | MEMBER_A (balance 5,000) | 500 | 0 (no active rule) | 1 `withdrawal` transaction (success if the mock provider answers success, otherwise the real failure/pending state is reported, never simulated as real); user debit 500; mirror entry; attempt and payment-reference rows | event `withdrawal_processed` 500 once: counter -563,579 to -564,079, derived -548,079 to -548,579 |
| 2 | Replay of operation 1 with the same key | MEMBER_A | 500 | 0 | no new transaction, no ledger row (`idempotentReplay`) | no new event, no movement |
| 3 | `POST /utilities/airtime` through the mock provider, strict key `stage4-air-0001` | MEMBER_B (balance 5,000) | 200 | 0 | 1 `airtime` transaction, user debit 200, mirror entry | event `utility_payment_processed` 200: counter -564,079 to -564,279, derived -548,579 to -548,779 |
Expected balances after: A 4,500, B 4,800, others unchanged; `chiuba_operating` unchanged (-86,076); counter minus derived EXACTLY -15,500; liquidity events 1,316 to 1,318; transactions 16,238 to 16,240 (+ any fee/attempt rows listed from the diff); no change to group tables, Trust rules or scores; side effects: transaction events, notifications to the two synthetic users, behaviour signals for those two users only.
Before/after: all-table row diff, treasury snapshot, privilege and trigger capture.
Idempotency and recovery: duplicate key returns the original; a provider failure follows the existing fail-closed path (attempt recorded before the call, automatic reversal credit, `stranded_transaction_recovery` for the double-failure case); ledger rows cannot be deleted, so any compensating action would be a founder-approved reversal entry (the admin reversal route needs an admin account which I will NOT create). Reversals and refunds are therefore not exercised on hosted (see the closure report: verified on disposable and in earlier passes, hosted reversal needs an admin identity).
Stop conditions: any refusal, any unexplained table change, any provider call outside the mock, backend not on 127.0.0.1.
Honest limit: if the mock provider paths for withdrawal or airtime are not wired for these synthetic accounts, I stop and report; I do not simulate a provider result.

## 3. Approval statement for Part B (not given)
"I approve Part B in docs/CHIUBA_STAGE4_FINANCIAL_WRITE_APPROVAL_PACKAGE.md on Chiuba-dev: a 500-naira withdrawal by ZZ_TEST_STAGE4_MEMBER_A and its replay, and a 200-naira airtime purchase by ZZ_TEST_STAGE4_MEMBER_B, through the real routes with the full per-payment authorisation, mock providers only, localhost backend only. Stop on any refusal or unexpected change."
If not approved, Part B stays unexecuted and Stage 4 records the hosted outward-event-type runtime check as `PARTIAL` (disposable-database verified).
