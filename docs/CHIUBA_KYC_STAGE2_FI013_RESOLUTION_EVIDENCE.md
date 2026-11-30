# KYC Stage 2 — FI-013 resolution evidence: all four tier-writing sites (2026-11-30)

Code state: integration worktree `C:\Users\DELL\chiuba-integration` (branch `integration/release-candidate-1`, HEAD `6c575f0`) with UNCOMMITTED Stage 2 changes (diff saved in `evidence/money_movement_closure/kyc_stage2/stage2_code_changes.diff`, sha256 `c248941a565ceeedc8a4eb294697cd2e553ba64d3f168ceb0d42f8f4b80bf1fa`; new files in `kyc_stage2/new_files/`). The main tree is untouched. Chiuba-dev was not written.

## 1. The one authoritative process
`backend/src/lib/kycDecision.ts` (new): `applyKycDecision({userId, action, tier, actor, notes, key})`.
- **Function installed:** calls `apply_kyc_decision` (7 named arguments, contract checked against the migration text: identical set and count). One database transaction locks `profiles` then `kyc_profiles`, writes both and the `kyc_actions` audit row, idempotent by key (the same key returns the stored outcome, nothing is written again), never downgrades on a self-serve verification, reports `diverged_needs_sync` instead of claiming success.
- **Function not installed (Chiuba-dev today):** a CHECKED sequential fallback (every write's error is read; `verify_cleared` also repairs a profiles copy that lags the record, the retry the old code could never do). It is NOT atomic across tables; it is a transitional safety net so the routes never report success over a failed write while the migration awaits approval.
- **Organisation id:** must be a uuid (`CHIUBA_ORG_ID`, already validated at boot); otherwise the decision fails loudly and nothing is granted.
- **Alert line:** `[KYC_DECISION][ALERT] ...` on every failure or divergence (there is still no alert channel: KYC-17).

## 2. The four sites
| Site | Before (verified in code) | After (Stage 2) | Key | Route-level test |
|---|---|---|---|---|
| S1 `auth.ts` verify cleared | `Promise.all` of `kyc_profiles` upsert and `profiles` update, errors ignored; event and reward fired regardless; retry blocked by `identityVerified` early exit | `applyKycDecision(verify_cleared, tier 1)`; error to 500 `KYC_DECISION_FAILED` (nothing announced); `diverged` to 409 `IDENTITY_UNDER_REVIEW`; the identity event and reward only when the decision CHANGED state | `kyc-verify:<user>:<BVN|NIN>` | success; failed decision then retry (no second provider call, no second account, tier granted once); divergence; replay; crash gap; fallback success and failure; non-uuid org id; two simultaneous requests |
| S2 `auth.ts` sanctions hold | same unchecked pair | `applyKycDecision(sanctions_hold)`: status only, tier untouched; no completed event, no reward; customer still sees the normal answer | `kyc-hold:<user>:<providerReference>` | sanctions hold test |
| S3 `admin.ts` approve | `Promise.all` of three writes (two tables and `kyc_actions`), errors ignored, events fired regardless | `applyKycDecision(approve, tier, actor, notes)`; 500 on failure; 409 on divergence; `kyc_approved` and tier events only for a NEW decision (not a replay); `review_kyc` check and `logAdminAction` unchanged | `kyc-approve:<user>:<requestId>` (client `requestId`, else administrator, tier and the current minute) | 7 tests |
| S4 `admin.ts` reject | same | `applyKycDecision(reject, notes mandatory)` | `kyc-reject:<user>:<requestId>` | 2 tests |
Also changed in `verify-identity`: the identity evidence (`bvn_checks`/`nin_checks` row, `profiles` hash) is now written FIRST, checked and idempotent (a retry never inserts a second check row); the verification flag is written next (unchanged); a customer whose flag exists but whose decision or evidence is missing is FINISHED on the next call without a second billed provider check (the early exit now requires `kycStepComplete`).

## 3. What each requirement of the Stage 2 brief is backed by
| Requirement | Evidence |
|---|---|
| no partial success between KYC and profile updates | function: one transaction (OW-69 E1-E4 on the current baseline: either write failing, a database timeout, and a retry: full rollback and a clean retry); routes: decision failure surfaces an error |
| no record reports a different tier from another | G1/G2 concurrency: tables always agree; no new divergence created by the whole run (see section 5) |
| failed operations leave no misleading success | route tests: 500 and no event, no reward, no tier |
| concurrent or repeated requests cannot create conflicting outcomes | OW-69 G1 (10 concurrent verifications: one audit row), G2 (5 approves racing 5 rejects: tables agree, 10 audit rows); route test with two simultaneous requests |
| audit history | `kyc_actions` row per decision with before and after tier and status and the key (function); admin audit unchanged |
| every route uses the process | the four sites; no other writer of `kyc_tier`/`kyc_status` exists in `backend/src` (searched: only these four) and the SQL functions `create_user_onboarding` (initial tier 0 rows) and `delete_user_account` run as owner |

## 4. The three historical divergent profiles versus the 225 ZZ_TEST rows (read-only evidence, no repair)
| Group | Count | Shape | Real or seeded | Evidence |
|---|---|---|---|---|
| Historical | 3 | `kyc_profiles` tier 1 `tier1_verified`; `profiles` tier 0 `pending` | mock-provider accounts ("MOCK VERIFIED USER"), created 2026-07-15, balance 0, 0 transactions, no group memberships; not real customers (the provider is a mock) | query 2026-11-30; created before the claim registry |
| Seeded | 225 | `kyc_profiles` tier 0 `not_started`; `profiles` tier 1 | ZZ_TEST named test seeds, no verified identity flag, no hash | query |
| Vocabulary only | about 9,451 | `not_started` vs `pending` for the same tier 0 | normal: the two tables use different words for "not started" | query |
Authoritative source for limits: `kyc_profiles` (the Rule Engine reads it); `profiles` is the dashboard copy. Correct state for the 3: the record (`kyc_profiles`, verified) is the evidence; the copy should follow it. Proposed reconciliation: `apply_kyc_decision(user, 'sync_profile', NULL, actor, org, reason, key)` x3 after the function is installed (LR-021). **Not executed; requires approval.** The 225 are test seeds with no verification evidence: left as they are (excluded from monitors by the ZZ_TEST filter).

## 5. Residual limits (stated)
1. The function is NOT installed on Chiuba-dev; atomicity is proven on a restored copy of the database, not on Chiuba-dev, and the routes were exercised against a stub that mirrors the function's contract, not against a real database (GoTrue is needed for the verify route; not available locally). Status: IMPLEMENTED — NOT VERIFIED.
2. The checked fallback is not atomic across tables.
3. Admin approve still has no evidence rule or four-eyes (KYC-04, later stage); service_role can still write tiers directly until the lock (deferred by design).
4. `account_created` can still be emitted more than once on a resumed run (outside the identity events; recorded).

## Addendum (2026-11-30, completion pass)
Fallback decision D-S2-1: `nonAtomicFallbackAllowed()` permits the sequential fallback only when `APP_ENV` is exactly `development` and `NODE_ENV` is not `production`; production, staging and unset fail closed (500 `KYC_DECISION_FAILED`, alert, no write, no event, no reward); with the function installed the environment is irrelevant (tests: 5 self-serve, 2 admin). To be deleted after A-1 and A-9. A-5 plan (the three accounts, with the permission effect through `groupMigration.ts` and the overlap with two held conflicts) is in `CHIUBA_KYC_STAGE2_REPAIR_AND_APPROVAL_PLANS.md`. Status unchanged: IMPLEMENTED — NOT VERIFIED.
