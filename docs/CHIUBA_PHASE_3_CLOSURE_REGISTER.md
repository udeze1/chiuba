# CHiUBA Fraud and AML Phase 3: reconciled closure register (W30, 11 December 2026)

**Phase 3 is NOT closed.** CHiUBA has not launched and is not approved to hold real money. M1 is incomplete; M2 and M3 are not authorised. No database, hosted, provider, backup, restore, deployment, freeze, recovery, Git or password operation was performed by this programme. Every "tested" means local source and simulated or in-memory-engine tests: **nothing was verified on a disposable database, hosted system, real device or provider** (none was authorised).

This version supersedes the W29 register. W30 re-ran the workstream test batches fresh against the current worktree (counts below), added three new test files (route guard inventory, combined proposed migrations, sanctions match handling), and carried forward only what those runs confirmed. Rows marked "unchanged" were re-checked by the cited batch, not re-investigated from source.

**Categories** A local engineering complete; B implemented but not verified; C founder decision required; D external dependency required; E database, device or operational verification required; F genuine remaining engineering defect.
Fresh runs (this session, sequential, in-memory): WS1 14 files 293 passed; WS2 21 files 485 passed, 3 expected-fail, 16 todo; WS3 25 files 520 passed, 1 todo; WS4 to WS6 batch 25 files 442 passed, 1 expected-fail; combined migrations 8; route inventory 6; typecheck clean. Untracked files in the integration worktree: 131; staged: 0.

**Separate four things:** local engineering completion; Phase 3 policy and documentation completion; operational verification; real-money launch readiness. Only the first and part of the second exist. **None of the "Yes" rows below blocking real-money readiness is resolved.**

## Workstream 1
### FG-40 PIN verification window (15 min, return to interrupted screen)
- **Previous status:** IMPLEMENTED, simulated-tested, OPEN
- **Current:** unchanged: server-enforced Login PIN proved within 15 minutes on the server clock, bound to account and phone
- **Evidence and tests:** ws1 batch (14 files incl. recent-pin, pin-use-invalidation, sensitive-action-guards, transaction-auth-policy, two-pin units, pin routes): 293 passed
- **Verified locally:** window logic, single-use and invalidation, route wiring (source and simulated)
- **Unverified:** behaviour on a real phone; hosted backend
- **Exact remaining dependency:** phone rehearsal (CHiUBA_REAL_DEVICE_TESTING)
- **Blocks real-money readiness:** Yes (a money-authorisation control unproven on a device)
- **Category:** B, E

### FG-35 group authority by a session alone
- **Previous status:** IMPLEMENTED, NOT VERIFIED
- **Current:** unchanged, plus NEW this run: customer-route-guard-inventory (6 tests) pins which guards every mutating route in groups, wallet and utilities carries (14 group actions with the shared guards; contribution with its own; per-payment authorisation on exactly transfer, withdraw, airtime, airtime schedule, data, bill); the unguarded set equals the recorded exclusions
- **Evidence and tests:** inventory 6 passed; mutation (guards removed from transfer-leadership) failed 3 tests, file restored byte-identical
- **Verified locally:** guard presence on every route, source level
- **Unverified:** real phones; the unrun live signing-coverage test; open founder confirmations on cancel, redeem and the two migration-confirmation routes (recommended to stay unguarded)
- **Exact remaining dependency:** phone rehearsal; live signing test; founder confirmation of the four routes
- **Blocks real-money readiness:** Yes until rehearsed
- **Category:** B, C, E

## Workstream 2
### FG-33 first-phone binding
- **Previous status:** IMPLEMENTED, NOT VERIFIED
- **Current:** unchanged
- **Evidence and tests:** ws2 batch (21 files): 485 passed, 3 expected-fail, 16 todo
- **Verified locally:** simulated onboarding and binding rules
- **Unverified:** real SMS onboarding; hosted acceptance of the record written at account creation
- **Exact remaining dependency:** rehearsal R10
- **Blocks real-money readiness:** Yes
- **Category:** B, E

### FG-34 legacy profiles with no server PIN record
- **Previous status:** BLOCKED, FOUNDER DECISION
- **Current:** unchanged (count only: 142 unclassified of 9,729 development profiles)
- **Evidence and tests:** n/a
- **Verified locally:** n/a
- **Unverified:** production size
- **Exact remaining dependency:** founder decision plus a scoped read-only credential
- **Blocks real-money readiness:** Yes for affected customers
- **Category:** C, E

### FG-36 new-phone trust
- **Previous status:** IMPLEMENTED, NOT VERIFIED
- **Current:** unchanged
- **Evidence and tests:** ws2 batch
- **Verified locally:** code on a new phone does not trust it; PIN reset goes to review (simulated)
- **Unverified:** real code delivery
- **Exact remaining dependency:** rehearsals R3, R4
- **Blocks real-money readiness:** Yes
- **Category:** B, E

### FG-37 recovery abuse / G1 device replacement / G4 competing requests
- **Previous status:** BLOCKED, EXTERNAL. Interim: recovery disabled; production refuses to start while the review-only safeguard is on
- **Current:** unchanged. **G1 correction is built but its switch is OFF**: today a phone code ALONE replaces the bound phone (pinned as an expected failure in g1-otp-only-device-replacement); `requirePinForReplacement` (Option B) completes a replacement only through the Login PIN proved from the new phone. G4 (rejecting one phone blocks a different phone) is pinned as an expected failure
- **Evidence and tests:** ws2 batch: both expected failures still hold (the defects still exist); switched-on behaviour is tested (g1-device-replacement-pin)
- **Verified locally:** the corrected behaviour with the switch on (simulated)
- **Unverified:** that the switch can be turned on safely: the server has no app-version signal, so an older build would be stuck at the PIN screen; no working recovery route; no second reviewer
- **Exact remaining dependency:** founder-approved edit to turn the switch on once the new app build is on every test phone; second independent reviewer; recovery rehearsal; M1
- **Blocks real-money readiness:** Yes: a phone code alone can take over the bound phone today (the 24-hour new-device limit of N20,000 still applies)
- **Category:** B, C, D, E, F

### FG-38 recovery email and policy
- **Previous status:** BLOCKED, EXTERNAL
- **Current:** unchanged (expected-fail on the email gate versus recovery eligibility preserved)
- **Evidence and tests:** ws2 batch
- **Verified locally:** policy logic (simulated)
- **Unverified:** real delivery; fairness of the 72-hour wait and money holds
- **Exact remaining dependency:** counsel position, second reviewer, founder decisions on the wait and money holds
- **Blocks real-money readiness:** Yes
- **Category:** C, D, F

### FG-39 security event recording
- **Previous status:** IMPLEMENTED, NOT VERIFIED
- **Current:** unchanged
- **Evidence and tests:** ws2 batch (fg39 files)
- **Verified locally:** event recording and throttle, Transaction PIN privacy (simulated)
- **Unverified:** phone and hosted check; real alert delivery
- **Exact remaining dependency:** named monitoring owner, frequency, alert destination
- **Blocks real-money readiness:** No by itself; detection gap
- **Category:** B, C, E

## Workstream 3
### FG-01 watch alone never restricts (FAD-01)
- **Previous status:** IMPLEMENTED, NOT VERIFIED
- **Current:** unchanged
- **Evidence and tests:** ws3 batch (25 files): 520 passed, 1 todo (watch-rule)
- **Verified locally:** rule behaviour
- **Unverified:** restored-copy run; real data
- **Exact remaining dependency:** M3
- **Blocks real-money readiness:** No
- **Category:** B, E

### FG-02
- **Previous status:** DEFERRED
- **Current:** unchanged (review flag only)
- **Evidence and tests:** n/a
- **Verified locally:** n/a
- **Unverified:** n/a
- **Exact remaining dependency:** reopen only on the register conditions
- **Blocks real-money readiness:** No
- **Category:** -

### FG-05 sanctions restriction scope
- **Previous status:** PARTIAL
- **Current:** unchanged: scope implemented; D-05b blocked
- **Evidence and tests:** ws3 batch (fg05, sanctions-match-authority, restricted-customer-route-refusals)
- **Verified locally:** scope rules (simulated)
- **Unverified:** database side
- **Exact remaining dependency:** M-B migration, M1, database approval
- **Blocks real-money readiness:** Yes
- **Category:** B, E

### FG-06 sanctions release
- **Previous status:** BLOCKED, EXTERNAL
- **Current:** unchanged: release re-check implemented; ledger-level guard open
- **Evidence and tests:** ws3 batch (release-hard-stops, held-withdrawal)
- **Verified locally:** re-check logic
- **Unverified:** release authority does not exist
- **Exact remaining dependency:** counsel, two named holders, a protected permission
- **Blocks real-money readiness:** Yes (a recorded match cannot be released: safe direction)
- **Category:** B, D, E

### FG-07 fail-closed on unreadable state
- **Previous status:** IMPLEMENTED (outward actions), NOT VERIFIED; payouts and contributions BLOCKED
- **Current:** unchanged; the daily-limit read now also fails closed (W24)
- **Evidence and tests:** ws3 batch; fg07-* files; fg30-daily-limit-enforcement-paths
- **Verified locally:** read-failure refusals (simulated)
- **Unverified:** disposable-database and hosted read-failure evidence
- **Exact remaining dependency:** M-A, M-D migrations, M1
- **Blocks real-money readiness:** Yes for payouts and contributions
- **Category:** B, E

### FG-25 held utility payments
- **Previous status:** PARTIAL
- **Current:** unchanged: staff cancel implemented; atomic function BLOCKED; duplicate-notice constraint BLOCKED
- **Evidence and tests:** ws3 batch (fg25)
- **Verified locally:** cancel path
- **Unverified:** real-phone delivery; the race
- **Exact remaining dependency:** M-F; founder decision on the unique index
- **Blocks real-money readiness:** Medium
- **Category:** B, C, E

### FG-42 held-withdrawal rejection
- **Previous status:** IMPLEMENTED, NOT VERIFIED; stranded-state function BLOCKED
- **Current:** unchanged
- **Evidence and tests:** ws3 batch (held-withdrawal-rejection)
- **Verified locally:** claim and rejection (simulated)
- **Unverified:** restored-copy evidence
- **Exact remaining dependency:** M-C, M3
- **Blocks real-money readiness:** Medium
- **Category:** B, E

### Daily and new-device caps with confirmed provider outflows (cross-cutting, FG-30/FG-41)
- **Previous status:** new in W24 to W29
- **Current:** local engineering complete: daily outflow counts pending, processing, success and confirmed provider outflows by the date the money left, fails closed; DB reservation drafted; two-person return implemented, no route
- **Evidence and tests:** confirmed-outflow-* (counting 35, return 11, evidence guard 14), parity (15), reservation (65), combined migrations (8): all passed
- **Verified locally:** application and SQL parity per rule on the in-memory engine; mutation-checked
- **Unverified:** real database, concurrency (two sessions), deployed time zone, real HTTP answers
- **Exact remaining dependency:** M1, M2/M3, rehearsal
- **Blocks real-money readiness:** Yes (unrehearsed)
- **Category:** A, B, E

## Workstream 4
### FG-03 AML case and flag evidence
- **Previous status:** PARTIAL
- **Current:** local engineering complete for the application: case, fraud-flag and risk-flag resolve routes preserve evidence, fail closed, audit reads; STR draft failure recorded and alerted. Database enforcement is the proposed FG-04 set
- **Evidence and tests:** fraud-flag-resolve-integrity 11, str-generation-failure 3, aml-case-routes, str-report-routes, aml-case-evidence-migration: passed
- **Verified locally:** route behaviour (simulated)
- **Unverified:** database enforcement; alert delivery
- **Exact remaining dependency:** alert recipients (FAD-10); counsel retention; rehearsal
- **Blocks real-money readiness:** Yes
- **Category:** A, B, C, E

### FG-04 record protection
- **Previous status:** PARTIAL (proposal)
- **Current:** local engineering complete: exact-object collisions, markers, definition-verified DOWN, STR lifecycle, TRUNCATE and DELETE protection; proven to COEXIST with the other four proposed migrations (new proposed-migrations-combined, 8 tests, mutation-checked)
- **Evidence and tests:** fg04 45 + combined 8 passed
- **Verified locally:** on the in-memory engine only
- **Unverified:** real schema, grants, data
- **Exact remaining dependency:** counsel retention for fraud_flags and risk_signals; FG-14 for `closed`; rehearsal
- **Blocks real-money readiness:** Yes (protection does not exist in any real database)
- **Category:** A, B, D, E

### FG-41 new-device cap parity
- **Previous status:** IMPLEMENTED, NOT VERIFIED
- **Current:** local engineering complete (see the cross-cutting caps row); the two fingerprint placeholders remain by design
- **Evidence and tests:** parity + trailing window + bypass closure + combined: passed
- **Verified locally:** as above
- **Unverified:** real fingerprints; concurrency
- **Exact remaining dependency:** authorised disposable baseline
- **Blocks real-money readiness:** Yes
- **Category:** A, B, E

## Workstream 5
### FG-11 alert routing and escalation
- **Previous status:** BLOCKED, FOUNDER DECISION
- **Current:** unchanged; the existing operations alert is used only where already approved (STR failure, sanctions match not fully recorded)
- **Evidence and tests:** sanctions-match-handling (3 passed): a recording failure is paged with identifiers only
- **Verified locally:** paging behaviour (simulated)
- **Unverified:** delivery and who reads it
- **Exact remaining dependency:** channel, recipients, no-acknowledgement escalation, clock (FAD-10)
- **Blocks real-money readiness:** Yes (unattended items)
- **Category:** C, E

### FG-12 re-screening rotation
- **Previous status:** IMPLEMENTED, local tests passed
- **Current:** unchanged (approved scope preserved; attempt records deferred). NEW defect pinned: a customer re-screened while their first case is undecided gets a second flag, case and STR draft every time (expected-fail in sanctions-match-handling)
- **Evidence and tests:** fg12 rotation 21 scenarios, behaviour, selection, sanctions batches: passed
- **Verified locally:** rotation, fail-closed history reads
- **Unverified:** scheduler and provider in a real environment
- **Exact remaining dependency:** approval to change lib/sanctionsScreening.ts beyond the FG-12 scope; a real provider
- **Blocks real-money readiness:** Medium (case integrity)
- **Category:** A, B, D, E, F

### FG-18 live sanctions, PEP, adverse-media provider
- **Previous status:** BLOCKED, EXTERNAL
- **Current:** unchanged (registry, contract validation, fail-closed exist)
- **Evidence and tests:** sanctions-production-safety, sanctions-fail-closed: passed
- **Verified locally:** provider boundary rules (simulated)
- **Unverified:** any real provider
- **Exact remaining dependency:** provider choice
- **Blocks real-money readiness:** Yes (launch blocker)
- **Category:** C, D

### FG-24 restricted accounts with a match and no AML case
- **Previous status:** BLOCKED, EXTERNAL
- **Current:** a match that cannot be fully recorded now pages (W23)
- **Evidence and tests:** sanctions-match-handling: passed
- **Verified locally:** paging
- **Unverified:** origin of the 32 accounts
- **Exact remaining dependency:** read-only hosted credential
- **Blocks real-money readiness:** Medium
- **Category:** D, E

### FG-28 sanctions freeze, report, lookback
- **Previous status:** BLOCKED, FOUNDER DECISION and EXTERNAL
- **Current:** unchanged (no freeze installed)
- **Evidence and tests:** n/a
- **Verified locally:** n/a
- **Unverified:** all
- **Exact remaining dependency:** procedure, list source, VFD, counsel
- **Blocks real-money readiness:** Yes
- **Category:** C, D

### FG-29 BVN temporary watch-list
- **Previous status:** BLOCKED, EXTERNAL
- **Current:** unchanged
- **Evidence and tests:** n/a
- **Verified locally:** n/a
- **Unverified:** all
- **Exact remaining dependency:** VFD answer VQ-F15
- **Blocks real-money readiness:** Unknown
- **Category:** D

## Workstream 6
### FG-10 customer messages SR-17, SR-19, SR-18
- **Previous status:** BLOCKED, FOUNDER DECISION and COUNSEL
- **Current:** unchanged (templates frozen; they promise steps that do not exist)
- **Evidence and tests:** n/a
- **Verified locally:** n/a
- **Unverified:** wording
- **Exact remaining dependency:** FAD-09; counsel on tipping-off
- **Blocks real-money readiness:** Yes (inaccurate customer messages)
- **Category:** C, D

### FG-14 suspicion reporting
- **Previous status:** BLOCKED, FOUNDER DECISION and COUNSEL
- **Current:** STR draft failure recorded and alerted (local); lifecycle protection proposed
- **Evidence and tests:** str-generation-failure 3, str-report-routes: passed
- **Verified locally:** failure handling
- **Unverified:** channel, proof, timer, closure
- **Exact remaining dependency:** reviewer; counsel on obligation and recipient; `closed` transition
- **Blocks real-money readiness:** Yes
- **Category:** A, B, C, D

### FG-16 AML programme and owner
- **Previous status:** BLOCKED, FOUNDER DECISION
- **Current:** unchanged
- **Evidence and tests:** n/a
- **Verified locally:** n/a
- **Unverified:** all
- **Exact remaining dependency:** accountable owner (FAD-10); counsel, VFD
- **Blocks real-money readiness:** Yes
- **Category:** C, D

### FG-17 CBN automated-AML standards applicability
- **Previous status:** BLOCKED, EXTERNAL
- **Current:** unchanged
- **Evidence and tests:** n/a
- **Verified locally:** n/a
- **Unverified:** all
- **Exact remaining dependency:** counsel scope opinion; VFD
- **Blocks real-money readiness:** Yes until answered
- **Category:** D

### FG-22 human review, contest, complaint times
- **Previous status:** PARTIAL
- **Current:** unchanged (published times pinned to support targets; no restriction-linked review request)
- **Evidence and tests:** fg22-published-times-sla 4 passed
- **Verified locally:** times are within targets
- **Unverified:** that anyone meets them; no review request route
- **Exact remaining dependency:** FAD-09; counsel on automated-decision wording
- **Blocks real-money readiness:** Yes (published promise unkept)
- **Category:** B, C, D, F

### FG-26 first-24-hour limits for new accounts
- **Previous status:** BLOCKED, FOUNDER DECISION and EXTERNAL
- **Current:** unchanged (only replacement devices are capped)
- **Evidence and tests:** n/a
- **Verified locally:** n/a
- **Unverified:** all
- **Exact remaining dependency:** P2-D2, P3-D6; counsel, VFD
- **Blocks real-money readiness:** Yes
- **Category:** C, D

### FG-27 opt-out, own limits, inflow monitoring
- **Previous status:** BLOCKED, FOUNDER DECISION and EXTERNAL
- **Current:** unchanged
- **Evidence and tests:** n/a
- **Verified locally:** n/a
- **Unverified:** all
- **Exact remaining dependency:** P2-D2; VFD coverage statement
- **Blocks real-money readiness:** Yes
- **Category:** C, D

### FG-30 daily limit and large-transaction report
- **Previous status:** PARTIAL
- **Current:** daily limit local engineering complete (see the caps row); large-transaction report applicability and inbound credits unowned
- **Evidence and tests:** fg30-* tests passed
- **Verified locally:** outward limits at or below N5,000,000 pinned
- **Unverified:** applicability; who files; concurrency
- **Exact remaining dependency:** counsel, VFD; rehearsal
- **Blocks real-money readiness:** Yes
- **Category:** A, B, D, E

### FG-31 DPO statement
- **Previous status:** BLOCKED, FOUNDER DECISION
- **Current:** unchanged
- **Evidence and tests:** n/a
- **Verified locally:** n/a
- **Unverified:** the fact
- **Exact remaining dependency:** P2-D3
- **Blocks real-money readiness:** Yes (published document conflict)
- **Category:** C

### FG-32 fraud-report channel
- **Previous status:** BLOCKED, FOUNDER DECISION and EXTERNAL
- **Current:** unchanged
- **Evidence and tests:** n/a
- **Verified locally:** n/a
- **Unverified:** all
- **Exact remaining dependency:** P3-D4; VFD VQ-F12, VQ-F13
- **Blocks real-money readiness:** Yes
- **Category:** C, D

## Genuine remaining engineering defects (category F)
1. **G1 (FG-37 area): a phone code alone replaces the bound phone today.** The corrected behaviour is built behind `requirePinForReplacement` (OFF). Turning it on is a founder-approved edit after the new app build is on every test phone; until then a SIM-swap or intercepted code can bind a new phone (limited by the 24-hour N20,000 new-device cap).
2. **G4: rejecting one phone's recovery request blocks a different phone's request** (expected-fail pinned).
3. **FG-38: an email accepted by the money-feature gate may not be usable for recovery** (expected-fail pinned).
4. **FG-12 interplay: re-screening a matched customer with an undecided case multiplies flags, cases and STR drafts** (expected-fail pinned this run; the fix touches `lib/sanctionsScreening.ts` outside the approved FG-12 scope, so it needs approval).
5. **FG-22: no restriction-linked review request exists** although the policies promise one.
6. **Confirmed-outflow evidence can be forged by a deliberate, well-formed write** by a writer holding the metadata update right; `updated_at` can be back-dated by the same writer (R-CO-3 evaluated, not built).

## Launch-critical risks remaining
No verified backup (M1/M2/M3) and nothing rehearsed on a restored copy; recovery unavailable and G1 not enabled; freeze undemonstrated or not installed; no live sanctions provider and no authorised release holders; all proposed migrations unapplied (the database protections they describe exist nowhere real); no accountable alert owner or channel; two customer notifications promise steps that do not exist; nothing exercised on a real device, a real database or against VFD.

## W31 addendum: route exclusions awaiting founder decision (11 Dec 2026; source-read only, nothing changed)

All four sit behind `router.use(authMiddleware)` in `routes/groups.ts` and nothing else (no PIN, device or signature guard).

| Route | Action | Consequence of unauthorised execution (a stolen session) | Recommended control |
|---|---|---|---|
| POST /groups/:groupId/invitations/:memberId/cancel | Leader cancels a pending invitation (sets member to removed) | Leader check is in the library (`isActiveLeader`). Attacker with the leader's session cancels invitations. No money moves. | Leave unguarded (low impact, reversible by re-inviting). |
| POST /groups/invite-links/redeem | Signed-in user redeems an invite token, creating a PENDING invitation | Creates a pending invitation only; admission rules checked; the person must accept separately. No money moves. | Leave unguarded. |
| POST /groups/migration-confirmation/:checkpointId/confirm | Member confirms their migrated claim and becomes an active member (admission rules apply) | Attacker confirms a victim's claim and activates their membership in a group with owed contributions. Commits the victim to obligations. | Add PIN + bound device (same guards as join/accept). Recommended. |
| POST /groups/migration-confirmation/:checkpointId/dispute | Member disputes a claim; clears prior confirmation | Attacker raises a false dispute and un-confirms the victim. Delays migration; no money moves. | Add PIN + bound device for consistency; lower priority. |

Not changed. Pending founder decision.

## W32 addendum: duplicate sanctions-case prevention (11 Dec 2026; founder-authorised, local tests only)

- Previous status: category F defect (every re-screen of a matched customer with an undecided case opened another flag, case and STR draft).
- Implementation: `lib/sanctionsScreening.ts` `escalateSanctionsMatch` only. A match key (sha256 of the sorted list|matched-name pairs; score and provider reference excluded) is stored in new flag/case metadata; older records are recognised from their evidence text. An undecided case (open, investigating, escalated) or open flag for the same customer and key suppresses a new flag, case and STR draft; the suppression is audited with identifiers only. Decided cases do not block; distinct matches open their own. A per-customer-and-match in-process lock serialises concurrent attempts. A failed or throwing lookup never suppresses recording.
- Evidence: `sanctions-duplicate-case-prevention.isolated.test.ts` (15 tests), `sanctions-match-handling` (3, the expected-failure removed), all 8 sanctions/FG-12 files 135 passed; typecheck clean; removing the lock and narrowing the status list each failed tests (file restored byte-identical). FG-12 section byte-identical to before.
- Unverified: cross-instance concurrency (two server processes). Needs a database partial unique index on (user_id, metadata->>'matchKey') for undecided sanctions cases: PROPOSED ONLY, not written or applied (database work not authorised). Real database, real provider.
- New category: B (implemented, not verified beyond simulation) for in-process; E for cross-instance. Blocks real money: no, but compliance should know duplicates remain possible across instances until the index exists.

## W33 addendum (11 Dec 2026): migration-confirmation guard implemented; cross-instance duplicate-case design (DESIGN ONLY, nothing written or applied)

### A. POST /groups/migration-confirmation/:checkpointId/confirm (founder-approved; local tests only)
- Implementation: `routes/groups.ts` registration now chains `...sensitiveActionGuards` (bound phone, Login PIN verified for this session, device signature, PIN at most 15 minutes old) before the handler, so before `confirmOwnClaim` can activate a membership. `src/lib/requestSigningPolicy.ts` lists the path so the app signs it first time. Dispute, invitation cancel and invite-link redeem are unchanged (pinned by test).
- NOTE ON "TRANSACTION PIN": the repository's existing mechanism for sensitive GROUP actions is the Login PIN guard set (FG-35/FG-40). The Transaction PIN is bound to one payment's amount, recipient and idempotency key, which this action is not, so it cannot authorise it. No new mechanism was introduced; the same guards as join and accept were reused. If the founder wants the Transaction PIN specifically, that is a new decision.
- Evidence: `migration-confirmation-guard.isolated.test.ts` (10 tests: valid, missing/old-version PIN, unbound device or other phone, stale session (revoked, missing, over 15 minutes), unsigned/forged/replayed, bound-device or PIN-proof lookup failure fails closed (503), and the guard-before-handler source order); inventory and sensitive-action tests updated (15 guarded group routes). Removing the guard failed 5 tests; file restored byte-identical.
- Unverified: a real phone, a real database, the real handler end to end, the app screen that calls it (no app screen calling this route was found in `src`). Does not block real money by itself.

### B. Design for database-level duplicate-case prevention (NOT written, NOT applied; needs separate founder approval)
Goal: two server instances screening the same customer at once cannot both open a flag, case and STR draft for the same match.
1. Match identity: exactly the application's: `matchKey` = first 32 hex of sha256 of the sorted, de-duplicated `lower(trim(list))|lower(trim(name))` pairs joined by newline (score and provider reference excluded). The application computes and stores it in `metadata.matchKey` of both the case and the flag; SQL never recomputes it (avoids collation/sort drift between JavaScript and Postgres).
2. Two partial unique indexes, marked `fg12d:v1`:
   - `aml_cases (user_id, (metadata->>'matchKey')) WHERE metadata->>'source'='sanctions_screening' AND metadata->>'matchKey' IS NOT NULL AND case_status IN ('open','investigating','escalated')`
   - `fraud_flags (user_id, (metadata->>'matchKey')) WHERE flag_type='sanctions_match' AND status='open' AND metadata->>'matchKey' IS NOT NULL`
3. Historical cases with no key: not covered by the index and never blocked by it (rows without a key are outside the predicate). The application's existing evidence-text recognition keeps covering them for in-flight duplicates. No backfill: backfilling would edit stored case evidence. A read-only precheck lists any undecided legacy sanctions cases for the founder.
4. Application change needed (small, in `escalateSanctionsMatch`): treat a unique-violation (23505) on the case or flag insert as "already recorded": re-read, audit the suppression, return. The STR draft is generated only by the attempt whose case insert succeeded, so STR duplicates cannot occur. This must ship BEFORE the index so a lost race is never reported as a failure.
5. Distinct matches and repeat screening: a different key is a different index entry; once a case is decided (cleared/closed) it leaves the index predicate, so a later match opens a new case. Nothing is suppressed that the application would not already have suppressed: the index only refuses a second row with the same user and key while the first is undecided.
6. Known side effect to decide: an admin action that moves a decided case back to an undecided status while another undecided case with the same key exists would be refused by the index (that is the intended outcome, but the admin route must report it plainly, not as a 500).
7. UP precheck: refuse if two undecided keyed rows already share (user, key) (possible only if two instances raced before the index). Refuse if an object of the same name exists without the marker.
8. Rollback: the DOWN file verifies the marker comment and the index definition, then drops only these two indexes; no data changes, so rollback is lossless.
9. Order of work if approved: application change and tests; proposed UP and DOWN in `supabase/proposed/` with the same marker, definition and combined-migration tests; apply only after the backup gate and a disposable-database rehearsal, which are separate approvals.

### C. Next locally actionable work
None found. Every remaining item waits on a founder decision (index approval, Transaction-PIN wording, switch activation, permission holders, FAD/FG list) or an external party (database, device, provider, counsel, backup).

## W34 addendum (11 Dec 2026): migration-confirmation journey inspected; no app screen exists, none invented

- Authentication model: the existing Login PIN, bound-device, signature and 15-minute guards stay as the PROPOSED model for the confirm route, pending explicit founder confirmation (open decision, unchanged from W33).
- Finding: nothing in `src` (screens, navigation, API client) calls `GET`, `confirm` or `dispute` under `/groups/migration-confirmation/`. The only mention is the W33 signing-policy line. The journey is described only in `docs/MIGRATION_MEMBER_WORKFLOW.md`, which is marked "draft, pending approval" and written "for the mobile-app team": the member opens the app, sees only their own claim (GET), then confirms or disputes. The server side exists (GET own claim, confirm, dispute; notification GS-49 "Open the app to review your details and confirm", sent when a member is linked). No deep link for GS-49 was found, so the notification points at no screen. The app side was never built. It is a documented but unbuilt journey, not one that is wired and broken. Nothing was wired or invented.
- Missing product decisions (precise): (1) approve the member workflow document, and whether migration of existing groups is in the launch scope at all (the workflow is for existing informal groups moving onto CHiUBA); (2) the screen design: where the member finds their claim (home card, notification deep link, group list), what it shows (the member's own claimed contributions, payout status and position, group name, amount, frequency), and the confirm and dispute actions with PIN entry and the dispute note; (3) the GS-49 deep-link target; (4) whether a dispute must also be PIN-guarded (still open, route unchanged); (5) the duplicate-submission and refresh behaviour the screen must have (server already answers a second confirm; the screen must show the result and refresh the group list).
- Because no screen exists there is no screen to test for duplicate submission or navigation refresh. Server-side authentication failures remain covered by the W33 test (10 tests).
- Monitors: the earlier wait-monitor (`bpdko3yx5`) expired by itself after 5 minutes with no events and performed no work. The other stopped before it. One orphaned test-runner tree (five processes, started by my own broad group-savings test run at 12:27, idle at 1.8 CPU-seconds, 107 MB) was identified from its command line and parent chain and stopped. No other process was touched; zero vitest processes remain.
- Not changed this round: W32 sanctions correction, FG-12, the proposed cross-instance index (still design only).

## W35 FINAL CLOSURE ASSESSMENT (11 Dec 2026): Phase 3 is NOT closed

**Migration (supersedes the W31 and W34 migration notes):** founder decision recorded in the decision register. Existing-group migration is required but admin-led through an internal dashboard; consumer screens are deferred and are not a Phase 3 blocker; the backend workflow is preserved and not reopened.

**Independently actionable work remaining: none.** I checked the open category F items against the decision register. G1 is built and waits on your activation. G4 ("NOT approved"), FG-38 (counsel and second reviewer) and the FG-22 review request are recorded as not authorised. No approved, safe local correction remains, so nothing was implemented this cycle.

1. Corrections implemented since W30 (local, uncommitted): duplicate sanctions-case prevention (W32); PIN, bound-device, signature and recent-PIN guards on the migration-confirm route plus app signing entry (W33).
2. Verified by focused tests (simulated, in-memory only): sanctions-duplicate-case-prevention 15, migration-confirmation-guard 10, eight sanctions/FG-12 files 135, the guard inventory and sensitive-action files, 273 across the related batch; typecheck clean; mutations on both corrections were caught.
3. Workstreams genuinely closed: none. Code and tests exist for many items, but each remaining item still lacks a real database, device, provider, hosted or operational verification, or a founder or counsel decision.
4. Open workstreams and exact remaining risk:
   - WS1: guards present and tested in simulation; unverified on a phone or database. Cancel, redeem and dispute routes remain unguarded by recorded choice.
   - WS2: a phone code alone replaces the bound phone while `requirePinForReplacement` is OFF (G1); G4 and FG-38 defects remain; recovery is not operational; the freeze is not demonstrated.
   - WS3: caps and confirmed-outflow counting built; their database protections are unapplied; a deliberate well-formed forgery of outflow evidence by a privileged writer is still possible; nothing tested against VFD.
   - WS4: four proposed migrations unapplied; cross-server duplicate-case index is design only; no verified backup (M1).
   - WS5: no live sanctions, PEP or adverse-media provider; no authorised release holders; no accountable alert owner; sanctions freeze, report and lookback (FG-28) undecided.
   - WS6: FG-14, FG-16, FG-17, FG-22, FG-26, FG-27, FG-30, FG-31 await founder, counsel or regulator answers; two customer notifications promise steps that do not exist.
5. Founder decisions required: switch G1 on once every test phone has the new build; approve G4 and FG-38 approaches; approve the cross-server index; holders of `reconcile_confirmed_outflow`; confirm Login PIN guards in place of the Transaction PIN for the migration confirm route; FAD-09, FAD-10, FG-14, FG-26, FG-27, FG-31, FG-32, FG-28, FG-18; the cancel, redeem and dispute route choices.
6. External dependencies: verified backup (M1, then M2 and M3 approvals), a disposable database and real devices for rehearsal, counsel, VFD, a sanctions provider, a second independent reviewer, an alert owner and channel.
7. Operational launch blockers: no verified backup; recovery unavailable; freeze undemonstrated and not installed; no live sanctions provider; all proposed migrations unapplied; no alert owner; nothing exercised on a real device, a real database or against VFD.
8. Can Phase 3 be declared closed? No. Local engineering is complete for everything currently authorised. Operational and real-money readiness are not established.

## W36 FINAL COMPLETION ASSESSMENT (11 Dec 2026): Phase 3 is NOT closed; all independently actionable local engineering is complete

### 1. Corrections implemented this cycle (local, uncommitted)
- Cross-server duplicate sanctions-case prevention: `lib/sanctionsScreening.ts` treats a unique violation (23505) on the flag or case insert as "already recorded" (audited, no failure page, no STR draft); the match key, evidence-text fallback, decided-case and distinct-match behaviour are unchanged.
- Confirmed-outflow evidence: the proposed guard now also refuses moving `updated_at` backwards on a payment that carries evidence (back-dating could have hidden a counted outflow from the caps' `updated_at` prefilter). The UP/DOWN body hash was updated together.
- Migration-confirmation guard decision recorded as accepted (W33 code).

### 2. Verified by focused tests (in-memory engine and simulation only)
- sanctions-duplicate-case-prevention 18 (incl. database-unique-violation race, distinct match, decided case); eight sanctions/FG-12 files 138 passed; typecheck clean.
- sanctions-match-unique-migration 15; removing the status predicate from the index failed 2 tests (file restored byte-identical).
- confirmed-outflow-evidence-guard 16 (adds back-dating cases); with the combined-migrations and counting suites 55 passed.

### 3. Proposed migrations prepared and tested (NONE applied; none in `supabase/migrations/`)
- NEW `20261212100000_sanctions_match_unique.sql` + `.down.sql` (marker `fg12d:v1`; precheck refuses if duplicates already exist; rollback verifies marker and shape, drops only the two indexes, loses no data).
- UPDATED `20261211100000_confirmed_outflow_evidence_guard.sql` + `.down.sql`.
- Earlier prepared: FG-41 (`20261210100000`), FG-30 daily reservation (`20261210110000`), FG-04 (`fg04_record_protection`). Fingerprint placeholders in FG-41 stay by founder decision until a real database supplies them.

### 4. Evidence-forgery protection: the strongest safe local protection, and its limit
Now in the proposed guard: evidence cannot be removed or edited, a flag can only be added to a pending or reversed outward payment in a well-formed shape, a return needs a request plus a different approver, `updated_at` cannot go backwards. Append-only design (R-CO-3, separate evidence table written by a security-definer function with the metadata update right revoked from the API role) was evaluated again and NOT built: it only helps once the API role's table-write privilege on `transactions.metadata` can be removed, which is a role/permission change, not authorised. Residual: a holder of the service role can still write a well-formed flag. Tie to `provider_webhook_events` (signature_verified) is the next step after M3 can show the real schema.

### 5. Founder-gated checklists (nothing activated or installed)
**G1 activation (`requirePinForReplacement`, stays OFF):** (a) founder confirms in writing the list of test phones and that each has the new build; (b) on one phone, a phone-code sign-in from a second phone answers "replacement pending" with no bound phone, and completing through `/auth/device-replacement/replace` with the Login PIN binds the new phone, signs the old one out and applies the 24-hour cap; (c) an older build is checked to confirm the known stuck-at-PIN-screen behaviour is not in the field; (d) founder separately authorises the one-line edit in `deviceReplacementPolicy.ts`; (e) the pinned expected-failure g1 test is flipped to a normal test in the same change; (f) rollback is setting it back to false (no data change).
**Ordinary freeze demonstration (never done):** needs an authorised disposable database with the real schema (M3), the account-status migrations applied there (`20261125120000` and the frozen-ledger guard), a test admin holding `freeze_user`, a test customer account; then `POST /admin/users/:id/freeze`, confirm every money route refuses, confirm the audit row, then unfreeze, and confirm a recorded sanctions match refuses unfreeze.
**Emergency freeze install:** needs a verified off-laptop backup (M1) and M2 approval, the proposed `emergency_account_freeze.sql` applied only after `20261125120000`, a rehearsal on the disposable database, an accountable named alert recipient, and a call of `POST /admin/users/:id/emergency-freeze` on a test account showing the freeze, the evidence row, no release function and a delivered alert.
**Recovery (forgotten PIN, lost phone):** approved principle is identity review, an independent contact-channel confirmation and knowledge of the requesting phone or device; phone number or SMS alone is insufficient. Missing today: an approved independent contact channel, a second independent reviewer, counsel's position, and the review-only safeguard still blocks approval. `allowUnboundRecoveryRequests` stays false. Not operational.

### 6. FOUNDER DECISION DOCKET (only decisions that cannot be settled by policy or safe implementation)
| # | Existing condition | Risk | Recommended decision | If accepted / declined | Blocks Phase 3 closure |
|---|---|---|---|---|---|
| 1 | G1 built, switch OFF | A phone code alone can bind a new phone (24-hour N20,000 cap only) | Activate after the checklist above | Accepted: takeover needs the PIN. Declined: risk stays | Yes |
| 2 | G4: rejecting one phone's recovery request blocks another phone's | Legitimate recovery blocked | Approve a narrow fix scoped to the same claimant phone | Accepted: I implement and test it. Declined: stays pinned | Yes (WS2) |
| 3 | FG-38: the email accepted for money features may not serve recovery | Customer cannot recover | Use the same verified email for both; counsel confirms wording | As above | Yes (WS2) |
| 4 | Return-operation permission has no holder | Confirmed outflows can never be returned | Name two independent holders (founder plus one independent person; I invent none) | Without holders the operation stays unusable | No (operational) |
| 5 | Two customer notifications promise steps that do not exist (SR-17, SR-19, SR-18 area) | Misleading customers | Approve rewording to "contact support" until the process exists | Accepted: I edit the templates (frozen files, so this approval is needed). Declined: promise stays | Yes (WS6) |
| 6 | FG-22: no restriction-linked review request route | Published review promise unkept | Do not build a route now; approve policy wording that points to support (same as 5) | As 5 | Yes (WS6) |
| 7 | Cancel, redeem and dispute routes unguarded | Low (no money moves) | Leave as is; migration is admin-led | Nothing changes | No |
| 8 | Appoint the AML/compliance owner (FG-16) and an alert owner and channel (FG-11, FG-39) | Alerts reach no accountable person | Founder names the people and channel | Without them monitoring is not operational | Yes (WS5/WS6) |
| 9 | FG-18 sanctions, PEP, adverse-media provider | No live screening: re-screening reports failure by design | Select a provider (needs the founder and a contract) | Without it sanctions cannot be live | Yes (WS5) |

**Counsel and regulator questions (external, unavoidable):** (1) FG-14 and FG-28: suspicion-report and sanctions freeze, report and look-back duties and timelines; (2) FG-17: whether the CBN automated-AML standards apply to CHiUBA at its stage; (3) FG-26 and FG-27: first-24-hour limits for new accounts, and opt-out and own-limit rules; (4) FG-22: automated-decision, contest and complaint wording; (5) FG-31 and FG-32: data-protection officer statement and related notices; (6) FG-38: recovery eligibility and the 72-hour wait. FAD-09 and FAD-10 stay with the founder.

### 7. Reconciled workstream status
| WS | Local engineering | Database/device verification | External/provider | Closed? |
|---|---|---|---|---|
| WS1 sensitive actions | Complete for authorised scope (guards, 15-route inventory, migration-confirm guard) | None done: no phone or database | None | No: verification outstanding |
| WS2 takeover and device | G1 built but OFF; G4 and FG-38 fixes unapproved | None | Counsel, second reviewer, contact channel | No |
| WS3 money integrity | Caps, confirmed-outflow counting, return operation, evidence guard complete locally | Four migrations unapplied; nothing run against VFD | VFD | No |
| WS4 data integrity | Eight proposed migrations prepared and tested in memory | None applied; no verified backup | None | No |
| WS5 AML and sanctions | FG-12, duplicate prevention complete locally | Not run on a database or provider | Provider, counsel, alert owner | No |
| WS6 legal and operational | Nothing further implementable without decisions | n/a | Counsel, regulator, founder | No |

### 8. Remaining verification and blockers
- Database/device: every proposed migration (backup gate, then a disposable-database rehearsal); G1 on real phones; freeze and recovery end to end.
- External: counsel, regulator, VFD, sanctions provider, second reviewer.
- Operational blockers: no verified backup (M1, founder-controlled; M2 and M3 need separate approval); recovery unavailable; freeze undemonstrated; emergency freeze not installed; no live sanctions provider; no alert owner; nothing proven on a real device, real database or VFD.
- **Can Phase 3 be declared closed? No.** Local engineering for everything authorised is complete. Database, device, provider and operational verification and the decisions above are outstanding, and CHiUBA is not ready for real money.

## W37 DISPOSITION (12 Dec 2026): engineering closure per workstream, kept separate from operational readiness and real-money authorisation

**Implemented this cycle (local, uncommitted):** G4 narrow correction as proposed migration `20261212110000_recovery_rejection_per_phone` + DOWN (cooldown after a rejection is per customer, kind and requesting phone; the one-open-case competing rule is unchanged, so a swapper who asks first still blocks the genuine phone while their case is open); truthful wording for SR-18, SR-19 and the recovery acknowledgement; the decisions and the Pre-Launch Activation Register in the decision register. **Not implemented, by design:** FG-38 alignment (depends on counsel's eligibility decision); FG-22 route (decided not to build).
**Tests:** g4-rejection-per-phone-migration 11 (previous function loaded from the real applied migration text; before/after proven), g4-competing-recovery-requests 10 (+2 todo; the invariant is now a passing test), truthful-restriction-and-recovery-copy 5, with sanctions-match-unique-migration and the guard inventory 21 passed; typecheck clean; earlier W36 batches unchanged. All in-memory/simulated.
**Dependencies and activation:** see the Pre-Launch Activation Register (Parts A and B) in the decision register. Nothing is activated or applied.

| WS | Engineering acceptance status | Implementation and test evidence | Outstanding operational verification | Exact external dependency | Engineering closure justified? |
|---|---|---|---|---|---|
| WS1 sensitive actions | Authorised scope met | Guards on 15 group routes, money routes, migration-confirm route; inventory, guard and migration-guard tests | Real phone and database runs | None | YES for authorised scope; the unguarded cancel, redeem, dispute routes are by recorded decision |
| WS2 takeover and device | NOT met: G1 correct but OFF by design; FG-38 alignment and recovery service not built | G1 tests with the switch on; G4 migration and tests; truthful copy | G1 on real phones; recovery end to end; freeze demonstrated | Counsel (FG-38, wait period), second reviewer, contact channel | NO: FG-38 and the recovery service remain open engineering acceptance criteria |
| WS3 money integrity | Met locally | Caps, confirmed-outflow counting, two-person return, evidence guard incl. no back-dating; 35, 11, 16 tests and parity suites | Four migrations on a real schema; VFD runs; residual: a service-role holder can write a well-formed flag | VFD; role change decision for append-only evidence | YES for local engineering, with the stated residual |
| WS4 data integrity | Met locally for authorised scope | Prepared migrations FG-41, FG-30, evidence guard, FG-04, sanctions indexes, G4; combined and per-migration tests | Apply and rehearse on a disposable database; verified backup | None beyond M1 to M3 | YES for preparation; NOT applied anywhere |
| WS5 AML and sanctions | Local scope met (FG-12, duplicate prevention in app and proposed index) | 138 sanctions/FG-12 tests; 18 duplicate-case; 15 index | Race test on a real database; live provider run | Provider, counsel (FG-14, FG-28), AML and alert owner | YES for local engineering; live screening cannot exist without a provider |
| WS6 legal and operational | Not met: counsel and founder inputs missing; FG-22 route deliberately not built | Interim wording corrected; decisions recorded | Counsel sign-off; regulator answers | Counsel, regulator, founder (FG-16 owner, FG-17, FG-26, FG-27, FG-31, FG-32) | NO |

### Final statements
- **Can Phase 3 ENGINEERING close?** Not yet, and not honestly across all six. Engineering acceptance is justified for WS1, WS3, WS4 and WS5 on their authorised local scope (with the residuals above). It is NOT justified for WS2 (FG-38 alignment and the recovery service are unbuilt because they wait on counsel) or WS6 (counsel and founder inputs).
- **Operationally ready?** No. No verified backup, nothing applied, rehearsed or demonstrated on a database, device or provider; recovery unavailable; freeze undemonstrated and the emergency freeze not installed; no sanctions provider; no alert owner; no named reconciliation holders.
- **Real-money authorised?** No. CHiUBA is not approved to hold real money.

## W38 FINAL ASSESSMENT (13 Dec 2026)
**No new engineering was implemented.** I re-read WS2 and WS6 for any independently implementable, authorised correction: none exists. WS2's open items are G1 (switch OFF by design, needs real phones and your authorisation), FG-38 and recovery (counsel), FG-34 (your decision plus a scoped read-only credential) and the recovery reviewer. WS6's items (FG-14, FG-16, FG-17, FG-22, FG-26, FG-27, FG-30 report, FG-31, FG-32, FG-10) are founder, counsel, regulator or VFD inputs. The W37 closures for WS1, WS3, WS4 and WS5 are preserved with no contradicting evidence.
**Activation register review:** five items were missing and are added (FG-03 migration and its later route switch, frozen-debit consumption, scheduler, production readiness items, application deployment); ordering corrected (deploy the build before migrations; sanctions index only after the build that handles 23505; apply order; fingerprint prerequisite; freeze prerequisites). Details in the decision register (W38 section). Part C there is the single consolidated blocker register.
1. **Engineering workstreams closed (authorised local scope):** WS1, WS3, WS4, WS5.
2. **Open and why:** WS2 (FG-38 alignment and the recovery service are unbuilt pending counsel; G1 needs activation and real phones; FG-34 needs your decision); WS6 (counsel, regulator, VFD and founder inputs; FG-22 route deliberately not built).
3. **Approved local engineering unfinished:** none.
4. **Preventing full Phase 3 closure:** Part C of the decision register: counsel's FG-38 answer and your FG-34 decision (WS2 engineering); the WS6 founder, counsel and VFD inputs; the named owner, reviewer and holders.
5. **Operational and real-money blockers:** no verified backup (M1) and no M2 or M3; no migration applied or rehearsed; G1 not verified on real phones; recovery unavailable; freeze undemonstrated and emergency freeze not installed; no live sanctions provider; no alert owner, release holders or reconciliation holders; VFD untested; production secrets and deployment untouched.
**Phase 3 is not closed.** CHiUBA is not operationally ready and not authorised for real money.

## W39 (14 Dec 2026): continuous development programme: what was done
- Implemented (local, uncommitted, IMPLEMENTED — NOT VERIFIED): the ownership and independent-approval abstraction `lib/responsibilityRoles.ts` and the proposed append-only `responsibility_assignments` migration with DOWN; tests 18 and 8; typecheck clean. Not wired to any route; not applied.
- Documented only: `CHIUBA_COUNSEL_QUESTION_REGISTER.md` and `CHIUBA_VFD_QUESTION_REGISTER.md` (all questions OPEN, none sent); founder ownership assignments in the decision register; activation register item A29.
- WS2 remains OPEN (G1 OFF, FG-38 and recovery pending counsel, FG-34, recovery reviewer, freezes undemonstrated). WS6 remains OPEN (counsel, VFD, founder inputs; FG-22 route not built). No workstream was closed or reopened this round; no existing closure was weakened.
- Scope flag for the founder: the code still contains the Emergency Fund (3% skim on contributions, debt mechanism). If V1 excludes it, that is a product-scope decision; nothing was changed.

## W40 (14 Dec 2026): V1 scope enforcement, TestFlight preparation, ownership-layer review, Phase 3 disposition

### Emergency Fund isolation (V1 scope): IMPLEMENTED, NOT VERIFIED on a real database
Details and the remaining wording and database items are in the decision register ("V1 scope enforcement"). Files: `lib/groupAccounts.ts`, `lib/productionReadinessGate.ts`, `lib/payoutEngine.ts`, `lib/groupOwnership.ts`, `routes/groups.ts`, `src/lib/v1Scope.ts`, two screens, `src/content/faq.ts`. Tests: contribute-route 28 (including 4 V1 tests), business-state-error-handling 25 (including 2 V1 payout tests), v1-emergency-fund-scope 7, plus the 83 payout, renewal, rotation and migration tests, all passing; the older tests that describe the 97/3 split now set the switch on explicitly.

### TestFlight journeys (mock provider; all results are in-memory or simulated; nothing was run on a device, a hosted database or a live provider)
| # | Journey | Present in app and server | Tested (this run) | Failed or incomplete | Mock-only or external | Exact remaining blocker |
|---|---|---|---|---|---|---|
| 1 | Install and onboarding | Screens GetStarted, Welcome, VerifyNumber, Login, LoginHelp; server onboarding routes | J1: 14 files, 368 passed | None found | SMS delivery is a provider; no real SMS tested | Real device; SMS provider (Termii or similar) not engaged |
| 2 | Identity and KYC | VerifyIdentity, LivenessCheck, BvnNin; KYC boundary (mock provider) | J1 (kyc-stage7-8-integrated) | None found | KYC is mock-only in tests; VFD KYC specification confirmations (VR-15 to VR-18) | Real liveness and BVN/NIN run on a device against VFD |
| 3 | Login PIN and Transaction PIN | CreatePin, EnterPin, UpgradePin, ChangePin, Security screen, TransactionAuthHost | J1 (pin-routes, pin-flow-app, pin-protection, pin-verifier, two-pin-units, transaction-auth-policy, recent-pin) | None found | Biometric confirmation not device-verified | Real device |
| 4 | Device binding and sessions | Server binding, signing, replacement (G1 OFF), recovery OFF; LostNumber screen | J1 (first-device-binding, device-replacement-app, phone-change) | G1 not activated by design; recovery unavailable | Needs real phones | G1 real-phone run; hosted session-row check for R2 |
| 5 | Wallet and balance | Home, Activity, TransactionDetails, Receipt, DownloadStatement | J2 and J3 (statements) | None found | Balances are mock-provider; real bank reconciliation absent | VFD statements and a hosted database |
| 6 | Internal transfers | ChiubaTransferScreen, TransferReview, TransferSuccess; limits and new-device cap | J2 (transfer-outcome, idempotency, ledger-rpc, attempt-fail-closed): 7 files, 162 passed, 3 expected-fail | The 3 expected-fails are pinned earlier findings, not new | Cap protections are unapplied migrations | Migration rehearsal (M1 to M3) |
| 7 | Airtime and data | Airtime, Data, ScheduleAirtime screens | J3: 5 files, 178 passed | None found | Provider is mock | VFD live API |
| 8 | Electricity and TV | Electricity, Tv screens | J3 (bills-journey) | Biller verification is not a real provider check (carry-forward) | Mock provider | VFD live API |
| 9 | Existing-group migration | Backend workflow complete; confirm route guarded; NO customer screens (admin-led by decision) | J4 (migrated-promotion), W33 guard tests | None (by decision) | Admin dashboard drives it | Admin-led process rehearsal on a real database |
| 10 | ROSCA creation and participation | CreateGroup, AvailableGroups, GroupDetails, GroupInvites, JoinSuccess | J4: 11 files, 241 passed | None found | Invite-link behaviour on phones unverified | Real devices |
| 11 | Contributions, matching, balancing | AddMoneyGroup; duplicate claim; reconciliation engine | contribute-route 28; reconciliation engine and safeguards (J5) | None found | V1 contribution path (two-party transfer) never run on a real database | Disposable-database run (M3) |
| 12 | Payouts and history | GroupDashboard, payout engine, Activity | J4, business-state-error-handling 25 | None found | Real money movement not exercised | Disposable database |
| 13 | Notifications | NotificationInbox; push and SMS channels | J5 (wording tests, mapping) | None found | Push delivery needs a device; SMS provider | Real device; provider |
| 14 | Support and errors | Support screens (tickets, feedback, FAQ); customer error mapping | J5 (customer-app-logic, e2e entry), J2 (customer-error-safety) | None found | Staff side needs a real operator | Support owner |
| 15 | Fraud, security, operational controls | Caps, guards, freeze routes, alerting | Phase 3 suites (earlier) and J1, J2, J5 | Freeze undemonstrated; alert owner and channel not set | Real alert delivery | Ordinary and emergency freeze evidence; alert owner |

**Application defects found (not fixed):** (1) the group dashboard Quick Actions "Transfer", "Save" and (for members) "Airtime" tiles have no action (dead buttons); (2) the in-app legal and policy text has literal placeholders: "[insert launch date]", "[insert Chiuba's registered legal entity name]", "[insert registered address]", "[insert DPO contact email]", "[insert actual hosting region(s)]", "[insert general support contact email]" (Privacy Policy, Group Savings Terms, Consumer Rights, Cookie Policy), visible to testers; (3) Terms and policies still describe the Emergency Fund (see decision register); (4) betting screens exist although betting is not on the V1 journey list (not reviewed). None is a Phase 3 security defect.

### Ownership layer review (`responsibilityRoles.ts`, A29)
Verified by the 18 and 8 tests: the founder can hold the interim owner roles (AML owner, alert owner, DPO if confirmed); holders are read from a history, so a future owner is an assignment with no code change; independent controls need two distinct holders and never accept requester equal to approver; a revoked person stops counting at once; the module grants nothing and is not referenced by any route, so existing admin permissions are not expanded. Limitation recorded: two accounts belonging to the same human cannot be detected by this layer; an identity check at assignment time would be a separate control. No change needed.

### Final disposition (engineering; not operational)
WS1 closed (authorised scope); WS3 closed; WS4 closed for preparation; WS5 closed locally. WS2 OPEN and WS6 OPEN, unchanged and for the same reasons (counsel, VFD, founder, independent people, real devices). The V1 Emergency Fund isolation, the TestFlight journey runs and the ownership review changed no workstream status. **Phase 3 cannot be declared closed. CHiUBA is not operationally ready and not approved for real money.**

## W41 PHASE 3 CLOSURE MATRIX (14 Dec 2026): the closure decision

**Method.** No new audit. I took every finding in this register and classified it; I re-checked the W40 Emergency Fund isolation for local defects (below); I re-ran nothing, because no source changed after the W40 runs (server typecheck clean; contribution, payout, V1 scope and 6 journey batches passed; app typecheck 0 errors in `src/`).

**Classes:** LF locally fixable engineering defect; INV implemented, not verified; FD founder decision or action; EXT external legal or provider dependency; HOST hosted or database dependency; DEV real-device or operational demonstration; IND genuine independent-approval requirement; DEFER deliberately deferred.

### 1. Findings by class (every open finding appears once)
| Finding | Class | State |
|---|---|---|
| FG-35 group authority guards, FG-40 PIN window, migration-confirm guard | INV, DEV | Guards present and tested in simulation; not shown on a phone |
| FG-33 first-phone binding, FG-36 new-phone trust, FG-39 event recording | INV, DEV | As above |
| G1 device replacement | INV, FD, DEV | Built; switch OFF by design; needs phones with the new build and your authorisation |
| R2 hosted session reads | INV, HOST, FD | Built; both stages OFF; needs the hosted session-row check |
| G4 per-phone rejection | INV, HOST | Proposed migration tested in memory; unapplied |
| G4 competing-request block (a swapper who asks first holds the case) | FD, EXT | Recorded open: no policy; counsel CQ-21 to CQ-23 and a reviewer |
| FG-34 legacy customers without server PIN record | FD, HOST | Needs your decision and a read-only count |
| FG-37 takeover risk | INV, FD, IND | Mitigated by the new-device cap and review-only recovery; residual stands until G1 is on and recovery works |
| FG-38 recovery eligibility and waiting period | EXT, FD | Counsel (CQ-19 to CQ-24); verified email proposed, not approved |
| Recovery service; recovery reviewer | IND, EXT, DEV | No second reviewer; recovery unavailable |
| Ordinary freeze demonstration; emergency freeze installation and demonstration | HOST, DEV, FD | Route exists; migrations unapplied; never demonstrated |
| FG-01, 02, 05, 06, 07, 25, 42, caps FG-30 and FG-41, confirmed-outflow evidence | INV, HOST | Local engineering complete; migrations A6 to A8 unapplied; residual: a service-role holder can write a well-formed flag |
| Return operation holders | IND | No holders |
| FG-03, FG-04 database protection | INV, HOST | Proposed, unapplied |
| FG-12 re-screening, duplicate cases | INV, HOST | Local complete; cross-server index unapplied |
| FG-18 live provider, FG-24, FG-28 freeze and look-back, FG-29 | EXT, FD, HOST | No provider; FG-24 needs read-only hosted data; FG-28 needs counsel and VFD |
| FG-11 alert routing and ownership | FD, IND | Founder is interim owner; the channel and escalation are not decided |
| FG-16 AML programme and owner | FD, EXT | Founder interim owner; counsel CQ-01, CQ-05 |
| FG-14 reporting, FG-30 report | EXT, FD | CQ-06 to CQ-08; reviewer |
| FG-17 applicability | EXT | CQ-01, CQ-03; VR-05 |
| FG-22 contest and complaints | FD, EXT | Route not built by decision; published promises need counsel wording (CQ-15) |
| FG-26, FG-27 limits | FD, EXT | CQ-25, CQ-26; VR-13 |
| FG-31 DPO | FD, EXT | Statement of fact needed; CQ-35; placeholders in privacy text |
| FG-32 fraud-report intake | FD, EXT | Founder channel decision; VR-28, VR-30 |
| FG-10 customer messages | INV, EXT | Interim truthful wording done; counsel CQ-12 |
| Emergency Fund (V1 scope) | INV, HOST, FD | Isolated locally (below); legal text alignment is yours and counsel's |
| Ownership layer, assignments migration (A29) | INV, IND | Built, unwired, unapplied |
| Dead Quick Action tiles, legal placeholders | DEFER | Outside Phase 3 and the stated scope of this instruction |
| **Locally fixable engineering defects remaining** | **none found** | |

### 2. W40 Emergency Fund isolation re-check (verification, not a new audit)
Confirmed in source and tests: default off; production refuses it on unless approved; no skim; the two-party contribution path; no cover, no claim stamp and no debt reconciliation; the customer view and app surfaces hidden; no migration or deletion. One more trace made now: `reconciliation.ts` computes the Emergency Fund expected balance from each contribution's own `metadata.emergency_fund_amount` (not a flat 3%); V1 contributions store 0, so a V1 group reconciles to an Emergency Fund of 0 without a false mismatch. The Emergency Fund account is still created with each group and reconciliation still requires it, which is why it is kept. No local defect found. Not shown: the real database accepting the two-party transfer from a member wallet to a group pool (HOST, needs M3).

### 3. Closure matrix
| WS | Engineering acceptance | Status (vocabulary) | Closure condition (evidence that makes it CLOSED — VERIFIED) |
|---|---|---|---|
| WS1 sensitive actions | Met | IMPLEMENTED — NOT VERIFIED | On a real phone and database: each guarded group action refuses without the bound phone, Login PIN, signature and 15-minute proof, and succeeds with them; the migration-confirm route likewise |
| WS2 takeover and device | Not met: FG-38 alignment and the recovery service are unbuilt (counsel) | PARTIAL; BLOCKED — EXTERNAL DEPENDENCY REQUIRED; BLOCKED — FOUNDER DECISION REQUIRED | (a) G1 verified on every test phone and then authorised; (b) G4 migration applied and rehearsed; (c) FG-34 count and routing decided; (d) counsel's FG-38 answers, then build and test; (e) a named second reviewer; (f) end-to-end recovery on a disposable database and real phones; (g) ordinary and emergency freeze demonstrated with evidence; (h) R2 hosted check |
| WS3 money integrity | Met | IMPLEMENTED — NOT VERIFIED | Migrations A6 to A8 applied on a disposable database and rehearsed with real concurrent sessions; V1 contribution path run on that database; VFD confirmed-outflow evidence run; return operation exercised by two named holders |
| WS4 data integrity | Met for preparation | IMPLEMENTED — NOT VERIFIED | M1 complete, M2 and M3 approved; every proposed migration rehearsed UP and DOWN; restore verified |
| WS5 AML and sanctions | Met locally | IMPLEMENTED — NOT VERIFIED; BLOCKED — EXTERNAL DEPENDENCY REQUIRED | Live provider chosen and tested on test names; cross-server index rehearsed; named owner receiving a real test alert; release holders; counsel on FG-28 |
| WS6 legal and operational | Not met | BLOCKED — FOUNDER DECISION REQUIRED; BLOCKED — EXTERNAL DEPENDENCY REQUIRED | Counsel answers (CQ-01 to CQ-40) and VFD answers (VR-01 to VR-31) recorded; founder decisions on FG-26, 27, 31, 32; DPO statement; published promises reconciled; alert and AML owner confirmed and tested |

### 4. Can Phase 3 be formally closed?
**No.** No workstream meets CLOSED — VERIFIED, because none has the database, device, provider or independent-person evidence its closure condition names. WS2 and WS6 are also unmet in engineering acceptance, and only because of counsel, VFD, founder and independent-person inputs. There is no locally fixable engineering left to do. What prevents closure is on the dependency list below, not in the code.

---

## W41 PHASE 3 EXIT DECISION (11 Dec 2026 session; supersedes the "No" in the W41 matrix only for ENGINEERING closure)

Three concepts kept apart. A = engineering completion (approved local implementation done, focused tests passed, no authorised engineering unfinished). B = phase exit (remaining dependencies transferred to named activation/operational gates, nothing waived). C = production/operational readiness (database, backup, restore, real-device, provider, legal and independent-control evidence plus founder approval). **C is NOT achieved and is not claimed.** No tests were run for this decision; evidence is the W40 runs (J1 368, J2 162+3 expected-fail, J3 178+1 todo, J4 241, J5 181; server tsc clean; app tsc 0 errors in src/) and the W36-W40 focused files.

| WS | A. Engineering | Evidence (simulated / in-memory only) | Not verified | Remaining item belongs to | Evidence required before activation |
|---|---|---|---|---|---|
| WS1 | COMPLETE | guards + migration-confirm tests, route inventory | real phone + database | Activation gate (G1, hosted) | per-action refusal/success on real phone and DB |
| WS2 | COMPLETE for authorised scope; FG-38 build, FG-34 routing, FG-22 route are NOT authorised (decision/counsel), not unfinished work | G4 11 + 10(+2 todo), truthful wording 5 | G1 on phones, R2 hosted, recovery e2e, both freezes | Activation + Founder/Counsel decisions | per Part C addendum rows |
| WS3 | COMPLETE | evidence guard 16, V1 contribute 28, payout 25 | concurrent sessions, VFD outflow run, two-person return | Activation (M3 DB rehearsal) | disposable-DB rehearsal + VFD run + two named holders |
| WS4 | COMPLETE | migration/marker tests, fail-closed tests | M1, M2, M3, restore | Activation (M1-M3) | backup restored; migrations rehearsed up/down |
| WS5 | COMPLETE (mock/local) | duplicate-case 18, unique-index 15 | live provider, cross-server index on DB, alert delivery | Activation + External | provider test-name run; real alert received |
| WS6 | COMPLETE for engineering; responsibilities, counsel, VFD, legal text are not engineering | roles 18 + 8 | CQ-01..40, VR-01..31, DPO statement, FG-26/27/31/32 | Founder / External / Legal gates | answers recorded and applied |

**Ownership correction:** the founder is the current accountable INTERIM owner of AML/compliance and of operational alerts (not unassigned). DPO is not assigned (needs founder statement of fact). Independent roles (recovery reviewer, return, sanctions-release, frozen-debit approvers) stay INACTIVE until genuinely separate authorised people exist; no self-approval.

**Decision:** Phase 3 ENGINEERING may be formally closed (A met for WS1, WS3, WS4, WS5; met for the authorised scope of WS2 and WS6), with phase exit (B) conditional on the founder accepting the transfer of every item above, unchanged, to its activation gate. No dependency removed, weakened or waived; CQ-01..40 and VR-01..31 stay as external dependencies that do not block engineering and each keeps its activation/legal gate. Phase 3 is NOT operationally closed and CHiUBA is NOT production-ready or approved to hold real money. Open founder confirmation: that no approved Phase 3 scope item required a built-and-demonstrated recovery path or installed emergency freeze as an engineering deliverable (the record treats both as operational demonstrations).

---

## W42 WS2 SCOPE VALIDATION AND CORRECTED CLOSURE RECOMMENDATION (supersedes the W41 exit decision for WS2)

Question: were emergency freeze implementation and a functioning recovery service approved Phase 3 engineering deliverables?

| # | Item | Original source | Approved requirement | Implementation status | Dependencies | Evidence required |
|---|---|---|---|---|---|---|
| 1 | Emergency freeze implementation and installation | Decision register, 8 Dec 2026 table: "Emergency freeze: APPROVED: design and implement a narrow auditable route" | Implement the route (approved Phase 3 engineering). Installation is a database change (M1, M2, rehearsal) | IMPLEMENTED: route `POST /admin/users/:userId/emergency-freeze` (`freeze_user` permission) and proposed `supabase/proposed/emergency_account_freeze.sql` with down file; NOT INSTALLED | M1, M2, M3, `20261125120000` first, named alert recipient | Applied on disposable DB, rehearsed up/down |
| 2 | Emergency freeze demonstration | Closure register freeze-demonstration steps | Operational activation | NOT DONE | #1 installed, test admin, test customer | Freeze shown, evidence row, no release function, delivered alert |
| 3 | Recovery policy and eligibility | Recovery approval policy 3 Dec 2026 (FG-38), D4, D5, 8 Dec "Recovery" row | Policy APPROVED. Accepted: in-person ID check; separate independently verified contact before financial features; SMS to existing phone never authorises. NOT decided: which separate contact channel (verified email only PROPOSED, counsel-dependent); no lost-both policy; no second approver named | Policy encoded in `recoveryPolicy.ts`; `APPROVED_CONTACT_CHANNELS` is EMPTY by founder-awaited design | Founder channel decision, counsel, named independent reviewer | Founder decision recorded; counsel answers |
| 4 | Recovery service implementation | D5 and Step 2 (2.3): application-level recovery controls APPROVED and authorised; FG-37: review-only reset is TEMPORARY and "must not ship to real customers as the recovery answer" | Build the controls (approved Phase 3). A working permanent recovery is a pre-launch requirement | IMPLEMENTED to the approved policy (`accountRecovery.ts`, `adminRecovery.ts`, `deviceReplacement.ts`, `lostNumber.ts`, `recoveryPolicy.ts`, G4 per-phone migration proposed), but INOPERABLE by design: while no channel is accepted NO case can be approved or completed. Missing piece = the accepted contact channel (verified-email build is PROPOSED, NOT approved) | Founder channel decision, counsel (FG-38), second reviewer | Channel built after approval; end-to-end rehearsal |
| 5 | Recovery end-to-end demonstration | Closure register | Operational activation | NOT DONE (impossible until #3 channel and a second reviewer exist) | #3, #4, M3, real phones | Full request, review, confirm, access on disposable DB and real phones |

Findings: (1) Freeze implementation WAS an approved Phase 3 deliverable and IS complete; only install and demonstration remain, both operational. (2) The recovery CONTROLS were an approved deliverable and are complete to the approved policy. (3) A FUNCTIONING recovery service was never delivered and is not currently authorised to be: its one missing engineering element (the contact channel) depends on an unmade founder decision and counsel, and was never approved for build. Nothing is waived or transferred away; this is recorded as BLOCKED — FOUNDER DECISION / EXTERNAL, not as complete.

CORRECTION: the W41 exit table called WS2 "COMPLETE for authorised scope" without stating that the approved recovery controls cannot operate. That wording overstated. WS2 engineering is: authorised work COMPLETE, WS2 deliverable (a customer who forgets a PIN or loses a phone can get back in) NOT DELIVERED.

CORRECTED RECOMMENDATION: formally close Phase 3 engineering for WS1, WS3, WS4, WS5, and close the authorised engineering of WS2 and WS6 only as "implemented, inoperable pending founder channel decision, counsel and an independent reviewer". Phase 3 as a whole should not be marked exited until the founder either (a) decides the separate contact channel and authorises its build, or (b) explicitly records that a working recovery service is deferred to a named later gate, with the temporary review-only safeguard remaining on and real customers excluded. No authorised engineering is unfinished today; no engineering is prepared for execution because none is authorised.

---

## W42 FINAL PHASE 3 DISPOSITION (founder decision, option b; 11 Dec 2026) — supersedes the W41 exit and W42 recommendation

**Phase 3: CLOSED FOR AUTHORISED ENGINEERING SCOPE ONLY.** Working customer recovery is deferred to PRA-01 (full list in the decision register). Not operationally closed; not production-ready; not approved to hold real money. No tests run and no new verification claimed; evidence is W36-W40.

| WS | Final status |
|---|---|
| WS1 | Engineering CLOSED; IMPLEMENTED — NOT VERIFIED operationally |
| WS2 | Authorised engineering COMPLETE. Customer recovery outcome NOT DELIVERED: controls implemented but INOPERABLE (no accepted contact channel, no second reviewer); deferred to PRA-01. G1 OFF, R2 OFF, FG-34 open |
| WS3 | Engineering CLOSED; IMPLEMENTED — NOT VERIFIED operationally |
| WS4 | Engineering CLOSED; IMPLEMENTED — NOT VERIFIED (M1 to M3 pending) |
| WS5 | Engineering CLOSED (mock/local); live provider and alert delivery pending |
| WS6 | Authorised engineering scope only CLOSED; counsel, regulatory, VFD, DPO, FG-26/27/31/32 and operational dependencies preserved |

**Freezes (neither is operational):** emergency freeze route implemented, not installed (blocked by M1/M2/M3 and database approval), not demonstrated; ordinary freeze implemented in development, never operationally demonstrated. Temporary review-only reset safeguard remains and is not a recovery service.

All remaining items are carried in PRA-01 and the existing activation register; none removed, weakened or waived.

---

## W43 CONSOLIDATED FRAUD & AML EXECUTION PROGRAMME (PHASES 4-8): reconciliation and first execution pass

Scope note: no document defines "Phases 4-8" requirement by requirement; the five integrated workstreams below were reconciled against existing registers and code. This pass deep-inspected ONLY the detection -> AML case -> STR chain; other rows rest on existing recorded evidence and were NOT re-inspected. No thresholds, severities or fraud policy changed. PRA-01 stays outside; recovery stays deferred; G1/R2 OFF.

**DEFECT FIXED (IMPLEMENTED, TESTED LOCALLY, not verified operationally) — `backend/src/lib/fraud.ts` `evaluateForAml`:** (1) every re-detection of the same pattern after a money movement opened another AML case and another STR draft (the flag de-duplication did not cover the case); now an UNDECIDED auto-escalated case for the same pattern set at the same or higher priority is recognised, nothing new opens, original evidence untouched, suppression audited (`aml_case_duplicate_suppressed`), per-customer in-process lock, lookup failure never suppresses recording; a higher priority or different pattern set still opens its own case; decided cases do not block. (2) the STR draft was attached to "the customer's latest AML case" (could be a different case, e.g. a sanctions case); now attached to the case the call created, and if the id cannot be read back no STR is attached and `str_generation_failed` is audited. Residual: cross-server concurrency is guarded only in-process (a database unique index would need a migration: not proposed, needs approval).

| Requirement | Class | Existing evidence / note |
|---|---|---|
| Detection: event/rule execution, flag de-duplication (24h) | EXISTING — NOT VERIFIED | `fraud.ts` `triggerFraudCheck`, `recordDetection`, `recordLead`; simulated tests only |
| Detection: duplicate AML case / STR attribution | FIXED this pass — TESTED LOCALLY | `aml-case-duplicate-and-str-attribution.isolated.test.ts` (12) |
| Detection: thresholds (velocity 10/h, structuring 45k-49,999 x3, escalate at severity 3) | EXISTING; unsupported-threshold review BLOCKED — FOUNDER DECISION | policy not changed here |
| Detection: monitoring visibility of detector failures / lost events | PARTIALLY IMPLEMENTED | fire-and-forget `triggerFraudCheck` callers swallow errors to console; no audited failure record. NOT changed: needs founder decision on alert policy |
| Sanctions escalation, duplicate-case prevention, fail-closed outage | EXISTING — NOT VERIFIED | W32/W36 tests; live provider BLOCKED — EXTERNAL |
| Restrictions / holds / route refusals; release authority | EXISTING — NOT VERIFIED | fg05, restricted-customer-route-refusals, release-hard-stops, frozen-debit tests |
| AML case management, evidence preservation | EXISTING — NOT VERIFIED; DB protection DEFERRED TO PRE-LAUNCH ACTIVATION | aml-case-routes, `20261204100000_aml_case_evidence` proposed, unapplied |
| Customer appeals / complaints route | PARTIALLY IMPLEMENTED; FG-22 review route deliberately NOT built | founder decision |
| STR generation, failure recording | EXISTING — NOT VERIFIED | `compliance.ts` `generateStr`, str-generation-failure test |
| STR missed-draft detection (case exists, draft failed) | GENUINELY MISSING (not built: needs scheduler wiring / alert policy; failure is audited + ops-alerted today) | recommended next engineering item |
| STR filing, deadline, regulator-specific obligations, FG-15 two-person | BLOCKED — FOUNDER DECISION / EXTERNAL (counsel CQ register) | nothing submitted or sent |
| Governance: role abstraction, separation of duty | EXISTING — NOT VERIFIED | `responsibilityRoles.ts`; no independent holders exist |
| DPO, independent reviewer, second approver, provider commitments | BLOCKED — FOUNDER DECISION (nothing invented) | |
| Recovery / freeze boundaries | DEFERRED TO PRE-LAUNCH ACTIVATION (PRA-01) | neither freeze operational |
| Integrated assurance scenario matrix | PARTIALLY IMPLEMENTED: scenarios above covered by existing simulated tests; a single end-to-end matrix is not built; nothing real-device/hosted/provider | |

Focused evidence this pass: new file 12/12; regression batch 10 files, 124 passed (str-generation-failure, aml-case-routes, fraud-flag-resolve-integrity, sanctions-match-handling, sanctions-duplicate-case-prevention, wave7, sanctions-match-authority, fg12-rescreening-behaviour, stage3b-r4-r5, audit-unit); server tsc clean. Simulated only.

---

## W44 DETECTION RELIABILITY AND ASSURANCE PROGRESSION (builds on W43; thresholds, severities and escalation policy unchanged)

**W43 fix preserved** (duplicate-case suppression, STR attached to the created case, original evidence, higher-priority / different-pattern escalation, failed lookup never suppresses): re-run in the regression batch below.

**IMPLEMENTED, TESTED LOCALLY (not operationally verified):**
1. **Cross-server AML duplicate protection:** PROPOSED, UNAPPLIED `supabase/proposed/20261214110000_aml_case_auto_unique.sql` (+ `.down.sql`), marker `aml1:v1`, index `uq_aml_cases_auto_undecided_key` on `(user_id, metadata->>'amlKey')` for undecided fraud-detection cases. The key (sorted patterns + `|p<priority>`) is computed by the application (`fraud.ts`); a higher priority is a different key so a legitimate escalation is not suppressed; decided cases leave the index; historical rows without a key and sanctions cases are outside it; precheck refuses if duplicates already exist (a person decides; nothing deleted). Application treats 23505 as "already recorded" (no second case, no STR draft, audited). Prerequisites: M1, M2/M3 approval, verified backup, disposable-database rehearsal up and down. PGlite proves the index refuses a duplicate; it cannot show two sessions racing.
2. **STR idempotency:** `generateStr` now refuses a second draft for the same AML case (any existing draft counts, even dismissed); a failing lookup never suppresses drafting.
3. **Missed STR drafts:** `backend/src/lib/strReconciliation.ts` `reconcileMissingStrDrafts()` finds undecided (open / investigating / escalated), auto-escalated cases at priority >= 4 with no `str_reports` row and re-drafts against that case (audit `str_draft_reconciled`); unreadable data is reported as an error, never as "nothing missing"; detect-only mode available. **NOT SCHEDULED, nothing filed or sent.**
4. **Silent detector failures:** `backend/src/lib/detectorFailure.ts`. The five failure points that were console-only (the `triggerFraudCheck` catch, the lead-check catch, flag write, risk-signal write, AML case write, STR generation catch) now write an audit row `fraud_detection_failed` (customer id, stage, error truncated to 200 chars) and send the EXISTING operations alert, throttled to one per stage per 15 minutes with a missed count; the page carries no customer identifier; a failing audit still pages; neither can throw into the caller. Alert DELIVERY is NOT verified.

**FOUNDER DECISIONS REQUIRED (exact):**
- D-W44-1: cadence for running `reconcileMissingStrDrafts` (and who is paged when it finds something). Until decided it is unscheduled and the missed-draft gap stays OPEN operationally. Assumption to confirm: a case a person has CLOSED is a decision and is never re-drafted.
- D-W44-2: who receives detector-failure pages and the escalation (today: the existing active-admin list); confirm or change the 15-minute throttle (a default chosen to mirror the sanctions-outage window, not an approved policy).
- D-W44-3: approval of M1, M2, M3 and of applying `20261214110000` after rehearsal.
- Counsel/founder: STR filing deadline and two-person filing (FG-15): unchanged, nothing invented.
- RESIDUAL (not proposed): a database unique index on `str_reports(risk_reference_id)` would make STR idempotency cross-server; it touches the record-protection area (fg04) and needs its own approval. Until then STR idempotency is lookup-based (a rare cross-server race could still make two drafts, which are reviewable, not lost).

**SHARED SCENARIO MATRIX (begun; existing tests reused, none duplicated):**

| Scenario | Requirement | Implementation | Existing test evidence (simulated) | Remaining gap | Operational proof required | Launch-blocking |
|---|---|---|---|---|---|---|
| Repeat detection | one undecided case per pattern set | `fraud.ts` `evaluateForAml` | aml-case-duplicate-and-str-attribution (14) | cross-server needs index | rehearsal of `aml1:v1` with two real sessions | Yes (until applied) |
| Sanctions repeat match | no duplicate flag/case/STR | `sanctionsScreening.ts` | sanctions-duplicate-case-prevention, sanctions-match-unique-migration | index unapplied; no live provider | provider test-name run; index rehearsal | Yes |
| Failed / lost detector run | durable record + page | `detectorFailure.ts` | detection-reliability (14) | recipients, delivery unproven | real alert received by a named person | Yes |
| STR draft fails or is lost | draft exists for every critical case | `generateStr`, `strReconciliation.ts` | str-generation-failure, detection-reliability | unscheduled; D-W44-1 | scheduled run found and repaired a seeded gap | Yes |
| STR review / filing | human review, no auto-submit | admin STR routes | str-report-routes, view-audit | FG-15 one person can escalate and submit; deadlines unanswered | counsel answers; two named holders | Yes |
| Restriction bypass attempt | restricted customer cannot move money | route guards | restricted-customer-route-refusals, fg05-restriction-scope, release-hard-stops | real DB / device | refusal shown on a disposable DB | Yes |
| Release and approval separation | release needs authorised distinct holders | `responsibilityRoles.ts`, frozen-debit routes | responsibility-roles, frozen-debit-routes, confirmed-outflow-evidence-guard | no independent holders exist | two named holders exercise a release | Yes |
| Case investigation, evidence | evidence not editable | AML case routes, evidence migration (proposed) | aml-case-routes, aml-case-evidence-migration | migration unapplied | applied + rehearsed | Yes |
| Customer complaint / appeal | route to a human | support tickets; FG-22 review route NOT built (founder decision) | fg22-published-times-sla | no appeal route by decision | founder/counsel decision | Yes (counsel) |
| False positive / false negative rates | thresholds justified | FRAUD_CONFIG thresholds | none (no evidence base) | thresholds unsupported by data; changing them needs founder approval | measured on real or rehearsal data | Yes (decision) |
| Recovery and freeze boundaries | not operational | recovery controls inoperable; freezes not installed | recovery-policy, wave8-freeze-routes, admin-freeze-account-authority | PRA-01 | per PRA-01 | Yes |
| Permission separation | `freeze_user`, `review_str` etc. | admin permission taxonomy | admin-permission-coverage | assignments not made | named staff roles | Yes |

**FOCUSED TESTS (all simulated / in-memory engine; none real-device, hosted, provider or operational):** new `aml-case-auto-unique-migration` 11, `detection-reliability` 14, AML duplicate/attribution file now 14 (2 added); regression batch of 14 files, 172 passed (incl. str-generation-failure, aml-case-routes, str-report-routes, view-audit, proposed-migrations-combined, sanctions tests, fg12, stage3b-r4-r5, audit-unit); server tsc clean.

**OTHER WORKSTREAMS (no repeat discovery):** no further independent locally-actionable defect was identified in intervention, regulatory reporting or governance beyond the items above; their remaining items are founder, counsel, independent-person or operational (rows above). Not exhaustively re-inspected this pass.

---

## W45 INTERVENTION, REGULATORY OPERATIONS AND ASSURANCE (builds on W43/W44; nothing there undone)

**Fixed (IMPLEMENTED, TESTED LOCALLY):** (1) a detector-failure page that REACHED NOBODY started the 15-minute quiet window, so the next failure was suppressed; it now does not, and an undelivered page is audited (`fraud_detection_alert_undelivered`). (2) STR-generation-failure pages had the same blind spot; an undelivered page is now audited (`str_generation_alert_undelivered`). (3) W44 STR reconciliation: tests now pin that a case a person has decided (closed, cleared, dismissed, resolved, false_positive, or closed after a failed draft) is NEVER re-drafted and its decision history is untouched; eligibility rules unchanged.

**Operating procedure:** `docs/CHIUBA_AML_STR_AND_INTERVENTION_OPERATING_PROCEDURE.md` (DOCUMENTED ONLY; assigned vs permitted vs demonstrated; counsel-dependent deadlines, filing responsibility and two-person rule marked unresolved). New gaps recorded there, none built: G-W45-1 STR submission reference lives only in the audit trail (needs an additive column; migration approval); D-W45-1 STR filing-approver role and FG-15; D-W45-2 STR disposition when a critical case is closed; D-W45-3 no deadline/age alert on drafts; D-W45-4 no incident procedure. FG-22 appeal route stays unbuilt (founder decision).

**Scenario matrix additions (rows 13-18; existing tests reused):**

| Scenario | Expected outcome | Existing test evidence (simulated) | Remaining gap | Operational demonstration | Launch-blocking |
|---|---|---|---|---|---|
| Staff decides a case while another staff also decides | second decision refused, nothing overwritten | aml-case-routes (compare-and-set) | real DB concurrency | two sessions on a rehearsal DB | Yes |
| Decided case reassigned / reopened | refused with a code | aml-case-routes | none locally | n/a | No (local) |
| STR reviewed and submitted by the same person | works today (KNOWN LIMIT, FG-15) | str-report-routes | rule undecided | two named holders after counsel | Yes |
| Critical case closed with a draft or missing draft | currently no STR disposition required | none (gap, D-W45-2) | decision | procedure exercised | Yes (decision) |
| Alert page reaches nobody | no quiet window, trace recorded | detection-reliability | delivery to a named person unproven | real test alert | Yes |
| Sanctions provider outage vs real match | outage pages, never held as a match | sanctions-fail-closed, sanctions-production-safety | no live provider | provider test-name run | Yes |

**Focused tests:** `detection-reliability` now 18 (4 added this pass); with `str-generation-failure` 21 passed together; regression batch below.

---

## W46 REMAINING AUTHORISED WORK ACROSS THE FIVE WORKSTREAMS (W43-W45 preserved; thresholds, sanctions policy, STR eligibility and approval boundaries unchanged)

**Own-error disclosure:** `EMERGENCY_FUND_ENABLED` (my W40 change) was registered in the production gate but NOT documented in `docs/launch/CHIUBA_LAUNCH_TRIGGER_REGISTER.md`, so `trigger-register.isolated.test.ts` would have failed; I had not run it in W40. Found while adding the new switch; both rows are now documented and the test passes.

**WS1 Detection (IMPLEMENTED, TESTED LOCALLY; NOT VERIFIED):**
- Undelivered-page retry verified: a page that reaches nobody does not start the quiet window, the next failure pages again, and the undelivered page is audited (`detection-reliability`, 3 tests).
- NEW: scheduled missed-STR-draft reconciliation `str_draft_reconciliation` and missed-run watchdog `str_draft_reconciliation_watchdog` on the EXISTING scheduler (`lib/strReconciliation.ts`, `lib/scheduler.ts`). INERT by default: both report status "skipped" unless `STR_RECONCILIATION_ENABLED` is "true"; production refuses the switch unless approved (production gate + launch trigger register). A failure, an unreadable data source, a gap surviving a re-draft, or a missed/never-completed run FAILS the job and pages through the existing essential-job page (added to `ESSENTIAL_JOBS`). A skipped run proves nothing. Human-closed cases remain excluded. **Cadence (hourly run, 6-hour watchdog window, cron minutes) is a PLACEHOLDER pending D-W44-1.**
- Independently detectable and recorded: detector failure (audit row `fraud_detection_failed`); alert not delivered (`fraud_detection_alert_undelivered`, `str_generation_alert_undelivered`); missed scheduled execution (watchdog); reconciliation failure (job failure). **Not independently detectable:** the failure of the essential-job page itself and of the audit store (both would be silent; the console is the last resort). That needs a founder-chosen out-of-band channel.
- **Threshold calibration evidence required (no thresholds invented or changed):** velocity (10 outgoing transactions in 1 hour), structuring (3+ transfers of N45,000 to N49,999 in 24 hours), abnormal spike, and escalation at severity 3 each lack a recorded evidence base. To calibrate: (1) per-segment baseline activity from real or rehearsal cohorts; (2) labelled outcomes (case dispositions: true or false positive) from real review; (3) the founder's accepted false-positive and false-negative tolerance and review capacity; (4) counsel's typologies and any regulatory thresholds. Any change then needs founder approval.

**WS2 Intervention (IMPLEMENTED, TESTED LOCALLY; NOT VERIFIED):**
- Verified in the existing tests (no change): assign, resolve (cleared / escalated / closed), compare-and-set, decided cases not reassigned or reopened, original evidence preserved and decisions appended to `decision_history`.
- Gap confirmed in code: a critical case can be cleared or closed while its STR stays draft or pending_review. Smallest safe options: (A) visibility only; (B) block closure until the STR is disposed (policy); (C) auto-dismiss the STR (policy, risky). **Implemented only (A):** the resolve response now lists open STR reports with a note and leaves an audit row `aml_case_decided_with_open_str`; nothing is blocked or changed; a failed lookup never affects the decision (4 tests in `aml-case-routes`). B and C await D-W45-2.
- Sanctions fail-closed and restriction/release controls untouched; re-run in regression.
- Evidence protection: still blocked by unapplied `20261204100000_aml_case_evidence` and FG-04 (`fg04_record_protection.sql`): until applied, protection is application-level only. No independent approvers were created.

**WS3 Regulatory (IMPLEMENTED, TESTED LOCALLY; NOT VERIFIED):** flows confirmed: draft (one per case) -> review (escalate or dismiss) -> mark-submitted only from pending_review; the case link is `risk_reference_id`; CHiUBA records a person's statement of filing and transmits nothing. **G-W45-1 prepared, UNAPPLIED:** `supabase/proposed/20261214120000_str_submission_reference.sql` (+ `.down.sql`): one nullable column `submission_reference`, marker `strref:v1`; refuses to run if the FG-04 protection already exists; rollback refuses if any report holds a reference. **New finding (ordering):** the proposed FG-04 trigger allows only a fixed list of decision columns to change on `str_reports`, so as written it would REFUSE any write of this column. Required order: apply the column BEFORE FG-04, THEN founder-approve an FG-04 revision adding `submission_reference` to the allowed list and to the submit transition (set once with the submitter and time, never changed); only after both are settled may the route write the column. The route is NOT changed (writing a missing column would fail the whole submission). No deadline, retention, two-person or notification rule was implemented.

**WS4 Governance (DOCUMENTED; nothing demonstrated):** assigned (founder, interim: AML/compliance owner and alert owner), software permission (`manage_aml_cases`, `review_str`, `freeze_user`), independent approval requirement (STR filing approval separation FG-15; sanctions release and frozen-debit two holders; recovery reviewer) and demonstrated capability (none) are kept distinct in `CHIUBA_AML_STR_AND_INTERVENTION_OPERATING_PROCEDURE.md`. No person appointed; independent roles inactive.

**Open founder decisions (unchanged):** D-W44-1 cadence and recipient (now also the placeholder values above); D-W44-2 detector-failure recipient and throttle; D-W45-1 STR filing-approval role; D-W45-2 critical-case closure and STR disposition (options A/B/C above; only A built); D-W45-3 draft-age alert; D-W45-4 incident ownership and procedure; M1, M2, M3; DPO statement; AML unique-index and STR idempotency index approvals; FG-04 revision for the submission reference. **Counsel:** FG-15 two-person filing, filing deadline and responsibility, STR retention, regulator and customer notification duties.

**UPDATED 18-SCENARIO ASSURANCE MATRIX (rows 1-12 from W44, 13-18 from W45; W46 changes marked):**

| # | Scenario | Requirement / risk | Implementation | Existing tests (simulated) | New defect / change in W46 | Remaining operational demonstration | Launch-blocking |
|---|---|---|---|---|---|---|---|
| 1 | Repeat detection | one undecided case per pattern set | `fraud.ts` | aml-case-duplicate-and-str-attribution (14) | none | two real sessions vs `aml1:v1` index | Yes |
| 2 | Sanctions repeat match | no duplicate flag/case/STR | `sanctionsScreening.ts` | sanctions-duplicate-case-prevention, -unique-migration | none | provider run; index rehearsal | Yes |
| 3 | Failed / lost detector run | durable record + page | `detectorFailure.ts` | detection-reliability (18) | none | real page to a named person | Yes |
| 4 | STR draft fails or is lost | every critical case has a draft | `generateStr`, reconciliation | str-generation-failure, detection-reliability, **str-reconciliation-job (new, 14)** | scheduled job + watchdog added (inert) | enable after D-W44-1; seeded gap found and repaired; missed run detected | Yes |
| 5 | STR review / filing | human review, no auto-submit | admin STR routes | str-report-routes | G-W45-1 prepared | two named holders after counsel | Yes |
| 6 | Restriction bypass attempt | restricted customer cannot move money | route guards | restricted-customer-route-refusals, fg05 | none | disposable-DB refusal shown | Yes |
| 7 | Release and approval separation | distinct authorised holders | `responsibilityRoles.ts` | responsibility-roles, frozen-debit-routes | none | two named holders exercise a release | Yes |
| 8 | Case investigation, evidence | evidence not editable | AML routes; evidence migration (proposed) | aml-case-routes, aml-case-evidence-migration | none | migration applied + rehearsed | Yes |
| 9 | Complaint / appeal | route to a human | support tickets; FG-22 not built (decision) | fg22-published-times-sla | none | founder/counsel decision | Yes |
| 10 | False positive / negative | thresholds justified | `FRAUD_CONFIG` | none | calibration evidence listed (WS1) | measured data | Yes |
| 11 | Recovery and freeze boundaries | not operational | recovery inoperable; freezes uninstalled | recovery-policy, wave8-freeze-routes | none | PRA-01 | Yes |
| 12 | Permission separation | no self-approval of independent controls | admin permission taxonomy | admin-permission-coverage | none | named staff | Yes |
| 13 | Concurrent case decisions | second refused, nothing overwritten | compare-and-set | aml-case-routes | none | real DB concurrency | Yes |
| 14 | Decided case reassigned/reopened | refused | AML routes | aml-case-routes | none | none locally | No (local) |
| 15 | Same person reviews and submits STR | works today (FG-15 limit) | STR routes | str-report-routes | none | counsel; two holders | Yes |
| 16 | Critical case closed with open STR | visible, nothing blocked | resolve route | **aml-case-routes (+4)** | visibility added (option A) | policy D-W45-2 | Yes (decision) |
| 17 | Alert page reaches nobody | no quiet window, trace recorded | `detectorFailure.ts`, `compliance.ts` | detection-reliability | none | real test alert | Yes |
| 18 | Provider outage vs real match | outage pages, never a match | sanctions screening | sanctions-fail-closed, -production-safety | none | provider test-name run | Yes |

**End-to-end sequence coverage:** detection -> case -> STR draft -> reconcile -> review -> dismiss/escalate -> decide case is covered by chained existing tests (rows 1, 3, 4, 5, 13, 16); there is no single test that runs the whole chain and none is created for its own sake.

**Focused tests (SIMULATED / local in-memory engine only; none disposable-database, hosted, provider or real-device):** before-change baseline 6 files, 63 passed; after: batch 1 = 14 files, 272 passed; batch 2 = 12 files, 154 passed; new `str-reconciliation-job` 14, `str-submission-reference-migration` 9, `aml-case-routes` +4; server tsc clean.

---

## W42 CORRECTION (11 Dec 2026): verified-email contact channel status

The W42 table rows 3 and 4 and PRA-01 row 4 stated the verified-email channel was "NOT BUILT / NOT APPROVED for build". Wrong: it is BUILT (lib/recoveryEmailChannel.ts, POST /admin/review/recovery-cases/:id/contact-code, tests) and switched OFF pending counsel's confirmation (`counselConfirmedEmailChannel = false`). The W42 conclusion that working customer recovery is not delivered, and the deferral to PRA-01, stand: the remaining blockers are counsel's confirmation, the second reviewer, onboarding email collection, decision notifications, M1-M3 and device verification. Full component table: decision register entry "standing-alert correction and PIN / recovery status reconciliation".

---

## W47 RETURN TO THE FIVE WORKSTREAMS (PIN / recovery carried as a dependency reference only; corrected standing alert and the W42 correction preserved)

**Dependency reference (not reopened):** PIN engineering, device protections, recovery case, lost-phone and lost-number are implemented and tested; the verified-email contact channel is implemented and switched OFF pending counsel; manual contact-code delivery exists; email collection at onboarding, decision/expiry notifications and the expiry sweep are NOT implemented; no second reviewer; G4 unapplied (M1-M3); live liveness external; full recovery deferred to PRA-01. Detail: decision register reconciliation table.

**Classification of this programme's built-but-not-operating items:**

| Item | Class |
|---|---|
| `str_draft_reconciliation` and its watchdog | IMPLEMENTED BUT SWITCHED OFF (`STR_RECONCILIATION_ENABLED`); cadence placeholder (D-W44-1) |
| Detector-failure recording and throttled page | IMPLEMENTED AND TESTED LOCALLY; delivery NOT VERIFIED |
| STR idempotency (lookup-based) and AML duplicate suppression (lookup-based) | IMPLEMENTED AND TESTED LOCALLY; cross-server safety is MIGRATION-DEPENDENT (`aml1:v1` index; STR index not proposed) |
| STR submission reference | MIGRATION-DEPENDENT and ordering-dependent on the FG-04 revision (`strref:v1`) |
| Open-STR visibility on case decision | IMPLEMENTED AND TESTED LOCALLY; the blocking rule is a FOUNDER DECISION (D-W45-2) |
| Page delivery, real scheduled run, real missed-run detection | OPERATIONAL DEMONSTRATIONS outstanding |
| Live sanctions screening | EXTERNAL PROVIDER dependency |

**New evidence (SIMULATED only):** `str-reconciliation-through-scheduler.isolated.test.ts` (5) drives the job and its watchdog through the REAL scheduler (lock, run log, status mapping, essential-job paging): switch off -> both runs "skipped", nothing drafted, nobody paged; switch on -> a missed draft is repaired against its own case and the watchdog sees a completed run; an unrepairable gap -> run "failed" with `STR_DRAFTS_STILL_MISSING`, paged, and still counts as executed; no run in the window -> watchdog "failed" ("missed execution") and paged; a human-closed case is left alone. It confirms the pieces work together on the existing scheduler. It does NOT show a real scheduled run, a real database or a delivered page. Regression with this file: 6 files, 69 passed; server tsc clean. No genuinely new defect was found; one test-fake gap (the fake lacked the `started_at` default the real table has) was a test artefact, fixed in the test.

**Finding recorded, NOT changed (frozen Layer 19 infrastructure; needs approval):** the scheduler's essential-job page (`pageIfEssential`) already forgets a page that reached nobody so the next failure tries again, but, unlike the detector path, it leaves NO durable audit trace that the page was undelivered. Proposal: the same one-line `*_alert_undelivered` audit write. Decision needed because it touches the shared scheduler used by money jobs.

**Matrix row 4 (STR draft fails or is lost):** evidence now includes the scheduler-driven test; remaining operational proof unchanged (enable after D-W44-1; a real seeded gap found and repaired; a real missed run detected; a real page received).

**Open (unchanged):** D-W44-1, D-W44-2, D-W45-1 to D-W45-4, M1-M3, DPO statement, AML unique-index and STR idempotency index approvals, FG-04 revision, scheduler undelivered-page audit approval; counsel FG-15, deadlines, filing responsibility, retention, notification duties; live sanctions provider; independent approvers.

---

## W48 ADVANCING THE FIVE WORKSTREAMS (W43-W47 preserved; scheduler NOT modified; no thresholds, cadence, recipients, throttles or switches changed)

**GENUINE DEFECT FIXED (IMPLEMENTED, TESTED LOCALLY; NOT VERIFIED OPERATIONALLY) — silent detector read failures, `backend/src/lib/fraud.ts`:** the three scored detectors (`checkVelocity`, `checkStructuring`, `checkAbnormalSpike`) read `transactions` and never looked at the error, so a failed read gave `data = null`, was treated as no activity, and returned "nothing suspicious": a false negative with no record. Now each failed read writes an audit row `fraud_detection_failed` (stages `velocity_read`, `structuring_read`, `spike_read`) and the existing throttled page, returns no detection, and the other detectors still run. The spike check's "no recent transaction" (`PGRST116`, no row) stays the normal quiet case and is NOT a failure. Same pass: a risk-profile recompute that could not be written (`risk_profile_write`) and a lead-flag write failure (`lead_flag_write`) were console-only and are now recorded and paged. Outcomes with working reads are unchanged (11 outgoing transactions in an hour still produce the velocity flag and one AML case at severity 3). Also fixed in `detectorFailure.ts`: the ops-alert module is loaded once and shared, so concurrent failures (the detectors run in parallel) all page through the same instance. Evidence: `detector-read-failures.isolated.test.ts` (7). Not shown: real read failures against a real database; a delivered page.

**WS2 realistic sequence (SIMULATED):** `critical-case-to-str-sequence.isolated.test.ts` (3) runs real detection, real STR drafting and the real AML/STR routes in one chain: critical detection -> one case + one linked draft -> repeat detection adds nothing -> assign -> clear with the STR still open (told, audited, nothing blocked or changed, original evidence and draft details untouched, decision history appended) -> the STR is dismissed on its own review without touching the case; a later detection after a human decision opens a NEW case and draft and leaves the old history untouched; a decided case cannot be reassigned or re-decided. Restriction, release, freeze and sanctions suites re-run clean (13 files, 294 passed). No new local defect in intervention. The open-STR blocking or auto-dismissal rule is NOT implemented (D-W45-2).

**WS1 SCHEDULER PROPOSAL (NOT APPLIED; needs founder approval; shared scheduler untouched):**
- *Where:* `backend/src/lib/scheduler.ts`, function `pageIfEssential(jobName, errors)` (the `.then` and `.catch` of the `alertOpsAdmins(...)` call).
- *Change:* when the page reached nobody (`sent.reachedAnyone === false`) or threw, after the existing `lastJobFailureAlert.delete(jobName)`, call a detached `recordUndeliveredJobPage(jobName, reason)` that does `writeAuditLog({ action: "scheduled_job_alert_undelivered", entityType: "scheduler_job", metadata: { jobName, reason } }).catch(e => console.error(...))`. Fields: job name and reason only (`reached_nobody` or `alert_threw`); no customer data, no error text.
- *Effect on paging, retries, execution:* none by construction: the write is detached and not awaited, `pageIfEssential` stays synchronous and returns void, the throttle-forget line runs BEFORE the audit call so the retry behaviour is identical, and job result recording and lock release do not wait on it.
- *If the audit write itself fails:* console error only; the page already went out or was already forgotten; nothing else changes. (The audit store being down is not independently detectable; that remains the out-of-band channel decision.)
- *Regression to run if approved (money jobs go through this path):* `job-alerting`, `scheduler-stop`, `scheduler-locks`, `stranded-recovery`, `reconciliation/engine`, `str-reconciliation-through-scheduler`, plus ONE new test: an essential money job (`ledger_invariants`, `group_automatic_payouts`) that fails while the page reaches nobody -> the run is still recorded "failed", the lock released, an audit row left, and the NEXT failure pages again.

**WS3 submission-reference dependency sequence (no change to the STR routes; filing declaration is not transmission):** (1) M1 verified off-laptop backup; M2 and M3 approved (disposable database with the real schema). (2) Rehearse `20261214120000_str_submission_reference` up and down there, BEFORE FG-04 (it refuses to run after FG-04). (3) Founder approves an FG-04 revision: add `submission_reference` to the `protect_risk_record` allowed list for `str_reports`; make the lifecycle's `pending_review -> submitted` transition set it once together with submitter and time and never change it afterwards; update markers, definition md5 checks, DOWN and tests. (4) Apply order on any database: column first, revised FG-04 second. (5) Only then change `mark-submitted` to write the reference (guarded so it cannot run against a database without the column). (6) Verify on the disposable database with FG-04 active: submission records the reference once; a second write is refused; the audit trail still records the person's statement. No reporting-integrity defect that needs no policy decision was found; the existing routes keep the review-before-submit order, concurrent-decision protection and the case link.

**WS4 reconciliation (assigned / permission / demonstrated; founder is interim AML/compliance and alert owner; no one else named; independent roles inactive):** DOCUMENTED BUT NO EXECUTABLE OR DEMONSTRATED PROCESS: STR review and filing (routes exist; no named reviewer, no deadline process); sanctions release (not built); alert response and acknowledgement (a page exists; no on-call or acknowledgement process); incident management (none); evidence preservation (application-level only until the evidence migration is applied); STR reconciliation (built, switched off); recovery staff review (no reviewer; channel off); both freezes (route exists; ordinary freeze never demonstrated; emergency freeze uninstalled); DPO and data-subject duties (not assigned). EXECUTABLE BY ROUTES BUT NOT DEMONSTRATED WITH A REAL PERSON: AML case handling, STR review, restriction handling.

**ASSURANCE MATRIX additions (rows 1-18 unchanged except as noted; none closed):**

| # | Scenario | Existing / new evidence (SIMULATED) | Remaining operational demonstration | Launch-blocking |
|---|---|---|---|---|
| 3 | Failed / lost detector run | detection-reliability (18) **+ detector-read-failures (7)**: failed reads are now recorded | real read failure and delivered page | Yes |
| 16 | Critical case closed with open STR | aml-case-routes (+4) **+ critical-case-to-str-sequence (3)** | policy D-W45-2; real person | Yes (decision) |
| 19 (new) | Detector read failure treated as "nothing suspicious" | detector-read-failures | real database failure; delivered page | Yes |
| 20 (new) | Critical detection through human decision, end to end | critical-case-to-str-sequence | same chain on a disposable database with real people | Yes |
| 21 (new) | Essential-job page reaches nobody leaves no durable trace (scheduler) | none (proposal only) | approval, then proof | Yes (until approved and shown) |
| 4 | STR draft lost / reconciliation / missed run | + str-reconciliation-through-scheduler (5) from W47 | enable after D-W44-1; real run and page | Yes |

No scenario is closed by a local test.

**Focused tests:** regression batch 18 files, 208 passed; restriction/sanctions/freeze/migration/scheduler batch 13 files, 294 passed; server tsc clean. All SIMULATED or in-memory engine; none disposable-database, hosted, provider or real-device.

**Open decisions and dependencies (unchanged):** D-W44-1, D-W44-2, D-W45-1 to D-W45-4, M1-M3, DPO statement, AML unique-index and STR idempotency index approvals, FG-04 revision, scheduler undelivered-page audit approval, out-of-band channel for audit-store/page failures; counsel FG-15, deadlines, filing responsibility, retention, notification duties; VFD VR-01 to VR-31; live sanctions provider; independent approvers.

---

## W49 EVIDENCE, REVIEW AND SAFE EXECUTION (W43-W48 preserved; scheduler NOT modified; no thresholds, scoring, recipients, throttles, cadence or switches changed)

**Status correction (my W48 wording):** the W48 chat report listed "M1 is complete, and M2 and M3 are approved" as step 1 of the submission-reference sequence. That was a PREREQUISITE, not a status, and was badly phrased. The standing status is unchanged: **M1 is INCOMPLETE; M2 and M3 are NOT approved.** Nothing in W43-W49 relies on them.

### WS1: review of the W48 source and the defects found in it

Reviewed `fraud.ts` and `detectorFailure.ts` as they stand. Verified by tests: velocity_read, structuring_read, spike_read (including the "most recent transaction" read; a no-row answer, PGRST116, stays the normal quiet case and is NOT a failure); risk_profile_write; fraud_flag_write; a failed read can never read as "nothing suspicious" (no detection, no flag, no case is recorded, and a failure row and a page ARE); one failing detector does not stop the others (velocity still records when structuring fails); concurrent failures each page (3 stages, 3 pages); throttle per stage with a missed count; undelivered pages do not start the quiet window; outcomes with working reads unchanged.

**Genuine defects found in my own W48 work and fixed (IMPLEMENTED, TESTED LOCALLY):**
1. `detectorFailure.ts`: the shared alert-module loader cached a REJECTED import forever (`??=`), so one failed load would have silenced every later page until restart. Now `memoiseUnlessRejected`: concurrent callers share one load, a failed load is retried.
2. `fraud.ts`: the duplicate-check reads in `recordDetection` and `recordLead` ignored their error, so an unreadable check silently allowed a duplicate flag (and, for scored detections, a double-counted risk signal). They are now recorded (`flag_dedupe_read`, `lead_dedupe_read`) and recording STILL proceeds (a possible duplicate is reviewable; a lost detection is not). Outcomes with a working read are unchanged.
3. Coverage gap closed: `lead_flag_write` had no test; added with the above (5 tests added; `detector-read-failures` is now 12 tests; the 13 stated earlier in W49 was a counting error, corrected in W50).

**Residual, stated plainly:** "durable" means durable while the audit store works. `recordAudit` (behind `writeAuditLog`) logs a failure and, if the restricted wrapper `record_audit_write_failure` is installed, keeps a failure record; it has NO local-file fallback, so with the database down a detector failure is console-only, and the page uses the same admin list. This is the out-of-band-channel decision, unchanged.

### Scheduler undelivered-page audit: IMPACT ANALYSIS ONLY (nothing applied; `scheduler.ts` untouched; founder approval still required)

**A. Current behaviour.** `pageIfEssential(jobName, errors)` (`scheduler.ts`) is synchronous and void. It applies the essential-job throttle (6 hours per job); calls `alertOpsAdmins(...)` without awaiting; on `reachedAnyone === false` or a throw it deletes the throttle entry so the NEXT failure of that job pages again. It runs inside `executeJobUntracked` BEFORE `await releaseLock(...)`, so the page is never awaited and cannot delay the lock. Nothing durable records that a page was undelivered (console only). An undelivered page is retried only when the SAME job fails again: a daily job whose single failure page was lost is not re-driven for a day, and a one-off failure never.

**B. Risks of the detached proposal (a bare `writeAuditLog(...).catch(...)`):**
- Lost at process end: the write is not tracked by `runningJobs`, so `waitForRunningJobs` (used by the shared shutdown) does not wait for it; a SIGTERM drain can exit before it lands.
- Silent failure: `recordAudit` never throws; on failure it logs and may keep a failure record only if the wrapper is installed; with the database down it leaves nothing durable.
- Races: it cannot race with lock release or job result (the page is already fire-and-forget and detached), but it can race with shutdown (above). Job timing, lock release, retries and execution are unchanged by construction: the call is not awaited and the throttle-forget line stays before it.
- Hard kill (crash, SIGKILL) loses it.

**C. Safest feasible alternative (bounded, non-blocking):** keep `pageIfEssential` synchronous and the forget-line first, then (1) append ONE small NDJSON line SYNCHRONOUSLY to a local file (job name, reason, time; no customer data) inside a try/catch (sub-millisecond; same idea as the existing second fallback in `auditReliable.ts`, whose file path is `AUDIT_FALLBACK_FILE` or the OS temp directory); (2) then start the detached `writeAuditLog` for the audit table and register its promise in a small `pendingSideEffects` set that `waitForRunningJobs` also waits on, bounded by the existing drain timeout. This survives a drain and, for the local file, a crash. New failure modes: the local file may be on an ephemeral disk or unwritable (caught and ignored; no worse than today); the synchronous write is trivial and only on the rare undelivered path; the drain can wait at most its existing bound longer; the file is not replayed by `audit_fallback_replay` (it reads the table), so it is evidence for a person to read, not an automatic record. Using `auditBestEffort` (which has the table, the fallback table, the local file and its own alert) is NOT recommended without checking that a system actor satisfies its `actorId` and the fallback table's types: unverified.

**D. Files and functions affected (if approved):** `backend/src/lib/scheduler.ts` (`pageIfEssential`; `runningJobs`/`waitForRunningJobs` to include the pending write); one new small helper (for example `backend/src/lib/jobPageTrace.ts`); no change to `jobAlerting.ts`, throttle values, recipients or any job body.

**E. Regression tests if approved:** existing `job-alerting`, `scheduler-stop` (drain), `scheduler-locks`, `stranded-recovery`, `reconciliation/engine`, `str-reconciliation-through-scheduler`; NEW: (1) an essential money job (`ledger_invariants` and `group_automatic_payouts`) fails while `alertOpsAdmins` reaches nobody: the run is still recorded "failed", the lock is released, one trace line and one audit row exist, and the NEXT failure pages again; (2) `alertOpsAdmins` throws: same; (3) the audit write throws or hangs: the job result and lock release are unaffected and the drain stays within its bound; (4) shutdown during a pending trace: the drain waits for it, within the bound; (5) the local file is unwritable: no effect on the job.

**F. Remaining risks even after the change:** the audit store and the local disk both unavailable leaves no trace; an ephemeral disk loses the file; the page still goes to the same admin list and is not re-driven in time (only the next failure retries): a periodic re-send of undelivered pages would need a new job and its own decision; delivery is still unverified until a real page reaches a named person.

### WS2 (SIMULATED, re-run): 21 files, 275 passed
Critical-case-to-STR sequence (duplicate suppression, exact case-to-STR link, appended decision history, independent STR disposition, a decided case cannot be reassigned or re-decided, a later detection opens a NEW case without altering history) plus restriction, release, freeze and sanctions suites all pass. Open-STR blocking or automatic dismissal NOT implemented; D-W45-2 open.

### WS3 reconciliation (no migration, route or FG-04 change)
Confirmed from source and tests: `admin.ts` contains no `submission_reference` (pinned by a test), so the route cannot write the column before it exists; the column migration refuses to run once the FG-04 protection exists; FG-04 as written refuses a write of the column (shown in an in-memory engine). Required after ALL approvals (M1 complete, M2/M3 approved, FG-04 revision approved): (1) `fg04_record_protection.sql`: add `submission_reference` to the `trg_str_reports_protect` allowed list; extend `str_reports_lifecycle()` so `pending_review -> submitted` requires it together with submitter and time and it never changes afterwards; update the function-body md5 values in `fg04_record_protection.down.sql`, the markers (a new version marker) and the precheck for the column; (2) `admin.ts` `mark-submitted`: write the reference (guarded so it cannot run against a database without the column); (3) tests: flip `str-report-routes` (it currently pins that the reference is NOT on the row), flip the last case of `str-submission-reference-migration`, update `fg04-record-protection-migration` and `proposed-migrations-combined`, and add an in-memory-engine test with the revised FG-04 plus the column (set once, then refused). CHiUBA records a human filing declaration; it does not transmit STRs.

### WS4 material contradictions and gaps (only these)
(1) The decision register's PRA-01 row 4 still said "NOT APPROVED, NOT BUILT" for the contact channel: corrected this pass to "IMPLEMENTED AND TESTED LOCALLY, SWITCHED OFF". (2) The W45 procedure and the W46 reconciliation each describe the founder as interim owner; no contradiction. (3) STR filing approval has no role in the responsibility abstraction (D-W45-1). (4) Every procedure in the W45 document is DOCUMENTED; AML case handling and STR review are IMPLEMENTED and TESTED (simulated); NONE is DEMONSTRATED with a real person; the STR reconciliation is built but OPERATIONALLY INACTIVE (switch off); recovery review and both freezes are not operational. No independent approver exists or is implied. The operational dashboard is not part of this programme.

### WS5: 21-SCENARIO MATRIX (history preserved; rows 1-18 as recorded in W44-W46; 19-21 from W48). Evidence is SIMULATED / in-memory engine for every row; NONE is closed. Smallest practical next demonstration per row:

| # | Scenario | Evidence now | Smallest next demonstration | Blocking |
|---|---|---|---|---|
| 1 | Repeat detection duplicates | aml-case-duplicate-and-str-attribution (14) | apply `aml1:v1` on a disposable database and race two sessions | Yes |
| 2 | Sanctions repeat match | sanctions-duplicate-case-prevention, unique-migration | apply `fg12d:v1` on the disposable database; one provider test-name run | Yes |
| 3 | Failed / lost detector run | detection-reliability, detector-read-failures (12) | induce one real read failure on the disposable database; confirm the page reaches a named person | Yes |
| 4 | STR draft lost / reconciliation / missed run | str-reconciliation-job, -through-scheduler | enable on the disposable database, seed a gap, see it repaired and a missed run flagged | Yes |
| 5 | STR review and filing | str-report-routes | one named reviewer escalates and a second records filing (after FG-15) | Yes |
| 6 | Restriction bypass | restricted-customer-route-refusals, fg05 | one refused money action on the disposable database | Yes |
| 7 | Release / approval separation | responsibility-roles, frozen-debit-routes | two named holders complete one release | Yes |
| 8 | Case investigation and evidence | aml-case-routes, evidence-migration | apply the evidence migration; attempt an edit and see it refused | Yes |
| 9 | Complaint / appeal | fg22 times test | founder and counsel decision on the route | Yes |
| 10 | False positive / negative | none | calibrate on rehearsal data (WS1 evidence list) | Yes |
| 11 | Recovery and freeze boundaries | recovery-policy, wave8-freeze-routes | PRA-01 | Yes |
| 12 | Permission separation | admin-permission-coverage | named staff accounts | Yes |
| 13 | Concurrent case decisions | aml-case-routes | two real sessions on the disposable database | Yes |
| 14 | Decided case reassigned / reopened | aml-case-routes, sequence test | none beyond local | No (local) |
| 15 | Same person reviews and files | str-report-routes (known limit) | after counsel, two holders | Yes |
| 16 | Critical case closed with open STR | aml-case-routes (+4), sequence test | D-W45-2 then a real person | Yes (decision) |
| 17 | Page reaches nobody | detection-reliability | one real undelivered page and its trace | Yes |
| 18 | Provider outage vs real match | sanctions-fail-closed, production-safety | provider outage drill | Yes |
| 19 | Detector read failure as "nothing suspicious" | detector-read-failures | same as row 3 | Yes |
| 20 | Critical detection to human decision | critical-case-to-str-sequence | same chain with real people on the disposable database | Yes |
| 21 | Scheduler page undelivered, no trace | none (proposal only) | approval, then the E tests and a real undelivered page | Yes |

### Register of decisions and dependencies (nothing resolved by this pass)
**Founder decisions:** D-W44-1 (reconciliation cadence and recipient); D-W44-2 (detector-failure recipient and throttle); D-W45-1 (STR filing-approval role); D-W45-2 (critical-case closure and STR disposition); D-W45-3 (draft-age alert); D-W45-4 (incident owner and procedure); M1 (incomplete), M2, M3 (not approved); DPO statement of fact; AML unique-index approval; STR idempotency-index approval; FG-04 revision; scheduler undelivered-page audit approval (A-F above); out-of-band channel for alert and audit-store failure. **Counsel:** FG-15, filing deadlines, two-person rule, retention, notification duties; CQ-01 to CQ-40. **VFD:** VR-01 to VR-31. **External / people:** live sanctions provider; independent approvers (none exist).

**Locally actionable work remaining:** none identified that needs no decision. The next safe engineering items all depend on an approval above (scheduler trace, indexes, FG-04 revision, route change).

**Tests (SIMULATED / in-memory engine only):** detection and case batch 21 files, 275 passed; `detector-read-failures` + `detection-reliability` 30 passed; server tsc clean; migration-dependency tests (STR submission reference, FG-04 record protection, proposed-migrations combined): 3 files, 62 passed (about 8 minutes of in-memory-engine time).

---

## W50 FOUNDER-DECISION READINESS: VERIFIED W49 STATUS, DEMONSTRATION PLAN AND CLOSURE CRITERIA (no new engineering; scheduler untouched)

**W49 verified by inspection and test.** `detectorFailure.ts`: a failed alert-module import is retried and not cached; concurrent callers share one load, for both a failure and a success (the success case was an unproven claim, now asserted). `fraud.ts`: duplicate-check read failures are recorded (`flag_dedupe_read`, `lead_dedupe_read`) and recording still proceeds; lead flags and their write failures behave correctly; successful detection outcomes unchanged (velocity case, severity 3, still opens one case). Tests now: `detector-read-failures` 12 + `detection-reliability` 18 + `critical-case-to-str-sequence` 3 = 33 passed; server tsc clean. **Documentation error found and fixed:** W49 stated 13 tests for `detector-read-failures`; the true count is 12. **No defect found in the W49 source changes.** Residual (unchanged, stated): a duplicate flag is possible when the duplicate check cannot be read (by design: reviewable beats lost).

**Priority for demonstrations** (highest first): customer money (rows 6, 11, 1/13), missed detection (3, 19, 4, 10), failed intervention (7, 16, 17, 21), regulatory exposure (5, 15, 2, 18), continuity (8, 12). Environment key: **DDB** = authorised disposable database (needs M1, M2, M3 and a per-operation approval); every row below also needs the founder's approval of the specific operation.

| Group (original rows) | Local evidence (SIMULATED) | Remaining demonstration | Environment | Named person / provider | Dependencies and gates | Evidence that closes it |
|---|---|---|---|---|---|---|
| Restriction bypass (6), freezes and recovery (11) | route-refusal, freeze, recovery-policy tests | a restricted customer's money route refused on a real engine; ordinary freeze then emergency freeze shown | DDB with account-status and emergency-freeze migrations applied | founder; test admin and test customer; for recovery a second reviewer and real phones | M1-M3; migrations applied in DDB; PRA-01 for recovery | refusal, audit row, evidence row, no release function, a delivered alert; recovery end to end per PRA-01 |
| Duplicates and concurrency (1, 13) | aml-case-duplicate, aml-case-routes | two real sessions race a case creation and a decision | DDB with `aml1:v1` applied | engineer, founder approval | M1-M3; D-AML-index approval | loser gets the unique-violation code; no duplicate case or STR; decided case and higher priority not blocked |
| Failure and alert path (3, 17, 19, 21) | detector-read-failures, detection-reliability | induce a real read failure; page an unreachable recipient | DDB plus the real alert channel | a named recipient | D-W44-2; M1-M3; row 21 also needs the scheduler decision (recommended: leave unchanged, record residual risk) | audit row, page received and acknowledged; an undelivered page re-pages and leaves a trace |
| Reconciliation and missed run (4) | str-reconciliation-job, -through-scheduler | seed a missed draft; see it repaired; stop the run and see the watchdog flag it | DDB, switch on in rehearsal | founder | D-W44-1; M1-M3 | repair audited; missed run paged; a human-closed case untouched |
| Calibration (10) | none | measure detection rates on rehearsal data | DDB with synthetic activity | founder sets tolerance; counsel for typologies | evidence list in W46; thresholds change only by founder decision | recorded rates against a stated tolerance |
| STR review, filing and human separation (5, 15, 7, 16, 20) | str-report-routes, sequence test, responsibility-roles | a reviewer and a distinct approver complete a case-to-STR chain; a closure without disposition is refused (if B approved) | DDB | two named, genuinely separate people (none exist today) | FG-15, D-W45-1, D-W45-2, counsel | both roles' actions in the audit trail; the second refused where the rule requires it |
| Sanctions (2, 18) | sanctions suites | one match through case, flag, STR; one provider outage that pages and holds nothing | DDB plus the provider's test mode | the chosen provider | provider selection (external); M1-M3 | single flag/case/draft; outage page; no wrongful hold |
| Evidence preservation (8) | aml-case-routes, evidence-migration | an attempted edit of case evidence refused | DDB with the evidence migration and FG-04 applied | engineer | M1-M3; FG-04 revision | the edit refused; history intact |
| Complaint route and permissions (9, 12), decided case (14) | fg22 test, permission coverage | 9: the founder and counsel decide whether a route exists; 12: staff accounts with real roles; 14 needs nothing further | n/a / DDB | named staff | founder decisions | decision recorded; role assignments shown |

**Closure criteria per workstream.** Three separate levels: **E** engineering closure (code, tests, reviewed); **O** operational readiness (demonstrated on a real engine with real people and a delivered alert); **P** production approval (founder sign-off, hosted verification, provider, activation switches approved). I assert none of O or P; none is met.
- **WS1 Detection:** E: read-failure, duplicate, attribution, reconciliation and failure-recording code reviewed and tested (met locally). O: rows 1, 3, 4, 13, 17, 19 demonstrated on a DDB; `aml1:v1` applied and rehearsed; a real alert delivered to a named person; thresholds calibrated on evidence and approved by the founder. P: production switches listed in `LAUNCH_ACTIVATIONS_APPROVED`; hosted verification.
- **WS2 Intervention:** E: case, restriction, release and open-STR visibility tested (met locally; D-W45-2 B pending). O: rows 6, 7, 8, 13, 16 demonstrated; evidence migrations applied; both freezes demonstrated; independent holders exist and act. P: founder approval after demonstrations.
- **WS3 Regulatory:** E: draft, review and submit flows tested (met); submission-reference chain built after its approvals. O: counsel's answers on FG-15, deadlines, filing responsibility, retention, notification duties and one-STR-per-case recorded and applied; a full case-to-STR run by named people. P: founder approval; CHiUBA still only records a human filing declaration.
- **WS4 Governance:** E: roles and permissions defined (D-W45-1). O: owners accepted in writing, alert acknowledgement and an incident tabletop drill exercised, DPO statement recorded, independent approvers exist. P: founder sign-off.
- **WS5 Assurance:** E: 21-scenario matrix maintained (met). O: every launch-blocking row has a recorded demonstration (group table above). P: a founder-signed launch certification that cites that evidence; I cannot issue it.

**Genuine defects found this pass:** none in W49 source; one documentation error (test count) corrected.

---

## W51 STATUS (founder question review; M1 deferred by the founder; no source, migration, scheduler, database or provider activity)

**Safe independent work:** none that is meaningful remains without a decision, a database, a provider or a person. No engineering task was invented. Prepared without executing: the decision review and sequence (founder decision register W51), the grouped counsel briefing (counsel register Part 6, including a PROPOSED sub-question CQ-08b: may one case lead to more than one STR?), the grouped VFD briefing (VFD register Part 5), and the list of what can be built the moment D-W45-2 and D-W45-1 are decided.

**Workstreams (engineering closure vs operational readiness vs production approval):** WS1 E local; O not met (AML index unapplied, alert delivery unproven, thresholds uncalibrated, reconciliation off); P not met. WS2 E local (D-W45-2 B pending); O not met (no disposable database, no independent holders, freezes undemonstrated); P not met. WS3 E local (submission-reference chain waits on approvals); O not met (counsel unanswered); P not met. WS4 E partial (role definition D-W45-1 pending); O not met; P not met. WS5 E met (matrix maintained); O not met; P: a founder-signed certification cannot be issued. **No workstream is closed.**

**21-scenario position:** unchanged from W50: every row has simulated evidence only; the nine demonstration groups stand; every launch-blocking row stays blocked. Row 14 needs no further demonstration. No row was closed.

**Preserved:** five workstreams; PRA-01 separate; recovery contact channel implemented and tested locally, switched off pending counsel; G1 and R2 OFF; scheduler unchanged; operational dashboard excluded; PIN and KYC engineering not reopened.

---

## W52 KYC AND FRAUD & AML COMPLETION AND CONSOLIDATION READINESS (12 December 2026)

Founder decisions are recorded in the decision register entry "FOUNDER DECISIONS RECORDED: Fraud & AML programme (W52)". No scheduler, migration (other than one list entry below), database, provider, Git or production activity.

### Approved local engineering done (IMPLEMENTED, TESTED LOCALLY; NOT VERIFIED OPERATIONALLY)
1. **D-W45-2 Option B, narrowly** (`backend/src/routes/admin.ts`, resolve route): a priority-4 case cannot be cleared or closed while its STR is draft or pending_review unless the request carries `strDisposition.reason` (free text, 10+ characters) from a person who holds `manage_aml_cases` AND `review_str`. Refusals: 409 `AML_CASE_OPEN_STR` (no disposition), 400 (reason too short), 403 (no `review_str`), 503 `AML_STR_STATE_UNKNOWN` (STR state unreadable: fail closed). The STR is never changed or dismissed; the disposition is appended to the case's decision history (who, when, reason, which STRs, `strReportChanged: false`); escalating is never blocked; a case with no, dismissed or submitted STR, and any case below priority 4, behaves as before. Not defined: what a "valid disposition" legally means (counsel). Residual: an STR drafted between the check and the update is not caught (the existing compare-and-set covers the status only); a critical case with NO STR row at all is not covered by this rule.
2. **D-W45-1 role** (`backend/src/lib/responsibilityRoles.ts`): `str_filing_approval`, approver, two distinct holders, independent of the requester, no solo interim, NO permission key, used by no route; the founder alone cannot satisfy it; review (`review_str`) and filing approval stay separate and `mark-submitted` is unchanged. The proposed (unapplied) `20261214100000_responsibility_assignments.sql` CHECK list gained the key so the code and the proposed table agree (its test enforces that).
3. **CQ-08b** added to the counsel register (Part 2 and the annex): not sent.

**Tests (SIMULATED / in-memory engine):** `critical-case-closure-str-safeguard` 15; `responsibility-roles` 23 (5 added); `responsibility-assignments-migration` 8 (in-memory engine, about 8 minutes); `critical-case-to-str-sequence` updated for Option B (3); regression batch 15 files, 208 passed; server tsc clean. Nothing failed or was skipped.

### Remaining engineering items (W43-W51 reviewed)
| Item | Class |
|---|---|
| Further Option B / role work | none: done |
| FG-04 revision (file edit), submission-reference route change | WAITING FOR AN EXPLICIT INSTRUCTION to edit the proposed FG-04 file (design approved in principle); application blocked by M1-M3 |
| AML unique index; STR idempotency index | applied: BLOCKED M1-M3; STR index additionally BLOCKED on counsel (CQ-08b) |
| Daily consolidated founder status view (decision 7) | WAITING FOR A FOUNDER DECISION on its content; deliberately not built (it would be a dashboard-style surface: excluded) |
| Draft-age warning (D-W45-3) | WAITING FOR COUNSEL |
| Incident procedure (D-W45-4) | WAITING FOR COUNSEL (notification duties) |
| STR reconciliation switch | IMPLEMENTED, OFF; production use blocked until demonstration |
| Disposition vocabulary, missing-STR critical cases | WAITING FOR COUNSEL / founder |
| Live sanctions, VFD items | WAITING FOR EXTERNAL PROVIDER |
| Two-person demonstrations, recovery review | WAITING FOR AN INDEPENDENT PERSON |
| All disposable-database demonstrations | DEPENDENT ON M1-M3 |
| Real-device checks | DEPENDENT ON A BUNDLED APP AND PHONES |
| Everything else built (detector read failures, duplicate suppression, attribution, reconciliation, failure recording) | ALREADY IMPLEMENTED AND TESTED; no further work |
**No other genuinely unfinished safe local engineering was found.**

### Five-workstream status (E engineering / O operational / P production)
WS1 Detection: E met locally; O not met; P not met. WS2 Intervention: E met locally (Option B done); O not met; P not met. WS3 Regulatory: E partial (filing-reference chain waits on FG-04 edit, M1-M3, counsel); O not met; P not met. WS4 Governance: E met for definitions (role defined, inactive; founder interim owner of AML/compliance, alerts and incidents; interim DPO for internal tracking only); O not met (nobody independent exists); P not met. WS5 Assurance: E met (matrix maintained); O not met; P: founder-signed certification cannot be issued. **IMPLEMENTED — NOT VERIFIED across the programme; no workstream CLOSED — VERIFIED.**

### 21-scenario matrix: changes only
Row 16: now has a refusal safeguard (15 tests plus the sequence test); remaining: counsel on "disposition", a rehearsal with a person (BLOCKED — EXTERNAL / FOUNDER). Row 15 and 5: filing-approval role defined inactive; two real holders still required (BLOCKED — FOUNDER DECISION / EXTERNAL). Row 21: the founder decided to leave the scheduler unchanged, so it is CLOSED — DOCUMENTED ONLY as an accepted residual risk, not a verified control. Row 3: the interim recipient is named (founder); delivery demonstration still outstanding. Row 4: placeholder cadence accepted for rehearsal only. All other rows and the nine demonstration groups are unchanged; no row is closed by a local test.

### KYC programme closure reconciliation (from the register and the KYC closure documents; nothing rebuilt)
| Area | Status |
|---|---|
| Stages 2 to 8 code and tests (atomic decision client, canonical-record eligibility, claim_identity, provider-call history, tier enforcement, daily exception report) | IMPLEMENTED AND TESTED LOCALLY; Stages 7 and 8 CLOSED — IMPLEMENTATION (internal scope), CONDITIONAL (257 tests, 0 failed at that closure; baseline failures corrected) |
| Stage 3 to 6 migrations | PROPOSED, UNAPPLIED (they exist only in the main checkout's `supabase/proposed`); consolidated Chiuba-dev migration audit still due |
| Durable provider history; one controlled hosted write | IMPLEMENTED — NOT VERIFIED (needs founder enablement and a hosted write) |
| Scenario 20 (identity-record recovery) | CLOSED — DOCUMENTED ONLY; no restore ever performed (M1-M3) |
| KYC-09 (expiry, refresh, manual-review state) | PARTIAL; depends on D-K10 and provider semantics |
| Real-device KYC (liveness, verified-name read-only, restricted-funds banner, selfie cache cleanup; the KYC device checklist) | IMPLEMENTED — NOT VERIFIED; app edits exist only as uncommitted changes in the main checkout |
| VFD / provider (liveness spec, BVN/NIN access, sanctions provider, production API) | BLOCKED — EXTERNAL DEPENDENCY REQUIRED (VR-06, 15 to 18, 20) |
| Counsel (the 29-question KYC brief is folded into CQ-01 to CQ-40) | BLOCKED — EXTERNAL; unsent |
| Founder decisions: S7-L1, S7-O1 / D-S3-04, D-S3-08, D-S3-10, D-S3-12, D-K9 | BLOCKED — FOUNDER DECISION REQUIRED |
| BVN/NIN policy (hash only, one identity per account, identity-conflict review) and the recovery decisions | PRESERVED, unchanged |

### Handover inventory for the consolidation phase (FACTUAL; nothing merged, staged, committed or migrated)
**Worktrees and branches:** main checkout `C:\Users\DELL\chiuba` on `expo-sdk-57-upgrade` at `8447394` (2 Dec 2026); integration worktree `C:\Users\DELL\chiuba-integration` on `integration/release-candidate-1` at `ebb2a78` ("KYC Stage 2 ...", 30 Nov 2026). Other worktrees exist and are not part of this inventory: `ow90/treasury-outbox-atomicity`, `ow94/audit-failure-writer-restricted`, `pillar3` to `pillar6`, `release/r01-money-integrity-candidate`, `treasury/phase-verification`, a detached `bl-wt`. Divergence: integration has 16 commits not on main; main has 6 not on integration (merge base `396f25ec51`). Both worktrees have zero staged files.
**Uncommitted work and provenance:** integration worktree: 114 modified and 162 untracked files (modified: 36 in `backend/src/lib`, 18 in `backend/src/routes`, 24 tests, 4 onboarding screens, 4 ops-dashboard pages, 3 middleware files; untracked: about 83 security tests, 30 `src/lib` files, 11 auth tests, 6 middleware files, 2 routes, and proposed migrations) = the KYC Stage 3 to 8 work plus ALL Fraud & AML work (W31 to W52) plus the Emergency Fund V1 isolation (W40). Main checkout: 98 modified and 1,232 untracked (871 under `docs/evidence`, 97 `supabase/proposed`, 54 backend tests, 28 `supabase/migrations`, 10 `backend/src`, 3 `docs/launch`): evidence, KYC documents, Stage 3 to 6 proposed migrations, app edits. Nothing in either is in Git except what the existing commits hold.
**Proposed migrations:** integration `supabase/proposed` has 158 entries, main has 174. 128 are common; of those, 126 differ only by line endings and **2 differ in content**: `20261031130000_transaction_status_guard.sql` (header wording; main's "SUPERSEDED COPY ... APPLIED" is the accurate one) and `20261118110000_treasury_event_model.down.sql` (founder accepted keeping the integration version, RL-5). Fraud & AML proposals exist ONLY in integration: `20261204100000_aml_case_evidence`, `20261210100000_new_device_cap_trailing_window`, `20261210110000_daily_outflow_reservation`, `20261211100000_confirmed_outflow_evidence_guard`, `20261212100000_sanctions_match_unique`, `20261212110000_recovery_rejection_per_phone`, `20261214100000_responsibility_assignments`, `20261214110000_aml_case_auto_unique`, `20261214120000_str_submission_reference`, `emergency_account_freeze`, `fg04_record_protection`, plus treasury/contribution/remove-member items. Main-only (not in integration): KYC Stage 3 to 6 and money-integrity proposals (for example `20261117100000` to `20261128110000`, `20261203100000_identity_record_protection`). None is applied anywhere by this programme; nothing sits in `supabase/migrations` from this work.
**Code and documents:** KYC source `backend/src/lib/kyc/` (adapter, contract, livenessAttempt, onboardingLivenessPolicy, providerCall, providerCallStoreDb, types, vfdProvider) plus routes, tests under `backend/tests/auth` and `backend/tests/migration`, 78 KYC documents under `docs`; main's `src/lib/kyc` holds only an older 3-file set. Fraud & AML source: `fraud.ts`, `compliance.ts`, `detectorFailure.ts`, `strReconciliation.ts`, `sanctionsScreening.ts`, `scheduler.ts`, `jobAlerting.ts`, `productionReadinessGate.ts`, `responsibilityRoles.ts`, `routes/admin.ts`; tests under `backend/tests/security`; documents: the founder decision, closure, counsel and VFD registers, the AML/STR operating procedure, `docs/launch/CHIUBA_LAUNCH_TRIGGER_REGISTER.md`.
**Already carried forward by the approved release-line decisions (RL-1 to RL-11):** integration lineage as the baseline; a later reviewed merge of main's five commits; main's five stale backend files not carried; four reviewed script edits and main's newer unique work (4 KYC app files, 3 live tests, 17 documents) to be carried.
**Duplicated, superseded or conflicting:** the two migration-file differences above; an older Emergency Fund statement in the 2026-11 documents (V1 isolation supersedes); the 2026-11-08 implementation note saying the lost-number final step is "not built" (the 2026-11-09 ledger supersedes it); W42 text calling the email channel "not built" (corrected). `audit-unit.isolated.test.ts` needed manual review in the release-line comparison. Unresolved technical questions from that review: whether the Day 58 live tests pass on integration code; how `AddMoneyGroupScreen.tsx` edits combine.
**Dependencies to resolve before integration:** a committed baseline from the uncommitted work (needs the commit/branch decision and approval); an off-device copy of the preservation package (founder action); a backup-first gate before any migration (M1 to M3); the 2 migration-file differences; a consolidated migration audit on Chiuba-dev; the privacy policy "at least 5 years" provisional reading.

---

## W53 FINAL KYC, FRAUD & AML CLOSURE AND CONSOLIDATION HANDOVER (12 December 2026)

No scheduler, migration, database, backup, provider, Git or production activity. W43-W52 preserved.

### 1. Critical-case closure safeguard (`backend/src/routes/admin.ts`, resolve route): IMPLEMENTED, TESTED LOCALLY; NOT VERIFIED OPERATIONALLY
- **Which priority-4 cases expect an STR (from code):** only the two creators of priority-4 cases, fraud severity 4 (`lib/fraud.ts`) and every sanctions match (`lib/sanctionsScreening.ts`); both set `auto_escalated` and draft an STR at creation. Rule used: `auto_escalated` AND priority >= 4 (the same rule as `lib/strReconciliation.ts`). No other code path creates a priority-4 case.
- **Gap 1 closed (no STR row):** clearing or closing an expected-but-missing STR is REFUSED (409 `AML_CASE_STR_MISSING`) and audited (`aml_case_closure_refused`); a disposition reason does NOT override it; the way out is to have the draft created (the reconciliation job, or a manual run of `reconcileMissingStrDrafts`, neither of which a person can currently trigger from a route), after which the normal open-STR rule applies. Operational consequence, stated plainly: until the draft exists such a case stays open. This makes the reconciliation switch and the missing "run reconciliation now" action more important (decision needed: a route to trigger it, permission to be defined).
- **Gap 2 narrowed and made visible (race):** the check and the update are still two statements protected only by the existing compare-and-set on the case status (no transaction mechanism was invented). Because an expected STR must now exist before a critical case can be decided, a NEW unresolved STR cannot appear for a case that passed except by a cross-server write in the gap; the STR state is re-read after the update and a late unresolved STR is recorded (`aml_case_closed_with_late_open_str`) and reported (`lateOpenStr`), never ignored. **True atomicity is NOT built and is BLOCKED:** it needs either (a) a database decision function that locks the case row (`SELECT ... FOR UPDATE`) and checks `str_reports` in the same transaction, or (b) a `BEFORE UPDATE` trigger on `aml_cases` refusing `cleared`/`closed` for priority >= 4 when an unresolved or expected-missing STR exists. Both are a migration: approval, a fresh verified backup, M1-M3 and a rehearsal. Nothing silent was added.
- **Free-text disposition:** ten characters is a guard against an empty or mistyped entry, NOT proof of a valid disposition. The control is the human review plus the audit trail (who, when, why, which STRs, `strReportChanged: false`). What counts as a valid disposition awaits counsel (CQ-06, CQ-08, CQ-08b) and the founder; no vocabulary was invented.
- **Tests (25 in `critical-case-closure-str-safeguard`, SIMULATED):** existing draft and pending_review STR (refused, then permitted with a disposition and `review_str`); expected-but-missing STR (both resolutions refused, audited, unchanged, disposition does not override, escalation allowed, then normal rule once the draft exists); no STR expected (decided as before); lower priority unchanged; dismissed/submitted STR unchanged; concurrent closures (one wins); an STR created in the gap (decided, late STR recorded and reported, STR untouched); repeated closure (409, one history entry); failed STR-state read (503, unchanged); audit history preserved. Regression batch 12 files, 156 passed; server tsc clean.

### 2. STR filing-approval role: precise status
- **Implemented:** `str_filing_approval` defined in `responsibilityRoles.ts` (two distinct holders, independent of the requester, no solo interim, no permission key) and its key added to the proposed, unapplied assignments table CHECK; tests prove it is inactive for nobody, for the founder alone and for a duplicated founder, and that a second holder activates it and a revoke deactivates it.
- **Enforced: NOTHING.** No route reads the role. `mark-submitted` still needs only `review_str`; the same person can review, escalate and mark submitted (FG-15 limit, tested). **`review_str` is not two-person filing approval and the filing route does not enforce the new role.** No second person exists; the role cannot be satisfied.
- **Can the existing permission architecture support future enforcement? Yes, without a new permission key:** (1) apply the proposed assignments table (M1-M3); (2) add a small loader that reads current holders from it (none exists today: the module is pure); (3) in `mark-submitted`, call `canApprove({ responsibility: "str_filing_approval", requesterId: <reviewed_by of the report>, approverId: <acting person> })` and refuse otherwise; the existing `reviewed_by` and `submitted_by` columns already record both people; (4) optionally add a database rule in the FG-04 revision that `submitted_by <> reviewed_by` (a migration). No new status is needed. A new permission key would also require the admin-role catalog, the permission-coverage test and role seeds to change; it is optional.
- **Caution (decision needed before any enforcement):** enforcing it while only one person exists would block ALL filing declarations. Whether to enforce, and when, is a founder and counsel decision (CQ-05, FG-15); until then the interim limit stands and is documented.

### 3. KYC seven decisions: reconciled in the decision register ("KYC OUTSTANDING DECISIONS ... W53"); all BLOCKED — FOUNDER DECISION REQUIRED, with counsel, VFD or M1-M3 dependencies stated per item. No decision invented; one existing defect noted for the S7-L1 decision (a failed scrub still reports success).

### 4. Fraud & AML genuine outstanding work (reconciled; only these)
Locally actionable now: **none**. Waiting for an explicit instruction: edit the proposed FG-04 file; a "run reconciliation now" route (needs a decision and a permission). Waiting for counsel: CQ-08b and the STR idempotency index, the meaning of "disposition", the draft-age target (D-W45-3), incident duties (D-W45-4), two-person filing (CQ-05). Blocked by M1-M3: applying the AML unique index, the FG-04 revision and the submission-reference column, and every disposable-database demonstration. Decided and recorded: D-W44-1 and D-W44-2 interim placeholders, scheduler left unchanged (row 21 closed by decision as accepted residual risk), daily founder status review as an interim control (the consolidated view itself is not built). CQ-01 to CQ-40 and VR-01 to VR-31 are grouped and unsent.

### 5. CONSOLIDATED CLOSURE TABLE (KYC and Fraud & AML). None is operational readiness or production approval.
| Category | KYC | Fraud & AML |
|---|---|---|
| Engineering implemented and tested locally | Stages 2 to 8 code and tests (Stage 7/8 CLOSED — IMPLEMENTATION, CONDITIONAL) | Detection integrity, duplicate suppression, STR attribution, failure recording, STR idempotency (lookup-based), reconciliation job and watchdog (off), critical-case closure safeguard, inactive STR filing-approval role definition, open-STR visibility, restriction/release/sanctions suites |
| Engineering integrated, not verified | durable provider history (no hosted write); Stage 3 to 6 migrations unapplied | everything above is simulated only; scheduler-driven reconciliation shown on an in-memory scheduler only |
| Operational demonstration outstanding | scenario 20 identity-record restore; hosted write | the nine demonstration groups (21 rows) |
| Founder decision outstanding | S7-L1, S7-O1/D-S3-04, D-S3-08, D-S3-10, D-S3-12, D-K9 | FG-04 file edit, "run reconciliation now" route, daily status view content, enforcement of filing approval, scheduler/out-of-band follow-ups, KYC decisions above |
| Counsel / VFD / provider | CQ-28, 31, 32; VR-14 to 18; sanctions provider | CQ-01 to 40 incl. CQ-08b; VR-01 to 31 (VR-01, 02, 20, 21, 24 first); live sanctions provider |
| M1-M3 database/backup | scenario 20, S7-O1 scrubbing, rotation rehearsal, hosted write, Stage 3-6 migrations | AML index, FG-04, submission-reference column, STR index, every rehearsal |
| Physical-device verification | liveness, verified-name read-only, restricted-funds banner, selfie cache cleanup, device checklist | PIN/biometric flows and recovery (dependency reference only), freeze demonstrations |
| Deliberately deferred | KYC-09 expiry/refresh; consent withdrawal enablement | recovery (PRA-01), FG-22 appeal route (founder decision), operational dashboard (excluded) |

### 6. 21-scenario matrix: W53 changes only
Row 16: the closure rule now also refuses an expected-but-missing STR and records a late STR; atomic enforcement BLOCKED (migration, M1-M3); disposition meaning with counsel. Rows 5 and 15: no change (the role is defined, not enforced). All other rows unchanged; none closed by a local test.

### 7. Consolidation handover inventory (VERIFIED against the repository today; nothing merged, staged, committed, migrated or moved)
- **Positions:** main checkout `C:\Users\DELL\chiuba` on `expo-sdk-57-upgrade` at `8447394`; integration worktree `C:\Users\DELL\chiuba-integration` on `integration/release-candidate-1` at `ebb2a78`. Both worktrees: 0 staged. Main: 98 modified, 1,232 untracked. Integration: 114 modified, 162 untracked (W53 added no new file; it edited two existing files). These are the W52 counts, unchanged.
- **History (measured):** integration has **16** commits not on main (`c0fc518` R-01 money-integrity candidate, 24 Nov, to `ebb2a78` KYC Stage 2, 30 Nov). Main has **6** commits not on integration: **five** that match the approved RL-2 plan (`9ba311a`, `05be9a6`, `e081888`, `57d113f`, `8447394`, 30 Nov to 2 Dec: legal documents, group-savings terms, group screens, a read-only route, the home card) **plus a sixth, `6ad0eba` (24 Nov, website homepage imagery and landing page), which the RL-2 wording ("five commits") does not cover.** The older "five-commit" plan is therefore incomplete: whether to carry the website commit is an open decision for the consolidation phase.
- **Untracked/modified provenance:** integration = KYC Stages 3 to 8 (uncommitted), all Fraud & AML work W31 to W53, and the Emergency Fund V1 isolation (W40): 36 modified `backend/src/lib`, 18 `backend/src/routes`, about 24 tests, 4 onboarding screens, 4 ops-dashboard pages, 3 middleware files; untracked about 83 security tests, 30 `src/lib` files, 11 auth tests, 6 middleware files, plus proposed migrations. Main = evidence (871 under `docs/evidence`), 97 `supabase/proposed`, 54 backend tests, 28 `supabase/migrations` files untracked, KYC documents, app edits.
- **Proposed migrations:** integration `supabase/proposed` 158 entries, main 174, 128 common; of the common, 126 differ only in line endings and 2 in content (`20261031130000_transaction_status_guard.sql`, `20261118110000_treasury_event_model.down.sql`; founder accepted the integration rollback, RL-5). Integration-only: all Fraud & AML proposals (`20261204100000`, `20261210100000`, `20261210110000`, `20261211100000`, `20261212100000`, `20261212110000`, `20261214100000`, `20261214110000`, `20261214120000`, `emergency_account_freeze`, `fg04_record_protection`) and treasury/contribution/remove-member items; main-only: KYC Stage 3 to 6 and money-integrity proposals (`20261117100000` to `20261128110000`, `20261203100000_identity_record_protection`, others). Integration `supabase/migrations` holds 250 files; nothing from this programme is in it.
- **Code and documents:** KYC `backend/src/lib/kyc/` (adapter, contract, livenessAttempt, onboardingLivenessPolicy, providerCall, providerCallStoreDb, types, vfdProvider); 146 files in `backend/tests/security`; 78 KYC documents; the four registers (decision, closure, counsel, VFD); AML/STR operating procedure; launch trigger register (`docs/launch`).
- **Conflicts, duplicates, superseded:** the two migration-file differences; the 6th main-only commit; the older Emergency Fund text (V1 isolation supersedes); the 8 Nov note "lost-number final step not built" (9 Nov ledger supersedes); W42 "email channel not built" (corrected); `audit-unit.isolated.test.ts` manual review; Day 58 live tests on integration code unverified; `AddMoneyGroupScreen.tsx` combination.
- **Preservation:** `C:\Users\DELL\chiuba-preservation\2026-12-02_post-stage8*` (same-drive; NOT a backup; nothing newer preserved for W43 to W53).

### 8. Recommended start point for the separate consolidation phase (each step needs its own plan and approval; none begun)
1. **Migration inventory and dependency reconciliation** (read-only): resolve the two content differences, classify the 126 line-ending differences, decide the website commit, order the proposals by dependency.
2. **Integration baseline and branch strategy** (decision, no operation).
3. **Scoped local Git commits** of the uncommitted work, in logical groups (KYC Stage 3-8; Fraud & AML detection; case/STR; roles/proposed migrations; Emergency Fund V1; registers/documents), after a fresh preservation copy of W43 to W53 work.
4. **Migration rehearsal** only after M1 to M3.
5. **Separate migration-application approval.**

---

## W54 CONSOLIDATION INVENTORY (read-only; 12 December 2026)

Full plan, master migration register (K1-K9, F1-F11), dependency graph, differences and commit plan: `CHIUBA_CONSOLIDATION_PLAN_W54.md`; exact per-group file lists: `CHIUBA_CONSOLIDATION_MANIFEST_W54.txt`. Nothing staged, committed, merged, migrated or moved; no database, provider, backup or production activity.

**Corrections to W52 and W53 figures (re-measured):** main untracked FILES are **3,647** (the earlier 1,232 counted collapsed directories); proposed-migration files are integration **157**, main **173**, common **127** (earlier 158/174/128 counted a sub-folder), of which **116 differ only in line endings** (earlier 126) and **2 in content**. Integration modified 114, untracked 162, unchanged. Main-only commits: 6 (the sixth, `6ad0eba`, touches only `website/`).

**New findings:** (1) the nine KYC Stage 3-6 migrations (`20261203100000` to `20261203180000`) are recorded as installed on Chiuba-dev but exist ONLY in main's `supabase/proposed`; neither tree's `supabase/migrations` holds them, so a database rebuilt from the repository would lack them (promotion to the migration record needed; no database action). (2) `core.autocrlf=true` with `.gitattributes` protecting only the baseline and Day 36-50 evidence: a commit could change migration-file bytes and break the SHA-256 values quoted in the KYC records. (3) `fg04_record_protection` and `emergency_account_freeze` have no version number; FG-04 must run after the submission-reference column and needs its approved revision. (4) The proposed `aml_case_transition()` (row-locking) is the only database path that could make STR-aware case closure atomic.

---

## W55 STATUS (12 December 2026): STOPPED AT THE PRESERVATION GATE

Destination is `expo-sdk-57-upgrade`. Read-only: re-verified baselines, file-level inventory, checksummed master migration register (`CHIUBA_MIGRATION_MASTER_REGISTER_W55.tsv`), Expo-destination method and commit groups (`CHIUBA_CONSOLIDATION_PLAN_W54.md`, W55 revision). **No branch, worktree, index, stash, file, commit or merge was created or changed.** Correction recorded: recorded KYC checksums match the LF file bytes, so a commit under `autocrlf` preserves them (the W54 hazard statement is withdrawn for LF files). Waiting for the founder's written preservation confirmation (checklist F) before any Git mutation.

---

## W56 STATUS (12 December 2026): STAGE 1 GATE NOT SATISFIED; NO GIT MUTATION

Founder confirmation of source preservation has not been given. Read-only check: the newest preservation copy is from 8 December 17:42-17:43 (same drive and the personal OneDrive folder; one drive C: only). 166 of 276 uncommitted integration files and 15 Expo files post-date it. The exact checklist, the exact G1/G2 commands and the group procedure are in `CHIUBA_CONSOLIDATION_PLAN_W54.md` (W56 status). `CHIUBA_MIGRATION_MASTER_REGISTER_W56.tsv` completes the migration register (provenance, rollback, tests, dependencies, disposition); K1-K8 have no repository migration tests. Stages 2 to 6 not begun; Stage 7 prepared only. Consolidation is NOT certified.

---

## W57 STATUS (12 December 2026): CONSOLIDATION NOT CERTIFIED; GIT STILL GATED

No Git mutation; no second physical medium exists (one volume, C:), so no independent copy was possible: SHA-256 manifests were prepared in `chiuba-preservation\2026-12-12_w57_source_manifest` and the exact copy commands recorded. Inventory re-verified (no file missing). Tip-versus-tip merge of the two overlapping files: 0 conflicts. Added 14 in-memory-engine migration tests for K1, K4, K7, K8 (K2, K3, K5, K6 still untested). Verification: KYC 489 passed; authentication/PIN 744 passed (+2 expected fail); fraud/AML 645 passed; transactions/ledger batch NOT COMPLETED (killed for low memory; three orphan processes identified and stopped); group savings, admin, intelligence batches and both typechecks NOT RUN this window. No defect found. Details: `CHIUBA_CONSOLIDATION_PLAN_W54.md`, W57 execution record.

---

## W58 STATUS (12 December 2026): local verification largely completed; consolidation still gated

Isolated, in-memory only. Passed today: transactions 514 (+6 expected fail), money limits 353, treasury/recovery/reconciliation 197, group savings 550, evidence 136, migration-confirmation 10, admin/audit 510, dashboard/reliability 300, notification/launch/guard 207, intelligence 602, decision/monitoring/AI 226 (after fix), utilities/migration/remainder 276 + 244, new K2/K3/K5/K6 migration tests 16 (K1-K8 now all tested). Backend typecheck 0 errors; app-source typecheck 0 errors; whole-tree app typecheck ran out of memory twice (not a pass). Four slow in-memory-engine migration tests were stopped by the system for low memory and are NOT re-verified today. Defects fixed: two tests missed by the Emergency Fund V1 switch, three `void` promises in `fraud.ts` that broke the CI floating-promise guard, and a register error (the four Stage 2 migrations live only in `supabase/proposed`). Three lone-CR bytes in F-series files inspected: harmless as written, correction proposed, nothing changed. No Git mutation.

---

## W59 STATUS (12 December 2026): approved correction done; local verification complete except two named limits; consolidation still gated

The founder-approved three-byte SQL correction is applied to the three named integration files (+1 byte each, checksums recorded, 0 CR bytes remain, tests pass). The four slow in-memory-engine migration tests passed (FG-04 45, daily outflow 65, responsibility assignments 8, combined 8). App root-level typecheck 0 errors; ops-dashboard typecheck 0 errors; the literal whole-tree app typecheck still runs out of memory and is not a pass; ops-dashboard has no unit tests. Every registered test file is now covered by a run (W57-W59). The migration register is updated in place (hosted status NONE for every row; S2-1..S2-4 have no repository test: gap recorded). No Git mutation; consolidation not certified; the transition to application integration is prepared, not started. Details: `CHIUBA_CONSOLIDATION_PLAN_W54.md` (W59 record).

---

## W63 STATUS (12 December 2026): consolidated into Expo and pushed (see the W63 record in `CHIUBA_CONSOLIDATION_PLAN_W54.md`)

All legitimate engineering from both lineages is committed on `expo-sdk-57-upgrade`. Evidence classes unchanged: simulated / in-memory engine only; nothing hosted-, provider-, device- or operationally verified. Migrations unapplied. Standing alert unchanged.
