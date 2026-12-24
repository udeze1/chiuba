# Chiuba migration investigation completion report (2026-11-29)

Read-only throughout. No migration, history repair, operational SQL, hosted write, provider call, commit, push, merge, deletion or worktree change. Reports written to `C:\Users\DELL\chiuba\docs\`: `CHIUBA_COMPLETE_MIGRATION_INVENTORY.md`, `CHIUBA_MIGRATION_VS_HOSTED_SCHEMA_RECONCILIATION.md`, `CHIUBA_PHASE2_EXISTING_IMPLEMENTATION_REASSESSMENT.md`, `CHIUBA_CONTROLLED_INSTALLATION_SEQUENCE.md` and this report.

## Baseline verified
Main `expo-sdk-57-upgrade` 6ad0eba; Treasury c221379; Pillar 3 1315b29; Pillar 4 ed99a27; Pillar 5 531f5b3; Pillar 6 c221379; OW-94 8d50df2; OW-90 9ab9a23; R-01 c0fc518. Chiuba-dev: history 249 rows (latest 20261129100000), PostgreSQL 17.6; ledger 19,063, transactions 16,235, outcomes 1,821, payout holds 0: unchanged.

## Required statements
| Item | Result |
|---|---|
| Total migration-like SQL files discovered | **414** unique (dir and name) across all refs and nine worktrees: 250 in migrations/, 159 in proposed/, 5 baseline; 313 up files (250 + 36 stale copies + 19 proposed-only + 3 unversioned scripts + 5 baseline) and 101 down files. Plus 10 paths that existed in git history but are in no ref now (all explained) |
| Installed migrations | **249** (hosted history rows; every one has a file) |
| Uninstalled but necessary | **6**: 20261117130000, 20261118110000, 20261129110000, 20261118110500 (after the backend release), 20261130100000, 20261201100000 |
| Already implemented or superseded | **6** (retire): 20261026000000, 20261028000000, 20261117100000, 20261118130000, 20261119120000, 20261120120000; plus 36 stale duplicate copies in proposed/ |
| Obsolete | **1**: 20261120100000 (rejected option, NEVER APPLY) |
| Deferred, valid | **6**: 20261027000000, 20261113100000, 20261113120000, 20261118100000, 20261118100500, 20261126130000 role seed; plus the founder-held 20261104110000 (in migrations/, not in history) |
| Conflicting or anomalous versions | version collision 20261126130000 (two files); history name `20261120130000 fee_like_insert_guard.down` (name only, effect present); `20260702` cosmetic name; 2 stale duplicate pairs whose contents differ; the main tree holds an older Treasury rollback file than the lineage (lineage canonical) |
| Unresolved blockers | no hosted backend runtime (OW-91); fresh verified backup needed per install session (custody deferred, D-MF-61); VFD sandbox/webhook answers; device verification not done; UNVERIFIED items: 3 notification constraint names, 71 history-only installs, full RLS comparison |
| Unexplained migration leftovers | **none** (every file has a classification; two items are explicitly UNVERIFIED rather than explained) |

## Phase 2 findings
**Already fixed in code (all committed, none deployed or hosted-verified):** FI-041, FI-040 (client side), FI-048 (function not installed), the paid-contribution guard (trigger not installed), the P2-17 reward-path concern (resolved by single-transaction posting). **Partly or wholly pre-existing and installed:** the failure-attribution/exemption/evidence stack (tables installed, 0 rows, switches off), ticket-detail dispute display, due-soon/grace/overdue reminders, the API held-payout message.
**Still open:** FI-045/050 (rotation stall), FI-046 (resolver switched off), FI-047 (no auto-recording of platform causes, no grace pause), FI-049/051 (removal sequence proof and message), FI-038 (cycle upsert unresolved), FI-039 (refund vs contribution), FI-042 (56 pending payouts: 36 + 18 + 2), FI-043 (notification text) and FI-044, FI-052 and FI-056 (0 of 432 tickets linked), FI-053 (no reinstatement), FI-055 (support operations and "2-24 hours" text), the hosted Treasury installs (OW-70/85/97) and OW-90's runtime.

## Corrections this investigation made to earlier reports
The Phase 2 report said there was no way to excuse a miss (an attribution workflow exists), that removal had no reminder (reminders exist), that no screen shows a refund case (ticket detail does), and that the reward guard conflict needed a disposable test (resolved by design). Six "proposed" migrations are retired rather than installed. The Treasury file's columns are absent on `liquidity_events` (an earlier by-name count over-stated presence). These corrections are appended to the registers; the original Phase 2 report was not rewritten.

## Decisions that still genuinely require the founder
Policy: P2-01 (hold then shrink), P2-02 (switch on after observation), P2-03 and P2-04 (who confirms, which platform causes count automatically), P2-05 (message, reminder proof, 14 days), P2-07 (refund vs pool), P2-12 (the 18 and the 2), P2-13 (notification wording), P2-18, P2-19, P2-21 (support promise). Approvals (each exact-file and separate): the seven installation steps, the 36-payout execution, the integration branch, any push. Operational: backup custody, runtime, provider questions. P2-17 and P2-20 no longer need a policy decision.

## Exact next recommended action
Do NOT install anything yet. Next, in this order: (1) the founder answers the policy decisions that cannot be inferred (Group 1 first), reading the reassessment's "Corrections" first; (2) choose the runtime (OW-91), because the Treasury single-writer release and all hosted verification depend on it; (3) approve Phase 5 integration so a release candidate exists; (4) then, and only then, approve the installation sequence file by file in a single backed-up session. Until the runtime and integration exist, the installs for steps 4 and 5 cannot be completed.
