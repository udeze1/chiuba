# Operating-account policy: recommendation — 2026-11-12

**A recommendation only. Nothing was funded, neutralised or modified; no policy here is approved until the founder approves it (D-MF-29).** It is written to be explainable in two minutes and enforceable with controls that mostly already exist. Where something does not exist yet it is labelled **to build**, so the founder can see exactly what approval buys.

## What exists today (verified in code)
- `chiuba_operating` is the company's own ledger account, separate from customer money (`user_main`, `group_pool`, `group_emergency_fund`). Platform fees are credited to it. **Referral rewards** (`referrals.ts`, amount from the active `referral_reward_policies` row, one reward per referral, idempotent), **chargeback refunds** (`support.ts`) and **administrative reversals** (`admin.ts`) are paid from it through the atomic `process_platform_expense`; a reversed fee is returned from it. It is the only account allowed to go negative; every customer account is strictly non-negative.
- `operatingFunds.ts` and the `operating_funds` Command Center control (D-MF-05) report the balance, 30-day inflow and outflow by purpose, pending obligations and cover days, and go **critical** when negative. They never invent a minimum: `OPERATING_FUNDS_FLOOR_NAIRA` is optional configuration; unset means adequacy is "unknown", never "fine". All of this only reads.
- On Chiuba-dev the account is −₦86,076 (history in the baseline paper): referral rewards ₦58,165, "test"/"live verification" administrative reversals ₦31,000, a "live verification" chargeback refund ₦6,666, fee reversals ₦300, against ₦10,063 of fee revenue; 145 of 180 entries are on test transactions.
- **There is no first-class way to put company money into the account** and nothing stops a discretionary reward from being paid when the account is empty.

## The policy in seven rules
1. **Two pockets, never mixed.** Customer money stays in customer accounts; every company obligation is paid only from `chiuba_operating`. A customer account, pool or Emergency Fund is never debited to pay a company cost. *Already true by design; keep it a code-review rule.*
2. **Funded before it is spent.** The operating account is credited only by (a) platform fee revenue and (b) an explicit **funding entry** approved by the founder, carrying the bank reference and a reason, recorded as its own transaction type with an audit record. Nothing else credits it. *To build: a funding route with a required audit record and two different approvers (the same maker/checker pattern as recovery).*
3. **Two kinds of spending, treated differently.**
   - **Obligations to customers** (chargeback refunds, reversals of customer money, fee returns): always paid, even if the account goes negative, because a customer must never wait for the company's cash. A negative balance caused by these is an alert, not a blocker.
   - **Discretionary spending** (referral rewards and any promotion): **blocked when it would take the balance, after pending obligations, below the floor.** This is what "no unfunded discretionary reward" means. *To build: a gate in the reward path, using the existing report and floor setting.*
4. **A floor and a budget, set by the founder, not by engineering.** A floor in naira (`OPERATING_FUNDS_FLOOR_NAIRA`) and a monthly discretionary budget. I do not invent either number: they need pilot volumes and a risk appetite. Until the floor is set the system treats adequacy as unknown and the boundary at zero as the only hard alert (as today).
5. **Alerts and restrictions.** Negative balance: critical (exists), owner named, funding action within a period the founder states. Below the floor: warning. Pending obligations larger than the balance: warning. Discretionary spending resumes automatically once funded; nothing is "released" by editing a balance.
6. **Authority.** Funding, write-offs and any correction of the account need **two different authorised people** (a proposer and an approver), the founder approving funding; corrections are **compensating entries only**, never edits (CLAUDE.md §14). Engineering has no authority to move operating money. *To build: one permission key (for example `manage_operating_funds`) and the dual-control route.*
7. **Recording and audit.** Every expense carries its purpose, its source reference (referral id, chargeback case, original transaction), an idempotency key and an audit record; the account's statement is derived from the ledger and reconciled to the treasury and bank mirror (the mirror and its external comparison depend on VFD, deferred). Test-origin postings are excluded from operating-health figures by the marker, and in production the test-origin policy is closed, so none can exist.

## Why this is simple enough to hold
One sentence: **company money pays company costs, only funded money pays optional costs, customers are always paid, and two people approve any change to the account.** Rules 1, 5 (negative alert) and 7 (audit) already hold; rules 2, 3 (the gate), 4 and 6 are the build list.

## What I recommend for Chiuba-dev
Do not fund or neutralise the dev account (decision D-MF-29 part 2): it holds test and verification history, and a "fix" would be manufacturing a clean report. For production, start the account **funded** and with the floor configured before any reward policy is activated.

## Build list if approved (engineering, additive, after approval)
(1) funding route with dual control and a dedicated transaction type; (2) discretionary-spend gate in the referral reward path; (3) permission key and its tests; (4) the operating-funds control extended with budget burn. Each needs its own tracked migration or code change, tests and approval of the frozen areas it touches (Platform Accounts, Referral rewards). Not started.

## Decision needed (D-MF-29)
Approve the seven rules as written (or amend them), state the **floor** and the **monthly discretionary budget**, and name the second approver role. **Recommended: approve the rules now, set the numbers before launch.** Consequence: no change to any existing balance; later work adds a funding path and a gate. Risk of not deciding: a live account can go negative with no cash behind it and no one responsible. Reversible: yes (policy only; the build items are additive).
