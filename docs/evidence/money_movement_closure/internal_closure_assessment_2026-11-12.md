# Internal closure assessment — Money Movement & Financial Integrity — 2026-11-12 (third mandate)

> **Conclusion: INTERNALLY OPEN.** All internally controllable implementation, testing and engineering review is complete. What prevents closure is **eight founder decisions** (D-MF-25 to D-MF-32), of which five gate closure. This is not production readiness; no real-provider or hosted-infrastructure claim is made. Supersedes the status lines of `end_of_day_report_2026-11-12.md` where they differ.

Persistent defaults unchanged (`VFD_MOCK_MODE=true`, `OTP_MOCK_MODE=true`). No production access, no real money, nothing committed, pushed or deployed. Chiuba-dev was read-only today: verified identical to this morning (audit hash `78980aac…`, 16,217 transactions, 19,044 ledger entries, 255 pending, 34 findings, operating −₦86,076) and it has **no** marker columns (the marker is local only).

## 1. Internal work completed
- **Baseline:** independently re-verified all 255 pending transactions (classes A 202, B 37, C 16; none with a provider attempt or outcome marker) and wrote the final recommendation and disposition policy.
- **Operating account:** traced and a seven-rule policy recommendation written.
- **Test-origin marker:** designed, built and tested on the disposable database (section 3).
- **Final engineering review** of every uncommitted change, and a commit plan (nothing committed).
- **Regression:** the whole local suite rerun with the marker enabled; three real problems found by it and fixed in tests (section 4).
- **Bills and payment journeys** reverified: `bills-journey.test.ts` still byte-identical to HEAD, `bills-live-journey.test.ts` 15/15 (all four categories), airtime/data 15/15.
- **Registers** updated; deferred external dependencies recorded as deferred.

## 2. Internal work still outstanding
1. The eight founder decisions (section 6).
2. The marker is **not applied to Chiuba-dev** (needs D-MF-25).
3. Operating-account **funding route and discretionary-spend gate are not built** (build list in the policy paper; after D-MF-29).
4. A second human review of the commits (recommended); the nine applied migrations are untracked in git until the commit plan is approved.
5. Developer Edition seeds are not yet marked (small engineering follow-up).

## 3. Test-account marker: implementation and evidence
Default-deny policy table (unreachable by API roles, audited, undeletable); `is_test_origin` on `profiles` and `transactions` (system-controlled, immutable, transaction value copied from the initiator); one audited marking function that **refuses accounts with money history**; production rejection in the database (marking and marked-account instructions refused when the policy is closed) plus a production boot refusal; 11 metric functions and reconciliation honour it; operator read route; the test factory marks fixtures when asked. Historical rows are not reclassified. Design: `test_origin_marker_design_2026-11-12.md`.
Evidence: live `test-origin-marker` **11/11** (creation, marking, idempotence, immutability, role refusals incl. anon and a signed-in customer, money-history refusal, propagation to ledger/audit via the transaction, reporting exclusion, operator route, production-closed refusal, policy audit and default-deny, backward compatibility); isolated `test-origin-policy` **7/7**; rehearsal before/after on existing data (report in both modes identical apart from a minute counter, nine `ops_*` functions identical, ACLs and security attributes identical); rollback tested; S1 and R-053 files (no marker migration) pass with marking enabled.

## 4. What the full regression found (and what I did about it)
| Finding | Cause | Action |
|---|---|---|
| `business-intelligence` new-users recount 262 vs 258 | the marker correctly excludes four marked accounts with real-looking names; the test's independent recount still used the old name-only definition | recount now follows the extended definition (D-MF-31); 24/24 |
| `emergency-fund-debt-check` 2 failures | tests that prove reconciliation flags a **real** user's anomaly used marked fixtures, which reconciliation now rightly excludes | the "real" fixtures are created unmarked (also `unbalanced-transactions-check`); 3/3 |
| `migration/notifications` | event processor takes the oldest 100/200 events; backlog from earlier tests (known OW-34/41 class) | drain-until-empty wrapper, assertions unchanged; 4/4 |
| `transaction-pin-delivery` SR-25 once | strict-FIFO leftovers consumed the one-shot dispatch (OW-41); 927 events and 433 deliveries had accumulated and were dispatched, nothing deleted | passes 5/5 twice immediately after; cause consistent but not proven |
None is a marker defect; the marker behaved as designed in every case.

## 5. Chiuba-dev baseline and operating-account recommendations
Baseline: leave Chiuba-dev as it is and document (A), and later a fresh disposable developer project (C); do not close, fund or neutralise anything on dev (`chiuba_dev_baseline_final_recommendation_2026-11-12.md`). Operating account: approve seven rules (two pockets; funded before spent; customers always paid, discretionary spending gated by a floor; alerts; two approvers; full audit) and set the floor and monthly budget before launch (`operating_account_policy_recommendation_2026-11-12.md`).

## 6. Founder decisions required (`founder_decision_brief_internal_closure_2026-11-12.md`)
D-MF-25 apply the marker to Chiuba-dev (approve); D-MF-26 back-mark history (no); D-MF-27 production policy closed (confirm at launch); D-MF-28 baseline option (A now, C later); **D-MF-29 operating-account policy and its numbers (approve rules, set floor and budget)**; D-MF-30 acknowledge error-masking in five frozen route files; D-MF-31 approve the extended test-user exclusion in the metric functions; D-MF-32 approve the commit plan. Gating closure: 25, 29, 30, 31, 32.

## 7. Source changes and engineering review
`final_engineering_review_2026-11-12.md`: 28 modified and 20 new source files, per-file purpose and tests; no secrets, no mock default changed, no deletions, no weakened assertion (one committed test overwritten by me in the previous mandate and restored byte-for-byte; reverified identical today), type checks clean. Findings F1-F7 there (frozen-route acknowledgement, a narrowed leak regex proven safe against 145 audit rows, an orphan-detection coverage note, untracked migrations, stray scratch files, line endings, sandbox probes).
This mandate's source changes: new `lib/testOriginPolicy.ts`; `index.ts` (production boot refusal); `lib/reconciliation.ts` (honours the marker, tolerant of a database without it); `routes/adminMoneyIntegrity.ts` (read-only `GET /test-origin`); test factory marking option; proposed migration and rollback. Test edits: three fixtures made unmarked or drain-safe as listed in section 4.

## 8. Final test results (environment-labelled)
| Environment | Result |
|---|---|
| Live manifest, 90 files | **87 fully passed (one with 1 skipped test), 2 failed, 1 not run; 889 tests passed, 2 failed, 1 skipped** (`live_manifest_results_2026-11-12_final.json`) |
| — twopin database, marker enabled (82 files incl. lifecycle simulation) | all passed except the two hosted-only files |
| — S1 (`evid_test`) 3 files and R-053 matrix (`evid_matrix`) 4 files, **no marker migration** | all passed (8, 26, 10; 7, 11, 6, 13) |
| Isolated, no database | **191 of 191 files, 3,172 passed + 6 expected-fail** |
| Edge browser (earlier today, same code paths) | 45/45 and refund-from-evidence 10/10 |
| Hosted developer project, VFD sandbox, production | none; deferred |
Failed (blocked, not passed): `admin-security.e2e` 14/15 (real Supabase Auth MFA) and `dev-tools.e2e` 11/12 (registered developer project). Not run (deferred): `vfd-sandbox-e2e`. One existing skipped test in `unbalanced-transactions-check`. All provider interaction is the mock provider.

## 9. Hosted MFA and developer-project limitation
Unchanged and deferred by the founder: no hosted project was created, no Supabase subscription taken, no MFA bypass attempted. The two assertions stay blocked.

## 10. Deferred external dependencies (recorded, not active)
VFD terms, callback registration, production credentials and real-provider verification; Supabase subscription, hosted backups, PITR and hosted restore; hosted MFA and developer-project tests; Operational Reliability, including the approved notification-priority design (implementation not started).

## 11. Commit plan
`commit_plan_2026-11-12.md`: 11 commits, **migrations first** (nine applied migrations are untracked), error-masking commit only with D-MF-30. **No commit performed.**

## 12. Final status
**INTERNALLY OPEN**, solely on the founder decisions above. Once D-MF-25, 29, 30, 31 and 32 are decided and the resulting small build items (funding route and reward gate if approved; applying the marker to Chiuba-dev) are done and verified, the internal workstream can be declared INTERNALLY CLOSED, with only the explicitly deferred external dependencies remaining. This is not a statement of production readiness.
