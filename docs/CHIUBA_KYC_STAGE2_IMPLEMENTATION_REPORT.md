# KYC Stage 2 — atomic KYC processing and identity-record integrity: implementation report (2026-11-30)

Stage 3 has NOT been started. No commit, stage, push, deployment, migration installation, hosted write or provider call was made. The backend was not run. Local PostgreSQL was used only on a disposable restore and is stopped.

## 1. Baseline (verified, nothing drifted from Stage 1)
Chiuba-dev `pjvspgmciblnmmulkena`, eu-west-1, PostgreSQL 17.6, healthy. Hosted history 255 rows; `apply_kyc_decision` absent; 14 claims, 7 open conflict cases, 0 `kyc_actions`. Main tree `expo-sdk-57-upgrade` at `6ad0eba` (untouched); integration worktree `integration/release-candidate-1` at `6c575f0`: the KYC route files were identical in both, so the work was done in the integration worktree as UNCOMMITTED changes (plus a saved patch). Stage 1 findings that changed are in the register's Stage 2 update.

## 2. Result in one table
| Finding | Stage 1 | Stage 2 result | Status now |
|---|---|---|---|
| FI-013 non-atomic KYC writes | OPEN | one authoritative decision process at all 4 sites (checked fallback until the function is installed); retry heals half-finished verification; 22 route tests; function re-validated on the current schema | IMPLEMENTED — NOT VERIFIED |
| FI-026 duplicate identity events and reward | OPEN | identity events once per customer and only on a recorded, changed decision; reward only after a NEW event; crash-gap repair; policy untouched | IMPLEMENTED — NOT VERIFIED |
| FI-014 privilege fix | CLOSED (Chiuba-dev) | regression check: no anon/authenticated privilege on 18 KYC tables; nothing hosted changed | CLOSED (Chiuba-dev; production not inspected) |
| H-U1 uniqueness | PARTIAL | concurrency proven on a real PostgreSQL restore (12 racers: 1 claim, 11 conflicts) | PARTIAL |
| H-U2 seven historical conflicts | OPEN | evidence and a resolution proposal; nothing resolved | OPEN (awaiting approval) |
| KYC-22 package | OPEN | manifest with SHA-256 and secret scan | PARTIAL (awaiting commit approval) |
| KYC-23 OW-69 stale | PARTIAL | re-run on the current baseline: 44/45, the failure explained | PARTIAL |
Nothing is CLOSED that lacks hosted verification.

## 3. What was built (all uncommitted; see the manifest)
- `backend/src/lib/kycDecision.ts` (new): `applyKycDecision` (function or checked fallback), `emitEventOnce`, `recordIdentityEvidence`, `kycStepComplete`, alert line.
- `backend/src/routes/auth.ts`: `verify-identity`: evidence first (checked, idempotent), then the verification flag, then ONE atomic decision, then events and reward only for a changed decision; a customer with a flag but no decision is finished on the next call without a second billed provider call; failures return 500 or 409 and announce nothing.
- `backend/src/routes/admin.ts`: approve and reject use the decision; events only for new decisions; client `requestId` for idempotency.
- Tests: `onboarding-state` fake extended (31 existing tests unchanged in intent and passing) plus 11 new; `kyc-admin-decision.isolated.test.ts` (11, new).
- Evidence scripts: `ow69_kyc_atomic_tests_current_baseline.sh` and its result.

## 4. Exact test commands and results
Run from `chiuba-integration/backend` with `node node_modules/vitest/vitest.mjs run <files>` (no database, no network); small batches.
| Batch | Files | Result |
|---|---|---|
| B1 | onboarding-routes, onboarding-state, resume-onboarding, liveness-attempt | 4 files, 97 passed |
| B2 | liveness-upload, lost-number, admin-recovery-review, financial-identity-record, api-role-write-privileges | 5 files, 103 passed |
| B3 | kyc-admin-decision (temporary config outside the repo; not yet in the isolation manifest) | 11 passed |
| B4 | admin-step1-routes, backend-operations-after-revoke, new-device-transfer-restriction, two founder-authority-routes | 4 files, 63 passed |
| B5 | referral-reward-atomic | 4 passed |
| Mutation check | the 11 new self-serve tests against the ORIGINAL auth.ts | 10 fail (the 11th matches old behaviour), proving the tests discriminate |
| Type check | `node node_modules/typescript/bin/tsc --noEmit -p tsconfig.json` | exit 0 after every change |
| OW-69 current baseline | `bash ow69_kyc_atomic_tests_current_baseline.sh` on `opfund_verify_bkp_sb` | 44 passed, 1 failed (M1, explained) |
| claim concurrency | 12 parallel claims, 6 repeats, second identifier (psql) | 1 claim, 11 conflicts, 1 claim, 1 conflict |
| RPC contract | route arguments vs function signature | identical |
Failures during the work: the existing onboarding tests failed after the route change because their fake database had no KYC table or function (expected; the fake was extended); the first claim-concurrency run failed on carriage returns in user ids (script error, rerun). No code defect was found by the tests.

## 5. Limits that remain (stated plainly)
1. The function is not installed on Chiuba-dev, so FI-013 and FI-026 are not CLOSED. Until it is, the checked fallback runs and is not atomic across tables.
2. The routes were tested over HTTP against a stub that mirrors the function's contract; the function was tested on a real PostgreSQL restore; the two were not joined on a real database because \`verify-identity\` needs the Supabase Auth admin API (not available locally).
3. Event uniqueness is check-then-emit (events layer unchanged); only a database rule would make it absolute.
4. Admin approve still accepts any tier without an evidence rule; service-role direct writes remain until the lock (deferred by design).
5. Mock providers prove nothing about real VFD verification (blocked: production API).

## 6. What I did not do
No Stage 3 work; no encryption, privacy or retention change; no tier-policy or tier-limit change; no Trust change; no change to the BVN-or-NIN approach or the ₦230 package; the \`kyc_verified\` reward policy stays inactive; no hosted write; no commit.

## 7. Next steps for your review
The approval register (A-1 to A-9) lists each approval with its exact statement. The sensible order is: commit approval for the exact package, fresh backup, install the function, run the bounded real-route check with the synthetic accounts, then the three profile repairs and the seven conflict resolutions. Stage 3 starts only on your word.
