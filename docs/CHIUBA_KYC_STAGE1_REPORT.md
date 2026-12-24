# KYC Stage 1 report — foundation and existing-work reconciliation (2026-11-30)

Read-only. No code, migration, hosted write, provider call, commit or stage was made. Stage 2 has NOT been started.
Companion files: `CHIUBA_KYC_STAGE1_ARCHITECTURE_BASELINE.md`, `_DOCUMENTATION_RECONCILIATION.md`, `_REQUIREMENTS_MATRIX.md`, `_IMPLEMENTATION_AND_MIGRATION_INVENTORY.md`, `_FINDINGS_REGISTER.md` (authoritative), `_FOUNDER_DECISIONS_REGISTER.md`.

## 1. Baseline established
Chiuba-dev `pjvspgmciblnmmulkena`, eu-west-1, PostgreSQL 17.6, ACTIVE_HEALTHY; CLI link matches. Main tree `expo-sdk-57-upgrade` at `6ad0eba` (91 modified, 1,088 untracked); integration worktree `integration/release-candidate-1` at `6c575f0`, clean. The KYC route code is identical in both. Hosted history 255 rows; the KYC pair is not in it. Executed in this stage: 9 KYC-related isolated suites, 189 tests, 0 failures (no database, no provider).

## 2. What exists and is verified
- **Uniqueness registry:** installed on Chiuba-dev; unique indexes `(identifier_type, identifier_hash)` and one active claim per user per type; `claim_identity` is atomic (insert on conflict plus unique-violation handler; conflicts open a review case and write audit); it is the only route that writes identifier hashes. 14 claims: 7 backfilled, 5 from live verification (our synthetic accounts), 2 held for review.
- **Privilege fix (FI-014):** anon and authenticated hold no privilege on any of 18 KYC-related tables; RLS on. Chiuba-dev only.
- **Order and gates:** identity then liveness then PIN, enforced server-side; the money gate requires liveness; consent recorded before account creation; sanctions gate before the tier grant; production boot refuses mock KYC.
- **Data handling:** no raw BVN/NIN, selfie or document number found in tables (one path could store a document number), none in logs.
- **Happy path** with mock providers end to end (Stage 4, five accounts).

## 3. Exists but not verified
Financial Identity verified-facts section (H-F1); OW-69 atomic function (45/45 on an old disposable baseline, not reproduced, KYC-23); liveness thresholds contract (not wired); uniqueness under concurrent hosted routes (H-U1).

## 4. Partially implemented
Uniqueness (hash unkeyed, 7 cases unresolved); privacy (consent without biometric consent, no retention); operations (review routes exist, no owner).

## 5. Missing
Atomic KYC decisions in code; protection of the verified name; keyed hashing; attempt records and an escalation path to VFD (KYC-21); pending/expired/review states; tier-0 policy; evidence-bound Tier 2/3; retention schedule; access logging; the real provider integration; a real sanctions provider; KYC package under version control (KYC-22).

## 6. Blocked by the provider or production
Real BVN/NIN lookup, liveness and image match (contract unknown; production API not yet available; VFD sandbox unstable); sanctions provider choice; production inspection (X-17).

## 7. Findings summary (29 register rows)
OPEN 20; CLOSED 2 (FI-014 on Chiuba-dev, KYC-20); PARTIAL 2 (KYC-23, H-U1); BLOCKED 1 (KYC-07); BLOCKED — PRODUCTION API REQUIRED 2 (KYC-15, KYC-19); DEFERRED 1 (KYC-18); IMPLEMENTED — NOT VERIFIED 1 (H-F1). Three FI findings re-verified: FI-013 OPEN (4 sites, 3 mock-verified divergent profiles, none with transactions; the authoritative tier source for the Rule Engine is `kyc_profiles.kyc_tier` (`getUserKycTier`; a missing row defaults to 1, tier 0 is treated as Tier 1), while `profiles.kyc_tier/kyc_status` is the denormalised copy read by admin dashboards, so a divergence misleads operators but does not change what the Rule Engine allows); FI-014 CLOSED on Chiuba-dev; FI-026 OPEN (event unkeyed; reward payments atomic and per-referral keyed, `kyc_verified` reward inactive under the current policy).

## 8. Reconciliation results of note
1. No single original KYC export exists locally (LIM-1); the requirement map is rebuilt from records (O-1 to O-13), the founder context (F-1 to F-3) and audit recommendations (A) and labelled as such.
2. Founder context settles BVN-or-NIN and ₦230; the audit's pricing doubt is withdrawn. What remains for VFD is the technical contract.
3. The authoritative tier source is `kyc_profiles` (the Rule Engine's `getUserKycTier` reads it; the atomic function, not installed, also treats it as the record and `profiles` as the copy). Admin dashboards read `profiles`, so FI-013 divergence misleads operators rather than changing limits. A missing `kyc_profiles` row defaults to tier 1 and tier 0 is treated as Tier 1 (KYC-06).
4. The KYC package (pair, spec, plan, tests, audit documents) is untracked in Git (KYC-22).

## 9. Unresolved questions
Does the original export exist elsewhere? What are VFD's real API shapes, score scales, timeouts, signatures and the escalation channel (F-3)? Are the CBN tier figures and the AML retention period as in code and in secondary sources (primary texts not read)? Is biometric data "sensitive" under the NDPA (counsel)? What happens to claims and checks on account deletion? Does OW-69 hold on the current baseline?

## 10. Dependencies
Decisions D-K1, D-K2, D-K3, D-K5, D-K7 gate Stage 2 and 3 code; D-K6 and counsel gate retention; VFD answers gate Stage 5; a restore of the current backup (local, disposable) gates the OW-69 re-test; approval to commit gates KYC-22 housekeeping.

## 11. Recommended sequence (stage names are PROPOSALS; the founder defined only "Stages 2-8")
S2 Atomic KYC integrity and verified facts (commit the KYC package; route change at four sites with K1-K11; re-run OW-69 on a restore of the current backup; protect the verified name; tier-0 and reward-timing policy). S3 Identity data protection and privacy (keyed hashing, document number handling, consent and biometric consent, retention/deletion matrix, access logging). S4 Verification workflow, escalation and operations (attempt records, states, the escalation record for VFD, caps, review routine, the 7 conflict cases). S5 Provider-readiness harness (adapter contract tests against recorded payloads, thresholds config fail-closed, sanctions provider choice; real calls blocked). S6 Compliance and legal confirmation (CBN tier figures, AML retention, NDPA/DPIA, breach procedure). S7 Hosted verification and production inspection (concurrent claim test, tier-0 test, NIN path, live record checks, X-17). S8 Closure and production-readiness verdict.

## 12. What I recommend you review first
1. Findings register (29 rows) and the three new findings (KYC-21, 22, 23).
2. Decisions D-K1 (atomic route change), D-K3 (verified name), D-K5 (tier 0), D-K11 (escalation to VFD) and D-K12 (commit approval).
3. Whether the stage names above fit your plan.
Nothing has been started in Stage 2.
