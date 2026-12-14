# CHiUBA: Fraud and AML Phase 3, Step 2 Preservation, Patch Review, FG-37 and FG-40

3 December 2026. **Investigation, analysis, diff preparation and testing only.** No code change to the product, no patch applied, no migration, hosted connection, provider call, Git operation, file movement or backup operation. Phase 3 is **OPEN**. Findings below rest on source reading and simulated tests; nothing is verified on a phone, with SMS, hosted or in production.

**Corrections to what I told you after Step 2**
1. Patches 1-4 clear **seven** of the eight failures, not six.
2. Patch 5 clears **nothing by itself**: the eighth failure is fixed only by moving the seed file (D7). Patch 5 keeps two other tests working after that move. There is no separate "ninth" cause.

**New in this review**
- **FG-41 (numbering for your acceptance):** the 24-hour N20,000 new-device allowance **restarts at every re-binding**. Under the real database functions, N80,000 passed within seconds.
- The Login PIN reset route does **not** require the phone's signature.
- Your proposed recovery channel would currently be available to **essentially no customer**.

## 1. Step 2 preservation and review
The saved diff (`fraud_aml_proposals/step2/step2-changes.diff`, SHA-256 starting `40e76c743c5ebc65`) reverse-applies cleanly against the integration folder (check only), so its changes are present as recorded. Head `ebb2a78`, uncommitted. This check does not prove that nothing else differs. Status: IMPLEMENTED — NOT VERIFIED.

Review observations: the daily Login PIN replacement allowance can be used up by someone controlling a signed-in session; password sign-in now depends on one extra database write for never-bound accounts (a failure refuses the sign-in); the review list queries once per case; the dashboard is unbuilt; lost-number recovery is effectively unavailable.

## 2. FG-39 residual limitations
- Overlap check cannot run without the session's keyed record of the Login PIN; biometric payments never run it.
- The payment answer reveals the overlap to someone who has just typed the correct Transaction PIN.
- Reverse direction: first Transaction PIN creation tells a PIN-verified session something about the Login PIN (about 45 tries per Login PIN entry).
- Independence of the Transaction PIN is **not** established: FG-37 lets it be replaced.

## 3. Password sign-in residual limitations
A password session obtained directly from the login provider leaves no record, so it could bind the first phone of an **unfinished** account if a usable password existed. No code found gives such an account one; hosted data unchecked. The app source contains no direct provider client. Narrow options, neither verifiable here: read the sign-in method inside the verified token (hosted dependency; development mock mode signs in by password, so it needs a mode-aware rule), or store phone-code proofs somewhere that does not require an account row (database).

## 4. Recovery policy and application controls

Your proposed channel: an existing email independently verified and registered before the request, with the customer's personal confirmation, independent of the requesting phone. **Recorded as proposed. Recovery stays disabled; I changed nothing.**

| Condition | What the system can show today |
|---|---|
| A real email exists | new accounts get a generated `<phone>@chiuba.local` address; the app's onboarding asks for none |
| Customers can add one | change needs only a signed-in session. With "double confirm" on (local setting), the generated address cannot confirm, so the change cannot complete; hosted value unread |
| When it was verified | no verified-at record; only the current address and an event |
| Registered **before** the request | not enough alone: a holder of the phone can change the address first, then ask for recovery. A rule is needed (verified while a recent PIN was proven, and how long before). Your seven-day figure is not approved, so **"before" has no length yet** |
| Reviewer can confirm through it | no function sends a recovery confirmation to the address or records the reply; no live email provider |
| Independent of the requesting phone | a mailbox open on the stolen phone is **not** independent |

**What a genuine implementation needs:** PIN-gated add-and-verify flow; verified-at and contact history (database); an eligibility rule predating the request; a server-sent single-use confirmation naming the requesting phone, with the response recorded; a live email provider; an answer for the mailbox-on-the-same-phone case. Until then cases stay pending.

Application-only limits (unchanged): policy not enforced by the database; evidence in an updatable field; one case per customer and type; rejection blocks 24 hours; lost-number cases identify no phone.

## 5. Patches 1-5 (not applied)

Association verified against today's failing tests; patched results are from the earlier run of the five files together (61 of 61, including the temporary seed move). Each patch alone was not run. Exact diffs: Appendix. All five pass `git apply --check` (checked after Step 2).

| | 01 consent switch | 02 start-up call | 03 boot test setup | 04 audit test | 05 seed test path |
|---|---|---|---|---|---|
| Files | `lib/productionReadinessGate.ts`; launch trigger register | `backend/src/index.ts` | `tests/devEdition/boot-isolation.test.ts` | `tests/audit/audit-unit.isolated.test.ts` | two frozen-debit tests |
| Root cause | `CONSENT_WITHDRAWAL_ENABLED` missing from the checked list | start-up check launched with `void` and no catch | test settings predate durable-history and identity-key requirements | test stand-in predates the restricted failure-record function | tests read the seed from the release area |
| Failures | 1 | 1 | 3 | 2 | 0 alone; with the file move, 1 |
| Production behaviour | **yes:** production refuses to start if that switch is on without named approval | **yes, only in live identity mode:** a failure of the check logs a clear refusal and exits. A global handler already exits on unhandled errors; the patch exits directly and skips its drain and crash record | none | none | none |
| Other areas | consent only; no money, PIN, group or admin effect | identity start-up only | none | none | frozen-debit tests only |
| Focused tests | `tests/launch`, `tests/auth/consent-withdrawal-route` | `tests/reliability`, `tests/devEdition` | `tests/devEdition` | `tests/audit` | `tests/security/r01-release-exclusions`, `frozen-debit-authority` (its live variant not run) |
| Isolatable | yes | yes | yes | yes (RL-10 approved as reviewed change) | only together with the D7 move |
| Rollback | reverse the patch | reverse | reverse | reverse | reverse patch and move |
| My view | apply | apply; or keep the global handler's drain by re-throwing instead | apply | apply | decide with D7 |

### D7 facts
| Question | Answer |
|---|---|
| Purpose | a role "Frozen Debit Authoriser" holding only `authorise_frozen_debit`; assigns nobody |
| Used how | the database requires two different active holders to authorise a debit on a restricted account |
| Needed in production | only if that feature is to be used; the code carries the role template, and naming holders is a manual database action anyway |
| Authority lost by moving the file | none today: nothing applies it automatically; its header says proposed and not applied |
| Test fixture | yes: only two tests read it; no product code does |
| Other dependency | the release rule requires it to be absent; it is tracked in integration commit `6c575f0`, so moving it is a Git-visible change |
| Note | with one founder there are not two holders, so the feature is unavailable either way |

## 6. The eight failures and verified causes

| Test | Count | Cause | Class |
|---|---|---|---|
| `r01-release-exclusions` | 1 | seed file present in the release | release decision (D7) |
| `boot-isolation` | 3 | outdated test settings | outdated test |
| `audit-unit` | 2 | outdated test stand-in | outdated test |
| `trigger-register` | 1 | switch missing from list | defect |
| `floating-check` | 1 | `src/index.ts:1479` (checker run directly) | defect |

## 7. FG-37: root cause and paths
**Reproduced again today on the Step 2 code:** both PINs reset, contribution passed, N150,000 withdrawal passed payment authorisation (Rule Engine not in the probe; no money moved).

**Root cause:** possession of the phone and its number is treated as enough to replace the knowledge factor; one successful PIN entry ever makes a phone permanently "trusted"; the second credential needs only the one just replaced; nothing restricts money afterwards.

| Path | What it requires now | Weakness |
|---|---|---|
| `/auth/pin/reset` | bound phone, code within 10 minutes, a past PIN proof on it | no second factor; **no phone signature**; no restriction afterwards |
| `/auth/tx-pin/reset` | recent-or-old PIN proof for this session, new Login PIN, code, signature | satisfied by the reset above |
| `/auth/tx-pin/create` | PIN-verified session of **any age**, signature | FG-40 |
| `/auth/tx-pin/biometric/enable` | Transaction PIN, signature | follows a reset |
| `/auth/verify-otp` on another phone | code | replaces the phone; restriction applies; Login PIN reset goes to review |
| Old phone re-bound | a first code goes to review; **a second code resets**, using a proof from before the re-binding | |
| `/auth/phone-change` | PIN-verified (any age), signature, codes | restarts the restriction window |
| `/auth/pin/enroll`, lost number | approved recovery | closed |
| `DELETE /auth/devices/:id` | session only | unbinds the phone |

**Limits and repetition (FG-41):** the allowance counts spending since the latest `activated_at`. Re-binding sets it again, in both the Rule Engine and the database trigger. Probe on in-memory Postgres with the real `activate_user_device` and cap trigger: four re-bindings, N20,000 passed each time, the next N1 blocked each time, **N80,000 total**. Each re-binding needs a phone code, and real payments also need both PINs: it is a limit bypass for someone who already has those. Phone change re-arms the same way. PIN resets start no restriction at all.

**SIM:** a code proves control of the number now. No SIM-swap signal exists in the code.

## 8. FG-40: root cause and paths
**Reproduced again today:** PIN proof aged 20 days: Transaction PIN created, contribution passed, N150,000 passed authorisation.

| Question | Finding |
|---|---|
| How time is recorded | `auth_session_proofs.pin_verified_at`, `otp_verified_at`, written only by the server |
| Server recent-authentication check | phone code 10 minutes; payment challenge 2 minutes; **no age for the PIN proof** |
| Can the client claim it | no |
| Old sessions | keep permission while PIN version and bound phone are unchanged; refresh keeps the session; no maximum or idle expiry found |
| First Transaction PIN | accepts a stale proof |
| Group actions | 23 of 25 need no PIN at all |
| Contact and account actions | email change, device removal, account deletion, profile, identity documents: session only (deletion has its balance and obligation guard) |
| App re-lock | a restarted app opens the PIN screen; **no background or idle lock found** |
| Biometric unlock | goes to Home if the server says "verified this session", with no age |
| Client and server agreement | there is no expiry on either side |

## 9. Combined security architecture (proposed; keeps current layers)

| Level | Means | Enough for |
|---|---|---|
| L0 recognised phone | bound phone and signature | nothing alone |
| L1 session | signed in | viewing |
| L2 recent Login PIN | proven within the window | contributions, group changes, contact and device changes, first Transaction PIN |
| L3 per-payment | Transaction PIN or registered biometric | withdrawals, transfers, utilities, scheduled airtime creation (as now) |
| L4 owner | an existing knowledge factor, or an approved recovery | replacing a credential. **A phone code never suffices alone** |

| Narrow correction | Where | Database | Tests | Caution |
|---|---|---|---|---|
| N1 require phone signature on Login PIN reset | `routes/authPin.ts`; app `requestSigningPolicy.ts` | no | reset without signature refused; app retry | small, independent |
| N2 recent-PIN gate | new middleware beside `requirePinVerified`; listed routes | no | stale refused, fresh passes, status unchanged | see section 10 |
| N3 only proofs since current activation count | `lib/accountRecovery.ts` | no | second-code old phone | **see sequencing warning** |
| N4 reset also needs the Transaction PIN (D1) | `routes/authPin.ts` | no | stolen phone; no Transaction PIN | **same warning**; not approved to build |
| N5 restriction after a credential change (D2) | rules, device record, trigger | **yes** | cumulative; resets | not approved |
| N6 stop allowance restarting | option A: while restricted, Rule Engine counts the trailing 24 hours (application only; trigger stays weaker). Option B: stored window start (database) | A no, B yes | the probe above | A is stricter on an honest customer who spent before changing phone; frozen Rule Engine |
| N7 app re-lock | app navigation | no | device test | |
| N8 group and contact gates (D8, D9) | section 11, 12 | D9 partly | | not approved |
| N9 notices of credential changes to another channel with delivery recorded | notifications | likely | | no qualifying channel yet |

**Sequencing warning.** N3 and N4 send more people to recovery, which is closed. Anyone who forgets the Login PIN and never set a Transaction PIN could not return **at all**. How many that would be is unknown (no data read). Before building them, choose: accept and build a channel first; require a Transaction PIN at onboarding; or another route you approve.

## 10. Re-authentication and expiry rules (proposed values, not approved)

| Value | Enforceable where | Compatibility |
|---|---|---|
| 15 minutes server window | server, from the existing proof time; **no database change** | compatible. One entry covers many actions inside the window; refresh does not extend it |
| 5 minutes idle | app only (the server records no activity) | convenience, not a guarantee |
| 2 minutes background | app only | same |

- Apply age through a **separate gate on sensitive routes**. Changing the general "verified this session" test instead would force a PIN after almost every biometric unlock.
- The app already routes a PIN-gate refusal to the PIN screen. It **does not resume the interrupted action**: the customer starts it again. That is the main friction; resuming it is a small app change worth including.
- Typical journey: biometric unlock, browse freely, one PIN entry at the first sensitive action after 15 minutes.
- First Transaction PIN: no extra prompt inside the window (your 9 November instruction holds); a stale session is asked.
- Automatic payouts and already-authorised scheduled payments are unaffected.
- Residual: a phone taken inside the window.

## 11. Group-action compatibility (D8; not implemented)
Use the Step 2 report classification (15 fresh, 7 recent, 2 informational, 1 contribution and 1 Emergency Fund already gated; Emergency Fund is outside launch). Findings: 23 group routes also lack the bound-phone check; the app signs only contribute and Emergency Fund repayment, so its signing list needs the new routes (it retries once with a signature if the server asks); invitation acceptance after a delay will ask for the PIN; existing group tests need proof set-up; Group Savings is frozen and needs an impact note.

## 12. Contact changes and generated addresses (D9; no setting changed)
Intended controls need: recent PIN and signature on both steps; verification of the new address; notice to the old verified contact; history (database).
**Generated-address impact:** if the hosted project requires both confirmations, **no customer with a generated address can add a real one**: no verified contact, no future email recovery, no email statements to an own address. If it requires only the new one, a code on the new address completes the change with no notice. Which applies is unknown without reading the hosted setting (needs your approval). Likely fix to design: treat adding a first real address as a separate server-controlled step, since the generated one is not a contact.

## 13. D3 impact (deferred; not implemented)

| Join relative to a reset or phone change | Restricted? |
|---|---|
| joined long before the last good PIN entry | no |
| joined between that entry (or a look-back) and the reset | yes |
| joined during the restriction | yes |
| joined after it ends | no |
| phone replaced without a reset | **to be decided; restricting here narrows your earlier approval directly** |

Duration: the D2 window. Existing memberships continue. **Penalties:** missed-contribution detection, removal, free-rider handling and Trust all react to a missed due date. Either (a) the blocked cycle is excluded from them using a recorded reason, which touches frozen Group Savings and Trust; or (b) the block applies only when the group's due date falls after the window ends, which leaves a gap for groups due inside it; or (c) the due date for that member moves. I recommend (a) with the reason recorded at the moment of the block. Your decision.

## 14. Backups and custody (reuses the Step 2 reconciliation; nothing touched)
17 encrypted database copies on the laptop: 3 properly registered, 2 only in other records, **12 unregistered**. 2 in OneDrive; the 28 November pre-OW94 one is the only copy of that set. 4 unencrypted files, 2 in no register. All retained. Some older sets restored successfully in late November; none tested since.
Missing: second independent destination; newer sets off the laptop; passphrase held away from the laptop; fresh restore test before the next database change. Checksums do not show a copy can be decrypted or restored.
**Not in any backup made today:** the Step 2 code, its report and diff; this report; the master and consolidated plans; probe files; `00_POST_LAUNCH_DAILY_OS`; the `CLAUDE.md` rule; today's register entries. The last package (delta 12) predates them. Nothing created.

## 15. Regression

**Reused (Step 2, no product code changed since):** command `npx vitest run --maxWorkers=1 <paths>` in `backend`.

| Batch | Paths | Passed | Failed | Other | Time |
|---|---|---|---|---|---|
| 1 | FG-39 and PIN files | 131 | 0 | | 46 s |
| 2 | binding files | 214 | 0 | | 30 s |
| 3 | recovery files | 194 | 0 | | 33 s |
| 4 | `groupSavings`; `transactions utilities treasury middleware`; `auth` | 1,895 | 0 | 6 expected fail | 530 s |
| 5 | `security`; `intelligence decisionSnapshots ai monitoring`; `evidence reconciliation devEdition migration recovery`; `dashboard notification guard reliability support launch audit` | 2,789 | 8 | 17 todo, 1 file skipped | 1,382 s |

Exact path lists: Step 2 report section 7. Batches 4 and 5 cover 265 files. 141 live files not run. Backend type check passed; dashboard not built.

**New today (investigation probes, temporary, removed afterwards; worktree status unchanged):**
`npx vitest run --config vitest.zzprobe.config.ts --maxWorkers=1 --disableConsoleIntercept -t "PROBE new-device|full chain|unlocked phone:"`: 3 passed, 1 skipped (filtered). A passing probe means it ran and observed the behaviour, **not** that the behaviour is safe. Also `node scripts/check-floating-promises.js` (1 finding). Disk about 7.2 GB free; no resource failure.

## 16. Files inspected and changed
**Changed:** no product code. Documents: this report; founder register (appended); `00_POST_LAUNCH_DAILY_OS` banner and ledger; one probe copy in `fraud_aml_proposals/`.
**Inspected:** `routes/{authPin,transactionPin,transactionAuth,auth,phoneChange,groups,wallet,utilities}.ts`; `middleware/requireBoundDevice.ts`; `lib/{accountRecovery,pinService,deviceBinding,deviceTracking,frozenDebitAuthority,productionReadinessGate,lifecycle}.ts`; `index.ts`; app `App.tsx`, `LoginScreen`, `EnterPinScreen`, `apiClient`, `pinFlow`, `requestSigningPolicy`; migrations `20261004120000`, `20261108100000`, `20261108120000`, `20261126130000`; seed proposal; six patches; `r01-release-exclusions` and frozen-debit tests; registers. Targeted reading and searches, not whole files in every case.

## 17. Database and hosted dependencies
Database: N5; N6 option B; recovery per-phone cases and append-only events; policy inside decision functions; verified contacts and history; phone on lost-number cases; code proof before an account row; case evidence (D11).
Hosted or external: email-change setting; whether migrations including the transfer cap are applied (not re-checked today); email provider; SMS; token sign-in method; account counts.

## 18. Untested
Real phones, SMS, providers, hosted database and settings; live suites; dashboard build and use; the proposed corrections (none built); each patch alone; Rule Engine inside the takeover probe; re-binding through the HTTP route (probe used the database functions).

## 19. D1-D12

| D | Status |
|---|---|
| D1 | direction approved, conditional |
| D2 | policy direction only |
| D3 | deferred |
| D4 | in-person not a substitute for separate-channel confirmation |
| D5 | application controls built; approval disabled |
| D6 | patches 1-5 awaiting exact review (this report) and separate approval |
| D7 | deferred |
| D8 | policy direction approved; implementation not approved |
| D9 | policy direction approved; seven days not approved |
| D10 | retain all backups |
| D11 | deferred |
| D12 | planning only |
| Channel | verified pre-existing email: **proposed**, not enabled |

## 20. FG-01 to FG-41

| Status | Findings |
|---|---|
| CLOSED — VERIFIED / DOCUMENTED ONLY | none |
| IMPLEMENTED — NOT VERIFIED | 39 |
| PARTIAL | 03, 09, 15, 19, 33, 34, 36, 38 |
| OPEN | 01, 08, 11, 12, 22, 27, 32, 40, 41 (new) |
| BLOCKED — FOUNDER DECISION REQUIRED | 02, 04, 05, 06, 07, 13, 16, 21, 23, 24, 25, 26, 31, 35, 37 |
| BLOCKED — EXTERNAL DEPENDENCY REQUIRED | 10, 14, 17, 18, 28, 29, 30 |
| DEFERRED | 20 |

## 21. Recommended sequence (each needs your approval)

| # | Step | Database | Why here |
|---|---|---|---|
| 1 | Patches 01-04, then affected batches | no | one known failure left |
| 2 | D7 decision with patch 05 | no | zero known failures |
| 3 | N1 signature on PIN reset | no | small and independent |
| 4 | N2 recent-PIN gate (contributions, Transaction PIN, device and email changes), with resume-after-PIN and N7 | no | closes most of FG-40 |
| 5 | N6 option A | no | closes the allowance restart in the application |
| 6 | Decide the lock-out question, then N3 and N4 | no | closes FG-37's reset; not before the decision |
| 7 | D8 group gates | no | FG-35 |
| 8 | Backup custody and restore proof, then N5, N6 B, contacts, recovery database work, case evidence | yes | gated by D10, D11 |
| 9 | Device, SMS and hosted verification | | closure evidence |

## Appendix: exact patch diffs (not applied)

### Patch 01: `fraud_aml_proposals/patches/01-consent-switch-register.patch`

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

### Patch 02: `fraud_aml_proposals/patches/02-floating-startup-promise.patch`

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

### Patch 03: `fraud_aml_proposals/patches/03-boot-isolation-fixture.patch`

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

### Patch 04: `fraud_aml_proposals/patches/04-rl10-audit-unit.patch`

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

### Patch 05: `fraud_aml_proposals/patches/05-r01-seed-to-fixture.patch`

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
