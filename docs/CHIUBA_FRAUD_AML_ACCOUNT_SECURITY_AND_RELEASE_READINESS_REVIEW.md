# CHiUBA: Account Security, Recovery, Fraud and AML and Release Readiness Review

3 December 2026. **Inspection, focused local tests and plans only. Nothing is implemented, integrated, committed, applied or deployed by this assignment.** Proposed corrections were applied temporarily to test them and the worktree was restored byte for byte (hash checked). Phase 3 remains **OPEN**. Baseline: `chiuba-integration` (ebb2a78 plus uncommitted work, including the unreleased fixes of earlier today). All tests simulate the database; no device, SMS, provider or live database.

## 1. Executive summary

| Area | Position |
|---|---|
| Account takeover | **Still possible** for someone holding the customer's own phone who receives the code: both PINs reset, a contribution passed, and a N150,000 withdrawal was **authorised** at the payment gate (reproduced). Also through the recovery queue (FG-38) |
| Proposed trusted-phone rule plus 24-hour limit | **Not sufficient on its own** (section 6) |
| FG-33 late binding | Password sign-in gap reproduced; one-line correction prepared and tested; unapplied |
| FAD-02 database | Complete two-step migration prepared and tested (19 of 19). Ready for a rehearsal approval, not yet for applying |
| Eight test failures | All reproduced; corrections prepared and verified (61 of 61 in those files); unapplied |
| Release | File manifest complete; the one two-sided file merges textually without conflict |

## 2. Account security: FG-34, FG-36, FG-37, FG-38

### 2.1 Verification

| Question | Result | Evidence |
|---|---|---|
| FG-34: any route that creates a Login PIN without proof? | None found. All writers are set-PIN, enrol, change, upgrade and reset; for an account marked as having a PIN with no record, enrol and set-PIN are refused and reset goes to review | code search; isolated tests with real device guards |
| FG-34: safe recovery for older customers? | **No**: depends on the review (FG-38) | |
| FG-36: attacker on their own new phone, repeated code sign-ins | Blocked (18 attempts earlier today) | probe |
| FG-36 and FG-37: the **customer's own proven phone**, held by another who receives the code | Login PIN reset **succeeds**; Transaction PIN reset **succeeds**; contribution **succeeds**; withdrawal of N150,000 **passes the per-payment authorisation gate** | full-chain probe |
| FG-37: old phone bound again by someone else | First code goes to review; **second code resets** | probe |
| What else would stop that withdrawal today | The Rule Engine was not in the probe: tier limits apply, and watch or review accounts have withdrawals held (the unintended brake FAD-01 removes). Internal transfers have no such hold | code |
| Cap on that phone | None if the phone is not newly activated | code |
| FG-38: first requester holds the case | **Reproduced**: the genuine customer saw "pending"; after approval only the first requester's phone succeeded | probe; database function |
| FG-38: reviewer sees the device? | **No.** The case stores a device id; the review list does not return it | `routes/adminRecovery.ts` |
| FG-38: can the required attestation be performed? | Approval demands "I compared the caller (photo / video) with the photo on file". The liveness selfie is not stored by any code found; an identity document exists only if the customer uploaded one | `adminRecovery.ts`, storage search |

### 2.2 Where a 24-hour restriction would not reach
The existing cap counts withdrawal, internal transfer, airtime, data and bills. It does not count **group contributions** (your approval keeps them available). A holder of the phone could join a group (session only, FG-35), have an accomplice activate it, contribute, and let the pool pay the accomplice. **Static path; not executed.** It ends after the window anyway, and the alert would go to the phone being held.

## 3. FG-33: first-device binding

| Item | Result |
|---|---|
| Onboarding, failed binding, never-bound, removed device, replacement, financial and group money actions | as verified earlier today: guards refuse; contributions stay available on a replacement device |
| Rebinding an old device | counts as a replacement (capped 24h); but see FG-37 for PIN reset |
| Phone-code sign-in of an unbound account | binds with a fresh code: acceptable |
| `/auth/device/bind` late first binding | needs a fresh code |
| **Password sign-in** | **Before:** binds a never-bound account's first device (reproduced). **With patch 06:** does not bind; money stays refused until a code-based binding. Ever-bound accounts unchanged |
| Impact of patch 06 | the customer app does not call password sign-in; the admin dashboard calls it without a device proof, so it is unaffected. Live tests that bind through password sign-in would need updating (not run) |
| Real SMS | late binding and new phones depend on it; delivery NOT VERIFIED |
| Group lifecycle actions | still session only (FG-35) |

Binding proves a device, not an owner. The gap can be closed in code; **FG-33 cannot be closed as a finding** until implemented, released and run on a device.

## 4. Recovery state diagram (proposed design; not built)

```mermaid
stateDiagram-v2
  [*] --> SignIn: phone code on a device
  SignIn --> Normal: existing Login PIN proven
  SignIn --> SelfReset: forgot PIN, proven phone since activation AND second proof
  SignIn --> Requested: forgot PIN otherwise, or no server PIN
  SelfReset --> Limited: PIN replaced, owner notified
  Requested --> Contested: another device asks
  Requested --> Verifying: reviewer sees requesting device
  Contested --> Verifying: customer confirms which device
  Verifying --> Pending: identity or separate-channel proof not possible
  Verifying --> Rejected: proof fails
  Verifying --> Approved: identity verified AND separate-channel confirmation recorded
  Pending --> Verifying: customer supplies proof or attends in person
  Rejected --> Escalated: customer challenges
  Escalated --> Verifying
  Approved --> Limited: that device only, once, 24h validity
  Approved --> Expired
  Expired --> Requested
  Limited --> Normal: restriction window ends
```

### 4.1 Customer paths

| Customer | Path | Proof beyond the number | Today |
|---|---|---|---|
| Remembers Login PIN | code, then PIN | Login PIN | works |
| Forgot it, own phone | self-reset | **needs a second proof** (section 6) | code alone: unsafe |
| Lost original phone, remembers PIN | new phone: code and PIN; 24h cap | PIN | works |
| Replaced SIM, same number | code, PIN | PIN | works |
| Number lost | lost-number journey: BVN or NIN and **two** approvals | identity | cannot complete with one operator; SMS not wired |
| Old device stolen | sign in on a new phone with PIN (old one unbound); telco blocks SIM | PIN; telco | works if PIN remembered and SIM recovered |
| Older account, no server PIN | review | reviewer identity check and separate channel | unsafe review today |
| Active request | status visible; second device marks it contested | | no status view; first requester wins |
| Rejected | escalation with a fresh reviewer or in person; a rejection of one device must not block another | | 24-hour block for the whole account and kind |
| Forgot PIN, new phone | review | as above | goes to review |

### 4.2 Test matrix (for implementation)
Each row above: success path; attacker with number only; attacker with phone and SIM; attacker with an old phone; second requester before and after approval; approval used on another device; expired approval; replayed approval; rejection then genuine request; missing identity evidence (must not be approvable); no separate channel (stays pending); history cannot be edited; alerts sent; money limits during the window including contributions.

## 5. Your approved recovery policy: implementation requirements

Recorded in the founder register today. **Representation in the current system: not met.**

| Requirement | Today | Needed |
|---|---|---|
| Genuine identity verification | two tick boxes | recorded evidence type and result; no mandatory photo claim; approval refused without a real method |
| Separate-channel confirmation | none | channel, time, outcome recorded; never the registered number, SMS or SIM. **Most accounts have no separate channel** (default addresses are synthetic): capture a verified email or trusted contact, or verify in person |
| Exact requesting device shown | stored, not shown | device kind, activation time, request time in the review view |
| No first-requester control | one case per account | one request per device; a second device marks all as contested (database function change) |
| No attacker claim or replacement | not met | approval names one device, chosen from the customer's confirmation |
| Immutable history | audit rows | append-only case events (same pattern as FAD-02) |
| Rejection and escalation | rejection only, 24h block | per-device rejection, escalation record |
| No approval on number, SMS or SIM alone | possible by ticking | enforced by required evidence |

**Until implemented (operating rule, applies now):** approve nothing unless both the identity check and the separate-channel confirmation are genuinely done and written in the reason. The screen will not stop a false tick. A request that cannot be verified stays pending; money stays recorded. **This can leave genuine customers locked out**; an in-person verification route is the practical remedy for a Nigerian launch and is yours to decide.

## 6. Trusted-phone rule: assessment and decision

Proposed wording: "A phone code alone may reset a PIN only on a phone where this customer's Login PIN has been proven since that phone was last activated, and which was not activated by that same sign-in", followed by a 24-hour outward-money restriction with notification.

| Attack | Stopped by the wording? | With the 24-hour limit |
|---|---|---|
| Own new phone of attacker | yes | n/a |
| Old phone rebound | yes | n/a |
| **Customer's current phone and SIM stolen** | **no** | limits cash-out to N20,000 for a day; contributions open (2.2); afterwards unlimited; alert reaches the thief |

**Recommended instead (needs your decision):**

| Part | Rule |
|---|---|
| T1 | proofs count only since the device's current activation |
| T2 | a code-confirmed Login PIN reset **also needs a second proof the thief lacks**: the current Transaction PIN (lockout applies) or a registered biometric signature. Without one: review |
| T3 | after any PIN reset, the 24-hour outward limit, **and** no contribution to a group joined during that window (existing commitments stay payable) |
| T4 | notify through a channel other than that phone where one exists |

Costs: a customer who forgot both PINs, or never set a Transaction PIN and has no biometric, goes to review. Biometric strength on a stolen phone whose passcode is known is **NOT VERIFIED**.
**Decision requested:** adopt (a) your wording plus the 24-hour limit, knowing the stolen-phone route stays open; or (b) T1 to T4 (recommended); T3's group condition goes beyond your earlier approval and needs saying yes to. Nothing here is recorded as approved.

## 7. FAD-02: database protection

Exact files: `docs/fraud_aml_proposals/migration/`. Further gaps found in the previous amendments and closed: priority and risk-score changes were unrecorded; the application key could insert forged history; empty or unknown status was refused only inside the function.

| Check | Result (PGlite, 19 of 19) |
|---|---|
| Every new case gets an initial record | yes |
| Status and history atomic | yes, for every writer; injected history failure blocks the change |
| Invalid, empty, missing status | refused on insert and update |
| Added evidence recorded | yes |
| Original evidence altered or deleted | refused |
| Direct write bypass | M1: direct writes still allowed but **always recorded**; M2 removes status, assignment, priority and delete from the application key |
| Forged history by the application key | refused |
| Rollback | M1 refuses once any history exists; M2 reversible |
| Existing data | no row changed; one starting marker per case. Aborts untouched if any status is outside the allowed set |

**Sequence review:** install M1 → switch application routes to `aml_case_transition()` → install M2. Safe: M1 works with today's routes. Between M1 and M2 a direct write can still move a case backwards, recorded with database role but **no named actor**.
**Not covered:** suspicious transaction reports, fraud flags, risk signals. The database owner can disable triggers.
**View logging:** logged: AML case list, report list and detail. **Not logged:** customer overview that includes cases (`routes/adminOps.ts` about line 298), fraud-flag views (`admin.ts` user detail and flag list, `adminOps.ts` about line 286), AI evidence reads (`lib/ai/aiEvidenceResolver.ts`). Failed view logging does not refuse the view (decision P3-D11).
**Permissions:** `manage_aml_cases`, `review_str`; in practice one wildcard holder.
The older unapplied draft `supabase/proposed/20261204100000_aml_case_evidence.sql` is **superseded**; replace it when implementation is approved.

## 8. Migration and backup plan

| Step | Content |
|---|---|
| 1 | Backup retention decision (below) |
| 2 | Fresh single encrypted `pg_dump -Fc` of Chiuba-dev with `.sha256`, per runbook section 0; decrypt-to-hash; table inventory |
| 3 | Read-only: case status values, row count, existing triggers and grants on `aml_cases` |
| 4 | Independent rehearsal: restore into a new disposable local database; apply M1; run the checks; roll back; re-apply; apply M2; roll back. Dropping that database needs your approval |
| 5 | Apply M1 to Chiuba-dev, record history, verify catalogue and refusals |
| 6 | Ship the route change; then M2 the same way |
| Failure | M1 is one transaction: any failure changes nothing. After use, correct forward |

**Backup retention decision required:** `chiuba-backups\` holds three dated sets (`2026-11-27_pre-OW90`, `2026-11-28_pre-PILLAR3`, `2026-11-29_pre-SESSION-B`), and `chiuba-backups-staging\` holds further pre-change dumps of 30 November and 1 December. The rule "keep the newest three" does not say how these count. Choose: approve an additional set (recommended now; 7.3 GB free), or name one to remove. **Nothing was deleted.** All copies and the passphrase are on this laptop; off-device custody and recovery are not performed.

## 9. The eight failures

All reproduced (5 files: 8 failed, 53 passed). With patches: **61 of 61**. All predate the security work: the files at fault are unchanged since 2 December or committed earlier; the security changes add no environment variable and no un-awaited call.

| # | Test file and assertion | Source and behaviour | Kind | Patch (unapplied) |
|---|---|---|---|---|
| 1 | `security/r01-release-exclusions:12` seed file must not exist | frozen-debit **administrator role** seed in `supabase/proposed` (commit 6c575f0); two tests read it | release composition | `05`: move to `backend/tests/fixtures`, repoint two tests |
| 2 | `launch/trigger-register:27` switch missing | `routes/consentRights.ts` reads `CONSENT_WITHDRAWAL_ENABLED`; production gate list lacks it | **genuine defect** | `01`: add to list and launch register |
| 3 | `reliability/floating-check:30` | `index.ts` start-up check `void import().then` without catch | **genuine defect** | `02`: add `.catch` that refuses start-up |
| 4 | `devEdition/boot-isolation:46` Developer Edition live endpoint | exits earlier: live identity mode now needs durable history | stale test | `03` |
| 5 | `devEdition/boot-isolation:52` production on developer database | earlier exits: durable history, then identity-key requirements | stale test | `03` (synthetic key) |
| 6 | `devEdition/boot-isolation:58` production with developer tools | same | stale test | `03` |
| 7 | `audit/audit-unit:90` best-effort failure record | test fake has no `rpc`; code uses the restricted wrapper | stale test (RL-10) | `04` |
| 8 | `audit/audit-unit:123` unrecorded outcome leaves a record | same | stale test (RL-10) | `04` |

Patches in `docs/fraud_aml_proposals/patches/` all pass `git apply --check`. `06` is the FG-33 password correction. RL-10 is approved as a reviewed change; it is prepared, not applied.

## 10. Test coverage and limitations

| Run today in this assignment | Result |
|---|---|
| Five failing files, unpatched | 8 failed, 53 passed |
| Same, with patches | 61 passed |
| `tests/auth`, frozen-debit, activation-switch tests with patches (first patch attempt) | all passed (35 files: only the three boot tests failed before patch 03 was completed) |
| Type check, backend, with patches | clean |
| Password sign-in probe, before and after | gap shown, then closed |
| Stolen-phone full chain | succeeds at gate level |
| Migration v2 | 19 of 19 |

Not re-run: the whole isolated suite (last full pass earlier today: 262 files, 4,632 passed, 8 failed; the product code has not changed since). **Live-database tests: 141 files, none run. Physical-device tests: none.** Everything simulated. Verification is therefore incomplete.

## 11. Release-line manifest

Release line: integration (RL-1, RL-8: strategy only). Hashes are content hashes ignoring line endings: main / integration / common base.

| File | main / int / base | Purpose of difference | Depends on | Needed for | Conflict | Tests after | Safe to carry? | Approval |
|---|---|---|---|---|---|---|---|---|
| `backend/src/routes/authPin.ts` | 7e9863a / 1eda587 / 7e9863a | enrolment via review | recovery functions | FG-34 | none | pin routes, chain | yes, but review flow unsafe (FG-38) | release |
| `backend/src/lib/accountRecovery.ts` | 4add96f / ca3bd5b / 4add96f | proven-device rule | session proofs | FG-36 | none | same | yes; will change with section 6 | release, D-1 |
| `middleware/requireBoundDevice.ts` | 6287984 / e251e33 / 6287984 | no pass-through | app binding | FG-33 | none | chain, contributions | yes, with the two screens | release |
| `middleware/requireDeviceSignature.ts` | bbe0d97 / 01cc186 / bbe0d97 | same | same | FG-33 | none | same | yes | release |
| `routes/auth.ts` | 4f37a8e / 3413267 / a7da4f4 | set-PIN guard, late binding; **plus uncommitted identity work** | pin and device libs | FG-33, 34 | both sides changed; keep integration base (RL-1, RL-3) | auth folder | integration version only | release |
| `routes/admin.ts` | 53e6ecb / dfaab74 / 6d6a945 | case protection; **plus uncommitted identity work** | audit library | FAD-02 | both sides; same | AML routes, admin | integration version only | release |
| `src/screens/onboarding/CreatePinScreen.tsx` | 138604f / a533c2e / 138604f | bind before set-PIN | `deviceKey`, `session` (same) | FG-33 | none | type check, device | yes | release |
| `src/screens/onboarding/EnterPinScreen.tsx` | 2ff1f7f / 38f2be8 / 2ff1f7f | late binding handling | same | FG-33 | none | same | yes | release |
| `LivenessCheckScreen.tsx` | fcdc8b5 / 1717495 / 1717495 | identity-check app work (main, uncommitted) | integration liveness route | approved feature | none | identity tests, device | yes after review | RL-9 |
| `EditProfileScreen.tsx` | 5e011ec / 34c96c8 / 34c96c8 | verified fields read-only | profile route | RL-9 | none | profile | yes after review | RL-9 |
| `BalanceCard.tsx`, `useWalletBalance.ts` | 01e12d9, 8a97c7e / int=base | restricted-balance notice | balance route fields | RL-9 | none | wallet screens | yes, together | RL-9 |
| `HomeGroupCard.tsx`, `lib/homeGroupCard.ts`, `constants/groupLabels.ts` | new in main | home group card | cycle-status route | main feature | none | card, home | only with the route | RL-2 |
| `HomeScreen.tsx` | 789ca55 / base | shows the card | HomeGroupCard | RL-2 | none | home | with the three above | RL-2 |
| `GroupDashboardScreen`, `QuickActions`, `navigation/types` | main only | screen fixes, tile removal, types | AddMoney `groupId` parameter | RL-2 | none | group screens | together | RL-2 |
| five `src/content/legal/*.ts` | main only | published terms | `docs/legal` (check match) | RL-2 | none | legal text review | yes after your reading | RL-2 |
| `AddMoneyGroupScreen.tsx` | ce6307b / f40191d / 4e54f01 | both | section 12 | both | textual merge clean | section 12 | after review | RL-2 |
| `src/lib/contributionOutcome.ts` | int only | truthful contribution result | | integration | none | its tests | keep | RL-1 |
| `backend/src/lib/memberCycleStatus.ts`, `routes/groupCycleStatus.ts` | new in main | read-only cycle status | `groupCalendar`, `supabase`, `auth`, `customerErrors` (present in integration) | home card | none | main's tests; route | yes | RL-2 |
| `backend/src/index.ts` | f5dd515 / c54a529 / bec764b | main mounts the route; integration has identity work | the route | home card | both sides: add the import and mount only | boot, route | hunk only | RL-2 |

**Compatibility:** recovery uses no new screen; the app handles `RECOVERY_PENDING` in the reset screen and payment authorisation host (identical in both trees) and shows server messages elsewhere; there is **no screen to see a request's status**. Main app against integration server: cannot finish onboarding; home card calls a missing route. Not every main change should be copied: main's backend files other than the two new ones and the mount are not carried (RL-3).

**Order (not executed):** preserve off-device → corrections you approve (patches 01-06; PIN rules) → release authority and staged commits (RL-8) → RL-9 files → RL-2 files with the route and mount → Stage 3-6 migration files (RL-7), manifest (RL-11) → full isolated run, type checks, build → separately authorised live and device tests.

## 12. `AddMoneyGroupScreen` conflict analysis
Integration (+25/-8): shows success only for an explicit success answer, handles "processing", blocks double taps, keeps the same retry key for unknown outcomes (`contributionOutcome.ts`). Main (+51/-11): opens the group that was tapped (`route.params.groupId`) instead of the first group, honest load errors. A three-way text merge of copies **produced no conflicts**; earlier wording "real conflict" overstated it. Both touch the submit path's surroundings, so it still needs reading, a type check and tests: contribute to a chosen non-first group; double tap; processing; failure then retry keeps the key; load failure. Merged result not compiled or run.

## 13. FG-12 and FG-19

| | Next action | Acceptance | Independent? |
|---|---|---|---|
| FG-12 | fail the rescreen job on a failed read; page through all due customers, oldest and never-screened first; report eligible, screened, skipped, remaining | full coverage over runs; injected failure fails the job | yes (provider is a mock). Settle how matches become cases (FG-24) before wide runs |
| FG-19 | characterisation tests for detection rules, risk policy, held-withdrawal rejection, report review and submit | each behaviour has a test, known defects recorded as current behaviour | yes |

## 14. Status of FG-01 to FG-38
Full descriptions: priority and readiness report (01-36) and the verification review (37, 38). **Closed and verified: none.**

| Classification | Findings |
|---|---|
| DO NOW | 12, 19 |
| DO NEXT (internal, after an earlier step) | 01, 08, 09, 11, 27, 33 (patch 06, release, device) |
| FOUNDER DECISION REQUIRED | 02, 03, 04, 05, 06, 07, 13, 16, 21, 23, 24, 25, 26, 31, 34, 35, 36, 37 |
| FOUNDER DECISION REQUIRED for implementation (policy approved) | 38 |
| EXTERNAL DEPENDENCY | 10, 14, 17, 18, 28, 29, 30 |
| OPERATIONAL CAPACITY GAP | 15, 22, 32 |
| DEFERRED WITH REASON | 20 (until monitoring is designed) |

## 15. Can proceed immediately
Operating rule of section 5; FG-12 and FG-19; design of the recovery changes and their tests; utility-hold, group-authorisation and alert-queue designs; off-device backup (your action). With one approval each: patches 01-06. Other workstreams are not blocked by this programme except where they need the release line or the device guards.

## 16. External dependencies
Real SMS; identity and liveness provider; an independent contact channel; VFD allocation; counsel classification; sanctions provider; NFIU, BVN watch-list, instant payments, large reports, data location and retention; operational cover and independent review. Nothing was sent.

## 17. Founder decisions outstanding

| ID | Decision | Recommendation |
|---|---|---|
| D-1 | Trusted-phone rule: (a) or (b) T1-T4 | (b) |
| D-2 | Separate contact channel: verified email, trusted contact, in person | in person now; verified email captured later |
| D-3 | Approve patches 01-06 | yes |
| D-4 | Release excludes the frozen-debit seed (patch 05) | yes |
| D-5 | Approve implementation of the recovery policy | yes, design first |
| D-6 | Release-step authority | authorise as a controlled programme |
| D-7 | Backup retention; approve rehearsal for M1/M2 | additional set; approve rehearsal |
| Also pending | read-only account counts; C1-C3; FAD-03, 05-07, 13, 15; P3-D9, P3-D11. FAD-01 approved, not implemented | |

## 18. Next implementation sequence

| # | Step | Class |
|---|---|---|
| 1 | Apply the recovery operating rule | DO NOW |
| 2 | Patches 01-06 | FOUNDER DECISION REQUIRED, then DO NOW |
| 3 | Decide D-1; implement and test the PIN-reset rules | FOUNDER DECISION REQUIRED |
| 4 | Recovery policy: design review, migration proposal, implementation | FOUNDER DECISION REQUIRED |
| 5 | Release step and file manifest | FOUNDER DECISION REQUIRED |
| 6 | Backup and rehearsal; M1; route switch; M2 | FOUNDER DECISION REQUIRED |
| 7 | Live and device tests | separate approval |
| Parallel | FG-12, FG-19, group and utility designs, off-device backup, FAD-13 | |
