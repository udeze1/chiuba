# KYC Stage 1 — 5. KYC findings register (AUTHORITATIVE; 2026-11-30)

Single source of truth for KYC findings. It supersedes the status wording in the eight audit documents and in the status-register KYC rows (which now point here). Original IDs (FI-013, FI-014, FI-026, KYC-01 to KYC-20) are unchanged; new IDs KYC-21 to KYC-23 and H-U1, H-U2, H-F1 are linked to their sources. Labels: CLOSED, IMPLEMENTED — NOT VERIFIED, PARTIAL, OPEN, BLOCKED, DEFERRED, BLOCKED — PRODUCTION API REQUIRED. "Stage" uses the proposed stage plan in the Stage 1 report (S2 atomic integrity and verified facts; S3 identity data protection and privacy; S4 verification workflow, escalation and operations; S5 provider-readiness harness; S6 compliance and legal; S7 hosted verification and production inspection; S8 closure). Evidence = inspected 2026-11-30 (code on `6c575f0`, Chiuba-dev catalog/data read-only, tests run: 189 isolated passes). No finding is CLOSED on a proposal or an old result alone.

| ID | Source | Description | Code / database objects | Implementation and evidence inspected; tests | Impact | Depends / stage / decision / external | Status |
|---|---|---|---|---|---|---|---|
| FI-013 | OW-69, D-MF-37 | Tier and status written as two independent unchecked statements at 4 sites; retry reads only `kyc_profiles`; no tie of tier to evidence | `auth.ts` verify and sanctions-hold branches, `admin.ts` approve/reject; `kyc_profiles`, `profiles`, `kyc_actions`; absent `apply_kyc_decision` | code unchanged; 3 mock-verified profiles diverge (created 2026-07-15, no transactions); 225 ZZ_TEST rows diverge the other way; the Rule Engine reads `kyc_profiles` (authoritative for limits), dashboards read the `profiles` copy; pair not installed; OW-69 45/45 on disposable (old baseline, not re-run) | wrong tier, untraceable tier, silent failure | D-K1 (D-MF-37); S2; none external | IMPLEMENTED — NOT VERIFIED |
| FI-014 | B-SEC-01 | API roles could edit their own KYC tier/status | privileges on 18 KYC-related tables; policies | anon and authenticated hold no privilege on any of the 18 tables (queried now); no column-level grants; `profiles_self_access` ALL policy remains (KYC-05); **production not inspected** | tier bypass if regressed | S7 production inspection (KYC-19) | CLOSED (Chiuba-dev only) |
| FI-026 | OW-79 | `identity_verification_completed` has no dedupe key and fires after an unchecked write; the reward follows | `auth.ts` ~355-372, `events.ts` (dedupe only with `transactionId`), `referrals.ts`, `referral_reward_policies` | duplicate events in data: 0 users; reward payment is atomic and keyed per referral (cannot pay twice); reward on `kyc_verified` is inactive (active policy trigger is `first_contribution`, 64 referrals show status rewarded, trigger of those payments not established); event dedupe and reward-after-failed-write remain in code | duplicate events; reward on an unverified profile if the policy trigger is changed | D-K1; S2 | IMPLEMENTED — NOT VERIFIED |
| KYC-01 | INITIAL_RISK_ASSESSMENT F1 | BVN/NIN hashes are unkeyed SHA-256 (also in `identity_claims`) | `auth.ts` hash site, `identity_claims.identifier_hash`, `profiles.bvn_hash`, `bvn_checks` | 19 hashes, all 64-hex; no pepper variable for identifiers | offline recovery of identifiers if leaked | D-K2; S3 | OPEN |
| KYC-02 | audit (historical "edit verified name") | verified name and self-declared fields editable and not separated; name shown by `resolve-recipient` | `PATCH /auth/profile`, `profiles.full_name`, `wallet.ts` resolve-recipient | exercised in Stage 4 (5 names changed); no trigger | impersonation, wrong payee name | D-K3, D-K4; S2 | OPEN |
| KYC-03 | audit (historical "discarded match score") | selfie-to-ID match score discarded; no liveness/match thresholds | `verify-liveness`, `identity_verification.liveness_score`, `livenessAttempt.ts` (not wired) | route stores liveness score only; 5 rows have a score | face mismatch accepted | D-K8; S5; provider scale | OPEN |
| KYC-04 | audit; LR-020 | admin approve grants Tier 1-3 without evidence or four-eyes; unchecked dual write; service_role can write tier directly | `admin.ts` approve/reject, `kyc_actions` (0 rows), privileges | verified in code and privileges | false tier, no audit | D-K7; S2 | OPEN |
| KYC-05 | audit | `profiles_self_access` FOR ALL policy; only revoked privilege protects tier; no triggers on verified facts | `pg_policies`, triggers | only `trg_profile_test_origin` exists | regression exposure | S2/S3 | OPEN |
| KYC-06 | audit | tier 0 gets Tier 1 limits; money gate needs `selfie_verified`, not verified identity; backfill set `selfie_verified` true for all 9,688 legacy profiles | `rules.ts`, `20261001_liveness_verification_backfill` | verified in code and data (3,855 ZZ_TEST rows verified at tier 0) | unverified customers moving money if flow bypassed | D-K5; S2 | OPEN |
| KYC-07 | audit | sanctions screening is a mock | `sanctions/index.ts`, `mockProvider.ts`, `sanctions_checks` (48) | verified | false "cleared" | provider decision; S5/S6 | BLOCKED |
| KYC-08 | audit; F-3 | KYC provider calls and failures not recorded; `verification_attempts` and `identity_audit_logs` unused | tables (0 rows each), routes, no `provider_call` for KYC | verified | no trace, no escalation basis | S4 | OPEN |
| KYC-09 | audit | no pending, expired/refresh or general manual-review state | status vocabulary | verified | customers stuck, stale verification | D-K8/K10; S4 | OPEN |
| KYC-10 | register line 84 | no retention schedule for identity data | none | verified absent | legal exposure | D-K6; S6 | OPEN |
| KYC-11 | audit | no per-user cap on verification calls; per-IP limiter; database text in a liveness error | limiter, `auth.ts` liveness catch | verified (Stage 4 hit the limiter 3 times) | cost abuse; genuine-user lockout | D-K9; S4 | OPEN |
| KYC-12 | audit | tier and `kyc_verified` reward granted before liveness | `auth.ts` order | verified; reward inactive today | early reward/tier | D-K5; S2 | OPEN |
| KYC-13 | audit | `documentNumber` stored raw if supplied; no evidence rule in document review | `POST /auth/identity-documents`, admin review | 44 rows, 0 numbers | sensitive plaintext | D-K7; S3 | OPEN |
| KYC-14 | audit | effect of account deletion on claims, checks, consent, documents unverified | `delete_user_account` | not tested | retention/erasure conflict | D-K6; S3/S7 | OPEN |
| KYC-15 | LR-004; F-1, F-2 | real VFD KYC, liveness and image match not built; contract unknown | `vfdProvider.ts` (throws) | BVN-or-NIN and ₦230 now FOUNDER-CONFIRMED (pricing mismatch withdrawn); contract, scales, errors, timeouts, signatures, production-testing arrangement unknown | no real verification | VFD; S5, S7 | BLOCKED — PRODUCTION API REQUIRED |
| KYC-16 | audit | consent: policy version from client; no biometric/liveness consent; no withdrawal flow | `VerifyIdentityScreen`, `recordConsents` | verified (70 consent rows) | privacy | counsel; S3/S6 | OPEN |
| KYC-17 | audit; F-3 | no operating model; 7 conflict cases open; support unstaffed | `adminRecovery.ts` review routes exist | verified | unresolved identities | D-K10; S4 | OPEN |
| KYC-18 | audit | Chiuba-dev KYC data divergences (test data) | profiles, kyc_profiles | counts re-verified | noise in monitors | none | DEFERRED |
| KYC-19 | X-17 | production never inspected | n/a | n/a | unknown | production project; S7 | BLOCKED — PRODUCTION API REQUIRED |
| KYC-20 | audit | mock is default when the variable is unset | `vfdProvider.ts`, `environmentIsolation.ts` line 122 | production boot refuses mock | none while the guard holds | keep guard | CLOSED |
| KYC-21 | F-3 (new, Stage 1) | no mechanism to record, escalate and communicate a failed verification to VFD; failure leaves no record | none (see KYC-08) | the code never approves on provider failure (422/500, nothing granted) — confirmed; no escalation record or channel | silent loss of failed cases, no hand-off to VFD | VFD channel; S4 | OPEN |
| KYC-22 | Stage 1 (new) | the KYC pair, rollbacks, OW-69 spec, Day 8 plan, test script and result are untracked in Git and absent from the integration branch | `supabase/proposed/*kyc*`, `evidence/.../ow60_followup_2026-11-17` | verified by `git status` | loss of the only copies on one machine | approval to commit; S2 housekeeping | PARTIAL |
| KYC-23 | Stage 1 (new) | OW-69's 45/45 depends on a local template DB not in the repo, an older baseline, and does not test the routes | `ow69_kyc_atomic_tests.sh` | not re-run; static review only | stale assurance | restore of the current backup; S2 | CLOSED |
| H-U1 | I-7, ONBOARDING item 3 | one verified identity per account | `identity_claims` (unique `(type, hash)`; one active per user per type), `claim_identity`, `identity_conflict_cases` | installed; atomic by ON CONFLICT plus unique-violation handler; only `verify-identity` writes identifiers (no other route needs a claim); 14 claims (7 backfill, 5 verified-identity, 2 held for review); isolated tests pass; hosted concurrent test absent | duplicate identities | D-K2 (hash); S7 concurrency test | PARTIAL |
| H-U2 | claims migration | 7 historical conflict cases | `identity_conflict_cases` | all 7 `held_legacy_duplicate`, status open, opened 2026-11-08; review routes list/read/resolve exist; none resolved | unresolved duplicate ownership (test data) | D-K10; S4 | OPEN |
| H-F1 | FD-04, D-S2-10 | KYC facts represented in Financial Identity as verified facts | `financialIdentityRecord.ts` | reads `identity_verification` and `kyc_profiles`; isolated test passes; not checked on a live record | wrong or missing identity facts in the record | S7 | IMPLEMENTED — NOT VERIFIED |
| KYC-24 | Stage 2 completion (new) | the group-migration link step gates on the PROFILE copy of the KYC status (`profiles.kyc_status = 'tier1_verified'`), so an administrator-approved customer (status `approved`) is refused and the three divergent historical profiles are refused until synchronised: a permission-relevant read of a denormalised copy | `lib/groupMigration.ts` ~345; `profiles.kyc_status` | found by reading every reader of the profile copy during the A-5 assessment | affects only migrated-member linking | wrong refusal or acceptance of members | decide whether the gate should read `kyc_profiles` (the authoritative record); not changed | S2 follow-up or S4; D-K13 | OPEN |

## Stage 2 update (2026-11-30): status changes and evidence (single register; nothing else was created)
| ID | Was | Now | Why (evidence in the Stage 2 documents) |
|---|---|---|---|
| FI-013 | OPEN | IMPLEMENTED — NOT VERIFIED | all four sites use one decision process (`lib/kycDecision.ts`); route tests (self-serve 42, admin 11) pass and 10 of 11 new self-serve tests fail on the old route; the function passes OW-69 on a restore of the current backup (44/45, the one failure is environmental and explained); NOT installed on Chiuba-dev and not run through a real database: cannot be CLOSED |
| FI-026 | OPEN | IMPLEMENTED — NOT VERIFIED | identity events once per customer and only on a recorded, changed decision; reward only after a new event; crash-gap repair; first-contribution policy untouched; same verification limits as FI-013 |
| KYC-22 | OPEN | PARTIAL | exact manifest with SHA-256 hashes and secret scan produced (clean); not committed (needs approval of the exact package) |
| KYC-23 | PARTIAL | PARTIAL | OW-69 re-run on the current baseline (44/45, M1 explained: 228 historical divergences, none new); the script's M1 must be scoped to fixture users and the new script committed |
| H-U1 | PARTIAL | PARTIAL | database concurrency proven on a restore (12 racers: 1 active claim, 11 conflicts; 6 repeats: 1 claim); hosted and route-level run absent; hash still unkeyed (KYC-01) |
| H-U2 | OPEN | OPEN | evidence and a resolution proposal prepared for the 7 cases (2 groups, all mock-verified test accounts); resolution needs approval and a reviewer identity |
| FI-014 | CLOSED (Chiuba-dev) | CLOSED (Chiuba-dev) | regression check after Stage 2: anon and authenticated hold no privilege on 18 KYC-related tables (hosted); the disposable restore shows the same after the function install and rollback; no hosted change was made |
| KYC-04 | OPEN | OPEN | admin approve and reject are now atomic, audited and checked (S3, S4); the evidence rule, four-eyes and the lock (direct service-role writes) remain for later stages |
| KYC-12 | OPEN | OPEN | the reward now follows only a recorded, changed decision; tier and reward timing relative to liveness unchanged (D-K5) |
| New observation (no new ID) | | | `account_created` can still be emitted twice on a resumed run (outside FI-026); the isolation manifest does not list the new admin test (A-4) |
All other rows unchanged. Counts after Stage 2 (29 rows): OPEN 17, CLOSED 2 (FI-014 on Chiuba-dev, KYC-20), PARTIAL 3 (KYC-22, KYC-23, H-U1), IMPLEMENTED — NOT VERIFIED 3 (H-F1, FI-013, FI-026), BLOCKED 1 (KYC-07), BLOCKED — PRODUCTION API REQUIRED 2 (KYC-15, KYC-19), DEFERRED 1 (KYC-18).

## Stage 2 completion update (2026-11-30, second pass): changes to this register
| ID | Was | Now | Evidence and limits |
|---|---|---|---|
| KYC-23 | PARTIAL | CLOSED | OW-69 re-validated on a restore of the CURRENT backup: first run 44/45 (the one failure was the divergence assertion counting known historical data); after three script re-run corrections (per-run idempotency keys, helper function, M1 rewritten to detect NEW divergences against a pre-test baseline) the final run is 45/45 with no assertion removed; all earlier result files preserved; route tests K1-K11 mapped. The scripts are untracked until the commit approval (KYC-22). Limit: the 45/45 is from a reused disposable database |
| FI-013 | IMPLEMENTED — NOT VERIFIED | IMPLEMENTED — NOT VERIFIED | fallback now restricted to an explicit development environment and fails closed elsewhere (D-S2-1, 7 new tests); function not installed; real-route verification (A-9) pending |
| FI-026 | IMPLEMENTED — NOT VERIFIED | IMPLEMENTED — NOT VERIFIED | race reproduced (lookup then insert created 2 rows); durable control drafted as migration `20261202100000_identity_event_once` (tested on the restore; NOT installed; approval A-10); application treats a refused duplicate as success (tested) |
| H-U1 | PARTIAL | PARTIAL | concurrency re-run with captured outcomes (14 racers: 1 claimed, 13 conflict; 6 repeats: 1 claimed, 5 already_yours; second identifier: conflict); hosted route-level run (A-9) and keyed hash (KYC-01) pending |
| H-U2 | OPEN | OPEN | exact record-level plan written (7 cases, 1 assignment, 6 keep_existing); needs approval and a named reviewer |
| KYC-22 | PARTIAL | PARTIAL | manifest regenerated with the final files; commit approval pending |
| KYC-24 | (new) | OPEN | see row |
| FI-014 | CLOSED (Chiuba-dev) | CLOSED (Chiuba-dev) | re-checked: 0 of 18 KYC tables with any anon or authenticated privilege; nothing hosted changed; production not inspected |
Counts (30 rows): OPEN 18, CLOSED 3 (FI-014 on Chiuba-dev, KYC-20, KYC-23), PARTIAL 2 (KYC-22, H-U1), IMPLEMENTED — NOT VERIFIED 3 (H-F1, FI-013, FI-026), BLOCKED 1, BLOCKED — PRODUCTION API REQUIRED 2, DEFERRED 1.
Per-finding detail for the two main findings (implementation, files, tests, limits, approvals, dependency, next action): FI-013 and FI-026 sections of `CHIUBA_KYC_STAGE2_FI013_RESOLUTION_EVIDENCE.md`, `CHIUBA_KYC_STAGE2_FI026_EVENT_AND_REFERRAL_INTEGRITY_EVIDENCE.md` and `CHIUBA_KYC_STAGE2_COMPLETION_REPORT.md`; approvals A-1 to A-10 in `CHIUBA_KYC_STAGE2_MIGRATION_READINESS_AND_APPROVAL_REGISTER.md`.

## Stage 2 remaining-gaps update (2026-11-30)
- KYC-24: OPEN — investigated (`CHIUBA_KYC_STAGE2_KYC24_AND_DK13_INVESTIGATION.md`); recommendation Option 1 (gate on the `kyc_profiles` record); D-K13 awaits the founder; must be decided before A-5.
- FI-013: IMPLEMENTED — NOT VERIFIED; implementation review `CHIUBA_KYC_STAGE2_ATOMIC_DECISION_IMPLEMENTATION_REVIEW.md`; fallback kept (D-S2-1).
- FI-026: IMPLEMENTED — NOT VERIFIED; migration review `CHIUBA_KYC_STAGE2_EVENT_UNIQUENESS_MIGRATION_REVIEW.md`; two route tests added (event lookup unavailable; sanctions-hold repeat): onboarding file 50/50.
- A-5/A-6 re-validated, not executed (`CHIUBA_KYC_STAGE2_HISTORICAL_REPAIR_AND_CONFLICT_REVIEW.md`); inventory `..._MIGRATION_AND_INSTALLATION_INVENTORY.md`; evidence `..._TEST_AND_VERIFICATION_EVIDENCE.md`; approvals `..._APPROVAL_AND_DECISION_REGISTER.md`; closure `..._FINAL_CLOSURE_ASSESSMENT.md`. Counts unchanged. Stage 2 not closed.

## Stage 2 final programme update (2026-11-30, part 1)
- KYC-24: OPEN → **IMPLEMENTED — NOT VERIFIED**. D-K13 DECIDED by the founder (Option 1). Gate now reads `kyc_profiles` (tier ≥ 1, status `tier1_verified` or `approved`, profile copy must agree) through `lib/kycEligibility.ts`; 30 new isolated tests plus updated fixtures pass; mutation check done; typecheck clean (exit 0). The live migration suites' fixtures were updated but not run. Evidence: `CHIUBA_KYC_STAGE2_DK13_IMPLEMENTATION_AND_TEST_EVIDENCE.md`. Observation: the Rule Engine reads tier only (missing row = tier 1), so status interpretation is stricter here by design; `rules.ts` untouched.
- A-6: founder selected seven `keep_existing`; independent-review plan in `CHIUBA_KYC_STAGE2_A6_SEVEN_KEEP_EXISTING_PLAN.md`; reviewer nominated (awaiting founder confirmation); nothing executed.
- Migration chronology reconciled (`CHIUBA_KYC_STAGE2_MIGRATION_CHRONOLOGY_RECONCILIATION.md`): no blocker, no rename; one pre-existing hosted version dated after today (`20261201100000`, not ours).
- Backup BKP-2026-11-30-02 re-verified against live: encrypted hash equal; all 195 table counts equal (351,482 rows); history 255 equal.
- Counts: KYC-24 moves from OPEN to IMPLEMENTED — NOT VERIFIED (OPEN 17, IMPLEMENTED — NOT VERIFIED 4). Stage 2 still not closed.

## Stage 2 execution update (2026-11-30, sequential programme)
- Git: Commit 1 `15efe3c2f6aaeebfd79fc6ba38f22f978515b869` (14 code and test files) and Commit 2 `1fb9d556d0ae3a8eb4b632b23ddf4a62de167d1c` (75 migration, document and evidence files) on `integration/release-candidate-1`; not pushed. Later documents (this section onward) are uncommitted post-commit additions.
- **A-1 INSTALLED and VERIFIED on Chiuba-dev** (function, service-role-only execute, 5 columns, unique index, rolled-back behaviour check, no data change, history 256 with exactly one row). **FI-013: IMPLEMENTED — NOT VERIFIED** until the real routes run against the installed function (A-9). H-F1: unchanged.
- A-10 ready, not installed (own approval). A-9 prepared, not executed. A-5, A-6 writes, A-7, A-8, A-11, OW-69 fresh restore: pending decisions (see `CHIUBA_KYC_STAGE2_PACKAGES_3_TO_9_RECORD.md`).
- KYC-24: IMPLEMENTED — NOT VERIFIED (committed). Financial-rule finding: not a defect (sanctions-held customers are blocked by the restricted risk state; rejected customers keep their existing tier limits by design); D-RULE recorded.
- Regression this session: 93 (onboarding 50 + admin 13 + eligibility 30), 116 (migration-integrity + admission-limits), 449 across 22 files (all isolated auth tests plus migrated-promotion, admin-recovery-review, financial-identity-record); typecheck exit 0.

## Stage 2 sequential execution update (2026-11-30, closure attempt)
- **A-10 INSTALLED and VERIFIED** (index `events_identity_once_per_user`, valid, partial predicate on the two identity event types; rolled-back check: a second `kyc_submitted` and a second `identity_verification_completed` for one customer refused with `unique_violation`, a second `account_created` accepted; events 21,005 unchanged; history 257, exactly one row for `20261202100000`). **FI-026: IMPLEMENTED — NOT VERIFIED → PARTIAL** (installed and exercised through real routes S1/S2/S17/S20; the lookup-unavailable and refused-duplicate paths are verified only in isolated tests and the rolled-back database check).
- **FI-013: PARTIAL** (A-1 installed; real routes S1–S16 pass; function-failure and crash-gap exercised only in isolated tests and OW-69).
- **A-9: PARTIAL** — `CHIUBA_KYC_STAGE2_A9_ROUTE_VERIFICATION_EVIDENCE.md`. New findings: **KYC-25** raw database constraint text shown to the customer on a lost first-request race (FIXED in working tree, route-verified, uncommitted); **KYC-27** a sanctions-held customer was told "Identity verified" and `account_created` was emitted twice on resume (FIXED in working tree, route-verified for the first response, uncommitted); **KYC-28** `claim_identity` opens a false `second_identifier_for_account` case when one account's simultaneous requests race (OPEN: fix drafted as `20261202110000_claim_identity_same_user_race.sql`, tested locally, NOT installed; decision D-A12; one false hosted case exists for synthetic `A9_08`); **KYC-26** consent defaults to 1.0.0 when absent (OPEN, Stage 3 scope); **KYC-29** admin downgrade wording (OPEN, cosmetic).
- **A-11 (fallback removal): IMPLEMENTED in the working tree, uncommitted** (grep: no `legacyDecision` or `nonAtomicFallbackAllowed` remain; fail-closed tests for `development`, `production`, `staging` and unset environments on both routes; typecheck exit 0). Closure criterion "all KYC decision writes use the atomic path": application code yes; five test fixtures and one script still write the columns directly (list in D-A7).
- **OW-69 fresh restore: 45/45** on a NEW database `opfund_ow69_fresh` restored from BKP-2026-11-30-02 (195 tables, 9,693 profiles, 21,005 events); result `ow69_kyc_atomic_tests_FRESH_RESTORE_result.txt`. The reused-database 45/45 is kept as a separate result. **KYC-23 stays CLOSED** and now has a clean first-run result.
- Rule Engine finding recorded as D-RULE (no code change). A-5, A-6, A-7, A-8, D-A12, D-COMMIT3: see `CHIUBA_KYC_STAGE2_FOUNDER_DECISIONS_CONSOLIDATED.md`.

## Stage 2 final defect correction update (2026-11-30)
- **KYC-28: INSTALLED and VERIFIED on Chiuba-dev** (function `claim_identity` replaced by `20261202110000`, history 258 once; cross-account and second-identifier conflicts still detected; same-account repeat `already_yours`). Hosted claim-race reproduction not obtained (rare race); proof is logic + hosted rolled-back check + local restore (defect reproduced ~1 in 50 rounds, fixed 0 in 46). Status: **CLOSED — with that stated limit**.
- **KYC-25, KYC-27: IMPLEMENTED — committed in commit 3; route-verified** (S4b/S17b and the three re-runs). **KYC-26, KYC-29: OPEN** (policy/cosmetic).
- **False review case** `e6a11d8c-…` (synthetic `A9_08`) and the intended cross-account test case `e33835da-…` (`A9_16`): documented, not resolved (D-A13). Open cases now 9: 7 legacy, 2 synthetic.
- **A-11: CLOSED** (fallback removed, committed; every application KYC decision write goes through the function; five live fixtures and one script moved to `tests/helpers/kycFixtures.ts`; live suites not run).
- **FI-013: PARTIAL → IMPLEMENTED — VERIFIED on the hosted routes** except isolated-only failure paths (mapped in the A-9 evidence). **FI-026: PARTIAL** (same). **A-9: PARTIAL** (isolated-only items). A-5, A-6, D-A13: pending decisions.
- Backup BKP-2026-11-30-03 verified (staging folder `2026-11-30_pre-KYC28`).
- Unrelated pre-existing failures, separately identified: `r01-release-exclusions` (the file `20261126130000_frozen_debit_role_seed.sql` exists in baseline `6c575f0`) and `guard.test.ts` ("every test file is classified exactly once": `tests/security/staff-reads-hardening.isolated.test.ts` is on disk and absent from the manifest at `6c575f0`).

## Stage 2 acceptance pass (2026-11-30)
- **D-A5 EXECUTED and VERIFIED** (three accounts now 1/`tier1_verified` in both tables; `kyc_profiles` untouched; three `sync_profile` audit rows; ledger unchanged at 19,069). **H-F1 / FI-013 divergence: 0 verified accounts now diverge.** Backup BKP-2026-11-30-04 taken first.
- **D-A13:** investigated (e6a11d8c… false, caused by KYC-28; e33835da… valid and intended); not resolved (reviewer needed). **D-A6:** reviewer independence cannot be shown from data; awaiting founder. **D-A7:** re-checked, deferred. **D-A8:** databases retained until acceptance.
- Central register: `CHIUBA_FOUNDER_DECISIONS_AND_POLICY_REGISTER.md`. Stage 3 work preserved uncommitted with its diff hash.

## Final acceptance pass (2026-11-30)
D-A13 executed (both synthetic cases resolved keep_existing; open cases 9 → 7); D-A6 deferred (independence not confirmed); D-A7 deferred; D-A8 retained pending acceptance; D-REG-01 executed (central register is authoritative; CLAUDE.md updated). Recommendation: CLOSED — READY FOR FOUNDER ACCEPTANCE.

## Stage 4 status update (2026-12-01)
KYC-02 PARTIAL; KYC-03 PARTIAL (thresholds BLOCKED — PRODUCTION API REQUIRED); KYC-04 PARTIAL; KYC-06 PARTIAL; KYC-12 CLOSED (sequencing). Evidence and limits: `CHIUBA_KYC_STAGE4_VERIFICATION_QUALITY_AND_TIER_ENFORCEMENT.md`; central register Part 14 section "KYC STAGE 4".

## Legacy synthetic test cohort (2026-12-01) — documented exception
30 `kyc_profiles` rows at tier 1 or higher without selfie evidence (14 tier1_verified, 8 sanctions_review, 5 rejected, 3 approved including one Tier 3 test record `ZZ_TEST_KYC_A9_02`) are synthetic, inert (0 transactions, 0 balances, 0 memberships), cannot move money (60/60 checks refused with the gate on) and are not produced by any migration or seed. Left unchanged by decision proposal; see `CHIUBA_KYC_REHEARSAL_AND_CLOSURE_RECORD_2026-12-01.md` section 3. Rules 0014-0016: section 4 of the same file.

## Closure-round update (2026-12-01)
KYC-02, KYC-03, KYC-04, KYC-06 remain PARTIAL (device test, VFD values and a second reviewer are the exact gaps); KYC-12 CLOSED for sequencing only. Rules 0014-0016 definitions seeded (history 266). Evidence: Stage 4 report, closure-round section.



## Closure reconciliation (2026-12-01) — classification
**Authority:** the section "KYC STAGES 3 AND 4 — IMPLEMENTATION CLOSURE AND DEFERRED-DEPENDENCIES RECORD" in `CHIUBA_FOUNDER_DECISIONS_AND_POLICY_REGISTER.md`. This document holds evidence only and carries no competing decision record.
Status convention: **IC** implementation closed; **OV** operational validation outstanding; **ED** deferred, external provider or production dependency; **PR** production readiness (not claimed).
- **Stage 3:** IC for the internal scope; Batches 3 and 4 remain CLOSED. Outstanding: OV (October decrypt, two off-laptop copies, custodians, BKP-10 restore test, audit-alert delivery); ED (production host, secret store, key custody, counsel answers, VFD items X-VFD-01 to 06); D-S3-04/08/10/12 AWAITING FOUNDER (D-S3-10 and D-S3-12 are launch gates). BKP-07 to BKP-11 remain INTEGRITY-VERIFIED, RESTORE-NOT-VERIFIED.
- **Stage 4:** IC for the internal scope; KYC-12 CLOSED for sequencing only. Outstanding: OV (device test not performed; independent reviewer not appointed; enhanced correction controls not built; four-eyes not claimed); ED (VFD thresholds and retry numbers, X-VFD-01/02). D-K8 and D-K9 principles unchanged.
- **Not claimed:** production readiness, restore, alert delivery, legal approval, provider integration, device verification.
- **Blocks programme progression:** none of the above. Hosted history re-verified at 266 (latest `20261203170000`).



## Stage 5 A3 / Stage 6 B2 round (2026-12-01): evidence entry
Authority: the central register section "Stage 5 A3 (Option C) and Stage 6 B2: revised proposals delivered for review". This round was **design and read-only inspection only**.
- Read-only inspection of Chiuba-dev (role `supabase_read_only_user`; SELECT only): `chiuba-tools/a3_inspect.sh`, `a3_inspect2.sh`, `a3_inspect3.sh`, `a3_inspect4.sh`; verbatim results `a3_inspection_result.txt`, `_part2.txt`, `_part3.txt`, `_part4.txt` (copies in `docs/evidence/money_movement_closure/kyc_stage3/`). Includes `has_table_privilege` for `anon`, `authenticated` (all false) and the raw ACL for `service_role` (full privileges), table and trigger-function owners (`postgres`), trigger state (enabled), default privileges, existing identity history tables, `plan_erasure` references, legal-hold constraints, retention labels.
- **Not tested:** that the triggers actually refuse a mutation; that the owner or superuser cannot disable them (they can); any behaviour of the proposed table (it does not exist). No protection is claimed that was not tested.
- Documents produced: `CHIUBA_KYC_STAGE5_A3_STORAGE_PROPOSAL.md` (revised, Option C), `CHIUBA_KYC_STAGE6_B2_IDENTITY_LIFECYCLE_RECORD.md` (draft). Five-year retention minimum: PROVISIONAL.
- Hosted migration history 266 (unchanged). No SQL written, no migration, no application code change, no customer data change, no hosted or production change, nothing staged, committed, pushed or deployed.



## Closure assessment (2026-12-01): classification and corrections
Authority: the central register section "Stages 5 and 6: closure assessment (2026-12-01): NEITHER STAGE QUALIFIES FOR IC"; full evidence in `CHIUBA_KYC_STAGE5_STAGE6_CLOSURE_ASSESSMENT.md`. **Stage 5 = PARTIAL; Stage 6 = PARTIAL; no PR claimed.** Corrections recorded there: (a) Batch A1's mock handling is a **database label only**; in production a mock sanctions `no_match` still clears (finding F5-7); (b) A1 is IMPLEMENTED — NOT VERIFIED at the route and hosted level; (c) A2 is a design approval, not implemented; (d) the sanctions rows stored before A1 (54 labelled `chiuba_sanctions_gateway`, 32 with a null provider) are all mock-era; (e) the original PDF of CBN circular 001/053 was read as images and matches the OCR text, and MLPPA s.7, s.8 and s.19 were read from a Gazette-layout copy; the CBN AML/CFT/CPF Regulations 2022 remain unverified; (f) migration history: 266 is a row count, `20261203170000` the largest version, ten versions are future-dated labels; new migrations must exceed `20261203170000`. No code, migration, database, provider or production change was made.


## Completion programme, Priorities 1 to 7 (2026-12-01): outcome
Authority: the central register section "Stages 5 and 6: Completion Programme, Priorities 1 to 7: outcome" and `CHIUBA_KYC_STAGE5_STAGE6_CLOSURE_ASSESSMENT.md` section 7. **Stage 5 = PARTIAL; Stage 6 = PARTIAL; no PR.** Findings: **F5-7 CLOSED (internal)**; F5-8 recorded and mitigated (historical sanctions rows untrusted in production, not rewritten); F5-9 closed by the A2 adapter; F5-10 closed in-process (durable protection awaits A3). New: S56-08 (outage handling, PROPOSED). Regression: 28 files, 741 tests pass; typecheck clean; hosted history 266 unchanged; no migration applied; nothing staged, committed, pushed or deployed.



## Final completion programme (Tasks 1 to 7), 2026-12-01: outcome
Authority: the central register section "Stages 5 and 6: final completion programme (Tasks 1 to 7): outcome and decisions" and `CHIUBA_KYC_STAGE5_STAGE6_CLOSURE_ASSESSMENT.md` section 8. **Stage 5 = PARTIAL; Stage 6 = PARTIAL; no PR.** Findings: A3 review changed the prepared migration (`phase` model; 114/114 scratch checks; NOT applied); **S56-08 implemented** (an outage is not a match; no hold; throttled page; retryable) with the principle agreed by the founder and the numbers not approved; **A2/Priority 5 reconciled** (logical submission versus provider attempt); new primary-source finding **GAID Art 18(1)(b): consent is required for processing sensitive personal data** (counsel on interaction with NDPA s.30); consent recorded as seven bundled rows per customer, all version `1.0.0`, 0 withdrawals, consent events unaudited; device photo cleanup on leaving the liveness screen (app, type-checked, not device-tested); Stage 5.7 credential design and 5.8 production-test plan written (not performed). Hosted migration history 266 unchanged; no migration applied; no production change; nothing staged, committed, pushed or deployed.


## Stage 7 and Stage 8 reconciliation (2026-12-02)
Authority and full table: `CHIUBA_KYC_STAGE8_INTEGRATED_TESTING_AND_WORKSTREAM_CLOSURE.md` section 4 (disposition, evidence, implementation, verification and remaining limitation for every ID below). Codes: IC implementation closed · OV operational validation outstanding · ED external/production dependency. **Nothing is production-ready; no finding was closed on a proposal; none was removed.**
| ID | Disposition at 2026-12-02 |
|---|---|
| FI-013 | IC (hosted routes verified Stage 2; failure paths isolated-only; production ED) |
| FI-014 | IC on Chiuba-dev; production ED (KYC-19) |
| FI-026 | IC for internal scope (routes verified Stage 2; two paths isolated-only) |
| KYC-01 | IC internal, dormant; activation ED (host, secret store, custody) |
| KYC-02 | IC internal; device display OV; Chiuba-side correction authority BLOCKED — COUNSEL |
| KYC-03 | PARTIAL: internal IC; thresholds ED (X-VFD-01) |
| KYC-04 | PARTIAL: internal IC; four-eyes not claimed (OV) |
| KYC-05 | IC via compensating controls (privileges plus triggers); policy text unchanged |
| KYC-06 | IC internal; legacy synthetic cohort documented exception; device OV |
| KYC-07 | ED (no real sanctions provider; mock-safe in production) |
| KYC-08 | IC storage; durable history not enabled; hosted end-to-end write NOT VERIFIED (OV) |
| KYC-09 | PARTIAL (no expiry/refresh state; D-K10 and provider input) |
| KYC-10 | BLOCKED — COUNSEL (interim: delete nothing) |
| KYC-11 | PARTIAL: internal IC; numbers D-K9/ED |
| KYC-12 | IC (sequencing) |
| KYC-13 | OPEN — founder decision (S7-O1); not changed |
| KYC-14 | IC (behaviour verified by test) with new finding S7-L1 (legal holds) OPEN |
| KYC-15 | ED (BLOCKED — PRODUCTION API REQUIRED) |
| KYC-16 | PARTIAL: BLOCKED — COUNSEL / FOUNDER |
| KYC-17 | IC for procedures and tooling; second reviewer and people OV |
| KYC-18 | DEFERRED (unchanged) |
| KYC-19 | ED (BLOCKED — PRODUCTION API REQUIRED) |
| KYC-20 | IC (unchanged) |
New: **S7-G1** CLOSED — IMPLEMENTATION (daily exception report); **S7-L1** OPEN; **S7-O1** OPEN (restates KYC-13); **S7-O2** PARTIAL (restates KYC-09). Test evidence this stage: 694 tests, 692 passed, 2 known pre-existing failures; typecheck clean; no hosted access.


## Post-Stage 8 stabilisation update (2026-12-02)
Authority and evidence: `CHIUBA_KYC_POST_STAGE8_STABILISATION_REPORT.md`; central register section "KYC post-Stage 8 stabilisation programme". Changes to the Stage 7 and 8 reconciliation above:
- **KYC-13 / S7-O1:** unchanged OPEN. The client search found no caller in either frontend tree (absence of evidence only); stored values NOT VERIFIED now. The admin-document contract is masked in the integration lineage and raw in the older main-checkout route.
- **KYC-14 / S7-L1:** unchanged OPEN, extended: self-service closure also ignores open AML cases and STR reports on file; no path handles group-scoped holds; success is returned after a failed profile scrub. Frozen area: no change without approval.
- **KYC-09:** PARTIAL, documented: states are `not_started`, `pending`, `approved`, `rejected`, `sanctions_review`, `tier1_verified`; no expiry/refresh/manual-review state.
- **Test findings:** `guard.test.ts` manifest omission (baseline commit `6c575f0` already lacked the entry) and the CRLF-sensitive payout-hold assertion are corrected in test code only; both Stage 8 failures resolved (6 files, 245 tests, typecheck clean).
- **Preservation findings (new, not KYC-numbered):** Stage 3 to 8 work uncommitted and single-copy before the 2026-12-02 archive; the archive is unencrypted, same-drive. Two non-KYC migration-file content differences between the trees are unresolved.
All other rows unchanged.


## Final closure programme update (2026-12-02)
Authority: central register section "KYC Stages 7 and 8: final closure programme"; brief `CHIUBA_KYC_FOUNDER_DECISION_BRIEF_2026-12-02.md`. No finding status changed. KYC-09 re-confirmed PARTIAL (vocabulary `not_started`, `pending`, `approved`, `rejected`, `sanctions_review`, `tier1_verified`; no expiry/refresh/manual-review state). KYC-13 / S7-O1 and KYC-14 / S7-L1 remain OPEN with proposed behaviours documented in the brief (NOT APPROVED). New test-quality finding, fixed: a vacuously passing ordering assertion in `onboarding-state.isolated.test.ts` (see the register).
