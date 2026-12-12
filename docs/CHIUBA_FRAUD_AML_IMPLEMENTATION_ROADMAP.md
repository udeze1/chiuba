# CHiUBA: Fraud and AML Implementation Roadmap

3 December 2026. **Planning proposal. Nothing is authorised.** Each package is separate, sequential and testable; none may be bundled. Replaces the roadmap section of version 1 of the architecture.

**Common to every code package:** your explicit authority for that package; release-line authority (the backend baseline is uncommitted work in `chiuba-integration`; RL-1..11 are strategy only); written impact analysis for frozen areas; database migration protocol with verified backup for any schema change; characterisation tests first; isolated tests run in small batches; no production.

## Order
```
P0 decisions, preservation, counts
 -> WP1 FG-34 -> WP2 FG-33 -> WP3 FG-35
 -> WP4 evidence -> WP5 utility holds -> WP6 restriction record + FAD-01
 -> WP7 operations queue -> WP8 fraud intake and review -> WP9 monitoring
 -> provider and regulatory packages (B) as answers arrive
 -> operational readiness gate (C) -> founder go/no-go
```
Two hard dependencies: **WP1 before WP6** (removing the "watch" hold removes an incidental brake on takeover withdrawals), and **WP4 before WP6** (releases need protected evidence).

## P0 No code
| Scope | Acceptance |
|---|---|
| Decisions in the schedule; copy packages and passphrase to two off-device places and prove one decrypt; authorised read-only counts; agree the interim no-resolve rule for AML cases; release-line authority; send questions (FAD-13) | each recorded in the register or backup register |

## A. Internal security

| WP | Scope | Prerequisites | Likely files | Dependencies | Risks | Decisions | Focused tests | Acceptance | Launch |
|---|---|---|---|---|---|---|---|---|---|
| 1 FG-34 | close unproven Login PIN enrolment; recovery route; audit and alert | counts | `routes/authPin.ts`, `lib/accountRecovery.ts`, admin recovery, app PIN flow, tests | none for E1 | older customers stranded | P3-D8 | refused for new device and without proof; full chain with real guards; existing PIN and recovery tests | no path creates a PIN and reaches payment on phone code alone | **blocker** |
| 2 FG-33 | bind within onboarding; refuse never-bound money routes; later fresh code for late first binding | WP1 | device middlewares, `routes/auth.ts`, app `lib/deviceKey.ts`, onboarding | real SMS for fresh code | blocked contributions near due dates | P3-D7, P3-D13 | never-bound refusal; bind-and-retry once; onboarding cannot finish unbound | no money route accepts an unbound account | **blocker** |
| 3 FG-35 | levels L1/L2, then L3 | WP2 | `routes/groups.ts`, `lib/transactionAuth.ts`, app group and invite screens | notification events | invite journey friction | P3-D9, P3-D10 | per-route refusals; invite end to end; frozen group suites | each state change needs its level | **blocker** for activation, leadership, leader departure |
| 4 Evidence | case events, atomic transitions, frozen originals, read log | none | migration, `routes/admin.ts`, `lib/fraud.ts`, `lib/sanctionsScreening.ts`, dashboard | migration protocol | breaking case screens | FAD-02, FAD-15, P3-D11 | overwrite refused; atomic failure; concurrency | original evidence cannot be changed | **blocker** |
| 5 Utility holds | cancel, release, retry, or stop creating holds | P3-D12 | `routes/utilities.ts`, release library, app | Transaction Engine analysis | losing a fraud brake | FAD-03 | exactly once; allowance restored | no hold without both routes | **blocker** |
| 6 Restrictions | restriction record, classes, deadlines, messages; implement FAD-01 | WP1, WP4, WP5 | `lib/rules.ts`, `lib/riskPolicy.ts`, `lib/payoutEngine.ts`, policy rows, app | Rule Engine analysis | under- or over-blocking | FAD-05, 06, 07, 09, P3-D1 | class and movement-path tests | every hold has all fields and a route | **blocker** |
| 7 Operations | queue, delivery proof, escalation, sweep, heartbeat | WP4 | `lib/opsAlerts.ts`, `lib/scheduler.ts`, migration, dashboard | delivery channel | false confidence | FAD-10, P3-D5, P3-D14 | failure and breach tests; real delivery drill | every critical event tracked to acknowledgement | **blocker** |
| 8 Fraud intake and review | fraud report, acknowledgement, restriction review, support neutrality, roles | WP6, WP7 | `routes/support.ts`, `lib/supportIntelligence.ts`, app | VFD notice path | promises beyond cover | P3-D4, FAD-09, 11, 12, 16 | lifecycle tests | published times match real cover | **blocker** |
| 9 Monitoring | inbound and internal, coverage, justified rules, scoring separation | WP4, WP7 | `lib/fraud.ts`, `lib/signals.ts`, scheduler | VFD data | queue overload for one person | FAD-04, 08, P2-D4 | coverage equals transactions | every movement type assessed | required before money |

## B. Provider and regulatory

| WP | Scope | Prerequisites | Components | Risks | Decisions | Tests / evidence | Acceptance | Launch |
|---|---|---|---|---|---|---|---|---|
| B1 VFD allocation | written responsibility, notices, freezes | FAD-13 | provider layer | assumed coverage | FAD-13 | signed document | all matrix rows assigned | **blocker** |
| B2 Counsel | classification and the twelve questions | FAD-13 | documents | design rework | FAD-13 | written advice | key question answered | **blocker** |
| B3 Sanctions | real list, screening points, freeze, report, lookback, contingency | B1, B2, provider, WP4, WP6, WP7 | screening, webhooks, payouts, admin | statutory breach | P3-D2, P3-D3 | rehearsal with test lists including register failure | all movements covered | **blocker** |
| B4 Instant payments | first-day in and out limits, opt-out, own limits, inflow monitoring | B1, B2, WP2 | rules, device, webhooks, app | blocking lawful credits | P2-D2, P3-D6, P3-D13 | device tests | circular items met or formally answered | **blocker** |
| B5 BVN watch-list and large transactions | allocate screen, monitor, report, retain | B1, B2 | per answer | unowned duty | after answers | proof of filing path | owner named for each | blocker if allocated to us |
| B6 Localisation | in-country production plan: database, auth, storage, backups, replicas, logs, DR, support access, messaging vendors | B1, B2 | infrastructure, vendors, migration baseline | no suitable host; cost | P2-D1 | data-flow map, restore test in country | no real payment data held contrary to the rule | **blocker** (1 January 2027 or launch) |

## C. Operational readiness (gate)
Named owners; critical alert cover (second authorised person or written external arrangement); independent review where required; out-of-hours fraud and incident response; breach procedure; off-device backup custody; hosted backup and tested restoration; transaction protection (existing open blockers); staff and support rules. **No real money until this gate passes.**
