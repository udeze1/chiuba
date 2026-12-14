# Chiuba Phase 1 closeout (2026-11-29)

Executed exactly the founder's approvals. Local commits only; nothing pushed, merged or deployed; no hosted write.

## A. Pillar 4 commit
Branch `pillar4/payout-clarity`, commit **ed99a27** (parent c221379). Staged list verified before committing (6 paths, 0 others): `backend/scripts/payout_backlog_review.ts` (A), `backend/src/lib/payoutBacklog.ts` (A), `backend/src/lib/payoutEngine.ts` (M, +7), `backend/tests/groupSavings/payout-backlog.test.ts` (A), `backend/tests/groupSavings/payout-freeze-transitions.live.test.ts` (A), `backend/tests/isolation-manifest.json` (M, +2). 290 insertions. Test run before commit: payout-backlog 6/6 passed (live suites were already verified earlier: freeze transitions 4/4, regressions 26/26). Worktree clean afterwards.

## B. Pillar 5 commit (B1)
Branch `pillar5/default-handling`, commit **531f5b3** (parent c221379). Staged list verified (6 paths): `backend/src/lib/groupMembership.ts` (M, +14), `backend/tests/groupSavings/default-handling-repro.live.test.ts` (A), `backend/tests/groupSavings/member-removal-atomic.live.test.ts` (A), `backend/tests/isolation-manifest.json` (M, +2), `supabase/proposed/20261201100000_remove_member_atomic.sql` (A), `supabase/proposed/20261201100000_remove_member_atomic.down.sql` (A). 296 insertions. The commit message records that the repro test deliberately characterises current defective behaviour (FI-045 to FI-048) and must be updated when the approved policies change that behaviour (Phase 3). No new test run was needed (content identical to the reviewed state, verified 5/5 and 7/7 earlier). Worktree clean afterwards.

## C. Disposable database drops
For each, confirmed exact name, owner postgres, not a template, 0 active connections, test-only contents, dropped only that database, and verified it no longer exists.
- `opfund_verify_p5`: 196 public tables, 401 test users, 0 non-ZZ groups. DROPPED, verified absent.
- `opfund_verify_p4w`: 195 public tables, 9,689 test-origin users, 12 non-ZZ groups (copied from the Chiuba-dev backup, which is development data; this was a restore created for the Pillar 4 CLI tests, as recorded). DROPPED, verified absent.
Remaining databases untouched: opfund_verify_ow90base, opfund_verify_ow90w1, opfund_verify_ow94b1, ow94_bkp_schema_check_1 (plus postgres, template0, template1). Local Postgres stopped afterwards (0 postgres/postgrest processes); free disk 9.52 GB.

## Worktree status after closeout
Main tree `6ad0eba` untouched (91 modified, 3,206 untracked). Treasury c221379 (1 stray untracked folder), Pillar 3 1315b29 clean, Pillar 4 ed99a27 clean, Pillar 5 531f5b3 clean, Pillar 6 c221379 clean.

## Unexpected issues
None. One note: p4w contained 12 non-ZZ groups, which were copies of development-data groups, not customer data; the approval named exactly this database. 

## Phase 1 exit conditions
All met. Phase 2 report: `CHIUBA_PHASE2_CONSOLIDATED_FOUNDER_DECISION_REPORT.md`.
