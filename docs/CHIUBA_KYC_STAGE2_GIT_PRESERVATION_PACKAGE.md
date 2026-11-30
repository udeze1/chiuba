# KYC Stage 2 — Git preservation package for A-2 / A-3 (2026-11-30). PROPOSAL ONLY. Nothing staged or committed.

## Where the files live now
| Location | State |
|---|---|
| Integration worktree `C:\Users\DELL\chiuba-integration` (branch `integration/release-candidate-1`, HEAD `6c575f0`) | 9 modified and 4 new backend files (below); working tree otherwise clean |
| Main tree `C:\Users\DELL\chiuba` (branch `expo-sdk-57-upgrade`, HEAD `6ad0eba`) | Stage 1 and Stage 2 documents, evidence, the three proposed migrations and their rollbacks are UNTRACKED; the tree also holds a large amount of unrelated modified and untracked work that must not be touched |

## Exact file list (authoritative: `CHIUBA_KYC_STAGE2_PACKAGE_MANIFEST_AND_APPROVAL_STATUS.md`, one row per file with SHA-256; regenerated and verified by hash)
**A. Code and tests, integration worktree (13 files)**
Modified (9): `backend/src/lib/groupMigration.ts`, `backend/src/routes/admin.ts`, `backend/src/routes/auth.ts`, `backend/tests/auth/onboarding-state.isolated.test.ts`, `backend/tests/groupSavings/admission-limits.isolated.test.ts`, `backend/tests/migration/checkpoint-lifecycle.test.ts`, `backend/tests/migration/hardening.test.ts`, `backend/tests/migration/migration-integrity.isolated.test.ts`, `backend/tests/migration/notifications.test.ts`.
New (4): `backend/src/lib/kycDecision.ts`, `backend/src/lib/kycEligibility.ts`, `backend/tests/auth/kyc-admin-decision.isolated.test.ts`, `backend/tests/migration/kyc-link-eligibility.isolated.test.ts`.
**B. Migrations (main tree `supabase/proposed`, new, 6 files; NOT installed by committing)**: `20261118100000_kyc_atomic_decision.sql` + `.down.sql`, `20261118100500_kyc_direct_write_lock.sql` + `.down.sql`, `20261202100000_identity_event_once.sql` + `.down.sql`.
**C. Documents and evidence (main tree, new)**: the Stage 1 and Stage 2 `docs/CHIUBA_KYC_*.md` files named in the manifest, `docs/CHIUBA_CLOSURE_PROGRAMME_STATUS_REGISTER.md`, `docs/evidence/money_movement_closure/kyc_stage2/*`, and the OW-69 scripts and result files named in the manifest (including the preserved v1–v4 run history). One MODIFIED tracked file: `docs/RECOMMENDATIONS.md` (appended sections only; the main tree copy may contain other people's edits, so its diff must be reviewed before it is included).
**D. Not in the package**: `backend/.env`; every other untracked or modified file of the main tree (it has dozens); the unrelated files in `docs/evidence/money_movement_closure/ow60_followup_2026-11-17/` (about 70 earlier reports); all backups and local databases; `tests/isolation-manifest.json` (A-4, below).

## Proposed approach (founder to choose)
Option P1 (recommended): commit everything in A, B, C to the integration branch in the integration worktree by copying the B and C files to the same relative paths there, as two commits: (1) code and tests (A), (2) migrations, documents and evidence (B, C). The main tree is left untouched.
Option P2: commit B and C in the main tree on its current branch, selecting by exact path (`git add <path>` for each, never `-A`), leaving everything else unstaged; A stays in the integration worktree.
Either way: no push, no deploy. Commit messages follow the repository's attribution rule.

## A-4 exact change (not applied)
`backend/tests/isolation-manifest.json`: add two lines to the isolated list, after `tests/auth/onboarding-state.isolated.test.ts`: `"tests/auth/kyc-admin-decision.isolated.test.ts",` and `"tests/migration/kyc-link-eligibility.isolated.test.ts",`. This lists them in the isolated (stubbed-database) suite only; no live suite is changed, no test is removed or weakened, and the isolation notes are untouched. Without it the two files can only run through a temporary config.

## Pre-commit checks performed
No `.env`, token, key, BVN, NIN or selfie in any listed file (pattern scan clean except a fake test phone in patch context); all manifest hashes verified against the files (regenerated after this round); typecheck clean (exit 0); tests: 50 (onboarding) + 13 (admin) + 30 (eligibility) + 116 (migration-integrity, admission-limits) passing.
## After approval
Stage only the approved paths, commit, record the commit hash, confirm `git status` shows only the intended remainder, keep the original patch files (`stage2_code_changes.v1_c248941a.diff` and the v2 diff). Do not push.

## Update 2026-11-30 (Work Package 1 preparation)
- A-4 APPLIED in the integration worktree (uncommitted): `backend/tests/isolation-manifest.json` gained the two entries; the three KYC test files now run through the repository's own config: 93 passed (50 onboarding + 13 admin + 30 eligibility).
- **Correction to earlier counts:** the "66, 82, 98 hashed rows" reported earlier counted some files twice (the generator listed a document in two sections). After deduplication the manifest has **87 unique hashed rows, all 87 verified**; no file was lost. Commit 1 = 14 files; Commit 2 = 73 hashed files + this package's two un-hashable files (`CHIUBA_KYC_STAGE2_COMMIT_FILE_LIST.md`, `CHIUBA_KYC_STAGE2_PACKAGE_MANIFEST_AND_APPROVAL_STATUS.md`) = 75; total 89.
- The exact list with status, commit, type and SHA-256 is `CHIUBA_KYC_STAGE2_COMMIT_FILE_LIST.md`. Scan: 0 secret hits; the only BVN/NIN-like line is the pre-existing synthetic test value in `onboarding-state.isolated.test.ts`. No listed path already exists in the integration branch.
- Scope point for confirmation: the list includes the 14 Stage 1 documents and the Stage 1 evidence (`kyc_stage1`), because the manifest has always covered the whole KYC workstream; `docs/RECOMMENDATIONS.md` and the closure-programme status register are excluded.
