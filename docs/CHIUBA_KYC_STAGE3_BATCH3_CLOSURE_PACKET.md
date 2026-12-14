# CHIUBA KYC Stage 3 — Batch 3 closure packet (sanctions guards and audit integrity)

Date: 2026-12-01 (second pass). Status: **CLOSED** for the in-scope controls, with the limitations in section 7. Nothing staged, committed, pushed or deployed.

## 1. What Batch 3 covered (scope as approved)
(a) Ordinary KYC approval and self-serve verification can never release a sanctions hold: route and database function. (b) The audit-forging route closed. (c) Administrator audit reliability in three tiers (Decision 5), with the two approved swaps. (d) Durable fallback, replay job, idempotency. (e) Identity-document access audited before release (the release control itself is Batch 4).

## 2. Site reconciliation (the counts that looked inconsistent)
| Quantity | Value | How it reconciles |
|---|---|---|
| Design inventory | 66 sites (A 36 / B 27 / C 3) | counted `logAdminAction` call sites in the design phase |
| Removed from the inventory | 3 | the forging route (closed, returns 410) + the two identity-document sites (migrated early to the intent-first helper) |
| Executable `logAdminAction` sites found in code afterwards | 63 | 66 − 3 |
| Converted by the Tier B/C script | 61 | 63 − the 2 `requireManageSystem` sites, which were rewritten by hand (allowed operation → Tier A intent-first; denial → Tier B) |
| Of the 61 | 58 Tier B calls + 3 Tier C | "61 vs 31 B + 3 C" was a mis-comparison: the 58 includes 28 (now 32) *detail rows* that sit under a Tier A route |
| Final rows in the generated inventory | 97 at Batch 3 closure (99 in the current code: Batch 4 added two in-handler intent-first sites, the identity-document and ticket-attachment content releases, so the generated file now shows 37 Tier A intents) | 35 Tier A route/handler intents + 32 Tier A detail rows + 27 Tier B + 3 Tier C |
| Non-intent audit rows | 62 | 32 detail + 27 B + 3 C = 61 converted + 1 denial (Tier B) |
| Design Tier B | 27 | equals the final pure Tier B count of 27 |
| Design Tier A | 36 | 36 − 1 (denial swapped to B) + 1 (ticket customer-context view swapped from B) = 36 operations of the design. 35 carry their own intent record; the other (`approval_requested/consumed` library rows) are covered by the `reverse_transaction` route. |

Full site-by-site table with design tier, final tier and mechanism: `docs/evidence/money_movement_closure/kyc_stage3/b3_audit_site_inventory.md` (generated from the code by `chiuba-tools/audit_inventory_md.js`). Four library sites (`approval_requested`, `approval_consumed`, `migrate_group_leader_resolved`, `migrate_group_activated`) cannot see their route from inside the library, so the generator marks them by an explicit coverage map; each covering route carries `tierAIntent` (verified by the source guard). **Known limitation:** `approval_*` is also called by the suspense refund path. That route is paused (503) and its gated variant is pinned by tests to "do nothing" when off, so an intent record was deliberately NOT added there (an attempt broke those pinned tests and was reverted); if the refund gate is ever enabled, the same change must add the intent-first record and update the pin.
Not part of this inventory because they do not use `logAdminAction` and already have their own compliant mechanism: `decisionExplanations.ts` (audit first, 503 and no data on failure) and `chargebackFollowUps.ts` (retry-until-complete sweep that reports `pending: admin_audit`); `writeAuditLog` money paths (suspense refund etc.) have their own audit and are Stage-2/frozen. The source guard allow-lists the first two explicitly.

## 3. Closure criteria and evidence
| Criterion | Result | Evidence |
|---|---|---|
| Sanctions hold refused in route and function; retries; concurrency | **hosted-verified** | ledger "steps 1-4"; `b3_hosted_checks.json`, `_h2.json`; local `b3_sanctions_tests_result.txt` 18/18 |
| Representative authorised Tier A **success** paths with disposable synthetic fixtures | **hosted-verified** | `b3_closure_checks.json`: approve (200; intent, detail, completed/200 rows; in-transaction `kyc_actions` row), reject (same), risk-flag create (Tier B) then resolve (Tier A: intent, detail, completed/200) |
| Tier A audit failure prevents the protected operation | **hosted-verified** | same file, S4: `INSERT` on `admin_actions` revoked from service_role for seconds → reject returned **503 AUDIT_UNAVAILABLE**, customer state unchanged (tier1_verified), `kyc_actions` rows 1→1, a failure record kept in the fallback; grant restored and **ACL compared identical before/after** (`{postgres=arwdDxtm/postgres,service_role=arwdm/postgres}`) |
| Tier B durable fallback end to end | **hosted-verified** | same window: risk-flag create returned 201 while audit was down; fallback row (tier B) written; after restore the replay inserted both fallback rows, marked them replayed, 0 left (`b3_replay_once.ts`) |
| Tier B/C coverage of every caller | **by construction + source guard** | `audit-integrity-batch3.isolated.test.ts` (7 tests): zero `logAdminAction` calls remain; nothing writes `admin_actions` directly except the helper, the legacy definition and the two documented self-audited writers; every Tier B/C call has a key; Tier C is exactly the three approved actions. Every caller shares one helper, so the fallback behaviour is the helper's, tested hosted and in 10 unit tests |
| The detail rows are not needed for critical audit integrity | **justified and demonstrated** | each detail row sits on a route with an intent-first record and a completion record carrying actor, target, route and HTTP outcome; the state-changing database function or table holds its own record (e.g. `kyc_actions` written in the same transaction). The detail rows add before/after narrative only. Hosted S1/S2 show all three rows plus the in-transaction record. A failed detail write goes to the fallback and alerts |
| Idempotency (a retried request is one operation) | **hosted-verified** | repeated request id left exactly one intent and one completion row |
| Replay job | **hosted-verified** | `b3_replay_probe.ts`, `b3_replay_once.ts`; scheduled as `audit_fallback_replay` (every 5 min) and listed in the launch trigger register |
| Role/permission behaviour of the Tier A routes | **hosted-verified** | `b3_hosted_role_matrix.json`: 224 calls, no 2xx, 210/210 derivable outcomes match the roles' real permissions |
| Failures compared with a clean baseline | **see section 5** | |
| Synthetic-admin cleanup | recorded; admin reactivated for these checks and deactivated again at the end of the programme (ledger) | |

## 4. Backup and migrations
BKP-2026-12-01-07: **INTEGRITY-VERIFIED, RESTORE-NOT-VERIFIED** (encrypted checksum, decrypted-stream checksum, 195-entry table of contents, row counts equal live at verification; no restore performed). Migrations installed on Chiuba-dev: `20261203120000_sanctions_hold_guard`, `20261203130000_audit_reliability` (history 262 at the time). Versions ahead of the calendar follow the documented project convention.

## 5. Baseline comparison of the four failing tests
A clean export of the committed HEAD (`ebb2a78`) was created to run them, but the vitest transform could not load a tsconfig there (junctioned dependencies), so **execution against a clean baseline was not achieved**. Established instead by git identity: the test file and every file it tests are **byte-identical to HEAD** — `payout-hold-restricted-recipient` (test and `payoutEngine.ts`), `audit-unit` (test, `audit.ts`, `auditMoneyMovement.ts`, `requestContext.ts`, `fraud.ts`), `r01-release-exclusions` (it asserts a file that is itself tracked at HEAD), `guard.test` (the manifest at HEAD does not list `staff-reads-hardening` either). Those four tests therefore behave identically on HEAD; they are unrelated to this work. Not repaired (outside Batch 3 scope; recorded in the ledger as pre-existing). The temporary export was deleted (my own copy; the junction was removed first and the real dependencies confirmed intact).

## 6. Own defects found and fixed during Batch 3
Import ordering regression in `index.ts` (caught by `boot-config`); a floating promise in the async audit queue (caught by the floating-promise guard); over-broad default privileges on the new fallback table (corrected by delta and file amendment); a first concurrency test that did not actually put the hold first (re-run).

## 7. Limitations (do not block the next batch)
Static-only role verification for the ~79 non-Tier-A enforcement points; the Tier A audit-failure path was proven by revoking a grant in the development project for a few seconds (reversible, ACL verified), not in production; `evidence/` and `financialIdentity/` live suites were not run (they hang/need a live stack; resource-limited machine); production alert routing for `[AUDIT][ALERT]` lines is an operational item (launch register item 7). Founder action required: none for Batch 3.
