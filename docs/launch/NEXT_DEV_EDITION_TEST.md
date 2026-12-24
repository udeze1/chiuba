# Next Dev Edition test: iPhone Test 1 RETEST (first-time registration)

Status: **NOT PERFORMED.** Nothing here is a result. It is the next outstanding item in `ONBOARDING_STAGE_LEDGER.md` (iPhone device tests): test 1 failed once on 2026-11-07 (a phone-number bug, since fixed) and has not been retested.

Order of the Dev Edition programme after it: 2 existing-customer PIN login, 3 trusted device, 4 new device and PIN recovery pending, 5 wrong-PIN lockout, 6-8 BVN/NIN, 9 network interruption, 10 restart and session; then biometrics and PIN fallback, group savings (a contribution right after a device change), transfers and the 24-hour restriction; then the same on Android.

## Setup (PC)
1. From `C:\Users\DELL\chiuba`: `node scripts/dev-edition.js backend` (Developer Edition: `OTP_MOCK_MODE=true`, `VFD_MOCK_MODE=true`, `SMS_MOCK_MODE=true`). Check `/health` answers on the PC address the iPhone can reach (it changes between home Wi-Fi and the iPhone hotspot).
2. In a second terminal: `node scripts/dev-edition.js app`; open it in Expo Go on the iPhone. The Developer Edition banner must show.
3. The backend must have `PIN_PEPPER_V1` and `PIN_PEPPER_CURRENT` (already in the untracked `backend/.env`); without them every PIN step answers "unavailable".

## Test data (important since 2026-11-08)
* A **fresh Nigerian mobile number never used before**, e.g. `0803` plus 7 new digits. The code is `000000`.
* A **fresh 11-digit BVN you have never typed in this project**. The mock accepts any 11 digits, but one BVN may now belong to only ONE account: reusing one shows "We need to check your details with our team", by design. Write the number down.
* A 4-digit PIN of your choice.

## Steps and what must be observed
1. Welcome, then Get Started. Across attempts type the number as `08031234567`, `+2348031234567` and `2348031234567`. PASS needs: the code screen appears, `000000` is accepted, no "invalid number" error, and the same canonical `+234...` number each time.
2. BVN: enter the fresh BVN. PASS needs: it moves to the selfie step. Force-close and reopen: it must reopen at the selfie step (not the start, not inside the app).
3. Selfie: take the photo. PASS needs: no "request too large" error and it moves to PIN creation. Force-close here; reopening must go to PIN creation.
4. Create the PIN (enter twice). PASS needs: you land on Home. Note anything that asked for a second PIN.
5. Note the time per step and any confusing wording.

## Record (copy into the ledger row 1)
Result (PASS / FAIL / BLOCKED), date, device and iOS version, exact text of any error, and the backend log lines for that minute. Do not mark PASS unless every "PASS needs" line was observed.

## Then test 4 (new device) with the new recovery rule
On a second phone or after a reinstall, sign in with the same number and `000000`. Enter the PIN screen: the existing PIN must work. Then choose **Forgot PIN**: the expected result is "We're checking it's you" and NO PIN change (the old PIN still works). Approve the case through `/admin/review/recovery-cases` with two different admin accounts as described in `RECOVERY_AND_IDENTITY_IMPLEMENTATION.md`; the customer then resets the PIN once with a fresh code.
