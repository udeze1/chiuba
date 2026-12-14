# Account PIN (server-side) and verified phone-number change

Status: implemented on branch `expo-sdk-57-upgrade`, **Chiuba-dev only, uncommitted**. Nothing here has run on a physical phone, against real SMS, or against production. See the evidence table in `ONBOARDING_STAGE_LEDGER.md`.

## 1. What a customer experiences

| Situation | What happens |
|---|---|
| Existing phone | Opens the app, types the PIN. The phone checks its own copy (fast, works offline) and then proves the PIN to the server for this sign-in. |
| New phone | Phone number, SMS code, then the **existing** PIN. Nobody is asked to invent a different PIN because they changed phone. |
| PIN changed on one phone | The new PIN is the account PIN everywhere. Other phones/sessions are cut off from money until they enter the new PIN. |
| Forgot PIN | Phone code, then choose a new PIN. Works even while the account is locked (this is the automatic, secure recovery; there is no manual unlock by staff). |
| Too many wrong PINs | 5 wrong in 15 minutes, or 15 in 24 hours, pauses PIN attempts for that account (all phones and sessions share one counter; a new SMS code does not reset it). The customer is notified (SR-24). |
| Change phone number | Code to the current number, account PIN, code to the new number, then one atomic change. The old number is alerted. 24-hour cooldown before another change; for 24 hours the existing new-device limit on outgoing transfers applies. If the old number is lost there is **no bypass**: that needs the (not yet designed) identity-recovery process. |

## 2. How the server checks a PIN

`verifier = scrypt( HMAC-SHA256(pepper, PIN), random 16-byte salt, N=2^16, r=8, p=1 )`, stored as `scrypt$N$r$p$salt$hash` in `account_pins`. The PIN is sent over TLS, is never stored, logged or echoed. Comparison is constant-time. An unenrolled account costs the same time as a real check.

Money routes (`wallet` deposit/transfer/withdraw, `utilities` airtime/data/bill, `groups` contribute and Emergency-Fund repay) are chained `session -> bound device -> requirePinVerified -> device signature`. `requirePinVerified` **fails closed**: no pepper = 503, no server PIN = 403 `PIN_ENROLMENT_REQUIRED`, PIN not proven for this exact session/device/PIN-version = 403 `PIN_VERIFICATION_REQUIRED`. There is no pass-through.

A proof lives in `auth_session_proofs`, keyed by the Supabase session id inside the access token. It is valid only while (a) the user matches, (b) the account's `pin_version` is unchanged, (c) the bound device is the same one. A PIN change/reset also clears every other session's proof explicitly.

## 3. Pepper: where it lives, how to rotate, how to recover

* The pepper is `PIN_PEPPER_V<n>` (32+ random bytes: 64 hex chars or base64) plus `PIN_PEPPER_CURRENT=<n>`. Production: **the backend secret manager only**. Never in the database, the repository, the app or logs. The production boot gate refuses to start without a usable pepper.
* Generate: `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`.
* **Rotate:** add `PIN_PEPPER_V2`, set `PIN_PEPPER_CURRENT=2`, deploy. New hashes use V2; each account is silently re-hashed the next time its correct PIN is entered (old versions keep verifying meanwhile). Keep V1 until active customers have signed in once or you accept that the rest will use PIN reset; then remove it.
* **Recovery if a pepper is lost or removed too early:** the affected PINs can no longer be verified (fail closed). Customers use *Forgot PIN* (phone code), which writes a fresh verifier under the current pepper. No data is lost; nobody gets in without a code. Back the pepper up in the secret manager's versioned store.
* **If a pepper leaks** (without the database): add a new version and rotate; the old one only matters together with a database copy.
* Cost: `PIN_SCRYPT_LOG2N` (14-18, default 16). Benchmarks so far are from the development PC only (see ledger); tune on production hardware to roughly 0.3-0.5 s per check.

Residual risk, stated plainly: if an attacker obtains **both** the database and the pepper, a 4-digit PIN can be recovered instantly (10,000 possibilities). The real protection is the *online* limit (OTP-proven, device-bound session + shared lockout) and keeping the pepper out of the database. An attacker who controls the customer's SIM can also use *Forgot PIN* (OTP only); mitigated by the alert to the owner (`pin_changed`), the device-binding restrictions and the 24-hour new-device outflow limit, not eliminated.

## 4. Legacy PINs (controlled migration)

Existing accounts have a PIN that so far lived only on their phone. Nothing is silently replaced:

1. On the trusted phone (bound device, device signature, `profile.pin_set = true`), after the **local** copy accepts the typed PIN, the app calls `POST /auth/pin/enroll`. The server stores a verifier only if none exists; it never overwrites.
2. On a new phone for such an account (no server PIN, no local PIN): the only path is *Forgot PIN* (fresh phone code, then a new PIN). The server never accepts an unverified typed PIN as the account PIN.
3. Until one of those happens, that account cannot move money (403 `PIN_ENROLMENT_REQUIRED`).

## 5. Change of phone number: the guarantee and its gap

Server guarantees (tests: `tests/auth/phone-change.isolated.test.ts`): authenticated session, bound device + signature, PIN proven this session, fresh code to the current number (<= 10 min), neutral answer for a registered number (no code is sent, nothing is revealed), <= 3 requests/hour per customer and per target number, <= 5 code attempts, 10-minute expiry, one atomic database function (`complete_phone_change`, accepts only `confirmed` requests, enforces the cooldown, checks the number is still free, flags the bound device `replacement` so the existing 24-hour external-outflow restriction applies, writes the audit row), alert SMS to the old number, `phone_changed` (SR-23) event.

**Not verified:** delivery of Supabase's `phone_change` code to the **new** number through our Send-SMS hook. The hook now prefers `user.new_phone`, but the real payload shape has not been observed. The real path is therefore disabled (`PHONE_CHANGE_NATIVE_VERIFIED` unset = 503) until it has been tested on a **disposable** Supabase project with an approved test number. Development uses the mock code (`OTP_MOCK_MODE`) only.

## 6. Open items (nothing below is claimed done)

* Physical-device checks (ledger): new phone, PIN change on phone A then use on phone B, forgotten PIN, lockout screen text, change-phone with all four steps, Face ID path when the session is not yet PIN-verified.
* Real-SMS delivery and the Supabase `phone_change` hook payload (disposable project + approval).
* Scrypt cost on production hardware.
* Identity-recovery process for a customer who has lost the old number.
* Production: pepper in the secret manager, `PIN_PEPPER_*` set, migrations `20261108100000` and `20261108110000` applied after the production reconciliation (R-045) is complete.
