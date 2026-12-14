# Chiuba restart handover checkpoint, 2026-10-29

Written before the founder restarts the computer to free memory. HANDOVER ONLY: no database work was continued and no application behaviour was changed while writing it.
Labels: **[VERIFIED]** = observed in this session by running a command or reading the file. **[ASSUMPTION]** = believed but not checked this session.

## 1. Current status
- Freeze/unfreeze **Option A is implemented and tested** (HTTP 501 from both admin endpoints). [VERIFIED]
- The **phase is NOT complete**: no database-backed verification has run. The concurrency of the revised leadership-cap trigger is **unproven**. [VERIFIED]
- Nothing has been applied to Chiuba-dev or production. No commit, push or deploy. [VERIFIED]

## 2. Completed work
### Behaviour implemented
`POST /admin/groups/:groupId/freeze` and `/unfreeze` (`backend/src/routes/admin.ts`) check the `freeze_group` permission (403 without it), then return
`501 {"error":"Group freeze and unfreeze are not available yet; no change was made","code":"not_implemented"}` BEFORE any database read or write: no group status change,
no `group_admin_state` / `group_admin_actions` row, no admin-action log, no notification event, no stability signal. The unused `checkGroupReactivationCap` import was removed from the route
(the helper itself remains in `groupLimits.ts` and is still tested). `backend/src/lib/groupFreeze.ts` exists but is **called by nothing**; `docs/proposed-patches/06-adminGroupFreeze.patch` is **not applied**.
Consequence: `/unfreeze` was the only route that could revive a dissolved group; it no longer does. The DB trigger `trg_enforce_leadership_cap_on_group_revival` (in the unapplied migration) is the guard for any other revival.

### Files changed THIS phase (since the previous checkpoint of the session)
| File | Change |
|---|---|
| `backend/src/routes/admin.ts` | freeze/unfreeze handlers replaced with permission check + 501; import trimmed. Backup of the previous version: `~/chiuba-tools/admin.ts.pre-optionA` |
| `backend/tests/groupSavings/group-freeze-unavailable.isolated.test.ts` | NEW, 16 tests |
| `backend/tests/groupSavings/leadership-live-groups.isolated.test.ts` | route-level reactivation tests removed (they assumed unfreeze could revive a group); helper tests kept |
| `backend/tests/groupSavings/leadership-cap.live.test.ts` | live freeze section rewritten: F1/F2 characterization kept; module tests replaced by a real-router 501 + unchanged-snapshot test; `groupFreeze` import removed. PREPARED, NOT RUN |
| `backend/tests/isolation-manifest.json` | registered the new isolated test |
| `docs/ADMIN_GROUP_FREEZE_PROPOSAL.md` | status header = DECIDED Option A; new section 7 (deferred overdue-cycle policy, five open questions) |
| `docs/GROUP_ADMISSION_MIGRATION_RENEWAL_IMPLEMENTATION.md` | new section 17 (Option A, DB-session status) |
| `~/chiuba-tools/rehearsal_setup_leadership.sh` | NEW restore script (outside the repo), not run |
| `docs/CHIUBA_RESTART_HANDOVER_2026-10-29.md` | this file |

Earlier in the same overall effort (already in the working tree, uncommitted): `groupHealth.ts` (rotation-scoped payout term), `groupMembership.ts` (removal successor eligibility), `groupLimits.ts` (live-group count; untracked), `groupFreeze.ts` (untracked, unused), tests for each, sections 12-16 of the implementation record, `supabase/proposed/20261028150000_leadership_cap_guard.sql` + `.down.sql` (unapplied).
Baseline git status entry count: 95 at start of this phase (saved in `~/chiuba-tools/baseline-status-phase3.txt`), 96 now (the +1 is the new isolated test file; this handover adds one more). Most entries predate the phase and are unrelated user work. [VERIFIED]

### Tests executed and results [VERIFIED]
- `npx vitest run tests/groupSavings/group-freeze-unavailable.isolated.test.ts` (from `backend/`): 16/16 pass. Mutation check: with the old `admin.ts` temporarily swapped in, 14 of 16 fail; file restored byte-for-byte (`cmp`).
- With `leadership-live-groups.isolated.test.ts` and `group-freeze.isolated.test.ts`: all pass.
- Full isolated regression, `bash ~/chiuba-tools/run_isolated.sh` (batches of 6 files from the manifest, log `~/chiuba-tools/isolated.log`): **1,189 passed, 6 expected-fail, 0 failed** (previous: 1,176 / 6 / 0; difference = +16 new, -3 replaced). Includes the test-safety guard test.
- Typecheck: `npx tsc --noEmit -p .` in `backend/`: clean, exit 0. (Lint/build: `build` is `tsc`; no separate lint script was run. [ASSUMPTION that none exists beyond tsc; check package.json])
- Live test file transpiles (esbuild); it has not been executed.

## 3. Pending work (in this order)
1. Local database: fresh restore into a new directory; start PostgreSQL, PostgREST, proxy (local only).
2. Apply `supabase/proposed/20261028150000_leadership_cap_guard.sql` to the local copy ONLY; inspect both trigger definitions; test the `.down.sql` rollback and reapply.
3. Run, with `EXPECT_LEADERSHIP_GUARD=1`: **L1** (3 repeats), **L2** (3 repeats), **L3** (5 repeats), **D1a**, **D1b** (3 repeats), **D1c** (3 repeats) in `leadership-cap.live.test.ts`; record actual iteration counts.
4. The live freeze test in the same file (501 + unchanged snapshot; F1 -> 22P02, F2 -> 42P10).
5. **L4**: `tests/groupSavings/leader-succession.test.ts` (live) plus two added cases (top-ranked successor at the cap skipped under the trigger; none eligible -> group left leaderless).
6. **L5**: the legacy live suites + a full lifecycle with the trigger on (formation, admission, handover, activation, rotation/payout, leadership change and departure, dissolution, reactivation where permitted); keep both feature flags false.
7. Schema/types: regenerate from the local DB if tooling allows (Supabase CLI normally targets hosted; use a documented local alternative, e.g. `supabase gen types --db-url` against the local port or pg_dump comparison); compare with `supabase/schema.ts` and migrations; do not overwrite unrelated changes.
8. **Q1-Q3**: SQL is in section 15.4 of the implementation record (see also the 14.x text); run ONLY on the local copy; they are read-only SELECTs; record results.
9. Full isolated regression again + typecheck + final `git diff` review.
10. Chiuba-dev (`pjvspgmciblnmmulkena`): ONLY after everything above passes: read-only inspection of its migration history, compare with local, list the approved migrations absent there (expected: only the revised leadership-cap migration), apply only that via the project's migration process, verify triggers read-only. Stop and report on any discrepancy.
11. Final report in the format the founder requested; recommend (do not start) the next roadmap item.

## 4. Exact blocker
Insufficient free RAM (machine total 3.83 GB). Readings this session: 357, 456, 961, 790, then 709/663/667/791/704/701 MB, then 258-256 MB and 289 MB after the founder closed Chrome. Minimum needed: about 1 GB free and stable (PostgreSQL died twice earlier on this machine at similar levels). Disk is fine: 5.45 GB free on C:. The founder keeps VS Code open until the restart. Largest processes seen: claude 284 MB, VS Code (`old_Code`) 218/145 MB, Edge 132 MB, SystemSettings 125 MB, Chrome 98 MB, Defender 132 MB.

## 5. Restore instructions (DO NOT RUN until memory is confirmed)
- Script: `C:\Users\DELL\chiuba-tools\rehearsal_setup_leadership.sh` (Git Bash: `bash ~/chiuba-tools/rehearsal_setup_leadership.sh`). It is `rehearsal_setup.sh` with only these changes: data dir `rehearsal-data-2026-10-29-leadership`, logs `rehearsal_setup_leadership.log`, `rehearsal_pg_leadership.log`, `post_leadership.sql`. [VERIFIED by diff]
- Behaviour: refuses to run if the data dir exists; `initdb`, starts PostgreSQL on 127.0.0.1:54329, database `rehearsal`, creates the Supabase-like roles and a stub `auth` schema, restores pre-data, data (replica mode), fills `auth.users`, restores post-data, grants. It leaves PostgreSQL RUNNING afterwards. Run it in the background and watch its log; do not pipe `pg_ctl`.
- Backup: `C:\Users\DELL\chiuba-backups\chiuba-dev-public-2026-10-26.dump`, SHA-256 `5adeca2f2c2f3e40a829504ac3922aa71a1ecfd3524cb8bb47e067d438bd973a` (matches `chiuba-dev-public-2026-10-26.dump.sha256`; re-verified this session with `sha256sum`). Re-verify before restoring.
- Existing directories that MUST be preserved: `~/chiuba-tools/rehearsal-data`, `~/chiuba-tools/rehearsal-data.pre-recovery-bak`. Both use the same port and database name, so never run two clusters at once; the old one is stopped. [VERIFIED: no postgres process running at last check]
- After the restore, start the rest (local only): PostgREST `postgrest.exe postgrest.conf` from `~/chiuba-tools` with `~/chiuba-tools/pgsql/bin` on PATH (needs libpq; binary `postgrest/artifacts/postgrest-windows-x64/postgrest.exe`; port 54330; connects to `127.0.0.1:54329/rehearsal`); proxy `node rest_proxy.js` (port 54331, strips `/rest/v1`, auth shim). [ASSUMPTION about the exact launch lines; confirm from `postgrest.log`, `proxy.log` and earlier shell history in the session transcript `C:\Users\DELL\.claude\projects\C--Users-DELL-chiuba\c5fe8136-446e-430f-b37d-359fd7f87983.jsonl`]
- Live tests run through `~/chiuba-tools/run_live.sh <test files>` (sets SUPABASE_URL=http://127.0.0.1:54331, rehearsal keys, all mock modes, uses `vitest.live.config.ts`; `tests/setup.live.ts` refuses non-local addresses). Add `EXPECT_LEADERSHIP_GUARD=1` after the migration is applied.
- Migration apply (local only): `psql -h 127.0.0.1 -p 54329 -U postgres -d rehearsal -f supabase/proposed/20261028150000_leadership_cap_guard.sql` with `~/chiuba-tools/pgsql/bin` on PATH. Rollback: the `.down.sql` beside it. Q3 must show 0 existing triggers/functions first.

## 6. Approvals and boundaries
- Approved: local database session on a fresh isolated restore; Option A for freeze/unfreeze; deferral of the overdue-cycle policy (no due-date extension, no schedule/scoring change).
- Chiuba-dev (`pjvspgmciblnmmulkena`, from `backend/.env` SUPABASE_URL ref [VERIFIED]) synchronization approved ONLY after successful local verification and migration review, and only for the narrowly scoped leadership-cap migration (plus any other migration that genuinely belongs to this phase). No unrelated migrations, no reset/cleanup, no rewriting migration history.
- Production: nothing authorized (no migrations, deploys, settings, provider calls, writes).
- Do NOT apply patch 06 or wire `groupFreeze.ts`. Do not begin key rotation, production config, real VFD, reconciliation or Emergency Fund work.

## 7. Safety
`VFD_MOCK_MODE=true` (backend/.env line 5 [VERIFIED]); `ENABLE_GROUP_RENEWAL = false` and `ENABLE_GROUP_INVITATIONS = false` in `backend/src/config/groupSavingsConfig.ts` [VERIFIED]. Preserve backups (`~/chiuba-backups/*`), both rehearsal directories, and all unrelated working-tree changes. No commits, pushes, deployments, `git reset/stash/clean`, or real-provider calls. Never bypass `tests/setup.live.ts` or touch `backend/tests/guard/`. Never create fixtures in, or connect tests to, shared Chiuba-dev.

## 8. First actions after the restart
1. Check free memory several times over ~30 s (`(Get-CimInstance Win32_OperatingSystem).FreePhysicalMemory/1024`). Confirm no `postgres`, `postgrest` or the proxy `node rest_proxy.js` process is running.
2. If free memory is comfortably above 1 GB and stable: continue section 3 in order, step 1 first. Otherwise STOP and report the readings; do not start any database service.

## 9. Evidence and commands (from this session)
- Baseline: `git branch --show-current` -> `expo-sdk-57-upgrade`; 95 status entries; `sha256sum` of the dump as above.
- Tests: from `backend/`: `npx vitest run tests/groupSavings/group-freeze-unavailable.isolated.test.ts tests/groupSavings/leadership-live-groups.isolated.test.ts tests/groupSavings/group-freeze.isolated.test.ts`; full: `bash ~/chiuba-tools/run_isolated.sh`; typecheck: `npx tsc --noEmit -p .`.
- Migration files: `supabase/proposed/20261028150000_leadership_cap_guard.sql` (functions `enforce_leadership_cap`, `enforce_leadership_cap_on_group_revival`; triggers `trg_enforce_leadership_cap` on `group_members`, `trg_enforce_leadership_cap_on_group_revival` on `groups`) and `.down.sql`. Names match Q3. [VERIFIED by grep]
- Chiuba-dev already has the three 2026-10-28 migrations (`admit_member_atomic`, invitation links, rotations) per the implementation record. [ASSUMPTION carried from the record; re-verify read-only before any hosted step]
- Verified facts: everything marked [VERIFIED] above. Assumptions: launch lines for PostgREST/proxy, absence of a lint script, Chiuba-dev migration list.
- Not yet verified by any run: the revised trigger's multi-connection behaviour; the live freeze test; L1-L5; D1a-c; types regeneration; Q1-Q3 results.

## 10. Instructions for the next Claude session
Read this file first. Then run `git status`, `git branch --show-current`, and check that the files listed in section 2 exist and match the described behaviour (`admin.ts` freeze/unfreeze return 501; `groupFreeze.ts` unused; patch 06 unapplied; flags false). Do not trust this handover blindly and do not redo completed work. Check section 8, then resume from the first incomplete step in section 3. Report honestly: only claim a check passed if you ran it and captured the result.
