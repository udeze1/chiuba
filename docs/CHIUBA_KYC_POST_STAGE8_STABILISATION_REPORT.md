# CHIUBA KYC: post-Stage 8 stabilisation programme: evidence, decision briefs and readiness assessment (2026-12-02)

**Authority:** founder decisions stay in `CHIUBA_FOUNDER_DECISIONS_AND_POLICY_REGISTER.md`. This is an evidence and briefing document; **it records no founder decision, converts nothing from PROPOSED to approved, and makes no legal or regulatory interpretation.** Everything labelled "recommendation" is the engineer's and is **NOT APPROVED**.
Status vocabulary: CLOSED — VERIFIED · CLOSED — DOCUMENTED ONLY · IMPLEMENTED — NOT VERIFIED · PARTIAL · OPEN · BLOCKED — FOUNDER DECISION REQUIRED · BLOCKED — EXTERNAL DEPENDENCY REQUIRED · DEFERRED.

---

## 1. Step 1: preservation (CLOSED — VERIFIED for the copy; the copy is NOT a backup)

**Archive:** `C:\Users\DELL\chiuba-preservation\2026-12-02_post-stage8\` (new folder; no existing archive touched; originals unmodified at copy time).
| Part | Contents | Files |
|---|---|---|
| `main/` | every tracked-modified and untracked non-ignored file of `C:\Users\DELL\chiuba` (docs 3,212 under `docs/evidence`, supabase 127, backend, src, ops-dashboard), structure preserved | 3,628 |
| `integration/` | same for `C:\Users\DELL\chiuba-integration` (Stage 3 to 8 code and tests, 82 files) | 82 |
| `tools/` | `C:\Users\DELL\chiuba-tools`: all top-level scripts and results plus 14 small evidence directories | 1,298 |
| `git/` | `chiuba-repo-all-refs-2026-12-02.bundle` (9.7 MB, **all refs of the shared repository, verified: complete history**, both branch heads present: `expo-sdk-57-upgrade` `57d113f`, `integration/release-candidate-1` `ebb2a78`), `HEAD` ids, `status --porcelain` snapshots and `git diff HEAD` patches for both trees, `worktree list` | 8 |
| `SHA256_MANIFEST.txt` | SHA-256 of every archived file | 5,016 lines |
**Verification (this session):** all 5,016 archived files re-hash correctly against the manifest (0 failures); the archived hash list equals the source hash list taken after the copy for `tools/` (identical) and for `main/` and `integration/` except exactly the files I deliberately changed **after** archiving (main: the three documents `CHIUBA_KYC_STAGE7_*`, `CHIUBA_KYC_STAGE8_*`, `RECOMMENDATIONS.md`; integration: `tests/auth/onboarding-state.isolated.test.ts`, `tests/groupSavings/payout-hold-restricted-recipient.isolated.test.ts`, `tests/isolation-manifest.json`). The archive therefore preserves the **pre-correction** state; `payout-hold-restricted-recipient` was unmodified at archive time, so its original is in git.
**Excluded for safety (names in `tools_EXCLUDED_credential_like_names.txt`):** 14 credential-like files in `chiuba-tools` (for example `rehearsal_jwt_secret.txt`, `keys.sql`, `postgrest.conf`, `rehearsal_env.js`, `edit_helper_env.mjs`, `ow90_apply_docs7.js`, four `evidence_originals_day51` documents flagged by a content pattern), plus `chiuba-tools` binaries and database directories (`pgsql`, `postgrest`, `backups`, `backup_rehearsal`, `reg`, `pw`, `s1live`, `rehearsal-data-*`, `runs`). Not copied, therefore **still unprotected**: those excluded items.
**What this copy is NOT:** it is **unencrypted**, on the **same laptop and the same drive** as the originals, and **not off-device**. No passphrase was used. It protects against accidental overwrite or deletion inside the working trees, not against loss of the laptop or drive, and an unencrypted copy of identity-related design material must itself be kept private.
**Remains unprotected:** (a) any off-device copy of Stage 3 to 8 work; (b) the excluded credential-like files; (c) `chiuba-tools` database directories; (d) nothing was committed, so the Stage 3 to 8 work exists in Git nowhere; (e) the passphrase file `C:\Users\DELL\chiuba-backup-secrets\ow90_2026-11-27.pass` is still a single copy, laptop only (BACKUP_REGISTER.md).
**Founder actions:** copy the archive (ideally after encrypting it with a passphrase you hold) to one or two off-device locations; decide whether and where to commit (the bundle contains committed history only).

---

## 2. Step 2: worktree and migration reconciliation

### 2.1 Where things are (verified 2026-12-02)
| Item | Main `C:\Users\DELL\chiuba` | Integration `C:\Users\DELL\chiuba-integration` |
|---|---|---|
| Branch / head | `expo-sdk-57-upgrade` `57d113f` (frontend / group-savings lineage) | `integration/release-candidate-1` `ebb2a78` (money-integrity + KYC lineage) |
| Relationship | merge-base `396f25e` (2026-11-21); main-only 5 commits, integration-only 16 commits; **only 2 files changed on both sides** (`backend/tests/isolation-manifest.json`, `src/screens/groupsavings/AddMoneyGroupScreen.tsx`) | |
| Stage 2 to 8 KYC source and tests | **none** | all (Stage 2 committed; Stage 3 to 8 uncommitted, 78 backend entries) |
| Stage 2 migrations (`20261118100000`, `…100500`, `20261202100000`, `…110000`) | untracked in `proposed/` | tracked in `proposed/` |
| Stage 3 to 6 migrations (`20261203100000` to `…180000`, 9 files + rollbacks) | **only here**, untracked, `supabase/proposed/` | absent |
| KYC documents, founder register | 76 KYC documents + register, untracked; the register exists **only here** | 44 KYC documents (tracked) |
| Admin documents route and operations dashboard | older contract (raw number, raw URL, `review_kyc` only) and a matching older dashboard | newer contract (masked number, `has_file`, access recorded first, file only through a reasoned POST) and a matching newer dashboard |

### 2.2 The three "divergent" migrations: RESOLVED, line endings only
`20261122090000_staff_identity_pilot`, `20261126130000_frozen_debit_authority_identity`, `20261120110000_audit_failure_writer_restricted` (each `.sql` and `.down.sql`): **identical after normalising CR**; main LF, integration CRLF (byte differences 129, 41 and 18 equal the CRLF counts). No content divergence. The earlier audit's "different content" was wrong.
**Whole-tree comparison of same-named migration files in `migrations/` and `proposed/`:** every other difference is CRLF-only, **except two real content differences, both non-KYC:**
| File | Difference | Assessment |
|---|---|---|
| `proposed/20261031130000_transaction_status_guard.sql` | main has a 2-line "SUPERSEDED COPY (applied 2026-10-31, lives in migrations/)" header and also carries an uncommitted edit; integration still says "PROPOSAL (NOT APPLIED)" | documentation header only; the migration is applied (a copy in `migrations/` exists). **UNRESOLVED:** which header is correct for the repository |
| `proposed/20261118110000_treasury_event_model.down.sql` | integration's rollback **does not drop** `liquidity_events_once_per_reference` (comment: that index is OW-90's own duplicate protection); main's drops it | **functional difference in a rollback script** (treasury / OW-90 area, out of KYC scope, frozen). **UNRESOLVED, BLOCKED — FOUNDER DECISION REQUIRED**; do not pick one arbitrarily |

### 2.3 Hosted history references (Chiuba-dev; recorded in the evidence ledger and register, not re-read)
| Version | File location | Installed on Chiuba-dev | History |
|---|---|---|---|
| `20261118100000_kyc_atomic_decision` | both | yes (A-1) | 256 |
| `20261118100500_kyc_direct_write_lock` | both | **not installed** (deferred, D-A7) | — |
| `20261202100000_identity_event_once` | both | yes (A-10) | 257 |
| `20261202110000_claim_identity_same_user_race` | both | yes | 258 |
| `20261203100000_identity_record_protection` | main only | yes | 259 |
| `20261203110000_kyc_tier23_and_assignment_guards` | main only | yes | 260 (derived) |
| `20261203120000_sanctions_hold_guard` | main only | yes | 261 (derived) |
| `20261203130000_audit_reliability` | main only | yes | 262 (derived) |
| `20261203140000_identity_hash_versioning` | main only | yes | 263 |
| `20261203150000_kyc_verification_quality` | main only | yes | 264 |
| `20261203160000_liveness_rule_definition_seed` | main only | yes | 265 |
| `20261203170000_group_rule_definitions_seed` | main only | yes | 266 |
| `20261203180000_kyc_provider_interactions` | main only | yes | 267 |
Rows marked "derived" follow from the documented counts (259 at `100000`, 263 at `140000`, 266 at `170000`). **NOT re-verified now** (no hosted read in this programme). The consolidated Chiuba-dev migration audit remains DEFERRED and is now due.

### 2.4 Findings-register and document copies
The integration copy of `CHIUBA_KYC_STAGE1_FINDINGS_REGISTER.md` (102 lines) is a strict subset of the main copy (182 lines before this programme): 0 lines unique to integration. Six other KYC documents also exist in both trees and are strict subsets in the integration copy. **Authoritative location (recommendation, NOT a decision): `C:\Users\DELL\chiuba\docs` for documents and the register; `C:\Users\DELL\chiuba-integration` for code/tests; `…\chiuba\supabase\proposed` for Stage 3 to 6 migrations until all are brought together.** The founder register is the only copy of its kind.

### 2.5 Route / consumer mismatches
No mismatch inside either lineage (each tree's dashboard matches its own backend). The single exposure is that the main checkout still carries the older, weaker admin-document contract. Other duplicates: none found beyond those above.

### 2.6 Decisions required before any integration (BLOCKED — FOUNDER DECISION REQUIRED)
1. Which branch is the release line and how the two lineages are joined (both are unpushed in part; `ebb2a78` is on no remote).
2. Whether to commit the Stage 3 to 8 work and on which branch, and whether the Stage 3 to 6 migration files move into the integration tree.
3. The two content differences in 2.2.
4. Whether the older main-tree admin-document contract is retired.

---

## 3. Step 3: documentation corrections (CLOSED — VERIFIED as edits; contents CLOSED — DOCUMENTED ONLY)
Changed, with inline `CORRECTED 2026-12-02` markers and a "Corrections" section in each: `CHIUBA_KYC_STAGE7_OPERATIONS_REVIEW_AND_SUPPORT.md`, `CHIUBA_KYC_STAGE8_INTEGRATED_TESTING_AND_WORKSTREAM_CLOSURE.md`, `RECOMMENDATIONS.md` (R-KYC-S7-2 wording). Central register and findings register updated (sections dated 2026-12-02). Historical test results unchanged. Corrections made: manifest direction; CRLF explanation; "the app never sends one" withdrawn; admin-route contract differences; dashboard consistency (an earlier audit statement withdrawn); AML-case, STR and group-scope gaps; success-after-failed-scrub; scenario 17 function-body limit; Stage 3 to 6 migration location; migration divergence resolved.

---

## 4. Step 4: backup custody and recovery

### 4.1 Custody matrix (nothing decrypted, nothing restored; encrypted files re-hashed today)
| Backup | Folder / file (`C:\Users\DELL\chiuba-backups-staging\`) | Encrypted SHA-256 (re-hashed 2026-12-02) matches the recorded value | Encryption | Off-device copy | Named custodian | Restore authorised | Restore performed |
|---|---|---|---|---|---|---|---|
| BKP-07 (pre-B3) | `2026-12-01_pre-B3\…20261130T234830Z.dump.gpg` 27,143,549 B | **yes** (`088afa6b…`) | GnuPG AES-256 [DOC] | **none found** | **none** | **no** | **no** |
| BKP-08 (pre-B5) | `…pre-B5\…20261201T032900Z.dump.gpg` 27,204,939 B | yes (`1139abf8…`) | same | none | none | no | no |
| BKP-09, 10, 11 (pre-S4, S4b, S4c; mapping inferred from timestamps and documented order) | `…pre-S4\…094310Z`, `…pre-S4b\…103436Z`, `…pre-S4c\…113048Z` | yes (`8a034f44…`, `f66425c8…`, `7b72051d…`) | same | none | none | no | no |
| BKP-12 (pre-A3) | `…pre-A3\…20261201T195629Z.dump.gpg` 27,243,209 B | yes (`21451195…`) | same | none | none | no | no |
| Git history bundle | `2026-11-30_git-history-and-archives\chiuba-repo-all-2026-11-30.bundle.gpg` | yes (`514f9dbc…`) | same | none | none | no | no |
Decryption, decrypted-stream hash and table-of-contents (195 `TABLE DATA` entries) checks are recorded in earlier documents [DOC] and were **not repeated** (they need the passphrase, which is unavailable). The October files (`chiuba-dev-public-2026-10-26.dump` and encrypted copies) can be decrypted only by the founder.
**Off-device:** the personal OneDrive `ChiubaBackups` holds only 2026-11-27 and 2026-11-28 material (OW-90/OW-94 dumps, patches); **no file newer than 2026-11-28**. I did not copy anything to a cloud service.
**Passphrase:** single laptop file (BACKUP_REGISTER.md); no password-manager entry or second holder is evidenced.

### 4.2 Integrity versus restoration
INTEGRITY-VERIFIED (encrypted hash today; decrypted-stream hash and TOC at creation). RESTORE-NOT-VERIFIED for BKP-07 to BKP-12 and the Git bundle. An older schema-only restore of a November dump into a disposable database is recorded [DOC] and does **not** cover these. Nothing in this programme changes that.

### 4.3 Founder actions required (BLOCKED — FOUNDER DECISION REQUIRED, D-S3-10)
1. Name two custodians. 2. Place an encrypted copy of the newest dump (BKP-12) and the Git bundle on separate media or locations, none holding the passphrase. 3. Store the passphrase in an approved password manager and seal a second copy with a named person, with a written recovery rule. 4. Run the October decrypt test (`CHIUBA_KYC_STAGE3_OWNER_DECRYPT_TEST_RUNBOOK.md`). 5. Authorise the disposable restore test. 6. Hosted point-in-time recovery for production (Stage 1 launch blocker D-S1-01).

### 4.4 Recovery drill procedure (PREPARED, NOT PERFORMED; extends `BACKUP_AND_RECOVERY_RUNBOOK.md`)
Prerequisites: founder present or supplying the passphrase interactively (never to the engineer); a disposable database name that is not Chiuba-dev (the local PostgreSQL in `chiuba-tools\pgsql`, started only for the drill and stopped afterwards); disk space of about 3× the dump; no network writes.
1. Record the target (BKP id, file, recorded encrypted hash) and re-hash the encrypted file; stop if it differs.
2. Founder decrypts as a stream into `pg_restore -l`; record the TOC count against the recorded 195.
3. Create a fresh disposable database; restore into it with stub `auth`/Supabase schemas as in earlier drills.
4. Compare table row counts and the recorded fingerprint with the backup's `.fingerprint.json` and migration-history file.
5. Check that identity tables restore with their protections (`identity_claims`, `kyc_profiles`, `kyc_actions`, append-only triggers) and that `kyc_provider_interactions` has its constraints.
6. Write the evidence (counts, hashes, exit codes, time) into the register; **never restore over Chiuba-dev, never into production** (the 30 synthetic legacy rows would be imported).
7. Drop the disposable database only on founder approval; keep the backups.
Exit: "RESTORATION-VERIFIED" may be claimed only after step 5 succeeds.

---

## 5. Step 5: consolidated founder decision brief (nothing here is decided; all BLOCKED — FOUNDER DECISION REQUIRED)

**Priority order by launch dependency:** (1) D-S3-10 backup custody and D-S3-12 incident/revocation (launch gates) · (2) S7-L1 deletion/legal holds · (3) S7-O1 / D-S3-04 · (4) D-S3-08 consent · (5) D-K9 and provider history · (6) other.

### A. S7-L1: self-service account deletion and legal holds
**Current behaviour (verified by reading code and migrations; not run against a database):** `DELETE /auth/account` checks balance, in-flight transactions, Suspense, active group membership, Emergency Fund debt and open chargebacks; bans the login; runs `delete_user_account` (clears name, date of birth, address, occupation, image and the two fingerprints on the profile; tombstones the phone; closes accounts; removes no row; keeps claims, checks, consents, sanctions rows, documents, ledger). **Gaps:** no legal-hold check; no open-AML-case check; no STR-on-file check (all three exist in `plan_erasure`); `plan_erasure` also has no `group`-scope branch although the table permits it; **success is returned even when the scrub fails** (ban already applied; the failure is only logged and flagged in audit metadata), so identity data may remain while the customer is told "Account deleted", and no retry job exists for that case.
**Counsel and decisions on record:** counsel brief "two deletion paths" question (paths differ on the profile fingerprint; both keep the claim so the number cannot re-register); no founder decision on holds versus self-service.
**Recommendation (NOT APPROVED):** (1) make self-service closure use the same blockers as `plan_erasure` (hold, open AML case, STR on file) and answer with a neutral message that does not reveal the reason; (2) scrub **before** the ban inside one transaction or report failure and keep the account usable, never success after a failed scrub; (3) decide what a group-scoped hold should mean for a member who closes an account; (4) keep claims and evidence unchanged. Frozen retention/deletion logic: a written impact analysis precedes any change.
**Decision needed:** approve, amend or reject (1) to (4); counsel on the fingerprint difference.

### B. S7-O1 / D-S3-04: identity-document number
**Current path:** `POST /auth/identity-documents` stores a supplied `documentNumber` raw in `identity_documents.document_number`; no hashing, masking or encryption; same code in both trees. Admin reads are masked in the integration lineage only.
**Client findings and limits:** no reference to the route or field in `src/` or `App.tsx` of either tree; this does not prove that no client sends it. **Database:** "44 rows, 0 numbers" at Stage 1 [DOC]; not re-verifiable here (no hosted access).
**Options (existing, D-S3-04):** A accept platform encryption plus access control, written host statement, revisit after launch; B application-level encryption of `document_number` and date of birth (key custody, backfill, search and erasure changes); C encrypt everything including name.
**Recommendation (NOT APPROVED):** choose A for launch **and** stop storing the full number now (accept only a masked last-four and a keyed fingerprint if matching is ever needed, otherwise ignore the field), because the app does not appear to need it; this is data minimisation and needs no encryption design. Choose B only if the business must retain full numbers.
**Decision needed:** A, B or C, the revisit date, and whether to reject or ignore a supplied number.

### C. D-S3-08: biometric and per-purpose consent
**Existing design:** one consent record per purpose (terms, privacy, liveness/biometric, marketing), version chosen by the server, explicit app prompt before the camera opens, withdrawal that stops future processing and never deletes protected records, server refusal when the version is missing. **Built:** audit flag when the server defaulted a version; a withdrawal route that is **inert** (`CONSENT_WITHDRAWAL_ENABLED`, `CONSENT_WITHDRAWABLE_TYPES`). **Gaps:** 469 historical rows are bundled, all version `1.0.0`, 0 withdrawals; no per-purpose versions; no liveness-specific prompt. **Counsel:** GAID Art 18(1)(b) (consent for sensitive data) versus NDPA s.30; BVN-framework consent through VFD; questions Q7, Q17, Q19, Q25 to Q27.
**Recommendation (NOT APPROVED):** approve the per-purpose model; make explicit liveness consent mandatory before the camera, subject to counsel; never rewrite historical rows; enable withdrawal only after counsel states which purposes are withdrawable.

### D. D-S3-10: backup custody
See 4.3. **Recommendation (NOT APPROVED):** two named custodians, two locations, passphrase in a password manager plus one sealed copy, quarterly restore drill with the founder present, hosted point-in-time recovery before launch.

### E. D-S3-12: incident response and session/device revocation
**Corrected current position (verified by code reading; the test file was not run now):** a customer can remove their own device (`DELETE /auth/devices/:deviceId`), which ends that device's sessions; the auth middleware rejects a token whose correlated session is revoked and **fails open** when no session row exists (`tests/auth/session-revocation.test.ts` documents this). The earlier statement "session and device revocation does not exist" was **too strong**. **Still missing:** an **operator-initiated** revocation (one customer, or all) for compromise containment; a documented key-rotation procedure that has been rehearsed; an exercised runbook (`CHIUBA_KYC_STAGE6_BREACH_RUNBOOK.md` is proposed, not exercised); alert delivery to a person (OV).
**Recommendation (NOT APPROVED):** build an administrator-only "revoke all sessions for this user" action (audited, two-person for bulk) and decide whether the fail-open rule should become fail-closed in production; run one tabletop exercise; decide notification contacts with counsel.

### F. D-K9, provider history, hosted verification
**D-K9 (numbers, none approved):** provider attempts default 1 (configurable, clamped 1 to 3); sanctions-outage alert window 15 minutes; per-IP limiter only; liveness and image-match thresholds **unset** (live mode fails closed); provider cost per attempt unknown (₦230 package).
**Provider history:** live mode now refuses to boot without `KYC_PROVIDER_HISTORY=durable` and probes `kyc_provider_interactions` read-only; **hosted end-to-end write NOT VERIFIED** (needs one controlled write to Chiuba-dev).
**Decision needed:** approve (or set) the numbers; authorise one controlled, reversible hosted write test; enable durable history per environment.

### G. Other unresolved decisions that materially affect launch
| ID | Decision | Source |
|---|---|---|
| D-S1-01 | hosted managed backup/PITR and a successful hosted restoration (Stage 1 launch blocker) | register Annex A |
| D-S1-02 / 08 | provider-backed transaction protection; VFD requirements and integration (launch blockers) | register Annex A |
| D-S3-04 | field encryption (B above) | register |
| S56-06, S56-07 | sanctions re-screening interval; sanctions provider | register (DEFERRED) |
| B2-01 to 03 follow-ups | retention periods and clock start; Chiuba-side correction authority; access-request deadline | counsel |
| D-A6 / D-A7 | the 7 legacy duplicate-identity cases; remaining direct-write sites | register (deferred) |
| roles | second reviewer; second erasure approver; data-protection role; alert recipients and channel | register |
| production | host, secret store, three key custodians (keyed-hash activation) | register |
| repository | commit and branch strategy (2.6); treasury rollback difference (2.2) | this document |
| process | schedule the deferred consolidated Chiuba-dev migration audit | register |

---

## 6. Step 6: targeted corrections (see the central register for the status line)
| Item | Status | Files and evidence |
|---|---|---|
| Manifest entry for `staff-reads-hardening` | **CLOSED — VERIFIED** | `backend/tests/isolation-manifest.json` (one line added); `tests/guard/guard.test.ts` passes |
| CRLF-fragile assertion (payout-hold) | **CLOSED — VERIFIED** | `tests/groupSavings/payout-hold-restricted-recipient.isolated.test.ts`: the engine source is read with CRLF normalised to LF; 15/15 pass; no engine change |
| Similar assertions | **CLOSED — VERIFIED** | scan of all test files for LF-containing source needles: 7 hits; 5 already handle CR; fixed `onboarding-state` (its "claim before identity upsert" check had been passing vacuously: the CRLF normalisation added in this step was **not sufficient**, because the long search string also never matched the current source formatting, so the ordering comparison was skipped by a tolerant `iIv > -1 ? iIv : Infinity`; **corrected again later on 2026-12-02**: the needle is now the first `from("identity_verification").upsert(` occurrence and the test fails if it is not found; 116/116 pass) [CORRECTED 2026-12-02]; `operating-funding-governance` tolerates both and passes |
| Admin route / dashboard consistency | **CLOSED — DOCUMENTED ONLY** | no mismatch within either lineage; the integration contract (masked number, access recorded first, reasoned file release) is the intended one; nothing weakened or changed |
| KYC operations (daily report, correction handling, alerts) | **CLOSED — DOCUMENTED ONLY** | the report exists and is tested; a scheduled alert needs recipients and a channel (founder); no duplicate system created |
| S7-L1, S7-O1 changes | **BLOCKED — FOUNDER DECISION REQUIRED** | no code changed |
| KYC-09 | **PARTIAL (documented)** | status vocabulary in the decision functions is `not_started`, `pending`, `approved`, `rejected`, `sanctions_review`, `tier1_verified`; there is **no** expiry, refresh or general manual-review state, no `expires_at` on the verification records, and only a reminder job for incomplete onboarding; depends on D-K10 and on what VFD returns; nothing invented |
**Verification:** `tests/auth/kyc-stage7-8-integrated`, `tests/groupSavings/payout-hold-restricted-recipient`, `tests/auth/onboarding-state`, `tests/guard`: 6 files, 245 tests, 0 failed; `tests/security/operating-funding-governance.isolated` 31 passed; backend typecheck clean. The full suite and any live suite were **not run**.

---

## 7. Step 7: external dependencies and production readiness

### 7.1 External dependency register
| ID | Dependency | Status | Notes |
|---|---|---|---|
| X-VFD-01 | liveness and image-match score scales and thresholds (`LIVENESS_MIN_SCORE`, `IMAGE_MATCH_MIN_SCORE`) | BLOCKED — EXTERNAL | none invented (D-K8) |
| X-VFD-02 | retry limits and cost per attempt | BLOCKED — EXTERNAL | D-K9 |
| X-VFD-03 | identity, liveness, image-match request/response/failure codes/evidence | BLOCKED — EXTERNAL | contract `kyc.v1` is provider-independent; no field is confirmed |
| X-VFD-04 | API, webhook, timeout, retry and duplicate-delivery behaviour | BLOCKED — EXTERNAL | inbound-credit idempotency verified; the retry-after-409 assumption is not |
| X-VFD-05 | provider DPA and contract (processing location) | BLOCKED — EXTERNAL | needed before identity data goes to the provider |
| X-VFD-06 | production access, credentials, activation plan | BLOCKED — EXTERNAL | VFD code is mock-only by decision; gates G1 to G7 (`CHIUBA_KYC_STAGE5_PRODUCTION_TEST_PREPARATION.md`) |
| V1 to V16, V-01 to V-23 | VFD questions and test plan | DOCUMENTED, NOT SENT / NOT PERFORMED | `CHIUBA_KYC_EXTERNAL_ACTION_PACKS.md`, `CHiUBA_REAL_DEVICE_TESTING.md` 7F |
| S56-07 | sanctions provider selection | DEFERRED | none chosen |
| Counsel brief | 29 questions (lawful basis incl. biometrics; retention and clock start; AML-record ownership; correction authority; access deadline; tipping-off; DPIA filing; breach notification; BVN-framework consent through VFD; two deletion paths) | DOCUMENTED, NOT SENT | `CHIUBA_KYC_STAGE3_COUNSEL_BRIEF.md` and the B1 research |
| CBN sources | 12 March 2026 circular PDFs; own copy of the 2022 AML/CFT/CPF Regulations | NOT OBTAINED | liveness mandate unconfirmed from primary text |
| Production host | secret store, region, three key custodians | BLOCKED — FOUNDER | keyed hashing stays dormant until then |

### 7.2 Production-inspection requirements (KYC-19; PREPARED, NOT PERFORMED; read-only; no production exists to inspect today)
Confirm: the 18 KYC-related tables grant nothing to `anon` and `authenticated` (`has_table_privilege`); the installed bodies of `apply_kyc_decision`, `claim_identity`/`claim_identity_dual`, `delete_user_account`, `plan_erasure`; the append-only and writer-guard triggers present and enabled; migration history equal to the intended list (no Chiuba-dev-only synthetic rows); `service_role` privileges on `kyc_provider_interactions` equal `SELECT, INSERT`; boot refusal for mock, unkeyed hashing and missing durable history. Build production from the fixed baseline; never restore a Chiuba-dev backup into it.

### 7.3 Hosted verification plan (needs separate explicit authorisation per step)
(1) One controlled write of a provider-history row pair (started, finished) with a synthetic subject, then confirm constraints and read-back, then record. (2) Run `scripts/kyc_daily_exceptions.ts` against Chiuba-dev (read-only). (3) HTTP-with-real-session checks of the sanctions-outage 503 and the Tier 1 grant. (4) Rolled-back checks of the installed `delete_user_account` body and of `plan_erasure` blockers against a synthetic user with a hold. All on Chiuba-dev, synthetic data, backup first.

### 7.4 Device, alert and tabletop preparation
- **Device test:** run `CHIUBA_KYC_DEVICE_TEST_CHECKLIST.md` and `CHiUBA_REAL_DEVICE_TESTING.md` 7F (D-L1 to D-L13: photo cleanup, verified-name display, onboarding resume) on a physical iPhone; the evidence is screenshots plus the run date and build id. **No physical-device evidence exists.**
- **Alert delivery:** founder names recipients and a channel; raise one synthetic audit failure on Chiuba-dev (throttled once per 15 minutes per kind); record the time it reached a named person.
- **Tabletop:** walk `CHIUBA_KYC_STAGE6_BREACH_RUNBOOK.md` with a scripted scenario (document-access abuse, then provider outage, then key exposure); record decisions, gaps and times; no real notification is sent.

### 7.5 Reconciled dependencies from other workstreams (not reopened)
Stage 1 launch blockers D-S1-01 (hosted backup/PITR and restoration) and D-S1-02/08 (provider-backed transaction protection, VFD integration) remain OPEN. Treasury/OW-90 (`project_ow90_treasury_outbox_state`) is partial and its rollback script differs between the trees (2.2). Financial-integrity work is frozen and was not touched. KYC depends on the same VFD access as the money-movement provider integration, so one VFD engagement can serve both.

### 7.6 Production-readiness gap assessment
**Ready (internal implementation, verified locally):** atomic KYC decisions; evidence guards; Tier 2/3 disabled; sanctions fail-closed with outage handling; provider-call reliability layer; durable history gate; access logging; two-person erasure; daily exception report; operating procedures.
**Not ready:** (1) real provider and sanctions integration; (2) production inspection and a baseline-built production; (3) keyed-hash activation; (4) provider history enabled and write-verified; (5) restore of any Stage 3+ backup, off-device custody, named custodians (D-S3-10, launch gate); (6) exercised incident runbook and operator revocation decision (D-S3-12, launch gate); (7) counsel answers and DPIA filing; (8) S7-L1 and S7-O1 decisions; (9) second reviewer and role holders; (10) physical-device test; (11) alert delivery; (12) the work itself is uncommitted and has no off-device copy; (13) release-line and branch strategy undecided.
**Production readiness is NOT established and NOT claimed.**
