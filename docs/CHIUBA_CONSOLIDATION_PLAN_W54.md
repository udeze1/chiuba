# CHiUBA: KYC + Fraud & AML consolidation, migration inventory and Git integration plan (W54)

Prepared 12 December 2026 from READ-ONLY inspection. **Nothing was staged, committed, merged, migrated, applied, moved or deleted. No database, provider, backup or production activity. The backup password was not accessed.** The exact per-group file lists are in `CHIUBA_CONSOLIDATION_MANIFEST_W54.txt` (generated; 641 lines). Counts below were re-measured today and replace the W52 and W53 figures where they differ.

**Standing alert:** CHiUBA has not launched and is not approved to hold real money. The backup password remains on the laptop and has not been independently secured or verified off-device. The two-PIN infrastructure and PIN reset safeguards are implemented and tested in controlled environments. Native, physical-device verification is outstanding. Full lost-phone and lost-number recovery is deferred to PRA-01. The recovery contact channel is built but switched off until counsel confirms it, and no independent second reviewer exists. The ordinary freeze has not been demonstrated, and the emergency freeze is not installed. There are no real customers or real money. M1 is incomplete.

## 1. Verified baseline

| Item | Main `C:\Users\DELL\chiuba` | Integration `C:\Users\DELL\chiuba-integration` |
|---|---|---|
| Branch / HEAD | `expo-sdk-57-upgrade` @ `8447394` (2 Dec) | `integration/release-candidate-1` @ `ebb2a78` (30 Nov) |
| Staged | 0 | 0 |
| Modified tracked files | 98 | 114 |
| Untracked **files** (`git status -uall`) | **3,647** (W52/W53 said 1,232: that counted collapsed directories; `docs/evidence` alone holds 3,162 files, about 64 MB) | 162 |
| `supabase/migrations` tracked | 221 | 250 |
| `supabase/proposed` tracked | 77 | 136 |
| W53 code present? | NO (`AML_CASE_STR_MISSING` absent) | YES (present in `routes/admin.ts`) |

- **Commit divergence (re-verified):** merge base `396f25e` (21 Nov, administrator identity and founder protection). Integration has **16** commits main lacks (`c0fc518` R-01 money-integrity candidate, 24 Nov, to `ebb2a78`). Main has **6** commits integration lacks: `9ba311a`, `05be9a6`, `e081888`, `57d113f`, `8447394` (30 Nov to 2 Dec: legal documents, group-savings terms, group screens, read-only cycle-status route, home card) **plus `6ad0eba` (24 Nov, website homepage imagery and landing page)**.
- **`chiuba-tools` is NOT a Git repository** (a plain folder of probes, hosted-check results, local PostgreSQL/PostgREST binaries). It must be preserved by file copy, never committed; it may hold credential-bearing files and was not read.
- **Where the work lives:** ALL KYC Stage 3-8 code and ALL Fraud & AML code (W31-W53) are **uncommitted in the integration worktree** (276 files). The registers and nearly all KYC and Fraud & AML documents (120 top-level documents, 75 in `docs/fraud_aml_proposals`) are **untracked in main**, not in integration. Nothing of either is in Git history. The 2 December same-drive preservation copy pre-dates W43 to W53.
- **Stage 3-8 verification state:** unchanged from the KYC closure record (Stage 7/8 CLOSED — IMPLEMENTATION, CONDITIONAL; not production-ready).

## 2. Repository differences re-verified and recommendations

| Discrepancy | Verified now | Impact | Recommendation | Founder decision? |
|---|---|---|---|---|
| Proposed-migration counts | Files only: integration **157**, main **173**; common **127**; only-integration **30**; only-main **46**. (W53's 158/174/128 counted the `superseded` sub-folder.) | none; the earlier counts were off by one | use the new figures | no |
| Byte-different common files | **118** differ; **116 are line-ending only**, **2 differ in content** (W53 said 126 line-ending-only: a counting error) | line endings matter: see 2.1 | normalise-compare only | see 2.1 |
| `20261031130000_transaction_status_guard.sql` | Only lines 1-2 differ. Main: "SUPERSEDED COPY (2026-11-17): APPLIED to Chiuba-dev 2026-10-31 and in `supabase/migrations/…` (the tracked file)". Integration: "PROPOSAL (NOT APPLIED, not in supabase/migrations)". The tracked migration file exists in `supabase/migrations`. | integration's header is stale and misleading about applied state; no SQL difference | carry main's header (already approved as RL-6); do not choose by timestamp | already approved (RL-6) |
| `20261118110000_treasury_event_model.down.sql` | Main's rollback also drops `liquidity_events_once_per_reference`; integration's deliberately does not (comment explains). `20261129100000_treasury_outbox_atomicity` (tracked in `supabase/migrations`) creates that same index. | rolling back the earlier file with main's version would remove an index a later installed migration relies on | **retain the integration version** (previously accepted, RL-5); no new evidence of a defect | accepted |
| Sixth main commit `6ad0eba` (website) | Touches `website/` only; not covered by the RL-2 wording "five commits" | an unreviewed commit would be silently dropped or carried | **recommend carrying it in the reviewed merge** (website is a separate top-level folder; no backend or app overlap expected) after a file-list check; do not merge automatically | YES |
| `AddMoneyGroupScreen.tsx` | Both sides changed it since the merge base (main `e081888`; integration `1315b29`, plus the uncommitted Emergency Fund V1 edit). A simulated three-way text merge (base, integration working copy, main HEAD) produced **0 conflict hunks** and kept both sets of changes (11,401 / 13,304 / 13,421 bytes in, 15,324 out). | no textual conflict; semantic behaviour untested | merge, then run the app typecheck and the V1-scope test; a person reviews the result | review, not a decision |
| `audit-unit.isolated.test.ts` | Both worktrees changed it from a shared base. Run today on integration: **29 passed**. | none for the baseline; main's edit is unreviewed | manual review of main's edit; keep integration's working version meanwhile | review |
| Day 58 live tests (3: `admin-authority-routes.constrained.live`, `…constrained.fresh.live`, `admin-routes-http.live`) | Main's uncommitted edits sit on a base identical to integration HEAD; integration is unchanged. They are LIVE tests (need a database). | cannot be run now (no database); carrying them is safe, passing is unproven | carry (RL-9); mark UNVERIFIED until a disposable database exists (M3) | no |
| 51 further file-level differences | Main's uncommitted copy vs the integration tree: 25 carry from main (shared base, main newer), 7 KYC documents (main newer), 2 two-sided (`audit-unit`, `isolation-manifest.json`), **5 stale** (`audit.ts`, `treasury.ts`, `payoutEngine.ts`, `admin.ts`, `auth.ts`: main is on an older base: do NOT carry, RL-3), 11 older main copies of files integration tracks (retain integration), 16 already identical to integration HEAD | see manifest Part B | per bucket | none new |

### 2.1 Line endings: a genuine consolidation hazard (new finding)
Both repositories have `core.autocrlf=true`. `.gitattributes` protects only the schema baseline and the Day 36-50 evidence (`-text`). The KYC records quote **SHA-256 values for migration files** (for example `20261203100000` is recorded as `17ae8b9f…`). A commit under `autocrlf` can change the stored bytes of a migration or proposed file, so a recorded checksum would no longer match. **Before any commit:** (1) hash every `supabase/proposed` and `supabase/migrations` file and compare with the recorded values; (2) decide whether `supabase/**` becomes `-text` (byte-exact) in `.gitattributes` (a founder-approved change). Nothing was changed.

## 3. KYC inventory (carry-forward; nothing rebuilt)
| Item | Location / status | In integration? | Dependencies | Tests (existing evidence) | Remaining dependency |
|---|---|---|---|---|---|
| Stage 2 (atomic decision client, canonical-record eligibility, claim_identity, route fixes) | committed in integration (`1fb9d55`, `15efe3c`, `ebb2a78`); migrations `20261118100000`, `20261118100500`, `20261202100000`, `20261202110000` are in `supabase/migrations` | yes | | Stage 2 evidence documents | hosted state not re-verified |
| Stage 3-6 code: `lib/kyc/*` (adapter, contract, providerCall, providerCallStoreDb, onboardingLivenessPolicy, index, vfdProvider), `identityHash`, `identityClaims`, `kycDecision`, `sensitiveDocuments`, `consentRights`, `auditReliable` | UNCOMMITTED, integration only (G1) | uncommitted | the Stage 3-6 migrations below | `tests/auth/kyc-*`, `consent-*`, `stage4-liveness-and-gate`, `identity-hash`, `sensitive-document-access`, `retention-erasure-routes` (isolated, simulated) | VFD (VR-15 to 18), provider thresholds (D-K9) |
| Stage 7/8: `kycDailyExceptions`, `scripts/kyc_daily_exceptions.ts`, `kyc-stage7-8-integrated` | UNCOMMITTED, integration only | uncommitted | | 257 tests at closure; scenario 20 documented only | M1-M3 for restore |
| KYC app changes: `BalanceCard.tsx`, `useWalletBalance.ts`, `EditProfileScreen.tsx`, `LivenessCheckScreen.tsx` (restricted-funds banner, verified-name read-only, selfie cache cleanup) | UNCOMMITTED in MAIN only; integration untouched | no | | none recorded beyond type checks | real-device checks |
| KYC documents (78 `CHIUBA_KYC_*`) | main only (7 also committed in integration in older form) | partly | | | |
| Stage 3-6 migrations (9) | `supabase/proposed` in MAIN only (see section 4) | no | | scratch checks recorded (for example 98/98) | applied on Chiuba-dev per KYC records |
| Seven decisions S7-L1, S7-O1, D-S3-04, D-S3-08, D-S3-10, D-S3-12, D-K9 | decision register ("KYC OUTSTANDING DECISIONS ... W53") | | | | founder, counsel CQ-28/31/32, VFD, M1-M3 |

## 4. Master migration register (KYC, Fraud & AML). NOTHING APPLIED BY THIS PROGRAMME.
"Dev" = documented as installed on the hosted **Chiuba-dev** database by the KYC records (hosted state NOT re-verified; no database access here). "Fresh DB safe" = would a database built only from `supabase/migrations` be correct.

### 4.1 KYC Stage 3-6 (main `supabase/proposed` only; installed on Chiuba-dev; file NOT in `supabase/migrations` of either tree)
| Order | File (all with `.down.sql`) | Objects | Depends on | State | Fresh DB / existing data | Rollback limit |
|---|---|---|---|---|---|---|
| K1 | `20261203100000_identity_record_protection` | functions `identity_block_hard_delete`, `identity_verification_forward_only…`; triggers on identity tables | Stage 2 tables | Dev | **GAP:** a fresh build from `supabase/migrations` lacks it | rollback removes protections only |
| K2 | `20261203110000_kyc_tier23_and_assignment_guards` | replaces `apply_kyc_decision`, `resolve_identity_conflict` | `20261118100000` | Dev | same GAP; replaces a function body (must run before K3) | restores prior body |
| K3 | `20261203120000_sanctions_hold_guard` | replaces `apply_kyc_decision` again | K2 | Dev | same GAP; strict K2 then K3 | restores K2's body only |
| K4 | `20261203130000_audit_reliability` | tables `admin_audit_fallback`, `admin_actions` (idempotency key, unique index) | audit foundation | Dev | same GAP | refuses while unreplayed evidence exists |
| K5 | `20261203140000_identity_hash_versioning` | `identity_claims`, `identity_conflict_cases`, `profiles`; `claim_identity_dual`, `record_identity_evidence`, profile hash guard | K1, `20261108140000` | Dev | same GAP | hash-version data not reversible |
| K6 | `20261203150000_kyc_verification_quality` | `identity_liveness_evidence`, `profile_corrections`, tier guards | K1, K5 | Dev | same GAP | append-only tables: rollback must preserve rows |
| K7 | `20261203160000_liveness_rule_definition_seed` | rule definition seed | rules engine | Dev | same GAP; seed data | delete of seeded rule |
| K8 | `20261203170000_group_rule_definitions_seed` | rule definitions 0014-0016 | K7 | Dev | same GAP; idempotent per scratch checks | as above |
| K9 | `20261203180000_kyc_provider_interactions` | table + indexes `kpi_attempt_uniq`, `kpi_one_completed`, `kpi_subject_idx` | | Dev (0 rows) | same GAP | table drop loses nothing today |
**Finding:** hosted history (263 to 267 rows) records these as installed, but neither tree's `supabase/migrations` contains them. A database rebuilt from the repository would silently lack Stage 3-6 protections. **Requirement (decision, no database action):** promote K1 to K9 into `supabase/migrations` as the record of what is installed (a Git file move/copy), after hashing them against the recorded checksums (section 2.1).

### 4.2 Fraud & AML (integration `supabase/proposed` only; UNAPPLIED everywhere)
| Order | File (with `.down.sql`) | Marker | Objects | Depends on | Existing-data prechecks | Tests (in-memory engine) |
|---|---|---|---|---|---|---|
| F1 | `20261204100000_aml_case_evidence` | none | table `aml_case_events`; functions `aml_evidence_block_mutation`, `aml_cases_protect_evidence`, `aml_case_transition`; append-only triggers | `aml_cases` | backfill marker row; no row rewritten | `aml-case-evidence-migration` |
| F2 | `20261210110000_daily_outflow_reservation` | `fg30:v1` | `enforce_daily_outflow_limit`; triggers on `transactions` (advisory lock) | `transactions` guards | exact-object collision refusal | `daily-outflow-reservation-migration` |
| F3 | `20261210100000_new_device_cap_trailing_window` | `fg41:v1` | `enforce_new_device_outflow_cap`; triggers on `transactions` | F2 lock order (names run alphabetically: daily first) | collision refusal | `new-device-cap-trailing-window`, `fg41-app-database-parity` |
| F4 | `20261211100000_confirmed_outflow_evidence_guard` | `fg30e:v1` | `guard_confirmed_outflow_evidence`; insert/update triggers on `transactions` | F2, F3 (counting rule) | collision refusal | `confirmed-outflow-evidence-guard` |
| F5 | `20261212100000_sanctions_match_unique` | `fg12d:v1` | partial unique indexes on `aml_cases`, `fraud_flags` (`matchKey`) | none | refuses if duplicate undecided keyed rows exist (a person decides) | `sanctions-match-unique-migration` |
| F6 | `20261214110000_aml_case_auto_unique` | `aml1:v1` | `uq_aml_cases_auto_undecided_key` | none (independent of F5: different predicate) | same duplicate precheck | `aml-case-auto-unique-migration` |
| F7 | `20261212110000_recovery_rejection_per_phone` | `g4:v1` | REPLACES `open_account_recovery_case` | `20261108130000`; current body must equal the `20261109110000` version (md5) or it refuses | md5 body check | `g4-rejection-per-phone-migration` |
| F8 | `20261214100000_responsibility_assignments` | `ra:v1` | table `responsibility_assignments` (CHECK list now includes `str_filing_approval`), append-only triggers | none | none | `responsibility-assignments-migration` |
| F9 | `20261214120000_str_submission_reference` | `strref:v1` | nullable column `str_reports.submission_reference` | `str_reports` (`20260930`); **must run BEFORE FG-04** (refuses after) | none | `str-submission-reference-migration` |
| F10 | `fg04_record_protection` (**no timestamp**) | `fg04:v1` | protect `fraud_flags`, `risk_signals`, `str_reports`; STR lifecycle trigger | F9 first; **needs a founder-approved revision** (allow `submission_reference`; set once with submitter and time); needs a version number | precheck refuses unexpected data; account deletion must still work | `fg04-record-protection-migration`, `proposed-migrations-combined` |
| F11 | `emergency_account_freeze` (**no timestamp**) | none | table `emergency_account_freezes`; `emergency_freeze_account`, append-only triggers | `20261125120000_account_status_authority` (in `supabase/migrations`); an accountable alert recipient | none | wave8/freeze route tests only; no migration test |

### 4.3 Present in the same branch but not KYC/Fraud/AML (carried with it; not part of this register)
Integration-only: `20261129100000_treasury_outbox_atomicity` (tracked in migrations), `20261129110000_treasury_event_gaps_coverage`, `20261130100000_contribution_paid_requires_transaction`, `20261201100000_remove_member_atomic`. Main-only money-integrity proposals (25 of the 46), several already tracked in `supabase/migrations`, a few not (`20261118130000_transaction_evidence_guard`, `20261119120000_success_requires_ledger_fee_like_types`, `20261120100000_audit_failure_writer_execute`, `20261120120000_atomic_posting_functions`, `20261117100000_transactions_privilege_boundary`): their applied state needs the separate migration inventory.

### 4.4 Dependency graph and proposed apply order (NOT filename order)
```
supabase/migrations (250, to 20261202110000)  ──►  K1 → K2 → K3 → K4 → K5 → K6 → K7 → K8 → K9      [already on Chiuba-dev; promote files, do not re-apply]
account_status_authority 20261125120000 ──────────────────────────────────────────►  F11 (+ alert recipient)
aml_cases / fraud_flags / str_reports (existing) ──► F1 ; F5 ; F6 ; F8 (independent of each other)
account_recovery_cases 20261108130000 + 20261109110000 body ─────────────────────►  F7
transactions guards ──► F2 ──► F3 ──► F4          (rehearse together: shared advisory-lock order)
str_reports ──► F9 ──► [FG-04 REVISED] F10 ──► (route change: mark-submitted writes submission_reference)
F1 ──► (optional) route switch to aml_case_transition()  (the only database path that can make "STR closure" atomic; it would need the STR check added and a revised F1)
```
**Proposed order for a rehearsal on a disposable database (after M1-M3):** (1) restore, then promote/verify K1-K9 are present; (2) F8, F1, F5, F6 (any order); (3) F7; (4) F2, F3, F4 together; (5) F9, then revised F10; (6) F11 last. **Timestamps do not give the right order:** F2 has an earlier timestamp than F3 but needs the same-instant rehearsal; F10 and F11 have no timestamp and need version numbers after `20261214120000`; F10 must run AFTER F9 (and F9 refuses to run after F10), which no filename or timestamp conveys. **Route-before-schema rules:** the `mark-submitted` route must not write `submission_reference` before F9 and the revised F10 exist; the W53 case-closure route works before and after F1 (F1's evidence trigger permits appending `decision_history` and adding metadata keys, which is all the route does).

## 5. Fraud & AML inventory (W31-W53; all uncommitted, integration)
| Workstream | Source | Status (vocabulary) |
|---|---|---|
| 1 Detection and monitoring | `fraud.ts`, `detectorFailure.ts`, `riskPolicy.ts`, `scheduler.ts` (+2 inert jobs), `jobAlerting.ts`, `productionReadinessGate.ts`, `strReconciliation.ts`; `daily_review.ts` | IMPLEMENTED — NOT VERIFIED (simulated only); reconciliation OFF by switch |
| 2 Intervention and case management | `routes/admin.ts` (resolve, assign, Option B safeguard), `compliance.ts`, `sanctionsScreening.ts`, freeze and restriction code | IMPLEMENTED — NOT VERIFIED; atomic closure BLOCKED (database); `emergency_account_freeze` NOT INSTALLED |
| 3 Regulatory reporting | STR routes, `generateStr` idempotency, reconciliation, submission-reference proposal | IMPLEMENTED — NOT VERIFIED; filing-reference chain BLOCKED (F9, FG-04, M1-M3); two-person filing INACTIVE (role defined, enforced nowhere); STR idempotency index NOT APPROVED (counsel, CQ-08b) |
| 4 Governance | `responsibilityRoles.ts` (incl. `str_filing_approval`), `adminRoleCatalog.ts`, `docs/CHIUBA_AML_STR_AND_INTERVENTION_OPERATING_PROCEDURE.md`, registers | DOCUMENTED; nothing demonstrated; no independent person exists |
| 5 Assurance | 146 files in `backend/tests/security`, `isolation-manifest.json`, the 21-scenario matrix and nine demonstration groups (closure register) | IMPLEMENTED — NOT VERIFIED; no scenario closed |

## 6. Proposed integration baseline and scoped commit plan (PROPOSAL ONLY: nothing is staged)
**Baseline:** the integration branch (it holds the KYC lineage, the R-01 money-integrity candidate and all uncommitted Stage 3-8 and Fraud & AML code). No alternative is justified by the evidence: main's tip is older on every backend file that differs, and its five commits are UI, documents and one read-only route.
**Before any commit (preparation C0, no content change):** (a) a fresh off-device-style preservation copy of both worktrees and `chiuba-tools` (section 8); (b) SHA-256 of every `supabase/proposed` and `supabase/migrations` file recorded against the KYC records; (c) the line-ending decision (2.1); (d) run the focused batches per group below on the final tree.

| Commit | Group (manifest section) | Files | Source -> destination | Provenance | Depends on | Message (proposed) | Focused tests | Conflicts / exclusions |
|---|---|---|---|---|---|---|---|---|
| C1 | G1 | 30 | integration -> integration | uncommitted | none | "KYC Stages 3-8: provider-call history, identity hash, consent records, daily exception report and tests (implementation only; migrations separate)" | `tests/auth/kyc-*`, `consent-*`, `stage4-liveness-and-gate`, `identity-hash`, `onboarding-*`, `account-deletion-behaviour` | `routes/auth.ts` is [MIXED] (KYC + account security): split by hunk |
| C2 | G5 | 23 | same | uncommitted | C1 | "Roles, permissions and reliable audit: responsibility roles (incl. inactive STR filing approval), admin role catalog, audit reliability" | `responsibility-roles`, `admin-permission-coverage`, `audit-*` | `adminOps.ts` [MIXED] |
| C3 | G4 | 63 | same | uncommitted | C1, C2 | "Account security: two-PIN safeguards, device replacement, recovery review, lost-number, recovery email channel (OFF)" | PIN and recovery batch (30 files, 563 tests passed + 2 expected-fail/2 todo, W51) | none known |
| C4 | G3 | 42 | same | uncommitted | C2 | "Fraud detection, AML cases and STR: duplicate suppression, read-failure recording, STR attribution, reconciliation job (inert), critical-case closure safeguard" | W52/W53 batch (12 files 156 passed), `detector-read-failures`, `critical-case-*` | `admin.ts`, `scheduler.ts`, `fraud.ts`, `compliance.ts`, `jobAlerting.ts`, `productionReadinessGate.ts` [MIXED] (admin.ts also carries other work) |
| C5 | G3m | 63 | same | uncommitted | C3, C4 | "Customer-money integrity and Emergency Fund V1 isolation: limits, confirmed-outflow evidence, held payments, V1 scope" | contribute-route, payout, v1-scope, fg30/fg41 isolated | `AddMoneyGroupScreen.tsx` meets main's `e081888` at merge (0 text conflicts) |
| C6 | G2 | 21 | same | uncommitted | C1-C3 | "Application and ops-dashboard changes for KYC, PIN and recovery" | app typecheck (0 errors in `src/` at last run) | main's 4 KYC app files are carried separately (C9) |
| C7 | G6 | 32 | same | uncommitted | C4-C5 | "Proposed migrations F1-F11 and their in-memory-engine tests (UNAPPLIED; not in supabase/migrations)" | the migration tests (slow engine: run sequentially, about 8 minutes per batch) | **F10 and F11 have no version number; K1-K9 are not here (main)** |
| C8 | G7 + main docs | 2 + 120 + 75 | main -> integration `docs/` | untracked in main | none | "Registers and KYC / Fraud & AML documents (decision, closure, counsel, VFD, operating procedure, KYC Stages 1-8)" | `trigger-register` (docs referenced by tests) | `docs/evidence` (3,162 files, 64 MB) EXCLUDED pending a decision (manifest M7) |
| C9 | main carry | manifest M1 + M6c | main -> integration | uncommitted in main | C7 | "Carry reviewed main edits (4 KYC app files, 4 scripts, 3 live tests, documents) and KYC Stage 3-6 migrations promoted to the migration record" | per file | M2 two-sided files by hand; M3 five stale files NOT carried; M4 retain integration |
| later | merge | 6 main commits | main -> integration | committed | C1-C9 | reviewed merge (RL-2) incl. website commit `6ad0eba` decision | app typecheck + V1 scope test | `AddMoneyGroupScreen.tsx`, `audit-unit` review |

## 7. Preservation and M1-M3 sequencing
- **Source preservation** is a file copy of both worktrees (including uncommitted files), `chiuba-tools`, the registers, and the Git bundles; **a Git commit is not custody**. **Database backup** (M2) and **restore verification** (M3) are separate and need M1 first.
- **Checklist for the founder** (the engineer cannot do custody): (1) copy `C:\Users\DELL\chiuba` and `chiuba-integration` working trees, `chiuba-tools` and the 2 Dec preservation folders to two media you control, one off-device; (2) record SHA-256 of what was copied; (3) keep passphrases apart from the data; (4) confirm you can open it on another device; (5) say so in writing. The existing 2 December copy is same-drive, unencrypted and **not** a verified backup, and pre-dates W43-W53.
- M1 (password custody, founder only) is incomplete; M2 needs separate approval after M1; M3 separate approval after M2, and any disposable-database deletion its own approval.

## 8. Outstanding founder decisions (for this phase)
1. Approve the baseline (integration) and the commit groups C1-C9; the order of commits.
2. `.gitattributes` handling for `supabase/**` (byte-exact or not).
3. The website commit `6ad0eba`; whether `docs/evidence` is committed, excluded or preserved off-repo.
4. Promotion of K1-K9 into `supabase/migrations`; version numbers for F10 and F11; the FG-04 revision (design approved in principle).
5. Review of the two-sided files and `AddMoneyGroupScreen.tsx` after merge.
6. The seven KYC decisions, counsel (CQ-01 to 40 incl. CQ-08b) and VFD (VR-01 to 31) answers, M1-M3.

## 9. Recommended next execution step
**Not a commit.** First, you personally preserve the working trees off-device (section 7) and tell me; then a second read-only pass records the SHA-256 of every migration file against the KYC records and settles `.gitattributes`. Only then does C1 (KYC backend) begin, one commit at a time, each with its focused tests and your approval.

---

# W55 REVISION (12 December 2026): the canonical destination is `expo-sdk-57-upgrade`

**Founder instruction:** Expo (`expo-sdk-57-upgrade`) is the founder's main branch and the destination. It supersedes this plan's "integration is the baseline" and the 2 December RL-1 wording ("integration lineage as the baseline") as to DIRECTION only; the content decisions RL-2 to RL-11 stand. Integration is a source of engineering carried INTO Expo. Neither branch or worktree is replaced, deleted or reset.

**STATE AT THE END OF THIS PASS: STOPPED AT THE PRESERVATION GATE (Phase 2). No Git mutation of any kind was made. No branch, worktree, index, stash or file was created, moved, staged, committed or removed.** Phases 1, 4 and 5 below are read-only deliverables; Phase 6 (consolidation) and Phase 7 (database rehearsal) have NOT begun.

## A. Re-verified baselines (W54 counts were rechecked)
| | Expo (main checkout) | Integration worktree |
|---|---|---|
| Branch @ HEAD | `expo-sdk-57-upgrade` @ `8447394` | `integration/release-candidate-1` @ `ebb2a78` |
| Staged / modified / untracked FILES | 0 / 98 / 3,649 | 0 / 114 / 162 |
| Merge base | `396f25e` | |
| Unique commits | 6 (five RL-2 commits + `6ad0eba` website) | 16 (`c0fc518` … `ebb2a78`) |
| Files changed since the base | 32 | 375; **only 2 changed on both committed tips** (`backend/tests/isolation-manifest.json`, `src/screens/groupsavings/AddMoneyGroupScreen.tsx`) |
| `chiuba-tools` | not a Git repository; preserve by copy only | |
Other worktrees exist on branches `ow90/…`, `ow94/…`, `pillar3-6/…`, `release/r01-money-integrity-candidate`, `treasury/phase-verification` and a detached `bl-wt`; they are outside this programme and untouched.

## B. File-level inventory (generated; exact lists in the manifest, Part A integration and Part B Expo)
| Class | Files |
|---|---|
| Expo working copy IDENTICAL to integration's committed tip (arrives with the merge; must not be committed separately) | 233 |
| Expo working copy DIFFERS from integration's tip | 51 (25 carry: Expo newer on a shared base; 7 KYC documents newer; 2 two-sided: `audit-unit`, `isolation-manifest.json`; 5 stale (RL-3) not to carry: `audit.ts`, `treasury.ts`, `payoutEngine.ts`, `admin.ts`, `auth.ts`; 11 older Expo copies: retain integration; 1 treasury rollback: retain integration, RL-5) |
| Expo-ONLY untracked (absent from integration's tip) | 252 (120 top-level documents, 75 `docs/fraud_aml_proposals` files, 46 proposed migrations, `docs/launch` 3, `00_POST_LAUNCH_DAILY_OS` 4, one script) |
| Integration uncommitted, absent from Expo | 169 (7 modified + 162 untracked) |
| Integration uncommitted, changing a file Expo tracks | 107 |
| `docs/evidence` (uncommitted in Expo) | 3,212 files, about 64 MB: **classified, NOT committed by default** (below) |
**Already committed:** everything in the 16 integration commits and Expo's 6 commits. **Uncommitted anywhere in Git:** all KYC Stage 3-8 code, all Fraud & AML code (W31-W53), Emergency Fund V1 isolation, the four registers and all KYC / Fraud & AML documents.
**Sensitive, generated or uncertain material (names and pattern counts only; no secret value was read or printed):**
- 13 files under `docs/evidence` contain secret-LIKE patterns (JWT-shaped strings, `Bearer` tokens or connection strings). Several are local-test runner scripts and outputs; three are `*.REDACTED` configs. **A person must review them before any of the evidence is committed.**
- Archives: `docs/fraud_aml_proposals/CHiUBA_Phase3_review_2026-12-03.zip` and `…/day19_review_package.zip` (binary, not ignored by `.gitignore`): preserve, do not commit.
- `docs/evidence` by type: 1,390 `.txt`, 595 `.json`, 403 `.sql`, 272 `.md`, 228 `.csv`, 90 `.sh`, 82 `.js`, 35 `.png`, 34 `.err`, 18 `.diff`: run output and probes. **Recommendation:** commit nothing from it until reviewed; the authoritative records are the registers and closure documents, which are carried; the evidence tree is preserved by copy (checksummed) and indexed, not committed wholesale. The 2 Dec preservation set already holds an earlier copy.
- Uncertain ownership: none unaccounted after the classes above (every file belongs to a class).

## C. Checksum and line-ending reconciliation (corrects the W54 hazard statement)
- Verified: the SHA-256 values recorded for K1, K2, K2-down, K3 and K3-down **match the files** (5 of 5; computed on the bytes, which are LF). `core.autocrlf=true` stores LF in Git, so **a commit preserves those checksums**. Windows working copies may show CRLF (`w/crlf` in `git ls-files --eol` on integration); a checksum must therefore be taken on the LF form or from the blob, never from a CRLF working file. `.gitattributes` still makes only the schema baseline and the Day 36-50 evidence `-text`. **Decision for the founder (simple, safe default):** keep autocrlf, compute and record every migration checksum from `git show :path` (blob), and add `supabase/**` to the `-text` list only if you want working copies byte-identical to the stored blobs.
- The W54 statement that a commit "could" break recorded checksums is therefore withdrawn for LF files; it remains true for any file that was hashed in CRLF form (none found in the sample).

## D. Canonical migration inventory (Phase 4): `CHIUBA_MIGRATION_MASTER_REGISTER_W55.tsv`
Generated, 417 distinct file names across both trees, each with directory, Git state, SHA-256 (LF form, first 16 hex) per tree, and a content comparison:
- 250 tracked `supabase/migrations`; 127 other proposed; 18 KYC Stage 3-6 files (K1-K9 and their rollbacks); 22 Fraud & AML files (F1-F11 and rollbacks).
- Present in both trees: 360, of which **359 identical after LF normalisation and 1 different (`20261118110000_treasury_event_model.down.sql`: retain integration, RL-5)**. (The transaction-status-guard header difference sits in the `proposed/` duplicate of a file that is also tracked in `migrations/`; the register lists the tracked file once, so that duplicate is recorded separately: retain Expo's accurate header, RL-6.) One tree only: 57.
- **State claims (none re-verified; no database access):** the 250 tracked files: hosted state UNVERIFIED; K1-K9: documented installed on hosted Chiuba-dev, **not in `supabase/migrations` of either tree, do not reapply**; F1-F11: PROPOSED, UNAPPLIED everywhere. Every `.down.sql` is paired where noted in section 4 of this document.
- Dependency graph, order and preconditions: section 4.4 above (unchanged). F10 (`fg04_record_protection`) and F11 (`emergency_account_freeze`) have no version number: **proposed versions must be assigned in a documented review, after `20261214120000` and in the order F9, revised F10, F11; no file is renamed until you approve the versions.**
- **Safe to promote into Expo's canonical migration history (record only, no database action):** K1-K9 (installed on dev; checksums match records); the 250 tracked files (already tracked). **NOT promoted to `supabase/migrations`, kept in `supabase/proposed` with provenance:** F1-F11 (unapplied). Promotion of anything to `supabase/migrations` means "it is installed"; F-series must stay in `proposed` until applied and verified.

## E. Revised consolidation method for Expo as the destination (Phase 5/6 design; NOT executed)
**Why a method is needed:** Expo's own checkout holds 98 modified and 3,649 untracked files, 68 of which collide with files integration's tip changes (and 219 untracked files are byte-identical to files the tip adds). A merge into that checkout would be refused or would overwrite them. Nothing may be deleted, so the merge is built in a clean worktree.
1. **Gate G0 (founder):** confirm preservation (section F). Nothing below starts before it.
2. **G1:** create a clean worktree of `expo-sdk-57-upgrade` on a temporary local branch `consolidation/expo-w55` (no change to either existing worktree; reversible: remove the new worktree and branch).
3. **G2:** merge integration's committed tip (`integration/release-candidate-1`) into that branch (a merge commit, so both histories are preserved; only 2 overlapping files, reviewed at hunk level; `AddMoneyGroupScreen.tsx` had 0 text conflicts in simulation). Tests and typecheck before the next step.
4. **G3-G12 (one reviewed group at a time, no bulk staging; copy the listed files from their source worktree, stage only them, inspect `git diff --cached`, run the focused tests, commit):**
   - **E1** Expo-only authoritative documents (registers, procedure, KYC documents, Fraud & AML documents; excludes zips and `docs/evidence`).
   - **E2** Expo-only proposed migrations (46 files) into `supabase/proposed` with provenance (K1-K9 stay in `proposed` until the promotion decision).
   - **E3** Expo's newer edits on shared files (25 carry + 7 KYC documents): 4 KYC app files, 4 scripts, 3 Day 58 live tests (UNVERIFIED), documents, the status-guard header.
   - **C1** KYC backend (30 files). **C2** roles, permissions, audit reliability (23). **C3** account security (63). **C4** AML, STR, detection (42). **C5** customer-money integrity and Emergency Fund V1 (63). **C6** application and ops-dashboard (21). **C7** proposed migrations F1-F11 and their tests (32): file lists in Part A of the manifest.
   - **E4** reviewed website commit decision (`6ad0eba` is already on Expo's history; it travels with Expo, and the question becomes only whether any `website/` file conflicts: none, integration changed no `website/` file).
5. **G13 (move the Expo branch):** when every file in Expo's own checkout is either in the consolidated commits (byte-identical) or in a preserved excluded class, move `expo-sdk-57-upgrade` to the consolidated tip. Because that branch is checked out in the main checkout, this needs a separate approval of the exact command sequence (a `reset --mixed` to the new tip, then restoring the five stale and eleven older files from the new tip ONLY after their preserved copies are verified); it is the only step that changes the main checkout's working-tree state.
**Dispositions** (every legitimate item gets exactly one): committed to Expo; preserved but deferred (evidence, zips); blocked by a founder decision (K1-K9 promotion, F10/F11 versions, FG-04 revision, evidence review); blocked by an external dependency; superseded with a reason (five stale files, eleven older copies, the old treasury rollback).

## F. Phase 2: preservation checklist and the gate (the founder does this; the engineer cannot)
Confirm each item in writing (the engineer will not ask for or handle the backup password):
1. Copy the complete folder `C:\Users\DELL\chiuba` (its working tree INCLUDING untracked files, and its `.git`) to media 1 and media 2.
2. Copy the complete folder `C:\Users\DELL\chiuba-integration` (working tree and its worktree git data) to both.
3. Copy `C:\Users\DELL\chiuba-tools` to both (it is not a Git repository; may hold credential-bearing files: copy, do not open or share).
4. Copy the preservation folders (`C:\Users\DELL\chiuba-preservation\…`, `chiuba-backups-staging`) to both.
5. At least one copy is OFF the laptop (and not only on the same drive or an unverified synced folder).
6. Record SHA-256 of each copy; confirm the hashes match the originals.
7. Open at least one copy on ANOTHER device and confirm the files, including `docs/CHIUBA_FOUNDER_DECISIONS_AND_POLICY_REGISTER.md`, are readable.
8. Keep any passphrase apart from the data; the engineer never sees it.
This is source preservation only. It is NOT a database backup (M2) and NOT a restore verification (M3). M1 remains incomplete.

## G. Phase 7 gates (unchanged and not reached)
M1 (your custody, incomplete) → M2 (separate approval: fresh backup confirmed from another device) → M3 (separate approval: restore into a throwaway database, verification set) → an approved disposable-database rehearsal (migration order F8/F1/F5/F6, F7, F2-F4, F9, revised F10, F11; K1-K9 verified present, not reapplied) → a separate explicit approval before ANY hosted application.

---

# W56 STATUS (12 December 2026): STAGE 1 NOT SATISFIED; GIT MUTATIONS REMAIN STOPPED

**Preservation check (read-only; names and dates only):** the newest preservation copies are `chiuba-backups-staging\2026-12-08_phase3-source-preservation-8` and its twin in the personal OneDrive folder `ChiubaBackups` (both 8 December 2026, 17:42-17:43). The machine has ONE drive (C:). **No later copy exists, and none is confirmed off-device or verified from another device.** Exposure: **166 of the integration worktree's 276 uncommitted files and 15 of Expo's uncommitted non-evidence files were modified after that copy** (backend tests 83, backend source 50, proposed migrations 18, app 11, one launch document), i.e. most of the W43-W55 engineering exists only on this one drive. Git commits, GitHub and same-drive copies are not custody. **No Git state was changed.**

## Exact remaining preservation checklist (founder action; confirm each in writing)
1. Close editors and any running test or dev server, so no file changes while copying.
2. Copy `C:\Users\DELL\chiuba` (all files including untracked, and `.git`) to media A and media B. Do not skip `docs\evidence` (3,212 files, about 64 MB): copy it, do not open or share it (13 files contain secret-like text).
3. Copy `C:\Users\DELL\chiuba-integration` (all files including `.git` pointer and `backend`, `src`, `supabase`) to media A and media B. Also copy `C:\Users\DELL\chiuba\.git` (it holds the integration branch data).
4. Copy `C:\Users\DELL\chiuba-tools` and `C:\Users\DELL\chiuba-preservation` and `C:\Users\DELL\chiuba-backups-staging` to media A and media B (may hold credential-bearing files: copy only).
5. Media B (or A) must be OFF this laptop (an external drive kept elsewhere, or a cloud location you control and have checked has finished syncing). A same-drive folder or the OneDrive folder before sync is verified is not enough.
6. For each copy compute SHA-256 of every top-level folder's file list and compare with the originals (the engineer will supply the exact PowerShell command on request; it reads files only).
7. On ANOTHER device, open the copy and read `docs\CHIUBA_FOUNDER_DECISIONS_AND_POLICY_REGISTER.md` and `docs\CHIUBA_PHASE_3_CLOSURE_REGISTER.md`.
8. Keep any passphrase apart from the data. The engineer never asks for it.
9. Tell the engineer in writing: "Source preservation is complete: both worktrees, chiuba-tools, preservation folders, two copies, one off-device, hashes verified, opened on another device."

## Exact commands awaiting approval (nothing run)
**G1 (creates a clean worktree and a temporary branch; changes no existing file or branch):**
`git -C C:\Users\DELL\chiuba worktree add -b consolidation/expo-w55 C:\Users\DELL\chiuba-consolidation expo-sdk-57-upgrade`
Risk: adds a folder, a branch and worktree metadata under `.git`. Reversal: `git worktree remove C:\Users\DELL\chiuba-consolidation` then `git branch -d consolidation/expo-w55` (nothing else touched).
**G2 (merges integration's committed history into the temporary branch only):**
`git -C C:\Users\DELL\chiuba-consolidation merge --no-ff integration/release-candidate-1 -m "Merge integration/release-candidate-1 (KYC Stage 2, R-01 money integrity, OW-58..92) into Expo consolidation"`
Expected: conflicts in only `backend/tests/isolation-manifest.json` and possibly `src/screens/groupsavings/AddMoneyGroupScreen.tsx`, resolved by hand and verified before the merge commit; if tests fail the merge is aborted (`git merge --abort`) before any commit. Risk: confined to the temporary branch.
**Then, per group (E1, E2, E3, C1-C7), each separately approved:** copy only the listed files from the named source into the new worktree, `git add <exact paths>`, show `git diff --cached`, run the listed focused tests and typechecks, then `git commit` only after your approval. **G13** (moving `expo-sdk-57-upgrade`) is a separate approval of its exact commands. **No push.**

## Migration register (Stage 4): `CHIUBA_MIGRATION_MASTER_REGISTER_W56.tsv` (417 files)
Adds provenance (first-commit hash and date per tree, or "uncommitted"), rollback pairing, related tests, dependencies and a proposed Expo disposition. Findings: (1) **K1-K8 have NO migration test in either tree's test suites** (only K9 `kyc_provider_interactions` is referenced, by `kyc-stage7-8-integrated`); their checks exist only as scratch evidence documents outside the tests, so the rehearsal must add or run equivalent checks. (2) Every F1-F11 file has a rollback and at least one test; F11 `emergency_account_freeze` is tested only through route tests (`wave8-freeze-routes`, `release-hard-stops`), no migration test; F10 `fg04` and F11 have no version number. (3) Four proposed files have no rollback: `20261126130000_frozen_debit_role_seed.sql` (a seed, deferred decision D7) and three read-only verification scripts (`counter_drift_report`, `stage1_protection_verification`, `stage2_snapshot_verification`; not migrations). (4) Dispositions: K1-K9 carry to `supabase/proposed` (never reapplied; promotion only on approval); F1-F11 carry to `supabase/proposed` and are not promoted; the 250 tracked files arrive with the merge; the one differing file retains integration's version.

## Stage 7 (prepared, NOT started: consolidation is not certified)
"Final Application Integration and End-to-End Verification" scope as directed: integrate the consolidated frontend and backend; produce a bundled app; verify journeys in an emulator (authentication, PINs, balances, transfers, bills, group savings, notifications and support to the extent available); list exactly what needs a physical device or a live provider; produce an evidence-based launch-readiness report. Emulator results will not be presented as physical-device or live-provider proof. It begins only after Stage 6 certification.

---

# W57 EXECUTION RECORD (12 December 2026): independent verification; Git consolidation still gated

**No Git mutation was made** (verified at the end: 15 branches, 11 worktrees, 0 stashes, 0 staged, Expo HEAD `8447394`, integration HEAD `ebb2a78`, modified 98 / 114 unchanged). No database, provider, backup, restore, migration or production action; the backup password was not accessed.

## 1. Source preservation (Stage 2 of the directive)
- **Physical media check (read-only):** the laptop has ONE volume, `C:` (57.6 GB, 8.1 GB free; one internal SSD). **No second or external destination is available**, so no independent copy could be made or verified. Nothing was claimed as preserved.
- **Pre-copy evidence prepared (new folder only; nothing copied or moved):** `C:\Users\DELL\chiuba-preservation\2026-12-12_w57_source_manifest\` holds SHA-256 manifests of both working trees (Expo: 6,453 files, 112.9 MB; integration: 2,667 files, 42.3 MB; `.git`, `node_modules` and build output excluded) and `SUMMARY.txt`. Sizes only (contents NOT read): `chiuba-tools` 37,537 files / 2,237 MB; `chiuba-preservation` 5,217 files / 138 MB; `chiuba-backups-staging` 183 files / 446 MB; `chiuba\.git` 475 files / 15.8 MB. **A medium of at least 4 GB (8 GB comfortable) is needed per copy.** `docs\evidence` was hashed as part of the Expo tree without being opened or printed.
- **Exact copy commands (run by the founder when two media are attached; they only read the sources):**
  `robocopy C:\Users\DELL\chiuba X:\chiuba-2026-12-12 /E /COPY:DAT /DCOPY:DAT /R:1 /W:1 /XD node_modules .expo dist build /LOG:X:\copy-chiuba.log` (and `.git` is inside it); the same for `chiuba-integration`, `chiuba-tools`, `chiuba-preservation`, `chiuba-backups-staging`, once per medium (X: and Y:).
  Verify with the manifests: `Get-ChildItem -Recurse -File X:\chiuba-2026-12-12 | Get-FileHash -Algorithm SHA256` compared with `chiuba-worktree_no-git_no-node_modules.sha256`. Then open the register on another device. Only then is it "independently preserved".
- **Exposure unchanged:** 166 of 276 uncommitted integration files and 15 Expo files post-date the newest copy (8 Dec 17:43, same drive and the personal OneDrive folder).

## 2. Consolidation preparation re-verified
- **Ancestry and status:** Expo 6 commits ahead (five RL-2 commits plus `6ad0eba`), integration 16 ahead, merge base `396f25e`; staged 0 in both.
- **Inventory re-run today vs W56:** Expo working copy identical to integration's tip 233 (unchanged); differing 51 (unchanged); Expo-only untracked 253 (W56: 252; the one new file is the W56 migration register); integration uncommitted absent from Expo 169 (7 + 162); integration changes to Expo-tracked files 107; evidence 3,212. **No file missing, no unexplained change.**
- **The two committed overlaps, TIP versus TIP (not the earlier working-copy simulation):** `isolation-manifest.json` and `AddMoneyGroupScreen.tsx`: **0 conflict hunks each**. Expo's side adds one manifest line (`member-cycle-status`), integration adds 81 and removes 2; both survive a three-way merge. This still does not prove the final tree: the final merged `isolation-manifest.json` must register every test file, and the guard test must pass after the merge.
- **Decisions preserved:** integration's treasury rollback retained; Expo's accurate status-guard header retained; the website commit travels with Expo's history.

## 3. Migration register verification (`CHIUBA_MIGRATION_MASTER_REGISTER_W56.tsv`, 417 rows)
- **Checksums:** K1, K2, K2-down, K3 and K3-down match the recorded SHA-256 values (computed on the file bytes; LF). Git's index holds LF for 306 of Expo's 310 tracked supabase files and 394 of integration's 398; Windows working copies show CRLF on integration (`w/crlf`: 385). Therefore take checksums from blobs or the LF form.
- **Findings:** (a) three F files contain a single lone carriage-return byte (`20261210100000…down`, `20261212110000…down`, `20261212110000…`); they must be inspected before commit (a lone CR makes Git treat the file as mixed; their md5-based body checks already strip `\r`). (b) Four proposed files have no rollback (a deferred seed and three read-only report scripts: not migrations). (c) F10 `fg04` and F11 `emergency_account_freeze` still unversioned (awaiting founder approval). (d) **K1-K8 tests:** none existed. **Added now** `backend/tests/security/kyc-stage3-migrations-k1-k4-k7-k8.isolated.test.ts` (14 tests, in-memory engine, synthetic scaffold, 15 s): K1 (prerequisite refusals, no hard deletes or truncates on five identity tables, append-only audit tables, forward-only verified flags, document and consent rules, backend-role privileges, idempotent re-apply, rollback loses no row), K4 (needs K1, idempotency key, append-only fallback table, privileges, rollback refuses while unreplayed evidence exists), K7, K8 (idempotent seeds, never overwrite, rollbacks keep used rules). **Still without a repository migration test: K2 and K3 (they replace `apply_kyc_decision`: need the Stage 2 function and tables as a scaffold), K5 (identity hash versioning: 141 lines, triggers and a dual-claim function), K6 (verification quality: 114 lines).** Their specification: apply on a scaffold of the Stage 2 objects, assert the replaced function bodies, the refusal when prerequisites are missing, idempotence, and the rollback restoring the previous body.
- **Dispositions unchanged:** K1-K9 carried to `supabase/proposed`, never reapplied; F1-F11 carried, not promoted; tracked files arrive with the merge.

## 4. Engineering verification (isolated tests only; exact commands run from `C:\Users\DELL\chiuba-integration\backend`)
| Batch | Command (filters of `npx vitest run`) | Result | Class |
|---|---|---|---|
| K1/K4/K7/K8 migrations | `tests/security/kyc-stage3-migrations-k1-k4-k7-k8.isolated.test.ts` | 1 file, **14 passed** | in-memory engine |
| B1 KYC Stages 2-8 | `tests/auth/kyc- tests/auth/consent tests/auth/stage4 tests/auth/onboarding tests/auth/liveness tests/auth/account-deletion tests/security/identity-hash tests/security/sensitive-document tests/security/retention-erasure tests/security/change-email-verified` | 18 files, **489 passed, 3 todo** | simulated |
| B2 Authentication, PIN, device, recovery | `tests/auth/pin- … tests/security/customer-route-guard` (24 filters) | 37 files, **744 passed, 2 expected fail, 4 todo** (361 s) | simulated |
| B3 Fraud, AML, STR, sanctions, restrictions, roles | `tests/security/aml- … tests/security/fg22` (22 filters) | 39 files, **645 passed** (319 s) | simulated |
| **B4 Transactions, ledger, money limits** | `tests/transactions/ tests/security/fg30 … tests/reconciliation/` (19 filters) | **NOT COMPLETED: killed by the system because memory was critically low**; not restarted (instructed not to without a request) | BLOCKED |
| B5 Group savings and Emergency Fund V1 | `tests/groupSavings/ tests/evidence/ tests/security/migration-confirmation` | NOT RUN | not run |
| B6 Admin, audit, scheduler, notifications, reliability | `tests/audit/ tests/security/audit- … tests/support/` | NOT RUN | not run |
| B7 Intelligence, decisions, monitoring, remaining | `tests/intelligence/ tests/decisionSnapshots/ …` | NOT RUN | not run |
| B8/B9 backend and app typechecks | `npx tsc --noEmit -p .` (backend), `npx tsc --noEmit` (app) | NOT RUN this window (last clean: backend W53, app W40) | not run |
**No genuine defect was found.** Orphaned processes left by the killed B4 run (three Node processes, one holding 1.2 GB) were identified by command line and parent chain as mine and stopped; free memory rose from 755 MB to 1,551 MB. An attempt to run a driver script for all batches was refused by the permission classifier; the batches were then run as individual visible commands (no workaround of the intent).
**To finish verification (founder or engineer with memory available; one batch at a time, nothing else running):** re-run B4 in two halves (`tests/transactions/` alone; then the `tests/security/fg30 … tests/reconciliation/` filters), then B5, B6, B7, then both typechecks.

## 5. Database rehearsal readiness (prepared; NOT executed; needs M1, M2, M3 and separate approvals)
Order: F8 `responsibility_assignments`, F1 `aml_case_evidence`, F5 `sanctions_match_unique`, F6 `aml_case_auto_unique`; F7 `recovery_rejection_per_phone`; F2 `daily_outflow_reservation`, F3 `new_device_cap_trailing_window`, F4 `confirmed_outflow_evidence_guard` together; F9 `str_submission_reference`, then the approved FG-04 revision; F11 `emergency_account_freeze` (needs a version and an alert recipient); verify K1-K9 present, never reapplied; reconcile the rest.
**Validation checks to run on the disposable database after each step (queries, read-only):** objects: `to_regclass`/`to_regprocedure` for every table and function named in the register; triggers: `pg_trigger` names and `tgenabled`; indexes: `pg_indexes` with `indisunique`, partial predicates and the `COMMENT` markers (`fg30:v1`, `fg41:v1`, `fg30e:v1`, `fg12d:v1`, `g4:v1`, `ra:v1`, `aml1:v1`, `strref:v1`, `fg04:v1`); constraints: `pg_constraint` (the `responsibility_assignments` CHECK list includes `str_filing_approval`); policies and grants: `pg_policies`, `has_table_privilege`, `has_column_privilege` for the backend role; function bodies: the md5 of `prosrc` against the recorded values (F7); data integrity: row counts per touched table before and after (unchanged), no row rewritten; application compatibility: the same isolated tests re-pointed at the engine plus the route tests; rollback: apply each DOWN file in reverse order on a copy and confirm the marker and definition checks refuse an altered object and that no data row is lost; two-session concurrency for F5, F6, F2-F4. Each step records the exact command, the result and the checksum of the file used.

## 6. Final application integration and end-to-end verification: transition package (NOT started)
1. **Integration sequence:** certify consolidation (all dispositions, commits, tests, typechecks, migration register); install dependencies in the consolidated worktree; run both typechecks; start the backend against the mock providers in development mode only (no real provider key, no production switch).
2. **Installable build plan:** `eas.json` has profiles `development`, `development-device` and `developer-edition`; the app is Expo SDK 58 / React Native 0.88. An Android development build for the emulator needs the Android SDK and an emulator image (today: no `adb`, no Java, no `ANDROID_HOME`: see `CHIUBA_ANDROID_PLATFORM_TOOLS_INSTALL_INSTRUCTIONS.md`); an iOS build needs a Mac or EAS. These installs are separate approvals. Real biometrics and push cannot be shown in an emulator or Expo Go.
3. **Emulator journeys:** sign-up and sign-in with the mock OTP; Login PIN and Transaction PIN creation, change, wrong-PIN lockout; wallet balance and history; internal transfer; airtime, data and bill payment against the mock provider; group create, invite, contribute, payout view; notification list and support ticket creation (inbox and ticket screens, not push delivery).
4. **Physical-device only:** Face ID / fingerprint prompts and re-enrolment, push notifications and cold-start unlock, real SMS/OTP, camera and liveness, device replacement, background/foreground lock, contacts picker permissions.
5. **Live-provider dependencies:** VFD (accounts, payments, KYC, webhooks, reconciliation), sanctions provider, SMS/email providers, and the counsel answers (CQ-01 to 40) for published wording.
6. **Evidence for certification:** the 21-scenario matrix with demonstrations; emulator test records (screens, logs); device test records (CHiUBA_REAL_DEVICE_TESTING.md rows); disposable-database rehearsal records; provider test records. Emulator evidence is labelled as such and is never presented as device or live-provider proof.

---

# W58 EXECUTION RECORD (12 December 2026): remaining local verification

**No Git mutation (verified at the end). No database, backup, provider or production action; backup password not accessed. Nothing is operational evidence: every result is SIMULATED or LOCAL IN-MEMORY ENGINE.** All commands run from `C:\Users\DELL\chiuba-integration\backend` as `npx vitest run <filters> --maxWorkers=1` with `NODE_OPTIONS=--max-old-space-size=450` unless noted. Memory: free physical memory was 537-1,650 MB of 3,917 MB; Edge and Claude Code (unrelated) held the rest and were not touched. The three earlier W57 test processes were confirmed gone before starting.

| Batch | Filters / file | Result | Free MB after |
|---|---|---|---|
| K2, K3, K5, K6 migration tests (NEW) | `tests/security/kyc-stage3-migrations-k2-k3-k5-k6.isolated.test.ts` | 1 file, **16 passed** | 771 |
| B4a ledger, idempotency, group-savings-core, funds | `tests/transactions/ledger idempotency group-savings funds` | 6 files: **23 failed** (all in `group-savings-core.test.ts`) → fixed (below) → rerun `tests/transactions/group-savings-core`: **42 passed** | 1,438 |
| B4b whole directory | `tests/transactions/` | 25 files, **514 passed, 6 expected fail** | 1,082 |
| B4c money limits | `tests/security/fg30 fg41 fg07 fg25 confirmed-outflow daily-limit held-withdrawal scheduled-airtime strict-idempotency first-debit suspense deposit-route fee-like ow58 transaction-origin` | 20 files, **353 passed, 1 todo** | 1,193 |
| B4d | `tests/treasury/ tests/recovery/ tests/reconciliation/` | 13 files, **197 passed** | 1,182 |
| B5a group savings | `tests/groupSavings/` | 31 files, **550 passed** | 1,206 |
| B5b evidence (in-memory engine, slow) | an all-in-one run was KILLED by the system for low memory (not restarted as one command); re-run file by file: derivation-protection 24, ef-abort-conditions 10, contribution-claim-failure-paths 8, ef-and-schedule-evidence 16, member-default-state 6, obligation-evidence-protection 29, obligation-evidence 43 | 7 files, **136 passed** | 1,332-1,562 |
| B5c | `tests/security/migration-confirmation` | 1 file, **10 passed** | 1,413 |
| B6a | `tests/audit/ tests/security/audit- admin- staff founder operating wildcard forwarded` | 22 files, **510 passed** | 1,273 |
| B6b | `tests/dashboard/ tests/reliability/` | 21 files: 300 passed, **1 failed** (`floating-check`) → diagnosed and fixed (below) | 1,225 |
| B6c | `tests/notification/ launch/ guard/ devEdition/ middleware/ support/` | 17 files, **207 passed** | 1,118 |
| B7a intelligence | `tests/intelligence/` | 47 files, **602 passed** | 1,582 |
| B7b | `tests/decisionSnapshots/ monitoring/ ai/` | 12 files: 221 passed, **5 failed** (`payout-link`) → fixed (below) → rerun: **5 passed** | 1,600 |
| B7c | `tests/utilities/ migration/ security/api-role backend-operations test-db test-origin ow` | 12 files, **276 passed** | 1,632 |
| Remainder not matched by any filter | 15 registered files (r1/r2 session reads, device-key, authorised-routes, function-execute, image-prep, resume-onboarding, device-replacement-biometric, financial-integrity-boundary, platform-suspense, frozen-closed todo, r01-*) | 14 passed, 1 skipped (todo file); **244 passed, 29 todo** | 1,475 |
| Detector and floating-promise re-check after the fix | `tests/reliability/floating-check detection-reliability detector-read-failures critical-case str-generation-failure aml-case-duplicate` (heap 1,000 MB) | 7 files, **78 passed** | n/a |
| Backend typecheck | `npx tsc --noEmit -p .` (heap 1,200 MB) | exit 0, **0 errors** | 1,634 |
| App typecheck, whole tree | `npx tsc --noEmit` (heap 1,200 MB, then 1,800 MB) | **exit 134 TWICE: the compiler ran out of memory (the app tsconfig includes `**/*.ts` and `**/*.tsx`, i.e. backend and tests as well). NOT a pass and NOT an error count.** | n/a |
| App typecheck, app source | temporary config outside the repository (`src/**`, `App.tsx`, `skipLibCheck`) | exit 0, **0 errors** | n/a |
**Not completed (system stopped them for critically low memory; not restarted, per the notice):** the four slow in-memory-engine migration tests `fg04-record-protection-migration`, `daily-outflow-reservation-migration`, `proposed-migrations-combined`, `responsibility-assignments-migration` (the worker held about 880 MB). Their LAST recorded passes: the first, third and the str-submission file passed in W49 (62 tests across three files) and `responsibility-assignments-migration` passed in W52 (8); `daily-outflow-reservation-migration` was last run in W44-W46; none was re-run today, so **they are not counted as verified in W58.** The three orphaned processes of that killed run (the npx wrapper, the Vitest process and a worker) were identified by command line and parentage as mine and stopped; memory returned to 1,648 MB.

**Genuine defects found and fixed (all test or source-hygiene; no behavioural defect in product code):**
1. `tests/transactions/group-savings-core.test.ts` (23 failures): the file tests Emergency Fund behaviour (3% skim, cover, debt) and was missed when the Emergency Fund was made OFF by default (W40). Fixed by setting `EMERGENCY_FUND_ENABLED` in the test (as the sibling tests do). 42 pass.
2. `tests/decisionSnapshots/payout-link.isolated.test.ts` (5 failures): same cause, same fix. 5 pass.
3. `backend/src/lib/fraud.ts` (3 sites, introduced by me in W44-W45): `void recordDetectorFailure(...)` violated the repository's floating-promise guard (`scripts/check-floating-promises.js`, a CI regression guard); replaced with explicit `.catch(...)` handlers. The guard now reports "OK: no floating promises"; `floating-check` passes. (Run first with a 450 MB heap the guard crashed with exit 134: a test-run artefact of my memory cap, not a defect; rerun with 1,000 MB gave the real finding.)
4. A documentation/register error: the four KYC Stage 2 migrations (`20261118100000_kyc_atomic_decision`, `20261118100500_kyc_direct_write_lock`, `20261202100000_identity_event_once`, `20261202110000_claim_identity_same_user_race`) are in `supabase/proposed` ONLY (not in `supabase/migrations`, as W54 text said). The W56 register rows were corrected (category "KYC Stage 2 (S2-1..S2-4)": documented installed on Chiuba-dev, hosted state unverified). So the set of "installed according to records but absent from `supabase/migrations`" is at least **13 files (S2-1..S2-4 and K1-K9)**, plus any other proposed file the KYC and money-integrity records say was installed (19 of 43 proposed versions in integration also exist in `migrations`; the rest need the same classification before any promotion).

**New migration tests (K2, K3, K5, K6; in-memory engine, synthetic scaffold, no database):** K2: Tier 2/3 approval refused, Tier 1 applied to both copies with one action row, same-key replay, input rules, one-time verification, `resolve_identity_conflict` outcomes, privileges, rollback restores Tier 2; K3: held customers cannot be approved or verified (either copy), rejection still allowed, rollback removes the guard; K5: prerequisite refusal, version columns default 1 and rewrite nothing, profile hash guard, `record_identity_evidence`, `claim_identity_dual` upgrade path with audit, replaced `delete_user_account`, rollback; K6: prerequisites, append-only evidence table, tier-evidence guard, verified-identity guard, `correct_verified_identity` (self-correction refused, idempotent replay, key reuse refused, append-only corrections), rollback refuses once evidence exists. **K1-K8 now all have repository tests (K1, K4, K7, K8 from W57: 14; K2, K3, K5, K6: 16); K9 was already covered.** Limits: a stub stands in for the Stage 2 prerequisites, not the real installed schema.

## The three files with a lone carriage return (exact findings; nothing changed)
| File | Byte / line | Context | Finding |
|---|---|---|---|
| `20261210100000_new_device_cap_trailing_window.down.sql` | byte 2325, line 21 | `md5(replace(p.prosrc, E'<CR>', ''))` | a literal CR byte (0x0D) sits inside the string E'...' where the escape `E'\r'` was intended |
| `20261212110000_recovery_rejection_per_phone.down.sql` | byte 874, line 11 | same expression | same |
| `20261212110000_recovery_rejection_per_phone.sql` | byte 1812, line 13 | same expression | same |
Each file has exactly one CR, no CRLF pairs, otherwise LF. **Semantics proved equal in the in-memory engine:** `E'<CR>' = E'\r'` is true, length 1, and `replace('x<CR>y', …)` gives `xy` for both forms: so the migrations behave identically as written. **Risk:** an editor, mail, a diff tool or a line-ending conversion can drop or alter a lone CR, which would turn `replace(prosrc, '', '')` into a no-op and make the md5 body check compare an un-normalised body. The other FG files use the escape form (`fg04` for example). **Safe correction proposal (NOT applied; needs your approval because it changes migration bytes and their checksums):** replace each single 0x0D byte with the two characters `\` `r` (+1 byte per file, the SQL value unchanged); then re-run `new-device-cap-trailing-window`, `g4-rejection-per-phone-migration` and `g4-competing-recovery-requests`; record the new checksums in the register. Alternative: leave the bytes and add a checksum guard so the lone CR cannot be lost silently. Recommended: the escape correction before the first commit of these files.

## Remaining test gaps
1. The four slow migration tests above (memory; run each alone on a machine with at least 2 GB free, or after M3 on the disposable database).
2. Whole-tree app typecheck (memory); the app-source typecheck passes.
3. Tests that need a database, hosted state, a provider or a device remain unrun by design (live tests are not in the isolated manifest).
4. K2/K3/K5/K6 tests use stubs for the Stage 2 prerequisites.
5. `ops-dashboard` was not typechecked or tested.
**Genuine failures remaining: none.** The next executable action: (a) approve or decline the three-byte correction; (b) run the four slow migration tests alone with at least 2 GB free; (c) the preservation copy (two media) and G1/G2 approvals from W56, which remain the real gate.

---

# W59 EXECUTION RECORD (12 December 2026): approved correction, remaining verification, reconciliation

**No Git mutation was made (verified at the end: Expo 15 branches, 11 worktrees, 0 stashes, 0 staged, HEAD `8447394`, 98 modified; integration HEAD `ebb2a78`, 0 staged, 115 modified, 164 untracked FILES).** No database, backup, provider or production action; the backup password was never accessed or inspected. Every result below is SIMULATED or LOCAL IN-MEMORY ENGINE or a TYPECHECK: **none is hosted-, provider-, physical-device- or operationally verified.**

## 1. Approved three-byte SQL correction (founder approval for ONLY these three files)
Method: a script that REFUSED to write unless each file had exactly one CR byte at the expected offset, in the context `E'<CR>'`, no CRLF pair, then replaced that one byte with the two characters `\` `r`, and checked that every other byte was identical.
| File (`supabase/proposed`, integration worktree) | Byte offset / line | Before | After | Bytes | SHA-256 before | SHA-256 after |
|---|---|---|---|---|---|---|
| `20261210100000_new_device_cap_trailing_window.down.sql` | 2325 / 21 | `E'<0x0D>'` | `E'\r'` | 5626 → 5627 | `427e7829f50e3ce5…1202` | `77cd0de382da13e3…e219` |
| `20261212110000_recovery_rejection_per_phone.down.sql` | 874 / 11 | same | same | 3340 → 3341 | `2f8ea9418e83aa97…1526` | `d3294500e7b0ba42…de1a` |
| `20261212110000_recovery_rejection_per_phone.sql` | 1812 / 13 | same | same | 4323 → 4324 | `9bd0db69257b9bf9…bbe8` | `b9ee33967a8c1ad9…d097` |
Full 64-hex before and after values are in `chiuba-preservation\2026-12-12_w57_source_manifest\W59_three_byte_correction.json`. Each file now has 0 CR bytes. SQL equivalence: `E'<CR>' = E'\r'` is true in the in-memory engine (W58 check); the md5 body checks that use `replace(p.prosrc, E'\r', '')` are unchanged in meaning. No other byte of these files, and no other file, was touched. **Focused tests after the change:** `g4-competing-recovery-requests` 10 passed + 2 todo; `fg41-app-database-parity` 15; `new-device-cap-bypass-closure` 20; `new-device-transfer-restriction` 22; `g4-rejection-per-phone-migration` 11 (in-memory engine); `new-device-cap-trailing-window` 21 (in-memory engine). The approval does not authorise executing these migrations: they remain unapplied.

## 2. Verification closed in W59 (new batches only; W57/W58 evidence is reused, not rerun)
| Item | Result |
|---|---|
| FG-04 record protection (in-memory engine) | `fg04-record-protection-migration` 45 passed |
| Daily outflow reservation (in-memory engine) | `daily-outflow-reservation-migration` 65 passed |
| Responsibility assignments (in-memory engine) | 8 passed |
| Combined proposed migrations | 8 passed |
| Registered tests not matched by any earlier filter | none remain (all 338 manifest files now covered: the last 19 ran in W58-W59) |
| **App typecheck, root-level** (`index.ts`, `App.tsx`, `src/**`, `scripts/**`; backend, ops-dashboard, website, docs, supabase and assets excluded through a temporary configuration kept OUTSIDE the repository; `skipLibCheck`) | **exit 0, 0 errors, no out-of-memory.** This is the memory-safe strategy requested. |
| App typecheck, the literal whole-tree `tsconfig.json` (it includes `**/*.ts` and `**/*.tsx`, i.e. backend and tests) | **NOT passed: out of memory (exit 134) at 1.2 GB and 1.8 GB. It is not reported as a pass.** The root-level run above is the valid app evidence. |
| ops-dashboard typecheck | **exit 0, 0 errors**, with the dashboard's own strict `tsconfig.app.json`, run on a scratch COPY of the integration `ops-dashboard/src` against the main checkout's installed packages through a scratch junction (the integration tree has no `node_modules`; the junction was removed afterwards and the packages were verified intact). |
| ops-dashboard tests | **none exist** (no `*.test.*`); `ops-dashboard/e2e` holds browser/live scripts that need a running backend and a database: NOT RUN (blocked: operational) |
| Backend typecheck | unchanged since W58 (0 errors); not re-run |
Memory was inspected before each batch (free 1,600-2,000 MB at the start of every slow run; a 1,300 MB floor was applied automatically). No test was killed this window; no unrelated process was touched.

## 3. Migration reconciliation matrix (updated IN PLACE: `CHIUBA_MIGRATION_MASTER_REGISTER_W56.tsv`, 417 rows, regenerated with checksums after the correction)
Columns now: file, kind, category, Expo and integration location, Git state, SHA-256 (LF form) per tree, content equality, **historical installation claim, verified hosted status, provenance, rollback pairing, tests, dependencies, proposed execution order, approval requirements, disposition.**
- Categories: 250 tracked migrations; **119** other proposed; **8** KYC Stage 2 files (S2-1..S2-4 and rollbacks); **18** KYC Stage 3-6 (K1-K9); **22** Fraud & AML (F1-F11).
- **Verified hosted status for every row: NONE.** No authorised hosted evidence exists and none was sought. Local presence does not prove hosted installation and local absence does not prove hosted absence.
- **At least 13 files recorded as installed on hosted Chiuba-dev are absent from `supabase/migrations`: S2-1..S2-4 and K1-K9.** They stay in `supabase/proposed`; none was promoted; none is to be reapplied. Promotion to `supabase/migrations` is a founder decision and a record-keeping move only.
- One content difference between trees: `20261118110000_treasury_event_model.down.sql`, retain integration (RL-5). The status-guard header difference sits in a superseded `proposed/` duplicate of a tracked file: retain Expo's accurate header (RL-6).
- **Test coverage:** K1-K9 all covered (K1/K4/K7/K8: 14 tests; K2/K3/K5/K6: 16; K9 by the Stage 7/8 test); F1-F11 each covered by at least one test (F11 `emergency_account_freeze` only through route tests, no migration test). **GAP: S2-1..S2-4 have NO repository test** (`kyc_atomic_decision`, `kyc_direct_write_lock`, `identity_event_once`, `claim_identity_same_user_race`); specification: apply on a synthetic scaffold, assert the base `apply_kyc_decision` behaviour K2 replaces, the direct-write lock grants and revokes, the one-event uniqueness and the claim race guard, plus rollbacks. Four proposed files have no rollback (a deferred seed and three read-only report scripts, not migrations).
- **Order (never filename order):** P0 tracked base → P1 S2-1 → S2-2/S2-3/S2-4 → P2 K1 → K2 → K3, K4, K5 (after K1), K6 (after K1 and K5), K7 → K8, K9 [P1 and P2 are VERIFY-PRESENT steps, never applied] → R1 F8, F1, F5, F6 (any order) → R2 F7 → R3 F2, F3, F4 together → R4 F9 → R5 FG-04 revised (needs a version number) → R6 F11 (last; needs a version number).
- **Approvals:** F-series: M1, M2, M3, a separate rehearsal approval and a separate hosted-application approval; F10 and F11 also need the founder's approval of their version numbers; K and S2: none to apply (never reapply), a founder decision to promote the files.
- **Read-only reconciliation procedure (NOT executed; needs M1-M3 and separate approval):** (1) read-only query of the hosted migration-history table to list recorded versions and compare with this register; (2) read-only catalogue checks of the objects each K/S2 file creates (`to_regclass`, `to_regprocedure`, `pg_trigger`, `pg_indexes`, the `COMMENT` markers), without writing; (3) record a result per row in the "verified hosted status" column with the checksum of the file compared. **Eventual execution proposal:** the F-series sequence above on a restored disposable database first (M3), the validation queries from the W57 record after each step, rollback rehearsal in reverse order, then a separate approval before any hosted step.

## 4. Sensitive evidence (names only; contents not opened or printed)
The 13 files under `docs/evidence/money_movement_closure/ow60_followup_2026-11-17/` containing secret-like text: `day19_review_package/source/backend_tests_audit_audit-evidence.live.test.ts.diff`; `day34_final_stage2_live_verification/postgrest_d34.conf.REDACTED` and `run_live_d34.sh`; `day35_stage3_identity_investigation/postgrest_d35.conf.REDACTED`; `day36_stage3_2a_local_identity_pilot/postgrest_d36.conf.REDACTED` and `run_live_d36.sh`; `day48_local_e2e_verification/day48_live_e2e.sh`, `postgrest_config_REDACTED.txt` and `runner_output.txt`; `day53_apply_day36_pilot/hosted_postgrest_negative_probes.mjs`; `day58_founder_authority_finalisation/run_live_backend.sh` and `run_live_backend_day34_clean_world.sh`; `OW90_RELEASE_AND_HOSTED_PREP_REPORT.md`. **They stay uncommitted and preserved by copy.** Review plan (founder, or a person you nominate, without sharing contents): for each file, decide "contains a real credential" or "synthetic/local test value"; rotate any real one through the normal process; only then decide whether a redacted copy may be committed. ZIP archives (`docs/fraud_aml_proposals/CHiUBA_Phase3_review_2026-12-03.zip`, `…/day19_review_package.zip`) are preserved and excluded from commits. `chiuba-tools` stays outside Git.

## 5. Consolidation state and commit groups (refreshed counts: integration worktree 279 uncommitted files = 115 modified + 164 untracked)
G1 KYC backend 30; G2 application and ops-dashboard 21; G3 AML/STR/detection 42; G3m customer-money and Emergency Fund V1 64; G4 account security 63; G5 roles, permissions, audit 23; **G6 proposed migrations and migration tests 34** (now includes the two KYC migration test files); G7 documentation 2; main-side Part B unchanged (see manifest). **Awaiting approval, none executed:** (a) written confirmation of two verified preservation copies, one off-device; (b) G1 (create `C:\Users\DELL\chiuba-consolidation` on `consolidation/expo-w55`) and G2 (merge `integration/release-candidate-1` into that branch) with the exact commands in the W56 record; (c) each commit group (E1-E3, C1-C7) with its staged diff and tests; (d) the exact commands to move `expo-sdk-57-upgrade`; (e) any push. The two pending approvals specific to the migration files: F10/F11 version numbers, promotion of S2/K files. **The consolidation is NOT certified; the transition to application integration therefore has NOT started** (it is prepared in the W57 record, section 6).

## 6. Defects fixed in W59
None new in product code. The three one-byte SQL corrections above are the only source change. Genuine failures in this window: **none.**

---

# W60 RECORD (12 December 2026): cloud preservation, commit gate, migration execution sequence, application-integration package

No Git, database, hosted, provider, secret or backup-password action was taken in W60.

## 1. Cloud preservation: PREPARED, NOT COMPLETE (blocked on the founder's passphrase and a second destination)
Inspected (read-only): the only sync client is **OneDrive** (running; folder `C:\Users\DELL\OneDrive`, currently 66 MB / 28 files, of which `ChiubaBackups` 65 MB). The registry reports quota values of 0, so **free cloud capacity could not be confirmed** and a synced folder is NOT treated as a verified cloud backup. Local free disk 8.2 GB of 57.6 GB. No second cloud client is installed (no Google Drive desktop, Dropbox, iCloud, Box, Mega, pCloud). Sizes (bytes only, contents not read): `chiuba-tools` about 2.25 GB (rehearsal clusters 1.0 GB, PostgreSQL programs 0.85 GB, backups 0.2 GB, PostgREST 63 MB, the rest small).
Prepared two founder-run scripts in `chiuba-preservation\2026-12-12_w57_source_manifest\`:
- `FOUNDER_RUN_encrypted_source_copy.sh`: streams `chiuba` (with `.git`, so the integration branch and all worktree data), `chiuba-integration`, `chiuba-preservation` + `chiuba-backups-staging`, and `chiuba-tools` (without the reinstallable PostgreSQL/PostgREST programs and without the `rehearsal-data-*` database clusters, which hold development-data copies) through `tar` into GnuPG AES-256. **Plaintext never touches the disk or the cloud folder.** GnuPG asks the founder for a NEW passphrase in a Windows dialog; the engineer never sees it, and it is not the database backup password. It then copies the encrypted files to a second, different destination (`DEST2`, which the founder must supply: a second cloud account's folder or an external drive) and compares hashes.
- `FOUNDER_RUN_verify_encrypted_copy.sh`: checks both destinations' file hashes, decrypts each archive to a stream and compares with the recorded tar-stream SHA-256, and lists key files inside. **Independent access from another device remains a human step** (copy one encrypted folder to another device, decrypt a small part, open the decision register).
Both scripts passed a syntax parse only; neither was run. **Status: NOT COMPLETE.** The 13 secret-like evidence files and ZIPs are inside the encrypted archives only (never uploaded unencrypted). The two founder-side things needed: choose and supply `DEST2`, and run the two scripts.

## 2. Commit gate
The founder's instruction makes commits conditional on "source preservation is verified". It is not. **No commit group, merge or branch move was executed.** The groups, exact file lists (`CHIUBA_CONSOLIDATION_MANIFEST_W54.txt`), and per-group commit sequence are ready; each commit will follow: confirm exact files, inspect the staged diff, scan staged content for credentials, run the group's focused tests, commit with a meaningful message, verify the commit and tree. No push.

## 3. Supabase migration execution sequence (PREPARED, NOT EXECUTED; source: the 417-row register)
Hard rules: never reapply anything recorded as installed (S2-1..S2-4, K1-K9); one file per step; no `db push`; history repair only after the step's object checks pass; a failed or partial step gets no history row; every step has a verified restore point first. Hosted access needs M1, M2, M3 and a separate approval.
**Stage H0, read-only reconciliation (hosted, needs approval):** `supabase migration list --linked` → compare versions with the register; read-only catalogue queries for each K/S2 object marker (`to_regprocedure`, `pg_trigger`, `pg_indexes`, `COMMENT` markers); record per-row result in the register's "verified hosted status" column. Output decides whether any K/S2 file is genuinely missing; if one is, STOP and report, do not apply.
**Stage D, disposable rehearsal first (M3):** restore the encrypted backup to a disposable database; apply R1..R6 below in order with verification after each; run each rollback in reverse; destroy the disposable database only with explicit approval.
**Stage H1, hosted application (separate approval per step):** for each step: (a) `sha256` of the file equals the register value; (b) restore point confirmed; (c) `supabase db query --linked -f <file>`; (d) the step's marker/object verification; (e) only then `supabase migration repair --status applied <version> --linked`; (f) record evidence. Order: R1 `20261214100000_responsibility_assignments`, `20261204100000_aml_case_evidence`, `20261212100000_sanctions_match_unique`, `20261214110000_aml_case_auto_unique` → R2 `20261212110000_recovery_rejection_per_phone` → R3 `20261210110000_daily_outflow_reservation`, `20261210100000_new_device_cap_trailing_window`, `20261211100000_confirmed_outflow_evidence_guard` (together, one maintenance window) → R4 `20261214120000_str_submission_reference` → R5 FG-04 revised (**version number required**) → R6 emergency account freeze (**version number required; last**). Rollbacks are the paired `.down.sql` files, run in reverse order only; FG-04 and F11 rollbacks must be confirmed in the register before use. Checksums: the register's `*_sha256_LF` columns (the three files corrected in W59 carry the new values).
**No success is claimed:** hosted status of every row remains NONE until evidence exists.

## 4. Final application integration and end-to-end test package (PREPARED; starts after certification)
Order of work, no onboarding or group-migration work: (1) installable build: `expo prebuild`/EAS development build for Android and iOS, with configuration checked first (bundle ids still undecided: founder decision); (2) emulator run on the bundled app against the local stack: identity/KYC, Login PIN (6-digit) and Transaction PIN (4-digit), wallet balance, internal transfer, transaction history, group-savings contribution, notifications; (3) physical-device verification script (iPhone primary): biometrics, PIN reset, device binding, push; (4) security-control checks (fraud holds, limits, maintenance mode) on the local stack; (5) VFD/provider verification plan using the VR-01..VR-31 register without live calls. Entry criteria: consolidation certified (preservation verified, commits made), local stack started on demand and stopped afterwards.

---

# W61 RECORD (12 December 2026): preservation scripts validated on synthetic data (founder has NOT yet run them on real data)

**Defects found in the W60 scripts and fixed (version W61):** (1) the archive list covered only 4 of 17 chiuba-related folders: the 9 other worktrees (`bl-wt`, `chiuba-ow90`, `-ow94`, `-pillar3/4/5/6`, `-r01-release`, `-treasury`), `chiuba-r01-deploy`, `chiuba-web-compare` and `chiuba-backups` were missing; (2) the hash of the tar stream was read before its writer finished (race); (3) tar/gpg failures were not detected (no pipefail); (4) `build`/`dist` were excluded everywhere, which could drop real data; (5) rehearsal database clusters were excluded without proof of reproducibility; (6) the second copy was a file copy, not an independent encryption; (7) an existing archive could be overwritten and an interrupted run could not resume; (8) no free-space, same-provider or destination-inside-source check; (9) passphrase relied on a GUI dialog. **Now:** 17 per-folder archives, each written as `.partial` and renamed only after tar exit 0/1 and gpg exit 0, a `.done` marker with entry count and stream hash, resume by re-running, refusal to overwrite, independent encryption per destination with an equal-plaintext / different-ciphertext check, hidden passphrase typed twice (min 12), `chiuba-backup-secrets` refused by name (never archived, never opened; M1 custody), destination-inside-source refused before anything is created, free-space floor 4 GB, two OneDrive destinations refused. Exclusions now only: `node_modules`, `.expo`, `chiuba-tools/pgsql` and `chiuba-tools/postgrest` (reinstallable programs; versions recorded in `README_RESTORE.txt`). **Rehearsal clusters and every other unique item are INCLUDED.** Inventory (excluding node_modules/.expo): 17 folders, about 3.5 GB raw (chiuba 163 MB, integration 42 MB, nine other worktrees 7-40 MB each, preservation 138 MB, backups 171 MB, backups-staging 446 MB, tools about 1.4 GB after excluding the two program folders); uncommitted work exists in `chiuba` (1,334), `chiuba-integration` (279), `chiuba-ow94` (1), `chiuba-treasury` (1).
**Synthetic test (scratch data, TEST-mode passphrase, never the real folders): 10/10 expected results:** same/inside-source/secrets-folder destinations refused; two independent encryptions made with identical stream hashes and different ciphertext; rerun skipped all 6 completed archives; verification passed on both; `node_modules` and the program folders excluded, rehearsal data and files with spaces kept; wrong passphrase failed; one flipped byte failed on both the file hash and the stream check; sources unchanged. Scripts' SHA-256 prefixes: copy `1d82f948…`, verify `92f2cc5c…`.
**Cloud capacity: NOT confirmed.** Windows reports quota 0 for every OneDrive account (personal Gmail-linked and a Business account); no Google Drive desktop client is installed; no tool here can read a provider's quota. Founder check: provider storage page (OneDrive: account.microsoft.com/services/onedrive; Google: drive.google.com/settings/storage) must show at least 6 GB free (two copies are separate destinations; each needs about 2-3 GB). Local disk free 8.2 GB: if both destinations are synced folders on C:, use `MIN_FREE_KB` default (4 GB each) and let the first finish uploading before running the second, or choose an external drive for one.
Not yet done (founder actions): choose `DEST2`, run copy script, wait for sync, run verify script, open on another device, tell the engineer. M1's backup-password custody requirements are separate and not satisfied by this copy.

---

# W63 EXECUTION RECORD (12 December 2026): consolidation into Expo, regeneration, verification and push

Founder instruction (W63) waived the preservation gate and ordered consolidation, commit and push. Executed in a clean worktree `C:\Users\DELL\chiuba-consolidation` on `consolidation/expo-w55` (from `expo-sdk-57-upgrade` @ `8447394`), then pushed to `origin/expo-sdk-57-upgrade`. No history was rewritten; no reset --hard, clean, force-push, delete; no database, hosted, provider or backup-password action.
**Commits (oldest first, after `8447394`):** 28 integration commits (c0fc518..ebb2a78: R-01, OW-58..94, Pillars 3-5, treasury, KYC Stage 2) via the merge `166861e` (no text conflicts) → `265439f` KYC Stages 3-8 → `bcd6548` roles/audit → `9b4fc45` account security → `aa20ac6` fraud/AML/STR → `6e04625` customer-money/V1 → `56d937d` app and ops-dashboard → `3b985ea` proposed migrations and tests → `f4aa444` launch docs → `311fee4` registers and documents (132) → `28a2cee` fraud/AML proposal artefacts (74) → `d03d888` proposed migrations carried from Expo (46) → `57ceb77` Expo's newer edits (32) → `9cd2564` semantic merge repair.
**Reconciliation evidence:** all 279 integration uncommitted files are present and identical (LF-normalised) in the tip; all 252 main-only files carried (excluding `docs/evidence` 3,213 files incl. the 13 secret-like files, and the two ZIPs, kept out of Git); main's five stale backend files (RL-3), eleven older test copies (RL-4), the old treasury rollback (RL-5 keeps integration's) and main's `audit-unit` edit (it asserts the superseded `evidence_record_failure` design; `audit.ts` uses `record_audit_write_failure`) were NOT carried. Every branch/worktree commit is reachable from the tip except `backup/pre-history-clean-2026-10-27` (a history backup, deliberately left) and `ui-redesign/figma` (one 20 Aug commit superseded by later Welcome-screen work); `website-release` is identical to the tip's `website/`. Worktrees `chiuba-ow94`/`chiuba-treasury` hold only an identical proposed migration / evidence folder.
**Defect found and fixed (semantic merge, not a text conflict):** carrying integration's working copies silently reverted four Expo files (`AddMoneyGroupScreen.tsx`, `navigation/types.ts`, `GroupDashboardScreen.tsx`, `backend/src/index.ts`) and one manifest entry to their pre-`e081888`/`57d113f` state; found by the app typecheck (`HomeGroupCard` navigated with `groupId` to a route typed `undefined`) and a file-level comparison against the Expo tip, repaired by three-way merge in `9cd2564` (leader Follow Ups kept, Emergency Fund kept behind the V1 switch).
**Backend regeneration:** the project's established process is `npm run build` (`tsc`, `backend/package.json`) plus `npm run check:floating`. Run on the consolidated source: build exit 0, 0 errors, 345 of 345 source files emitted (to a scratch folder; `dist/` is git-ignored); floating-promise check OK. **NOT regenerated (externally dependent):** `supabase/schema.ts` (generated from the hosted schema by the Supabase CLI: needs hosted access, not approved; the F-series proposals are unapplied so it would not change).
**Verification newly run on the consolidated tree:** backend typecheck 0 errors; app root-level typecheck 0 errors; floating check OK; `audit-unit` 29; group savings 32 files / 578; payout-link + group-savings-core 47; PIN/device/recovery batch 177 + 1 expected fail; detection, STR reconciliation, roles, critical-case closure, KYC K1-K8 migrations 110; migration tests (STR reference, AML auto-unique, recovery per phone) 31; member-cycle-status + V1 scope 35. **Not rerun (W57-W59 evidence stands for unchanged files):** the other registered files, the four slow engine tests, ops-dashboard typecheck (0 errors in W59) and website checks. Not run: live tests (need a database), `check:parity` (needs two URLs).
**Supabase:** nothing applied or promoted; the sequence in the W60 record stands; hosted status of every register row remains NONE.
