# End-of-day report, 2026-11-12 (second closure mandate)

**Money Movement & Financial Integrity: OPEN. Chiuba is NOT eligible for a controlled real-money launch.** This report supersedes the status lines of `closure_mandate_final_2026-11-12.md` where they differ (the earlier one stays as the morning record). Evidence levels are kept apart: a mock is not a provider, a script is not a browser test, a local result is not a Chiuba-dev result. Nothing was committed, pushed, deployed or published; production was never touched; `VFD_MOCK_MODE=true` and `OTP_MOCK_MODE=true` unchanged; no paid project, plan or feature was created or enabled; nothing on Chiuba-dev was written to today beyond the morning's approved migration.

## 1. Completed today (second round)
- Reverified Chiuba-dev read-only (identical to the morning); migration `20261112120000` still correct and valid.
- Bills: dedicated real-database journey (15/15) and two airtime/data parity cases (15/15).
- Browser: Command Center rerun on the latest code (45/45) and **refund-from-evidence in the browser (10/10)**, closing that gap.
- Found and fixed (locally) a real defect: `money_integrity_report` **times out under load** (12 simultaneous calls all failed on Chiuba-dev); added a shared computation (isolated 6/6).
- Notification reliability: full investigation, measured, proposal plus draft SQL (not applied).
- Backup/restore: hosted status inspected read-only; local logical restore rehearsal with a full integrity comparison.
- Documents: Chiuba-dev decision paper, VFD request package, operational readiness assessment, hosted-project cost/access plan, registers.

## 2. Already completed and reverified
Audit migration on Chiuba-dev; support-attention fix; recovery page; fail-closed ordering; `evidence-reference` race fix (30/30); notification test fixes; manifest passes; 189-file isolated suite; S1 and R-053 matrix files (see section 4).

## 3. Code changes and their evidence
| Change | Files | Evidence |
|---|---|---|
| Shared integrity report | new `lib/integrityReportShare.ts`; `opsMoneyChecks.ts`, `opsDrilldown.ts` call it | isolated 6/6 (12 callers → 1 computation; errors and malformed answers never cached); live files that use the controls rerun: `ops-money-checks` 4/4, `old-pending-withdrawal` 14/14, `admin-routes-http` 26/26, `withdrawal-controls` 3/3, `money-flows-http` 33/33, `ops-api` 12/12. Not re-probed on Chiuba-dev |
| Operator search and history | `outwardPayments.ts` (optional search argument, evidence notes), `adminOps.ts` (`GET /payments/:id/history`) | `old-pending-withdrawal` 14/14 and the 55 browser checks |
| Support attention | `supportAttention.ts` | `attention-large-population` 7/7 (5 failed before), `staff-attention` 6/6, browser |
| Recovery page | `PaymentsAwaitingProviderPage.tsx`, `App.tsx`, `Layout.tsx` | dashboard typecheck; browser 45/45 + 10/10 |
| New tests | `utilities/bills-live-journey.test.ts` (15), `airtime-data-journey` +2, `dashboard/integrity-report-share.isolated` (6), `attempt-fail-closed` +1 strict-order case and +1 all-failure-forms case, `attention-large-population` (7), `old-pending-withdrawal` +1 | as listed |
| Test fixes (no assertion weakened) | `evidence-reference` (settle before seeding), `worker-crash-recovery` (bound scales with backlog), `roadmap-phase1` (drain events) | 30/30, 1/1, 31/31 |
| Proposal only, not applied | `supabase/proposed/20261113100000_notification_delivery_priority_rank*.sql` | rolled-back rehearsal |
**A mistake of mine, found and corrected:** I overwrote the committed isolated test `tests/utilities/bills-journey.test.ts` (46 tests) with my new live test (the tool said "updated" and I missed it). The isolated run showed 40 fewer tests, I traced it to the manifest and git, restored the original byte-for-byte from HEAD (blob hash `9a068bf…` identical; it had no uncommitted changes at the start of the mandate) and renamed mine to `bills-live-journey.test.ts`.

## 4. Test runs (exact counts and environments)
| Environment | Result |
|---|---|
| Live manifest, 89 files (twopin; S1 and matrix where a file requires it) | **86 fully passed (one with 1 skipped test), 2 failed (1 test each), 1 not run.** 876 tests passed, 2 failed, 1 skipped (latest result per file; `live_manifest_results_2026-11-12.json`) |
| Isolated, no database | **190/190 files, 3,165 passed + 6 expected-fail** |
| S1 (`evid_test`) | `decision-paths` 8/8, `money-outcome` 26/26, `monitoring` 10/10 |
| R-053 matrix (`evid_matrix`) | `ledger-movement-key` 6/6, `function-permission-matrix` 11/11, `decision-snapshots` 7/7, `transaction-status-guard` 13/13 |
| Browser (Edge, local stack, disposable staff) | Command Center and recovery workflow 45/45; refund-from-evidence 10/10 (silent-provider stub) |
| Chiuba-dev | read-only queries and RPC calls; load probe (read-only) |
| Hosted developer project | none |
| VFD sandbox | none (historical 18/18 preserved) |
| Production | none |
Isolated, no database (final, after every source change of the day, with the original `bills-journey.test.ts` restored): **190 of 190 files, 3,165 passed + 6 expected-fail (3,171)**; the 6 new tests are the shared-report tests. The earlier same-day run of 3,159 + 6 had 189 files; the interim 3,119 figure was taken while I had wrongly overwritten the committed bills test.

## 5. Failed, skipped and unrun
`admin-security.e2e` 14/15 (MFA, needs real Supabase Auth); `dev-tools.e2e` 11/12 (needs a registered developer project); `vfd-sandbox-e2e` not run (deliberate); `unbalanced-transactions-check` 1 existing skip; `decision-paths` skips on twopin by design (passes on S1). No intermittent file remains. Neither failure can run locally: no Docker or Go, so no real GoTrue (option E in the plan would need an approved toolchain download).

## 6. Chiuba-dev baseline
Unchanged and reverified: 13 integrity measures ("attention"), 34 open findings, 255 pending (all test-origin by name/prefix, none with a provider attempt or marker, 202 moved no money), operating account −₦86,076 (mostly referral rewards and "test"/"live verification" reversals; 145 of 180 entries on test transactions), 1,352 notifications queued, last reconciliation 2026-10-09, UTC. New: `money_integrity` fails under load (12 simultaneous calls). Decision paper: `chiuba_dev_baseline_decision_paper_2026-11-12.md`. Recommended: leave as is (A) and later build a fresh disposable developer project (C); do not close, fund or neutralise anything on dev.

## 7. Backup and restore
**OPEN.** Chiuba-dev: `pitr_enabled:false`, no backups; no production project in the account; plan and prices not visible. Local logical dump/restore rehearsal (not a Supabase backup): 559 MB, dump 20 s, restore 100 s, 0 errors; identical rows, functions, triggers, indexes, constraints, RLS, policies, grants, effective function privileges, ledger/audit hashes and integrity report; append-only protections intact. `backup_and_restore_status_2026-11-12.md` has the founder checklist.

## 8. Notification reliability
Measured: a critical delivery behind 6,000 queued rows waits 300 minutes; the dispatcher query has no supporting index; no claim lease (possible duplicate sends); ordinary messages expire after 12 h unsent. Proposal (priority rank behind a flag, claim lease, bounded concurrency) with draft SQL, rehearsal numbers (critical in the first batch; 1.9 ms vs 34 ms) and rollback: `notification_priority_proposal_2026-11-12.md`. **Not implemented: frozen platform, needs founder approval.**

## 9. VFD request package and callback status
`docs/launch/VFD_REQUEST_PACKAGE_2026-11-12.md`: a send-ready message (not sent), callback specification and checklist, tracking sheet. **Callback: NOT REGISTERED** (no production host exists; the header scheme `x-auth-token: Bearer <secret>` and handling are specified).

## 10. Bills and virtual-account readiness
Bills: the internal engine is proven on mock (isolated 46 + disposable PostgreSQL 15). Provider mapping is not built (Chiuba models `payBill(billType, customerId, amount, reference)`, VFD's flow needs biller code, payment item and validation; live mode refuses). Virtual accounts: live creation refuses; needs VFD answers and the identity flow. Both blocked externally (X-9, X-10).

## 11. Command Center
All 31 controls and 14 money controls visible; uncertain outcomes never green; payments older than 30 days searchable (reference, part, provider reference, customer, account number, status filter); evidence attach changes nothing; same person blocked by page and server; independent approval completes (fee once, no refund) or refunds (once, no fee); contradictory evidence refused and logged; restricted roles 403; decision history with actors; support attention with 773 open tickets, no 431, zero console errors for the all-permission account (one cosmetic 403 for a restricted role, OW-42). **Not covered:** browser MFA; Chiuba-dev (needs a staff session or hosted URL: run the API and dashboard against Chiuba-dev yourself and sign in, I will not take credentials).

## 12. Registers
Work register OW-01..OW-52 (new today: OW-48 bills, OW-49 shared integrity report, OW-50 backups, OW-51 operational readiness, OW-52 production project; updated OW-35, 38, 40, 41); external register X-1..X-18 (new X-17 production project, X-18 plan and prices); founder register D-MF-18..24.

## 13. Founder decisions required (recommended option, consequence)
1. **Hosted developer project** (OW-35): approve a NEW disposable project (recommended), or the local GoTrue route (needs a toolchain download), or leave the two tests open. Cost: read the plan first.
2. **Backup protection** (OW-50): enable and verify daily backups (PITR if the recovery objective needs it) and an interim logical dump; then a restore into a NEW project. Cost: paid plan features.
3. **Notification priority** (OW-41): approve Part A behind the flag, Part B and Part C separately; confirm push/SMS provider limits.
4. **Chiuba-dev baseline** (OW-44, OW-45): recommended leave as is and later a fresh project; no closing, funding or neutralising on dev.
5. **Operating-account funding policy before launch** (OW-45).
6. **Explicit test-account marker** to replace name-based exclusion (OW-37).
7. **Named operational owners**, on-call and incident procedure (OW-51).
8. **Review and commit** today's local changes through the normal process (they are all uncommitted).

## 14. External actions required
VFD written answers and production credentials (X-1..X-10), callback registration after a production host exists (X-7), controlled production verification (X-8), SCUML confirmation (X-11; submitted is not registered), a production project or read-only access (X-17), Supabase plan and prices (X-18), production time zone (X-14), a Chiuba-dev staff session (X-15).

## 15. Status
**OPEN.** Critical requirements still unevidenced: real-provider verification, a successful hosted restore, MFA end to end, critical-notification latency, a clean explained baseline and operating-account policy, named operational ownership, production inspection, and release of today's code.

## 16. Controlled real-money launch
**Not eligible.** Gate 9 of the controlled-launch gate (internal engineering on mocks and disposable databases) is met; gates 1-8 are not (`operational_readiness_assessment_2026-11-12.md`).
