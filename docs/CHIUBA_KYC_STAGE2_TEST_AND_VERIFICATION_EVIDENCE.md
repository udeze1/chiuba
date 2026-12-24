# KYC Stage 2 gap 6 — consolidated test and verification evidence (2026-11-30)

Existing evidence reviewed and preserved; only the two missing route tests below were added and run. Nothing was weakened or removed.

## 1. Preserved results (with their limits)
| Evidence | Result | Where | Limit |
|---|---|---|---|
| KYC regression batches | 103, 103, 67 passing (13 for the admin file inside the later batches) | `docs/evidence/money_movement_closure/kyc_stage2/regression_v2_*.txt` | isolated tests against a stub database |
| Self-service route tests (`onboarding-state.isolated.test.ts`) | previously 48; **now 50** after this pass (see 2) | working tree of `C:\Users\DELL\chiuba-integration` | stub that mirrors the function contract |
| Admin route tests (`kyc-admin-decision.isolated.test.ts`) | 13 passing | same | same; not yet in `tests/isolation-manifest.json` (A-4) |
| TypeScript | clean (exit 0) at the last full check; this pass changed only a test file | `regression_v2_*.txt` | re-run recommended once before commit |
| OW-69 on the current baseline | 45/45 | `ow60_followup_2026-11-17/ow69_kyc_atomic_tests_current_baseline_result.txt` | **reused disposable database, not a fresh restore**; earlier 44/45, 28/45, 44/45, 42/45 runs kept as history and explained as re-run artefacts |
| Identity concurrency | 14 accounts racing for one identifier: 1 claimed, 13 conflict; 6 repeats by one account: 1 claimed, 5 already_yours; second identifier for the holder: conflict | `claim_identity_concurrency_rerun.txt` | disposable restore |
| Event-race experiment and index draft test | race reproduced (2 rows); index refuses the duplicate; other event types unrestricted; rollback removes it | `event_uniqueness_experiment.txt`, `event_migration_draft_test.txt` | disposable restore; one harness fault described in the event-migration review |
| Contract check | 7 parameters and 5 actions of the function equal the route client's | `rpc_contract_check.txt` | static |

## 2. Gaps found and closed in this pass
1. **Event lookup unavailable** (the `events` read fails): new test. The customer still gets 201 with the decision recorded; NO identity event and NO reward are created by guesswork; the next call emits the completed event exactly once and rewards once; a third call adds nothing.
2. **Sanctions-held customer repeats the step**: new test. Normal "already verified" 200 with no tip-off, status stays `sanctions_review` at tier 0, no event, no reward.
Result: the file runs **50 passed (50)**. The fake database gained one switch (`eventsLookupFails`), reset before each test.

## 3. Coverage still missing (honest list)
- **Real routes against the installed function on Chiuba-dev** (A-9). Nothing substitutes for it.
- **Fresh-restore first-run 45/45** for OW-69 (needs a new disposable database; resources: about 4 GB free disk and several minutes of the local PostgreSQL; proposal only, requires approval).
- **Group-migration gate tests** for D-K13 (written only after the decision).
- **Real provider** behaviour (reference stability, response shapes): production API / VFD, KYC-15, out of reach.
- **Mutation-style check of the two new tests** was not run; the new route code paths they exercise were mutation-checked earlier.

## 4. Limitations that stand
The atomic function is not installed on Chiuba-dev. The real routes have not run against it. FI-013 and FI-026 remain IMPLEMENTED — NOT VERIFIED. No hosted migration or hosted financial write was performed. Production was never inspected.
