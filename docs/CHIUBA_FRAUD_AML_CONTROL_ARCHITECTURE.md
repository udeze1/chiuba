# CHiUBA: Fraud and AML/CFT/CPF Control Architecture, version 2 (PROPOSED)

3 December 2026. **Design only. Nothing here is implemented, tested, operationally verified, approved or compliant.** Version 1 of this document and the first review are preserved unchanged in delta 6 and delta 7; this version replaces version 1 as the current proposal.

Companion designs: authentication and device; group authorisation; evidence and case protection; restriction and release; operational alerting; counsel and VFD questions; implementation roadmap; founder decision schedule.

## 1. Principles
Build on the existing ledger, Transaction Engine, Rule Engine, Group Savings and notification platform (frozen: impact analysis before any touch). One case evidence model, one restriction record, one operations queue. Signals suggest; recorded decisions act; money records are never edited. A phone code alone proves possession of a number, not ownership. Protect money without needless obstruction. Where two people are required, the activity stays closed. Any AI only reads and explains.

## 2. Status ladder
Proposed → Implemented → Tested → Operationally verified. **Every control below is Proposed.** Existing parts it reuses may be implemented or tested; that does not move the control.

## 3. Flow
```
credential and device assurance -> authorisation by consequence
events -> detection -> case + append-only evidence -> decision (authority class)
 -> restriction record -> Rule Engine and every movement path -> truthful customer view + review
 -> reporting with clocks and proof
operations queue, alerts and coverage checks watch every step
```

## 4. Controls

| ID | Control | Exists today (reused) | Proposed addition |
|---|---|---|---|
| CTL-01 | Identity and onboarding assurance | identity claims, liveness step (mock provider) | live provider, age check, bind within onboarding |
| CTL-02 | Device trust | binding, signatures, replacement cap | no never-bound money movement; first-day limits per circular |
| CTL-03 | Pre-payment gate | rules, limits, per-payment authorisation | opt-out, own limits, screening state |
| CTL-04 | Money monitoring | outgoing rules | inbound and internal, coverage, justified rules |
| CTL-05 | Group signals | cross-account signals | advisory leads only |
| CTL-06 | Sanctions and PEP screening | gateway (mock) | real list, pre-movement screening |
| CTL-07 | Fraud report and complaint intake | support tickets | fraud category, acknowledgement, counterparty notice |
| CTL-08 | BVN watch-list handling | none | per VFD |
| CTL-09 | Case and evidence store | AML tables, audit reliability | append-only case events |
| CTL-10 | Restriction record | risk states, payout holds, account freeze | one record per hold |
| CTL-11 | Hold, release, cancel | withdrawal release | all holdable types, deadlines |
| CTL-12 | Sanctions freeze procedure | sanctions hold, account freeze | classes S and F, contingency, lookback |
| CTL-13 | Regulatory reporting | STR drafts | clocks, approval, proof, nil returns |
| CTL-14 | Operations queue and alerts | job-failure paging | durable queue, acknowledgement, escalation |
| CTL-15 | Customer communication and review | notification platform | truthful states, review route |
| CTL-16 | Access, authority, read audit | permissions, admin MFA, append-only actions | read log, neutral support marker |
| CTL-17 | Compliance separated from scores | none | no Trust effect (approval needed) |
| CTL-18 | Control health | reconciliation, scheduler records | coverage and read-failure monitoring |
| CTL-19 | Programme governance and testing | this documentation | owner, risk assessment, threshold register |
| CTL-20 | VFD and provider interface | provider abstraction | written allocation, acknowledged notices |
| CTL-21 | Data protection, location, retention | RLS, hashing | in-country production plan, retention, breach procedure |
| CTL-22 | Credential enrolment and recovery assurance | recovery cases, two PINs | close unproven enrolment; evidence-based recovery |
| CTL-23 | Consequence-based group authorisation | business rules, leader checks | levels L1 to L3 |

CTL-12 supplies sanctions facts; CTL-13 owns every report clock. CTL-07 reuses support tickets; CTL-14 reuses the notification platform.

## 5. Finding coverage, FG-01 to FG-35

Owner on every row: the founder, **nominally** (FAD-10 pending). No finding is resolved.

### 5.1 Risk, detection, evidence, authority, action
| FG | Controls | Risk | Detection | Evidence | Decision authority | Permitted action |
|---|---|---|---|---|---|---|
| 01 | CTL-10 | Lawful customers held on watch | rule read | rule log, restriction record | system rule, founder | watch monitors only |
| 02 | CTL-04 | False round-trip cases | rule proves return | rule version, inputs | system | lead only |
| 03 | CTL-09 | Evidence overwritten | write guard | case events | founder | resolve by new event |
| 04 | CTL-09, CTL-16 | Records altered | triggers | append-only | nobody edits | refuse |
| 05 | CTL-10, CTL-11 | One signal blocks everything | rule engine | scope and reason | system narrow, founder wider | proportionate class |
| 06 | CTL-10, CTL-11 | No way back | ageing | release event | founder or authority | release, cancel |
| 07 | CTL-18, CTL-03 | Silent pass on errors | read-failure counter | failure record | system | per table |
| 08 | CTL-18, CTL-04 | Missed monitoring | coverage run | coverage record | system | backfill |
| 09 | CTL-09 | Duplicate or mislinked cases | unique keys | links | system | reject duplicate |
| 10 | CTL-15 | False promises, tipping off | template review | template version | founder | neutral wording |
| 11 | CTL-14 | Unattended cases | queue ageing | delivery log | founder | alert, escalate |
| 12 | CTL-06, CTL-18 | Rescreen gaps | coverage | run record | system | complete ordered runs |
| 13 | CTL-19, CTL-04 | Unsupported thresholds | threshold register | source per rule | founder | change with test |
| 14 | CTL-13 | Reports not filed | report clock | filing proof or reason | founder or VFD | file, dismiss with reason |
| 15 | CTL-16 | Unaccountable access | read log | access records | founder | least privilege |
| 16 | CTL-19, CTL-14 | No owner or programme | governance review | assessment, appointment | founder if accepted | assign |
| 17 | CTL-19, CTL-20 | CBN standard reach unknown | legal question | advice, VFD plan | n/a | gap plan |
| 18 | CTL-06 | No real sanctions or PEP screening | provider | list version, result | system, founder | class S or F |
| 19 | CTL-19 | Untested controls | inventory | results | founder | tests first |
| 20 | CTL-04, CTL-05 | Unused inputs | purpose list | input record | founder | use or drop |
| 21 | CTL-17 | Compliance events reward Trust | signal audit | history | founder | no effect either way |
| 22 | CTL-15, CTL-07 | Published rights unmet | ageing | case timeline | founder | real review route |
| 23 | CTL-16, CTL-15 | Support or customer learns of flags | read log | views | founder | neutral marker |
| 24 | CTL-10, CTL-09 | Restrictions without cases | consistency check | trace | founder | trace then decide |
| 25 | CTL-11 | Held utility payment stuck | held ageing | release or cancel event | founder, customer cancel | cancel, release, retry |
| 26 | CTL-02 | New accounts uncapped day one | activation record | window | system rule | limit in and out |
| 27 | CTL-03, CTL-02, CTL-04 | No opt-out, own limits, inflow monitoring | settings, monitoring | change events | customer with MFA; system | opt-out, limits, leads |
| 28 | CTL-12, CTL-06, CTL-13 | Sanctions breach | screening, circulars | freeze and report record | system then authority | freeze, report, lookback |
| 29 | CTL-08 | BVN watch-list unmet | VFD notice | timed lead | per VFD | 24h check |
| 30 | CTL-13 | Large transaction unreported | amount detection | proof | founder or VFD | report |
| 31 | CTL-21 | False DPO statement | document check | corrected text | founder | state fact |
| 32 | CTL-07, CTL-14 | No fraud-report route | intake | acknowledgement | founder, VFD | acknowledge, notify |
| 33 | CTL-02 | Never-bound account moves group money | binding state | activation record | system | refuse until bound |
| 34 | CTL-22 | Takeover via first Login PIN enrolment | attempt audit | recovery case | system, founder review | disable or require proof and review |
| 35 | CTL-23 | Session alone commits group obligations | route audit | authorisation record | customer factors | L1 to L3 |

### 5.2 Impact, failure, resolution, dependency
| FG | Customer impact | Failure behaviour | Review and resolution | External dependency |
|---|---|---|---|---|
| 01 | access restored | never block on watch | review request | policy rows |
| 02 | fewer holds | no escalation | triage | none |
| 03 | none | refuse resolve | reopen event | none |
| 04 | none | block write | correction event | none |
| 05 | less obstruction | narrow only | 72h, capped | counsel |
| 06 | access restored | escalate | class table | counsel |
| 07 | polite refusal | restriction section 5 | replay | none |
| 08 | none | replay | gap item | none |
| 09 | no double action | stable answer | merge event | none |
| 10 | truthful | send neutral text | counsel | counsel |
| 11 | delay | queue stays, controls stay | daily summary | delivery channel, cover |
| 12 | none | alert | rerun | provider |
| 13 | fewer wrong holds | no escalation | yearly | counsel |
| 14 | none | alternate channel | queue | VFD, NFIU, counsel |
| 15 | privacy | deny | periodic | second person |
| 16 | slower help | none | periodic | counsel |
| 17 | none | n/a | answer | counsel, VFD |
| 18 | delay on matches | refuse unscreened | potential-match route | provider |
| 19 | fewer regressions | block release | per package | release line |
| 20 | none | ignore | periodic | VFD data |
| 21 | fairness | none | none | none (frozen Trust) |
| 22 | redress | record miss | review request | counsel |
| 23 | less detail | hide | n/a | counsel |
| 24 | possible wrong lock | no auto release of matches | decision event | hosted read |
| 25 | allowance restored | cancel at deadline | customer route | none (frozen engine) |
| 26 | day-one limit | refuse if unreadable | expires | VFD inflow, counsel |
| 27 | more control | refuse if unreadable | customer re-enables | VFD, counsel |
| 28 | lawful freeze | contingency 7.1 | authority only | provider, counsel, VFD, cover |
| 29 | brief check | chase VFD | owner contact | VFD |
| 30 | none | keep clock | record | counsel, VFD |
| 31 | accurate contact | n/a | n/a | counsel |
| 32 | faster help | honest hours | 24h | VFD, cover |
| 33 | one extra step | refuse | bind and retry | SMS for fresh code |
| 34 | older users may wait | closed | recovery case | identity provider for strong check |
| 35 | more prompts on big actions | refuse | per action | none (frozen Group Savings) |

### 5.3 Priority, verification tests, status
| FG | Priority | Required verification | Status |
|---|---|---|---|
| 01 | P3 | watch never blocks | FOUNDER DECISION REQUIRED (build); DESIGN COMPLETE |
| 02 | P5 | returned-money cases | FOUNDER DECISION REQUIRED |
| 03 | P2 | overwrite refused | DESIGN COMPLETE |
| 04 | P2 | update/delete refused | DESIGN COMPLETE |
| 05 | P3 | scope tests | DESIGN COMPLETE |
| 06 | P3 | release paths | DESIGN COMPLETE |
| 07 | P3 | injected failures | DESIGN COMPLETE |
| 08 | P4 | coverage equals transactions | DESIGN COMPLETE |
| 09 | P2 | concurrency | DESIGN COMPLETE |
| 10 | P3 | template checks | EXTERNAL DEPENDENCY REQUIRED |
| 11 | P4 | real delivery drill | DESIGN COMPLETE; DESIGN GAP (cover) |
| 12 | P6 | all customers covered | EXTERNAL DEPENDENCY REQUIRED |
| 13 | P5 | rule versioning | FOUNDER DECISION REQUIRED |
| 14 | P6 | lifecycle | BLOCKED |
| 15 | P4 | permission and read log | DESIGN GAP (independence) |
| 16 | P0 decision | n/a | FOUNDER DECISION REQUIRED |
| 17 | P0 question | n/a | EXTERNAL DEPENDENCY REQUIRED |
| 18 | P6 | test list rehearsal | BLOCKED |
| 19 | P0 | the tests themselves | FOUNDER DECISION REQUIRED |
| 20 | P7 | input purpose | DEFERRED (recommended) |
| 21 | P7 | no signal on resolve | FOUNDER DECISION REQUIRED |
| 22 | P4 | review lifecycle | DESIGN GAP (independent review) |
| 23 | P3 | support view | DESIGN COMPLETE |
| 24 | P5 | consistency check | NOT VERIFIED (cause) |
| 25 | P3 | exactly-once release/cancel | DESIGN COMPLETE |
| 26 | P6 | first activation cases | EXTERNAL DEPENDENCY REQUIRED |
| 27 | P6 | all movement types | EXTERNAL DEPENDENCY REQUIRED |
| 28 | P6 | rehearsal incl. register failure | BLOCKED |
| 29 | P6 | notice handling | EXTERNAL DEPENDENCY REQUIRED |
| 30 | P6 | threshold detection | EXTERNAL DEPENDENCY REQUIRED |
| 31 | P0 | n/a | FOUNDER DECISION REQUIRED |
| 32 | P4 | intake and acknowledgement | BLOCKED (cover) |
| 33 | P1 | never-bound refusals | DESIGN COMPLETE; FOUNDER DECISION REQUIRED |
| 34 | P1 | full-chain refusal with real guards | DESIGN COMPLETE; FOUNDER DECISION REQUIRED |
| 35 | P1b | per-route refusals | DESIGN COMPLETE; FOUNDER DECISION REQUIRED |

Priorities follow the roadmap packages: P0 decisions; P1 authentication and device; P1b group authorisation; P2 evidence; P3 holds; P4 alerting and ownership; P5 monitoring; P6 provider and regulatory; P7 later.

## 6. Authority classes
A0 automatic record or alert. A1 automatic narrow, time-limited protection. A2 founder decision with written reason. A3 external authority only. Details in the restriction design.

## 7. Failure behaviour
Per control: legal checks and device or credential checks fail closed; advisory scoring does not block ordinary use; alert failure never weakens protection; outages refuse rather than queue; unknown provider outcomes are never retried blind. Full table: restriction design section 5.

## 8. Evidence
Append-only, corrections as new records, actor and server time, rule version, controlled and logged reads, retention at least five years provisionally, failed writes reported as failed.

## 9. Not included
Second ledger or rules engine, new scores, machine-learning detection, automated filing or closure, any invented team.
