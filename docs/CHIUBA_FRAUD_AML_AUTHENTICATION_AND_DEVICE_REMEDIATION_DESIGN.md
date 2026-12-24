# CHiUBA: Authentication and Device Remediation Design (FG-33, FG-34)

3 December 2026. **Design only; no code changed.** Baseline `chiuba-integration` (ebb2a78 plus uncommitted work); paths under `backend/src`.

## 1. Evidence map

| Statement | Type | Evidence |
|---|---|---|
| Phone-code sign-in on a different phone replaces the bound device | Code | `routes/auth.ts` /verify-otp, `allowReplacement: true`; `activate_user_device` |
| A brand-new sign-up is not bound at the code step | Code | `skipIfNoUserRow: true`; `lib/deviceBinding.ts` |
| First activation is `first` and never capped | Code | migration 20261004120000; `getNewDeviceRestriction` |
| `/auth/pin/enroll` creates a Login PIN without any earlier credential | Code and test | `routes/authPin.ts`; `tests/auth/pin-routes.isolated.test.ts` "legacy migration (controlled)" |
| A customer on a new phone with no server PIN is told to enrol | Test | same file |
| First Transaction PIN needs no Login PIN retype | Code and founder instruction | `routes/transactionPin.ts`; 9 November 2026 message |
| Forgotten-PIN reset on a device set up by this sign-in opens a recovery case | Code and test | `lib/accountRecovery.ts`; `admin-recovery-review` test |
| New-device sign-in requires liveness | **Not true**: none found in sign-in, binding or recovery | code search |
| Device guards behave with real devices and the full chain | **NOT VERIFIED** | route tests mock the guards; no device test |
| Mock OTP overwrites an existing user's password with a random one | Code, mock mode only | `routes/auth.ts` mock branch |

Focused isolated tests run today: pin routes, PIN flow, PIN protection, recovery review, replacement biometrics, new-device transfer restriction, transaction authorisation policy: **7 files, 125 of 125 passed**, worktree unchanged. Device-binding and OTP end-to-end tests are live-database tests and were not run.

## 2. FG-34: Login PIN enrolment

### 2.1 What permits it
`POST /auth/pin/enroll` checks: signed in; a bound device; that device's signature; a 4 or 6 digit PIN; no server PIN record; `profiles.pin_set` true. It does **not** check an existing credential, a fresh phone code, whether the device was set up by this sign-in, identity, or liveness. It then marks the session PIN-verified.

### 2.2 Full chain (static reading; not executed end to end)
1. Phone code sign-in on the other phone, with that phone's device proof.
2. Binding: `replacement` if the account ever had a device, otherwise `first`.
3. Enrol a new Login PIN.
4. Create the first Transaction PIN (no Login PIN retype).
5. Obtain a per-payment authorisation.
6. Pay.

**So, for a qualifying account, control of the phone number alone appears sufficient.** No independent verification exists on this chain.

### 2.3 Qualifying states

| Account state | Qualifies? | Reason |
|---|---|---|
| Onboarded through the current backend | No | `/auth/set-pin` creates the server PIN **before** setting `pin_set` (also true of the main-tree backend) |
| Onboarding unfinished (`pin_set` false) | No | refused `ONBOARDING_INCOMPLETE` |
| Onboarded before server PINs (migration 20261108100000), not since enrolled, never bound a device | **Yes; first activation, no first-day cap** | |
| Same, but previously bound | **Yes; N20,000 replacement cap for 24 hours only** | |
| Has a server PIN | No | `PIN_ALREADY_ENROLLED` |
| Created by scripts, seeds or data import with `pin_set` true and no PIN record | Would qualify | no such writer found in backend; imports NOT VERIFIED |
| Server PIN record deleted | Would qualify | no deleting path found in code or migrations |
| `restricted` risk state or frozen account | Payments blocked by other controls | enrolment itself still possible |

### 2.4 What limits it today (incidental, not designed for this)
Tier limits; the replacement cap; `restricted` state; withdrawal and utility **review holds for watch and review states**, which cover most accounts after onboarding (FG-01). Internal transfers are not held by those policies. **Implementing FAD-01 removes the incidental hold on withdrawals and utilities, so FG-34 must be closed before FAD-01 is implemented.**

### 2.5 Unproven, and how to prove it

| Unproven | How |
|---|---|
| Full chain with real guards | A new isolated test composing the real middlewares over the in-memory database (adds a test file: needs authority), or a run on the local PostgreSQL test stack with mock OTP (needs starting local services) |
| Real SMS and real phone behaviour | device test, later |
| Affected accounts | Authorised read-only counts: (A) `pin_set` true without a PIN record; (B) of A, never bound; (C) of A, positive balance or group membership; (D) split test-named and other. **Not run. No count claimed** |
| Whether older accounts still hold a PIN-derived password | read-only inspection cannot show a password; test sign-in would be needed, with consent. NOT VERIFIED |

Exposure today: no production environment exists, so no live customer exposure is evidenced.

### 2.6 Threat model

| Attacker | Has | Can today (qualifying account) | After recommended design |
|---|---|---|---|
| SIM swapper or number recycler | phone code | full takeover | cannot enrol; recovery review |
| Stolen unlocked phone (bound) | device, session | enrol PIN on the trusted device | still possible without another factor: require legacy proof or review where no proof exists |
| Stolen session token only | token | needs device key: blocked once bound | blocked |
| Insider staff | admin | can approve a recovery case they did not open | recorded checks, notification, delay |
| Genuine older customer, same phone | all | migrates | migrates if device predates this sign-in and proof succeeds |
| Genuine older customer, new phone | phone code | enrols immediately | recovery review (slower) |

A fresh phone code is **not** treated as proof of ownership.

### 2.7 Options

| Option | What | Protects | Customer cost | Limits |
|---|---|---|---|---|
| E1 Disable enrolment (server setting, default off) | no enrolment anywhere unless deliberately enabled | fully | older customers need another route | right for a new production database |
| E2 Require the legacy PIN-derived password before enrolment | knowledge factor | strong against SIM swap | little if it still exists | weak secret; availability NOT VERIFIED; needs lockout |
| E3 Enrol only from a device bound **before** this sign-in | blocks the new-phone attacker | does not help against theft of the old phone | genuine first-time binders are refused | current "established by session" test fails closed on missing history |
| E4 Recovery case with identity checks for everyone else | human review | depends on what is checked | delay; solo founder queue | identity and liveness providers are mocks |
| E5 Re-verify BVN/NIN plus liveness and match | strongest automated | high | friction | **BLOCKED**: provider not live |

### 2.8 Recommended design (not approved)
1. Production and any database without older accounts: **E1**.
2. Development or any future import: allow only **E3 and E2 together**; otherwise **E4**. Never phone code alone.
3. Recovery case: reason, evidence checklist, approver other than the opener, customer notified on the old channels, 24-hour delay, then the first-day cap applies whatever the activation kind.
4. Transaction PIN: keep your 9 November decision (no Login PIN retype at first creation); it is safe only once enrolment is closed. Replacement and reset stay as built.
5. Enrolment attempts, refusals and successes are audited and alerted (queue in the alerting design).
6. Customers who never set a server PIN and cannot pass either route keep their money recorded and can request support; nothing is closed or forfeited.

**Support and recovery with one founder:** a single-approval forgotten-PIN case can be approved by the founder if the founder did not open it, but without a live identity provider the founder has little independent evidence. State this; do not call it independent verification.

## 3. FG-33: first-device binding

### 3.1 Verification of the reported behaviour

| Statement | Result |
|---|---|
| Never-bound accounts pass both device guards | VERIFIED (`requireBoundDevice`, `requireDeviceSignature`) |
| Withdraw, transfer, airtime, data, bill, scheduled airtime blocked | VERIFIED: `requireTransactionAuthorisation` refuses without a bound device; disabling it is development-only and refused at production start-up |
| Group contribution and Emergency Fund repayment can pass | VERIFIED (guards present, no per-payment authorisation) |
| Deposit only through mock funding | VERIFIED (`mockFundingOnly`) |
| Removed devices are distinguished | VERIFIED (`hasEverBoundDevice`; bound rows are never deleted) |
| App binds after sign-up and ignores failure | VERIFIED (`ensureDeviceBound` returns "skipped") |

### 3.2 Paths

| Event or path | Never-bound behaviour |
|---|---|
| First binding at `/auth/device/bind` | allowed with a session only; no fresh code |
| First binding through code or password sign-in of an existing account | allowed; counted `first` |
| Binding fails after sign-up | silent; account remains never-bound |
| Replacement | needs fresh code; capped 24h |
| Revocation | refused until re-bound |
| Login PIN verify | guard passes; session proof with empty device accepted |
| PIN reset | treated as new device: recovery case (fails closed) |
| PIN enrolment, Transaction PIN setup | guard passes; enrolment needs the signature gate, which also passes |
| Contribution, EF repayment, mock deposit | **allowed** |
| Other payments | refused |
| Group payouts and system jobs | no device concept |
| Group lifecycle actions | no device guard for anyone (FG-35) |

### 3.3 Affected account states

| State | Affected |
|---|---|
| New sign-up before a successful bind | yes |
| Older account not signed in since binding shipped, with a live session | yes |
| Any account after one successful bind | no |
| Count | NOT VERIFIED (needs authorised read-only query) |

### 3.4 Is "remove the pass-through and require a fresh code for late first binding" enough?
**No, not alone.** Also needed:
- onboarding must bind as a server-checked step (set-PIN refuses without a bound device), with a clear retry;
- the same rule in PIN and Transaction PIN guards;
- a policy for the first-day cap on a first activation of an existing account (your 7 November wording says "replacement or newly trusted");
- real SMS delivery, otherwise the fresh-code requirement cannot be met outside mock mode (**BLOCKED** for real users);
- it does nothing for FG-34 or FG-35.

### 3.5 Contribution deadlines
Missed contributions lead to automated missed status, Emergency Fund cover, debt and score effects. A blocked contribution near a due date could therefore harm a lawful member. Safeguards: bind automatically on unlock; show a plain "confirm this phone" step before the pay button; measure refusals before enforcing; never enforce within a member's due window without a working bind route; if binding is down, the refusal must be recorded so a missed contribution caused by it can be reviewed. Any change to missed-contribution treatment is a frozen Group Savings change.

### 3.6 Options

| Option | Effect | Cost |
|---|---|---|
| B1 Refuse money routes when never bound; app binds then retries | closes FG-33 | brief friction; needs app handling |
| B2 B1 plus fresh code for first binding after onboarding | stops a stolen session claiming binding | depends on SMS |
| B3 B1 plus server-side binding in onboarding | prevents new never-bound accounts | onboarding change |
| B4 Enforce for all routes except contributions for a grace period | protects deadlines | leaves the gap open meanwhile |

**Recommended:** B3 then B1, then B2 when SMS is real; no open-ended grace period.

## 4. Rollout, recovery, tests

Order: counts → enrolment closure (FG-34) → onboarding binding → refuse never-bound → fresh code.
Rollback: server settings, never data changes.
Required tests: enrolment refused for a device established in this session; refused without proof; allowed only on the approved route; audit written; full chain refused end to end with **real** guards; never-bound refused on contribute and repay with a stable code; bind-then-retry succeeds once (same idempotency key); onboarding cannot finish unbound; removed device still refused; replacement cap unchanged; contribution on a replaced device still allowed (your approval).
Files likely affected: `routes/authPin.ts`, `lib/accountRecovery.ts`, `middleware/requireBoundDevice.ts`, `middleware/requireDeviceSignature.ts`, `routes/auth.ts`, app `lib/deviceKey.ts`, `lib/pinService` flow, onboarding screens, tests.
Frozen areas touched: Security Architecture, Group Savings contribution route. Impact analysis and approval required.

Status: FG-33 **VERIFIED; DESIGN COMPLETE; FOUNDER DECISION REQUIRED**. FG-34 **VERIFIED (static plus isolated route test); full chain NOT VERIFIED; DESIGN COMPLETE; FOUNDER DECISION REQUIRED**.
