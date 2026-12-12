> **SUPERSEDED (2026-11-30):** the authoritative record is `CHIUBA_FOUNDER_DECISIONS_AND_POLICY_REGISTER.md`. This document is kept unchanged below as history; do not update it.

# KYC Stage 2 gap 7 — approval and decision register (2026-11-30). NOTHING BELOW IS APPROVED unless the status says so.

| ID | Item | Status | Objects affected | Evidence | Depends on | Risk | Founder approval | Blocked until |
|---|---|---|---|---|---|---|---|---|
| D-S2-1 | fallback only when `APP_ENV=development`, fail closed elsewhere | DECIDED (confirmed by founder in the latest instruction); implemented in the working tree | `lib/kycDecision.ts` | 7 route tests | — | low | given | — |
| D-K13 | migrated-member linking gate policy (KYC-24) | **OPEN — recommendation: Option 1, gate on the `kyc_profiles` record** (tier ≥ 1 and status in tier1_verified, approved) | `lib/groupMigration.ts` linkMember (frozen code); fixtures | `CHIUBA_KYC_STAGE2_KYC24_AND_DK13_INVESTIGATION.md` | — | low-medium: 225 test seeds stop being linkable | required (frozen code) | before A-5 |
| A-1 | install `20261118100000_kyc_atomic_decision.sql` (sha `b2533add…`) | NOT APPROVED | function `apply_kyc_decision`; 5 audit columns and 1 index on `kyc_actions`; one history row | restore tests, OW-69 45/45, backup BKP-2026-11-30-02 | backup re-check, exact statement | medium (hosted schema, additive) | required, naming file, hash, project, purpose | all verification (A-9), A-5, A-11 |
| A-10 | install `20261202100000_identity_event_once.sql` (sha `d65a75e7…`) | NOT APPROVED | one partial unique index on `events`; one history row | draft test; 0 duplicates | order after A-1 | low (refuses duplicates; rollback is a drop) | required | durable event once-only |
| A-9 | bounded real-route check, synthetic accounts, mock provider | NOT APPROVED | a few synthetic accounts, their profile and verification rows, events, audit rows (hosted writes; no money) | plan in the repair-and-approval plans | A-1 (and A-10 for the event part), backend running on dev settings | low-medium | required, naming accounts and limits | FI-013 and FI-026 closure |
| A-5 | repair 3 historical profile copies via `sync_profile` | NOT APPROVED | 3 `profiles` rows, 3 `kyc_actions` rows | review doc | A-1, D-K13, named actor | low | required | — |
| A-6 | resolve 7 identity conflict cases | NOT APPROVED | 7 cases, 1 or 0 identity claims, audit rows | review doc | named independent reviewer (Superadmin 98426aee-… or dev_edition_super_admin 742a65c4-…; neither is a claimant) | medium (identity assignment) | required; founder chooses 1 assignment + 6 keep_existing, or 7 keep_existing | — |
| A-4 | add `kyc-admin-decision.isolated.test.ts` to `tests/isolation-manifest.json` | NOT APPROVED | one manifest line | plans doc | commit approval | low | required | admin test counts in the suite |
| A-7 | direct-write lock `20261118100500` | NOT APPROVED, later | trigger blocking service-role writes of tier and status | OW-69 lock tests | A-1, A-9, A-11, a stable period | medium | required, separate | — |
| A-8 | delete disposable database `opfund_verify_bkp_sb` (and any other leftover rehearsal databases) | NOT APPROVED; database retained, local PostgreSQL stopped | local only | — | OW-69 fresh-restore decision first | low | required | — |
| A-11 | delete the development-only fallback (`legacyDecision`) | NOT APPROVED, instruction: do not remove yet | `lib/kycDecision.ts` | — | A-1, A-9 passed | low | required | — |
| A-2 / A-3 | commit code and documents | NOT APPROVED | exact list in the package manifest (66 hashed rows plus the new documents; manifest regenerated) | `CHIUBA_KYC_STAGE2_PACKAGE_MANIFEST_AND_APPROVAL_STATUS.md` | exact file-list approval | low | required | nothing is staged |
Backup BKP-2026-11-30-02 exists and verifies; it is evidence for A-1, not approval. Direction in conversation is not approval for any row.

## Update 2026-11-30 (final programme, part 1)
- **D-K13: DECIDED (Option 1, founder)**; implemented in the working tree, uncommitted; KYC-24 IMPLEMENTED — NOT VERIFIED.
- **A-6: shape DECIDED (seven keep_existing)**; plan and reviewer nomination in `CHIUBA_KYC_STAGE2_A6_SEVEN_KEEP_EXISTING_PLAN.md`; the 7 case-row writes still need a separate approval after the reviewer is confirmed.
- **A-4: scope extended** to two lines (the admin test and the new eligibility test); still unapplied.
- **A-11 (what it is):** delete the development-only fallback `legacyDecision` and `nonAtomicFallbackAllowed()` from `lib/kycDecision.ts` and the fallback-mode tests, so a missing function fails closed in every environment. Risk: low, code only; effect: removes the last non-atomic path; dependency: A-1 installed and A-9 passed; separate approval; not executed.
- All other rows unchanged: nothing is approved except D-S2-1, D-K13 and the A-6 shape.

## Update 2026-11-30 (execution)
A-2/A-3: EXECUTED (two local commits, not pushed). A-4: EXECUTED (in Commit 1). A-1: EXECUTED and VERIFIED. D-S2-1, D-K13: in force. A-10, A-9, A-5, A-6 writes, A-7, A-8, A-11, rollback, OW-69 fresh restore: NOT approved; their exact records are in `CHIUBA_KYC_STAGE2_PACKAGES_3_TO_9_RECORD.md` and the final report.
