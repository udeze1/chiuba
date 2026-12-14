# CHiUBA: Fraud and AML Phase 3 Master Plan (decisions, remediation, production readiness)

3 December 2026. Inspection, analysis and proposals only. **No code, database, Git, backup, register, provider, SMS or deployment change.** Temporary test probes ran against a simulated database and were removed (integration worktree status unchanged). Phase 3 is **OPEN**. No production-readiness, compliance or TestFlight claim.

This is the current consolidated report. It supersedes `CHIUBA_FRAUD_AML_CONSOLIDATED_REMEDIATION_AND_RELEASE_PLAN.md` where they differ; earlier reports remain as evidence. The founder register remains the only decision record.

## A. Programme continuity

- FG-01 to FG-35 (original) and FG-36, FG-37, FG-38 (added) remain tracked: **38 findings**. None is closed, merged or removed.
- Original priority fixes remain FG-33, FG-34 and FAD-02. FAD-01 is an approved policy. FG-12 and FG-19 continue.
- **Two items found in this pass, numbered FG-39 and FG-40 for tracking; please accept or renumber them.**
  - **FG-39:** the Login PIN reset and change routes reveal information about the Transaction PIN.
  - **FG-40:** an already-verified session never goes stale (your "already-unlocked phone" item), now reproduced.

### A.1 Corrections to earlier statements

| Earlier statement | Correct position |
|---|---|
| "Treat the Transaction PIN as the usable second factor" (my previous report) | **Not until FG-39 is fixed** |
| Reusing the new-device cap after a reset needs no schema change (to confirm) | **Wrong.** Re-arming moves the window start and drops money already counted (D2) |
| A signed-in session can add its own email | It can **start** a change with no PIN. Whether it **completes** depends on the hosted "double confirm" setting: the local configuration has it on (old address must also confirm), the hosted value is **not verified** |
| One unencrypted dump exists | **Four** unencrypted dump files exist, one of them partial (section G) |
| "All accounts used were development test accounts" (assignment text) | The takeover probes used **synthetic records in a simulated database**. No hosted account was used |

## B. Evidence matrix (security findings)

"Simulated" = real route code against an in-memory database; some route bodies and the Rule Engine stubbed. **No real customer impact is established for any finding; there is no production environment.** No money moved in any probe.

| Finding | What happened | Evidence | Reproduced | Environment | Status |
|---|---|---|---|---|---|
| FG-33 | password sign-in can claim a first device | before/after probe; patch 06 | yes | simulated | PARTIAL |
| FG-34 | older account enrolled a PIN from phone control | isolated tests | yes; direct paths closed in uncommitted code | simulated | PARTIAL |
| FG-35 | 23 of 25 state-changing group routes need only a session (PIN only on contribute and Emergency Fund repay) | route source | by reading | source | BLOCKED — FOUNDER DECISION |
| FG-36 | attacker's own new phone with a second code reset the PIN | isolated tests | yes; closed for own new phone | simulated | PARTIAL |
| FG-37 | stolen previously-used phone with SIM: both PINs reset, contribution passed, N150,000 withdrawal passed **payment authorisation**; rebinding an old phone with a second code also reset | probes | yes | simulated | BLOCKED — FOUNDER DECISION |
| FG-38 | first recovery requester holds the case; phone not shown; photo comparison asked with no stored selfie | probe and source | yes (queue) | simulated and source | BLOCKED — FOUNDER DECISION (policy approved) |
| **FG-39** | from an attacker's **own new phone** with only a code: 40 non-matching new Login PINs each returned "recovery pending" without counting; a matching one returned "contains your Transaction PIN" and counted once. With a known Login PIN, 15 changes in a row succeeded with no limit, answering the same question. Only a 200-per-minute per-network limit applies | probes today; `authPin.ts` `/reset` checks overlap **before** recovery gating | yes (full search not run) | simulated | OPEN |
| **FG-40** | Login PIN last verified 20 days earlier, no Transaction PIN: the session **created a Transaction PIN**, passed the contribution gate and passed N150,000 withdrawal authorisation | probe today; `pinService.sessionPinState` has no age limit; no re-lock found in app source | yes | simulated | OPEN |
| FG-12 | rescreening takes 50 unordered customers, ignores a read error, skips nameless ones uncounted | source; earlier read of development data | by reading | source | OPEN |
| FG-03, 04 | AML case evidence could be overwritten; database protection incomplete | source; 19/19 in-memory tests of proposal | FG-03 yes | simulated | PARTIAL / BLOCKED — FOUNDER DECISION |

**FG-39 severity:** high. A four-digit Transaction PIN can be searched, each request testing up to three values (estimate from code and limiter, not run to completion). On its own it does not authorise a payment. **It removes the independence that option (b) relies on:** learn the Transaction PIN from your own phone with the SIM, then reset on the stolen phone.

## C. Founder decision matrix

**Every D-item is RECOMMENDED, awaiting your approval. Implementation is authorised for none by this assignment.** Existing approvals that touch them are named.

| D | Exact recommendation | Evidence | Customer impact | Security benefit | Depends on | Status / existing approval |
|---|---|---|---|---|---|---|
| D1 | Option (b): (1) a PIN proof counts only if made on this phone since its last activation; (2) Login PIN reset also needs the Transaction PIN; (3) biometric is no substitute until built and tested; (4) 24h outward restriction; (5) including newly joined groups; (6) notify by an independent channel where one exists | FG-37; (a) leaves it open | forgot both PINs: review | blocks the demonstrated reset | **FG-39 fix**, FG-38 fix, D2, D3 | RECOMMENDED |
| D2 | Reuse the N20,000 cumulative figure and enforcement, with a separate restriction start and end | below | day of limited outward money | bounds loss | database change | RECOMMENDED, amended |
| D3 | During the window, no contribution to a group joined in the window **or in a look-back before the last good PIN proof** | pre-joining bypass | a genuine new member waits | closes accomplice-group route | D8; narrows an existing approval | RECOMMENDED. **Conflicts in part with your approval that contributions stay available on a replacement device: approving D3 must say it narrows that** |
| D4 | In-person verification as controlled fallback; design a verified email | no channel reliably qualifies | enables genuine recovery; travel | strongest check available | your ruling whether in-person presence satisfies "separate contact channel"; retention advice | RECOMMENDED |
| D5 | Recovery controls in the review screen and server, no database change first | FG-38 | some requests stay pending | stops unsafe approval | D4 for any approval to be possible | RECOMMENDED. Policy APPROVED; building it is not authorised |
| D6 | Apply patches 01-04 and 06 | diffs reviewed today | none expected | closes defects | release baseline | RECOMMENDED. RL-10 already approves the audit-test change as a reviewed change |
| D7 | Keep the frozen-debit role seed out of the release; move to test fixtures | below | none | release stays clean | file move | RECOMMENDED |
| D8 | Login PIN confirmation on consequential group actions | FG-35 | one prompt when joining or acting | stops code-only group actions | app prompts; frozen Group Savings | RECOMMENDED |
| D9 | Fresh Login PIN and device signature to change email; new address earns trust only with time | section D.3 | one prompt | removes recovery bypass | hosted setting check | RECOMMENDED |
| D10 | Keep all sets; add one encrypted backup when approved; fix custody | section G | none | recoverability | your actions | RECOMMENDED |
| D11 | Rehearse case-evidence change after D10 | 19/19 in memory | none | proof before apply | backup | RECOMMENDED |
| D12 | Release as a separate controlled programme | manifest | none | no accidental release | all above | RECOMMENDED; RL-1 to RL-11 are strategy only |

### C.1 D1 required analysis

| Question | Finding |
|---|---|
| Transaction PIN independent of Login PIN and session? | separate verifier, pepper domain and lockout (5 per 15 min, 15 per 24h). **Not independent today: FG-39** |
| Server enforcement | Transaction PIN checked only on the server; payment authorisation consumed server-side |
| Old phone / replacement phone | old phone rebound by a second code can reset today; rule (1) addresses it by design. Replacement phone established by the same session goes to review (isolated tests) |
| Recovery weaker than self-service? | **Yes today (FG-38).** Must ship together |
| Genuine customer | remembers Transaction PIN: self-service then limited a day; forgot both or never set one: review; no qualifying channel: waits |

### C.2 D2: the existing cap

| Check | Result (source; hosted application not re-verified today) |
|---|---|
| Exists | N20,000, 24 hours, replacement devices only (`deviceBinding.ts`, `rules.ts` Rule 1.1) |
| Covers | withdrawal, airtime, data, bill, Chiuba-to-Chiuba transfer |
| Not covered | contributions, payouts, deposits, Emergency Fund repayment; first activations |
| Shared | yes, one cumulative total; database trigger (latest: `20261108120000`) backs it, so scheduled payments that insert these types are bound |
| Counts / resets | pending and successful rows since `activated_at`; failed and reversed excluded; ends 24h after activation |
| Safe to reuse after a reset? | **Not by moving `activated_at`:** inside a window, money already spent would drop out, allowing a second N20,000; and PIN-proof rules also read `activation`. Use separate restriction start/end fields: window start kept if already active, end extended |
| Regulatory | the circular's N20,000 limits concern newly activated apps (and new accounts). A PIN-reset limit would be **Chiuba policy**, not claimed compliance. Chiuba's classification is unresolved. First-activation limits remain a separate open item (C1) |

### C.3 D6 exact diffs

| Patch | Files | Change, and only that | Note |
|---|---|---|---|
| 01 | `lib/productionReadinessGate.ts`; launch trigger register | adds `CONSENT_WITHDRAWAL_ENABLED` to the checked switches; one row and one sentence | |
| 02 | `backend/src/index.ts` | adds `.catch` that logs and exits | |
| 03 | `tests/devEdition/boot-isolation.test.ts` | test settings only (synthetic values) | |
| 04 | `tests/audit/audit-unit.isolated.test.ts` | test fake accepts only the restricted wrapper | RL-10 |
| 05 | two frozen-debit tests | repoint to `tests/fixtures/...` | **the patch does not move the seed file; the move is a separate step or the tests fail** |
| 06 | `routes/auth.ts` `/login` | password sign-in never claims a first device | integration only |

All apply cleanly. Earlier run: the five failing files 61 of 61 patched. The whole suite has **not** been run with patches.

### C.4 D7 consequences
The seed inserts a "Frozen Debit Authoriser" role with one permission and assigns nobody. The related migration says it creates no role. **Move to fixtures:** release-exclusion rule satisfied; in a production database nobody can be given that authority until a separately approved data change (fails closed). **Keep in release:** role exists unassigned; the release test and exclusion must be changed.

### C.5 D8 proposed friction

| Action | Requirement |
|---|---|
| Browse groups, view details | none beyond sign-in |
| Ask to join (no obligation yet) | session with a fresh-enough Login PIN |
| Join, redeem or accept an invitation; create; renew | fresh Login PIN and device signature |
| Approve a join request; activate; transfer leadership; leave; dissolve; edit group; request payout; mark early access paid; confirm migration | fresh Login PIN and device signature |
| Reject, decline, cancel, revoke, regenerate link, dispute | fresh-enough Login PIN |
| Contribute | already PIN-gated; add freshness (D.1) |
"Fresh-enough" is one window (D.1), so a customer is not prompted on every tap. All enforced on the server. `request-early-payout` is informational.

## D. Three additional protections (minimum changes; proposals)

### D.1 Already-unlocked phone (FG-40)

| Layer | Change |
|---|---|
| Server | new gate: Login PIN verified within a set age, for contributions, first Transaction PIN creation, biometric changes, email change, group actions above, Emergency Fund repayment. Uses the existing proof time; no schema change for an age limit |
| App | re-lock to the PIN screen after time in background or idle; verifying refreshes the server proof |
| Unchanged | browsing; per-payment Transaction PIN or biometric on withdrawals, transfers, utilities; already-authorised scheduled airtime |
| Your values | proposed: 2 minutes background, 5 minutes idle, 15 minutes server age |

**Compatibility with your 9 November instruction** (no Login PIN retype at first Transaction PIN creation): preserved when creation follows within the window; only a stale session is asked. **Residual:** a phone taken inside the window with no Transaction PIN set can still create one. Requiring Transaction PIN setup at onboarding would shrink that; your choice. Lock screens alone are not enough: the server gate is required.

### D.2 Recovery queue (FG-38)

| Requirement | Step 1, no database change | Step 2, database change |
|---|---|---|
| Show requesting phone | list route returns device type, activation time and kind; screen shows it | |
| No capture by first requester | another device's request is audited; approval of the held case is refused while a competitor exists | one request per account **and device**; contested state; approving one rejects the others |
| Evidence and independent confirmation | required record: method from an approved list, what was checked, channel, time; the photo tick box removed | stored as append-only case events |
| Approval impossible otherwise | server refuses; **with no approved method, nothing can be approved** | database constraint |
| Activation audit | completion already bound to the device; audit entry | append-only |

**Limit of step 1:** it prevents a wrong approval but a genuine customer competing with an attacker waits, and a rejection currently blocks the account and kind for 24 hours. Only step 2 resolves that fairly.

**In-person method (proposal, D4):** original government ID sighted and compared with the person; identity number re-verified through the provider when authorised; the person shows the requesting phone displaying a case code; record ID type and last characters only, time, place, reviewer, device. **One founder reviewing is one reviewer:** record it as such; compensate with a waiting period, the outward limit and notification. No second reviewer is assumed. No stored selfie is assumed.

### D.3 Account contact changes

| Change | Where | Database |
|---|---|---|
| Fresh Login PIN and device signature on start and confirm | `routes/auth.ts` `/change-email`, `/confirm` | no |
| Verify the hosted double-confirm setting; decide the path for generated `@chiuba.local` addresses, which cannot receive a confirmation | Auth configuration (read only, with your approval) | no |
| New address is **not** a recovery channel until verified, set while PIN-fresh, and aged (proposal: 7 days) | recovery rule | yes: verified-at record |
| Previous verified contact retained through the waiting period | same | yes |
| Append-only security history | same pattern as case events | yes |
| Notify previous verified contact and other channels, recording delivery | notification events (none to the old address found) | no |
| No verified channel | recovery stays pending or uses an approved in-person method | |

## E. Compatibility

Only the following is **verified**: patches 01-05 pass their five test files; patch 06 passed the authentication isolated tests and probe; the earlier uncommitted guard changes passed isolated tests. **Compatibility of D1-D5, D8, D9 and the three protections is not verified: nothing is built.** No proposal changes identity-verification (KYC) code.

| Specific conflict | Resolution needed |
|---|---|
| D3 against "contributions stay available" on replacement devices | explicit narrowing by you |
| Option (b) against the current overlap check (FG-39) | fix first |
| Reusing `activated_at` for a reset window | separate fields |
| D.1 against 9 November first Transaction PIN creation | general freshness only; no creation-specific retype |
| Building FAD-01 removes a withdrawal review hold that incidentally slows FG-37 | do not remove until replacement is verified |
| New guards on group routes against existing invitation and join screens | app prompts in the same release |

## F. Implementation manifest (proposed; integration folder)

| # | Change and files | Database | Focused tests | Release dependency / rollback |
|---|---|---|---|---|
| P1 | FG-39: `routes/authPin.ts` reset: evaluate overlap only after the second factor or approval; per-account daily limit on reset, change and upgrade (`lib/attemptGuard.ts`) | none expected | no answer without authority; limit holds under parallel requests; genuine change works | ship before or with P3; revert code |
| P2 | patch 06 | none | never-bound cannot bind or pay; admin and customer sign-in | revert hunk |
| P3 | option (b): `lib/accountRecovery.ts` `loginPinProvenOnDevice` (since activation); `routes/authPin.ts` reset requires `checkTransactionPin`; app reset screen; events | none | stolen, old, own-new phone; forgot both; lockout | needs P1, P4, P5, P6 |
| P4 | restriction window: new device fields; `lib/deviceBinding.ts`; `lib/rules.ts`; cap trigger | **migration** | all five types; no second allowance; scheduled airtime; contributions unaffected | backup and rehearsal; down migration |
| P5 | new-group contribution rule: `lib/rules.ts` `enforceRules` | none | pre-joined within look-back; existing groups allowed | frozen Rule Engine: impact note; revert |
| P6 | recovery step 1: `routes/adminRecovery.ts`, `lib/accountRecovery.ts`, `ops-dashboard/.../RecoveryReviewPage.tsx` | none | cannot approve without record; competitor blocks; device shown | dashboard and server together; revert |
| P7 | recovery step 2: per-device cases, contested state, events | **migration** | competing requests; audit completeness | forward fix once used |
| P8 | contact change (D.3): `routes/auth.ts`; later verified-contact storage | none, then **migration** | no change without PIN; new address not a channel early | revert |
| P9 | freshness gate: new middleware beside `requirePinVerified`; `routes/groups.ts`, `routes/transactionPin.ts`; app re-lock in `App.tsx` / navigation | none | stale refused; fresh allowed; browsing unaffected | server and app together; device test |
| P10 | group gates (C.5): `routes/groups.ts`; app prompts | none | per-route refusals; invitation journey; group suites | frozen Group Savings |
| P11 | patches 01-05 and seed move | none | five files, then whole suite | revert hunks |
| P12 | FG-12: `lib/sanctionsScreening.ts` `runSanctionsRescreening` | none | injected read failure fails the job; every due customer reached over runs; skipped counted | revert |
| P13 | FG-19 tests (section F.2) | none | themselves | none |
| P14 | utility holds: cancel and release (FG-25) | to be determined | exactly-once cancel, release, replay | needs FAD-03, P3-D1; frozen Transaction Engine |
| P15 | alerts and notification integrity (FG-10, 11, 22) | durable queue likely | failed delivery stays open | channel decision; wording advice |
| P16 | FAD-02 two migrations and route switch | **migrations** | 19 in-memory, then rehearsal | section 6 of the previous plan |

**Rollback prerequisite:** the integration folder holds large uncommitted work. Until you authorise a committed baseline there is no clean point to return to.

### F.1 FG-12 detail
| Flow | Screening |
|---|---|
| Onboarding | server screens the provider-verified name before any tier (date of birth not passed); outage returns retry; match holds |
| Money actions | Rule Engine requires a verified tier and no sanctions hold; **no screening of payees or counterparties found** (separate obligation) |
| Ongoing | defect: 50 unordered, read error ignored, nameless uncounted |
The bypass is in the background job (server), not the app or database. Fix: fail on read errors; select never and longest-unscreened first, paging through all; report eligible, screened, skipped, remaining. No customer friction. Settle match-to-case handling (FG-24) before wide runs.

### F.2 FG-19: tested and untested

| Invariant | Present today | Missing |
|---|---|---|
| Account ownership | existing authorisation suites (not re-counted) | confirm per new route |
| Login and Transaction PIN | isolated authentication and security tests | FG-39, FG-40 |
| Device binding | isolated tests including takeover chain | device runs |
| Recovery approval | route tests of current behaviour | policy requirements (unbuilt) |
| Financial authorisation | many isolated and live tests | stale-session cases; live not run this phase |
| AML evidence | `aml-case-routes` isolated; migration test kept in proposals | report review and submit behaviour |
| Restriction and release | group freeze tests | risk restriction release, held-withdrawal rejection (isolated) |
| Duplicate and replay | many files mention idempotency | not audited for coverage |
| Notification integrity and access | few isolated | failed-delivery handling |
| Detection rules, risk policy | files import them, mostly for other behaviour; the earlier finding that core logic is untested stands | characterisation tests |
File matches are not proof of coverage.

### F.3 Master findings register

Sev: C critical, H high, M medium, L low; * = proposed here, not rated in the source. Status: FD = BLOCKED — FOUNDER DECISION; EXT = BLOCKED — EXTERNAL DEPENDENCY. Test evidence "none" means no test proves remediation. Release dependency: all code items need the integration baseline. Prod = blocks real-money launch (LB), later (DEF).

| FG | Original finding | Evidence | Sev | Status | Decision | External | Proposed remediation | Test evidence | Release | Prod |
|---|---|---|---|---|---|---|---|---|---|---|
| 01 | watch holds withdrawals and utilities | code, dev data | C | OPEN | FAD-01 approved; build | no | FAD-01 with justified restrictions | none | rules | LB |
| 02 | round trip never checks money returned | code | H | FD | FAD | no | fix rule | none | detection | LB |
| 03 | AML resolve overwrites evidence | code | C | PARTIAL | DB steps (D11) | no | P16 | isolated, in-memory | P16 | LB |
| 04 | weak record protection | code | H | FD | FAD-02 follow-ons | no | extend evidence protection | in-memory (cases only) | migrations | LB |
| 05 | one signal restricts all money, no deadline | code | H | FD | FAD-05 | no | restriction register, review | none | rules | LB |
| 06 | no route back to normal; auto-lift | code | H | FD | FAD-06 | no | release workflow | none | rules | LB |
| 07 | risk reads fail open; silent detection errors | code | H | FD | FAD-07 | no | per-control failure rule | none | rules | LB |
| 08 | detection has no retry or coverage | code | H | OPEN | authority | no | run records, retry | none | detection | LB |
| 09 | duplicate or mislinked cases | partial | M | PARTIAL | none yet | no | uniqueness after tests | partial | cases | DEF until tests |
| 10 | messages promise missing steps; tipping-off question | content | M | EXT | FAD-10 | counsel | wording | none | notifications | LB |
| 11 | no alert for flags, cases, drafts | code | H | OPEN | channel | no | P15 | none | P15 | LB |
| 12 | rescreening skips | code, dev data | M, H at scale | OPEN | authority | provider later | P12 | none | none | LB at scale |
| 13 | unsupported thresholds; asserted N50,000 | code | H | FD | FAD-13 and thresholds | counsel | version and source | none | rules | LB |
| 14 | report lifecycle incomplete; names CBN | code | H | EXT | FAD-13 | counsel, VFD | lifecycle design | none | reporting | LB |
| 15 | reads unaudited; compliance role gaps | code | M | PARTIAL | FAD-15, P3-D11 | no | view logging, roles | isolated (AML views) | admin | LB |
| 16 | no programme, owner or VFD split | documents | C | FD | ownership | VFD, counsel | programme | n/a | none | LB |
| 17 | automated-AML standard applicability | circular | C if applicable | EXT | FAD-13 | counsel, VFD | per answer | n/a | n/a | LB until answered |
| 18 | no live sanctions, PEP, media screening | code | C | EXT | provider choice | provider | integrate | mock only | provider | LB |
| 19 | core logic untested | inventory | H | PARTIAL | authority | no | P13 | partial | none | LB |
| 20 | trust, age, device inputs unused | code | L | DEFERRED | later | no | monitoring design | none | n/a | DEF |
| 21 | AML clear adds positive Trust | code | M | FD | scoring policy | no | per decision | none | frozen scoring | LB |
| 22 | human-review and complaint promises unmet | documents | H | OPEN | operating cover | no | workflow or wording | none | content | LB |
| 23 | support escalation exposes flag type | code | M | FD | access rule | counsel possible | restrict | none | support | LB |
| 24 | 32 sanctions-matched accounts, no case (test-named) | dev data | L | FD | data handling | no | match-to-case | none | before P12 wide runs | DEF |
| 25 | utility holds without resolution | code | H* | FD | FAD-03, P3-D1 | VFD bills hold | P14 | none | frozen engine | LB |
| 26 | no new-account first-day in/out limits | circular, code | H* | FD | C1 | VFD for inflows, counsel | limits | none | P4 | LB |
| 27 | no opt-out, own limits, inflow monitoring | circular, search | H* | OPEN | sequencing | VFD, counsel | build | none | rules | LB |
| 28 | no sanctions freeze, report, lookback | regulations | C* | EXT | procedure | VFD, counsel, provider | map and rehearse | none | n/a | LB |
| 29 | BVN temporary watch-list | circular | H* | EXT | FAD-13 | VFD | per allocation | none | n/a | LB |
| 30 | large-transaction report | statute | H* | EXT | FAD-13 | counsel, VFD | detection and filer | none | reporting | LB |
| 31 | DPO statement conflicts | documents | M* | FD | state the fact | counsel for duty | correct policy | n/a | legal text | LB |
| 32 | no fraud-report channel | search | H* | OPEN | P3-D4, cover | VFD | intake | none | support | LB |
| 33 | never-bound pass-through; password first binding | probes | C* | PARTIAL | D6 | SMS device proof | P2 | isolated | guards, screens | LB |
| 34 | PIN enrolment without proof | tests | C* | PARTIAL | account counts, practice | SMS | with P6 | isolated | recovery | LB |
| 35 | group actions need only session | source | H* | FD | D8 | no | P10 | none | screens | LB |
| 36 | second code made new phone trusted | tests | C* | PARTIAL | D1 confirms rule | SMS | P3 | isolated | device | LB |
| 37 | stolen proven phone resets both PINs | probes | C* | FD | D1-D3 | SMS | P1, P3-P5 | defect reproduced | P6 | LB |
| 38 | recovery capture; unfulfillable checks | probe, source | C* | FD | D4, D5 | counsel retention | P6, P7 | defect reproduced | dashboard | LB |
| 39 new | Transaction PIN information leak | probe | H* | OPEN | authority | no | P1 | defect reproduced | before P3 | LB |
| 40 new | verified session never expires | probe | C* | OPEN | values, authority | no | P9 | defect reproduced | app and server | LB |

Group actions (35), utility holds (25), rejection and release paths (05, 06, 19), alerts (10, 11, 22) remain in scope.

## G. Backup report

Checksum = encrypted file matches its sidecar. **No file was decrypted or restored today.** Nothing created or deleted.

| Location | Database-containing items | Checksum | In `BACKUP_REGISTER.md` |
|---|---|---|---|
| `chiuba-backups\2026-11-27_pre-OW90` | encrypted bundle with dump, plus encrypted storage archive | matched earlier today | yes (BKP-27-01, 02) |
| `chiuba-backups\2026-11-28_pre-PILLAR3` | `.dump.gpg` | match | yes |
| `chiuba-backups\2026-11-29_pre-SESSION-B` | `.dump.gpg`, storage archive | match | yes |
| `chiuba-backups\encrypted` | 10-26 and 10-27 `.dump.gpg`, storage and history archives | no per-file sidecar; the 10-27 list matched earlier today | mentioned in earlier records |
| `chiuba-backups-staging` | **12** `.dump.gpg`: 11-30 STEP6, KYC-A1, KYC28, A5, B1; 12-01 B2, B3, B5, S4, S4b, S4c, A3 | **all 12 match** | **none** (recorded in KYC documents) |
| same | 11-30 history and storage archives; 12-02 and 12-03 document and code packages | packages with sidecars matched | not database backups |
| Personal OneDrive | 11-27 bundle and storage; 11-28 pre-OW94 `.dump.gpg`; two release patches | 11-28 match | 11-27, 11-28 |

**Totals:** 17 encrypted database-containing items on the laptop (1 OW90, PILLAR3, SESSION-B, 2 in `encrypted`, 12 staging); 2 in OneDrive.

### Unencrypted files (header identifies a database dump; contents not opened)

| File | Size | Note |
|---|---|---|
| `chiuba-backups\chiuba-dev-public-2026-10-26.dump` | 24 MB | hosted development data; checksum matches; encrypted file of the same name exists (equivalence not checked) |
| `chiuba-backups\superseded-incomplete-dump.partial` | 15 MB | partial |
| `chiuba-tools\backups\opctl\twopin_rehearsal_pre_opctl_20261113_111046.dump` | 81 MB | rehearsal copy by name; origin unverified |
| `chiuba-tools\backup_rehearsal\evid_test.dump` | 28 MB | rehearsal copy by name; origin unverified |

**Implication:** anyone with access to the laptop or its disk can read them without a passphrase, and they conflict with the "no plaintext dump" rule. The search was limited to the usual folders; it is not a whole-disk scan.

### Keep-three rule and compliance
Your 28 November rule: one encrypted dump per manual backup; keep the newest **three** manual backups locally; older removed only with your approval for that deletion; Storage archive is a one-off. Read plainly, the 12 staging dumps are manual backups, so the laptop exceeds three. Recommended order: (1) put the newest verified set off the laptop; (2) prove one decrypt and restore; (3) register the 12; (4) you rule which count; (5) approve deletions one by one, unencrypted files first after confirming encrypted equivalents; until then keep everything. Free space 7.4 GB.

### Independent custody requirements
Two destinations, neither the laptop: (1) removable encrypted storage kept at a different physical place; (2) an online store with version history that a deletion on the laptop cannot erase (a synced folder alone does not meet this). Passphrase kept in at least two places, never beside the copies. Owner: you. A second custodian is not identified. Where real customer data may be stored is an open legal question.

### Additional backup for FAD-02
Exactly one: a public-schema `pg_dump -Fc` streamed into GnuPG with `.sha256`, about 25-27 MB, immediately before rehearsal and apply. Storage export not needed for this change. **Not created; needs your approval.** A checksum is not proof of recoverability.

## H. Production readiness

Levels: 1 design, 2 implemented, 3 automated tests, 4 hosted database, 5 real device, 6 real SMS, 7 provider, 8 operations, 9 restore, 10 production. Y yes, P partial, N no, - not applicable. **Level 10 is N everywhere.**

| Blocker | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 |
|---|---|---|---|---|---|---|---|---|---|---|
| Stolen-phone takeover (37, 39) | P | N | attack only | N | N | N | - | N | - | N |
| Unsafe recovery (38) | P | N | defect only | N | N | N | - | N | - | N |
| First-device binding (33) | Y | P | P | N | N | N | - | - | - | N |
| Group authorisation (35) | Y | N | N | N | N | - | - | - | - | N |
| Unlocked session (40) | P | N | defect only | N | N | - | - | - | - | N |
| AML evidence (03, 04) | Y | P | P | N | - | - | - | N | N | N |
| Financial authorisation | Y | Y | Y | P (earlier work) | N | N | N | N | - | N |
| Balances and reconciliation | Y | Y | P | P (earlier) | - | - | N | N | N | N |
| Customer payment verification | P | P | P | N | N | - | N | N | - | N |
| Restriction and release (05, 06) | Y | N | N | N | N | - | - | N | - | N |
| Backup custody and restoration | Y | - | - | N | - | - | - | N | local rehearsals only | N |
| Real SMS verification | Y | P | mock | N | N | N | N | N | - | N |
| Identity provider | Y | P | mock | P | N | - | N | N | - | N |
| VFD responsibilities and controls | P | P | mock | - | - | - | N | N | - | N |
| Sanctions screening and reporting (12, 14, 18, 28, 30) | P | P | P | N | - | - | N | N | - | N |
| Data location and regulatory questions | P | - | - | - | - | - | N | N | - | N |
| Operational cover | P | N | - | - | - | - | - | N | - | N |
| Release baseline and migrations | Y | N | P | P (development) | - | - | - | N | N | N |

Other launch blockers stay in their authoritative records (including hosted backup with restoration, and provider-backed transaction protection, both open). Money protection: customer money is never founder money; no Emergency Fund cover is assumed for payout shortfalls; ledger accuracy, idempotency, exactly-once crediting, authorisation and reconciliation are preserved, and none of these proposals writes balances outside the ledger.

## I. Execution plan

| Stage | Work | Needs |
|---|---|---|
| 0 now | approve no recovery without genuine verification and separate channel; copy backups and passphrase off the laptop | you |
| 1 Takeover and recovery | P1, P2, P6, then P4, P3, P5, P7, P8 | D1-D5, D9; backup for migrations. **P1 and P6 can go first; neither needs a database change** |
| 2 Sessions and groups | P9, P10 | D8, D.1 values; app and device tests |
| 3 Patches | P11; whole suite | D6, D7 |
| 4 Parallel | P12, P13; P14, P15 designs | authority; FAD-03, P3-D1 |
| 5 Backup and evidence | inventory done here; custody, decrypt and restore proof; rehearsal; then migration approval | D10, D11 |
| 6 Release preparation | reconcile folders and diffs; release and rollback evidence | D12 |
| 7 Verification | device, SMS, hosted, provider, operations, restore | separate approvals |
| 8 Closure assessment | all findings, FG-39 and 40 included; your approval | everything above |

| Category | Items |
|---|---|
| Internal once authorised, no database change | P1, P2, P6, P9, P10, P11, P12, P13 |
| Needs your decision | D1-D12; D.1 values; FG numbering; FAD-03, 05, 06, 07, 13, 15 |
| Needs provider or counsel | FG-10, 14, 17, 18, 28-30; retention and location questions |
| Needs backup or hosted database | P4, P7, P8 storage, P16; reading the hosted email setting; account counts |
| Waits for device | closure of FG-33, 34, 36, 37, 40; biometric |
| Parallel | P12 and P13 with Stage 1; designs for P14, P15; custody actions |

Previous release manifest (file-by-file) remains valid: `CHIUBA_FRAUD_AML_CONSOLIDATED_REMEDIATION_AND_RELEASE_PLAN.md` section 9.
