# CHIUBA KYC Stage 8: integrated testing, failure recovery and workstream closure (2026-12-02)

**Authority:** founder decisions remain in `CHIUBA_FOUNDER_DECISIONS_AND_POLICY_REGISTER.md`. This document is evidence and a closure assessment; it records **no new founder decision** and converts no PROPOSED item to approved. Companion: `CHIUBA_KYC_STAGE7_OPERATIONS_REVIEW_AND_SUPPORT.md`.
**Environment:** local isolated tests only (stubs and synthetic data; database address forced dead by the isolated config). **No** Chiuba-dev or hosted access was needed or made, **no** provider call, **no** migration, **no** production change. Status vocabulary: **IC** implementation closed · **OV** operational validation outstanding · **ED** external provider / production dependency · **PR** production readiness (**not claimed**).

---

## 1. Tests executed (exact results)

Run in `C:\Users\DELL\chiuba-integration\backend` (the worktree that holds the Stage 2 to 6 KYC code), in small batches for the 3.9 GB machine.

| Batch | Files | Result |
|---|---|---|
| New: `tests/auth/kyc-stage7-8-integrated.isolated.test.ts` | 1 | **35 / 35 passed** |
| KYC core: `kyc-admin-decision`, `kyc-adapter-contract`, `kyc-live-durable-history`, `kyc-provider-call-store`, `kyc-provider-reliability`, `onboarding-state`, `stage4-liveness-and-gate`, `sanctions-fail-closed`, `liveness-attempt`, `liveness-upload`, `consent-records`, `consent-withdrawal-route`, `identity-hash` | 12 | **340 / 340 passed** |
| Security and guards: `retention-erasure-routes`, `restricted-customer-route-refusals`, `admin-recovery-review`, `sensitive-document-access`, `admin-permission-coverage`, `identity-hash`, `sanctions-production-safety`, `onboarding-routes`, `resume-onboarding`, `tests/guard/*`, `financial-identity-record`, `payout-hold-restricted-recipient` | 14 | **317 passed, 2 failed (both pre-existing, identical to the baseline already in the register):** `tests/guard/guard.test.ts` ("every test file is classified exactly once": the only diff line is `tests/security/staff-reads-hardening.isolated.test.ts`, which is **on disk and missing from the manifest** [CORRECTED 2026-12-02: this cell originally had the direction reversed]) and `payout-hold-restricted-recipient` (a source-text assertion whose search string contains `
`; the Windows working copy has CRLF line endings, so the search finds nothing: a line-ending defect in the assertion, **not** a proven source-order defect in the payout engine [CORRECTED 2026-12-02; originally described as a "source-order guard" failure]) |
| Backend typecheck (`tsc --noEmit`) | — | **clean (no output)** |

**Totals this stage: 27 files, 694 tests, 692 passed, 2 failed (both known pre-existing and unrelated to KYC logic or to this work).** The new test file is registered in `tests/isolation-manifest.json`, and `guard.test.ts` shows **no** diff line for it.
**Not run:** the whole-repository suite; any live (hosted) suite; `r01-release-exclusions` and the two `audit-unit` baseline failures; the frozen notification suite. Nothing here asserts they pass.
**No mutation check of the new report tests was run;** their assertions are specific (counts, ordering, absence of seeded secrets, forbidden method names, unavailable-not-zero), but that is a stated limit.

---

## 2. The 20 scenarios

"Covered by" names a real test that the traceability section of the new file (section C) re-checks on every run, so a renamed or deleted test breaks the suite. Scenarios 1 to 19 are automated and isolated; **scenario 20 has no automated test by design.**

| # | Scenario | Result | Covered by | Limit |
|---|---|---|---|---|
| 1 | Successful BVN onboarding | **passed** | `onboarding-state`: one decision, tier 1 recorded, each identity event once, one reward trigger | mock provider only; real provider behaviour ED (X-VFD-03) |
| 2 | Successful NIN onboarding | **passed** | `kyc-admin-decision`: NIN-only customer with a verified selfie is approvable; `onboarding-state`: BVN and NIN are separate namespaces | same |
| 3 | Duplicate BVN/NIN claims | **passed** | `onboarding-state`: a different account presenting the same BVN is refused for review (409, no account, no verified flag, no consent) | keyed hashing dormant; legacy unkeyed hashes still in claims (KYC-01) |
| 4 | Concurrent identity claims | **passed (application)** | `onboarding-state`: two simultaneous requests grant the tier once; earlier database-level proofs: 14 racers → 1 claim, 13 conflicts, same-account repeats `already_yours` (Stage 2 restore tests, KYC-28 fix) | no new hosted concurrency run in this stage |
| 5 | Failed identity verification | **passed** | `onboarding-state`: provider refusal → 422, no account, no consent, later steps locked; outage → safe message, retry works | — |
| 6 | Interrupted onboarding | **passed** | `onboarding-state`/`resume-onboarding`: force-close after each stage lands on the right screen; reinstall never moves backwards; half-finished customer is finished by the retry | device behaviour is OV (device checklist) |
| 7 | Failed liveness | **passed** | `stage4-liveness-and-gate`: below either threshold, or a missing score, fails; live mode with no thresholds fails closed | thresholds are ED (X-VFD-01); mock only |
| 8 | Failed selfie-to-ID matching | **passed** | `stage4-liveness-and-gate` (a provider failure never passes, in any mode), `kyc-adapter-contract` (liveness and image match are separate operations with separate outcomes) | same |
| 9 | Sanctions-screening failures | **passed** | `sanctions-fail-closed`: unreadable, thrown and mock results never clear; `sanctions-production-safety`; outage is a retryable 503 with no hold | a real sanctions provider does not exist (ED) |
| 10 | Duplicate provider responses | **passed** | `kyc-provider-reliability`: a duplicate request is not called again; a late answer is audited and ignored | no live provider; durable cross-process protection needs the durable store enabled (OV) |
| 11 | Provider timeout and recovery | **passed** | `kyc-provider-reliability`: a provider that never answers is cut off as ambiguous/timeout, one call, never retried; recovery is a new logical request | the timeout number is not approved policy (D-K9) |
| 12 | Incorrect tier assignment attempts | **passed** | `kyc-admin-decision`: Tier 2/3 refused (`TIER_NOT_ENABLED`) in the route and inside the function; approval without verified evidence refused 409 | — |
| 13 | Unauthorised administrative tier changes | **passed** | `kyc-admin-decision`: a caller without `review_kyc` is refused before any call; `admin-permission-coverage`; service-role direct writes to tier/status refused by triggers (Stage 3 Batch 1, 41/41 scratch checks) | the trigger proofs are from a local scratch database, not re-run now |
| 14 | Verified-name editing restrictions | **passed** | `onboarding-state`: `VERIFIED_IDENTITY_LOCKED` | on-screen display is OV |
| 15 | Identity correction | **passed** | `kyc-admin-decision`: correction needs two permissions, a supported field, value, reason and evidence reference; a self-correction is refused | single-person interim policy; four-eyes not claimed; Chiuba-side authority BLOCKED — COUNSEL |
| 16 | Sensitive-operation access logs | **passed** | `kyc-admin-decision`: the access record is persisted before any document data is served; if it cannot be, nothing is released (503) | audit-failure path proven in isolated tests only |
| 17 | Account deletion and retention | **passed, with finding S7-L1** | new tests: every unsettled obligation (balance, in-flight transaction, Suspense, group membership, Emergency Fund debt, dispute) blocks deletion; the route checks before it bans or scrubs and answers 409; the scrub function contains no `DELETE`/`TRUNCATE` and names no identity evidence table; `retention-erasure-routes`: no retention route deletes anything, erasure is two-person. **Limit [added 2026-12-02]:** the scrub-function assertion reads the original `20260716_account_deletion.sql` body, not the equivalent replacement installed from `20261203140000_identity_hash_versioning` | **S7-L1 (open):** self-service closure does not consult legal holds, AML cases, STR reports or group-scoped holds, and still answers success if the profile scrub fails (see section 4 and Corrections) |
| 18 | Referral reward and event idempotency | **passed** | `onboarding-state`: each identity event once; a refused duplicate is success with no second event and no reward; a crash gap emits once; reward only after a recorded change | referral reward payment keys verified in the earlier money-movement passes, not re-run here |
| 19 | Financial permission and tier enforcement | **passed** | `restricted-customer-route-refusals`: tier 0, sanctions hold and unreadable record are refused (403, no ledger or provider call); `stage4-liveness-and-gate`: agrees with the Rule Engine; gate always on in production | over HTTP the PIN gate is reached first, so an HTTP identity refusal was not observed (recorded since Stage 4) |
| 20 | Identity-record recovery and backup procedures | **DOCUMENTED, NOT TESTED (OV)** | `BACKUP_AND_RECOVERY_RUNBOOK.md`, `CHIUBA_KYC_STAGE3_OWNER_DECRYPT_TEST_RUNBOOK.md`, backups BKP-07 to BKP-12 integrity-verified (encrypted hash, decrypted-stream hash, table-of-contents count) | **No restore has been performed.** A restore test needs the founder's October decrypt, two off-device copies, named custodians and explicit authorisation (BKP-10). Restoring Chiuba-dev data into production would import 30 synthetic legacy rows: never do it |

**Stage 7 daily report tests (new, part of the 35):** counts and oldest-first ordering; names customers only by an 8-character prefix; no name, hash, phone or identity number in the output (seeded secrets absent); read-only (no insert/update/delete/upsert/rpc ever requested; source also scanned); an unreadable table is `unavailable`, not zero; an empty system reports nothing to review; rejection without a reason is flagged; no numeric threshold in the source.

---

## 3. Safeguards respected

| Rule | Status |
|---|---|
| Chiuba-dev and local only | respected: no hosted connection at all this stage |
| No production change, credential or live provider call (VFD, sanctions) | respected |
| No `db push`; no migration; no schema change | respected (hosted migration history unchanged; not read) |
| No hosted write; no destructive operation; no deletion of real data | respected |
| No staging, commit, push, deploy | respected (files left uncommitted) |
| Backups preserved; no backup deleted | respected |
| No secrets or raw identity data exposed | respected: synthetic strings only, and tests assert their absence from output |
| Stages 1 to 6 not reopened | respected: only an additive tool, one test file and a manifest line; two observations (S7-L1, S7-O1) recorded and **not** changed |
| Founder decisions preserved; none duplicated | respected: central register gets a short pointer section only |

---

## 4. Findings reconciliation

Source: `CHIUBA_KYC_STAGE1_FINDINGS_REGISTER.md` and its update sections, the central register Parts 14 onward, the Stage 3 evidence ledger, and the Stage 8 tests above. **Disposition** uses IC / OV / ED. "Register last said" is the last recorded status; where this stage re-verified something it says so, and where it did not, the status is carried over unchanged and marked "carried".

| ID | Subject | Register last said | Disposition now | Evidence | Implementation | Verification | Remaining limitation |
|---|---|---|---|---|---|---|---|
| **FI-013** | atomic tier/status write | IMPLEMENTED — VERIFIED on hosted routes except isolated-only failure paths | **IC** | `lib/kycDecision.ts`/`apply_kyc_decision`; installed Chiuba-dev (A-1, history 256); S1–S16 hosted routes; A-11 fallback removed; Stage 8 scenarios 1, 12, 13 (`kyc-admin-decision` 27, `onboarding-state`) re-run **passed** | done | hosted route proof from Stage 2 (carried); isolated re-run now | function-failure and crash-gap paths proven in isolated tests and OW-69 only; production not inspected (KYC-19) |
| **FI-014** | API roles could edit own KYC tier | CLOSED (Chiuba-dev only) | **IC (Chiuba-dev); production ED** | 0 of 18 KYC tables with anon/authenticated privilege (hosted, Stage 2); triggers refuse tier/status writes except through the function (Batch 1, 41/41 scratch) | done | carried (not re-queried this stage) | production never inspected |
| **FI-026** | identity events duplicate; reward after unchecked write | PARTIAL | **IC for internal scope** | index `events_identity_once_per_user` installed (A-10, history 257); route tests: each event once, refused duplicate = success, crash gap emits once, lookup-unavailable creates no event or reward — **passed this stage** (scenario 18) | done | hosted routes S1/S2/S17/S20 (Stage 2, carried); isolated now | lookup-unavailable and refused-duplicate paths are isolated-only; the reward policy trigger remains `first_contribution` |
| **KYC-01** | unkeyed BVN/NIN hashes | OPEN | **IC (internal) / ED (activation)** | Batch 5: key ring, `identityHash.ts`, `claim_identity_dual`, version columns, boot-readiness check; `identity-hash` tests passed this stage | done, **dormant** | scratch 46/46 (carried) | production hashing **not activated**; needs host, secret store, three custodians (ED); legacy claims remain unkeyed until an owner upgrade |
| **KYC-02** | verified name editable | PARTIAL (device) | **IC (internal) / OV** | `VERIFIED_IDENTITY_LOCKED` route 403, trigger, controlled correction; scenarios 14, 15 passed | done | isolated now; hosted (Stage 4) | device display OV; enhanced correction controls not built (OV); Chiuba-side correction authority BLOCKED — COUNSEL |
| **KYC-03** | discarded match score; no thresholds | PARTIAL | **PARTIAL: IC internal, thresholds ED** | liveness and image match are separate operations with separate recorded outcomes; fail-closed when thresholds unset (scenarios 7, 8) | done | isolated passed | thresholds and scales X-VFD-01 (ED); scores persist only if durable history is enabled (OV) |
| **KYC-04** | admin approval without evidence / four-eyes | PARTIAL | **PARTIAL: IC internal; four-eyes not claimed (OV)** | evidence guard (verified BVN/NIN + selfie, reason ≥10 chars), Tier 2/3 disabled in route and function, sanctions hold unreleasable, direct service-role tier writes refused (scenarios 12, 13) | done | isolated passed; hosted route checks (Stage 3 B2/B3, carried) | single administrator can still approve Tier 1 (interim policy D-K4/K7); second reviewer not appointed |
| **KYC-05** | `profiles_self_access` policy; no triggers | OPEN | **IC (compensating controls)** | privileges revoked for API roles; Batch 1 triggers guard tier/status; Batch 5 profile-hash trigger; the broad policy text itself was not changed | mitigated, not redesigned | carried (hosted, Stage 3) | policy still `FOR ALL`; protection rests on privileges plus triggers; production not inspected |
| **KYC-06** | tier 0 limits; `selfie_verified` backfill | PARTIAL | **IC (internal) / OV** | tier-0 cannot transact (restricted funds), gate always on in production, 60/60 legacy spend checks refused (scenario 19) | done | isolated passed; hosted (Stage 4, carried) | 30 synthetic legacy rows remain by documented exception; device test OV |
| **KYC-07** | sanctions screening is a mock | BLOCKED | **ED** | F5-7 closed (production never selects mock; only a registered live provider can clear; scenario 9 passed); S56-08 outage handling | done (mock-safe) | isolated passed | **no real sanctions provider** (S56-07 deferred); historical mock rows (86–87) untrusted in production, not rewritten |
| **KYC-08** | provider calls not recorded | OPEN | **IC (storage) / OV (enablement)** | `kyc_provider_interactions` installed Chiuba-dev (history 267); durable store; live mode refuses to boot without durable history (2026-12-02) | done, **not enabled** | 114/114 scratch, 22 hosted rolled-back checks, 14 durable-gate tests (carried); scenarios 10, 11 passed | hosted end-to-end write NOT VERIFIED (founder approval needed); not enabled anywhere |
| **KYC-09** | no pending/expired/manual-review states | OPEN | **PARTIAL (carried)** | `pending` and `sanctions_review` exist and are listed by the daily report; Stage 7 procedures use them | partial | inspection only | **no expiry/refresh state**; depends on D-K10 and on what VFD returns (S7-O2) |
| **KYC-10** | no retention schedule | OPEN | **BLOCKED — COUNSEL (interim: delete nothing)** | 18 provisional labels; B2-01 working reference; five-year reading provisional (primary text only for CBN CDD Regs 2023 reg 23) | none by decision | — | no period, clock start or maximum approved; none invented |
| **KYC-11** | per-user cap; DB text in error | OPEN | **PARTIAL: IC internal, numbers founder/ED** | single flight, bounded attempts (default one), per-IP limiter, no database text to customers (tested) | done | isolated passed | per-customer numbers unapproved (D-K9); cost per attempt ED (X-VFD-02) |
| **KYC-12** | tier/reward before liveness | OPEN→CLOSED (sequencing) | **IC (sequencing)** | tier and reward only after the selfie step; `onboarding-state` source-order tests | done | hosted route checks (Stage 4) | reward policy trigger unchanged |
| **KYC-13** | raw `documentNumber` stored if supplied | OPEN | **OPEN — founder decision (S7-O1)** | `routes/auth.ts` ~1396 still writes `documentNumber ?? null`; mitigations: document access needs `view_sensitive_identity`, intent-first logging; 44 rows / 0 numbers (Stage 1) | not changed | read this stage | D-S3-04 field encryption undecided; recommendation R-KYC-S7-2 |
| **KYC-14** | deletion's effect on identity records | OPEN | **IC (verified behaviour) with finding S7-L1** | scenario 17: obligations block; no row removed; evidence tables untouched; two-person erasure for the governed path | tested now | isolated passed (new) | self-service closure ignores legal holds (S7-L1); two deletion paths differ on the profile fingerprint (counsel) |
| **KYC-15** | real VFD KYC/liveness/match not built | BLOCKED — PRODUCTION API | **ED** | contract `kyc.v1`, adapter and reliability layer built provider-independent; VFD code mock-only by decision | internal done | isolated passed | specification, sandbox/production access, DPA (X-VFD-01 to 06); VFD pack unsent |
| **KYC-16** | consent versioning; biometric consent; withdrawal | OPEN | **PARTIAL: BLOCKED — COUNSEL / FOUNDER** | version no longer silently defaulted without an audit flag; withdrawal route built **inert**; B2-04 direction approved | partial | isolated passed (`consent-*`) | per-purpose versions, withdrawal activation, biometric lawful basis (GAID Art 18(1)(b) vs NDPA s.30), D-S3-08 awaiting; 469 historical rows untouched |
| **KYC-17** | no operating model; 7 conflict cases | OPEN | **IC for the procedures (this stage); OV for people** | Stage 7 document: 10 procedures, daily/weekly routine, daily report built and tested | done | tests passed; procedures are documents (not exercised) | second reviewer, support role, alert delivery all OV; 7 legacy synthetic cases still open (D-A6 deferred) |
| **KYC-18** | Chiuba-dev test data divergence | DEFERRED | **DEFERRED (unchanged)** | documented exception for the 30 inert synthetic rows | n/a | — | restoring a dev backup into production would import them |
| **KYC-19** | production never inspected | BLOCKED — PRODUCTION API | **ED** | — | n/a | — | every "Chiuba-dev only" closure above stays unproven for production |
| **KYC-20** | mock default when variable unset | CLOSED | **IC (unchanged)** | production boot refuses mock/misconfiguration; live mode refuses to boot without durable history | done | boot tests carried (not re-run this stage) | — |

Related items not in the requested range: **KYC-21** (escalation record/channel): internal procedure now written (Stage 7 P2); the channel is ED. **KYC-22–29** and H-U1/H-U2/H-F1: unchanged from the register (H-U2's 7 legacy cases still open).

**New Stage 7/8 findings:** S7-G1 CLOSED — IMPLEMENTATION; **S7-L1 OPEN** (self-service closure and legal holds); **S7-O1 OPEN** (KYC-13 restated); S7-O2 PARTIAL (KYC-09). **No finding was marked closed on a proposal, and none was removed.**

---

## 5. Consolidated workstream closure report

**What was implemented (Stages 7/8 only; Stages 1 to 6 untouched):** the daily KYC exception report (library, runner script), 10 operating procedures and a founder routine, the integrated Stage 7/8 test file with a scenario-traceability guard, the manifest registration, this reconciliation.
**Tested and passed:** 694 tests this stage (692 passed; the 2 failures are the known pre-existing baseline); typecheck clean; scenarios 1 to 19 each covered by a named, re-checked test.
**Implemented but not verified (OV):** durable provider history (not enabled; hosted end-to-end write not performed); daily report on a hosted database; audit-alert delivery to a person; device behaviour (photo cleanup, verified-name display, resume); runbook tabletop; liveness/image-match behaviour with a real provider.
**Still outstanding:** S7-L1 (legal holds vs self-service closure) and S7-O1 (raw document number): both need founder decisions; KYC-09 expiry/refresh; KYC-10 retention periods; second reviewer and role holders; restore verification (scenario 20); the consolidated Chiuba-dev migration audit (deferred by the founder until after Stages 7 and 8: **now due to be scheduled**).
**Blocked pending production API access (ED):** VFD identity/liveness/image-match integration and its numbers (X-VFD-01 to 06); a sanctions provider; production inspection (KYC-19); keyed-hash activation (host, secret store, custody).
**Requires founder approval:** D-S3-04, -08, -10, -12; numeric reliability/outage settings (D-K9); enabling durable history per environment and one controlled hosted write; S7-L1 and S7-O1 dispositions; naming a second reviewer and erasure approver; alert recipients and channel; consolidated migration audit; whether to commit the uncommitted Stage 3 to 8 work.
**Requires counsel or external-provider action:** the 29-question counsel brief (lawful bases, retention and clock start, AML-record ownership, correction authority, access-request deadline, tipping-off, DPIA filing, breach notification, BVN-framework consent through VFD); VFD questions V1 to V16 and the V-01 to V-23 test plan; CBN AML/CFT/CPF Regulations 2022 own copy and the 12 March 2026 circular PDFs.

**Does the KYC workstream qualify for internal implementation closure? YES, with stated exceptions.** Every internal item that can be built or verified without a provider, counsel, a person or production now has built code or a written procedure and passing evidence (Stages 3 to 6 are IC, Stage 7 procedures and tooling are done, Stage 8 scenarios 1 to 19 pass). It is closed **as implementation only**, with two open internal observations (S7-L1, S7-O1) that are **founder decisions, not missing engineering**, and KYC-09 expiry, which depends on provider and policy input.
**Production readiness (PR): NOT established and NOT claimed.** Before production: a real VFD and sanctions integration tested under the Stage 5.8 gates; production inspection (KYC-19) and building production from the fixed baseline; keyed-hash activation with custody; durable history enabled and write-verified; a verified restore from an off-device copy with named custodians (D-S3-10, a launch gate); an incident runbook that has been exercised plus session/device revocation decision (D-S3-12, a launch gate); counsel answers and the DPIA; a second reviewer; alert delivery proven; the device test done on physical hardware (`CHIUBA_KYC_DEVICE_TEST_CHECKLIST.md`, `CHiUBA_REAL_DEVICE_TESTING.md` 7F: **no physical-device evidence exists and none is claimed**).

---

## 6. Recommendations arising (not implemented; recorded in `RECOMMENDATIONS.md`)

- **R-KYC-S7-1:** make self-service closure respect active legal holds (refuse or defer when a `user` or `all_evidence` hold covers the account), and decide whether the two deletion paths should agree on the profile fingerprint (needs counsel). Requires impact analysis and approval (frozen area).
- **R-KYC-S7-2:** until D-S3-04 is decided, reject a supplied identity-document number at `POST /auth/identity-documents` (no caller was found in either frontend tree, which does not prove that no client sends it).
- **R-KYC-S7-3:** schedule the daily report (a read-only alert when it exits non-zero) once alert recipients and a channel exist.
- **R-KYC-S7-4:** a read-only weekly correction list (D-K4) once the first administrator corrections exist.


---

## Corrections (2026-12-02, post-Stage 8 preservation audit and stabilisation programme)
Historical results above are unchanged (694 tests, 692 passed, 2 failed). Wording that was wrong is marked inline and restated here.

**C1. `tests/guard/guard.test.ts`.** The failing assertion is `expect(listed).toEqual(all)`. The single diff line shows `tests/security/staff-reads-hardening.isolated.test.ts` is **on disk and missing from `tests/isolation-manifest.json`**. Evidence it is a baseline defect, not Stage 7/8: the test file exists in baseline commit `6c575f0` and the manifest at `6c575f0` does not list it (read with `git show`); the Stage 2 findings register recorded the same failure on 2026-11-30. The new Stage 7/8 test file is listed correctly and produces no diff line. NOT YET FIXED at the time of this correction (see Step 6 results in the central register).

**C2. `payout-hold-restricted-recipient`.** The failing assertion searches `payoutEngine.ts` for `"if (!moneyAlreadyMoved) {\n      const hold"`. The Windows working copy has CRLF line endings (`core.autocrlf=true`; the repository index holds LF; `payoutEngine.ts` has 1,430 CRLF line endings and no LF-only ones), so the search for an LF sequence finds nothing, while the same sequence with CRLF is found. The engine source itself is in the expected order, and neither the engine nor the test is modified. This is a line-ending (platform) defect in the assertion, not a proven source-order defect, and the earlier label "source-order guard failure" overstated it. Whether the test also fails on an LF-checkout baseline was NOT TESTED; the failure is described as pre-existing in the sense that the cause is independent of Stage 7/8 work.

**C3. Scenario 17.** The "scrub function removes no row" assertion reads `20260716_account_deletion.sql`, not the equivalent replacement installed from `20261203140000_identity_hash_versioning`. Behaviour relevant to the assertion is the same (no DELETE, no TRUNCATE, no evidence table named) but the installed body was not the file tested. Scenario 17 therefore verifies the guard and the original function text; it does not verify the live database.

**C4. S7-L1 and S7-O1** were restated in the Stage 7 document, Corrections C2 and C3 (AML-case, STR, group-scope and success-after-failed-scrub gaps; no client caller found, not proven absent; admin-route contract differences).

**C5. Location of the work.** See Stage 7 document, Corrections C1. In particular the Stage 3 to 6 migrations are only in `C:\Users\DELL\chiuba\supabase\proposed`, and the code that exercises them is only in `C:\Users\DELL\chiuba-integration\backend`.


---

## Closure record (2026-12-02, founder closure and release control)
Latest verified result used: focused run of 8 files, **257 tests passed, 0 failed**, backend typecheck clean (includes the corrected `onboarding-state` ordering assertion and the strengthened daily-report ordering test, both preserved). Not run: the whole-repository suite, live suites, hosted checks. Tests prove internal behaviour against stubs; they do **not** prove operational or production readiness.
| Item | Status |
|---|---|
| Stage 7 internal implementation (procedures, daily exception report, tests) | **CLOSED — IMPLEMENTATION, CONDITIONAL** |
| Stage 8 internal implementation (scenarios 1 to 19 covered by named, re-checked tests) | **CLOSED — IMPLEMENTATION, CONDITIONAL** |
| Operational validation (hosted report run, alert delivery, tabletop, second reviewer) | **OPEN** |
| Scenario 20 backup/recovery | **CLOSED — DOCUMENTED ONLY**: integrity-verified, **no restore performed** |
| Device testing | **NOT PERFORMED**; no physical-device evidence |
| Live-provider behaviour (VFD, sanctions) | **UNVERIFIED — BLOCKED — EXTERNAL DEPENDENCY REQUIRED** |
| S7-L1 (deletion and holds), S7-O1 (document number) | **BLOCKED — FOUNDER DECISION REQUIRED** (brief, section 5) |
| Release line, treasury rollback, transaction-status header | **RECOMMENDED, FOUNDER APPROVAL REQUIRED** (brief, section 4.6) |
| Off-device copy and passphrase custody | **FOUNDER ACTION REQUIRED**, **NOT PERFORMED** |
| Production readiness | **NOT PRODUCTION-READY** |
**Conditions of the conditional closure:** the founder decisions above; the founder-performed preservation actions; the corrections recorded in the two Corrections sections of this document and of the Stage 7 document. Closure is of internal implementation only. No completed implementation was reopened.
