# Two-PIN security phase — definitive implementation and verification ledger

Last updated 2026-11-09 (final administrative, correction and verification pass). Branch `expo-sdk-57-upgrade`, base commit `1a0fba2`; everything described here is **uncommitted** in the working tree (no commit, push, reset, rebase, clean or branch switch was performed; `backend/duplicate` and every earlier uncommitted change are preserved). **Physical-device and native-build items live in `docs/CHiUBA_REAL_DEVICE_TESTING.md` section 7D (rows 142-171); this ledger holds the backend, database and integration evidence only.**

**Closure recommendation: CONDITIONALLY CLOSED** (section 11). No critical backend or database security gap remains open. The two remaining conditions are external to the backend: the native module has not been compiled into a development build, and nothing has been run on a physical iPhone or Android phone.

**Phase closure (2026-11-09, founder decision):** this phase is closed LOCALLY. By founder decision there is **no Android or iOS build, no EAS build or source upload, no physical-device testing, no production hosting, no production deployment, no production migration and no live external service** in this phase. Everything that needs a device, a native binary, production infrastructure or a live provider is **deferred (neither passed nor failed)** and recorded in `docs/CHiUBA_REAL_DEVICE_TESTING.md` section 7D (device and native-build items) and `docs/launch/CHIUBA_LAUNCH_TRIGGER_REGISTER.md` section 11 (production items, including R-045 before any production migration). The three Stage 1 blockers (D-S1-01, D-S1-02, D-S1-08) are unchanged, OPEN and untouched.

**Final Transaction PIN policy (founder decision, this pass):** (1) FIRST creation, during an authenticated session: **no Login PIN prompt**; (2) CHANGING an existing Transaction PIN: current Transaction PIN **and** the Login PIN, verified on the backend; (3) RESETTING a forgotten Transaction PIN: the Login PIN **plus** the existing fresh-phone-code, trusted-device and recovery-review safeguards. These are three distinct, separately tested policies (section 3.2).

## 0. How to read the statuses

| Status | Meaning here |
|---|---|
| implemented | code written and type-checked only |
| tested | an automated test exercised it; the table says whether the test used a real PostgreSQL, an in-memory fake, or static source analysis |
| database-verified | exercised against a real PostgreSQL (local rehearsal copy) and/or the real Chiuba-dev catalog |
| development-build-verified | compiled into a development build and started. **Nothing has this status.** |
| device-verified | run on a physical iPhone / Android phone. **Nothing has this status.** |
| blocked / deferred | not done; reason given |

Test kinds: **LIVE-PG** = `backend/tests/**/*.live.test.ts` against the disposable local PostgreSQL 17 rehearsal copy through the real PostgREST (real routes, real scrypt, real database functions); **ISO-MEM** = isolated suite against an in-memory fake database (mocked data layer); **STATIC** = source analysis; **HOSTED-CATALOG** = read-only catalog queries and rolled-back behaviour checks on Chiuba-dev.

## 1. Environment and boundaries kept

* Production database, configuration and customer records: **not touched**. The only hosted project used is Chiuba-dev (`pjvspgmciblnmmulkena`) through the Supabase CLI's supported linked path (it creates a temporary login role).
* `OTP_MOCK_MODE=true`, `VFD_MOCK_MODE=true`, `SMS/EMAIL/PUSH_MOCK_MODE=true` in every test run; no real SMS, VFD call or financial transaction. Tests never ran against Chiuba-dev (it is on the test guard's deny-list); hosted checks were read-only queries and `RAISE EXCEPTION`-terminated (rolled-back) behaviour checks.
* No test guard was bypassed. No frozen business rule, score, band or threshold was changed. Production boot configuration unchanged (`TRANSACTION_AUTH_ENFORCED` stays unset; the production gate refuses `false`).
* `docs/FOUNDER_DECISION_REGISTER.md` Stage 1 blockers (hosted backup/restore, provider-backed transaction protection) remain OPEN and are not touched or claimed by this phase.

## 2. The six founder decisions

| # | Decision | Outcome | Evidence |
|---|---|---|---|
| 1 | Login PIN for the Transaction PIN: **amended**: none for first creation; required for change and reset | **Implemented, tested on a real PostgreSQL** | `/auth/tx-pin/create` no longer reads or checks a Login PIN; the new PIN is kept different from the Login PIN by comparing it with session-bound keyed fingerprints of the Login PIN's 4-digit portions stored when the Login PIN was last checked in that session (`lib/loginPinGuard.ts`, migration `20261109130000`); a session without such a record is refused with `PIN_VERIFICATION_REQUIRED` (the app's normal Login PIN check), never allowed to skip the comparison. `/change` and `/reset` still call `proveLoginPin` (real Login PIN check, Login lockout), `/change` also verifies the current Transaction PIN under its own lockout. STATIC test pins this; LIVE-PG tests prove each path. The app host (`TransactionAuthHost.tsx`) asks for the Login PIN only in change/reset. |
| 2 | Temporary skippable 4→6-digit Login PIN upgrade; no silent reinterpretation | **Implemented, tested (ISO-MEM + column/constraint on LIVE-PG and Chiuba-dev)** | length stored per account (`account_pins.pin_length`, default 4, CHECK 4/6), exact-length verification, `/auth/pin/upgrade` needs the current PIN, shares the lockout, never derives the new PIN from the old. Inventory of every place the 4-digit format is still accepted and the recommended deadline: section 8. |
| 3 | Native biometric signing | **Adopted (`expo-secure-enclave` 0.2.0, exact pin) after source audit; server side database-verified; NOT compiled into a build, NOT device-verified** | section 7. |
| 4 | Scheduled airtime | **Backend: implemented, database-verified. Customer screen: implemented, type-checked and JS-bundled, NOT device-verified** | creation needs the per-payment authorisation; approval evidence with a fingerprint is stored; automatic runs never prompt and run only what still matches the evidence; no edit endpoint (change = cancel + new authorised creation); retry creates no duplicate. New minimum screen `ScheduleAirtimeScreen` (entry link "Schedule for later" on the Airtime screen): one top-up at one future time, list with Cancel. Not a general recurring-payments feature. |
| 5 | Transaction PIN notifications | **Implemented; generation, mapping, queue and dispatch database-verified with mocked providers** | SR-25..28 through the established registry/templates/mapping/`emitEvent`; the real decision engine, queue and dispatcher were run on a real PostgreSQL with the push/email/WhatsApp providers replaced by spies (no real send): nothing failed, only the fixed digit-free message reaches any channel, preferences behave exactly like the existing PIN alert SR-13. A real phone receiving a push is a device item (7D rows 150, 162-165). Defects found on the way: section 9 G-1, G-2. |
| 6 | Controlled tests and development migrations | **Done in the required order, for five migrations** | rehearsed on a disposable local PostgreSQL, rehearsed again on Chiuba-dev inside a rolled-back batch, applied to Chiuba-dev only, history recorded, hosted catalog compared with the local rehearsal (section 4). Two migrations were added by this pass (`20261109130000`, `20261109140000`) under the same protocol. |

## 3. Requirement ledger

Files are relative to the repo root. "Objects" = database objects. Test names refer to the files listed in section 5.

### 3.1 Login PIN

| Requirement | Implementation | Objects | Test and evidence | Status |
|---|---|---|---|---|
| New customers create a 6-digit Login PIN | `backend/src/routes/auth.ts` `/set-pin` (`isAcceptableNewLoginPin`); `src/screens/onboarding/CreatePinScreen.tsx` | `account_pins.pin_length` | ISO-MEM `onboarding-state` (31 pass: full journey with a 6-digit PIN, repeat, different-PIN refusal, short/weak refused) | tested |
| Existing 4-digit customers can log in and upgrade | `/auth/pin/verify` returns `pinLength`/`upgradeRequired`; `/auth/pin/upgrade`; `UpgradePinScreen`; `LoginScreen`/`EnterPinScreen` route to it | `pin_length` default 4 | ISO-MEM `pin-routes` (45 pass): legacy verifies + told to upgrade; wrong current PIN changes nothing; upgrade stores length 6; old PIN dead; other sessions must re-verify; no PIN in audit; weak/4-digit new PIN refused; already-6 refused (409); shares lockout; legacy enrol offers upgrade | tested (in-memory data layer); column + default + CHECK database-verified |
| Length is exact (no prefix/suffix reading) | `pinService.checkAccountPin` compares to stored `pin_length` | — | ISO-MEM: `123400` / `001234` fail on a 4-digit record, `4829` / `1529` fail on a 6-digit record | tested |
| Wrong PINs, lockouts, recovery | unchanged frozen-by-phase logic + updated tests | `rate_limit_*` | ISO-MEM `pin-routes` (lock after 5, shared across sessions/devices, reset clears, recovery cases) pass | tested (in-memory counters) |
| Login and Transaction PIN independently stored and verified | `account_pins` vs `account_transaction_pins`; verifier domain prefix; lockout keys `pin:` vs `txpin:` | both tables | LIVE-PG: separate rows, different verifiers, domain-separated hash (same digits hash differently; neither verifies as the other); five wrong Transaction PINs lock it without locking the Login PIN, and the reverse | database-verified |

### 3.2 Transaction PIN

| Requirement | Implementation | Objects | Test and evidence | Status |
|---|---|---|---|---|
| First eligible payment triggers creation before processing, **with no Login PIN prompt** | `TransactionAuthHost.tsx` `createFlow` (explain, new PIN twice, create, then biometric offer, then the normal approval); `/auth/tx-auth/begin` refuses until a PIN exists (`TRANSACTION_PIN_REQUIRED`); `/auth/tx-pin/create` `{ pin }` only | `account_transaction_pins`, `auth_session_proofs.login_pin_guard` | LIVE-PG: begin refused, real wallet money route refused, create (no Login PIN in the request), then the same payment authorised and executed **exactly once**; nothing ran while setting up; a Login PIN supplied in the body is ignored (never trusted); the same behaviour for all six protected purposes is covered by the gate tests in 3.3 | database-verified (route + DB); UI not device-verified (7D rows 144-148) |
| Confirmation (enter twice) | host asks twice (`createFlow`); server never sees the first entry | — | no automated UI test exists; code review only | implemented |
| Weak PINs and any PIN equal to or **containing / contained in** the Login PIN rejected | `pinPolicy.ts` (`weakPinReason`, `transactionPinConflictsWithLoginPin` = `includes`, `loginPinWindows`); `loginPinGuard.ts` for first creation (HMAC of every contiguous 4-digit portion); `checkNewLoginPinAgainstTransactionPin` for the reverse direction | `auth_session_proofs.login_pin_guard` | pure tests: first, middle and last four digits, equality, legacy 4-digit, near misses (one digit different, same digits reordered). LIVE-PG: first creation refuses first / **middle** / last four digits of Login PIN 482915 without a Login PIN being sent, accepts a one-digit difference; change and reset refuse the middle four too; the stored guard is session-bound, keyed, contains no PIN digits, differs per customer/session, expires after 30 minutes (a stale or missing record forces the normal Login PIN check), and is deleted once the PIN is created; the REVERSE direction (a new Login PIN containing the existing Transaction PIN, on change/upgrade/reset) is refused and every refusal counts against the Transaction PIN lockout (no free guessing oracle). The earlier "middle four digits are not compared" residual is **closed**. | database-verified |
| Lockout counters are the SHARED database counters and are atomic under concurrent attempts | `attemptGuard.reserveAttempt` + `attempt_guard_reserve()` (migration `20261109140000`); used by `checkTransactionPin` and `checkAccountPin` | `rate_limit_counters`, `attempt_guard_reserve` | LIVE-PG with `RATE_LIMIT_STORE=database` (the real `rate_limit_*` functions): wrong PINs counted in the database (4 after 4); five lock; the correct PIN is refused during the lock; a "second application instance" (local memory cleared) sees the same lock; the lock ends when the window ends and a correct PIN then works and clears both tiers; the 24-hour tier locks after 15 wrong tries across expired 15-minute windows and recovers after 24 hours; Login PIN and Transaction PIN use separate buckets and never lock each other; one customer never locks another. **The race was real and is fixed:** before the change a live test judged 10 of 25 mixed simultaneous attempts (policy: 5); after it, 30 parallel wrong guesses judge at most 5, and a correct PIN mixed into a burst cannot raise the number judged above 5 | database-verified (local); function body identical on Chiuba-dev; concurrency itself was not run on Chiuba-dev |
| Change / reset / lockout independent (Login PIN IS required for both) | `routes/transactionPin.ts`, `lib/transactionPin.ts` | tables above | LIVE-PG: change needs current Transaction PIN + Login PIN (missing, wrong and weak/contained all refused), version bump, Login PIN untouched, pending approvals voided; reset needs a fresh phone code + Login PIN, revokes biometric keys, voids pending approvals; lockout emits one event. STATIC: create has no Login PIN, change and reset both call `proveLoginPin`, `invalidateTransactionAuthorisations`, reset keeps `FRESH_OTP_REQUIRED`, `openRecoveryCase` and `revokeBiometricKeys` | database-verified |
| Pending authorisations invalidated after change/reset | `invalidateTransactionAuthorisations`; DB `consume` re-checks `tx_pin_version` | `transaction_authorisations` | LIVE-PG: approval authorised → change → `expired`; and a forced version bump without the invalidation step still refuses (`credential_changed`) | database-verified |
| Recovery for a forgotten Transaction PIN | kind `forgot_transaction_pin` in `accountRecovery.ts`, `adminRecovery.ts`, `ops-dashboard/.../RecoveryReviewPage.tsx` | `account_recovery_cases` kind CHECK, `open_account_recovery_case` | LIVE-PG: a device created by this phone code gets 202 `RECOVERY_PENDING`, case opened with `required_approvals=1`, idempotent, old PIN keeps working, REAL `decide_account_recovery_case` approves, reset works once on the same device, the approval cannot be reused (a new case opens) | database-verified; ops dashboard label not rendered/tested (type-check only) |

### 3.3 Per-payment authorisation

| Requirement | Implementation | Objects | Test and evidence | Status |
|---|---|---|---|---|
| Every protected payment requires a valid authorisation (transfer, withdraw, airtime, data, bill, airtime schedule) | `middleware/requireTransactionAuthorisation.ts` chained in `routes/wallet.ts`, `routes/utilities.ts` | — | STATIC: exactly those six routes carry the gate, in the right order. **REAL HANDLERS (new):** `transaction-auth-real-handlers.live.test.ts` runs the real `wallet.ts` and `utilities.ts` routers (real chain, validation, ledger, idempotency, fees, rule engine) on a real PostgreSQL with the mock provider: for chiuba-to-chiuba transfer, external withdrawal, airtime, data and bill: no header / unknown id -> 403 and **no ledger, balance or transaction change at all**; with a valid approval the payment runs and is debited exactly once; a network retry with the same approval creates no second transaction or debit; changed amount, changed payee, new idempotency key, expired and re-used approvals are refused and move nothing; another customer's approval or one for another payment kind is refused; six simultaneous identical requests -> one transaction, one debit, one credit; provider failure -> debit reversed, approval spent, a new attempt needs a new approval; insufficient funds -> nothing debited; the development switch steps aside only while set | database-verified. Simulated: session auth header, device-signature middleware, bound-device lookup. **Request-rate limiter:** most handler tests set the existing `RATE_LIMIT_DEV_BYPASS` flag (the limiter runs before the gate and would stop a test making many transfers); this was then **independently verified with the flag removed**: the real `transferLimiter` (5 transfers per minute per customer) lets five approved transfers through, answers the 6th with 429 **before** the gate (the approval is left unconsumed, nothing moves), the gate still refuses an unapproved transfer, and the same approval completes exactly once afterwards. The flag is a development-only switch (`NODE_ENV` must not be production); it must be unset in production (launch register section 10 row 14). |
| Bound to customer, session, device, type, amount, recipient, idempotency key, request | `transactionAuth.ts` `paymentHash`; `begin_transaction_authorisation`; `consume_transaction_authorisation` | `transaction_authorisations` | LIVE-PG: altering amount, idempotency key or any payee field → `mismatch`, nothing runs, the approval is NOT consumed; wrong kind of payment, other customer (`not_found`), other session and other device (`wrong_context`) refused. Pure tests: hash changes with each bound field and not with free text | database-verified |
| Expired / replayed / reused / invalid fail | DB functions | same | LIVE-PG: expired, never confirmed (`not_authorised`), garbage id, consumed >10 min ago (`already_consumed`), new idempotency key with same details (`mismatch`) | database-verified |
| Consumed exactly once | `consume_transaction_authorisation` (row lock) | same | LIVE-PG: 8 simultaneous consumers → exactly 1 `consumed`, 7 `replay_of_same_request`; a retry of the SAME request in 10 min passes the gate and the route's own idempotency gives one execution. **Chiuba-dev: behaviour checked sequentially in a rolled-back batch; the concurrency test was run only locally.** | database-verified (local) |
| Backend fails closed | middleware: `next()` only on consume/replay (or the dev switch); any exception → 503 | — | STATIC (exactly 2 `next()`); LIVE-PG fault injection: lost consume call → 503, route not run, approval still usable after; production gate refuses `TRANSACTION_AUTH_ENFORCED=false` (boot-config test) | tested |
| Wrong-payload burst cannot burn the authorisation | design | — | LIVE-PG: 6 parallel wrong payloads all `mismatch`; right request then works | database-verified |
| Begin needs the Login PIN proven for the session | `requirePinVerified` on `/begin`, `/confirm` | `auth_session_proofs` | LIVE-PG: OTP-only session → `PIN_VERIFICATION_REQUIRED`; invalid/unknown purpose (including a contribution purpose) → 400 | database-verified |

### 3.4 Biometric signing

| Requirement | Implementation | Objects | Test and evidence | Status |
|---|---|---|---|---|
| Key registration with proof of possession + Transaction PIN | `/auth/tx-pin/biometric/challenge|enable` (HMAC challenge, P-256 SPKI check, signature over the challenge, PIN) | `transaction_biometric_keys`, `register_transaction_biometric_key` | LIVE-PG with REAL ECDSA keys: signed by another key / other challenge / forged challenge / non-P-256 key / wrong PIN all refused; valid registration stored, audit written | database-verified |
| Challenge generation + signature verification | `begin` returns the exact `signingMessage`; `/confirm` verifies DER ECDSA P-256 SHA-256 | — | LIVE-PG + pure: valid signature accepted; signature for payment 1 refused for payment 2's authorisation; unknown key, tampered, garbage, and "Face ID passed" without a signature all refused; two payments with identical details get different challenges | database-verified |
| Signature for one payment cannot authorise another | message = `chiuba-tx-auth-v1.<challenge>.<paymentHash>`; DB re-checks hash at consume | — | LIVE-PG (above) + approved authorisation cannot be pointed at payment 2 (`mismatch`) | database-verified |
| Key revocation: device replacement, biometric disablement, Transaction PIN reset | `deviceBinding.ts` hook; `/biometric/disable`; reset route; `revoke_transaction_biometric_keys` | same | LIVE-PG: disable revokes (reason `disabled_by_customer`), reset revokes, `device_replaced` keeps only the new device, re-registering replaces (one active key per device). ISO: `activateDevice` calls revoke + invalidate only on a replacement (3 tests, mocked data layer) | database-verified (functions); hook tested with mocks |
| Missing biometric support falls back to the Transaction PIN without weakening the backend | `biometricAvailable:false` when no key on this device; PIN confirm always allowed | — | LIVE-PG: on another phone `begin` reports no biometric, a signature is refused (`BIOMETRIC_NOT_REGISTERED`), the Transaction PIN approves | database-verified (server); app fallback logic code-reviewed only |
| Real biometric on iOS / Android | `src/lib/secureEnclaveSigner.ts`, `p256Spki.ts`, `App.tsx`, `app.json` plugin, `package.json` | — | autolinking resolves the module on both platforms; Android `expo prebuild` ran the config plugins; raw-point→SPKI conversion unit-tested byte-for-byte against Node's export; **native code not compiled, not run on any device** | implemented; **development-build-verified: NO; device-verified: NO** |
| Passcode never substitutes for the Transaction PIN | iOS key `[.privateKeyUsage,.biometryCurrentSet]`; Android `BIOMETRIC_STRONG` only; no `LocalAuthentication` call in any payment screen (grep) | — | source audit of the package's Swift/Kotlin; grep | implemented (hardware behaviour unverified) |

### 3.5 Scheduled airtime (decision 4)

| Requirement | Implementation | Objects | Test and evidence | Status |
|---|---|---|---|---|
| Creating a schedule needs authorisation | `airtime_schedule` purpose bound to phone, network, `scheduledFor`, amount | `transaction_authorisations` | LIVE-PG: refused without; created with | database-verified |
| Material change needs fresh authorisation | no edit endpoint; the approval cannot cover a changed instruction | — | LIVE-PG: changed amount / phone / network / time → `mismatch`; STATIC: only `POST/GET/DELETE` exist and only `scheduledPayments.ts` / `outwardPayments.ts` (status only) write the table | database-verified |
| Evidence retained | `scheduled_airtime_authorised` audit record: approval id, method, 64-char fingerprint, amount, network, time, last four digits of the phone | `audit_logs` | LIVE-PG: record present; contains no PIN and no full phone number | database-verified |
| Execution never prompts, but only runs what was approved | `hasValidScheduleApproval` in `scheduledPayments.ts` | — | STATIC: no authorisation code in the scheduler path. ISO (fake money): approved schedule runs once; missing evidence, evidence of another customer, or a schedule altered after approval → failed, nothing bought, balance unchanged. LIVE-PG: schedule edited in the data after approval and a schedule with no approval → `failed` ("no valid approval"), no transaction created | database-verified |
| Retry creates no duplicate | approval-id lookup before insert | — | LIVE-PG: two identical approved requests → one schedule | database-verified |
| Customer-facing creation screen | `src/screens/bills/ScheduleAirtimeScreen.tsx`, route `ScheduleAirtime`, entry link in `AirtimeScreen.tsx`, `apiClient`/`transactionAuth` purpose type | — | the screen calls the protected route only with `authorise: { purpose: "airtime_schedule" }` (STATIC test), has Cancel but no edit, keeps one idempotency key per attempt (a retry cannot duplicate; LIVE-PG proves the server side); app type-check at baseline; JS bundle compiles | implemented; **not run on a device (7D rows 167-170)** |
| **Legacy:** pending schedules created BEFORE this change have no approval record | they fail closed with a clear reason and must be created again | — | by design; no schedule UI existed before, so no customer could have created one except through the API | noted |

### 3.5b Excluded operations (policy must not expand)

| Requirement | Evidence | Status |
|---|---|---|
| Automated group contributions, `/groups/contribute`, Emergency Fund repayments, deposits and incoming money do NOT require the Transaction PIN / biometric | STATIC (`transaction-auth-policy.isolated`): the gate appears in exactly `routes/wallet.ts` and `routes/utilities.ts`, on exactly six routes; no route in `groups.ts` has it; `/deposit` has none; scheduler, payout engine, group cycles, EF debt and missed-contribution jobs never reference it; the six existing money-route suites (contribution, payouts, EF, statements, outward payments, bills) pass unchanged apart from a pass-through mock of the gate | tested (static + existing behavioural suites); the contribution route was not exercised on a real database in this phase |

### 3.6 Notifications (decision 5)

| Requirement | Implementation | Objects | Test and evidence | Status |
|---|---|---|---|---|
| Four events emitted | `eventRegistry.ts` (SR-25..28, count 154), `notificationTemplates.ts` (135), `notificationEventMapping.ts`, `events.ts`; emit sites in `routes/transactionPin.ts`, `routes/transactionAuth.ts` | `event_type` enum (migration 3) | LIVE-PG: all four event types stored by the real event bus, mapped to the right id, generated by the real decision engine, rendered copy equals the template; a repeated occurrence is generated once; LIVE-PG route tests assert exactly one created / changed / reset / locked event per action | database-verified |
| Preferences and safeguards preserved; delivery path | category `security_alerts`, same engine/queue/dispatcher | `notifications`, `notification_deliveries` | LIVE-PG `transaction-pin-delivery.live.test.ts`: for SR-25..28 the real engine creates the deliveries, the real dispatcher sends them to the spied (mock-mode) providers, none fails, at least one channel is reached, the fixed message is what is sent, no digit and no PIN / signature / challenge / authorisation id appears in anything handed to a channel, `rendered_copy` equals the template; with push on or off, SR-26 gets exactly the same channel set as the existing PIN alert SR-13 | database-verified with mocked providers; a real push to a phone is device-only (7D rows 150, 162-165); no real notification or SMS was sent |
| No sensitive material in payloads, logs, messages | payloads `{}`; templates contain no digits or placeholders | `audit_logs` | LIVE-PG: events and audit records captured during create/change/reset contain none of the PIN digits used; templates asserted digit-free | database-verified |
| The old shared events are not reused for the Transaction PIN | `pin_changed` / `pin_locked` remain Login PIN events | — | static assertion in the notification test | tested |

## 4. Migrations and hosted verification

| File | Rollback | Local rehearsal | Chiuba-dev |
|---|---|---|---|
| `supabase/migrations/20261109100000_login_pin_length.sql` | `supabase/proposed/..._login_pin_length.down.sql` (refuses if any 6-digit PIN exists) | applied; legacy row defaulted to 4; CHECK refused 5; idempotent re-apply; down refused with a 6-digit row and succeeded after it was reset; up again | applied, history recorded, catalog verified |
| `supabase/migrations/20261109110000_transaction_authorisation.sql` | `..._transaction_authorisation.down.sql` | applied; idempotent re-apply; RLS on; API roles have no table or function privilege; indexes/constraints present | applied, history recorded, catalog verified |
| `supabase/migrations/20261109120000_transaction_pin_event_types.sql` (new, G-1) | `..._event_types.down.sql` records that enum values cannot be dropped | applied; idempotent | applied, history recorded, catalog verified |

| `supabase/migrations/20261109130000_login_pin_guard.sql` (this pass) | `..._login_pin_guard.down.sql` (drops the column; first creation then asks for the normal Login PIN check, fail closed) | applied | applied, history recorded, catalog verified |
| `supabase/migrations/20261109140000_attempt_guard_reserve.sql` (this pass, lockout race) | `..._attempt_guard_reserve.down.sql` (drops the function; the code falls back to its in-process reserve and logs it) | applied; behaviour tested on the real counters | applied, history recorded, catalog verified, **function body identical to the local one (MD5)** |

Sequence followed: inspect files and rollbacks → verify the real hosted schema and history (pre-state matched the local pre-state exactly; `20261104110000` is the pre-existing intentionally-unapplied migration) → rehearse on a disposable local PostgreSQL → verify schema, constraints, indexes, functions, privileges → fix problems → rehearse on Chiuba-dev inside one batch ending in `RAISE EXCEPTION` (rolled back; post-check proved nothing changed) → apply the three files to Chiuba-dev only → `supabase migration repair --status applied` for exactly those three versions → catalog check.

Hosted verification result (read from the real catalog): the three new tables with the intended columns, defaults, CHECKs, FKs, the partial unique index; RLS enabled on all three; `anon` and `authenticated` have no table privilege and no function privilege; `service_role` can execute; all seven functions `SECURITY DEFINER` with a fixed `search_path`; **function bodies are byte-identical (normalised MD5) to the locally rehearsed ones**; `account_recovery_cases` kind CHECK includes `forgot_transaction_pin`; the five enum values exist; **row counts and the balance sum before and after were identical** (users 9683, accounts 11500, balance sum 190237408, ledger 19044, transactions 16217, events 20968); the new tables are empty; a post-apply behaviour check (begin → confirm → mismatch → wrong context → consume → replay → recovery kind → biometric key register/revoke) passed inside a rolled-back batch. `supabase migration list` shows all three versions recorded.

Not verified on Chiuba-dev: concurrent consumption (verified locally only); the live routes against the hosted database (tests are barred from it by design).

**Final-pass hosted verification (migrations 4 and 5):** pre-state read first (history showed the first three recorded; the column and function absent; `rate_limit_counters` and `auth_session_proofs` present), then a rolled-back rehearsal on Chiuba-dev (guard column present; exactly 5 of 8 attempts allowed, the lock registered on the 5th, locked attempts did **not** inflate the 24-hour tier, a reset lets the next attempt through; API roles cannot execute the function, `service_role` can), a post-check that nothing changed, then the apply, history repair for exactly those two versions, and a catalog check (column `jsonb`, function `SECURITY DEFINER` with fixed `search_path`, MD5 identical to local). Row counts of users, accounts, balances, ledger, transactions were identical before and after (`events` rose by one between the two readings; other activity on the shared development project, not these migrations).

## 5. Tests run

See section 10 for the totals. Files added or changed in this pass:

| File | Kind | What it proves |
|---|---|---|
| `backend/tests/security/transaction-auth.live.test.ts` (46 tests) | LIVE-PG | everything marked LIVE-PG above, including first creation without a Login PIN, the Login-PIN-portion guard, the reverse check, and the shared-database lockout with concurrency |
| `backend/tests/security/transaction-auth-real-handlers.live.test.ts` (15) | LIVE-PG, real routers | the real wallet and utilities handlers with authorisation on (section 3.3) |
| `backend/tests/notification/transaction-pin-delivery.live.test.ts` (5) | LIVE-PG, mocked providers | delivery of SR-25..28 through the real engine, queue and dispatcher |
| `backend/tests/notification/transaction-pin-events.live.test.ts` (7) | LIVE-PG | notification events end to end; found G-1 |
| `backend/tests/security/transaction-auth-policy.isolated.test.ts` (7) | STATIC | protected / excluded route wiring, fail-closed shape, no edit endpoint, the three Login PIN policies (create none, change/reset required), every app payment call site carries an approval, the scheduling screen |
| `backend/tests/auth/two-pin-units.isolated.test.ts` (9) | pure | PIN rules (now including the middle four digits and the portion list), payment hash, ECDSA verification, point to SPKI |
| `backend/tests/security/device-replacement-biometric.isolated.test.ts` (3) | ISO (mocked data layer) | revoke + invalidate only on replacement |
| `backend/tests/auth/pin-routes.isolated.test.ts` (updated, 45) | ISO-MEM | Login PIN 6-digit / legacy / upgrade |
| `backend/tests/auth/onboarding-state.isolated.test.ts` (updated, 31) | ISO-MEM | onboarding with 6-digit PIN |
| `backend/tests/transactions/outward-payments.test.ts` (updated, 27) | ISO (fake money) | scheduled-payment evidence, tamper, no approval |
| `backend/tests/reliability/boot-config.test.ts` (+2) | ISO | production refuses `TRANSACTION_AUTH_ENFORCED=false`; development may |
| `backend/tests/intelligence/stage3b-correction-notification.isolated.test.ts` (updated) | static | registry baseline moved 150→154 (the unadopted GS-51 patch was re-based, not adopted) |

**Mutation check (is the live suite meaningful?):** the payment-hash check was removed from `consume_transaction_authorisation` on the local database; **11 tests failed**; the real function was restored and re-verified.

**Not mocked away:** the live suite uses the real routes, scrypt, recovery SQL and authorisation SQL. **Mocked in it:** session authentication (header), device signature middleware, the bound-device lookup, the event/audit writers (captured), the money handlers. **Known limit:** under vitest the attempt-guard keeps its counters in memory (`useMemory()` is true when `VITEST` is set), so the database-shared lockout counters (`rate_limit_*`) were not exercised in this phase.

## 6. Development-build and device verification

| Item | Result |
|---|---|
| App type-check (`tsc`, root project) | 149 errors = the pre-existing baseline; none in `src/` or `App.tsx` |
| Backend type-check | 0 errors |
| Expo config with the new plugin resolves | yes (`expo config`) |
| Autolinking finds `expo-secure-enclave` | yes, Android (`expo.modules.secureenclave.ExpoSecureEnclaveModule`) and iOS (`ExpoSecureEnclaveModule`, pod `ExpoSecureEnclave`) |
| Android `expo prebuild` (config plugins, manifest merge, `USE_BIOMETRIC` permission merged) | succeeded; **it also rewrote `app.json` formatting and two `package.json` scripts: both were restored** (`app.json` is now the original plus one plugin line; `package.json` gained only the dependency); generated `android/` folder removed; native compile **not run** (no JDK, Android SDK or Xcode on this machine, and EAS cloud builds upload the source and use the founder's account, so none was started) |
| iOS prebuild / compile | not possible on Windows |
| Metro JS bundle for Android | succeeded (section 10) |
| iPhone / Android device run | **not performed** |

## 7. Native biometric compatibility

Branch reality: Expo SDK 58 (`expo` 58.0.23, `package.json` `^58.0.0`), React Native 0.88.1, React 19.3.0, `expo-dev-client` 58.0.18, managed/CNG project (no `ios/` or `android/` folders; EAS `development` profile with `developmentClient: true`). The branch name still says SDK 57.

| Candidate | Finding | Decision |
|---|---|---|
| `react-native-biometrics` 3.0.1 | last real release 2022 (3.0.x is a re-release of 2.x); old bridge module; RSA-2048 PKCS#1 signatures; iOS key is a Keychain RSA key (not Secure Enclave) with `kSecAccessControlBiometryAny`, i.e. it **survives a change of enrolled biometrics**; optional device-passcode fallback; deprecated `kSecUseAuthenticationUI` | **rejected** |
| `expo-local-authentication` / `expo-secure-store` | prompt result only / protects a stored secret, no signing | cannot meet the requirement |
| `react-native-keychain` 11 | secret storage, no signing | cannot meet the requirement |
| `react-native-device-crypto` 0.1.7 | last updated 2022, abandoned | rejected |
| `@sbaiahmed1/react-native-biometrics` 0.17.0 | maintained, TurboModule | not audited in this pass |
| **`expo-secure-enclave` 0.2.0** | Expo module; **iOS**: P-256 key created inside the Secure Enclave, access control `[.privateKeyUsage,.biometryCurrentSet]` (needs a live Face ID / Touch ID match, **no passcode fallback**, key destroyed when the enrolled biometrics change), `SecKeyCreateSignature(.ecdsaSignatureMessageX962SHA256)` → DER; **Android**: Keystore EC P-256, StrongBox when present, `setUserAuthenticationRequired(true)`, `setInvalidatedByBiometricEnrollment(true)`, `AUTH_BIOMETRIC_STRONG` only (no device credential), signing only through `BiometricPrompt` with a `CryptoObject`; public key returned as raw X9.63 point on both | **adopted, exact pin `0.2.0`** (lockfile integrity recorded) |

Audit performed: the published tarball (not the GitHub repo) was unpacked in an isolated folder and its 222-line Swift and 267-line Kotlin sources, plugin, gradle file and JS wrapper were read in full. The private key never leaves the hardware; the module only exposes `isAvailable`, `hasKey`, `getOrCreatePublicKey`, `sign`, `deleteKey`.

**Risks accepted and stated plainly:** single author, created 2026-09-28, 0.x (0.1.0 did not compile on Android); its changelog says it compiles "against Expo SDK 57" — **SDK 58 compatibility is unverified**; `androidx.biometric:biometric:1.1.0` is old; iOS error-code classification for cancel / biometric-change is marked by its author as still "being confirmed on devices". Mitigations: exact version pin, no auto-update, signature verified end-to-end by our own server, PIN fallback always available, and the biometric option is hidden unless `isAvailable()` is true (so Expo Go and a failed install behave like today). `npm install` also re-hoisted Metro packages in `node_modules` (same versions, `package-lock.json` reshaped; no version changed).

How a successful approval is proven to the backend: the phone signs `chiuba-tx-auth-v1.<server challenge>.<payment hash>`; the server verifies the DER signature with the registered public key (wrapped to SPKI by `p256Spki.ts`) — verified with real ECDSA keys in LIVE-PG. A "Face ID succeeded" result is never sent or trusted.

**Still required before biometrics can be called working:** build a development build for both platforms and confirm it compiles on SDK 58; on an iPhone (Face ID and Touch ID model) and an Android phone: enrol, approve a payment, cancel, fail, add a new fingerprint/face (key must invalidate and the app must fall back to the PIN), disable, confirm the OS prompt appears over the app's own approval sheet (stacked React Native modals have never been run on a device).

## 7A. Expo SDK and Git branch reconciliation, native compatibility re-assessment (final pass)

* **SDK 58 is intentional.** `git log -- package.json`: commit `efde0d6` "Upgrade to Expo SDK 58 (React Native 0.88.1, React 19.3.0)" follows `1933e28` "Upgrade to Expo SDK 57"; `HEAD:package.json` already has `expo ^58.0.0`, `expo-dev-client ~58.0.18`, `react-native 0.88.1`. Installed: expo 58.0.23, expo-modules-core 58.0.30. The branch name `expo-sdk-57-upgrade` is historical; there is no dependency mismatch. Nothing was upgraded, downgraded or switched.
* **Config:** `app.json` (+ `app.config.js`, which only changes identifiers for the Developer Edition), `eas.json` (profiles `development`, `developer-edition`, and the new `development-device`). **Finding:** the production variant has no `ios.bundleIdentifier` / `android.package`, and the existing `development` profile sets no `APP_VARIANT`, so a native build with it cannot be identified; `development-device` (additive) sets `APP_VARIANT=development` (package/bundle `app.chiuba.dev`) with `developmentClient: true`.
* **Autolinking:** resolves `expo-secure-enclave` for Android and iOS; the Android prebuild (run earlier) applied the config plugins and merged `USE_BIOMETRIC`.
* **Source-level compatibility of `expo-secure-enclave` 0.2.0 with SDK 58's expo-modules-core 58.0.30:** Kotlin `CodedException(code, message, cause)` secondary constructor exists; `AsyncFunctionBuilder.Coroutine` exists; `AppContext.currentActivity` exists; `appContext.reactContext` exists; Swift `Exception` is `open` with overridable `code` and `reason`; RN minSdk 24 (the package's `setUserAuthenticationParameters` is guarded for API 30). The activity must be a `FragmentActivity` (RN's `ReactActivity` is). **This is reading, not compiling.**
* **Security properties (from the audited source, unchanged):** hardware key (Secure Enclave / Keystore, StrongBox when present); biometric-gated use; strong biometrics only on Android (no device credential); invalidated when enrolled biometrics change; DER ECDSA P-256 SHA-256 signatures that the backend verifies independently (LIVE-PG with real ECDSA keys); no passcode path. Cancellation and failure return `null` from the signer so the host falls back to the Transaction PIN (code-reviewed; device behaviour is 7D rows 152-158).
* **Decision:** the package stays; nothing was forced. If the first native build fails or the iOS error codes prove wrong, the safest compatible alternative is to vendor the audited Swift/Kotlin (about 490 lines, MIT) as a local Expo module and fix it, rather than fall back to a weaker library.

## 7B. Development-build results and exact outstanding requirements

* **Produced:** an Android JS bundle (Hermes) that contains the signer; an Android prebuild with config plugins. **Not produced:** any native binary. This computer has no JDK, Android SDK or Xcode (iOS cannot be built on Windows), and an EAS cloud build uploads the source and uses the founder's Expo account, so no EAS build was started (`eas-cli` 27.5.0 is reachable through `npx` but was only version-checked).
* **To produce them (needs founder approval, an Expo login and, for iOS, an Apple Developer account):** `npx eas-cli login`; `npx eas-cli build --profile development-device --platform android`; `npx eas-cli device:create` then `npx eas-cli build --profile development-device --platform ios`; install; then run section 7D of `docs/CHiUBA_REAL_DEVICE_TESTING.md`. Record build ids and any compile error there.

## 8. Login PIN: where the 4-digit format is still accepted, and the migration deadline recommendation

**Every place the old format is accepted (all deliberate, all temporary):**

1. `backend/src/lib/pinPolicy.ts` `isLoginPinShape` (`4 or 6 digits`): input shape for an EXISTING Login PIN on `/auth/pin/verify`, `/auth/pin/enroll`, the *current* PIN of `/auth/pin/change` and `/auth/pin/upgrade`, and the Login PIN re-typed for Transaction PIN create / change / reset.
2. `/auth/pin/enroll`: a customer whose PIN so far existed only on their phone is enrolled with the 4 digits they typed (length recorded as 4, upgrade offered).
3. Database: `account_pins.pin_length` defaults to 4 and the CHECK allows 4 or 6, so every existing row is 4 until its owner upgrades.
4. `backend/src/lib/pinService.ts`: before migration `20261109100000` is applied, a missing column is read as 4 (and a 6-digit write is refused with a 503, never stored wrongly).
5. App: `usePinLength()` defaults to 4 until the phone knows; `src/lib/session.ts` `chiuba_pin_length` absent = 4; `EnterPinScreen` asks the server for the length on a new phone; `ChangePhoneScreen`, `DeleteAccountScreen`, `PersonalProfileScreen`, `ChangePinScreen` (current PIN) and `UpgradePinScreen` (first step) accept 4 digits for the existing PIN.
6. `src/lib/pinHash.ts`: the phone's local lock-screen cache still accepts the legacy bare-SHA-256 record shape (separate, older legacy; not a server format).

**Never accepted as a NEW Login PIN:** `/auth/set-pin`, `/auth/pin/change` (new), `/auth/pin/reset` (new), `/auth/pin/upgrade` (new) all require exactly 6 non-weak digits.
**Never reinterpreted:** the stored length decides; a 6-digit entry is not compared with a 4-digit record or vice versa; the new PIN is never derived from the old one.

**Recommended controlled deadline (a recommendation only; nothing retires the old format without a separately approved plan):**

* *Phase A (now → at least 60 days):* current behaviour: skippable upgrade offered at every sign-in. Measure weekly with `select pin_length, count(*) from account_pins group by 1`.
* *Phase B (after ≥ 90 % of active accounts are on 6 digits, and not earlier than day 60):* make the upgrade screen non-skippable for money movement only (payments for a still-4-digit account answer "upgrade your PIN first"); sign-in still works with the 4 digits.
* *Phase C (after ≥ 99 % of active accounts, not earlier than day 120):* require the upgrade at sign-in. Remaining dormant 4-digit accounts upgrade through the existing forgotten-PIN recovery (which already requires 6 digits), never by deletion or lock-out.
* *Retirement:* only then change `isLoginPinShape` to 6 digits and make the CHECK 6; rollback = revert the code, the column stays.
* Founder approval needed before Phase B and again before retirement.

## 9. Security gaps discovered in this pass and how they were handled

| # | Gap | Found by | Resolution | Status |
|---|---|---|---|---|
| G-1 | `events.event_type` is a PostgreSQL ENUM; the four new Transaction PIN event types were not in it, so every such event would have failed silently (the emit is fire-and-forget): customers would never have been told | live notification test on a real database; the type checker could not see it | migration `20261109120000` | fixed, applied to Chiuba-dev, verified |
| G-2 | **`pin_locked` (SR-24, Login PIN locked, added 2026-11-08) was never in the enum either** — that notification could not have been delivered on Chiuba-dev or on any database built from tracked migrations | same | added in the same migration | fixed, applied, verified. All 126 event types in `events.ts` were then checked against the local enum: none missing |
| G-3 | scheduled airtime had no durable evidence of the customer's approval and the scheduler trusted any pending row | design review against decision 4 | evidence record + fingerprint check + fail-closed execution; retry de-duplication | fixed, tested |
| G-4 | a retried approved schedule creation could have created two schedules (the gate lets a same-request retry through) | design review | approval-id de-duplication | fixed, tested |
| G-5 | a legacy phone-only 4-digit PIN enrolled through `/auth/pin/enroll` was never offered the upgrade | review | enroll now returns `pinLength` / `upgradeRequired` | fixed, tested |
| G-6 | existing tests assumed 4-digit new PINs; the onboarding test's fake `account_pins` dropped the new `pin_length` column (hid a real mismatch) | test runs | tests updated, fake made faithful | fixed |
| G-8 | **Lockout race:** the PIN lockout checked the lock, judged the PIN and only then counted the failure, so simultaneous guesses all passed the check (a live test judged 10 of 25 mixed attempts; policy is 5) | the new shared-database lockout tests (they could not have run before: attempt-guard counters were memory-only under a test runner) | atomic `attempt_guard_reserve()` (migration `20261109140000`) used by the Login PIN and Transaction PIN checks; in-process fallback is logged, never skipped | fixed, tested, applied to Chiuba-dev |
| G-9 | Only the first and last four digits of a 6-digit Login PIN were compared with the Transaction PIN | requirement review | every contiguous portion; reverse direction added with an oracle guard | fixed, tested |
| G-10 | A yes/no check "does this Login PIN contain your Transaction PIN" would have been a free guessing oracle | design review of the reverse check | refusals count as wrong Transaction PIN attempts and the check is not answered while locked | fixed, tested |
| G-11 | the existing EAS `development` profile cannot identify the app (no package / bundle id without `APP_VARIANT`) | build-configuration review | additive profile `development-device` | fixed (unbuilt) |
| G-12 | `expo prebuild` reformatted `app.json` and two `package.json` scripts (an earlier build check), which broke an unrelated test | full isolated run | both restored byte-for-byte except the one plugin line | fixed |
| G-7 | `consumeAuthorisation` returned no method, so the gate could not record how an approval was proved | design | `consumeAuthorisationDetailed` | fixed |

## 10. Test totals

| Run (environment) | Result |
|---|---|
| Full ISOLATED suite, final pass (`run_isolated_small.sh`, 59 batches of 3 files, all manifest files, dead database address, mock modes on) | **176 files and 2900 tests passed, 0 files / 0 tests failed.** Failures: none. |
| LIVE-PG `transaction-auth.live.test.ts` (real PostgreSQL 17, migrations through 20261109140000) | 46 / 46 pass |
| LIVE-PG `transaction-auth-real-handlers.live.test.ts` (real wallet and utilities routers, mock provider; includes the real rate limiter with the bypass off) | 16 / 16 pass |
| LIVE-PG `transaction-pin-events.live.test.ts` | 7 / 7 pass |
| LIVE-PG `transaction-pin-delivery.live.test.ts` (mock providers) | 5 / 5 pass |
| Backend type-check | 0 errors |
| App / root type-check | 149 errors = pre-existing baseline; none in `src/`, `App.tsx` or any file added by this phase |
| Metro JS bundle for Android (previous pass; the new screen and host change are type-checked, the bundle was not re-exported) | succeeded |
| Chiuba-dev | read-only catalog checks and rolled-back behaviour checks only; tests never run against it (deny-listed) |
| Not run | the other LIVE files (they need the hosted project or other fixtures and are barred from Chiuba-dev); any device test; any native build |

Meaningfulness checks: (1) the payment-hash check was removed from the database function and 11 tests failed (earlier pass); (2) before the atomic reserve, the lockout race test failed (10 of 25 attempts judged); after it, it passes. Disposable-database hygiene: stale retry timestamps on 22k old failed deliveries in the LOCAL copy were cleared so the notification queue test does not drain a backlog (local copy only).

**Final local re-run before closure (2026-11-09):** the four LIVE-PG files together 74 / 74 passed; the six isolated files most affected (policy, units, Login PIN routes, onboarding, boot-config, device replacement) 156 / 156 passed; backend type-check 0 errors; root type-check 149 errors = baseline, none in files touched by this phase. The last full isolated run (176 files, 2,900 tests, 0 failures) preceded only these additions: one live test and documentation.

## 11. Outstanding items, risks and the closure decision

**Outstanding (none hidden):**

1. **Physical-device verification: not performed** (iPhone and Android): everything in `docs/CHiUBA_REAL_DEVICE_TESTING.md` section 7D, rows 142-171. **Importance: high for the biometric path and the UI journeys; the backend rule that protects money does not depend on any of it** (a phone that never signs simply uses the Transaction PIN).
2. **Native development-build compilation: not performed.** `expo-secure-enclave` 0.2.0 has been read against SDK 58 and bundles, but has never been compiled. Needs founder approval to upload source to EAS (or a machine with JDK + Android SDK / Xcode). **Importance: high; if it fails to compile the build breaks, and the fix is to vendor and correct the module.**
3. Concurrency of `consume_transaction_authorisation` and `attempt_guard_reserve` was run only on the local PostgreSQL, not on Chiuba-dev (behaviour was checked there sequentially, inside rolled-back batches). **Importance: low** (same SQL, MD5-identical, row-locked / advisory-locked).
4. Notification delivery to a real phone and the real providers: not run (no real notification was sent); the engine, queue and dispatcher were run with mocked providers. The providers object has no SMS sender at all, so SR-25..28 reach push / email / WhatsApp per the existing engine rules only.
5. The scheduling screen has never run on a device.
6. **Known design properties to be aware of (not defects):** (a) while a Login PIN is checked in a session the server stores keyed fingerprints of its 4-digit portions on that session's proof row (30 minutes, deleted at Transaction PIN creation); they are useless without the server pepper, but a database-plus-pepper compromise during that window would reveal 4 to 6 digits of that session's Login PIN, so the pepper must stay out of the database as already required; (b) a request refused after its approval was consumed (validation error, insufficient funds) needs a fresh approval; (c) sessions that were already signed in at deployment have no stored portions, so that customer's first Transaction PIN creation triggers ONE normal Login PIN check first.
7. The unadopted GS-51 proposal was re-based to the 154-event registry; adopting it later also needs the template count (135) moved to 136.
8. Stage 1 blockers D-S1-01, D-S1-02, D-S1-08 remain OPEN (unrelated; untouched).
9. Production: migrations are applied to Chiuba-dev only. Production reconciliation (R-045) must precede deploying them there.

**Verification kinds, stated plainly:** *implemented* = code exists; *statically reviewed only* = the native module's Swift/Kotlin source against SDK 58's expo-modules-core, the app screens (type-checked and JS-bundled, never rendered by a person), and the route-wiring tests that read source; *tested locally* = isolated tests with fakes and the type checkers; *verified against PostgreSQL* = the LIVE-PG files (a disposable local PostgreSQL 17 with migrations through 20261109140000) and read-only catalog checks plus rolled-back behaviour checks on Chiuba-dev; *not compiled* = every native binary; *not tested on physical devices* = all of section 7D; *dependent on production infrastructure* = production migrations (R-045 first), production secrets (PIN pepper), real providers, hosted backup (D-S1-01).

**Closure standard:** no critical backend security gap remains open (the lockout race and the Login-PIN-portion gap found in this pass are fixed, tested on a real PostgreSQL and applied to Chiuba-dev). The two open conditions (items 1 and 2) are external-build and physical-device verification and are tracked separately in the physical testing document. Therefore: **CONDITIONALLY CLOSED**, not CLOSED.

## 12. Status lists (final)

* **Completed:** Login PIN 6-digit + safe 4→6 upgrade; separate Transaction PIN (storage, hashing domain, versioning, lockout, create/change/reset); first-creation flow with no Login PIN prompt; per-payment authorisation on all six protected purposes; biometric registration/challenge/signature verification/revocation (server side); scheduled-airtime evidence and fail-closed execution plus a minimum customer screen; notifications SR-25..28; recovery kind for a forgotten Transaction PIN; production boot gate.
* **Corrected in this pass:** first creation no longer asks for the Login PIN (policy amendment); Transaction PIN vs Login PIN comparison now covers every contiguous 4-digit portion and the reverse direction; lockout race (atomic reserve); `events` enum gap (SR-24 and SR-25..28, earlier pass); app.json / package.json build side effects.
* **Tested (automated):** all items in section 10.
* **Development database (Chiuba-dev) verified:** migrations 20261109100000, 110000, 120000, 130000, 140000: applied, history recorded, catalog and function bodies compared; rolled-back behaviour checks.
* **Native build verified:** nothing.
* **Physical-device verified:** nothing.
* **Deferred:** device and native-build verification (7D); Login PIN 4-digit retirement (needs its own approved plan, section 8); a hosted-database run of the concurrency tests.
* **Blocked:** native compilation on this computer (no JDK / Android SDK / Xcode; iOS impossible on Windows).
* **Requires separate founder approval:** starting an EAS build (uploads source, uses the Expo account); applying any of these migrations to production (after R-045); Phase B / C of the 4→6 upgrade deadline; adopting the GS-51 proposal.
