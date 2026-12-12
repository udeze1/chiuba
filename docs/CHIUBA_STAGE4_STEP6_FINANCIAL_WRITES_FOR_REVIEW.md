# Stage 4 Step 6 — contribution and member-removal financial writes, FOR REVIEW (NOTHING EXECUTED; revised 2026-11-30)

Status: not approved. The group does not exist yet (fixture write awaiting approval: `CHIUBA_STAGE4_SYNTHETIC_GROUP_FIXTURE_FOR_APPROVAL.md`). Everything here is derived from reading the installed code (`routes/groups.ts` contribute route, `lib/groupMembership.ts`, `remove_member_atomic`, fee rule row) and the live database; values marked "from the live diff" cannot be known exactly until run and will be listed from a before/after comparison.

## 1. Starting state (live now)
| Account | Role | Balance |
|---|---|---|
| ZZ_TEST_STAGE4_LEADER | leader | 5,000 |
| ZZ_TEST_STAGE4_MEMBER_A | contributor | 5,000 |
| ZZ_TEST_STAGE4_MEMBER_B | defaulter (to be removed) | 5,000 |
| ZZ_TEST_STAGE4_MEMBER_C | member | 0 |
| ZZ_TEST_STAGE4_MEMBER_D | member | 0 |
Group pool 0, Emergency Fund (EF) 0 (after fixture). `chiuba_operating` -86,076. Treasury float counter -563,579, derived -548,079, difference -15,500. Contributions and removals are internal ledger movements: no treasury event, no float change, no provider call.

## 2. Contribution journey (one contribution by MEMBER_A to cycle 1)
Request: `POST /groups/contribute`, amount 1,000, strict idempotency key, device-signed. Fee rule (live): "Group contribution platform fee", flat 100, active, charged on top. Not subject to per-payment authorisation (contributions are outside that list).
**Exact transactions and ledger entries**
| # | Transaction | Ledger entry | Account | Direction | Amount |
|---|---|---|---|---|---|
| 1 | `contribution`, pending then success, total 1,000 | 1 | MEMBER_A `user_main` | debit | 1,000 |
| | | 2 | group pool | credit | 970 (97%: 1,000 minus EF) |
| | | 3 | group Emergency Fund | credit | 30 (3%: `round(1000 x 0.03)`) |
| 2 | `fee`, success, 100 (separate fee transaction through `process_platform_fee_charge`) | 4 | MEMBER_A `user_main` | debit | 100 |
| | | 5 | `chiuba_operating` | credit | 100 |
Double entry check: transaction 1 debits 1,000 = credits 970 + 30; transaction 2 debits 100 = credit 100. Ledger totals move by debits +1,100 and credits +1,100 (the global ledger counts are +5 entries, +2 transactions).
**Balances before and after**
| Account | Before | After |
|---|---|---|
| MEMBER_A | 5,000 | 3,900 |
| Group pool | 0 | 970 |
| Group Emergency Fund | 0 | 30 |
| chiuba_operating | -86,076 | -85,976 |
| Float counter / derived / difference | -563,579 / -548,079 / -15,500 | unchanged |
| user_main total | 138,020,199 | 138,019,099 |
**Other database writes (the route's own bookkeeping)**: `transactions.status` pending to success; `group_members` (MEMBER_A) total_contributions_made +1, total_amount_contributed +1,000, last_contribution_at now, consecutive_on_time +1 (if early/on time), emergency_fund_contributed +30; `group_cycle_contributions` (A, cycle 1) status becomes paid_on_time or paid_early (decided by the due date; a paid_late is possible if the schedule makes cycle 1 overdue) with paid_at and `transaction_id` set, in an atomic claim (a second claim for the same cycle is impossible); `groups.total_contributions_made` +1.
**Notifications, Trust signals and behaviour events (existing code, from the live diff)**: events `contribution_paid_on_time` (or `_early`/`_late`), `emergency_fund_credited`, `first_contribution_completed` (A's first), `group_member_contributed` (fan-out to the other members, which produces their notifications); the existing event-to-signal mapping may write positive reliability signals for A and group-behaviour updates; no rule, score formula or threshold changes; real users receive nothing because the five accounts are the only members. Exact rows are listed after the run.
**Duplicate and replay protection**: same idempotency key twice returns the original transaction (`idempotentReplay`), zero new ledger rows; a second contribution for the same cycle with a new key is refused by the friendly check and by the atomic database claim, zero new rows; two simultaneous requests: one wins. Insufficient funds (balance below 1,100 including the fee): refused before any write (already proven for transfers on 2026-11-30; the route message states the 100 fee).
**Expected-to-fail probe (one write attempt)**: the script tries to set MEMBER_B's unpaid cycle row to `paid` with `transaction_id` NULL through the service client. Installed trigger `trg_contribution_paid_requires_transaction` must refuse it; expected result: error, zero rows changed. If it were to succeed I stop and report it as a defect (no repair).

## 3. Member-removal journey (MEMBER_B, non-leader, active)
Through the application function `removeDefaultingMember` (the code used by the missed-contribution job and the admin route), calling `remove_member_atomic`; the admin route is not used (no admin account).
**Database writes**: `group_members` (B) status removed, removed_at now, removed_by NULL, removal_reason stored; `groups` current_member_count 5 to 4 and total_defaults 0 to 1, in the same transaction (group row locked first). No ledger entry, no balance change (B keeps 5,000), no fee.
**Side effects of the existing code after the atomic step**: (a) prediction `free_rider_risk` for B is resolved as correct if one exists; (b) event `member_removed` for B (aggregate user) plus a NEGATIVE reliability signal for B (`MEMBER_REMOVED_FOR_DEFAULT`, raw -0.35, intent class bad_intent, group_savings) and an immediate group-behaviour recalculation for B: B's synthetic Trust row will fall; real users are unaffected; (c) group-health recomputation for the group; (d) one `member_removed` event and notification per remaining active member (4 members: LEADER, A, C, D, if they are in the group at the time); (e) group-standing/leader checks. Leader removal path (with succession) is not used.
**Counter changes**: current_member_count -1, total_defaults +1 (only).
**Replay/other**: removing B again returns `already_removed` and emits nothing a second time; removing the leader returns `is_leader` (refused); an unknown member returns `not_found`.
**Product consequence to report, not correct**: a 5-cycle schedule with 4 members remains, so one payout cycle has no member; reported as real behaviour.

## 4. Recovery limitations and compensating-entry implications
- Ledger rows and group history cannot be deleted or edited. There is no automatic reversal for a group contribution: any undo would be a founder-approved compensating entry (credit A, debit pool/EF and, if wanted, a fee reversal through the existing fee-reversal path); none is planned.
- A removed member cannot be silently restored; re-joining is a new membership under the real join rules.
- Trust/behaviour signals written for the synthetic users cannot be erased; they affect only the five ZZ_TEST accounts and stay labelled.
- Hosted recovery point for comparison: BKP-2026-11-30-01 (verified, staged outside the retention root, taken after Session B and the five accounts, before the fixture). It is a restore source for a DISPOSABLE database only; the hosted database is never restored over.
- Stop conditions: any difference outside the five accounts, the group and chiuba_operating/pool/EF, any treasury movement, any provider call, backend not on localhost, any unexpected refusal.

## 5. Exact approval statement (NOT given)
"I approve the contribution and member-removal journeys described in docs/CHIUBA_STAGE4_STEP6_FINANCIAL_WRITES_FOR_REVIEW.md on Chiuba-dev with mock providers, for the five ZZ_TEST_STAGE4 accounts and ZZ_TEST_STAGE4_GROUP only, including the one expected-to-fail paid-without-transaction probe and the side effects listed there."
