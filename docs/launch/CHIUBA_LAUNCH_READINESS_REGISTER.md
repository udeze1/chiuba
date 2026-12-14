# Chiuba launch readiness register (six pillars), started 2026-11-28

Standing pre-launch responsibility. Target: 100% EVIDENCE-VERIFIED readiness before launch. Status vocabulary: CLOSED, IMPLEMENTED - NOT VERIFIED, PARTIAL, OPEN, BLOCKED, DEFERRED, BLOCKED - PRODUCTION API REQUIRED.
Nothing below is claimed ready because code exists or isolated tests pass. No pillar is at 100% today; the reasons are listed per pillar. Existing items keep their own IDs (OW-nn, FI-nnn, D-MF-nn); no new workstream IDs were created.

## How this review was done (2026-11-28)
- Read-only SELECTs against Chiuba-dev (project `pjvspgmciblnmmulkena`, development data, not production): balances against ledger, transaction states, contribution claims, payout state, support and dispute state. Raw numbers are in this file.
- Code and component mapping from `backend/src` and the existing test directories (not re-executed in this pass; their last recorded results are cited from the registers).
- IMPORTANT LIMIT: Chiuba-dev holds development and simulation data (mostly test groups and fixtures; the origin marker covers only part of it, OW-53). Its numbers show whether controls held and whether anything new appeared; they are not proof of behaviour with real customers. No hosted backend, real provider, production project or real device run exists (OW-91, OW-01, OW-52).

## Cross-cutting launch blockers (affect every pillar)
| Blocker | Status | Basis |
|---|---|---|
| Hosted backups and tested restore (OW-50, D-S1-01) | BLOCKED (founder approval and cost) | Chiuba-dev `pitr_enabled:false`, no hosted backups. Manual encrypted backups exist (BKP-2026-11-28-01) and were restored in full on a local database, which proves the method, not hosted recovery |
| No approved runtime: no hosted API, no scheduler (OW-91, OW-90) | BLOCKED | Reconciliation last ran 2026-10-09 (174 runs total); no continuous monitoring, retries, recovery jobs or SLA timers run anywhere unless a developer starts the API |
| Real provider flows (OW-01, OW-02, OW-03, OW-04, OW-11, OW-12) | BLOCKED - PRODUCTION API REQUIRED | Deposits, withdrawals, reversals, bills never run against real VFD money; sandbox behaviour is not contractual |
| Production project not inspectable (OW-52) | BLOCKED | The organisation contains only Chiuba-dev; production state, time zone, B-SEC-01 and R-053 unverifiable |
| Treasury hardening not installed hosted (OW-70, 85, 90, 93, 97) | PARTIAL | Verified on disposable databases; hosted installation awaits founder approval |

## Pillar 1: Accurate balances
- **Implementation:** `accounts` and `ledger_entries` (hash-chained, immutable by trigger for every role); the only writers are the atomic functions `process_ledger_credit`, `process_ledger_debit`, `process_wallet_transfer`, `process_platform_*`; `lib/ledger.ts`, `lib/ledgerInspection.ts`, reconciliation (`lib/reconciliation.ts`, 8 checks), Financial Integrity Monitor, `treasury.ts` for platform money.
- **Evidence (read-only, Chiuba-dev, today):** 11,506 accounts checked; 23 `user_main` accounts differ from their ledger net, total ₦511,655. This is EXACTLY the already-documented historical set (FI-011: A1 10 accounts ₦500,000 from 2026-07-04 corrections, A2 13 accounts ₦11,655 from 2026-09-21 fixtures); 0 created after 2026-10-01, so no new drift. 13 of 4,091 accounts with entries have a last `balance_after` not equal to the balance (not individually matched to the A1/A2 set in this pass: to be confirmed). No customer (`user_main`) account is negative. Float counter -578,579 vs events -563,079, difference -15,500, static (OW-93, accepted historical exception, monitored by `treasuryDrift.ts`).
- **Verified controls:** non-negative customer balances, row-locked atomic postings, hash chain (CG-series guards), commit-time balance check (OW-62 proposed), counter ownership single-writer (OW-70, disposable).
- **Weaknesses and gaps:** a customer's displayed balance rests on the `accounts.balance` counter; nothing recomputes it from the ledger on read or on a schedule in production (reconciliation exists but runs only when a developer starts the API, OW-91). Success-without-ledger rows exist historically (413 non-fee-type rows ₦3,389,369 plus 4,322 emergency-fund disbursement fixtures; all fixtures, FI-011/OW-59), and the DB-level success-requires-ledger guard (`20261119120000`) is still not applied hosted. Several integrity migrations remain unapplied hosted (file list in `MIGRATION_STATUS_INVENTORY.md`).
- **Status:** PARTIAL. **Next:** founder-approved hosted install of the pending integrity migrations in the inventory order; scheduled reconciliation on an approved runtime; display-vs-ledger parity check in the monitor.

## Pillar 2: Reliable payment verification
- **Implementation:** `routes/webhooks.ts` (signature-verified provider webhooks, evidence in `providerWebhookEvidence.ts`), `transaction_attempts`, idempotency (`lib/idempotency.ts`, `strictIdempotencyKey.ts`), `tpv.ts`, stranded-transaction recovery, pending escalation, `withdrawalControls.ts`, per-payment authorisation (two-PIN), provider reconciliation routes.
- **Evidence (read-only):** transactions success 15,823, pending 255, failed 84, reversed 73; duplicate idempotency keys 0. 255 pending older than one day (withdrawal 140, payout 56, airtime 32, transfer 20, bill 5, data 2), oldest 2026-08-01: classified in OW-44 as development leftovers (never executed or provider mock), with a recovery horizon and operator interface built (OW-40, 14/14 disposable).
- **Weaknesses and gaps:** no real provider webhook ever received (OW-01, BLOCKED - PRODUCTION API REQUIRED); webhook retry behaviour unknown (OW-02); mock mode returns success for deposits (OW-80, a self-funding path that must be impossible in production mode: confirm the production boot guard covers it before launch); VFD reversal and bill flows untested with real money (OW-04, OW-11). Stranded-transaction recovery and pending escalation need a running scheduler (OW-91).
- **Status:** BLOCKED - PRODUCTION API REQUIRED for provider-backed verification; internal idempotency and attempt recording PARTIAL (isolated and disposable-database verified, not hosted). **Next:** VFD written answers and tunnel test (founder action), OW-80 production-mode proof, hosted runtime.

## Pillar 3: Correct contribution records
- **Implementation:** `routes/groups.ts` contribute path, `lib/contributionClaim.ts` (atomic claim: `transaction_id IS NULL` database claim, UNIQUE (group, cycle, member)), 97%/3% pool and Emergency Fund split, `₦100` contribution fee via chiuba_operating, `groupMoneyReconciliation.ts`, 6-check reconciliation including group pool.
- **Evidence (read-only):** 3,649 paid contributions; 0 duplicate (group, cycle, member); 0 transactions claimed by more than one contribution; 1,287 paid rows with NO transaction (1,264 with no `paid_at`, created 2026-08-01 to 2026-10-09; 23 with `paid_at` of 2026-08-08 = monitor F13/OW-72). All 1,287 sit in test-named groups; none created after 2026-10-09.
- **Finding (documented 2026-11-28):** the database does NOT forbid a paid status without a transaction; only the application path guarantees it. Today's 1,287 are test fixtures (likely written by test fixtures that set a paid status directly: hypothesis, not proven).
- **Pillar 3 closure programme (2026-11-28), disposable and read-only only; reports `PILLAR3_CONTRIBUTION_GUARD_REPORT.md`, `PILLAR3_HOSTED_INSTALLATION_PACKAGE.md`; local commit `e0330f0` (branch `pillar3/paid-contribution-guard`, unpushed):**
  - NOT VALID CHECK rejected with measurements (refuses unrelated updates of the 1,287 legacy rows, can never be validated).
  - Trigger guard `20261130100000_contribution_paid_requires_transaction` IMPLEMENTED and TESTED on disposable databases. After the Stage 1 review the guard checks the RELATIONSHIP, not only presence: the transaction must exist, be a `contribution`, be initiated by the row's user, record the row's group and cycle, and not be claimed by another row (existence alone could not prove the transaction belongs to this contribution). Revised up sha256 `67d5edb4...e321`, down `9bd1db3a...`. The transaction's status is deliberately not checked (the route writes the paid row in parallel with the success mark).
  - Evidence the relationship rule fits reality: on Chiuba-dev (read-only) all 2,362 linked paid rows already conform; 0 shared transactions; the 1,287 legacy rows stay untouched.
  - Results (clean disposable databases with the guard installed): guard matrix incl. wrong type, other member, other cycle, already-claimed and nonexistent transaction 4/4; contribution and payout API journeys 12/12; missed-contribution, paid-write failure, Emergency Fund and payout crash windows 26/26; OW-84 atomic chargeback refund 18/18; payout-hold, rotation-renewal and freeze 24/24; Emergency Fund debt 15/16 (scenario 15 fails identically with the guard disabled: pre-existing, unrelated); isolated evidence suites 67/67 with and without the guard (plus 97/97 other isolated contribution suites with the guard); rollback, reinstall and re-apply left rows, ledger, balances and transactions identical.
  - Test fixtures updated (no assertion changed): fixtures that wrote paid rows without a transaction now give them their own contribution transaction; fixtures that deliberately model a LEGACY row (the evidence-layer anomaly tests) write it through `legacyContributionWrite`, which switches the guard off for that statement only.
  - Not run: `full-lifecycle-simulation` (its contribution writes already carry a transaction; the file needs more than 25 minutes), `dev-tools.e2e`.
  - Hosted installation package prepared; fresh encrypted backup BKP-2026-11-28-02 taken (see the package); NOT installed: awaiting the founder's approval (frozen Group Savings).
  - Customer-visible receipt: NOT verified on a device (no physical test device available to this session). Code reading of `AddMoneyGroupScreen.tsx` found FI-040 (the screen announced success for a processing answer and showed no cycle or reference), now corrected locally and not device-verified.
  - FI-040 CORRECTED LOCALLY (commit `1315b29`, unpushed, not deployed): the screen shows success only on an explicit confirmation, "being verified" for a 202, "not completed" with a next step for a failure, cycle and reference when available, one request per tap, and the same idempotency key after an unknown outcome. 11/11 focused tests, mutation control fails 3, typecheck clean for the changed files. NOT verified on a device.
  - Separate findings recorded, not fixed: FI-038 (cycle-opening upsert can reset a paid row to pending), FI-039 (a refunded contribution still reads paid), FI-040 (above).
- **Status:** PARTIAL. IMPLEMENTED and tested on disposable; NOT installed hosted; device receipt verification NOT done (blocked: no physical device in this session; needs the founder's device and a test account with test funds). **CLOSED requires:** approved hosted install with post-install checks passing, and the receipt verified on a device (including processing, failure and retry).
- **Next:** founder decision on the hosted install of `20261130100000`; a device session for the receipt (and the FI-040 decision).

## Pillar 4: Clear payout management (investigated 2026-11-29)
- **What a payout is:** an internal ledger movement (group pool to the member's wallet); no provider request exists, so the ledger is the only evidence of "paid".
- **Evidence (read-only Chiuba-dev + disposable copy of its data):** payouts success 1,130, pending 56 (NGN 208,720): 36 ledger-posted with status never closed (test pools), 18 superseded duplicate attempts (recipients already paid), 2 fixtures without evidence, 0 where a member may still be owed. 54 have no idempotency key and all are outside the reconciliation window (FI-042). No restricted recipient is due today; the hold table is empty.
- **OW-73 (frozen or closed recipient):** the A4 hold is implemented, its migration is installed on Chiuba-dev, and it is verified on disposable databases for: frozen before payout, frozen after queued (held, stays pending, paid once after release), frozen after money moved (bookkeeping completes, no second payment), repeated and concurrent attempts, closed, reactivation, never skipped or redirected. Policy unchanged: held, never skipped, never redirected, no manual override. A race (frozen between the check and the wallet lookup was answered "wallet not found" with no hold) was reproduced and fixed locally (FI-041).
- **Changed locally, uncommitted (worktree chiuba-pillar4):** 7 lines in the payout engine, a read-only classifier and command, three test files. Tests: transitions 4/4, hold 10/10, payout and freeze suites 26/26, crash windows 26/26 (one transient failure on a first run, passed on rerun), classifier 6/6. No migration, no hosted write.
- **Open:** FI-042 (one-time hosted reconciliation of 36 and closure of 18 + 2 need your approval), FI-043 (the held-payout message does not tell the member the account is restricted; frozen templates), FI-044 (observation), the engine fix is not deployed (no runtime), customer-visible payout status not device-verified, scheduler not running (OW-91).
- **36-payout reconciliation package, version 2 (2026-11-29), prepared, verified on disposable restores, NOT executed:** exact 36 ids, NGN 36,000, per-record ledger evidence; bounded, fail-closed SQL (sha256 `b3213d92...513b`) in one transaction with row locks, expected 36 status changes AND 36 outcome rows. The review found the first version unsafe in one respect: it omitted the operational-history row every other successful payout has (1,127 of 1,130); v2 writes it (admin_assisted, not self_recovered). Execution method (supabase db query --linked) verified without a hosted write: single transaction, errors persist nothing, success proven only by the after-snapshot, and a killed client does not stop the server so an interrupted run must be checked, never assumed. Backup gate: local restore verified; hosted backups, point-in-time recovery and independent passphrase custody ABSENT (BLOCKER). Package: `PILLAR4_36_PAYOUT_RECONCILIATION_PACKAGE.md`. The six disposable databases were dropped. The 18 duplicates and 2 fixtures remain separate pending decisions.
- **Stage 10 (2026-11-29), kept as separate items:** (1) BACKUP CUSTODY: NOT ESTABLISHED, BLOCKED on founder action (one laptop holds all backups and the passphrase; arrangement, founder steps, recovery procedure and verifier prepared: `PILLAR4_BACKUP_CUSTODY_AND_RECOVERY.md`). (2) HOSTED BACKUP / PITR: ABSENT (limitation, unchanged). (3) EXACT CLI METHOD: the real file could not be run through supabase db query --linked without a hosted write; verified instead with SELECT-only hosted runs and a single-message execution on a disposable restore; a client disconnect does NOT roll back (the disconnected run committed), so the rule is wait, inspect read-only, establish the outcome, then decide. (4) FINAL FOUNDER APPROVAL of the exact SQL (sha256 `b3213d92...513b`, recomputed, matches): not given; checklist `PILLAR4_36_PAYOUT_EXECUTION_CHECKLIST.md`. (5) FI-041 deployment, (6) FI-043 wording, (7) FI-044 resume lease, (8) 18 duplicate terminal closures, (9) 2 fixture classifications: each unchanged and separate.
- **Status:** PARTIAL. Not CLOSED: the hosted backlog is unresolved, the fix is undeployed, the customer wording is wrong, and nothing is device-verified.

## Pillar 5: Proper default handling
- **Implementation:** missed-contribution detection and removal, free-rider enforcement, Emergency Fund 3% skim and shortfall cover, EF debt attribution and recovery (`emergencyFundDebt.ts`, atomic repayment RPCs), Trust and Group Behaviour penalties, rule engine gating (`rules.ts`).
- **Evidence (read-only):** contribution outcomes paid_on_time 3,542, paid_early 103, missed 3,111, pending 1,543, recovered 4; 2,576 EF debts on file (OW-17/18: 1,542 earlier unproven debts; repayment-log rows deleted and not reconstructable, OW-18).
- **Weaknesses and gaps:** the history behind the debt records cannot be fully proven (OW-18); repayment idempotency on the client uses a time-based key (OW-78); collusion detection absent (frozen carry-forward). No real-customer default scenario has run; scheduler dependent (OW-91).
- **Status:** PARTIAL (rotation dress-rehearsal 10 members x 10 cycles passed per the freeze checkpoint; not hosted, not real money). **Next:** OW-78 fix proposal, hosted runtime so detection actually runs, a documented default policy page for customers.

## Pillar 5: Proper default handling: investigation started 2026-11-29 (baseline report `PILLAR5_DEFAULT_HANDLING_BASELINE_REPORT.md`)
- **Worktree and branch:** `chiuba-pillar5`, `pillar5/default-handling`, from `c221379`, clean. Read-only evidence only; nothing changed, nothing hosted.
- **What works (verified by reading and data):** the miss job marks a row missed atomically and never marks a paid member missed; two consecutive misses remove the member (94 members with a streak of 2, none still active); a payout to a removed recipient is refused (0 ever paid); debt survives removal and gates future joining; the leader removal is atomic with succession.
- **Findings (all OPEN, nothing fixed):** FI-045 removed recipient can stall the rotation and the notice goes to the wrong person; FI-046 a recovered miss still counts against payout order; FI-047 no excuse or dispute route and no grace pause for platform outages; FI-048 non-atomic non-leader removal; FI-049 documented sequence differs from code; FI-050 stale obligations and slots of removed members; FI-051 removed members' debt and forfeiture not explained.
- **Founder decisions needed (none blocks the first stage):** replace or shrink for a removed member's slot; counter meaning (recovered miss); who may excuse a miss and with what evidence; grace pause for platform outages; the removal explanation.
- **Stages 1 to 4 (2026-11-29), report `PILLAR5_DEFAULT_HANDLING_REPORT.md`:** FI-045, FI-046, FI-047 and FI-048 REPRODUCED on a disposable database through the real payout engine, miss job and removal function (stall with the notice sent to the removed member; a recovered miss still passes a member over; an excused miss does not prevent removal while the resolver is off; a lost group-count update in 6 of 6 concurrent removals). FI-048 FIXED LOCALLY (proposed atomic removal function `20261201100000_remove_member_atomic`, app change with fallback; 10 disposable tests): IMPLEMENTED - NOT VERIFIED hosted, uncommitted, migration not installed, not deployed. Founder decision packet delivered (slot policy, recovered misses, who excuses, grace pause, removal explanation); no decision taken, none assumed. FI-045, 046, 047, 049, 050, 051 remain OPEN awaiting decisions.
- **Status:** PARTIAL (investigated, one defect fixed locally, policy decisions outstanding). Pillar 5 is not close to ready: the default rules run, but two member-harm paths (FI-047, FI-045) have no remedy. Backup custody is deferred by D-MF-61 (mandatory pre-launch, not established).

## Pillar 6: Good customer support and dispute resolution
- **Implementation:** `routes/support.ts`, support tickets with SLA engine, priority scoring, auto-routing, fraud escalation, chargeback cases (`chargebackFollowUps.ts`, atomic refund migration `20261118120000`), `supportAttention.ts`, delivery health, My Tickets / Ticket Detail / Feedback Centre screens, admin UI.
- **Evidence (read-only):** tickets open 369, in_progress 12, resolved 45, closed 6; 363 open tickets unassigned; every open ticket is older than 7 days (oldest 2026-07-22); chargeback cases refunded 4, denied 5; `disputes` table empty. No SLA timer, assignment or notification worker runs without a hosted runtime (OW-46: 1,352 notifications queued with no worker).
- **Weaknesses and gaps:** staff workflow not browser-tested against Chiuba-dev (OW-20, OW-43); chargeback status committed before the refund credit (OW-84, code reading only, NOT TESTED); no on-call, incident procedure or support playbook ownership (OW-51); SMS/push/mailbox delivery needs real-device and provider verification (support P0 memory item). A customer cannot today be told "we received it, here is the SLA" by a running system.
- **Status:** PARTIAL (engine verified in tests; not operated). **Next:** test OW-84 on a disposable database and fix if confirmed, support playbook and ownership, runtime plus notification worker, device verification.

- **Investigation 2026-11-29 (report `PILLAR6_SUPPORT_AND_DISPUTES_REPORT.md`; worktree chiuba-pillar6, branch pillar6/support-disputes, clean):** strengths: idempotent encrypted ownership-checked intake, staff queue/SLA/escalation, atomic refund, audited trace, internal dispute tracker. Findings (OPEN, nothing changed): FI-052 a customer cannot link a transaction to a ticket (0 of 432 linked); FI-053 no dispute route or reinstatement for missed contribution, removal or debt; FI-054 the customer cannot see a refund case; FI-055 nothing runs the support operation (381 tickets over 7 days old, no scheduler, owner or playbook); FI-056 late duplicate complaints. Status: PARTIAL (not launch-ready). Consolidated six-pillar position: `CHIUBA_SIX_PILLAR_CONSOLIDATED_READINESS_REPORT_2026-11-29.md` (docs root).

## Priority order of remediation (no hosted write without approval)
1. Hosted runtime, backups with a tested restore, scheduler (cross-cutting; unblocks pillars 1, 2, 4, 5, 6).
2. Treasury hosted installation package (separate approval gate, see the master execution report).
3. Pillar 3 database guard (paid requires transaction) and OW-84 chargeback ordering test (both disposable-first).
4. Pillar 4: classify the 56 pending payouts; designed held-payout state (OW-73).
5. Production-mode proof for OW-80; VFD answers (OW-01..04).
6. Device verification of customer-facing messages for balance, contribution receipt and payout status.

## Honest readiness statement
Chiuba is NOT at 100% verified readiness. Controls on balances, duplicate contributions and idempotency are strong in code and on disposable databases and held on today's read-only evidence with no new drift; every pillar still depends on a runtime, backups, a real provider and device verification that do not exist yet. Blockers stay open and visible above.


## Cross-cutting update 2026-11-29: backup custody deferred (D-MF-61)
Independent backup custody is DEFERRED by founder decision. It is NOT a blocker to continuing development and bounded engineering verification; it REMAINS a mandatory pre-launch requirement and is NOT established. The cross-cutting blocker row "Hosted backups and tested restore (OW-50)" above is unchanged (hosted backups and PITR absent). Do not read the deferral as permission for any hosted financial write or migration.

## Pillar 4 handover at the close of the investigation phase (2026-11-29), recorded accurately
Pillar 4 remains PARTIAL (not closed). State of each item: (a) the 36-payout reconciliation package v2 (SQL sha256 `b3213d92...513b`, NGN 36,000) is technically prepared and verified on disposable databases; it has NOT been executed on Chiuba-dev and has no approval; (b) the 18 superseded attempts (NGN 170,720) are CANDIDATES for terminal closure, not approved closures; (c) the 2 fixture payouts (NGN 2,000) remain separately unresolved; (d) FI-041 (frozen-recipient race) is fixed locally in the chiuba-pillar4 worktree, uncommitted, NOT deployed; (e) FI-042 OPEN; (f) FI-043 (held-payout wording) and FI-044 (resume lease) are recorded limitations; (g) package v1 (sha256 `fc6f79e0...275b`) is archived as superseded in `pillar4_36_payout_package/superseded_v1/`; (h) no hosted financial write, migration, provider call, commit, push or deployment has been performed in Pillar 4; the accepted v2 SQL is unchanged. Pillar 5 (default handling) starts as its own workstream.


## Planning update 2026-11-29 (read-only; nothing installed, merged or deployed)
Four planning documents were produced: CHIUBA_FOUNDER_DECISION_PACKET_2026-11-29.md, CHIUBA_ENGINEERING_INTEGRATION_MAP_2026-11-29.md, CHIUBA_FINANCIAL_INTEGRITY_AND_MONEY_MOVEMENT_ROADMAP_2026-11-29.md and CHIUBA_MASTER_EXECUTION_ROADMAP_2026-11-29.md (docs root). They record 42 founder decisions (none taken), the worktree and migration integration map, the money-movement closure sequence and a seven-phase roadmap. **Corrections to earlier wording (append-only):** (1) the Pillar 1 line "install the pending integrity migrations in the inventory order" is superseded by the migration manifest in the integration map: most of the migrations once listed as proposed are INSTALLED on Chiuba-dev (hosted history, 249 rows); the genuinely pending ones are the Treasury set, `20261130100000`, `20261201100000` and older proposals that must be re-validated first. (2) The statement that no off-laptop backup copy exists is incomplete: three older encrypted backups (2026-11-27 bundle and storage, 2026-11-28 pre-OW94 dump) are stored in the founder's OneDrive ChiubaBackups folder under the earlier approval (D-MF-59); the newest backup is not, the passphrase is still held on one laptop, and no round-trip decryption test exists, so independent custody remains NOT established (D-MF-61). No pillar status changed.


## Phase 1 verification note 2026-11-29 (`CHIUBA_PHASE1_TIER0_VERIFICATION_REPORT.md`)
No pillar status changed. Findings that affect planning: two older migration proposals (20261117100000, 20261118130000) are already in effect on Chiuba-dev through other installed migrations; the installed success-requires-ledger guard is stricter than the reviewed proposal (includes reward): verification pending for the referral-reward path (Pillar 1); the founder's main-tree-only identity and email-change work (adminStaff.ts, auth.ts, forwardedUserRpc.ts, emailChange.ts) must be integrated deliberately.


## Phase 1 closeout / Phase 2 note 2026-11-29
Pillar 4 commit ed99a27, Pillar 5 commit 531f5b3 (local only). Pillars remain PARTIAL. Phase 2 decisions P2-01 to P2-24 are awaiting the founder (`CHIUBA_PHASE2_CONSOLIDATED_FOUNDER_DECISION_REPORT.md`). No status was upgraded.


## Migration investigation note 2026-11-29
No status upgraded. Installation plan prepared (7 ordered steps, hashes recorded) in CHIUBA_CONTROLLED_INSTALLATION_SEQUENCE.md; six proposals retired as already in effect or superseded; 20261120100000 never applies. See CHIUBA_MIGRATION_INVESTIGATION_COMPLETION_REPORT.md.


## Closure programme Stages 1-3 note 2026-11-29
No status upgraded; see CHIUBA_CLOSURE_PROGRAMME_STATUS_REGISTER.md. No pillar meets its closure evidence requirement yet.


## Stage 3 final verification note 2026-11-29
No status upgraded. Database-only installation session (5 files) is technically unblocked pending the founder backup choice and exact-file approvals; step 5 remains BLOCKED on runtime and integration.


## Stage 4 Session A note 2026-11-29
Session A not started: backup custody (D-MF-61) is a stop condition; five migrations remain OPEN, none applied.


## Session A restore-test note 2026-11-29
Backup gate satisfied for Chiuba-dev development data (custody waived by the founder; mandatory before launch). No migration applied.


## Session A packet note 2026-11-29
Backup gate satisfied (Chiuba-dev dev data); restore test accepted; disposable DB dropped; five migrations OPEN awaiting individual approvals.


## Session A migration 1 note 2026-11-29
20261117130000 installed on Chiuba-dev (development only). History 250 rows. Pillar status unchanged (no pillar meets closure evidence).


## Approval rule restated 2026-11-29
Migration 1 executed without explicit exact-file approval (assistant misread an ambiguous prompt); preserved at the founder's direction. Execution requires an explicit approval naming exact filename, full SHA-256, Chiuba-dev project and purpose.


## Migration 2 review note 2026-11-29
Review complete, recommendation APPROVE FOR FOUNDER REVIEW; not approved or executed. No pillar status change.


## Session A migration 2 note 2026-11-29
20261118110000 installed on Chiuba-dev (development only); history 251 rows; Pillar 1 treasury evidence half installed; no pillar meets closure evidence yet.


## Migrations 3-5 review note 2026-11-29
Review complete; package recommended for founder review; nothing executed. 377/1,390 groups already have a member-count mismatch (pre-existing); 6 reversals lack treasury events (OW-97, pre-existing); both preserved.


## Session A completion note 2026-11-29
All five approved migrations installed on Chiuba-dev (development), database-verified; no pillar meets closure evidence; backend runtime and Android device verification outstanding.


## Runtime assessment note 2026-11-29
Backend runtime (OW-91) still BLOCKED pending founder decisions in the Task 2 report; scheduler must stay off for first runs; Session B requires deployed c221379 and a new backup.


## Stage 4 completion programme note 2026-11-29
Integration branch built locally (not pushed); backend run locally against Chiuba-dev with scheduler off and all providers mock: 1 backend_started event only; no pillar meets closure evidence; Session B not installed; OW-91 runtime: local runtime verified for config, journeys pending.

> **Four operating principles (2026-11-30):** this document's pillars are read through the Matching / Balancing / Risk Management / Trust & Transparency framework — see `docs/CHIUBA_FOUR_PRINCIPLES_OPERATING_FRAMEWORK.md` and register decision D-FP-01 (Part 10 of `docs/CHIUBA_FOUNDER_DECISIONS_AND_POLICY_REGISTER.md`). Its gaps FP-M/B/R/T are launch-readiness items alongside the pillars.


## Founder End-to-End Acceptance Environment (founder instruction 2026-12-07)
**DEFERRED — mandatory before release approval.** Cross-cutting launch gate over all pillars. Scope, known blockers and the rule that the environment is derived from the completed existing architecture: `docs/CHIUBA_FOUNDER_DECISIONS_AND_POLICY_REGISTER.md`, entry of the same name. Checklist: `docs/CHiUBA_REAL_DEVICE_TESTING.md` section 8. Nothing built or verified.
