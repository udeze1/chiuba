# Authentication closure: liveness architecture, account-recovery proposal, new-device restrictions

Branch `expo-sdk-57-upgrade`, Chiuba-dev only, uncommitted. **Sections 1 and 2 are a design and a proposal. Nothing in them is active and no recovery behaviour has been changed.** Section 3 is implemented (founder-approved policy).

## 1. Liveness and image match: architecture prepared, live activation disabled

### What exists (verified in code)
* `lib/kyc/vfdProvider.ts verifyLiveness()` is **mock-only**; live mode throws "not yet configured". `lib/kyc/types.ts` already models one call returning `livenessScore` and `matchScore` but says the shape is a guess.
* `POST /auth/verify-liveness` stores only an **account-level flag** (`identity_verification.selfie_verified`, `liveness_score`, `provider_reference`). It is not tied to a session, device or purpose, the match score is discarded, and nothing re-asks on a new device.
* `enforceRules()` Rule 0.5 requires `selfie_verified` for money actions; it is a one-time onboarding fact, not a per-event check.

### What is NOT known (must come from VFD documentation, not guessed)
Endpoint(s) and auth; one call or two (liveness, image match); request format (image, video, SDK token); response fields and score scales; whether the match runs against the BVN/NIN photo VFD holds or one we send; session/transaction ids and timeouts; webhook or synchronous; sandbox behaviour; error codes; retention of the image on their side; per-call cost (₦90 liveness, ₦40 image match, from VFD's price message of 2026-09-24).

### What is prepared now
`lib/kyc/livenessAttempt.ts` (pure, **not wired**, 13 tests in `tests/auth/liveness-attempt.isolated.test.ts`) fixes what a result must prove before anything may rely on it: it counts only for the exact **account, session, device and purpose**; it **expires** (10 min); it can be **used once** (replay); a **mock result never satisfies production**; the provider's own verdict must be a pass **verified server-side**; thresholds come from operator configuration (`LIVENESS_MIN_SCORE`, `IMAGE_MATCH_MIN_SCORE`) and **missing configuration means nothing passes**; if image match is required and unavailable, it fails. The selfie image itself is never stored; only provider reference, scores, outcome and timestamps.

### Integration design (to build once the API is confirmed)
1. `liveness_attempts` table (service-role only, RLS on): one row per attempt with the fields of `LivenessAttempt`, created by the server when the customer starts the step (server clock, server-known session/device).
2. Provider call happens on the server; the response is validated against the confirmed schema; failure, timeout or "cannot match" ends the attempt as failed. Nothing is inferred.
3. A sensitive step (replacement-device binding, PIN recovery) calls `evaluateLivenessAttempt()` and marks the attempt consumed in the same transaction as the step.
4. Activation switch `LIVENESS_STEP_UP_ENABLED` (default off, listed in the launch trigger register), refused at production boot unless provider mode is live and thresholds are set.
5. Audit: attempt id, purpose, outcome, scores, provider reference; no image, no raw provider payload.

Failure handling: provider down/timeout => the sensitive step is **refused** and routed to staff-reviewed recovery (section 2), never skipped.

## 2. Forgotten-PIN recovery and new-device takeover (PROPOSAL: needs approval)

### The vulnerability (confirmed by reading the code, not exploited)
`POST /auth/verify-otp` with a device proof binds the caller's phone as a **replacement** device ("the code is the new-device verification", the old phone is signed out). `POST /auth/pin/reset` then needs only an OTP accepted within 10 minutes on the same session. So **whoever receives the SMS can bind a new phone, reset the PIN and operate the account**. Today's brakes: the 24-hour cap on external payments (and, from this change, on Chiuba-to-Chiuba transfers), manual-review holds, tier limits, and alerts that go through the same compromised phone number.

### Independent notification channels today
None that is trustworthy: SMS goes to the (possibly swapped) number; the push token of the replaced device is released; customer emails are synthetic `@chiuba.local` addresses and are **not** a contact channel. This must be fixed by a verified real email (or another channel) collected and verified at onboarding or in settings; until then no alert can be called independent.

### Proposed rules (smallest set)
1. **A device created by an OTP in the current session may not reset the PIN in that same session.** Reset is allowed only from an established bound device (bound before this sign-in), with a fresh OTP, as today. This keeps "forgot PIN on my own phone" working.
2. **Forgotten PIN on a new or replaced device** (or when the account has no established device): the customer enters the phone number, OTP, and starts **recovery**. State: `recovery_pending`. Nothing is granted: no PIN set, no money movement (the 24-hour restrictions also apply afterwards).
3. **Recovery completes in one of two ways:**
   a. *Automated* (only when section 1 is live): liveness + image match against the account's verified BVN/NIN photo, evaluated by `evaluateLivenessAttempt(..., requireImageMatch: true)`.
   b. *Staff-reviewed* (the only way before section 1 is live): a case opens for operations; a reviewer with a new permission `review_account_recovery` checks the customer against the verified BVN/NIN record (name, date of birth, selfie compared to the BVN/NIN photo through the existing KYC tooling), may call the customer on a number already on file **from before the request**, records the decision and reason; two-person approval for high balances. Approval allows the customer to set a new PIN once, within 24 hours, with a fresh OTP, on the device that requested it.
4. After any recovery: new PIN version, all other sessions cut off, the replaced device keeps the 24-hour restrictions, an alert goes to every verified independent channel that exists, and the case is retained in the audit log.
5. **Lost old number:** same route; the phone-change flow is not available (it requires the old number). Recovery case type `lost_number`, staff-reviewed, ends in a phone change performed by staff-assisted flow with the same two-person rule.
6. If the customer cannot complete verification, the account stays as it was: no bypass, no OTP-only reset from a device the OTP itself created.

### What needs founder approval before any of this is built
The journey (rules 1-6); whether rule 1 may use "established device" = bound before this sign-in, or older than N days; staff permission and review SLA; who may approve; collecting a verified real email; and the interim stance for customers who cannot reach staff.

## 3. New-device financial restrictions (IMPLEMENTED, founder-approved policy)

For the first 24 hours after a **replacement** device is bound:

| Operation | Route | Rule | DB enforcement |
|---|---|---|---|
| External transfer / withdrawal | `POST /wallet/withdraw` | counted against the 20,000 NGN cumulative cap | trigger `transactions_new_device_outflow_cap` -> `enforce_new_device_outflow_cap()` |
| Airtime, data, bills (incl. scheduled airtime when it runs) | `POST /utilities/airtime\|data\|bill`, `lib/scheduledPayments.ts` | same cap | same trigger |
| Chiuba-to-Chiuba transfer | `POST /wallet/transfer` | **now counted against the same cap** (migration `20261108120000`) | same trigger, now includes `'transfer'` |
| Group contribution | `POST /groups/contribute` | **not restricted** | trigger does not name `contribution` |

Interpretation to confirm: "restricted" is implemented as the **same 20,000 NGN cumulative cap, shared** between external payments and transfers (not a total block). If a total block on internal transfers was intended, it is a one-line change in the trigger and rule list.

Group payouts, deposits, Emergency Fund repayment and every group rule are unchanged. Money functions cannot be called by API roles (`anon`, `authenticated`): verified on Chiuba-dev, so there is no direct-RPC route around the backend check or the trigger.

## 4. Biometrics: findings (no behaviour changed)

* Biometrics only unlock the app locally; they never create the server's PIN proof. A session whose PIN has not been proven (new sign-in, PIN changed elsewhere, device changed) goes to the PIN screen after a successful biometric prompt; otherwise the customer goes straight in. Money routes enforce the server proof regardless.
* **Default enabled when unset** (`isBiometricLoginEnabled`: only the string "false" disables). Appropriate security-wise (it protects only a locally stored session on a trusted device), but it differs from "for customers who enable them". Smallest improvement for approval: show a one-time opt-in after the first PIN-verified sign-in, default off until accepted.
* **The toggle needs no authentication.** Turning it OFF is harmless; turning it ON should need the PIN (or a fresh biometric). Smallest improvement for approval: require that when enabling.
* The toggle lives in ordinary SecureStore (not device-only); it is a preference, harmless if restored elsewhere because the session and PIN copy are device-only.
* **Existing session policy:** the server's PIN proof lives as long as the Supabase session, the bound device and the PIN version stay the same. Local `supabase/config.toml` has `jwt_expiry = 3600` with refresh-token rotation and **no** session time-box or inactivity timeout (both commented out); the hosted project's auth settings were not verified. No periodic PIN re-verification exists. Recommendation for approval (not implemented, no interval invented here): a maximum age on the PIN proof for money movement chosen by the founder, plus re-verification after any security event (PIN change, device change, recovery).
* Not verified on a physical iPhone or Android phone.

## 2A. Implementation status
The recovery journey in section 2 (rules 1-6) and the BVN/NIN rule were implemented on 2026-11-08 on Chiuba-dev. What exists, what does not, the staff review procedure and the evidence are in `RECOVERY_AND_IDENTITY_IMPLEMENTATION.md`. Section 2 above is kept as the original proposal.
