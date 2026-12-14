# Chiuba Phase 1: Tier 0 verification and housekeeping (2026-11-29)

Read-only throughout: no worktree was modified, nothing was staged or committed, no migration or database write, no provider call. Hosted queries were read-only SELECTs on Chiuba-dev (development; history 249 rows, latest `20261129100000`). Temporary comparison copies were made only under the scratch directory.

## 1.1 Worktree inventory (verified)
| Path | Branch | HEAD | Parent | Staged | Modified | Untracked |
|---|---|---|---|---|---|---|
| `C:\Users\DELL\chiuba` | `expo-sdk-57-upgrade` | `6ad0eba` | `396f25e` | 0 | **91 tracked files** | **3,206 files** |
| `chiuba-treasury` | `treasury/phase-verification` | `c221379` | `8d50df2` | 0 | 0 | 1 (stray probe-result folder, deliberately uncommitted) |
| `chiuba-pillar3` | `pillar3/paid-contribution-guard` | `1315b29` | `e0330f0` | 0 | 0 | 0 |
| `chiuba-pillar4` | `pillar4/payout-clarity` | `c221379` | `8d50df2` | 0 | 2 | 4 |
| `chiuba-pillar5` | `pillar5/default-handling` | `c221379` | `8d50df2` | 0 | 2 | 4 |
| `chiuba-pillar6` | `pillar6/support-disputes` | `c221379` | `8d50df2` | 0 | 0 | 0 |
Parent chain: `1315b29` then `e0330f0` then `c221379` then `8d50df2` (OW-94) then `9ab9a23` (OW-90) then `6957b68` then `c0fc518` (R-01) then `396f25e` (common ancestor with the main tree, 2026-11-21); the main tree continues from `396f25e` with `6ad0eba` (website).
**Correction of an earlier figure:** "1,124 uncommitted files" was the number of lines of `git status --short`, which collapses untracked folders; the real count is 91 modified tracked files plus 3,206 untracked files (mostly documentation and evidence, plus 37 code, test and migration-proposal files that the release lineage does not contain, see 1.4).

## 1.2 Review of the Pillar 4 and Pillar 5 uncommitted changes
### Pillar 4 (`chiuba-pillar4`, 6 files)
| File | What and why | Tests | Migration or financial behaviour | Dependency | Safe to commit locally | Concern |
|---|---|---|---|---|---|---|
| `backend/src/lib/payoutEngine.ts` (+7) | When the recipient wallet lookup finds no active wallet, re-evaluate the payout hold before answering "wallet not found" (FI-041: a wallet frozen between the two checks) | `payout-freeze-transitions.live` T2 fails on the old code and passes; payout-hold 10/10; payout, freeze and rotation suites 26/26; crash windows 26/26 | Adjacent to money movement but it only REFUSES a payout earlier (before pool, Emergency Fund and ledger); no migration | existing `payoutHold` and the installed `group_payout_holds` table | Yes | Not deployed anywhere; FI-044 (lease order) deliberately untouched |
| `backend/tests/isolation-manifest.json` (+2 lines) | Registers the two new test files | n/a | none | shared file (conflict risk with Pillars 3 and 5) | Yes | Expect a textual conflict at integration |
| `backend/src/lib/payoutBacklog.ts` (new, 88 lines) | Read-only classifier of pending payouts from ledger evidence | pure rules 6/6; on a restored copy of real data it returned 36 / 18 / 2 exactly as measured by SQL, with a before-and-after proof that nothing changed | READ-ONLY: it never writes | `supabase` client | Yes | Needs a runtime to be useful |
| `backend/scripts/payout_backlog_review.ts` (new, 18 lines) | Command to run the classifier; `--project-ref` guard; prints counts and ids only | exercised on the restored copy | read-only | the library above | Yes | run manually only |
| `backend/tests/groupSavings/payout-backlog.test.ts` (new, 38 lines) | Pure rules for the classifier | 6/6 | none | the library | Yes | none |
| `backend/tests/groupSavings/payout-freeze-transitions.live.test.ts` (new, 137 lines) | Live disposable scenarios: queued then frozen, race, frozen after money moved, never skipped | 4/4 | none (disposable only) | needs the stack on a disposable database | Yes | its fixtures already carry a matching contribution transaction (compatible with the Pillar 3 guard) |
**Unresolved concern:** none blocking. **Approval request A (Pillar 4):** commit locally, no push, exactly these six paths: `backend/src/lib/payoutEngine.ts`, `backend/tests/isolation-manifest.json`, `backend/src/lib/payoutBacklog.ts`, `backend/scripts/payout_backlog_review.ts`, `backend/tests/groupSavings/payout-backlog.test.ts`, `backend/tests/groupSavings/payout-freeze-transitions.live.test.ts`; message "Pillar 4: re-check the payout hold when the recipient wallet is restricted between checks (FI-041); read-only pending-payout classifier"; nothing else staged.

### Pillar 5 (`chiuba-pillar5`, 6 files)
| File | What and why | Tests | Migration or financial behaviour | Dependency | Safe to commit locally | Concern |
|---|---|---|---|---|---|---|
| `backend/src/lib/groupMembership.ts` (+14) | Non-leader removal calls the atomic function, with the old two-write path as fallback when the function is absent; announcements only for the call that won (FI-048) | `member-removal-atomic.live` 5/5 with the function installed; repro suite 7/7 on the fallback; isolated 29/29 and 14/14 | Group counts only; no money; relies on migration `20261201100000` for the fix | the function (NOT installed anywhere) and a schema-cache refresh after install | Yes | Until the migration is installed the defect remains (fallback) |
| `backend/tests/isolation-manifest.json` (+2 lines) | Registers the two new live tests | n/a | none | shared file | Yes | textual conflict expected |
| `supabase/proposed/20261201100000_remove_member_atomic.sql` (new) sha256 `0ef50a1525fe8ec586207b4662f35c1596120e49228c57e0fbcd854b62617fd1` | One function: locks group then member, refuses a leader, no-op on replay, updates member and both counters in one transaction; service_role only | 5 tests above | Migration (proposed, not installed); no data touched | none | Yes (proposed folder only) | needs backup and approval before any hosted install |
| `supabase/proposed/20261201100000_remove_member_atomic.down.sql` (new) sha256 `965e2beaf8c3cd5d56a43554be30a139b033125bbaa1e1dda132bab6b4819fb3` | Drops that function only | n/a | rollback | none | Yes | none |
| `backend/tests/groupSavings/member-removal-atomic.live.test.ts` (new, 78 lines) | Tests for the fix | 5/5 | none | needs the function installed on the disposable database | Yes | none |
| `backend/tests/groupSavings/default-handling-repro.live.test.ts` (new, 172 lines) | Reproduces FI-045 to FI-048 | 7/7 | none | disposable stack | **Founder choice** | Several assertions PIN the current defective behaviour (stall, recovered miss passed over, excused miss still removed). They pass today and will FAIL once the Pillar 5 decisions are implemented, so they must be converted in Phase 3. Committing them now preserves the reproduction evidence but a green test that asserts a defect can mislead |
**Correction:** an earlier note listed the two migration hashes the wrong way round (corrected above and in the registers).
**Approval request B (Pillar 5):** commit locally, no push. Option B1 (recommended): all six paths, with the repro test's header stating that it characterises current behaviour and will be converted. Option B2: commit five paths and keep the repro test uncommitted until Phase 3. Exact paths: `backend/src/lib/groupMembership.ts`, `backend/tests/isolation-manifest.json`, `backend/tests/groupSavings/member-removal-atomic.live.test.ts`, `supabase/proposed/20261201100000_remove_member_atomic.sql`, `supabase/proposed/20261201100000_remove_member_atomic.down.sql` (+ `backend/tests/groupSavings/default-handling-repro.live.test.ts` for B1); message "Pillar 5: atomic non-leader removal with fallback (FI-048), proposed migration 20261201100000, characterisation tests for FI-045 to FI-048".
**No commit was made.** Both approvals are separate and still awaiting the founder.

## 1.3 Publication and merge strategy (plan; nothing created or pushed)
- **Branch:** a new local branch `integration/release-candidate-1` created from `1315b29` (the tip of the committed lineage, which already contains Treasury and Pillar 3). The main worktree, every pillar branch and every original commit stay untouched; the main tree's 91 modified and 3,206 untracked files are never overwritten (integration happens in a separate worktree).
- **Order (Phase 5):** (1) lineage tip as the base (Treasury `c221379`, Pillar 3 `e0330f0` and `1315b29`); (2) Pillar 4 commit; (3) Pillar 5 commit; (4) Pillar 6 changes (none yet); (5) the founder's main-tree-only work as its own reviewed commits (see 1.4), not mixed with the pillar work.
- **Method:** cherry-pick or merge one workstream at a time onto the integration branch; after each: type-check, isolated suites, the focused live suites on a restored database, financial invariants; record hashes; stop on any regression.
- **Publication:** no push of anything. Before any push, a history secret scan of the 98 commits ahead of `origin/master` (D-MF-57, D-MF-58: do not publish merely to publish two OW-90 commits); never push to `origin/master`; a separate, explicit push approval per branch.

## 1.4 Shared-file three-way comparisons (against the true common ancestor `396f25e`; temporary copies only)
| File | Changed in lineage (lines) | Changed in main (lines) | Three-way result | Resolution rule |
|---|---|---|---|---|
| `routes/auth.ts` | 0 | 104 | clean, 0 conflicts | take main's version (only the founder's work changed it). Requires main-only `lib/emailChange.ts` |
| `lib/forwardedUserRpc.ts` | 0 | 3 | clean | take main's (adds a `rejected` result kind for database guards) |
| `lib/env.ts` | 23 | 0 | clean | take lineage (R-01 organisation-uuid contract) |
| `lib/productionReadinessGate.ts` | 1 | 0 | clean | take lineage |
| `routes/adminStaff.ts` | 7 | 158 | **4 conflicts** | main's version is a superset: it already contains all three lineage A1 refusals (the frozen-debit permission and role checks, verified present) and adds fail-closed policy lookup and forwarded-identity calls; take main's and re-run the staff and frozen-debit tests |
| `lib/audit.ts` | 10 | 9 | 2 conflicts | take LINEAGE: it holds the OW-94 wrapper, which is installed on Chiuba-dev; main's older direct call to `evidence_record_failure` is what OW-94 replaced |
| `lib/treasury.ts` | 204 | 118 | 1 conflict | take LINEAGE (OW-90 worker, then the Treasury single writer); main holds only the older baseline |
| `routes/admin.ts` | 369 | 366 | 1 conflict (an import line) | take lineage (adds the gated suspense-refund route import); main's other differences are the same earlier uncommitted edits already in the lineage |
| `tests/isolation-manifest.json` | 74 | 63 | 4 conflicts | keep every valid addition from every branch (Pillars 3, 4, 5 and the lineage); resolve by union, then verify every listed file exists |
Earlier statements that "the main tree is older" were too coarse: it is newer for identity and staff work, older for Treasury, audit and R-01 configuration. **Main-only code that the lineage lacks (37 files in code, tests, scripts and proposals):** `lib/emailChange.ts` (verified email change, needed by `auth.ts`), two security tests (`change-email-verified.isolated`, `staff-reads-hardening.isolated`), one probe script, and 33 proposed SQL files (older proposals). These are the founder's work and must be brought in deliberately and tested; nothing was merged.

## 1.5 Read-only migration re-validation (hosted history plus actual objects)
| Proposal | Finding (objects checked on Chiuba-dev) | Verdict |
|---|---|---|
| `20261117100000` transactions privilege boundary | service_role already cannot DELETE, TRUNCATE or table-update `transactions`, can UPDATE exactly `metadata, reference, settlement_batch_id, status, updated_at`, and the truncate trigger exists | **ALREADY IN EFFECT (superseded in practice)**: drop from the plan; no install needed |
| `20261119120000` success-requires-ledger for fee-like types | the installed guard already covers fee, fee_reversal, reversal, refund AND reward; the reviewed proposal deliberately excluded reward | **SUPERSEDED, and the installed guard is STRICTER than the reviewed design**: new finding to verify, that `referrals.ts` reopening a failed reward before posting is not refused by the installed guard (possible referral-reward failure) |
| `20261113120000` operating account controls | `operating_policy` does not exist; the proposal's transaction-type list is the hosted list plus `operating_funding`; nothing would be removed | **STILL VALID, NOT installed**; needs its own review of the D-MF-29 rules and approval |
| `20261118130000` transaction evidence guard | the facts guard exists (installed under `20261119110000`); `payment_references` and `transaction_attempts` already have exactly the proposed column-level UPDATE grants and no DELETE | **ALREADY IN EFFECT (superseded by `20261119110000`)**: drop from the plan |
| `20261113100000` notification priority rank | column `priority_rank` absent | **STILL VALID, NOT installed**; touches the frozen notification platform; needs your approval (OW-41) |
| `20261118100000` and `20261118100500` KYC pair | `apply_kyc_decision` absent, new `kyc_actions` columns absent, service_role can still write KYC tier directly | **STILL VALID, NOT installed**; deferred by D-MF-42; the second file must never be applied before the route change |
| `20261120100000` (Option A) | not installed (Option B `20261120110000` is) | **NEVER APPLY** |
| `20261126130000_frozen_debit_role_seed` | a data seed (one role, nobody assigned) sharing its version with the installed `20261126130000_frozen_debit_authority_identity` | **NEEDS A NEW VERSION NUMBER** before it can ever be tracked; not installed |
Other items: hosted version `20261120130000` is named `fee_like_insert_guard.down` but the guard trigger `trg_transactions_fee_like_insert` exists on `transactions`: only the history NAME is wrong (a repair of the name is a history edit and needs its own approval). The six migrations the inventory still lists as proposed (`20261116130000`, `20261117110000`, `20261117120000`, `20261117140000`, `20261117150000`, `20261117160000`) are recorded in hosted history and their objects exist (suspense index present; the balance-check, transfer, status-transition, monitor and frozen-account functions present); the inventory correction note stands. Nothing was executed; `20261120100000` was not touched.

## 1.6 Disposable databases
`opfund_verify_p5`: owner `postgres`, not a template, 0 connections, 27 MB, created 2026-11-29 12:59 by me for Pillar 5 as a clone of the protected `opfund_verify_ow94b1` (which was only a template and not modified); holds 113 groups of which 86 are `ZZ_P5` test groups and none is real, 401 test users, the proposed function installed for the disposable tests; no protected or customer data. **Not dropped: awaiting the founder's separate approval of the exact name.** One more disposable database exists and also awaits approval: `opfund_verify_p4w` (188 MB, a restore of the backup created for the Pillar 4 CLI-path tests, owner `postgres`, 0 connections). The four protected databases are untouched.

## Corrections made during this phase (append-only where a register)
The Pillar 5 migration hashes were recorded swapped (fixed in the three draft documents and appended to the Outstanding Work Register); the "1,124 uncommitted files" figure and the "main tree is older" simplification are corrected here.

## Exit conditions
- All worktrees inventoried: **met**.
- Pillar 4 and Pillar 5 changes reviewed: **met**.
- Local commit approvals: **awaiting the founder** (requests A and B above; B has a B1 or B2 choice).
- Publication and merge strategy documented: **met**.
- Older migration proposals re-validated: **met** (read-only).
- Inventory conflicts documented: **met**.
- Disposable database decision: **awaiting the founder** (`opfund_verify_p5`, and `opfund_verify_p4w`).
**Phase 2 does not start until the Tier 0 decisions are given.**
