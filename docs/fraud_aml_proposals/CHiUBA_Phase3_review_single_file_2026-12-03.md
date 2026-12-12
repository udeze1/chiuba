# CHiUBA Phase 3 review package, 3 December 2026

For independent review before any implementation. Phase 3 is OPEN. Nothing here is authorised to be applied.
Files are byte-for-byte copies; the last column is the start of each SHA-256.

## Missing or incomplete (read before reviewing)
- **All nine requested diffs and the report were found.** Nothing was reconstructed.
- **P1, P2 and P3 are untested and not type-checked**, and carry no test changes.
- Patches 01-04 were verified earlier **as a set** with the seed move; none was tested alone.
- **No diff exists** for: app re-lock and resume; mandatory recovery channel; stolen-phone reset protection (report C5-C10); the permanent database form of the new-device limit; group, email-change or device-removal protection. These are design only.
- Not included: founder decision register, backup register, earlier plans, the case-evidence migration proposal (`fraud_aml_proposals/migration/`). Ask if wanted.
- `03_supporting/superseded_do_not_apply/06-...` is replaced by Step 2 and no longer applies.
- `step2-changes.diff` is **already present** in the working folder (uncommitted). The proposed diffs sit on top of it; do not apply it again.
- Probe files record simulated tests; a passing probe shows behaviour was observed, not that it is safe.
- The package contains real source code, local folder paths, the hosted development project reference and test phone numbers. No key, token or password pattern was found by the export scan, which is pattern-based, not a guarantee.

## Diff guide
Paths are relative to `C:\Users\DELL\chiuba-integration`. **None is applied.** P4 has the only destination change.

| Diff | Source file(s) | Type | Behaviour change | Dependencies and side effects |
|---|---|---|---|---|
| 01 | `backend/src/lib/productionReadinessGate.ts`; `docs/launch/CHIUBA_LAUNCH_TRIGGER_REGISTER.md` | production code; documentation | production refuses to start if `CONSENT_WITHDRAWAL_ENABLED=true` without named approval | none in development; fixes 1 failing test |
| 02 | `backend/src/index.ts` | production code | live identity mode only: a failing start-up history check logs and exits | exits directly, skipping the global handler's drain and crash record; fixes 1 |
| 03 | `backend/tests/devEdition/boot-isolation.test.ts` | test (synthetic settings) | none in product | fixes 3 |
| 04 | `backend/tests/audit/audit-unit.isolated.test.ts` | test | none in product | RL-10; fixes 2 |
| 05 | `backend/tests/security/frozen-debit-authority.isolated.test.ts`; `frozen-debit-authority-identity.live.test.ts` | tests | none in product | **only with P4**: alone it points at a file that is not there; live test never run |
| P4 (D7) | `supabase/proposed/20261126130000_frozen_debit_role_seed.sql` -> `backend/tests/fixtures/frozen_debit_role_seed.sql` | file move (a data-seed proposal becomes a test fixture) | no runtime change; the release no longer contains the seed | **needs 05**; fixes the 8th failure; D7 is deferred. The file content is in `03_supporting/current_source/` |
| P1 | `backend/src/routes/authPin.ts`; `src/lib/requestSigningPolicy.ts` | production server and app | Login PIN reset requires the bound phone's signature | server and app should ship together (the app also retries with a signature when asked); existing reset tests may need signing; does **not** stop a stolen phone |
| P2 | `backend/src/lib/rules.ts` | production (frozen Rule Engine) | while a new-phone restriction is active, the N20,000 cap counts the trailing 24 hours | database trigger unchanged, so simultaneous requests can still exceed; an honest customer who spent earlier then changes phone is blocked until it rolls off; cap tests may need updating |
| P3 | `backend/src/routes/transactionPin.ts`; `backend/src/routes/groups.ts`; new `backend/src/middleware/requireRecentPin.ts` | production server | contributions and Transaction PIN create, reset and biometric enable need a Login PIN proof under 15 minutes old | 15 minutes is **not approved**; app does not resume the interrupted action; no app re-lock; existing contribution and PIN tests may need fresh proofs; frozen Group Savings route touched |

No diff changes hosted configuration or contains a database migration.

## Match against current files (checked at export, by text comparison, without Git)
- 01-consent-switch-register.patch: backend/src/lib/productionReadinessGate.ts: 1 hunk(s) match; docs/launch/CHIUBA_LAUNCH_TRIGGER_REGISTER.md: 2 hunk(s) match
- 02-floating-startup-promise.patch: backend/src/index.ts: 1 hunk(s) match
- 03-boot-isolation-fixture.patch: backend/tests/devEdition/boot-isolation.test.ts: 2 hunk(s) match
- 04-rl10-audit-unit.patch: backend/tests/audit/audit-unit.isolated.test.ts: 1 hunk(s) match
- 05-r01-seed-to-fixture.patch: backend/tests/security/frozen-debit-authority.isolated.test.ts: 1 hunk(s) match; backend/tests/security/frozen-debit-authority-identity.live.test.ts: 1 hunk(s) match
- P1-pin-reset-requires-device-signature.patch: backend/src/routes/authPin.ts: 1 hunk(s) match; src/lib/requestSigningPolicy.ts: 1 hunk(s) match
- P2-new-device-cap-trailing-window-app-only.patch: backend/src/lib/rules.ts: 1 hunk(s) match
- P3-recent-pin-gate-contributions-and-transaction-pin.patch: backend/src/routes/transactionPin.ts: 4 hunk(s) match; backend/src/routes/groups.ts: 2 hunk(s) match; backend/src/middleware/requireRecentPin.ts: new file, not present yet
- P4-frozen-debit-seed-move-to-fixtures.patch: supabase/proposed/20261126130000_frozen_debit_role_seed.sql -> backend/tests/fixtures/frozen_debit_role_seed.sql: source present, destination free

## Files
| In package | Original path | Bytes | SHA-256 |
|---|---|---|---|
| `01_report/CHIUBA_FRAUD_AML_PHASE_3_CONSOLIDATED_SECURITY_PLAN_41.md` | `C:\Users\DELL\chiuba\docs\CHIUBA_FRAUD_AML_PHASE_3_CONSOLIDATED_SECURITY_PLAN_41.md` | 48289 | `b38f1067312677d7` |
| `02_diffs/01-consent-switch-register.patch` | `C:\Users\DELL\chiuba\docs\fraud_aml_proposals\patches\01-consent-switch-register.patch` | 5368 | `a5dc279c107f41bf` |
| `02_diffs/02-floating-startup-promise.patch` | `C:\Users\DELL\chiuba\docs\fraud_aml_proposals\patches\02-floating-startup-promise.patch` | 928 | `249e653d11d3f054` |
| `02_diffs/03-boot-isolation-fixture.patch` | `C:\Users\DELL\chiuba\docs\fraud_aml_proposals\patches\03-boot-isolation-fixture.patch` | 2067 | `b5e42b2184371302` |
| `02_diffs/04-rl10-audit-unit.patch` | `C:\Users\DELL\chiuba\docs\fraud_aml_proposals\patches\04-rl10-audit-unit.patch` | 1761 | `420a4b7a50be7578` |
| `02_diffs/05-r01-seed-to-fixture.patch` | `C:\Users\DELL\chiuba\docs\fraud_aml_proposals\patches\05-r01-seed-to-fixture.patch` | 2656 | `6b32a80f53a1a0c7` |
| `02_diffs/P1-pin-reset-requires-device-signature.patch` | `C:\Users\DELL\chiuba\docs\fraud_aml_proposals\phase3_next\P1-pin-reset-requires-device-signature.patch` | 1734 | `f0f19187d8dc471a` |
| `02_diffs/P2-new-device-cap-trailing-window-app-only.patch` | `C:\Users\DELL\chiuba\docs\fraud_aml_proposals\phase3_next\P2-new-device-cap-trailing-window-app-only.patch` | 1161 | `9c5c5a65c1428655` |
| `02_diffs/P3-recent-pin-gate-contributions-and-transaction-pin.patch` | `C:\Users\DELL\chiuba\docs\fraud_aml_proposals\phase3_next\P3-recent-pin-gate-contributions-and-transaction-pin.patch` | 6406 | `12aae4326e3eb9a6` |
| `02_diffs/P4-frozen-debit-seed-move-to-fixtures.patch` | `C:\Users\DELL\chiuba\docs\fraud_aml_proposals\phase3_next\P4-frozen-debit-seed-move-to-fixtures.patch` | 279 | `61225efae6b44774` |
| `03_supporting/step2/step2-changes.diff` | `C:\Users\DELL\chiuba\docs\fraud_aml_proposals\step2\step2-changes.diff` | 113310 | `40e76c743c5ebc65` |
| `03_supporting/reports/CHIUBA_FRAUD_AML_PHASE_3_STEP_2_REPORT.md` | `C:\Users\DELL\chiuba\docs\CHIUBA_FRAUD_AML_PHASE_3_STEP_2_REPORT.md` | 23775 | `43c914765cf4edee` |
| `03_supporting/reports/CHIUBA_FRAUD_AML_PHASE_3_FG37_FG40_REVIEW.md` | `C:\Users\DELL\chiuba\docs\CHIUBA_FRAUD_AML_PHASE_3_FG37_FG40_REVIEW.md` | 36262 | `ae341d8f9ae73c00` |
| `03_supporting/probes/probe_new_device_allowance_restart.ts.txt` | `C:\Users\DELL\chiuba\docs\fraud_aml_proposals\probe_new_device_allowance_restart.ts.txt` | 3368 | `22cf26d4f9aae32c` |
| `03_supporting/probes/probe_pin_sequences.ts.txt` | `C:\Users\DELL\chiuba\docs\fraud_aml_proposals\probe_pin_sequences.ts.txt` | 10068 | `3433e07305165c9b` |
| `03_supporting/probes/probe_stolen_phone_chain.ts.txt` | `C:\Users\DELL\chiuba\docs\fraud_aml_proposals\probe_stolen_phone_chain.ts.txt` | 9036 | `ff78e017f4d9a118` |
| `03_supporting/probes/probe_transaction_pin_oracle.js.txt` | `C:\Users\DELL\chiuba\docs\fraud_aml_proposals\probe_transaction_pin_oracle.js.txt` | 1927 | `ca803dd47d2ea05a` |
| `03_supporting/probes/probe_unlocked_session_and_pin_change.js.txt` | `C:\Users\DELL\chiuba\docs\fraud_aml_proposals\probe_unlocked_session_and_pin_change.js.txt` | 3428 | `7b5dafd67f6cbb0b` |
| `03_supporting/superseded_do_not_apply/06-fg33-password-signin.patch` | `C:\Users\DELL\chiuba\docs\fraud_aml_proposals\patches\06-fg33-password-signin.patch` | 1088 | `ec3d720b279a1e2a` |
| `03_supporting/current_source/backend/src/lib/productionReadinessGate.ts` | `C:\Users\DELL\chiuba-integration\backend\src\lib\productionReadinessGate.ts` | 17324 | `96e0c756da27a68d` |
| `03_supporting/current_source/docs/launch/CHIUBA_LAUNCH_TRIGGER_REGISTER.md` | `C:\Users\DELL\chiuba-integration\docs\launch\CHIUBA_LAUNCH_TRIGGER_REGISTER.md` | 134428 | `888b94cd67e62e0d` |
| `03_supporting/current_source/backend/src/index.ts` | `C:\Users\DELL\chiuba-integration\backend\src\index.ts` | 69443 | `6f9fa43ffca666c9` |
| `03_supporting/current_source/backend/tests/devEdition/boot-isolation.test.ts` | `C:\Users\DELL\chiuba-integration\backend\tests\devEdition\boot-isolation.test.ts` | 3612 | `a1f46dfd82c804df` |
| `03_supporting/current_source/backend/tests/audit/audit-unit.isolated.test.ts` | `C:\Users\DELL\chiuba-integration\backend\tests\audit\audit-unit.isolated.test.ts` | 12595 | `bf68d152ef10ac20` |
| `03_supporting/current_source/backend/tests/security/frozen-debit-authority.isolated.test.ts` | `C:\Users\DELL\chiuba-integration\backend\tests\security\frozen-debit-authority.isolated.test.ts` | 10364 | `3a48dbcb570ea0e9` |
| `03_supporting/current_source/backend/tests/security/frozen-debit-authority-identity.live.test.ts` | `C:\Users\DELL\chiuba-integration\backend\tests\security\frozen-debit-authority-identity.live.test.ts` | 20854 | `0c7d772a1dc6d3cc` |
| `03_supporting/current_source/backend/tests/security/r01-release-exclusions.isolated.test.ts` | `C:\Users\DELL\chiuba-integration\backend\tests\security\r01-release-exclusions.isolated.test.ts` | 2017 | `b48f3e9371370f13` |
| `03_supporting/current_source/supabase/proposed/20261126130000_frozen_debit_role_seed.sql` | `C:\Users\DELL\chiuba-integration\supabase\proposed\20261126130000_frozen_debit_role_seed.sql` | 746 | `80602ecefd9dace9` |
| `03_supporting/current_source/backend/src/lib/frozenDebitAuthority.ts` | `C:\Users\DELL\chiuba-integration\backend\src\lib\frozenDebitAuthority.ts` | 8767 | `145cdabf4d2d91ab` |
| `03_supporting/current_source/backend/src/routes/authPin.ts` | `C:\Users\DELL\chiuba-integration\backend\src\routes\authPin.ts` | 19258 | `daedeb8e7b5f4a66` |
| `03_supporting/current_source/src/lib/requestSigningPolicy.ts` | `C:\Users\DELL\chiuba-integration\src\lib\requestSigningPolicy.ts` | 1332 | `1e0f1f89c9221f77` |
| `03_supporting/current_source/src/lib/apiClient.ts` | `C:\Users\DELL\chiuba-integration\src\lib\apiClient.ts` | 6059 | `cfcd28a2ce935db7` |
| `03_supporting/current_source/backend/src/lib/rules.ts` | `C:\Users\DELL\chiuba-integration\backend\src\lib\rules.ts` | 63574 | `0f063acab2c4495e` |
| `03_supporting/current_source/backend/src/lib/deviceBinding.ts` | `C:\Users\DELL\chiuba-integration\backend\src\lib\deviceBinding.ts` | 21309 | `ce136aceac444b0a` |
| `03_supporting/current_source/backend/src/routes/transactionPin.ts` | `C:\Users\DELL\chiuba-integration\backend\src\routes\transactionPin.ts` | 19270 | `53df56a80f7ec0c4` |
| `03_supporting/current_source/backend/src/routes/groups.ts` | `C:\Users\DELL\chiuba-integration\backend\src\routes\groups.ts` | 147246 | `97a73bfe9a7b93be` |
| `03_supporting/current_source/backend/src/lib/pinService.ts` | `C:\Users\DELL\chiuba-integration\backend\src\lib\pinService.ts` | 13133 | `6ee4715090be2ee5` |
| `03_supporting/current_source/backend/src/lib/accountRecovery.ts` | `C:\Users\DELL\chiuba-integration\backend\src\lib\accountRecovery.ts` | 6978 | `5e0a905e29c54555` |
| `03_supporting/current_source/backend/src/lib/recoveryPolicy.ts` | `C:\Users\DELL\chiuba-integration\backend\src\lib\recoveryPolicy.ts` | 9732 | `42bac5fca71e229c` |
| `03_supporting/current_source/backend/src/middleware/requirePinVerified.ts` | `C:\Users\DELL\chiuba-integration\backend\src\middleware\requirePinVerified.ts` | 1839 | `40acbccbadc6bf8f` |
| `03_supporting/current_source/backend/src/middleware/requireBoundDevice.ts` | `C:\Users\DELL\chiuba-integration\backend\src\middleware\requireBoundDevice.ts` | 2272 | `17bc58f6666fc51e` |
| `03_supporting/current_source/backend/src/middleware/requireDeviceSignature.ts` | `C:\Users\DELL\chiuba-integration\backend\src\middleware\requireDeviceSignature.ts` | 3213 | `80f9ce3f62da815c` |
| `03_supporting/current_source/supabase/migrations/20261004120000_device_binding.sql` | `C:\Users\DELL\chiuba-integration\supabase\migrations\20261004120000_device_binding.sql` | 7529 | `ce370edb287a38bb` |
| `03_supporting/current_source/supabase/migrations/20261108120000_new_device_cap_internal_transfers.sql` | `C:\Users\DELL\chiuba-integration\supabase\migrations\20261108120000_new_device_cap_internal_transfers.sql` | 2883 | `ab2b532d6a4240c3` |


---

# PART 1: CONSOLIDATED REPORT (complete)

# CHiUBA: Fraud and AML Phase 3, Consolidated Security and Remaining-Findings Plan (FG-01 to FG-41)

3 December 2026. **Review, design, proposed diffs and testing only.** No product code changed, no patch applied, no file moved, no Git operation, migration, hosted or provider call, backup operation or register edit. Phase 3 is **OPEN**. No TestFlight or production readiness is claimed.

## 1. Current state

| Item | State |
|---|---|
| Release folder | `chiuba-integration`, head `ebb2a78`, Step 2 uncommitted and preserved (saved diff reverse-applies cleanly) |
| Unchanged since last full run | no file under backend source or tests, app source, dashboard source or `supabase` is newer than that run |
| Re-run today | five failing files: **8 failed, 53 passed**; focused batches: 131, 214 and 147 passed, 0 failed |
| Reused (not re-run) | full isolated run of 265 files: 4,684 passed, 8 failed, 6 expected failures, 17 todo, 1 file skipped |
| Works in simulation | FG-39 correction, password first-phone correction, recovery policy enforcement (approval closed) |
| Still broken in simulation | FG-37, FG-40 (probes re-run earlier today), FG-41 (real database functions on a test database) |
| Not verified | real phone, SMS, email, provider, hosted database or settings, 141 live test files, dashboard build, production |

## 2. FG-37, FG-40 and FG-41: combined design

### 2.1 Root causes

| Finding | Cause |
|---|---|
| FG-37 | phone, SIM and one past PIN entry are treated as proof of the owner; one reset unlocks the next; nothing restricts money afterwards |
| FG-40 | a PIN proof has no age; sessions refresh indefinitely; no background or idle lock; sensitive actions accept it |
| FG-41 | the allowance is counted from the latest phone activation, which every re-binding moves |

**The phone's signing key is not evidence of the owner.** A stolen phone carries it. Signature checks stop a stolen token, not a stolen phone.

### 2.2 Controls

| ID | Control | Closes | Database | Depends on | Diff |
|---|---|---|---|---|---|
| C1 | Login PIN reset requires the phone signature | stolen token only | no | none | **P1** |
| C2 | While any new-phone restriction is active, count the whole trailing 24 hours | FG-41 in the application | no | none | **P2** |
| C3 | PIN proof older than the window refused for contributions and Transaction PIN setup, reset and biometric enabling | most of FG-40 | no | values approval | **P3** |
| C4 | App re-lock and safe resume | FG-40 on the phone | no | C3 | described, 2.4 |
| C5 | Login PIN reset needs confirmation on the verified recovery channel, plus the Transaction PIN where one exists (D1), otherwise an approved review | FG-37 | **yes** (channel) | section 3 | design |
| C6 | No chaining: a Transaction PIN reset or first creation after a Login PIN reset needs its own channel confirmation | FG-37 | yes | C5 | design |
| C7 | Only PIN proofs since the phone's current activation count | old-phone second code | no | **C5 working, or people are locked out** | later |
| C8 | Outward restriction after any credential change, cumulative, anchored (D2) | damage after a successful attack | yes | approval | design |
| C9 | Notice of every credential change to the recovery channel with a "this was not me" response | detection | yes | C5; a response that locks money needs your approval | design |
| C10 | Recent PIN for device removal, email change, account deletion and group actions | FG-35, D8, D9 | partly | approval | later |

**Residual, stated plainly:** if the recovery channel can be read on the stolen, unlocked phone, a thief can confirm too. C8, C9 and channel choice (section 3) reduce this; nothing here removes it.

### 2.3 FG-41: durable limit

| Option | How | Cycling | Honest customer | Database | Limit |
|---|---|---|---|---|---|
| A (diff P2) | restricted → count last 24 hours | stopped in the Rule Engine | someone who already moved N20,000 or more earlier that day and then changes phone can move nothing until it rolls off | no | the database trigger still counts since activation, so simultaneous requests could exceed up to one extra allowance |
| **B (recommended end state)** | store a window start that is kept while a restriction is active, and an end that extends with each re-binding or credential change; trigger and rules read it | stopped in both layers | spending before the **first** change is not counted | **yes**: new fields; activation, phone-change and trigger functions | needs backup gate, rehearsal, rollback |
| C | customer-level activation history table plus B | same | same | yes | adds audit evidence; recommended with B |

The limit then follows the customer, not the phone or session. P2 touches the frozen Rule Engine: your approval and an impact note are required.

### 2.4 FG-40: exact implementation and impact (targets proposed, not approved)

**Server (diff P3):** new `requireRecentPin` (15 minutes, server clock, existing `pin_verified_at`), after the existing PIN gate. It uses the gate's existing error code, which the app already routes to the PIN screen.

| Customer impact | |
|---|---|
| Biometric unlock and browsing | unchanged (the general session status is not altered) |
| First sensitive action after 15 minutes | one PIN entry; many actions then pass |
| Today's app | opens the PIN screen but **does not resume**: the customer repeats the action |
| First Transaction PIN | no extra prompt inside the window (9 November instruction holds) |
| Automatic payouts, authorised scheduled payments | unaffected |

**App (design, not diffed; needs a device):** a PIN prompt shown over the current screen on that error; after success, resend the **same** request once with the same idempotency key. Safe because the refusal happens before the action runs; a payment must still show its confirmation, never resend silently. Re-lock: record when the app goes to background and require unlock after 2 minutes; require unlock after 5 minutes without touch. Idle and background are app conveniences: **only the server window is a guarantee.**

P3 is deliberately narrow. Withdrawals, transfers and utilities already require per-payment approval; groups, email, device removal and deletion follow with D8 and D9. Expect some existing group and PIN tests to need fresh-proof set-up; **P1-P3 are not type-checked or tested**, only checked to apply.

### 2.5 Sequence
P1 → P2 → P3 with app resume and re-lock → recovery channel (section 3) → C5, C6 → C7 → C8 (database) → C9, C10.

## 3. Recovery architecture (new approved policy direction)

### 3.1 What the policy requires of a channel
Controlled by the customer; independent of the requesting phone; verified with evidence and time; not addable or changeable by someone holding only the phone or SIM; usable by the reviewer; fully audited. The existing recovery approval policy is unchanged.

### 3.2 Candidates, judged against it

| Candidate | Controlled by customer | Independent of the requesting phone | Verdict |
|---|---|---|---|
| Personal email, verified at onboarding | yes | **only if not readable on that phone; the system cannot prove it** | possible, with that limit; needs a live email provider; many customers may have none |
| Second phone number on a different handset | yes | yes if really another handset; **a second SIM in the same phone is not independent**, and the system cannot tell | possible, with the same kind of limit |
| Trusted person's phone | **no** | usually | **does not meet requirement 1.** Usable only if you change the requirement; also raises consent and data questions |
| Contact held by the identity provider (BVN) | possibly | often the same SIM | unknown; VFD question |
| Printed recovery codes | yes | yes | proves possession, but is not a contact channel to confirm the request; at most an added factor |
| Phone number, SMS, push, Transaction PIN, generated email | | no | excluded |
| In person | | not a channel (D4) | identity evidence only |

**My recommendation:** accept two types, a personal email and a second number on another handset; require the customer to declare it is not on the main phone; treat the declaration as a declaration, not proof; keep C8 as the backstop.

### 3.3 Enrolment (new customers)
Phone code → identity and liveness → Login PIN → **recovery channel verified in that same session** → financial features.

| Gate | Proposal |
|---|---|
| Blocked until verified | adding money, withdrawal, transfer, utilities, scheduled airtime, creating or joining a group, contributing |
| Never blocked | sign-in, viewing, support, **receipt and crediting of money already sent** |
| Enforcement | server: a new onboarding stage and one check in the money and group gates (frozen Rule Engine: impact note) |
| Verification record | single-use link or code sent to the channel; time, method, session, phone; failures counted |

### 3.4 Change, replacement, revocation

| Event | Rule |
|---|---|
| Add outside onboarding | recent PIN, plus identity re-check with liveness match; **not usable for recovery** until confirmed by an existing channel or an approved review |
| Replace | confirmation from the old channel and the new; old one told |
| Old channel lost | full review under the recovery policy; no automatic acceptance |
| Revoke | only by replacement; an account is never left with none |
| Time-based trust | none proposed: no waiting period is approved |
| History | append-only events for every step |

### 3.5 Recovery confirmation
Reviewer asks the server to send a single-use request to the verified channel, naming the requesting phone. The customer answers "yes, this is me" or "no". The server records it; the reviewer cannot type it in. "No" rejects the case and warns. No answer leaves it pending. Identity must still be genuinely verified; today only a sighted original ID is accepted, which does not serve a customer far from you.

### 3.6 Controlled fallback
For a customer who cannot set up a supported channel unaided: **assisted enrolment**, where you or a named helper sight the original ID and help the customer set up and verify a channel **they control**. If even that is impossible, the honest outcome under your policy is that financial features stay unavailable, with a clear message. That may exclude some informal traders: your decision, and an assumption to test.

### 3.7 Existing accounts
CHiUBA is not launched, so there should be no real customers; development accounts exist and were not counted. Shipping this before launch avoids migration. For any account without a channel: notice; keep viewing, support, incoming money and contributions to existing commitments; pause new outward money and new joins until enrolled; enrolment needs the identity re-check; nothing is deleted or forfeited. **Keeping contributions and viewing is a transition exception to your policy and needs your explicit approval.**

### 3.8 Database and external needs (nothing created)
Tables: channels (type, protected value and mask, status, verified time and method, enrolment context, replacement link); append-only channel events; confirmation requests and responses. Changes: recovery decision and completion functions; onboarding stage. External: email and SMS providers; live liveness match; retention advice.

## 4. Patches 1-4 (not applied). Exact diffs: Appendix A

| Patch | Behaviour changed | Code | Security, start-up, customer impact | Regression tests | Recommendation |
|---|---|---|---|---|---|
| 01 | adds `CONSENT_WITHDRAWAL_ENABLED` to switches needing named approval; register text | production + document | production refuses to start if that switch is on without approval; no customer or money effect | `tests/launch`, `tests/auth/consent-withdrawal-route` | **APPLY** |
| 02 | the live identity-history start-up check catches its own error, logs and exits | production | only in live identity mode; exits directly, skipping the global handler's drain and crash record (harmless at start-up) | `tests/reliability`, `tests/devEdition` | **APPLY** |
| 03 | boot-isolation test settings (synthetic values) | test only | none | `tests/devEdition` | **APPLY** |
| 04 | audit test stand-in accepts only the restricted wrapper (RL-10) | test only | none | `tests/audit` | **APPLY** |

Together they fix **7 of 8** failures (1, 1, 3, 2). Verified earlier as a set; each was not run alone. All still apply.

## 5. D7 and patch 05

| Question | Verified today |
|---|---|
| Current path | `supabase/proposed/20261126130000_frozen_debit_role_seed.sql` (tracked in `6c575f0`) |
| Proposed destination | `backend/tests/fixtures/frozen_debit_role_seed.sql` (free) |
| Who reads it | three tests only (`r01-release-exclusions` checks absence; two frozen-debit tests read it). No product code, script or migration process; a comment in the related migration names it |
| What it does | creates role "Frozen Debit Authoriser" with one permission; assigns nobody |
| Authority changed by moving | none by the move itself. Nothing applies it automatically; its header says proposed. Whether the hosted development database already has the role was not checked, and moving a file would not change it |
| Affected tests | the eighth failure passes; the two others need patch 05 (the live one was not run) |
| Exact change | **P4** (pure rename) plus patch 05 (two path lines). Apply together or not at all |
| Recommendation | **APPLY both**, if you approve D7 and the file move |

## 6. FG-01 to FG-41

Status: O open · P partial · INV implemented, not verified · FD blocked, founder decision · EXT blocked, external · DEF deferred. Nothing is closed. Pri: 1 highest. Needs: FD founder, X VFD/legal/provider, DB database, B backup first, H hosted, S staffing. "Int" = can progress internally now.

| FG | Finding | Risk | St | Implemented | Evidence | Missing | Int | Needs | Pri: next |
|---|---|---|---|---|---|---|---|---|---|
| 01 | "watch" holds ordinary customers | money blocked wrongly | O | none | code, dev data | build, tests | yes, after FG-37 | FD approved | 2: build once P2/P3 in, so the incidental protection is replaced |
| 02 | round trip ignores money returned | false cases | FD | none | code | rule | design | FD | 3: decide rule |
| 03 | AML resolve overwrote evidence | evidence lost | P | add-only app change; migration proposal | isolated, in-memory | database protection | no | DB, B, FD | 2: after backup gate |
| 04 | weak record protection | tampering | FD | cases proposal only | in-memory | reports, flags, signals | design | DB, B, FD | 2: extend design |
| 05 | one signal restricts all money, no deadline | unfair lock | FD | none | code | register, review | design | FD, DB, S | 2: decide FAD-05 |
| 06 | no route back; automatic lift | wrong lift or stuck | FD | none | code | release flow | design | FD | 2: decide FAD-06 |
| 07 | risk reads fail open | controls silently off | FD | none | code | failure rules | tests | FD | 2: per-control rule |
| 08 | detection no retry or coverage | missed fraud | O | none | code | run records | **yes** | DB maybe | 2: parallel |
| 09 | duplicate or mislinked cases | confusion | P | some guards | partial | uniqueness tests | **yes** | DB maybe | 3 |
| 10 | messages promise missing steps; tipping-off | legal | EXT | none | content | wording | draft | X, FD | 2: counsel |
| 11 | no alert for flags, cases, drafts | missed deadlines | O | none | code | queue, delivery | design | FD, DB, S | 2 |
| 12 | rescreening skips customers | sanctions miss | O | none | code, dev data | fix, coverage | **yes** | match handling (24) | **1 parallel** |
| 13 | unsupported thresholds | wrong rules | FD | none | code | sourcing | draft | FD, X | 2 |
| 14 | report lifecycle incomplete | legal | EXT | none | code | channel, filer | design | X | 2 |
| 15 | reads unaudited; role gaps | accountability | P | AML views logged | isolated | other views, roles | **yes** | FD, S | 2: parallel |
| 16 | no programme, owner, VFD split | launch | FD | documents | none | decisions | draft | FD, X, S | 2 |
| 17 | automated-AML standard applicability | legal | EXT | none | circular | answer | no | X | track |
| 18 | no live sanctions or PEP screening | launch | EXT | mock | code | provider | no | X | track |
| 19 | core logic untested | hidden defects | P | some tests | inventory | detection, release, reports | **yes** | none | **1 parallel** |
| 20 | signals unused | weaker detection | DEF | none | code | design | later | FD | 3 |
| 21 | AML clear adds Trust | score distortion | FD | none | code | policy | no | FD | 3 |
| 22 | review and complaint promises unmet | conduct | O | none | documents | workflow or wording | draft | S, FD | 2 |
| 23 | support exposes flag type | tipping-off | FD | none | code | access rule | yes after FD | FD, X | 2 |
| 24 | matched accounts without a case (test-named) | data quality | FD | none | dev data | cause, handling | analysis | FD, H | 2: before wide FG-12 runs |
| 25 | utility holds cannot resolve | money stuck | FD | none | code | cancel, release | design | FD, X (bills hold) | 2 |
| 26 | no new-account in/out limits | regulatory, fraud | FD | replacement cap only | circular, code | limits | design | FD, X, DB | 2 |
| 27 | no opt-out, own limits, inflow monitoring | regulatory | O | tier limits | circular | functions | **yes** design | X | 3 |
| 28 | no sanctions freeze, report, lookback | legal | EXT | account freeze | regulations | procedure | mapping | X, S | 2 |
| 29 | BVN temporary watch-list | fraud | EXT | none | circular | allocation | no | X | track |
| 30 | large-transaction report | legal | EXT | none | statute | filer | detection design | X | track |
| 31 | data protection officer statement conflicts | published claim | FD | none | documents | fact | **yes** once stated | FD, X | 2: quick |
| 32 | no fraud-report channel | victims | O | support tickets | search | intake, cover | intake design | S, X | 2 |
| 33 | first-device binding gaps | takeover | P | guards, onboarding, password path | isolated | direct-provider limit; device, SMS | partly | H, DB | 1: device test later |
| 34 | PIN enrolment without proof | takeover | P | recovery required | isolated | account counts; device | no | H, channel | 1 with section 3 |
| 35 | group actions need only a session | obligations | FD | classification | source | build authority | design done | FD (D8) | 1 after P3 |
| 36 | second code made new phone trusted | takeover | P | own-phone case fixed | isolated | device | with C7 | SMS | 1 |
| 37 | stolen phone and SIM reset both PINs | **money theft** | FD | none | simulated, today | C1, C5-C8 | P1 now | FD, DB, B, X | **1** |
| 38 | recovery capture; unverifiable approval | takeover or lock-out | P | policy enforced; approval closed | isolated | channel, database form | design | DB, B, X, S | **1** |
| 39 | Transaction PIN information leak | credential guess | INV | Step 2 | isolated | device; independence (37) | done | | 1: verify later |
| 40 | PIN proof never expires | money theft | O | none | simulated | P3, app | **yes** | FD values, device | **1** |
| 41 | new-phone limit restarts | cap bypass | O | none | real functions, test database | P2, then B | **yes** | FD; DB for B | **1** |

**Safe in parallel with the security work, no database change:** FG-12, FG-19, FG-08, view logging for FG-15, FG-31 once you state the fact, and drafts for FG-10, 22, 32.

## 7. Testing plan

| Batch | When | Paths (`npx vitest run --maxWorkers=1 …` in `backend`) |
|---|---|---|
| T1 patches | after 01-04 | `tests/launch tests/reliability tests/devEdition tests/audit tests/auth/consent-withdrawal-route` |
| T2 D7 | after P4 + 05 | `tests/security/r01-release-exclusions tests/security/frozen-debit-authority` |
| T3 PIN reset and replacement | after P1 | `tests/auth/pin- tests/security/pin-takeover-chain tests/security/fg39-transaction-pin-privacy` plus a new unsigned-reset refusal |
| T4 device and rebinding | after P2 | `tests/security/device tests/security/first-device-binding tests/auth/device tests/transactions` plus cycling, trailing-window and concurrency tests |
| T5 stale session | after P3 | `tests/auth tests/security tests/groupSavings` plus age boundary (just inside, just outside), refresh does not extend, lookup failure refuses |
| T6 recovery ownership | recovery changes | `tests/security/recovery-policy tests/security/admin-recovery-review tests/auth/lost-number tests/auth/pin-routes` |
| T7 channel | when built | enrolment, verification, replacement, revocation, compromised-session addition, same-phone cases, gate on every money route |
| T8 money and groups | after P2, P3 | `tests/groupSavings`, `tests/transactions tests/utilities tests/treasury tests/middleware` |
| T9 full | before any release step | all isolated folders in the groups used before (about 26 minutes) |

Also: backend and app type checks and a dashboard build. **Not covered by any of these:** 141 live files, device behaviour, real SMS and email, providers, hosted settings. A test that passes only against the in-memory database can miss database rules (this happened in Step 2).

## 8. Dependencies

**Founder decisions:** patches 01-04; D7 with P4 and 05; P1; P2 (frozen Rule Engine); P3 and the three time values; channel types (3.2), including whether the trusted-person option stays excluded; gate list and fallback outcome (3.3, 3.6); existing-account transition (3.7); D1 build, D2, D3, D8, D9 build; FAD-05, 06, 07, 13, 15; group "this was not me" lock (C9).

**Before any database change:** a fresh encrypted dump taken for that change; a copy off the laptop in a second independent place; passphrase held away from it; decrypt and full restore test of **that** dump; rehearsal and rollback; your approval for each step. Today: 12 staging dumps unregistered; the 28 November pre-OW94 cloud copy is the only one of its set; 4 unencrypted files; none of the Step 2 code, today's reports or diffs is in any backup. Older successful restores say nothing about newer packages. Nothing was created.

**VFD and legal questions (unsent):** contact held with BVN and whether it can be used; liveness re-match availability and price; consent and retention for recovery channels and any third party; whether a recovery-channel gate affects incoming money duties; plus the earlier AML questions (FAD-13).

**Hosted (needs approval to read):** email double-confirm setting; migrations present, including the transfer cap; account counts; providers.

**Staffing:** one reviewer today; recovery, assisted enrolment, alerts and reports all depend on your availability.

## 9. Recommended order

| # | Work | Database | Parallel |
|---|---|---|---|
| 1 | patches 01-04, D7 + 05, T1, T2 (zero known failures) | no | FG-19 tests |
| 2 | P1, P2, T3, T4 | no | FG-12 |
| 3 | P3 with app resume and re-lock, T5, T8 | no | FG-08, FG-15 |
| 4 | recovery channel design sign-off; provider choice | no | FG-31, wording drafts |
| 5 | backup custody and restore proof | no | |
| 6 | channel, recovery database form, anchored limit (B), C5-C8, T6, T7 | **yes** | |
| 7 | D8, D9 | partly | |
| 8 | release baseline (your authority), T9, device, SMS, hosted | | external questions tracked throughout |

## 10. Stop point: nothing below happens without your approval
1. Applying patches 01, 02, 03, 04.
2. Moving the seed file (P4) with patch 05.
3. Applying P1, P2 or P3; choosing the time values.
4. App re-lock and resume work.
5. Channel types, onboarding gate, fallback and existing-account transition.
6. Recording the proposed register entry below.
7. Any database design becoming a migration; any backup action; reading hosted settings or data.
8. Any Git operation, release step, provider contact or deployment.

### Proposed register entry (for your review; **not recorded**)
> **Fraud and AML Phase 3: mandatory recovery-channel enrolment (founder, 3 December 2026). APPROVED POLICY DIRECTION.** Customers must establish an independently verified recovery channel during onboarding, before gaining access to financial features. The channel must be verified as controlled by the customer; independent of the phone or device used to request recovery; carry verification evidence and a time; be protected against addition or change by someone who has only taken the phone or SIM; be available to the reviewer for independent confirmation; and have an auditable history of enrolment, verification, replacement and revocation. Email is not assumed viable; an address added in a compromised session is not immediately a channel; phone number, SMS, device or Transaction PIN alone are not recovery proof; Transaction PIN enrolment is not the only solution; a controlled fallback must still meet identity verification and independent contact; existing customers are not silently locked out. The existing recovery approval policy is unchanged. FG-41 is part of the tracked findings (FG-01 to FG-41). The 2, 5 and 15 minute values remain proposed. **Not authorised:** hosted changes, provider calls, migrations, deployment.

## Appendix A: exact diffs (none applied; all pass `git apply --check`)

### `fraud_aml_proposals/patches/01-consent-switch-register.patch`

```diff
diff --git a/backend/src/lib/productionReadinessGate.ts b/backend/src/lib/productionReadinessGate.ts
index e866aae..83829f5 100644
--- a/backend/src/lib/productionReadinessGate.ts
+++ b/backend/src/lib/productionReadinessGate.ts
@@ -115,6 +115,7 @@ export const ACTIVATION_SWITCHES: readonly string[] = [
   "OBLIGATION_RESOLVER_REMOVAL", "OBLIGATION_RESOLVER_RANKING", "OBLIGATION_RESOLVER_GROUP_BEHAVIOR", "OBLIGATION_RESOLVER_GROUP_HEALTH", "OBLIGATION_RESOLVER_PROMOTION", "OBLIGATION_RESOLVER_EARLY_PAYOUT",
   "OBLIGATION_RESOLVER_OBSERVE", "TRUST_THREE_STATE_ENFORCEMENT",
   "ENABLE_DECISION_SNAPSHOTS", "ENABLE_DECISION_EXPLANATIONS", "INTELLIGENCE_EVALUATION_LOG", "AI_EXTERNAL_ESCALATION_ENABLED",
+  "CONSENT_WITHDRAWAL_ENABLED",                                       // B2-04: counsel-blocked consent withdrawal route (routes/consentRights.ts); OFF by default
   "OUTWARD_FEE_RETRY_ENABLED", "SUSPENSE_EXTERNAL_REFUND_ENABLED",   // R-01 (Day 107): fee retry (Day 104) and the corrected external suspense refund; both OFF by default, and in production neither may be on unless named in LAUNCH_ACTIVATIONS_APPROVED
 ];
 /** The activation switches that are ON but not individually approved. Pure. */
diff --git a/docs/launch/CHIUBA_LAUNCH_TRIGGER_REGISTER.md b/docs/launch/CHIUBA_LAUNCH_TRIGGER_REGISTER.md
index 3df62d1..0f85daa 100644
--- a/docs/launch/CHIUBA_LAUNCH_TRIGGER_REGISTER.md
+++ b/docs/launch/CHIUBA_LAUNCH_TRIGGER_REGISTER.md
@@ -94,6 +94,7 @@ Verify: `env | grep MOCK_MODE`. Disable: set `"true"` (only possible outside pro
 |---|---|---|---|
 | `SCHEDULER_ENABLED` | on (only `"false"` turns it off) | runs **all** scheduled jobs (section 3) in this process | the only global kill switch for jobs; there is no per-job switch |
 | `OUTWARD_FEE_RETRY_ENABLED` | off (only `"true"` turns it on) | re-collects an outward-payment fee that failed after a confirmed withdrawal, at most 5 attempts, leased; never a retrospective debit without the customer's agreement | **ACTIVATION SWITCH (R-01, Day 107):** registered in the production gate; in production it may be on only if named in `LAUNCH_ACTIVATIONS_APPROVED`. Policy DR-OW3: stays OFF |
+| `CONSENT_WITHDRAWAL_ENABLED` | off (only `"true"` turns it on) | enables consent withdrawal (`routes/consentRights.ts`), which also needs the type listed in `CONSENT_WITHDRAWABLE_TYPES`; blocked pending counsel |
 | `SUSPENSE_EXTERNAL_REFUND_ENABLED` | off (only `"true"` turns it on) | enables the corrected suspense refund to a bank (`lib/suspenseRefund.ts`; durable intent, one claim, ledger only after a confirmed provider success). OFF means `POST /admin/suspense/:transactionId/refund` answers the existing 503 pause | **ACTIVATION SWITCH (R-01, Day 107):** registered in the production gate. Prerequisites to enable: production VFD evidence, W4 bank-refund readiness, a scheduled recovery job, a reconciliation check, explicit release approval |
 | `RATE_LIMIT_DEV_BYPASS` | off | relaxes rate limits for development | **production refuses to boot if `"true"`** |
 | `DEV_TOOLS_ENABLED` | off | developer simulation tools | allowed only in the isolated developer environment (environmentIsolation) |
@@ -186,7 +187,7 @@ Exact function names behind the abbreviations above (kept literal so a test can
 - **Evidence required for operational closure.** (a) the hosted process running unattended for a stated period with the independent trigger producing run records; (b) a cron-fired nightly run visible in `scheduler_runs` and `reconciliation_runs`; (c) one controlled critical alert received on a named person's device with the receipt and the time; (d) one induced missing-run (API stopped) detected by the independent trigger and delivered; (e) one induced failed run delivered; (f) the named owner acknowledging. Until (a) to (f) exist, LR-016 is NOT operational and must not be reported as such.
 
 ## 9. How approval works in production
-`LAUNCH_ACTIVATIONS_APPROVED` is a comma-separated list of switch names. At boot, `runProductionReadinessGate()` refuses to start if any of these switches is `"true"` and not named: `INTELLIGENCE_AUTO_ACTIVATION`, the six `OBLIGATION_RESOLVER_*`, `OBLIGATION_RESOLVER_OBSERVE`, `TRUST_THREE_STATE_ENFORCEMENT`, `ENABLE_DECISION_SNAPSHOTS`, `ENABLE_DECISION_EXPLANATIONS`, `INTELLIGENCE_EVALUATION_LOG`, `AI_EXTERNAL_ESCALATION_ENABLED`. The list in code is tied to the real switch definitions by a test, so a new switch cannot be added without being added here.
+`LAUNCH_ACTIVATIONS_APPROVED` is a comma-separated list of switch names. At boot, `runProductionReadinessGate()` refuses to start if any of these switches is `"true"` and not named: `CONSENT_WITHDRAWAL_ENABLED`, `INTELLIGENCE_AUTO_ACTIVATION`, the six `OBLIGATION_RESOLVER_*`, `OBLIGATION_RESOLVER_OBSERVE`, `TRUST_THREE_STATE_ENFORCEMENT`, `ENABLE_DECISION_SNAPSHOTS`, `ENABLE_DECISION_EXPLANATIONS`, `INTELLIGENCE_EVALUATION_LOG`, `AI_EXTERNAL_ESCALATION_ENABLED`. The list in code is tied to the real switch definitions by a test, so a new switch cannot be added without being added here.
 
 Related boot control: `PRODUCTION_READINESS_ATTESTED` is the comma-separated list of readiness items a named person has attested; the same gate refuses to boot in production if any required item is not attested. Like the approval list it is a deliberate, visible act and is never assumed.
 
```

### `fraud_aml_proposals/patches/02-floating-startup-promise.patch`

```diff
diff --git a/backend/src/index.ts b/backend/src/index.ts
index 8c450c6..6824a35 100644
--- a/backend/src/index.ts
+++ b/backend/src/index.ts
@@ -1480,6 +1480,9 @@ if (process.env.VFD_MOCK_MODE === "false") {
     const { resolveProviderCallStore } = await import("./lib/kyc/providerCallStoreDb");
     const problem = await liveHistoryProblem("live", resolveProviderCallStore(), false);
     if (problem) { console.error("[KYC] ❌ Live provider mode refused: " + problem + ". Fix the configuration or the kyc_provider_interactions table and restart."); process.exit(1); }
+  }).catch((err: unknown) => {            // a start-up proof that cannot be run is a refusal, never an unhandled rejection
+    console.error("[KYC] ❌ Live provider mode refused: the durable history could not be checked: " + (err instanceof Error ? err.message : String(err)));
+    process.exit(1);
   });
 }
 const server = app.listen(PORT, () => {
```

### `fraud_aml_proposals/patches/03-boot-isolation-fixture.patch`

```diff
diff --git a/backend/tests/devEdition/boot-isolation.test.ts b/backend/tests/devEdition/boot-isolation.test.ts
index d15208e..370ac7d 100644
--- a/backend/tests/devEdition/boot-isolation.test.ts
+++ b/backend/tests/devEdition/boot-isolation.test.ts
@@ -29,7 +29,8 @@ function boot(env: Record<string, string>) {
   return { code: r.status, out: `${r.stdout ?? ""}${r.stderr ?? ""}` };
 }
 
-const PROD_REQUIRED = { VFD_BASE_URL: "https://x.example", VFD_CLIENT_ID: "x", VFD_CLIENT_SECRET: "x", VFD_WEBHOOK_SECRET: "x", SUPPORT_CONTENT_ENCRYPTION_KEY: "x", VFD_MOCK_MODE: "false",
+const PROD_REQUIRED = { VFD_BASE_URL: "https://x.example", VFD_CLIENT_ID: "x", VFD_CLIENT_SECRET: "x", VFD_WEBHOOK_SECRET: "x", SUPPORT_CONTENT_ENCRYPTION_KEY: "x", VFD_MOCK_MODE: "false", KYC_PROVIDER_HISTORY: "durable",   // later start-up requirements; these tests are about OTHER refusals. The identity key below is a synthetic test value.
+  IDENTITY_HASH_ACTIVE_VERSION: "2", IDENTITY_HASH_PEPPER_V2: "ab".repeat(32), IDENTITY_HASH_KCV_V2: "b86a9136b52d58d1", IDENTITY_HASH_REQUIRE_KEYED: "true",
   CHIUBA_ORG_ID: "11111111-2222-4333-8444-555555555555" };   // R-01 (Day 107): a production boot now requires the organisation uuid; these tests are about OTHER refusals, so the fixture supplies a valid one
 
 describe("the real server refuses to start with a configuration that mixes environments", () => {
@@ -41,7 +42,7 @@ describe("the real server refuses to start with a configuration that mixes envir
   }, 120_000);
 
   it("Developer Edition with a live payment endpoint", () => {
-    const r = boot({ APP_ENV: "development", NODE_ENV: "development", SUPABASE_URL: DEV_URL, VFD_MOCK_MODE: "false", VFD_BASE_URL: "https://api-apps.vfdbank.systems" });
+    const r = boot({ APP_ENV: "development", NODE_ENV: "development", SUPABASE_URL: DEV_URL, VFD_MOCK_MODE: "false", VFD_BASE_URL: "https://api-apps.vfdbank.systems", KYC_PROVIDER_HISTORY: "durable" });
     expect(r.code).toBe(1);
     expect(r.out).toMatch(/never be able to initiate a real payment/);
   }, 120_000);
```

### `fraud_aml_proposals/patches/04-rl10-audit-unit.patch`

```diff
diff --git a/backend/tests/audit/audit-unit.isolated.test.ts b/backend/tests/audit/audit-unit.isolated.test.ts
index 4e44048..aba2200 100644
--- a/backend/tests/audit/audit-unit.isolated.test.ts
+++ b/backend/tests/audit/audit-unit.isolated.test.ts
@@ -6,7 +6,14 @@ import type { AddressInfo } from "net";
 // the trace function, real routes and ledger) is proved in audit-evidence.live.test.ts; this file proves the logic that must hold whatever the database does: fail-closed, honest outcomes, redaction.
 const h = vi.hoisted(() => ({ inserts: [] as { table: string; row: any }[], mode: "ok" as "ok" | "fail" | "legacy_columns", failTables: new Set<string>(), txRow: null as null | Record<string, unknown> }));
 vi.mock("../../src/lib/supabase", () => ({
-  supabase: { from: (table: string) => ({
+  supabase: {
+    // OW-94 option B (RL-10): a lost audit row is recorded ONLY through the restricted wrapper; any other function name is refused, as the database would refuse it.
+    rpc: async (fn: string, a: any) => {
+      if (fn !== "record_audit_write_failure") return { error: { message: "permission denied for function " + fn, code: "42501" } };
+      if (h.failTables.has("evidence_capture_failures")) return { error: { message: "simulated outage", code: "08006" } };
+      h.inserts.push({ table: "evidence_capture_failures", row: { source_table: "audit_logs", attempted_event: a.p_attempted, message: a.p_message } }); return { error: null };
+    },
+    from: (table: string) => ({
     insert: async (row: any) => {
       if (h.failTables.has(table)) return { error: { message: "simulated outage", code: "08006" } };
       if (table === "audit_logs" && h.mode === "fail") return { error: { message: "simulated outage", code: "08006" } };
```

### `fraud_aml_proposals/patches/05-r01-seed-to-fixture.patch`

```diff
diff --git a/backend/tests/security/frozen-debit-authority.isolated.test.ts b/backend/tests/security/frozen-debit-authority.isolated.test.ts
index 8f3ca6c..188ca7e 100644
--- a/backend/tests/security/frozen-debit-authority.isolated.test.ts
+++ b/backend/tests/security/frozen-debit-authority.isolated.test.ts
@@ -60,7 +60,7 @@ describe("A2: two individually named holders; fail closed", () => {
   it("nobody is created or assigned by the code: no invented identity, no seed of people, no wildcard grant anywhere in the module", () => {
     const src = fs.readFileSync(path.join(ROOT, "src/lib/frozenDebitAuthority.ts"), "utf8").split("\n").filter((l) => !l.trim().startsWith("//")).join("\n");
     expect(src).not.toMatch(/\.insert\(|\.rpc\(|supabase|admin_users|createUser|"\*"\s*:\s*true/);
-    const seed = fs.readFileSync(path.join(ROOT, "../supabase/proposed/20261126130000_frozen_debit_role_seed.sql"), "utf8").replace(/--.*$/gm, "");
+    const seed = fs.readFileSync(path.join(ROOT, "tests/fixtures/frozen_debit_role_seed.sql"), "utf8").replace(/--.*$/gm, "");
     expect(seed).not.toMatch(/admin_users/i); expect(seed).not.toMatch(/"\*"|"all"/);
   });
 });
diff --git a/backend/tests/security/frozen-debit-authority-identity.live.test.ts b/backend/tests/security/frozen-debit-authority-identity.live.test.ts
index c03edcd..ddc24b8 100644
--- a/backend/tests/security/frozen-debit-authority-identity.live.test.ts
+++ b/backend/tests/security/frozen-debit-authority-identity.live.test.ts
@@ -183,7 +183,7 @@ d("A1-A3: the database verifies requester and approver, fails closed without two
   });
 
   it("the proposed role seed creates ONE role with ONLY the protected key, no wildcard, assigns nobody, and is idempotent (rolled back here)", () => {
-    const seed = fs.readFileSync(path.resolve(__dirname, "../../../supabase/proposed/20261126130000_frozen_debit_role_seed.sql"), "utf8").replace(/--.*$/gm, "").trim();
+    const seed = fs.readFileSync(path.resolve(__dirname, "../fixtures/frozen_debit_role_seed.sql"), "utf8").replace(/--.*$/gm, "").trim();
     const out = sql(`begin; ${seed} ${seed} select count(*) || '|' || coalesce(string_agg(permissions::text, ','), '') || '|' || (select count(*) from admin_users u join admin_roles r on r.id = u.role_id where r.name = 'Frozen Debit Authoriser') from admin_roles where name = 'Frozen Debit Authoriser'; rollback;`);
     const last = out.split("\n").filter((l) => /\|/.test(l)).pop()!;
     const [n, perms, assigned] = last.split("|");
Also: move supabase/proposed/20261126130000_frozen_debit_role_seed.sql -> backend/tests/fixtures/frozen_debit_role_seed.sql (content unchanged).
```

### `fraud_aml_proposals/phase3_next/P1-pin-reset-requires-device-signature.patch`

```diff
diff --git a/backend/src/routes/authPin.ts b/backend/src/routes/authPin.ts
index e315f74..45f008d 100644
--- a/backend/src/routes/authPin.ts
+++ b/backend/src/routes/authPin.ts
@@ -157,7 +157,7 @@ router.post("/upgrade", authMiddleware, requireBoundDevice, requireDeviceSignatu
 
 // POST /auth/pin/reset  { newPin }  — FORGOTTEN PIN. Only valid within 10 minutes of a phone code accepted on THIS session (so it cannot start from a stored session alone, nor after an
 // app restart long afterwards), on the bound device. Replaces the PIN, ends the verification of every other session, and alerts the owner. Wrong-PIN counters start fresh.
-router.post("/reset", authMiddleware, requireBoundDevice, async (req, res) => {
+router.post("/reset", authMiddleware, requireBoundDevice, requireDeviceSignature, async (req, res) => {
   try {
     const newPin = (req.body as { newPin?: unknown })?.newPin;
     if (!isAcceptableNewLoginPin(newPin)) { res.status(400).json(BAD_NEW_FORMAT); return; }
diff --git a/src/lib/requestSigningPolicy.ts b/src/lib/requestSigningPolicy.ts
index e7f5080..6a48846 100644
--- a/src/lib/requestSigningPolicy.ts
+++ b/src/lib/requestSigningPolicy.ts
@@ -12,7 +12,7 @@ const SIGNED_ROUTES: RegExp[] = [
   /^\/groups\/contribute(\?|$)/,
   /^\/groups\/[^/?]+\/emergency-fund\/repay(\?|$)/,
   // PIN and phone-number changes are also signed by the bound device (backend: routes/authPin.ts, routes/phoneChange.ts).
-  /^\/auth\/pin\/(enroll|change|upgrade)(\?|$)/,
+  /^\/auth\/pin\/(enroll|change|upgrade|reset)(\?|$)/,
   /^\/auth\/tx-pin\/(create|change|reset|biometric\/enable|biometric\/disable)(\?|$)/,
   /^\/auth\/tx-auth\/(begin|confirm)(\?|$)/,
   /^\/auth\/phone-change\/(request|verify)(\?|$)/,
```

### `fraud_aml_proposals/phase3_next/P2-new-device-cap-trailing-window-app-only.patch`

```diff
diff --git a/backend/src/lib/rules.ts b/backend/src/lib/rules.ts
index ab90679..9d123a6 100644
--- a/backend/src/lib/rules.ts
+++ b/backend/src/lib/rules.ts
@@ -393,7 +393,9 @@ export async function enforceRules(
     if (["withdraw", "airtime", "data", "bill", "transfer"].includes(action) && amount > 0) {
       const restriction = await getNewDeviceRestriction(userId);
       if (restriction) {
-        const used = await getRestrictedOutflowSince(userId, restriction.windowStartedAt);
+        // FG-41: re-binding a phone moves the window start, so counting "since activation" gave a fresh allowance every time. While any restriction is active, count the whole trailing window.
+        // The database trigger still counts since activation (unchanged until a migration is approved).
+        const used = await getRestrictedOutflowSince(userId, new Date(Date.now() - NEW_DEVICE_WINDOW_HOURS * 3_600_000).toISOString());
         if (used + amount > NEW_DEVICE_OUTFLOW_CAP) {
           const remaining = Math.max(0, NEW_DEVICE_OUTFLOW_CAP - used);
           logBlock(userId, action, ENFORCEMENT_RULES.NEW_DEVICE_OUTFLOW_CAP, "high", eventId, groupId,
```

### `fraud_aml_proposals/phase3_next/P3-recent-pin-gate-contributions-and-transaction-pin.patch`

```diff
diff --git a/backend/src/routes/transactionPin.ts b/backend/src/routes/transactionPin.ts
index 4c32a1a..adfc3f8 100644
--- a/backend/src/routes/transactionPin.ts
+++ b/backend/src/routes/transactionPin.ts
@@ -4,6 +4,7 @@ import { authMiddleware } from "../middleware/auth";
 import { requireBoundDevice } from "../middleware/requireBoundDevice";
 import { requireDeviceSignature } from "../middleware/requireDeviceSignature";
 import { requirePinVerified } from "../middleware/requirePinVerified";
+import { requireRecentPin } from "../middleware/requireRecentPin";
 import { emitEvent } from "../lib/events";
 import { writeAuditLog } from "../lib/compliance";
 import { getBoundDevice } from "../lib/deviceBinding";
@@ -86,7 +87,7 @@ router.get("/status", ...baseGuards, async (req, res) => {
 // Login PIN again here; the signed-in session, the bound device, the device signature and the Login-PIN proof for this session (requirePinVerified) are what protect it. The rule that the new PIN may not equal
 // or sit inside the Login PIN is enforced without the Login PIN being retyped: see lib/loginPinGuard.ts. Refuses a weak PIN; never overwrites an existing Transaction PIN (changing one is /change, which needs
 // the Login PIN).
-router.post("/create", ...signedGuards, async (req, res) => {
+router.post("/create", ...signedGuards, requireRecentPin, async (req, res) => {
   try {
     const userId = req.userId!, sid = sessionIdOf(req.headers.authorization);
     const { pin } = (req.body ?? {}) as { pin?: unknown };
@@ -131,7 +132,7 @@ router.post("/change", ...signedGuards, async (req, res) => {
 // POST /auth/tx-pin/reset  { loginPin, newPin }  — FORGOTTEN Transaction PIN. Needs a signed-in session whose Login PIN was proven, the Login PIN typed again, a phone code accepted on THIS
 // session in the last 10 minutes, and the bound device. If the bound device was created by this same phone code the request is NOT granted on the spot: it becomes a recovery case that an
 // authorised person must approve (202 RECOVERY_PENDING), exactly like a forgotten Login PIN. A reset removes every biometric key (they must be set up again) and voids unused authorisations.
-router.post("/reset", ...signedGuards, async (req, res) => {
+router.post("/reset", ...signedGuards, requireRecentPin, async (req, res) => {
   try {
     const userId = req.userId!, sid = sessionIdOf(req.headers.authorization);
     const { loginPin, newPin } = (req.body ?? {}) as { loginPin?: unknown; newPin?: unknown };
@@ -190,7 +191,7 @@ router.post("/biometric/challenge", ...baseGuards, async (req, res) => {
   res.json({ success: true, challenge: `${exp}.${nonce}.${mac}`, expiresAt: new Date(exp).toISOString() });
 });
 
-router.post("/biometric/enable", ...signedGuards, async (req, res) => {
+router.post("/biometric/enable", ...signedGuards, requireRecentPin, async (req, res) => {
   try {
     const userId = req.userId!; const deviceId = await boundDeviceId(userId);
     const { publicKey, platform, challenge, signature, pin } = (req.body ?? {}) as { publicKey?: unknown; platform?: unknown; challenge?: unknown; signature?: unknown; pin?: unknown };
diff --git a/backend/src/routes/groups.ts b/backend/src/routes/groups.ts
index 57fec2c..011471c 100644
--- a/backend/src/routes/groups.ts
+++ b/backend/src/routes/groups.ts
@@ -25,6 +25,7 @@ import { classifyContributionTiming } from "../lib/groupCalendar";
 import { blockDuringMaintenance } from "../middleware/maintenanceGate";
 import { requireBoundDevice } from "../middleware/requireBoundDevice";
 import { requirePinVerified } from "../middleware/requirePinVerified";
+import { requireRecentPin } from "../middleware/requireRecentPin";
 import { requireDeviceSignature } from "../middleware/requireDeviceSignature";
 import { blockIfInvitationsDisabled } from "../middleware/groupInvitationGate";
 import { blockIfPublicJoiningDisabled } from "../middleware/publicJoiningGate";
@@ -310,7 +311,7 @@ router.post("/join", blockIfPublicJoiningDisabled, async (req, res) => {
 
 // ─── POST /groups/contribute ──────────────────────────────────────────────────
 // Member contributes to their group's pool. Amount must exactly match contribution_amount.
-router.post("/contribute", auditMoneyMovement("group_contribution"), blockDuringMaintenance, requireBoundDevice, requirePinVerified, requireDeviceSignature, async (req, res) => {
+router.post("/contribute", auditMoneyMovement("group_contribution"), blockDuringMaintenance, requireBoundDevice, requirePinVerified, requireRecentPin, requireDeviceSignature, async (req, res) => {
   const { groupId, amount, idempotencyKey: clientIdempotencyKey } = req.body;
 
   if (!groupId || !amount || typeof amount !== "number" || amount <= 0) {
diff --git a/backend/src/middleware/requireRecentPin.ts b/backend/src/middleware/requireRecentPin.ts
new file mode 100644
--- /dev/null
+++ b/backend/src/middleware/requireRecentPin.ts
@@ -0,0 +1,20 @@
+import type { Request, Response, NextFunction } from "express";
+import { getProof, sessionIdOf } from "../lib/pinService";
+
+// FG-40: a PIN proof does not last for ever. Chain AFTER requirePinVerified (which checks the PIN version and the bound phone); this adds only the age of that proof, on the server's clock.
+// PROPOSED value, not approved: 15 minutes.
+export const RECENT_PIN_MS = 15 * 60_000;
+
+export async function requireRecentPin(req: Request, res: Response, next: NextFunction): Promise<void> {
+  try {
+    const sid = sessionIdOf(req.headers.authorization);
+    const proof = sid ? await getProof(sid) : null;
+    const at = proof && proof.user_id === req.userId && proof.pin_verified_at ? new Date(proof.pin_verified_at).getTime() : NaN;
+    // same code as the PIN gate: the app already opens the PIN screen for it. Nothing has happened yet, so the customer can safely repeat the action.
+    if (!(Date.now() - at <= RECENT_PIN_MS)) { res.status(403).json({ error: "Please enter your PIN to continue.", code: "PIN_VERIFICATION_REQUIRED" }); return; }
+    next();
+  } catch (err) {
+    console.error("[PIN] recent-proof lookup failed (blocking):", err instanceof Error ? err.message : err);
+    res.status(503).json({ error: "We couldn't check your PIN just now. Please try again.", code: "PIN_UNAVAILABLE" });
+  }
+}
```

### `fraud_aml_proposals/phase3_next/P4-frozen-debit-seed-move-to-fixtures.patch`

```diff
diff --git a/supabase/proposed/20261126130000_frozen_debit_role_seed.sql b/backend/tests/fixtures/frozen_debit_role_seed.sql
similarity index 100%
rename from supabase/proposed/20261126130000_frozen_debit_role_seed.sql
rename to backend/tests/fixtures/frozen_debit_role_seed.sql
```


---

# PART 2: EVERY PROPOSED DIFF (complete)

## 01-consent-switch-register.patch

```diff
diff --git a/backend/src/lib/productionReadinessGate.ts b/backend/src/lib/productionReadinessGate.ts
index e866aae..83829f5 100644
--- a/backend/src/lib/productionReadinessGate.ts
+++ b/backend/src/lib/productionReadinessGate.ts
@@ -115,6 +115,7 @@ export const ACTIVATION_SWITCHES: readonly string[] = [
   "OBLIGATION_RESOLVER_REMOVAL", "OBLIGATION_RESOLVER_RANKING", "OBLIGATION_RESOLVER_GROUP_BEHAVIOR", "OBLIGATION_RESOLVER_GROUP_HEALTH", "OBLIGATION_RESOLVER_PROMOTION", "OBLIGATION_RESOLVER_EARLY_PAYOUT",
   "OBLIGATION_RESOLVER_OBSERVE", "TRUST_THREE_STATE_ENFORCEMENT",
   "ENABLE_DECISION_SNAPSHOTS", "ENABLE_DECISION_EXPLANATIONS", "INTELLIGENCE_EVALUATION_LOG", "AI_EXTERNAL_ESCALATION_ENABLED",
+  "CONSENT_WITHDRAWAL_ENABLED",                                       // B2-04: counsel-blocked consent withdrawal route (routes/consentRights.ts); OFF by default
   "OUTWARD_FEE_RETRY_ENABLED", "SUSPENSE_EXTERNAL_REFUND_ENABLED",   // R-01 (Day 107): fee retry (Day 104) and the corrected external suspense refund; both OFF by default, and in production neither may be on unless named in LAUNCH_ACTIVATIONS_APPROVED
 ];
 /** The activation switches that are ON but not individually approved. Pure. */
diff --git a/docs/launch/CHIUBA_LAUNCH_TRIGGER_REGISTER.md b/docs/launch/CHIUBA_LAUNCH_TRIGGER_REGISTER.md
index 3df62d1..0f85daa 100644
--- a/docs/launch/CHIUBA_LAUNCH_TRIGGER_REGISTER.md
+++ b/docs/launch/CHIUBA_LAUNCH_TRIGGER_REGISTER.md
@@ -94,6 +94,7 @@ Verify: `env | grep MOCK_MODE`. Disable: set `"true"` (only possible outside pro
 |---|---|---|---|
 | `SCHEDULER_ENABLED` | on (only `"false"` turns it off) | runs **all** scheduled jobs (section 3) in this process | the only global kill switch for jobs; there is no per-job switch |
 | `OUTWARD_FEE_RETRY_ENABLED` | off (only `"true"` turns it on) | re-collects an outward-payment fee that failed after a confirmed withdrawal, at most 5 attempts, leased; never a retrospective debit without the customer's agreement | **ACTIVATION SWITCH (R-01, Day 107):** registered in the production gate; in production it may be on only if named in `LAUNCH_ACTIVATIONS_APPROVED`. Policy DR-OW3: stays OFF |
+| `CONSENT_WITHDRAWAL_ENABLED` | off (only `"true"` turns it on) | enables consent withdrawal (`routes/consentRights.ts`), which also needs the type listed in `CONSENT_WITHDRAWABLE_TYPES`; blocked pending counsel |
 | `SUSPENSE_EXTERNAL_REFUND_ENABLED` | off (only `"true"` turns it on) | enables the corrected suspense refund to a bank (`lib/suspenseRefund.ts`; durable intent, one claim, ledger only after a confirmed provider success). OFF means `POST /admin/suspense/:transactionId/refund` answers the existing 503 pause | **ACTIVATION SWITCH (R-01, Day 107):** registered in the production gate. Prerequisites to enable: production VFD evidence, W4 bank-refund readiness, a scheduled recovery job, a reconciliation check, explicit release approval |
 | `RATE_LIMIT_DEV_BYPASS` | off | relaxes rate limits for development | **production refuses to boot if `"true"`** |
 | `DEV_TOOLS_ENABLED` | off | developer simulation tools | allowed only in the isolated developer environment (environmentIsolation) |
@@ -186,7 +187,7 @@ Exact function names behind the abbreviations above (kept literal so a test can
 - **Evidence required for operational closure.** (a) the hosted process running unattended for a stated period with the independent trigger producing run records; (b) a cron-fired nightly run visible in `scheduler_runs` and `reconciliation_runs`; (c) one controlled critical alert received on a named person's device with the receipt and the time; (d) one induced missing-run (API stopped) detected by the independent trigger and delivered; (e) one induced failed run delivered; (f) the named owner acknowledging. Until (a) to (f) exist, LR-016 is NOT operational and must not be reported as such.
 
 ## 9. How approval works in production
-`LAUNCH_ACTIVATIONS_APPROVED` is a comma-separated list of switch names. At boot, `runProductionReadinessGate()` refuses to start if any of these switches is `"true"` and not named: `INTELLIGENCE_AUTO_ACTIVATION`, the six `OBLIGATION_RESOLVER_*`, `OBLIGATION_RESOLVER_OBSERVE`, `TRUST_THREE_STATE_ENFORCEMENT`, `ENABLE_DECISION_SNAPSHOTS`, `ENABLE_DECISION_EXPLANATIONS`, `INTELLIGENCE_EVALUATION_LOG`, `AI_EXTERNAL_ESCALATION_ENABLED`. The list in code is tied to the real switch definitions by a test, so a new switch cannot be added without being added here.
+`LAUNCH_ACTIVATIONS_APPROVED` is a comma-separated list of switch names. At boot, `runProductionReadinessGate()` refuses to start if any of these switches is `"true"` and not named: `CONSENT_WITHDRAWAL_ENABLED`, `INTELLIGENCE_AUTO_ACTIVATION`, the six `OBLIGATION_RESOLVER_*`, `OBLIGATION_RESOLVER_OBSERVE`, `TRUST_THREE_STATE_ENFORCEMENT`, `ENABLE_DECISION_SNAPSHOTS`, `ENABLE_DECISION_EXPLANATIONS`, `INTELLIGENCE_EVALUATION_LOG`, `AI_EXTERNAL_ESCALATION_ENABLED`. The list in code is tied to the real switch definitions by a test, so a new switch cannot be added without being added here.
 
 Related boot control: `PRODUCTION_READINESS_ATTESTED` is the comma-separated list of readiness items a named person has attested; the same gate refuses to boot in production if any required item is not attested. Like the approval list it is a deliberate, visible act and is never assumed.
 
```

## 02-floating-startup-promise.patch

```diff
diff --git a/backend/src/index.ts b/backend/src/index.ts
index 8c450c6..6824a35 100644
--- a/backend/src/index.ts
+++ b/backend/src/index.ts
@@ -1480,6 +1480,9 @@ if (process.env.VFD_MOCK_MODE === "false") {
     const { resolveProviderCallStore } = await import("./lib/kyc/providerCallStoreDb");
     const problem = await liveHistoryProblem("live", resolveProviderCallStore(), false);
     if (problem) { console.error("[KYC] ❌ Live provider mode refused: " + problem + ". Fix the configuration or the kyc_provider_interactions table and restart."); process.exit(1); }
+  }).catch((err: unknown) => {            // a start-up proof that cannot be run is a refusal, never an unhandled rejection
+    console.error("[KYC] ❌ Live provider mode refused: the durable history could not be checked: " + (err instanceof Error ? err.message : String(err)));
+    process.exit(1);
   });
 }
 const server = app.listen(PORT, () => {
```

## 03-boot-isolation-fixture.patch

```diff
diff --git a/backend/tests/devEdition/boot-isolation.test.ts b/backend/tests/devEdition/boot-isolation.test.ts
index d15208e..370ac7d 100644
--- a/backend/tests/devEdition/boot-isolation.test.ts
+++ b/backend/tests/devEdition/boot-isolation.test.ts
@@ -29,7 +29,8 @@ function boot(env: Record<string, string>) {
   return { code: r.status, out: `${r.stdout ?? ""}${r.stderr ?? ""}` };
 }
 
-const PROD_REQUIRED = { VFD_BASE_URL: "https://x.example", VFD_CLIENT_ID: "x", VFD_CLIENT_SECRET: "x", VFD_WEBHOOK_SECRET: "x", SUPPORT_CONTENT_ENCRYPTION_KEY: "x", VFD_MOCK_MODE: "false",
+const PROD_REQUIRED = { VFD_BASE_URL: "https://x.example", VFD_CLIENT_ID: "x", VFD_CLIENT_SECRET: "x", VFD_WEBHOOK_SECRET: "x", SUPPORT_CONTENT_ENCRYPTION_KEY: "x", VFD_MOCK_MODE: "false", KYC_PROVIDER_HISTORY: "durable",   // later start-up requirements; these tests are about OTHER refusals. The identity key below is a synthetic test value.
+  IDENTITY_HASH_ACTIVE_VERSION: "2", IDENTITY_HASH_PEPPER_V2: "ab".repeat(32), IDENTITY_HASH_KCV_V2: "b86a9136b52d58d1", IDENTITY_HASH_REQUIRE_KEYED: "true",
   CHIUBA_ORG_ID: "11111111-2222-4333-8444-555555555555" };   // R-01 (Day 107): a production boot now requires the organisation uuid; these tests are about OTHER refusals, so the fixture supplies a valid one
 
 describe("the real server refuses to start with a configuration that mixes environments", () => {
@@ -41,7 +42,7 @@ describe("the real server refuses to start with a configuration that mixes envir
   }, 120_000);
 
   it("Developer Edition with a live payment endpoint", () => {
-    const r = boot({ APP_ENV: "development", NODE_ENV: "development", SUPABASE_URL: DEV_URL, VFD_MOCK_MODE: "false", VFD_BASE_URL: "https://api-apps.vfdbank.systems" });
+    const r = boot({ APP_ENV: "development", NODE_ENV: "development", SUPABASE_URL: DEV_URL, VFD_MOCK_MODE: "false", VFD_BASE_URL: "https://api-apps.vfdbank.systems", KYC_PROVIDER_HISTORY: "durable" });
     expect(r.code).toBe(1);
     expect(r.out).toMatch(/never be able to initiate a real payment/);
   }, 120_000);
```

## 04-rl10-audit-unit.patch

```diff
diff --git a/backend/tests/audit/audit-unit.isolated.test.ts b/backend/tests/audit/audit-unit.isolated.test.ts
index 4e44048..aba2200 100644
--- a/backend/tests/audit/audit-unit.isolated.test.ts
+++ b/backend/tests/audit/audit-unit.isolated.test.ts
@@ -6,7 +6,14 @@ import type { AddressInfo } from "net";
 // the trace function, real routes and ledger) is proved in audit-evidence.live.test.ts; this file proves the logic that must hold whatever the database does: fail-closed, honest outcomes, redaction.
 const h = vi.hoisted(() => ({ inserts: [] as { table: string; row: any }[], mode: "ok" as "ok" | "fail" | "legacy_columns", failTables: new Set<string>(), txRow: null as null | Record<string, unknown> }));
 vi.mock("../../src/lib/supabase", () => ({
-  supabase: { from: (table: string) => ({
+  supabase: {
+    // OW-94 option B (RL-10): a lost audit row is recorded ONLY through the restricted wrapper; any other function name is refused, as the database would refuse it.
+    rpc: async (fn: string, a: any) => {
+      if (fn !== "record_audit_write_failure") return { error: { message: "permission denied for function " + fn, code: "42501" } };
+      if (h.failTables.has("evidence_capture_failures")) return { error: { message: "simulated outage", code: "08006" } };
+      h.inserts.push({ table: "evidence_capture_failures", row: { source_table: "audit_logs", attempted_event: a.p_attempted, message: a.p_message } }); return { error: null };
+    },
+    from: (table: string) => ({
     insert: async (row: any) => {
       if (h.failTables.has(table)) return { error: { message: "simulated outage", code: "08006" } };
       if (table === "audit_logs" && h.mode === "fail") return { error: { message: "simulated outage", code: "08006" } };
```

## 05-r01-seed-to-fixture.patch

```diff
diff --git a/backend/tests/security/frozen-debit-authority.isolated.test.ts b/backend/tests/security/frozen-debit-authority.isolated.test.ts
index 8f3ca6c..188ca7e 100644
--- a/backend/tests/security/frozen-debit-authority.isolated.test.ts
+++ b/backend/tests/security/frozen-debit-authority.isolated.test.ts
@@ -60,7 +60,7 @@ describe("A2: two individually named holders; fail closed", () => {
   it("nobody is created or assigned by the code: no invented identity, no seed of people, no wildcard grant anywhere in the module", () => {
     const src = fs.readFileSync(path.join(ROOT, "src/lib/frozenDebitAuthority.ts"), "utf8").split("\n").filter((l) => !l.trim().startsWith("//")).join("\n");
     expect(src).not.toMatch(/\.insert\(|\.rpc\(|supabase|admin_users|createUser|"\*"\s*:\s*true/);
-    const seed = fs.readFileSync(path.join(ROOT, "../supabase/proposed/20261126130000_frozen_debit_role_seed.sql"), "utf8").replace(/--.*$/gm, "");
+    const seed = fs.readFileSync(path.join(ROOT, "tests/fixtures/frozen_debit_role_seed.sql"), "utf8").replace(/--.*$/gm, "");
     expect(seed).not.toMatch(/admin_users/i); expect(seed).not.toMatch(/"\*"|"all"/);
   });
 });
diff --git a/backend/tests/security/frozen-debit-authority-identity.live.test.ts b/backend/tests/security/frozen-debit-authority-identity.live.test.ts
index c03edcd..ddc24b8 100644
--- a/backend/tests/security/frozen-debit-authority-identity.live.test.ts
+++ b/backend/tests/security/frozen-debit-authority-identity.live.test.ts
@@ -183,7 +183,7 @@ d("A1-A3: the database verifies requester and approver, fails closed without two
   });
 
   it("the proposed role seed creates ONE role with ONLY the protected key, no wildcard, assigns nobody, and is idempotent (rolled back here)", () => {
-    const seed = fs.readFileSync(path.resolve(__dirname, "../../../supabase/proposed/20261126130000_frozen_debit_role_seed.sql"), "utf8").replace(/--.*$/gm, "").trim();
+    const seed = fs.readFileSync(path.resolve(__dirname, "../fixtures/frozen_debit_role_seed.sql"), "utf8").replace(/--.*$/gm, "").trim();
     const out = sql(`begin; ${seed} ${seed} select count(*) || '|' || coalesce(string_agg(permissions::text, ','), '') || '|' || (select count(*) from admin_users u join admin_roles r on r.id = u.role_id where r.name = 'Frozen Debit Authoriser') from admin_roles where name = 'Frozen Debit Authoriser'; rollback;`);
     const last = out.split("\n").filter((l) => /\|/.test(l)).pop()!;
     const [n, perms, assigned] = last.split("|");
Also: move supabase/proposed/20261126130000_frozen_debit_role_seed.sql -> backend/tests/fixtures/frozen_debit_role_seed.sql (content unchanged).
```

## P1-pin-reset-requires-device-signature.patch

```diff
diff --git a/backend/src/routes/authPin.ts b/backend/src/routes/authPin.ts
index e315f74..45f008d 100644
--- a/backend/src/routes/authPin.ts
+++ b/backend/src/routes/authPin.ts
@@ -157,7 +157,7 @@ router.post("/upgrade", authMiddleware, requireBoundDevice, requireDeviceSignatu
 
 // POST /auth/pin/reset  { newPin }  — FORGOTTEN PIN. Only valid within 10 minutes of a phone code accepted on THIS session (so it cannot start from a stored session alone, nor after an
 // app restart long afterwards), on the bound device. Replaces the PIN, ends the verification of every other session, and alerts the owner. Wrong-PIN counters start fresh.
-router.post("/reset", authMiddleware, requireBoundDevice, async (req, res) => {
+router.post("/reset", authMiddleware, requireBoundDevice, requireDeviceSignature, async (req, res) => {
   try {
     const newPin = (req.body as { newPin?: unknown })?.newPin;
     if (!isAcceptableNewLoginPin(newPin)) { res.status(400).json(BAD_NEW_FORMAT); return; }
diff --git a/src/lib/requestSigningPolicy.ts b/src/lib/requestSigningPolicy.ts
index e7f5080..6a48846 100644
--- a/src/lib/requestSigningPolicy.ts
+++ b/src/lib/requestSigningPolicy.ts
@@ -12,7 +12,7 @@ const SIGNED_ROUTES: RegExp[] = [
   /^\/groups\/contribute(\?|$)/,
   /^\/groups\/[^/?]+\/emergency-fund\/repay(\?|$)/,
   // PIN and phone-number changes are also signed by the bound device (backend: routes/authPin.ts, routes/phoneChange.ts).
-  /^\/auth\/pin\/(enroll|change|upgrade)(\?|$)/,
+  /^\/auth\/pin\/(enroll|change|upgrade|reset)(\?|$)/,
   /^\/auth\/tx-pin\/(create|change|reset|biometric\/enable|biometric\/disable)(\?|$)/,
   /^\/auth\/tx-auth\/(begin|confirm)(\?|$)/,
   /^\/auth\/phone-change\/(request|verify)(\?|$)/,
```

## P2-new-device-cap-trailing-window-app-only.patch

```diff
diff --git a/backend/src/lib/rules.ts b/backend/src/lib/rules.ts
index ab90679..9d123a6 100644
--- a/backend/src/lib/rules.ts
+++ b/backend/src/lib/rules.ts
@@ -393,7 +393,9 @@ export async function enforceRules(
     if (["withdraw", "airtime", "data", "bill", "transfer"].includes(action) && amount > 0) {
       const restriction = await getNewDeviceRestriction(userId);
       if (restriction) {
-        const used = await getRestrictedOutflowSince(userId, restriction.windowStartedAt);
+        // FG-41: re-binding a phone moves the window start, so counting "since activation" gave a fresh allowance every time. While any restriction is active, count the whole trailing window.
+        // The database trigger still counts since activation (unchanged until a migration is approved).
+        const used = await getRestrictedOutflowSince(userId, new Date(Date.now() - NEW_DEVICE_WINDOW_HOURS * 3_600_000).toISOString());
         if (used + amount > NEW_DEVICE_OUTFLOW_CAP) {
           const remaining = Math.max(0, NEW_DEVICE_OUTFLOW_CAP - used);
           logBlock(userId, action, ENFORCEMENT_RULES.NEW_DEVICE_OUTFLOW_CAP, "high", eventId, groupId,
```

## P3-recent-pin-gate-contributions-and-transaction-pin.patch

```diff
diff --git a/backend/src/routes/transactionPin.ts b/backend/src/routes/transactionPin.ts
index 4c32a1a..adfc3f8 100644
--- a/backend/src/routes/transactionPin.ts
+++ b/backend/src/routes/transactionPin.ts
@@ -4,6 +4,7 @@ import { authMiddleware } from "../middleware/auth";
 import { requireBoundDevice } from "../middleware/requireBoundDevice";
 import { requireDeviceSignature } from "../middleware/requireDeviceSignature";
 import { requirePinVerified } from "../middleware/requirePinVerified";
+import { requireRecentPin } from "../middleware/requireRecentPin";
 import { emitEvent } from "../lib/events";
 import { writeAuditLog } from "../lib/compliance";
 import { getBoundDevice } from "../lib/deviceBinding";
@@ -86,7 +87,7 @@ router.get("/status", ...baseGuards, async (req, res) => {
 // Login PIN again here; the signed-in session, the bound device, the device signature and the Login-PIN proof for this session (requirePinVerified) are what protect it. The rule that the new PIN may not equal
 // or sit inside the Login PIN is enforced without the Login PIN being retyped: see lib/loginPinGuard.ts. Refuses a weak PIN; never overwrites an existing Transaction PIN (changing one is /change, which needs
 // the Login PIN).
-router.post("/create", ...signedGuards, async (req, res) => {
+router.post("/create", ...signedGuards, requireRecentPin, async (req, res) => {
   try {
     const userId = req.userId!, sid = sessionIdOf(req.headers.authorization);
     const { pin } = (req.body ?? {}) as { pin?: unknown };
@@ -131,7 +132,7 @@ router.post("/change", ...signedGuards, async (req, res) => {
 // POST /auth/tx-pin/reset  { loginPin, newPin }  — FORGOTTEN Transaction PIN. Needs a signed-in session whose Login PIN was proven, the Login PIN typed again, a phone code accepted on THIS
 // session in the last 10 minutes, and the bound device. If the bound device was created by this same phone code the request is NOT granted on the spot: it becomes a recovery case that an
 // authorised person must approve (202 RECOVERY_PENDING), exactly like a forgotten Login PIN. A reset removes every biometric key (they must be set up again) and voids unused authorisations.
-router.post("/reset", ...signedGuards, async (req, res) => {
+router.post("/reset", ...signedGuards, requireRecentPin, async (req, res) => {
   try {
     const userId = req.userId!, sid = sessionIdOf(req.headers.authorization);
     const { loginPin, newPin } = (req.body ?? {}) as { loginPin?: unknown; newPin?: unknown };
@@ -190,7 +191,7 @@ router.post("/biometric/challenge", ...baseGuards, async (req, res) => {
   res.json({ success: true, challenge: `${exp}.${nonce}.${mac}`, expiresAt: new Date(exp).toISOString() });
 });
 
-router.post("/biometric/enable", ...signedGuards, async (req, res) => {
+router.post("/biometric/enable", ...signedGuards, requireRecentPin, async (req, res) => {
   try {
     const userId = req.userId!; const deviceId = await boundDeviceId(userId);
     const { publicKey, platform, challenge, signature, pin } = (req.body ?? {}) as { publicKey?: unknown; platform?: unknown; challenge?: unknown; signature?: unknown; pin?: unknown };
diff --git a/backend/src/routes/groups.ts b/backend/src/routes/groups.ts
index 57fec2c..011471c 100644
--- a/backend/src/routes/groups.ts
+++ b/backend/src/routes/groups.ts
@@ -25,6 +25,7 @@ import { classifyContributionTiming } from "../lib/groupCalendar";
 import { blockDuringMaintenance } from "../middleware/maintenanceGate";
 import { requireBoundDevice } from "../middleware/requireBoundDevice";
 import { requirePinVerified } from "../middleware/requirePinVerified";
+import { requireRecentPin } from "../middleware/requireRecentPin";
 import { requireDeviceSignature } from "../middleware/requireDeviceSignature";
 import { blockIfInvitationsDisabled } from "../middleware/groupInvitationGate";
 import { blockIfPublicJoiningDisabled } from "../middleware/publicJoiningGate";
@@ -310,7 +311,7 @@ router.post("/join", blockIfPublicJoiningDisabled, async (req, res) => {
 
 // ─── POST /groups/contribute ──────────────────────────────────────────────────
 // Member contributes to their group's pool. Amount must exactly match contribution_amount.
-router.post("/contribute", auditMoneyMovement("group_contribution"), blockDuringMaintenance, requireBoundDevice, requirePinVerified, requireDeviceSignature, async (req, res) => {
+router.post("/contribute", auditMoneyMovement("group_contribution"), blockDuringMaintenance, requireBoundDevice, requirePinVerified, requireRecentPin, requireDeviceSignature, async (req, res) => {
   const { groupId, amount, idempotencyKey: clientIdempotencyKey } = req.body;
 
   if (!groupId || !amount || typeof amount !== "number" || amount <= 0) {
diff --git a/backend/src/middleware/requireRecentPin.ts b/backend/src/middleware/requireRecentPin.ts
new file mode 100644
--- /dev/null
+++ b/backend/src/middleware/requireRecentPin.ts
@@ -0,0 +1,20 @@
+import type { Request, Response, NextFunction } from "express";
+import { getProof, sessionIdOf } from "../lib/pinService";
+
+// FG-40: a PIN proof does not last for ever. Chain AFTER requirePinVerified (which checks the PIN version and the bound phone); this adds only the age of that proof, on the server's clock.
+// PROPOSED value, not approved: 15 minutes.
+export const RECENT_PIN_MS = 15 * 60_000;
+
+export async function requireRecentPin(req: Request, res: Response, next: NextFunction): Promise<void> {
+  try {
+    const sid = sessionIdOf(req.headers.authorization);
+    const proof = sid ? await getProof(sid) : null;
+    const at = proof && proof.user_id === req.userId && proof.pin_verified_at ? new Date(proof.pin_verified_at).getTime() : NaN;
+    // same code as the PIN gate: the app already opens the PIN screen for it. Nothing has happened yet, so the customer can safely repeat the action.
+    if (!(Date.now() - at <= RECENT_PIN_MS)) { res.status(403).json({ error: "Please enter your PIN to continue.", code: "PIN_VERIFICATION_REQUIRED" }); return; }
+    next();
+  } catch (err) {
+    console.error("[PIN] recent-proof lookup failed (blocking):", err instanceof Error ? err.message : err);
+    res.status(503).json({ error: "We couldn't check your PIN just now. Please try again.", code: "PIN_UNAVAILABLE" });
+  }
+}
```

## P4-frozen-debit-seed-move-to-fixtures.patch

```diff
diff --git a/supabase/proposed/20261126130000_frozen_debit_role_seed.sql b/backend/tests/fixtures/frozen_debit_role_seed.sql
similarity index 100%
rename from supabase/proposed/20261126130000_frozen_debit_role_seed.sql
rename to backend/tests/fixtures/frozen_debit_role_seed.sql
```

## The seed file moved by P4 (current content)

```sql
-- PROPOSED (2026-11-22, Day 78), A1: NOT applied. DATA seed of the dedicated least-privilege role. It creates ONE role holding ONLY the protected key and assigns NOBODY. Assigning named individuals is a separate founder-controlled database operation (never through the API; lib/frozenDebitAuthority.ts refuses).
-- No wildcard, no other permission, no inheritance. Idempotent. Rollback: delete the role row only while no administrator is assigned to it.
INSERT INTO public.admin_roles (org_id, name, permissions)
SELECT org_id, 'Frozen Debit Authoriser', '{"authorise_frozen_debit": true}'::jsonb FROM (SELECT DISTINCT org_id FROM public.admin_roles) o
WHERE NOT EXISTS (SELECT 1 FROM public.admin_roles WHERE name = 'Frozen Debit Authoriser');

```
