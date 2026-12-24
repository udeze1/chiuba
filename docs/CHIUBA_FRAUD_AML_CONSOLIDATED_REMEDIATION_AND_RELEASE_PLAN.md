# CHiUBA: Fraud and AML Consolidated Security, Remediation and Release Plan

> **Superseded where different** by `CHIUBA_FRAUD_AML_PHASE_3_MASTER_PLAN.md` (3 December 2026). Section 9 (release manifest) remains current.

3 December 2026. **Inspection and planning only.** No code, database, Git, backup, register, provider or deployment change. Phase 3 is **OPEN**. Chiuba is not claimed compliant, production-ready or TestFlight-ready. This report is not in any backup package. Code references: `C:\Users\DELL\chiuba-integration` (ebb2a78 plus uncommitted work); patches in `docs/fraud_aml_proposals/` (all six still pass `git apply --check`).

## 1. Founder decisions already approved (see the register)
- FAD-01: "watch" alone must not restrict access to money. Not implemented.
- 7 and 9 November instructions, as quoted in the register (device restrictions; contributions stay available; no silent unverified PIN; no Login PIN retype at first Transaction PIN).
- Priority fixes FG-34, FG-33, FAD-02 (implementation authorised for that earlier assignment only; database changes need separate approval).
- Account recovery approval policy (FG-38). Not implemented.
- RL-1 to RL-11: strategy only. RL-10 approved as a reviewed change.
- Emergency Fund is out of the launch model.
**Not approved:** option (a) or (b) for PIN reset; any 24-hour restriction after reset; the new-group contribution restriction; in-person verification; any backup creation or deletion.

## 2. Decisions required

| ID | Decision | Recommendation |
|---|---|---|
| D1 | PIN reset rule: (a) or (b) with the conditions in section 4 | (b), shipped together with the recovery fix |
| D2 | Form of the 24-hour restriction: reuse the N20,000 cumulative cap, or block all outward money | reuse the cap (enforced in the database today) |
| D3 | Contributions after a reset: restrict newly joined groups | yes, with a Login PIN on joining (D8) |
| D4 | Independent channel and in-person verification | approve in-person as a controlled fallback; define a verified, PIN-protected, aged email for later |
| D5 | Implement the recovery policy; interim step without a database change | yes |
| D6 | Apply patches 01-04 and 06 | yes |
| D7 | Patch 05: where the frozen-debit seed belongs | yours: test fixture (patch 05) or keep it in the release and change the release test |
| D8 | Login PIN on group join, accept, approve, create (FG-35) | yes |
| D9 | Require the Login PIN to change email | yes |
| D10 | Backup retention rule and one new backup before the evidence migration | section 7 |
| D11 | Evidence migration: rehearsal approval | yes, after D10 |
| D12 | Release-step authority | separate, controlled programme |
| Pending | FAD-03, 05-07, 13, 15; read-only account counts; first activation cap, shared cap, EF repayment wording | unchanged |

## 3. Account recovery: where the approved policy is not represented

| Policy requirement | Current implementation | Smallest change | Needs database change? |
|---|---|---|---|
| Show the requesting device | the case stores `device_id`; `GET /admin/review/recovery-cases` does not return it; screen columns have no device | return and show device type, system version, activation time and kind, request time (`routes/adminRecovery.ts` list; `RecoveryReviewPage.tsx`) | no |
| Approval bound to that device | already true: completion refuses another device | show it; require the reviewer to confirm the shown device | no |
| Not first requester | `open_account_recovery_case` returns the existing case for the account and kind | interim: record every further device request as an audit entry and refuse approval while another device has asked. Final: one request per device, contested state | interim no; final yes |
| Genuine identity verification | two tick boxes, one asserting a photo comparison | replace with a required evidence record: method (from an approved list), what was checked, when; remove the mandatory photo claim | no (stored in the reason and append-only admin action) |
| Separate-channel confirmation | absent | require channel type, time and outcome; reject phone number, SMS and SIM as channels | no |
| Cannot approve without it | possible | server refuses approval unless the record is complete **and the method is on the approved list; with the list empty, approval is impossible** (`decision` route; `REQUIRED_APPROVAL_CHECKS`) | no |
| Preserved evidence | decision audit row; case row is updatable | append-only case events, same pattern as FAD-02 | yes |
| Rejection and escalation | rejection blocks the account and kind for 24h | per-device rejection; escalation record | yes |

### 3.1 Channels that exist

| Channel | Qualifies? | Why |
|---|---|---|
| Registered phone, SMS | no | excluded by the policy |
| App push | no | the same phone |
| Generated `@chiuba.local` email | no | not a customer channel |
| Email added by the customer | **not reliably today** | `/auth/change-email` needs only a signed-in session plus a code to the **new** address; a code sign-in on a stolen phone could set it. Qualifies only after D9 and only if set and aged before the incident |
| Identity photograph | not guaranteed | the liveness selfie is not stored by any code found; documents exist only if uploaded |
| BVN or NIN number match | identity evidence only, not a channel | can be known by an attacker |
| BVN-registered contact details | unknown | not held by Chiuba; VFD question |
| In person | **not implemented, not approved** (D4) | strongest available; manual record of ID sighted, device in hand, time |

**No channel qualifies reliably today.** Where none exists the request stays pending; money stays recorded; nothing is released or forfeited. Without D4 some genuine customers cannot recover.

## 4. Trusted-phone PIN reset

### 4.1 Current attack path (reproduced at test level, database simulated)
1. Holder of the customer's previously proven phone receives the code and signs in on it.
2. Login PIN reset succeeds: the phone is not newly activated and has a past proof.
3. Contribution passes.
4. Transaction PIN reset succeeds (needs only the new Login PIN, the code and the phone).
5. A N150,000 withdrawal passes the per-payment authorisation gate. The Rule Engine was not in the probe.
No new-device cap applies.

### 4.2 Why option (a) fails
It only counts proofs since the current activation and then limits for 24 hours. The stolen current phone has such a proof, so steps 1-2 succeed; the cap allows N20,000, leaves contributions open, ends after a day, and the notice reaches the phone being held.

### 4.3 Option (b): does it block the attack?
**By design analysis, yes for steps 2-5; nothing is implemented or tested.** The reset would need the Transaction PIN or a registered biometric; without either it goes to review, so no PIN changes, no contribution (a new session has not proven the Login PIN) and no payment. **It holds only if the review cannot be captured (section 3); otherwise the attack moves to the recovery queue. Ship them together.**

| Second factor | Verified from source | Limits |
|---|---|---|
| Transaction PIN | separate 4-digit credential, server verifier only; no local copy found; weak PINs and overlap with the Login PIN refused; lockout 5 per 15 minutes, 15 per 24 hours | four digits; shoulder-surfing or reuse as phone passcode cannot be detected; a patient holder keeps about 15 guesses a day: add a lock requiring review after repeated daily lockouts |
| Biometric payment key | native key through `expo-secure-enclave` 0.2.0, registered in `App.tsx`; iOS `.biometryCurrentSet`, Android strong biometric only, invalidated on new enrolment; registration requires the Transaction PIN; server verifies a signature | **not compiled into a verified build, not device-tested**; lives on the same phone, so it is independent only of someone without the owner's biometric. A reset path using it does not exist yet. A comment in `biometricSigner.ts` saying no module is installed is out of date. The app's separate unlock prompt (`LoginScreen.tsx`) is not a factor |
Until a device test, treat the **Transaction PIN as the only usable second factor**.

### 4.4 Remaining routes under (b)

| Route | State | Mitigation |
|---|---|---|
| Phone taken with the app already in a PIN-verified session | the server proof has no expiry and **no re-lock on resume was found** (only a Home refresh uses app state); contributions need no further approval; payments still need Transaction PIN or biometric | expire the proof or re-ask the Login PIN before contributions after inactivity: your decision, since contributions are meant to stay easy |
| Group actions with a code sign-in only: join, leave, dissolve and others (FG-35) | open; a holder could join a group **before** any reset, so a "newly joined after reset" rule alone can be sidestepped | D8; define "newly joined" as joined after the last Login PIN proof that preceded the reset, or within a stated look-back |
| Email change with a code sign-in | open | D9 |
| Recovery queue | open until section 3 | |
| Customer coerced, or both secrets known | not stopped | cap and monitoring |

### 4.5 Customer impact
Forgot Login PIN, remembers Transaction PIN: self-service, then limited for a day. Forgot both, or never created a Transaction PIN and no biometric: review; with no qualifying channel they wait unless D4. Lost phone but remembers Login PIN: unaffected path (new phone, existing cap).

### 4.6 Can the restriction be enforced consistently?

| Action | By reusing the replacement-device mechanism | Extra work |
|---|---|---|
| Withdrawal, internal transfer, airtime, data, bill, scheduled airtime | yes: rules and the database trigger | none |
| Contributions to newly joined groups | no | new rule in `lib/rules.ts`; application-level only |
| Contributions to existing commitments | stay allowed | |
| Group actions | no | D8 |
| Emergency Fund repayment | outside the launch model; route still exists | none planned |
| Automatic payouts, refunds | inbound or system | |

### 4.7 Minimum implementation (only after D1-D3)

| File and function | Change |
|---|---|
| `lib/accountRecovery.ts` `loginPinProvenOnDevice` | count only proofs at or after the bound device's `activated_at` |
| `routes/authPin.ts` `/reset` | on the self-service path require the current Transaction PIN (`checkTransactionPin`) or a verified biometric signature; otherwise open a recovery case |
| `routes/authPin.ts` `/reset`, `/enroll`; `routes/transactionPin.ts` `/reset` | after success, re-arm the bound device as a replacement **before** recording the new PIN proof |
| `lib/rules.ts` `enforceRules` (contribution) | refuse contributions to newly joined groups during the window |
| `routes/groups.ts` join, accept, approve, create | Login PIN gate (D8) |
| `routes/auth.ts` `/change-email` | Login PIN and device signature (D9) |
| events and app screens | prompt for the second factor; tell the customer the limit and end time; notify other channels where one qualifies |
Frozen areas touched: Rule Engine, Security Architecture, Group Savings: impact analysis required. Re-arming writes the devices table from the application; no schema change expected (to confirm).

## 5. FG-33: late first binding

Patch `06-fg33-password-signin.patch`, `routes/auth.ts` `POST /login`: binding applies only when a device is already bound, or a proof is sent **and** the account has had a device before.

| Check | Result |
|---|---|
| Before and after probe | binding invoked for a never-bound account before; not after; ever-bound unchanged (route test with binding function stubbed) |
| Customer app | no call to `/auth/login` found in app source; unaffected |
| Admin dashboard | sends `{ email, password }` with no device proof (`AuthContext.tsx`); unaffected |
| Other binding paths | phone-code sign-in and `/device/bind` (fresh code for late first binding) unchanged |
| Auth isolated tests with the patch | passed in the first patched run |
Focused tests to add: never-bound with proof does not bind and cannot pay; ever-bound removed device is told to verify by code; admin sign-in without proof; live tests that bind by password updated. **Closing needs release, a real device and real SMS.**

## 6. FAD-02: AML case evidence

Files: `fraud_aml_proposals/migration/` (M1 `20261204100000_aml_case_evidence`, M2 `20261204110000_aml_case_write_lock`, with rollbacks); 19 of 19 in-memory tests. The older draft in `integration/supabase/proposed` is superseded.

**Order is safe:** M1 works with today's routes and records every write; the application then calls `aml_case_transition()`; M2 removes direct status, assignment, priority and delete. Installing M2 first would break case work.

| Operation | Recorded after M1 | Named person? | After route switch and M2 |
|---|---|---|---|
| Case creation | yes (`opened`) | no (system) | same |
| Assignment, status, resolution by today's routes | yes (`case_changed`) | **only in `metadata.decision_history` and `admin_actions`, not in the history row** | yes, actor and reason |
| Evidence added to a case | yes | no | no: metadata updates stay direct; add a function for it |
| Views | AML list, report list and detail logged | yes | unchanged |

**Is the unnamed transition acceptable?** For development with synthetic data, yes if short. **Not for real customers:** ship the route switch with M1 and apply M2 before real data. Today's append-only application change names the actor in the record meanwhile.

**Uncovered evidence-bearing objects and operations:** `str_reports` (review, submit, content), `fraud_flags` (resolve), `risk_signals`, `risk_profiles` (overwritten), account recovery cases, restriction releases, and views of: customer overview with cases (`adminOps.ts`), fraud flags (`admin.ts`, `adminOps.ts`), AI evidence reads (`lib/ai/aiEvidenceResolver.ts`). Each needs a later proposal or view logging. The database owner can disable triggers.

**Rollback and recovery:** M2 reversible by re-granting. M1 can be dropped only while it holds starting markers; after use, correct forward. A failed apply changes nothing (single transaction). Recovery of data relies on the backup below.

**Rehearsal plan (after D10, D11):** one fresh encrypted dump; decrypt-to-hash and table list; read-only check of case status values, triggers, grants; restore into a new disposable local database; apply M1, test, roll back, re-apply, switch-route test, M2, roll back; record; dropping the disposable database needs your approval.

## 7. Backup inventory (read today; nothing created or deleted)

Checksum means the encrypted file matches its recorded hash. **Decryption and restore were not performed today.**

| Location | Sets | Contents | Checksum today |
|---|---|---|---|
| `chiuba-backups\` | 11-27 pre-OW90 (database and storage), 11-28 pre-PILLAR3, 11-29 pre-SESSION-B (database and storage) | in the backup register | all match |
| `chiuba-backups\encrypted\` | 10-27 database and storage (4 gpg files) | older | the two files in the 10-27 list match |
| `chiuba-backups\chiuba-dev-public-2026-10-26.dump` | **unencrypted** database dump, 25 MB | conflicts with the "no plaintext dump" rule; development data | not hashed today |
| `chiuba-backups-staging\` | **12 database dumps**: 11-30 STEP6, KYC-A1, KYC28, A5, B1; 12-01 B2, B3, B5, S4, S4b, S4c, A3 | pre-change dumps; **not named in `BACKUP_REGISTER.md`** (recorded in KYC documents) | all 12 match |
| same | 11-30 git history and storage objects | not database dumps | no sidecar |
| same | 12-02 KYC work (5), 12-03 fraud and AML (deltas 6-8, 10-12) | document and code packages, not database backups | all match |
| Personal OneDrive | 11-27 pre-OW90, 11-28 pre-OW94 | the only copies off the laptop; newest database state there is 11-28 | not re-read today |

**Which count under "keep the newest three locally"?** Not settled by the wording. If every local database backup counts: the newest three are A3, S4c, S4b, and the others exceed the rule. If only `chiuba-backups\` counts: it holds three. **Your choice.**

| Choice | Consequence |
|---|---|
| Keep everything (recommended until off-device custody exists) | rule not followed under the first reading; 7.4 GB free, space is not the constraint |
| Remove older sets | frees little; loses restore points; each deletion needs your approval |
| Remove the plaintext dump | closes a handling risk; confirm an encrypted copy of that date first |

**Minimum additional backup for FAD-02:** one new encrypted public-schema dump (about 27 MB) taken immediately before the first hosted apply; it can also serve the rehearsal. Existing dumps predate later changes and do not satisfy the pre-apply gate.
All copies and the single passphrase file are on this laptop (except the two old OneDrive sets, which the same passphrase protects). **This is not independent custody or disaster recovery.**

## 8. The eight test failures

| Class | Failure | Patch | Change |
|---|---|---|---|
| Genuine defect | consent switch not checked at production start | 01 | add `CONSENT_WITHDRAWAL_ENABLED` to `ACTIVATION_SWITCHES` and the launch register |
| Genuine defect | identity start-up check unhandled | 02 | `.catch` in `index.ts` refusing start-up |
| Release decision (D7) | frozen-debit role seed in the release (1) | 05 | move to test fixtures and repoint two tests, if you choose |
| Outdated setup | boot isolation (3) | 03 | fixture gains durable-history and synthetic identity-key settings |
| Outdated setup, approved RL-10 | audit unit (2) | 04 | test fake gains the restricted wrapper |

Patched, those five files passed 61 of 61. **Still required after applying:** the whole isolated suite (262 files plus new ones), backend and app type checks, the dashboard build, the live-database files (141; at least those touching binding, PIN and money), device tests.

## 9. Release manifest (nothing moved)

"Present" means already in the integration folder. Intended location for every row: integration.

| File | Where the wanted change is now | Present | Depends on | Conflict or behaviour change | Tests | Safe for eventual release? |
|---|---|---|---|---|---|---|
| `backend/src/routes/authPin.ts` | integration | yes | recovery functions | older accounts go to review | PIN routes, chain | only with section 3 and D1 |
| `lib/accountRecovery.ts` | integration | yes | session proofs | will change under D1 | same | same |
| `middleware/requireBoundDevice.ts` | integration | yes | app binding | never-bound refused | chain, contributions | yes, with screens |
| `middleware/requireDeviceSignature.ts` | integration | yes | same | same | same | yes |
| `routes/auth.ts` | integration (with uncommitted identity work) | yes; patch 06 not applied | pin, device | both sides changed; keep integration | auth folder | after review of the identity work |
| `routes/admin.ts` | integration (same) | yes | audit library | both sides changed | AML routes, admin | same |
| `src/screens/onboarding/CreatePinScreen.tsx` | integration | yes | `deviceKey`, `session` | binds before set-PIN | type check, device | yes |
| `src/screens/onboarding/EnterPinScreen.tsx` | integration | yes | same | code sign-in on late binding | same | yes |
| `LivenessCheckScreen.tsx` | main, uncommitted | **no** | integration liveness route | identity behaviour | identity, device | after review |
| `EditProfileScreen.tsx` | main, uncommitted | no | profile route | verified fields read-only | profile | after review |
| `BalanceCard.tsx` | main, uncommitted | no | `useWalletBalance` | restricted notice | wallet | with the hook |
| `useWalletBalance.ts` | main, uncommitted | no | balance route fields | same | wallet | with the card |
| `components/HomeGroupCard.tsx` | main commit | no | `lib/homeGroupCard`, `constants/groupLabels` | new card | card tests | with route |
| `lib/homeGroupCard.ts` | main commit | no | cycle-status route | calls a route integration lacks | same | with route |
| `constants/groupLabels.ts` | main commit | no | none | | same | yes |
| `screens/HomeScreen.tsx` | main commit | no | the card | | home | with the card |
| `GroupDashboardScreen.tsx` | main commit | no | navigation types | passes the chosen group | group | with types and AddMoney |
| `QuickActions.tsx` | main commit | no | home card replaces tile | tile removed | home | with the card |
| `navigation/types.ts` | main commit | no | none | route parameter | type check | yes |
| `content/legal/consumerRights.ts`, `cookiePolicy.ts`, `groupSavingsTerms.ts`, `privacyPolicy.ts`, `termsOfService.ts` | main commits | no | `docs/legal` counterparts | published wording; privacy text has the open DPO conflict (FG-31) | text comparison | after your reading |
| `backend/src/lib/memberCycleStatus.ts` | main commit | no | `groupCalendar` (present) | new | main's tests | yes |
| `backend/src/routes/groupCycleStatus.ts` | main commit | no | `supabase`, `auth`, `customerErrors` (present), the file above | new read-only route | route test | yes |
| `backend/src/index.ts` | both | partly | the route | add the import and mount only | boot, route | hunk only |
| `screens/groupsavings/AddMoneyGroupScreen.tsx` | both changed | integration side only | `contributionOutcome`, navigation types | text merge of copies gave no conflicts; behaviour unverified | chosen group, double tap, processing, retry key, load failure | after deliberate review |
| `lib/contributionOutcome.ts` | integration | yes | none | | its tests | yes |

Other uncommitted identity and money-integrity work in integration, and Stage 3-6 migration files (RL-7), are release dependencies outside this manifest.

## 10. Continuing priorities

| Item | Smallest scope | Depends on | Evidence to accept |
|---|---|---|---|
| FG-12 screening skips customers | `lib/sanctionsScreening.ts` `runSanctionsRescreening`: fail on read error; page all due customers oldest first; report eligible, screened, skipped, remaining | none external (mock provider); handle matches without cases (FG-24) before wide runs | injected failure fails the job; full coverage across runs |
| FG-19 missing tests | tests only: detection rules, risk policy, held-withdrawal rejection, report review and submit | none | each behaviour tested; known defects recorded |
| Group actions (FG-35) | Login PIN and device on state-changing routes; later per-action approval for activation, leadership, leader departure | D8; frozen-area analysis; app prompts | per-route refusals; invitation journey; group suites |
| Utility holds (FG-25) | stop creating holds that cannot be resolved, or build cancel and release | FAD-03, P3-D1; frozen Transaction Engine | exactly-once cancel and release |
| Alerts and notification integrity (FG-10, 11, 22) | remove promises of missing steps; durable queue for cases and holds with acknowledgement; PIN-reset notices recorded with delivery result | FAD-10; channel; wording by counsel | failed delivery stays open; one real delivery drill |

## 11. Evidence levels

D design documented, C code implemented (uncommitted), T automated tests (simulated), H hosted database, R real device, P provider, O operational, X production.

| Item | D | C | T | H | R | P | O | X |
|---|---|---|---|---|---|---|---|---|
| FG-34 enrolment closure | yes | yes | yes | no | no | n/a | no | no |
| FG-36 own-new-phone reset | yes | yes | yes | no | no | n/a | no | no |
| FG-37 stolen proven phone | yes | **no** | attack reproduced | no | no | n/a | no | no |
| FG-38 recovery | yes | no | defect reproduced | no | no | no | no | no |
| FG-33 never-bound | yes | partial | yes | no | no | SMS no | no | no |
| FAD-02 routes / database | yes / yes | yes / no | yes / in-memory | no | n/a | n/a | no | no |
| Payment authorisation and ledger protection | yes | yes (earlier) | yes | partly, earlier work on development | no | no | no | no |
| Backup and restoration | yes | n/a | local rehearsals | development dumps; no hosted restore proof for launch | n/a | n/a | custody no | no |

### Production blockers connected to this work
Stolen-phone takeover (FG-37); unsafe recovery (FG-38); remaining binding gap and group actions (FG-33, 35); incomplete evidence protection (FG-03, 04); provider-backed transaction protection and hosted backup with restoration (existing open Stage 1 blockers); off-device backup custody; real SMS, identity and liveness, VFD allocation, sanctions provider; operational cover for recovery, cases and reporting; release baseline.

## 12. Status of FG-01 to FG-38

| Status | Findings |
|---|---|
| CLOSED — VERIFIED | none |
| CLOSED — DOCUMENTED ONLY | none |
| IMPLEMENTED — NOT VERIFIED | none counted: each implemented item still has a known gap or remaining part |
| PARTIAL | 03, 09, 15, 19, 33, 34, 36 |
| OPEN | 01 (approved, not built), 08, 11, 12, 22, 27, 32 |
| BLOCKED — FOUNDER DECISION REQUIRED | 02, 04, 05, 06, 07, 13, 16, 21, 23, 24, 25, 26, 31, 35, 37, 38 |
| BLOCKED — EXTERNAL DEPENDENCY REQUIRED | 10, 14, 17, 18, 28, 29, 30 |
| DEFERRED | 20 (until monitoring design) |

## 13. Work that can continue in parallel
FG-12 and FG-19 (on your implementation authority); designs and test lists for recovery, group actions, utility holds and alerts; legal-text comparison; off-device backup copies (your action); external questions once FAD-13 is approved; other workstreams not needing the release line.

## 14. Recommended order

| # | Step | Needs |
|---|---|---|
| 1 | Now, no code: approve no recovery case without genuine verification and a separate channel; copy backups and passphrase off the laptop | you |
| 2 | Patches 06, 01, 02, 03, 04; 05 per D7; run the full isolated suite | D6, D7 |
| 3 | Recovery interim change (section 3, no database) | D4, D5 |
| 4 | PIN reset option (b) with D8, D9, in the same release as step 3 | D1-D3, D8, D9 |
| 5 | FG-12, FG-19 (parallel with 2-4) | authority |
| 6 | Backup, rehearsal, M1 with route switch, M2; recovery case events | D10, D11 |
| 7 | Controlled release step on integration | D12 |
| 8 | Live and device tests with real SMS | separate approval |
| 9 | Group per-action approval, utility holds, alerts | their decisions |
