# CHiUBA: Fraud and AML Phase 3, Step 2 Report

3 December 2026. Local development only, in `C:\Users\DELL\chiuba-integration` (head `ebb2a78` plus uncommitted work). **No migration, hosted connection, provider call, SMS, deployment, Git operation, file movement between trees, or backup creation, transfer, deletion or restoration.** Phase 3 is **OPEN**.

## 1. Executive summary

| Area | Result | Status |
|---|---|---|
| FG-39 Transaction PIN leak | Login PIN change, upgrade and reset no longer consult the Transaction PIN; replacements are limited | IMPLEMENTED — NOT VERIFIED |
| Password sign-in first device (FG-33) | confirmed and corrected; one limit remains for unfinished accounts | PARTIAL |
| Recovery controls (FG-38) | policy enforced in the application; **no recovery case can currently be approved or completed**, because no separate contact channel is accepted | PARTIAL |

Isolated regression: all 265 files accounted for. **4,684 passed, 8 failed, 6 expected failures, 17 todo, 1 file skipped.** The 8 failures are the same ones present before Step 2. "The complete suite passed" is **not** true. The 141 live-database files were not run.

Please read three consequences before relying on this:
1. **Genuine customers who need recovery cannot be recovered** until you accept a channel (this is the policy applied literally).
2. **A security rule changed shape:** "the Transaction PIN is not part of the Login PIN" is no longer refused when the Login PIN is chosen; it is enforced at the next PIN-authorised payment.
3. **Accounts needing a lost-number change can never be approved** on the current data model.

## 2. FG-39: root cause, paths, correction

**Root cause.** `refuseOverlapWithTransactionPin` ran on `/auth/pin/change`, `/upgrade` and `/reset` and answered whether the proposed Login PIN contained the Transaction PIN. "No" was never counted. On reset it ran **before** the recovery gate.

**Why the check was removed rather than made generic.** Any refusal that depends on the Transaction PIN is itself the answer, even with a vague message. So the response now cannot depend on it.

| Change | Where |
|---|---|
| Login PIN routes no longer read or compare the Transaction PIN; the yes/no library function deleted | `routes/authPin.ts`, `lib/transactionPin.ts` |
| 5 Login PIN replacements per account per 24 hours (change, upgrade, reset together), taken only after the caller is authorised and **before** a recovery approval is consumed | `routes/authPin.ts` |
| 20 reset requests per account per hour | `routes/authPin.ts` |
| The containment rule applied after a **correct** Transaction PIN at payment confirmation: `TX_PIN_UPDATE_REQUIRED`, customer changes the Transaction PIN. A wrong guess gets the ordinary wrong-PIN answer | `routes/transactionAuth.ts`, `lib/loginPinGuard.ts` |

The numbers 5 and 20 are mine, not yours; change them if you wish.

**Search scope.** Backend source, app source and dashboard source searched for the function and its error code: the three routes were the only callers; no reference remains. Not a whole-application leak audit.

**Limits.**
- Overlap is detected only while the session holds its keyed record of the Login PIN; without it the payment proceeds. Biometric payments never involve the Transaction PIN.
- The new confirmation answer reveals the overlap to someone who has just typed the correct Transaction PIN.
- The **reverse direction** was reviewed, not changed: first Transaction PIN creation refuses a value inside the Login PIN, which tells a PIN-verified session something about the Login PIN. It is bounded (15 tries per 10 minutes, record expires in 30 minutes, ends once a PIN exists): roughly 45 tries per Login PIN entry.
- **The Transaction PIN is still not represented as an independent second factor** (D1): the stolen-phone reset (FG-37) is unchanged.

## 3. Password sign-in and first-device binding

**Confirmed real.** `/auth/login` sent any request carrying a device proof into activation, and the database function binds a never-bound account as "first" without any code (migration `20261004120000`).

| Change | Where |
|---|---|
| Password sign-in enters activation only if a device is bound, or the account has had one (the database then refuses a different phone without a code) | `routes/auth.ts` `/login` |
| A password session on a never-bound account is recorded as having started with a password | `lib/pinService.ts`, `routes/auth.ts` |
| `/auth/device/bind`, never-bound account: finished account needs a code in the last 10 minutes (as before); unfinished account is refused if its session is recorded as password-started | `routes/auth.ts` |

This was done under the Step 2.2 authority. The first line equals deferred patch 06; patch 06 itself was not applied and no longer applies.

**A defect I introduced and removed before finishing.** My first version required unfinished accounts to show a recorded phone code. On the real schema that record **cannot exist for a brand-new customer** (`auth_session_proofs.user_id` requires an account row created later), so it would have blocked onboarding for everyone. The in-memory database does not enforce that rule; an existing test failed and led me to the schema.

**Consequence worth knowing:** for the same reason, a new customer's phone code is silently not recorded at sign-up today (existing behaviour, not changed).

**Limit (database or hosted dependency).** A password session obtained directly from the authentication provider, bypassing this API, leaves no record. It could still bind the first device of an **unfinished** account if someone held a password for it. I found no code that gives an unfinished account a usable password; hosted data was not checked. Finished accounts are protected by the fresh-code rule.

## 4. Recovery controls

| Requirement | Implemented | Remaining gap |
|---|---|---|
| Requesting and receiving phone shown | type, system version, reference, set-up time, whether signed in; no keys or fingerprints | lost-number requests identify no phone |
| Identity evidence recorded | method from an accepted list plus a note; notes containing identity or phone numbers refused | only "original ID sighted in person" is accepted (identity only, per D4) |
| Independent separate-channel confirmation | channel from an accepted list, note, time after the request | **the accepted list is empty** |
| No approval on phone, SMS, first request, photo or new email | refused; photo tick box removed | |
| Competing requests | another phone asking is recorded on the case; approval also blocked if the account is signed in elsewhere or another open request names a different phone | see database limits |
| Re-check at use | completion refused without policy evidence or with a competitor, including approvals made before this change | |
| Decision and reason | shown; evidence in the case and the staff action log; blocked attempts logged | |

Code: new `lib/recoveryPolicy.ts`; `lib/accountRecovery.ts`, `routes/adminRecovery.ts`, `routes/lostNumber.ts`, `ops-dashboard/.../RecoveryReviewPage.tsx`.

**Operational effect.** Forgot PIN on a new phone, forgot Transaction PIN needing review, older accounts without a server PIN, and lost number all stay pending. Money is unaffected and stays recorded. Rejection still works, and still blocks that account and request type for 24 hours, including a genuine customer who was competing.

**Why in-person cannot unblock it:** D4. Adding any channel is your decision and a one-line change; I added none. Tests use a clearly named stand-in channel to exercise what happens after a verified approval.

## 5. Files changed (all in the integration folder)

Exact diff: `docs/fraud_aml_proposals/step2/step2-changes.diff` (1,181 lines, against a snapshot taken before Step 2; it is an evidence file, not a backup).

| File | Lines |
|---|---|
| `backend/src/routes/authPin.ts` | +18 −13 |
| `backend/src/routes/transactionAuth.ts` | +6 |
| `backend/src/routes/auth.ts` | +9 −3 |
| `backend/src/routes/adminRecovery.ts` | +35 −15 |
| `backend/src/routes/lostNumber.ts` | +3 |
| `backend/src/lib/transactionPin.ts` | +4 −24 |
| `backend/src/lib/loginPinGuard.ts` | +2 −2 |
| `backend/src/lib/pinService.ts` | +17 |
| `backend/src/lib/accountRecovery.ts` | +6 −1 |
| `backend/src/lib/recoveryPolicy.ts` | new, 112 |
| `ops-dashboard/src/pages/RecoveryReviewPage.tsx` | +42 −17 |
| Tests: three new files (`fg39-transaction-pin-privacy`, `first-device-binding`, `recovery-policy`), new helper `recoveryEvidence.ts`, manifest | new |
| Tests changed: `memDb.ts` (+1), `admin-recovery-review`, `lost-number`, `pin-routes`, `pin-takeover-chain` | see below |

**Why existing tests changed:** 29 tests approved or completed recovery without evidence, which the policy now forbids. Their setups now carry stand-in evidence; the photo check was removed from expectations; the review-list field list was extended; one "missing check" expectation names a different check. No assertion about refusal was weakened.

Elsewhere: founder register (appended D1-D12), this report, the diff folder. `BACKUP_REGISTER.md` unchanged.

## 6. Inspected, not changed
`routes/transactionPin.ts`, `lib/pinPolicy.ts`, `lib/attemptGuard.ts`, `lib/deviceBinding.ts`, `middleware/requirePinVerified.ts`, `middleware/requireDeviceSignature.ts`, `routes/groups.ts`, `lib/auditReliable.ts` (searched), `src/components/TransactionAuthHost.tsx` (shows the server message for the new payment answer), `src/screens/onboarding/*` (binding calls), recovery, device and session migrations, `supabase/config.toml`, backup register and runbook.

## 7. Regression batches

Command form: `npx vitest run --maxWorkers=1 <paths>` from `backend`. Logs were in the session scratch folder (temporary). Disk stayed at about 7.2-7.4 GB free. No batch was killed or timed out.

| Batch | Paths | Files | Passed | Failed | Skipped/other | Time |
|---|---|---|---|---|---|---|
| 1 FG-39 and PINs | `tests/security/fg39-transaction-pin-privacy tests/auth/pin- tests/auth/transaction tests/security/pin-takeover-chain tests/security/transaction-auth` | 8 | 131 | 0 | | 46 s |
| 2 Binding | `tests/security/first-device-binding tests/auth/onboarding tests/auth/device tests/security/device tests/auth/pin-protection tests/auth/phone-change` | 7 | 214 | 0 | | 30 s |
| 3 Recovery | `tests/security/recovery-policy tests/security/admin-recovery-review tests/auth/lost-number tests/auth/recovery-notifications tests/auth/pin-routes tests/security/pin-takeover-chain tests/security/audit-intent-middleware tests/security/admin-identity` | 7 | 194 | 0 | | 33 s |
| 4a Groups | `tests/groupSavings` | 30 | 537 | 0 | | 229 s |
| 4b Money | `tests/transactions tests/utilities tests/treasury tests/middleware` | 32 | 671 | 0 | 6 expected fail | 216 s |
| 4c Authentication, identity, sessions | `tests/auth` | 28 | 687 | 0 | | 85 s |
| 5a Security | `tests/security` | 56 | 1,026 | 1 | 17 todo, 1 file skipped | 243 s |
| 5b | `tests/intelligence tests/decisionSnapshots tests/ai tests/monitoring` | 59 | 828 | 0 | | 488 s |
| 5c | `tests/evidence tests/reconciliation tests/devEdition tests/migration tests/recovery` | 24 | 413 | 3 | | 563 s |
| 5d | `tests/dashboard tests/notification tests/guard tests/reliability tests/support tests/launch tests/audit` | 36 | 522 | 4 | | 94 s |

Batches 1-3 repeat files also in 4 and 5; the totals in section 1 use batches 4 and 5 only (265 files). All batches were run, or re-run, after the final code change. Intermediate runs during development failed and were fixed (the 29 expected, my onboarding defect, a duplicate sign-in record, and test stand-in errors). Backend type check: passed. Changed dashboard page: no type errors of its own (checked with a temporary configuration borrowing the main checkout's libraries; the dashboard is not installed in integration and was **not built**). App type check not run: no app file changed.

## 8. Existing failures (pre-existing, same 8 as the previous full run)

| Failure | Count | Classification | Prepared patch (not applied) |
|---|---|---|---|
| frozen-debit seed in release (`r01-release-exclusions`) | 1 | release decision, D7 deferred | 05 |
| Developer Edition boot isolation | 3 | outdated test setup | 03 |
| audit unit | 2 | outdated test, RL-10 approved as reviewed change | 04 |
| consent switch not in start-up list (`trigger-register`) | 1 | genuine defect | 01 |
| floating start-up call, `src/index.ts:1479` (`floating-check`) | 1 | genuine defect | 02 |

## 9. Cross-feature compatibility
In isolated tests: group savings and contributions, wallet, transfers, utilities, payment authorisation, Login and Transaction PIN flows, device replacement, identity-check routes and session proofs pass. KYC code not changed. **Not shown:** hosted database, real device, real SMS or providers.

## 10. Not tested
Live-database suites (141 files, several touching these routes); real device, including how the two new messages (`TX_PIN_UPDATE_REQUIRED`, `PIN_CHANGE_LIMIT`) look; real authentication tokens; hosted constraints on recovery-case updates; dashboard build and use; app behaviour on the main checkout; performance of the review list with many cases.

## 11. Database dependencies left open

| Dependency | Needed for |
|---|---|
| one recovery request per account **and phone**; contested state | fair handling of competitors; no 24-hour lock-out of the genuine customer |
| append-only case events | evidence and competing requests are in an updatable JSON field; a competing record written at the same moment as another could be lost (completion re-check still binds to one phone) |
| the policy inside the decision and completion functions | today it holds only for this application |
| requesting phone on lost-number cases | any lost-number approval |
| a way to record a phone code before the account row exists | stricter first-device rule for unfinished accounts |
| D2 restriction window; D9 verified contacts and history; D11 case evidence | those decisions |

## 12. Limitations and unresolved
FG-37 (stolen proven phone resets both PINs) and FG-40 (verified session never expires) are **open and unchanged**. Group actions, restriction release, utility holds, alerts and AML evidence unchanged. Per-account allowances can be used up by someone who already controls a signed-in session.

## 13. D1 to D12

| D | Status | Done in this step |
|---|---|---|
| D1 | approved direction, conditional | FG-39 condition addressed in code, unverified; other conditions open |
| D2 | policy direction | nothing built |
| D3 | deferred | analysis below |
| D4 | not approved as channel substitute | reflected in code |
| D5 | approved for Step 2 | implemented, section 4 |
| D6 | deferred | review below |
| D7 | deferred | facts below; nothing moved |
| D8 | policy direction | classification below |
| D9 | policy direction | configuration report below |
| D10 | approved: retain all | reconciliation, section 14 |
| D11 | deferred | nothing |
| D12 | planning only | plan below |

### D3 impact analysis (for a separate decision)

| Question | Proposal |
|---|---|
| Which groups | those the customer **joins** (membership created) during the restriction; existing memberships unaffected |
| Joined shortly before a reset | include those joined after the last Login PIN entry that preceded the reset, or within a look-back (24 hours suggested), because a thief can join first |
| How long | the D2 window, ending with it |
| Legitimate contributions | all earlier groups, scheduled obligations and payouts continue |
| Friction | message only on an affected group, with the end time; no new prompt |
| Conflict | narrows "contributions stay available on a new device" when a reset happens there; your approval must say so |
| Cost | an honest member who joins around a reset may miss a first due date: decide whether that miss is excused from penalties |
| Recommendation | approve only together with D8 and a penalty excuse |

### D6 review of deferred patches (`docs/fraud_aml_proposals/patches/`, which hold the exact diffs)

| Patch | Files | Reason | Depends | Tests | Applies now |
|---|---|---|---|---|---|
| 01 | `lib/productionReadinessGate.ts`, launch trigger register | consent switch unchecked | none | `tests/launch` | yes |
| 02 | `backend/src/index.ts` | start-up call unhandled | none | `tests/reliability` | yes |
| 03 | `boot-isolation.test.ts` | outdated setup | none | `tests/devEdition` | yes |
| 04 | `audit-unit.isolated.test.ts` | RL-10 | none | `tests/audit` | yes |
| 06 | `routes/auth.ts` | superseded by Step 2.2 | | | no: withdraw |
(05 belongs to D7; applies, but needs the seed file moved as well.)

### D7 facts
Purpose: creates a role "Frozen Debit Authoriser" holding only `authorise_frozen_debit`, assigning nobody. The related migration creates no role. The release rule excludes the seed from the release. Production need: only when someone must authorise debits on frozen accounts. Without the seed no role holds that key until a separately approved data change; moving only the **file** to test fixtures changes no existing database. Whether Chiuba-dev already has the role was not checked. The two tests that read the file can be repointed without touching production code.

### D8 classification of the 25 state-changing group routes

| Class | Routes | Count |
|---|---|---|
| Fresh Login PIN and device signature recommended: creates membership or obligation | `/create`, `/join`, `/invites/:memberId/accept`, `/join-requests/:memberId/approve`, `/:groupId/activate`, `/:groupId/renew` | 6 |
| Same: ends or transfers responsibility, or changes terms | `/:groupId/leave`, `/:groupId/dissolve`, `/:groupId/transfer-leadership`, `PATCH /:groupId`, `/migration-confirmation/:checkpointId/confirm` | 5 |
| Same: opens access or marks money matters | `/:groupId/invitation-links` (issues a link), `/:groupId/invite-link/regenerate`, `/:groupId/early-access/mark-paid` | 3 |
| Recently entered Login PIN enough: no membership yet, or reduces access | `/join-request`, `/invite-links/redeem` (pending invitation), `/invites/:memberId/decline`, `/join-requests/:memberId/reject`, `/:groupId/invitations/:memberId/cancel`, `/:groupId/invitation-links/revoke`, `/migration-confirmation/:checkpointId/dispute` | 7 |
| Informational only | `/payout`, `/:groupId/request-early-payout` | 2 |
| Already PIN-gated (add freshness later) | `/contribute`, `/:groupId/emergency-fund/repay` (Emergency Fund is out of the launch model) | 2 |
Browsing needs nothing more. Classification is from route names and comments plus selected handler reads; confirm each handler at design time.

### D9 hosted configuration: what is known
Local `supabase/config.toml` has `double_confirm_changes = true`, and the confirm route waits for a second confirmation if the provider has not completed the change. **The hosted value was not read.** If on, accounts with generated `@chiuba.local` addresses may be unable to complete a change; if off, the new address alone completes it. No Login PIN is required either way. No app notice to the old address was found.

### D12 controlled release plan (planning only)

| Item | Plan |
|---|---|
| Source and destination | `chiuba-integration` (integration/release-candidate-1, `ebb2a78` plus uncommitted work) is the release line; main checkout (`8447394`) supplies the newer app files, legal text and cycle-status route (RL-2, RL-9) |
| File manifest | previous consolidated plan section 9, plus section 5 here |
| Diff review | by workstream: identity work, money integrity, Fraud and AML earlier fixes, Step 2 |
| App and server compatibility | main app cannot finish onboarding against the integration server; main home card calls a route integration lacks; app screens from integration must ship with the guards |
| Test evidence | full isolated suite with 0 unexplained failures; relevant live suites; type checks; dashboard build |
| Rollback | **first step must create a clean committed baseline** (needs your authority); then staged commits by workstream; database changes with tested down or forward-fix paths |
| Blockers | no committed baseline; 8 failures; FG-37, FG-40; recovery has no channel; unapplied migrations |
| Verification | device, real SMS, hosted configuration and database, provider, restore rehearsal |

## 14. Backup reconciliation (nothing touched)

| Item(s) | In `BACKUP_REGISTER.md` | Recovery evidence on record (historic; none repeated today) |
|---|---|---|
| Laptop: 11-27 pre-OW90 bundle | BKP-2026-11-27-01 | full restore PASS 11-27; cloud round trip verified |
| Laptop: 11-28 pre-PILLAR3 | BKP-2026-11-28-02 | decrypted-stream hash and listing verified; restore reused 11-29 |
| Laptop: 11-29 pre-SESSION-B | BKP-2026-11-29-01 | restored and compared, 18 of 18 |
| Laptop `encrypted\`: 10-26, 10-27 | no BKP entry (runbook and decision D-S3-02) | 10-26 restore recorded in runbook for the plain dump |
| Laptop staging: 11-30 STEP6, KYC-A1, KYC28, A5, B1; 12-01 B2, B3, B5, S4, S4b, S4c, A3 (**12**) | **none** | checksums matched today's earlier inspection; restore evidence, if any, is in identity-work documents, not checked |
| OneDrive: 11-27 | same as BKP-2026-11-27-01 | round trip verified 11-27 |
| OneDrive: 11-28 pre-OW94 | BKP-2026-11-28-01 | its laptop copy was replaced with your approval on 11-30, so this is now the **only** copy; cloud re-read not achieved; schema-only restore passed earlier |

Total on laptop: 17 encrypted database items.

| Unencrypted file | In register |
|---|---|
| `chiuba-dev-public-2026-10-26.dump` | runbook and D-S3-02 |
| `superseded-incomplete-dump.partial` | D-S3-02 |
| `chiuba-tools\backups\opctl\twopin_rehearsal_pre_opctl_20261113_111046.dump` | **none** |
| `chiuba-tools\backup_rehearsal\evid_test.dump` | **none** |

Your D10 (retain all) now overrides the earlier D-S3-02 recommendation to delete the plain dumps. Your 11-29 waiver of independent custody covers development data only; D11 asks for independent custody before the evidence change, which I treat as the newer requirement.

**Missing for two independent destinations and a restore test:** a second destination besides OneDrive (for example removable storage kept elsewhere); the 12 staging items and every set after 11-28 off the laptop; passphrase held away from the copies (it is on the laptop); a decrypt and full restore of the set that would protect the next change; register entries for 16 items listed as unregistered above (14 encrypted, 2 unencrypted).

## 15. FG-01 to FG-40

| Status | Findings |
|---|---|
| CLOSED (either kind) | none |
| IMPLEMENTED — NOT VERIFIED | 39 |
| PARTIAL | 03, 09, 15, 19, 33, 34, 36, 38 |
| OPEN | 01, 08, 11, 12, 22, 27, 32, 40 |
| BLOCKED — FOUNDER DECISION REQUIRED | 02, 04, 05, 06, 07, 13, 16, 21, 23, 24, 25, 26, 31, 35, 37 |
| BLOCKED — EXTERNAL DEPENDENCY REQUIRED | 10, 14, 17, 18, 28, 29, 30 |
| DEFERRED | 20 |

38 moved from blocked to partial. 35 and 37 have approved directions (D8, D1) but no build authority.

## 16. Next work (nothing below is started)

| Internal implementation, after your approval | Founder decision | External |
|---|---|---|
| D6 patches 01-04 and the suite to zero unexplained failures | **which separate contact channel, if any** (recovery is closed until then) | real SMS and device runs |
| FG-40 freshness gate and re-lock | timer values | VFD and counsel questions (FAD-13) |
| FG-12 correction, FG-19 tests | D2, D3, D7, D8, D9 build authority | sanctions provider |
| recovery database design (section 11) | backup custody actions; D11 timing | hosted setting read (needs your approval) |
| register entries for unlisted backups | release baseline authority (D12) | |
