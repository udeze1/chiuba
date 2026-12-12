# Chiuba engineering integration map (2026-11-29, read-only inspection)

Nothing was modified to produce this map: git state, file lists and hosted history were read; no code, migration, database or worktree was changed. Chiuba-dev received read-only queries only (hosted history 249 rows, latest `20261129100000`, counter -578,579, ledger 19,063, transactions 16,235, operational outcomes 1,821, payout holds 0, obligation exemptions 0).

## 1. Worktrees and branches (actual state)
| Path | Branch | HEAD | Uncommitted | What it is |
|---|---|---|---|---|
| `C:\Users\DELL\chiuba` (main) | `expo-sdk-57-upgrade` | `6ad0eba` (website commit) | **1,124 files** | The founder's working tree. Diverges from the release lineage at `396f25e` (2026-11-21). Preserved untouched |
| `chiuba-r01-release` | `release/r01-money-integrity-candidate` | `c0fc518` (2026-11-24) | 0 | R-01 money-integrity release candidate: the committed form of the OW-58 to OW-92 work |
| `chiuba-ow90` | `ow90/treasury-outbox-atomicity` | `9ab9a23` | 0 | OW-90 outbox worker and migration records (on top of `c0fc518` via `6957b68`) |
| `chiuba-ow94` | `ow94/audit-failure-writer-restricted` | `8d50df2` | 1 (an untracked proposed copy) | OW-94 option B (installed on Chiuba-dev, history 249) |
| `chiuba-treasury` | `treasury/phase-verification` | `c221379` | 1 (a stray probe-result file, deliberately not committed) | Treasury: single counter writer, drift monitor, reversal gap detector, proposed migrations |
| `chiuba-pillar3` | `pillar3/paid-contribution-guard` | `1315b29` | 0 | Contribution guard (`e0330f0`) and FI-040 screen correction (`1315b29`), on top of Treasury |
| `chiuba-pillar4` | `pillar4/payout-clarity` | `c221379` | 6 | FI-041 fix, read-only classifier, tests (uncommitted) |
| `chiuba-pillar5` | `pillar5/default-handling` | `c221379` | 6 | FI-048 fix, reproduction and fix tests, proposed migration (uncommitted) |
| `chiuba-pillar6` | `pillar6/support-disputes` | `c221379` | 0 | Investigation only |
| `bl-wt` | detached | `dd1ab83` | 0 | Not part of this programme; left as is |

**Lineage (committed, local, unpushed):** `396f25e` then `c0fc518` (R-01) then `6957b68` (OW-90 worker) then `9ab9a23` then `8d50df2` (OW-94) then `c221379` (Treasury) then `1315b29` (Pillar 3 via `e0330f0`). Pillars 4, 5 and 6 branch from `c221379` in parallel, so they do NOT contain the Pillar 3 commits. The release lineage is 98 commits ahead of `origin/master` (D-MF-57); nothing has been pushed.

## 2. The main working tree versus the release lineage
Compared with `c221379`, the main tree's tracked source differs in only **8 files**: `lib/audit.ts`, `lib/env.ts`, `lib/forwardedUserRpc.ts`, `lib/productionReadinessGate.ts`, `lib/treasury.ts`, `routes/admin.ts`, `routes/adminStaff.ts`, `routes/auth.ts`. Direction: the main tree is OLDER for `treasury.ts`, `audit.ts`, `env.ts` (the R-01 organisation-uuid contract), `productionReadinessGate.ts`, `admin.ts`, and **differs in both directions for `adminStaff.ts` (90 lines added, 69 removed) and `auth.ts` (73 added, 31 removed)**: these two hold edits that are not in the lineage and need a deliberate three-way merge by someone who knows the intent (identity and staff-activation work). Everything else uncommitted in the main tree matches the lineage's committed content; 42 source files and 64 test files exist in the lineage as tracked but are untracked in the main tree. **Do not copy lineage files over the main tree**; integrate by merging, never by overwriting.

## 3. Classification of every relevant change
Legend: IL implemented locally, TL tested locally (disposable or isolated), CL committed locally, MP migration prepared, MA migration applied to Chiuba-dev, DP deployed, IV independently verified, AF awaiting founder approval, BL blocked by production API or infrastructure. "Deployed" is NO for everything: no hosted backend or app build exists.
| Change | IL | TL | CL | MP | MA | DP | IV | Status words |
|---|---|---|---|---|---|---|---|---|
| Treasury single counter writer, drift monitor, OW-97 detector (code and tests) | yes | yes (disposable restores, 47/47 etc.) | yes `c221379` | `20261117130000`, `20261118110000`, `20261129110000`, `20261118110500` | no | no | disposable only | AF (install order), needs backend release before phase 2 |
| OW-90 outbox (migrations `20261119100000`, `20261129100000`) | yes | yes | yes `6957b68`, `9ab9a23` | n/a | **yes** (history) | no (no runtime) | hosted A2 check passed once; worker not deployed | PARTIAL (needs approved runtime) |
| OW-94 audit wrapper `20261120110000` | yes | yes | yes `8d50df2` | n/a | **yes** | no | hosted wrapper check passed once | CLOSED (development scope) |
| Pillar 3 guard `20261130100000` | yes | yes (guard matrix 4/4, journeys 12/12, crash windows 26/26, atomic refund 18/18, evidence suites 67/67 both ways) | yes `e0330f0` | yes | no | no | disposable only | AF |
| FI-040 screen correction | yes | yes (11/11, no render test) | yes `1315b29` | n/a | n/a | no | not on a device | AF, device needed |
| FI-041 payout hold re-check | yes | yes (4/4 + regressions) | **no** (worktree) | n/a | `20261126100000` hold table is installed | no | disposable only | AF (include in release) |
| Pillar 4 classifier and tests | yes | yes | **no** | n/a | n/a | no | disposable restore | local only |
| Pillar 4 36-payout SQL v2 | yes | yes | in docs only (not git) | not a schema migration | no | n/a | disposable restores | AF |
| FI-048 atomic removal | yes | yes (10 tests) | **no** | `20261201100000` | no | no | disposable only | AF |
| Pillar 5 reproduction tests (FI-045 to 048) | yes | yes | **no** | n/a | n/a | n/a | disposable | local |
| Pillar 6 | none | n/a | n/a | n/a | atomic refund `20261118120000` installed earlier | no | n/a | investigation only; BL for operation (runtime) |
| Customer support operation, provider flows, webhooks | partly | isolated | partly | n/a | n/a | no | no | **BL: production API / infrastructure** |

## 4. Migration manifest
**Installed on Chiuba-dev (authoritative: hosted history, 48 versions from `20261110100000` to `20261129100000`):** audit foundation and operations, staff administration, evidence retention, money-integrity report, ledger integrity guards, EF debt integrity, provider reconciliation and webhook evidence, success-requires-ledger (`20261111160000`), test-origin marker, financial-integrity privilege boundary (`20261116120000`), platform suspense account (`20261116130000`), balance check and self-transfer guard (`20261117110000`, `20261117120000`), status transitions, integrity findings monitor, frozen-account guard (`20261117140000`, `20261117150000`, `20261117160000`), atomic chargeback refund (`20261118120000`), treasury event durability (`20261119100000`), transaction facts and reference guards (`20261119110000`, `20261119115000`), OW-94 wrapper (`20261120110000`), fee-like insert guard (recorded in history under the name `20261120130000 fee_like_insert_guard.down`: the guard trigger exists on `transactions`, the history NAME looks wrong), founder authority and staff identity (`20261121` to `20261123`), chargeback eligibility and original lock, atomic posting v2, account status authority, payout holds (`20261126100000`), frozen debit authority and requests, outward payment guards, activity metric functions, transaction origin, treasury outbox atomicity (`20261129100000`). Versions `20261101100000` to `20261109140000` are tracked locally; their hosted state was not re-read for this map (the held `20261104110000` is deliberately NOT installed).

**Prepared, NOT installed, ordered by dependency (all hosted installs use apply-then-repair, never `db push`, each after a fresh verified backup and exact-file approval):**
| Order | Version | Depends on | Notes |
|---|---|---|---|
| T1 | `20261117130000` treasury privilege boundary | none | sorts BEFORE installed `20261120110000` and `20261129100000`: out of order by design (precedent exists) |
| T2 | `20261118110000` treasury event model (file 8 phase 1) | T1 first | additive, re-applicable; rollback file revised (keeps OW-90's index); up file byte-identical to the original |
| T3 | `20261129110000` treasury gap detector extension | `20261129100000` (installed) | read-only function; schema cache must see it (a stale cache returns a missing-function error the code tolerates) |
| (release) | backend containing `c221379` | T1, T2 | the ONLY writer of the counter before phase 2 |
| T4 | `20261118110500` treasury phase 2 | T2 and the release | never before the release (a legacy writer would fail after inserting an event) |
| P3 | `20261130100000` contribution guard | none | trigger only; independent of Treasury; touches frozen Group Savings |
| P5 | `20261201100000` atomic non-leader removal | none | function only; app falls back if absent; schema cache must see it or the old path silently runs |
| OLD | `20261117100000` transactions privilege boundary; `20261119120000` success-requires-ledger for fee-like types; `20261113120000` operating-account controls; `20261118130000` transaction evidence guard; `20261113100000` notification priority rank; `20261118100000` and `20261118100500` KYC (deferred by D-MF-42) | **not re-validated** | do not approve from the old inventory; re-validate each against the current hosted schema first (DP-E5) |
| NEVER | `20261120100000` (Option A) | n/a | must never be applied with the installed Option B |
| NEVER (superseded) | `20261120120000` atomic posting v1 | n/a | hosted has `20261125100000` v2; confirm before discarding |
| CONFLICT | `20261126130000_frozen_debit_role_seed` | n/a | same version number as the installed `20261126130000_frozen_debit_authority_identity`; a version collision, needs renumbering before it can be tracked |
| HELD | `20261104110000` financial-identity dual runs | n/a | deliberately not installed (counsel); the reason `db push` is unsafe (OW-88) |

## 5. Application code that assumes a migration exists (and what happens if it does not)
- `treasury.ts` (c221379) calls `apply_treasury_event` (installed) and `treasury_event_gaps_extended` (T3; absent is tolerated). Phase 2 is NOT tolerated without the release.
- `payoutEngine.ts` and `payoutHold.ts` need `group_payout_holds` (installed). FI-041 changes only application logic.
- `groupMembership.ts` (Pillar 5) calls `remove_member_atomic` (P5; absent falls back to the old two-write path, which keeps the defect).
- Contribution writers conform to the P3 guard but do not call it; the client (FI-040) needs nothing.
- Resolver and exemption code need `group_obligation_events` and `group_obligation_exemptions` (installed; 0 exemptions).
- **Schema skew:** hosted `20261129100000` expects the OW-90 worker release; a backend older than `6957b68` can mark money correctly but cannot close treasury intents. No backend is deployed, so the skew is latent.

## 6. Schema-cache reloads
After installing any function (T3, P5) the REST layer's schema cache must be refreshed; on the disposable stack a restart was required and the app silently used the old path until then. On the hosted service the cache is expected to refresh after DDL, but this is NOT verified: after each install call the function once and treat a "function not found" answer as a stale cache. Triggers (P3) and constraint changes need no reload.

## 7. Duplicate or conflicting implementations
- **Duplicate files across worktrees:** the three Treasury up files exist as proposed copies in the main tree and in `chiuba-treasury`; byte-identical (sha256 `d13eaa3d...`, `bf17f2ce...`, `85e64cde...`); `chiuba-treasury` is the authoritative copy for the revised file 8 down file.
- **Same test manifest edited by three branches:** `backend/tests/isolation-manifest.json` is changed by Pillar 3, 4 and 5; Pillars 4 and 5 both insert after the same `payout-hold.live` line: expect a textual conflict (resolve by keeping every added line).
- **Overlapping behaviour:** the Pillar 3 guard and Pillar 4 and 5 tests insert contribution fixtures; Pillar 4 and 5 fixtures already include a matching contribution transaction, so they should pass under the guard (to be confirmed after integration). Pillar 3 changed `payout-hold.live.test.ts` and `emergency-fund-debt.test.ts` fixtures; Pillars 4 and 5 do not touch those files.
- **Conflicting documents:** see section 11.

## 8. What must be integrated together, and what must stay separate
**Together:** Treasury T1 to T4 with the backend release (`c221379`) as one controlled sequence; Pillar 3 commits (`e0330f0`, `1315b29`) with the contribution fixture updates (already in the commits); FI-041 with the payout code and its tests; FI-048 with its migration and fallback.
**Separate (own approval, own backup, own verification):** each hosted migration; the 36-payout SQL; any terminal closure (18 and 2); every policy-dependent change (Pillar 5 decisions, Pillar 6 links); the KYC pair and the older proposals; anything touching `adminStaff.ts` or `auth.ts` in the main tree.

## 9. Uncommitted work that must be preserved
Main tree 1,124 files (do not overwrite; its 8 differing files need a three-way merge); Pillar 4 (6 files) and Pillar 5 (6 files) worktrees; OW-94 untracked proposed copy; the Treasury stray probe file; docs under `docs/` (many are untracked in the main tree and are the records of this programme).

## 10. Regression tests required after integration (bounded, in this order)
1. `tsc` for backend and app. 2. Isolated suites (the manifest list). 3. Treasury: privilege script 57/57, compat, atomicity 27/27, ownership 12/12, drift 4/4, gap coverage 3/3 on a restored database. 4. Pillar 3: guard matrix 4/4, contribution and payout journeys 12/12, money-outcome 26/26, atomic refund 18/18, the three evidence suites with and without the guard. 5. Pillar 4: freeze transitions 4/4, payout-hold 10/10, backlog classifier. 6. Pillar 5: removal suites with the function installed and absent. 7. Existing known baselines unchanged: withdrawal-controls 3 failures, admin-reversal 1, EF-debt scenario 15, deadlock probe (all pre-existing). Each batch memory-bounded; no hosted run.

## 11. Inconsistencies and missing evidence found
| # | Conflict or gap | Authoritative evidence | Action |
|---|---|---|---|
| 1 | Migration inventory table marks six migrations as proposed that hosted history shows installed | Hosted history (read-only 2026-11-29) | Append a dated correction to the inventory; do not edit history |
| 2 | Pillar 4 custody document says no off-laptop copy exists and OneDrive is unauthorised; `OneDrive\ChiubaBackups` holds three older encrypted backups under the earlier approval (D-MF-59) | The files and D-MF-59 | Correction noted in the decision packet (DP-F1) and appended to the custody document and registers |
| 3 | Readiness register (Pillar 1) says "install the pending integrity migrations in the inventory order" | Section 4: most listed items are installed; the pending ones need re-validation | Wording corrected in the registers |
| 4 | Hosted history names the fee-like guard migration with a ".down" suffix | The guard trigger exists on `transactions` | Verify name only; no action |
| 5 | Two files share version `20261126130000` | Hosted tracks the identity one | Renumber the role seed before any install |
| 6 | Main tree differs from the lineage in 8 files, two in both directions | git diff | Three-way merge with the founder's intent |
| 7 | The real 36-payout file has not run through the hosted CLI path; backup restore never rehearsed on hosted | Package and custody records | Stated as limits, not claims |
| 8 | Pillar 5 and 6 evidence uses development data (mostly test-named groups) | Queries | Do not generalise counts to real members |


## Phase 1 corrections and results (2026-11-29, appended)
See `CHIUBA_PHASE1_TIER0_VERIFICATION_REPORT.md`. (1) The main tree holds 91 modified tracked files and 3,206 untracked files (the 1,124 figure was status lines). (2) Section 2 above is superseded by the three-way table in Phase 1 section 1.4: main is newer for identity and staff work (auth.ts, adminStaff.ts, forwardedUserRpc.ts plus the main-only emailChange.ts), the lineage is newer for audit.ts, treasury.ts, admin.ts, env.ts and productionReadinessGate.ts. (3) In section 4, 20261117100000 and 20261118130000 are ALREADY IN EFFECT on Chiuba-dev and should be dropped from the plan; 20261119120000 is superseded (installed guard is broader). (4) The Pillar 5 migration hashes are: up 0ef50a15...7fd1, down 965e2bea...9fb3.
