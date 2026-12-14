# Stage 3 final verification report (read-only, 2026-11-29)

No migration was applied, no history repaired, no hosted write, no provider call, no commit, push or deployment, no file deleted or renamed, no pillar worktree modified. Only SELECT queries and source reads. No secrets printed.

## Deliverables (in `C:\Users\DELL\chiuba\docs\`)
`CHIUBA_71_MIGRATION_EFFECT_VERIFICATION.md`, `CHIUBA_RLS_POLICY_RECONCILIATION.md`, `CHIUBA_PAYMENT_REFERENCES_UNIQUE_INDEX_ASSESSMENT.md`, `CHIUBA_MIGRATION_HISTORY_NAME_ANOMALY.md`, `CHIUBA_FINAL_INSTALLATION_READINESS_REGISTER.md`, and this report.

## Findings
| Area | Result |
|---|---|
| 71 history-only installs | All 71 individually tested against the live catalog and data: **70 EFFECT VERIFIED, 1 PARTIALLY VERIFIED** (the 2026-10-01 liveness backfill: 5 of 9,688 rows not marked; expected for a one-time update; KYC-adjacent, left to Stage 6). None superseded, absent or blocked. Limit: seed VALUES and full function bodies were not compared |
| RLS | 195 of 195 tables have RLS on; 365 hosted policies equal the expected source (baseline plus later migrations plus the OW-90 policy); 0 source-only, 0 hosted-only; API roles hold **zero** table grants; the app uses no direct table access. Five low or low-to-medium residual items (S-1 to S-5), none affecting the six candidates. Limit: policies reviewed by definition, not executed per role |
| payment_references index | **DEFER**: 200 rows, 0 duplicates, one row per transaction; the webhook code assumes uniqueness (`maybeSingle`) the database does not enforce; but real VFD reference semantics are unknown, so the right scope (provider+reference or per transaction) cannot be fixed yet. Not needed by any candidate |
| History-name anomaly 20261120130000 | The history row stores the **rollback text and name**, while the database holds the **up effect** (trigger present, broadened guard). No functional impact; CLI matches by version. One hazard: a future `migration fetch` would regenerate the rollback as the migration. Disposition: leave unchanged; optional separately approved re-record |
| Six candidates | All six confirmed **ABSENT and still necessary**; hashes recomputed and unchanged; data preconditions satisfied; no RLS change by any; application code present and committed (not integrated, not deployed). **Correction:** step 3 (`treasury_event_gaps_extended`) has no schema dependency on step 2. Steps 6 and 7 have no dependency and move into the first (database-only) installation session |
| New dependency from the 71 | none |

## Are Stages 1 to 3 fully complete?
**Yes, for their stated exit conditions:** every migration-like file is classified with evidence; the migration-to-implementation mapping exists; the installation plan has exact files, hashes, order, approval boundaries and verification; and the previously open verification gaps (71 history-only, RLS, index, history name) are closed or carried with an owner. Remaining uncertainty is stated as limits, not hidden: seed values, per-role policy execution, and the 5 KYC-adjacent rows.

## Can Stage 4 safely begin?
- **Session A (database-only: 20261117130000, 20261118110000, 20261129110000, 20261130100000, 20261201100000): YES, once the founder (1) chooses the backup approach (re-verify BKP-2026-11-28-02 or take a new one) and (2) gives an exact-file approval for each file.** No technical blocker remains for these five. Their application compatibility and end-to-end behaviour cannot be proven through a running backend because none exists; they can be proven on disposable databases (already done) and by catalog checks.
- **Step B1 (20261118110500): NO.** It needs the integration branch, a runtime and a deployed backend containing c221379.
- The 36-payout SQL stays a separate operational track with its own approval.
- Customer-facing and launch claims remain unchanged: financial integrity and money movement are NOT closed; no pillar meets its closure evidence requirement.

## What I need from the founder
1. Backup approach for session A.
2. Approval of the exact files for session A (one decision per file), when ready.
3. Whether to proceed with the integration branch and runtime choice now, since step B1 and all end-to-end verification depend on them.

**Stopped. Stage 4 is not started.**
