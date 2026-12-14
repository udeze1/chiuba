# CHiUBA: Fraud and AML Phase 3 Priority and Readiness Report

3 December 2026. **Phase 3 remains OPEN.** No finding is closed. Chiuba is not declared TestFlight-ready or production-ready. Code work is in `C:\Users\DELL\chiuba-integration` (uncommitted); documents in `C:\Users\DELL\chiuba\docs`.

Status words: **Documented → Designed → Implemented → Tested** (isolated, simulated parts stated) **→ Operationally verified** (real device, database or provider). Nothing here is operationally verified.

## 1. Executive summary

- WP1 (FG-34) and WP2 (FG-33) are **implemented and tested** in the integration worktree. WP3 (FAD-02) is **partly implemented and tested**; the database protection is a **proposal awaiting your approval**.
- Two further takeover routes were found and closed: onboarding's set-PIN route could create a first PIN for an older account, and **FG-36**: a second phone-code sign-in on the same new phone allowed a Login PIN reset by code alone, for any account.
- Nothing is committed, applied to any database, deployed or run on a phone. The app in the main tree (`C:\Users\DELL\chiuba\src`) does **not** have the two screen changes; against the new server it could not finish onboarding.

## 2. The three priority fixes

| Package | Documented | Designed | Implemented | Tested | Operationally verified | Remaining |
|---|---|---|---|---|---|---|
| WP1 FG-34 (and FG-36) | yes | yes | yes | yes, with real device guards and signatures over an in-memory database | **no** | affected-account counts; confirm the trusted-device rule; device run; rehearse one recovery |
| WP2 FG-33 | yes | yes | yes (server and integration app) | yes, isolated | **no** | main-tree app; real SMS; device run; roll-out |
| WP3 FAD-02 | yes | yes | application layer only | yes, isolated; migration tested in an in-memory PostgreSQL engine | **no** | approve and install migration; then switch routes to the database function |

### 2.1 WP1: what now happens
| Situation | Behaviour |
|---|---|
| Older account marked as having a PIN, no server record: enrolment | refused; recovery case opened; PIN created only after approval, on the approved phone, once |
| Same account through onboarding set-PIN | refused (`RECOVERY_REQUIRED`) |
| Forgotten-PIN reset on a phone where this customer's Login PIN has never been proven | recovery review, however old the binding |
| Forgotten-PIN reset on the customer's own proven phone | unchanged: fresh code is enough |
| Reliance on the "watch" hold | none |

**Rule I applied that you should confirm:** a phone is "trusted" for a code-confirmed reset only if this customer's Login PIN has been proven on it. It only tightens the earlier rule. You can change it (decision C4).

**Rollout and recovery:** genuine older customers now need a review; with one operator that is a queue. A review rests on what you can check, and identity and liveness providers are mocks: it is not independent verification. In a new production database there should be no such older accounts. **Affected accounts: not counted** (needs your authority for read-only counts).

### 2.2 WP2: what now happens
| Situation | Behaviour |
|---|---|
| Never-bound or removed device on any guarded route (money, contributions, PIN and phone-change routes) | refused `DEVICE_NOT_VERIFIED` |
| Onboarding set-PIN on an unbound phone | refused; the app binds first and shows a retry message |
| Late first binding (finished account, never had a device) | needs a phone code accepted on this session in the last 10 minutes; the app sends the customer through code sign-in |
| New sign-up | binds with its session as before |
| Contribution on a replaced device | still allowed (your approval) |
| First-day cap on first activation | **unchanged** (your decision C1) |

**Device trust is not ownership:** a code shows control of a number; money still needs the Login PIN and, for payments, the Transaction PIN approval.
**SMS dependency:** a late binding or new phone needs a real code. Real delivery is not verified; without it those customers cannot pay or contribute.
**Contribution risk:** a never-bound member must sign in with a code before contributing. Do this well before due dates; missed-contribution rules were not changed.
**Emergency Fund:** per your statement it is outside the launch model. No launch assumption is built on it. The code still contains it (including the 3% skim); not changed here.

### 2.3 WP3: what now happens
| Requirement | State |
|---|---|
| Original evidence preserved on resolution | implemented in routes: decisions are appended, nothing replaced |
| No silent reopening or overwriting | implemented: decided cases refused; changes apply only to the status you saw |
| Concurrent report decisions | implemented for report review and submission |
| Case views audited | implemented for AML case list and report list and detail (identifiers only). Fraud-flag views not yet. A failed view record is kept in the audit fallback; the view is not refused (decision P3-D11) |
| Add-only history, atomic status and history, protection against any writer | **proposal**: `supabase/proposed/20261204100000_aml_case_evidence.sql` and its rollback. Not applied anywhere |
| Permissions and accountability | `manage_aml_cases` for cases, `review_str` for reports, actor recorded. Unchanged |
| Solo founder | one person opens, decides and reviews. No second reviewer exists or is implied |

**Until the migration is installed**, anyone with database service access can still alter evidence, and status change and audit are not one transaction.

**Exact proposal needing separate approval:** (1) fresh verified encrypted backup; (2) read-only check of existing triggers and rows on Chiuba-dev; (3) apply the migration to a local disposable database; (4) apply to Chiuba-dev, record history, verify catalog and refusals; (5) then change the routes to call `aml_case_transition`. The rollback refuses to discard recorded decisions. Reports and fraud flags need a second proposal.

## 3. Findings matrix, FG-01 to FG-36

Fields 1-5 in 3.1; 6-7 and the three gates in 3.2; next action, closure evidence and class in 3.3. Blocker columns for TestFlight are **proposals**: you have not set TestFlight criteria. TestFlight is assumed to use test users and no real money.

### 3.1 Risk and current state
| FG | Finding | Affected process or risk | Evidence and status | Existing control |
|---|---|---|---|---|
| 01 | "Watch" holds ordinary customers | withdrawals, utilities | code and dev data | none that corrects it |
| 02 | Round-trip rule never checks money returned | false cases | code | none |
| 03 | Resolving a case destroyed evidence | AML cases | fixed in routes; tested | now appends |
| 04 | Weak record protection | cases, flags, reports | code; dev triggers partial | no-delete on cases |
| 05 | One signal blocks nine actions | all payments | code | none |
| 06 | No release or recovery path | restricted customers | code | withdrawal release only |
| 07 | Checks fail open silently | risk, policy reads | code | device and PIN gates fail closed |
| 08 | Detection misses events | monitoring | code, dev counts | signals |
| 09 | Duplicate or mislinked cases | cases, reports | code | state checks and conditional updates added for decisions |
| 10 | Messages promise missing steps; tipping off | notifications | code | templates |
| 11 | Nobody is alerted | cases, holds | code | job-failure paging (event only) |
| 12 | Rescreen coverage incomplete | screening | code, dev | batch job |
| 13 | Unsupported thresholds, N50,000 claimed as CBN | fraud rules | code, law search | none |
| 14 | Report lifecycle incomplete; names CBN | STR | code | drafts; conditional transitions added |
| 15 | Access, audit, roles | staff | code | permissions, MFA; case and report views now audited |
| 16 | No programme or accountable owner | all | documents | founder acts |
| 17 | Automated AML standards applicability | monitoring, audit | official text read | partial capabilities |
| 18 | No live sanctions, PEP, adverse media | onboarding, payments | code | mock gateway |
| 19 | Core logic untested | detection, release, reports | test inventory | many isolated tests |
| 20 | Unused inputs | scoring | code | annotations |
| 21 | AML outcomes raise Trust | scoring | code | none |
| 22 | Published review and complaint promises unmet | customers | documents, code | support tickets |
| 23 | Support sees sanctions and flag type | staff views | code | permissions |
| 24 | Restrictions without cases | restricted users | dev data | append-only checks |
| 25 | Held utility payment has no way out | airtime, data, bills | code | none |
| 26 | New accounts lack first-day in and out limits | new users | circular, code | replacement cap only |
| 27 | No opt-out, own limits, inflow monitoring | payments | circular, code search | tier limits |
| 28 | No sanctions freeze, report, lookback | all money | regulations, code | account freeze, sanctions hold |
| 29 | BVN temporary watch-list | fraud | circular | none |
| 30 | Large-transaction report | reporting | MLPPA s.11 | none |
| 31 | DPO statement conflicts with records | privacy | documents | none |
| 32 | No fraud-report channel | victims | search | support tickets |
| 33 | Never-bound pass-through | group money, PIN routes | IMPLEMENTED; isolated tests | guards now refuse; onboarding binds; late binding needs fresh code |
| 34 | PIN enrolment without proof (older accounts) | takeover | IMPLEMENTED (enrol and onboarding routes); isolated tests | recovery review required |
| 35 | Group actions need only a session | group obligations | code | business rules |
| 36 | Second code made a new phone "trusted" for PIN reset | takeover of ANY account | found and IMPLEMENTED today; isolated tests | reset needs a PIN proven on that device, else review |

### 3.2 Remaining work, dependencies and gates
| FG | Missing control or correction | Internal now? | External need | Blocks architecture hardening? | Blocks TestFlight? | Blocks real money? |
|---|---|---|---|---|---|---|
| 01 | implement FAD-01 with restriction rules | yes | no | yes | yes | yes |
| 02 | correct or lead only | yes | no | no | no | yes |
| 03 | install database protection | yes | no | yes | yes | yes |
| 04 | database immutability; flags and reports history | yes | no | yes | yes | yes |
| 05 | proportionate scope, deadlines | yes | counsel on wider holds | yes | yes | yes |
| 06 | release rules | yes | counsel | yes | yes | yes |
| 07 | per-control behaviour, counters | yes | no | yes | yes | yes |
| 08 | coverage record and retry | yes | no | yes | no | yes |
| 09 | unique keys on creation | yes | no | no | no | yes |
| 10 | truthful wording | partly | counsel | no | yes | yes |
| 11 | queue, delivery proof | yes (chain) | cover | yes | yes | yes |
| 12 | complete ordered runs | yes | provider list | no | no | yes |
| 13 | remove claim; register sources | yes | counsel for any threshold | no | no | yes |
| 14 | clock, proof, recipient, channel | partly | VFD, counsel, NFIU | no | no | yes |
| 15 | role split, flag views, read review | yes | second person for independence | yes | yes | yes |
| 16 | accept ownership; programme | partly | counsel, VFD | no | no | yes |
| 17 | answer and gap plan | no | counsel, VFD | no | no | yes |
| 18 | real provider and process | design only | provider, VFD, counsel | no | no, with test users and no real money | yes |
| 19 | tests per control | yes | no | yes | yes | yes |
| 20 | use or drop | yes | VFD data | no | no | no |
| 21 | remove effect (frozen) | yes | no | no | no | yes |
| 22 | review route or amend terms | partly | counsel; independent reviewer | no | yes | yes |
| 23 | neutral marker | yes | counsel | no | before support staff | yes |
| 24 | trace cause | yes with authority | no | no | no | yes |
| 25 | cancel and release, or no hold | yes | no | yes | yes | yes |
| 26 | new-account limits, inflows | outflow yes | VFD for inflows, counsel | no | no, with test users and no real money | yes |
| 27 | build functions | yes (opt-out, limits) | VFD, counsel for reach | no | no | yes |
| 28 | procedure and coverage | coverage mapping yes | VFD, counsel, provider, cover | no | no, with test users and no real money | yes |
| 29 | per allocation | no | VFD | no | no | yes |
| 30 | detection, filer | detection yes | counsel, VFD | no | no | yes |
| 31 | state the fact and correct | yes | counsel for requirement | no | yes (published policy) | yes |
| 32 | intake and cover | intake yes | VFD, cover | no | yes (intake) | yes |
| 33 | device test; main app tree; real SMS | yes | SMS delivery | yes | yes | yes |
| 34 | account counts; device test; operator practice | counts need authority | no | yes | yes | yes |
| 35 | levels L1 to L3 | yes | no | yes | yes | yes |
| 36 | confirm rule; device test | yes | no | yes | yes | yes |

### 3.3 Next action and closure
| FG | Next exact action and owner | Evidence required to close | Classification |
|---|---|---|---|
| 01 | after FG-34 is device-verified; founder authority | watch never blocks, tested and run | DO NEXT |
| 02 | FAD-04; founder | returned-money tests | FOUNDER DECISION REQUIRED |
| 03 | approve migration 20261204100000; founder | migration installed and verified on a database | FOUNDER DECISION REQUIRED |
| 04 | same migration, then reports and flags | update and delete refused on target database | FOUNDER DECISION REQUIRED |
| 05 | restriction record; FAD-05 | scope tests | FOUNDER DECISION REQUIRED |
| 06 | FAD-06 | release paths tested | FOUNDER DECISION REQUIRED |
| 07 | FAD-07 | injected-failure tests | FOUNDER DECISION REQUIRED |
| 08 | monitoring package; engineer | coverage equals transactions | DO NEXT |
| 09 | migration proposal 2; engineer | concurrent creation refused | DO NEXT |
| 10 | draft wording; counsel | reviewed templates | EXTERNAL DEPENDENCY |
| 11 | operations package; founder, engineer | real delivery drill | DO NEXT |
| 12 | coverage fix; engineer | all customers covered per run | DO NOW |
| 13 | FAD-04 | no unsupported legal claim in output | FOUNDER DECISION REQUIRED |
| 14 | FAD-13 | filing proof path | EXTERNAL DEPENDENCY |
| 15 | FAD-11 | read log verified; roles assigned | OPERATIONAL CAPACITY GAP |
| 16 | FAD-10 | recorded acceptance and programme | FOUNDER DECISION REQUIRED |
| 17 | FAD-13 | written position | EXTERNAL DEPENDENCY |
| 18 | choose provider path; founder | rehearsal with live-grade list | EXTERNAL DEPENDENCY |
| 19 | add with each package; engineer | tests exist and run | DO NOW |
| 20 | revisit with monitoring; trigger: monitoring design | purpose list | DEFERRED WITH REASON |
| 21 | FAD-08 | no signal on clear or resolve | FOUNDER DECISION REQUIRED |
| 22 | FAD-09 | route working within published times | OPERATIONAL CAPACITY GAP |
| 23 | FAD-12 | view test | FOUNDER DECISION REQUIRED |
| 24 | FAD-14: read-only trace | cause explained, state corrected | FOUNDER DECISION REQUIRED |
| 25 | FAD-03 and interim choice | exactly-once release and cancel | FOUNDER DECISION REQUIRED |
| 26 | C1; VFD | limit tests and device test | FOUNDER DECISION REQUIRED |
| 27 | plan after restrictions; engineer | tests and VFD allocation | DO NEXT |
| 28 | map freeze coverage; engineer | rehearsal, all movements | EXTERNAL DEPENDENCY |
| 29 | FAD-13 | allocation and handling proof | EXTERNAL DEPENDENCY |
| 30 | FAD-13 | filing owner and proof | EXTERNAL DEPENDENCY |
| 31 | P2-D3; founder | policy matches fact | FOUNDER DECISION REQUIRED |
| 32 | P3-D4 | acknowledged test report | OPERATIONAL CAPACITY GAP |
| 33 | release assembly then device test; founder, engineer | device run of onboarding, late binding, contribution | DO NEXT |
| 34 | authorise counts; founder | counts, device run, one rehearsed recovery | FOUNDER DECISION REQUIRED |
| 35 | P3-D9 | per-route refusals | FOUNDER DECISION REQUIRED |
| 36 | confirm C4; founder | device run of both reset paths | FOUNDER DECISION REQUIRED |

### 3.4 Count

| Classification | Number | Findings |
|---|---|---|
| DO NEXT | 6 | 01, 08, 09, 11, 27, 33 |
| FOUNDER DECISION REQUIRED | 17 | 02, 03, 04, 05, 06, 07, 13, 16, 21, 23, 24, 25, 26, 31, 34, 35, 36 |
| EXTERNAL DEPENDENCY | 7 | 10, 14, 17, 18, 28, 29, 30 |
| DO NOW | 2 | 12, 19 |
| OPERATIONAL CAPACITY GAP | 3 | 15, 22, 32 |
| DEFERRED WITH REASON | 1 | 20 |
| CLOSED — VERIFIED | 0 | none |

## 4. Internal work that needs no VFD or legal answer
Evidence migration and route switch; reports and flags history; utility hold cancel and release; restriction record and FAD-01; group authorisation levels; operations queue and real delivery proof; failure behaviour and counters; inbound and internal monitoring and coverage; rescreen coverage fix; fraud-report intake; neutral support view; tests; main-tree app changes; freeze-coverage mapping across money movements; opt-out and customer limits.

## 5. External dependencies and questions
Full drafts: `CHIUBA_FRAUD_AML_COUNSEL_AND_VFD_QUESTIONS.md`. **Not sent (FAD-13 pending).** No VFD silence is treated as acceptance.

| Topic | Question outstanding | Who |
|---|---|---|
| Classification and registration | Is Chiuba a financial institution or under CBN purview; registration and NFIU duties? | counsel |
| Sanctions | Direct duties, split with VFD, possible matches, disclosure | counsel, VFD, list provider |
| Reporting | Who files suspicion and large-transaction reports; when clocks start | counsel, VFD |
| Instant payments | Reach to Chiuba; inflow limits on new accounts; monitoring | VFD, counsel |
| BVN watch-list | Who maintains and contacts | VFD |
| Data location and retention | Whether and what must be in Nigeria; retention periods | counsel, VFD |
| Capabilities and contract | What VFD actually does, with evidence | VFD |
| Compliance cover | Mandatory officer and independence | counsel |

## 6. Infrastructure and architecture dependencies
Release line (backend baseline uncommitted; main and integration trees differ; RL-1..11 not executed) is the largest: the fixes cannot reach a device build cleanly until it is settled. Also: evidence migration and migration protocol; hosted backup and restoration; transaction protection; off-device copies and passphrase custody; real SMS; production hosting and data location; alert delivery; Emergency Fund still in code against the launch model.

## 7. Eventual TestFlight blockers (proposed; criteria not yet set by you)
Release baseline assembled with both app and server changes (FG-33); device verification of FG-33, 34, 36; FG-03 and FG-04 database protection; FG-01 and FG-25 (testers' money held without a route); FG-05, 06, 07, 11; FG-35; FG-19 tests for what ships; truthful published statements (FG-22, 31) and a fraud-report intake (FG-32); backup and restore evidence for the environment testers use. External items do not block TestFlight **if** testers use test data and no real money.

## 8. Real-money production launch blockers
Everything in section 7, plus FG-02, 09, 10, 12-18, 21 (decision), 23, 24, 26-30; the localisation rule (1 January 2027 or launch); VFD allocation; counsel position; sanctions screening, freezing and reporting; operational cover; the existing Stage 1 blockers (hosted backup and restoration, provider-backed transaction protection).

## 9. Founder decisions still required
The authoritative record is the register; the detailed list is `CHIUBA_FRAUD_AML_FOUNDER_DECISION_SCHEDULE.md`.
Immediate: approve or refuse the evidence migration; confirm the trusted-device rule (C4); authorise read-only account counts; release-line authority; C1, C2, C3; FAD-03 and the interim utility choice; FAD-05, 06, 07; P3-D9 (group levels). Also pending: FAD-04, 08-16, P2 and P3 items. FAD-01 approved, **not implemented**.

## 10. Operational capacity gaps
One operator: no independent review of cases or recoveries; two-approval lost-number recovery cannot run; no out-of-hours cover for fraud reports, sanctions or breach clocks; alert delivery to a real device unproven. Software does not fill these.

## 11. Tests and results (all isolated; no hosted database, provider or device)

| Run | Result |
|---|---|
| New: takeover chain with real device guards and signatures; AML routes; evidence migration (PGlite) | 31 of 31 passed |
| Same route tests against the pre-change code | 13 of 15 failed as expected; restored byte for byte. One of those 13 (removed device) failed for a test-harness reason, not an old defect |
| `tests/auth` full folder after the change | 672 passed, 10 failed in two files, all asserting the old behaviour. After updating them: those two files 166 of 166 (includes 4 new tests) |
| `tests/security` and `tests/guard` | 1,053 passed, 1 failed, 17 to-do |
| `tests/groupSavings` | 537 of 537 |
| 19 other files touching the changed routes or guards | 444 passed, 1 failed |
| Backend type check | clean |
| App type check | no errors under `src/`; 255 errors elsewhere (backend scripts, docs, dashboard, website pulled in by the root configuration) |

**Two failures not caused by this work:** a release-exclusion test objects to `20261126130000_frozen_debit_role_seed.sql`, committed in the integration branch on 30 November; a switch-register test reports `CONSENT_WITHDRAWAL_ENABLED` from an uncommitted KYC file. Both need attention in release assembly; neither was edited.
**Not run:** the remaining isolated files in other folders; all live-database tests (their helpers may now need to bind a device first); any device or provider test.

## 12. Changes made

| File (in `chiuba-integration`) | Change |
|---|---|
| `backend/src/routes/authPin.ts:70` onward | enrolment only through approved recovery |
| `backend/src/routes/auth.ts:543`, `:1461` | set-PIN needs a bound device and refuses older no-record accounts; late first binding needs a fresh code |
| `backend/src/lib/accountRecovery.ts:20`, `:32` | trusted only if the Login PIN was proven on the device |
| `backend/src/middleware/requireBoundDevice.ts`, `requireDeviceSignature.ts` | never-bound pass-through removed |
| `backend/src/routes/admin.ts:2481`-`:2600` and report routes | append-only decisions, state checks, view audit |
| `src/screens/onboarding/CreatePinScreen.tsx`, `EnterPinScreen.tsx` | bind before set-PIN; handle late binding |
| `supabase/proposed/20261204100000_aml_case_evidence.sql`, `.down.sql` | new, **unapplied** |
| `backend/tests/security/pin-takeover-chain`, `aml-case-routes`, `aml-case-evidence-migration` `.isolated.test.ts` | new |
| `backend/tests/auth/pin-routes`, `onboarding-state` `.isolated.test.ts`; `tests/isolation-manifest.json` | updated |

Originals of every edited file: `C:\Users\DELL\chiuba-preservation\2026-12-03_priority-fixes_delta9-prechange\`. In `chiuba\docs`: register appended; this report; a pointer in the Phase 3 report.

## 13. Not performed, and why
Account counts (hosted query not authorised); applying the migration (separate approval); main-tree app change and release assembly (release line); Git operations; device, SMS, provider tests (not available or authorised); FAD-01, utility holds, group levels, restrictions (outside the three packages); Emergency Fund removal from code (frozen Group Savings, not authorised); external contact.

## 14. Next work packages, in strict order
1. **Release-line decision for these fixes**, including the two app screens in the app you will actually build, and the two pre-existing test failures.
2. Account counts, then confirm C4; device run of onboarding, sign-in, late binding, recovery, contribution.
3. Approve and install the evidence migration; switch routes.
4. Group authorisation (FG-35).
5. Utility holds (FG-25).
6. Restriction record and FAD-01.
7. Operations queue and delivery proof; fraud intake.
8. Monitoring and coverage.
In parallel: FAD-13 and provider answers; off-device backup.
