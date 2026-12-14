# 01. Daily Checklist and Alerts (P0)

> ## 🔴 #1 HIGH-PRIORITY ALERT (check at the start and end of every work session)
> **CHiUBA is NOT launched and is not approved to hold real money.** As of 8 December 2026:
> 1. **A forgotten PIN or lost phone still has no working way back** (coded and synthetically tested; no mailbox, SMS, counsel answer or phone test). **The ordinary account freeze is installed on the development database but has never been demonstrated.** The emergency freeze is **not installed**. The backup passphrase exists **only on this laptop**. **No real customer or real money in any environment.**
> 2. A screening match has **no release route**: a matched customer stays restricted. Do not widen screening until one exists. Emergency freeze is coded but **not installed**; no alert is proven to reach you.
> 3. Held-withdrawal rejection (FG-42), the 15-minute PIN window and the new-phone limit are fixed in local, unverified code only; the database limit check still restarts at re-binding.
> 4. Hosted backup with restoration, and provider-backed transaction protection, are open launch blockers.
> 5. Several ledger entries still have no assumption from you (`02_Decision_and_Assumption_Ledger.md`).
>
> **Banner rule:** it names the single most urgent threat first. Change it the moment something else outranks it. Never delete an item without writing where the evidence of its closure is.

## Session routine (every work session, now)
**Start:** read the banner · list ledger rows with no assumption · list edge cases seen twice without a rule.
**End:** log today's decisions and their assumptions · log new edge cases · update the banner.

## Daily routine (active from launch day)

### Morning (before customer activity peaks)
- [ ] Banner read; owner of each open item known (today: you)
- [ ] Overnight reconciliation ran and is clean; any mismatch becomes alert #1
- [ ] Every inbound credit matched to a customer; unmatched (suspense) items listed with age
- [ ] Failed, stuck or held payments and payouts listed with age
- [ ] Contributions due today; yesterday's missed or late ones
- [ ] Open fraud and AML cases, recovery requests, disputes and complaints, oldest first
- [ ] Scheduled jobs, backup age and last successful restore test

### Midday
- [ ] New failures, disputes or workarounds entered in `03_Edge_Cases_to_System_Rules.md`
- [ ] Payouts due today completed or explained
- [ ] Customer money held longer than promised: contact owed, and by when

### End of day
- [ ] Customer balances plus group pools agree with the ledger
- [ ] Today's decisions entered in `02_Decision_and_Assumption_Ledger.md`
- [ ] Cohort and economics rows updated in `04_Cohort_Behavior_and_Unit_Economics.md`
- [ ] Anything seen twice has a rule or a dated reason why not
- [ ] Tomorrow's alert #1 written

## Stop-everything triggers
Reconciliation mismatch · money debited with no matching outcome · duplicate debit or credit · payout missed · account takeover or recovery manipulation suspected · customer data exposed.

## Daily log
| Date | Alert #1 | Morning | Midday | End | Carried forward |
|---|---|---|---|---|---|
| | | | | | |

## Rules for this folder
- No customer names, phone numbers, account numbers or identity numbers. Use internal references.
- No made-up figures. Write "no data" when there is none.
- A blank or unchecked item is not done.

## Deferred controls log (Fraud and AML; see the Phase 3 report, section 7)
Only FG-19 has run. A deferred finding is not acceptable until its row appears here.
| Date | FG | Control run | Result | Action if failed |
|---|---|---|---|---|
| | | | | |
| 2026-12-08 | 19 | all isolated test groups, one at a time, on the final wave 8 code | passed except the known D7 seed test | no release |

## Daily money review (interim control; not yet performed once)
Run `backend/scripts/daily_review.ts` with authority to read, initial it, act on every exception (Phase 3 report, W9).
