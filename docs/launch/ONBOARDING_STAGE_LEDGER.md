# Onboarding Stage Completion Ledger

Branch `expo-sdk-57-upgrade`. Chiuba-dev only; production does not exist and was not touched. Statuses: Not started / Investigating / In progress / Implemented / Tested / Verified / Blocked / Deferred. **Nothing is marked complete because code exists**: "Verified" means a named test or a live check on Chiuba-dev, listed beside it. Last updated 2026-11-07.

| Item | Status | Evidence | Open |
|---|---|---|---|
| F1 Device-proof contract | **Tested** (isolated, route level) | `tests/auth/onboarding-routes.isolated.test.ts` runs the real auth router with the real client signer; mutation check (route context changed to local form) made 2 tests fail | not run on a real phone; live suite `otp-device-e2e` updated to sign the canonical form but cannot run on Chiuba-dev (guard) |
| F2 Canonical E.164 identity | **Verified on Chiuba-dev** (data + constraints), Tested (routes) | migration `20261107100000` applied: 60 legacy values converted (30 users + 30 profiles, each logged in `phone_canonicalization_log`), 0 collisions, CHECK + existing UNIQUE rejected local/bare/duplicate spellings in a rolled-back probe; `/auth/register` removed (route test: 404, nothing created) | BVN/NIN uniqueness untouched (separate decision); airtime recipient normaliser (`lib/phoneNumber.ts`, local form by design) deliberately left alone |
| F3 Lookup consistency | **Tested** | login, change-phone, verify-identity, referrals, admin migration claims, OTP limiter key use `lib/phone.ts`; login refuses an ambiguous match | `change-phone` still sets the new number as confirmed **without an OTP to that number** (see decisions) |
| F4 Shared rate limits | **Verified on Chiuba-dev** | migrations `20261107110000` (+ `20261107120000` peek) applied; 24 parallel PostgreSQL sessions counted exactly once (`localdb/rate-limit-atomic`); live: 2 requests, backend restarted, 3rd allowed, 4th blocked; floating-promise guard clean | multi-instance proven at SQL level, not with two real backend processes; documented lockout trade-off |
| F5 PIN / password protection | **Tested** (partial by design) | per-account escalating lockout on `/auth/login` (5/15 min, 15/24 h), `/set-pin` cannot overwrite, `/change-pin` needs the current PIN; 14 route tests + mutation check | **derived-password weakness NOT fixed: needs a founder decision** (below) |
| F6 Real-mode OTP | **Blocked** | see "F6" below | public HTTPS URL, sender ID, DND route, test number |
| Part 3 journeys | In progress | see journey table (filled at the end of the stage) | real-device journeys |
| Part 4 integrity audits | Not started | | |

## Decisions that need the founder (not taken by engineering)
1. **PIN-derived password (F5).** The server-side password is `chiuba-<phone digits>-<PIN>`, so a leaked password hash database exposes every 4-digit PIN to an offline guess in seconds, whatever lockouts exist. The app never uses that password to sign in (it unlocks with the PIN on the phone), so the clean fix is to stop deriving it: set a random server-generated password and keep the PIN only on the phone. Backward-compatible plan: (1) ship the backend so `/auth/set-pin` and `/auth/change-pin` store a random password and ignore the derived one; (2) re-randomise existing accounts in a controlled migration (support/recovery flow uses the phone OTP, which does not depend on the password); (3) retire `/auth/login`'s password path or restrict it to ops tooling. Alternative: a server-side secret ("pepper") mixed into the stored password, which keeps `/auth/login` working but adds secret management. Needs approval before either is built.
2. **Changing a phone number must prove ownership of the new number** (an OTP to the new number) instead of marking it confirmed on request (`/auth/change-phone`). Not implemented: it is a new flow.
3. **Same BVN/NIN on two accounts** is currently possible (`bvn_hash`/`nin_hash` have no unique index). Product rule needed first (shared or re-verified identities).
4. **Lockout trade-off**: someone who knows a number can delay that account's password sign-in (15 min, then up to 24 h after sustained abuse) and, with many distinct IPs, can exhaust the per-number OTP ceiling for up to an hour. Cannot be removed without authenticating the requester; bounded and visible in the logs.

## Environment facts at this point
Migrations applied to Chiuba-dev in this stage: `20261107100000_canonical_phone_numbers`, `20261107110000_shared_rate_limits`, `20261107120000_rate_limit_peek` (each with a rollback in `supabase/proposed/`). Mock modes unchanged: `VFD_MOCK_MODE=true`, `SMS_MOCK_MODE=true`, `OTP_MOCK_MODE=true` (development only). `ENABLE_DECISION_SNAPSHOTS` and every downstream consumer switch remain OFF.

## F6 Real-mode OTP: what is and is not established (2026-11-07)
| Step | State |
|---|---|
| 1-3 App sends the number, backend validates/canonicalises, per-number limits | **Tested** (route level, mock mode) |
| 4 Supabase generates and manages the code | **Not verified.** Supabase Auth stays the generator/verifier, but the hosted settings (phone provider, SMS signups, OTP expiry, hook) were not read: this machine holds no Management API token. The repo's `supabase/config.toml` has `[auth.sms] enable_signup = false`; if the hosted project is the same, a brand-new number could not be created by `signInWithOtp` in real mode. **Must be checked in the dashboard before any real test.** |
| 5 SMS delivery (Termii) | **Blocked.** Account has 0 sender IDs; DND route activation unverified; no public HTTPS URL for the hook; no controlled test number. Real SMS is still OFF (`SMS_MOCK_MODE=true`). |
| 6-7 Customer enters code, backend verifies | Route level only with the mock code; Supabase `verifyOtp` with `+234...` never exercised end to end |
| 8 Device proof | **Tested** (route level, real client signer) |
| 9-10 Correct account found/created, correct destination | Tested at route level; destination screens need a device |
| Env gate | **Implemented + tested**: `SMS_MOCK_MODE=false` now also demands `SUPABASE_SEND_SMS_HOOK_SECRET` and `SMS_OTP_EXPIRY_MINUTES` (`tests/launch/real-sms-env.isolated.test.ts`) |
| Duplicate requests, retries, rate limits, error handling | Tested (F4 tests); delivery-side duplicates depend on Termii (not exercised) |

## Part 3: customer journeys (what actually proves each)
| # | Journey | Evidence | Needs a real device? |
|---|---|---|---|
| 1 | Brand-new customer registration | route test: new number, no proof needed, one Supabase identity for all spellings | yes (full screens, liveness, PIN) |
| 2 | Existing customer OTP login | route tests with the real client signer, any spelling | yes |
| 3 | Existing customer PIN login | PIN unlock is on the phone (local hash + local lockout) and is NOT covered by any automated test; server password path covered by lockout tests | **yes** |
| 4 | Returning customer, new device | existing `device-binding` live suite (cannot run on Chiuba-dev); route test shows a proof from another key is refused | yes |
| 5 | Returning customer, trusted device | route test (valid proof accepted) | yes |
| 6 | Incorrect OTP | route test: generic 400, no session | - |
| 7 | Expired OTP | **not testable here** (Supabase-managed expiry; mock code never expires) | real mode only |
| 8 | Repeated OTP requests | rate-limit tests (isolated + real PostgreSQL + live restart persistence) | - |
| 9 | Invalid phone | route tests (many shapes, foreign, malformed) | - |
| 10 | Different spellings of one number | route + unit + database CHECK/UNIQUE probe | - |
| 11 | Duplicate registration attempts | `/auth/register` gone (404); verify-otp for any spelling resolves one identity; DB UNIQUE+CHECK | - |
| 12 | Phone-number change | route tests (canonical storage, collision across spellings, invalid) | yes; **ownership of the new number is not proven (decision 2)** |
| 13 | Failed BVN/NIN | **not covered** by an automated test in this stage (verify-identity not exercised with a failing provider) | yes |
| 14 | Successful identity verification | **not covered** in this stage; earlier remediation scripts exist but were not re-run | yes |
| 15 | PIN reset / recovery | no server-side PIN reset route exists: "forgot PIN" is the phone-OTP sign-in again; set-pin/change-pin guards tested | yes |
| 16 | Network interruption during auth | **not tested** (client behaviour) | **yes** |
| 17 | App restart and session restoration | existing live suite `session-restore` cannot run on Chiuba-dev; not re-verified | **yes** |

## Part 4: integrity audit (read-only on Chiuba-dev + test suites)
**Money movement.** No ledger, transaction, wallet or group money code was changed in this stage (files changed since 8817c17: `attemptGuard`, `phone`, `rateLimitStore`, `referrals`, `rateLimiter`, `admin` (phone only), `auth`, plus three app files). The only identity data written was 60 phone values in `users`/`profiles`, each logged. Live read-only checks: 0 customers with more than one main wallet; `trg_prevent_ledger_mutation` enabled on `ledger_entries`; `verify_ledger_chain_integrity` on the busiest account: 180 entries, 0 problems; 19,044 ledger entries / 4,085 accounts / 16,217 transactions present and untouched by any migration of this stage. Two pre-existing observations, unrelated to this stage (both dated before it): 11 closed zero-balance dead-fixture wallets labelled in July 2026 have no `users` row; 1 unverified customer from 2026-08-03 has no wallet. Both are reported, neither changed. Regression suites (isolated): transactions, utilities, groupSavings, rules, obligations, treasury: 874 passed, 6 expected-fail.
**Financial Intelligence.** Evidence tables (trust, behaviour, group behaviour, contributions, ledger, transactions) have no phone column and are keyed by user id, so changing phone spelling cannot detach evidence from a customer (checked in the catalog). No Trust, rules, payout, Emergency Fund, obligation, intelligence or group-economics file changed (`git diff 75d9753..HEAD` shows only the founder-approved first-debit wrapper in `ledger.ts` from the earlier launch pass). All downstream consumer switches and `ENABLE_DECISION_SNAPSHOTS` remain OFF.
**Security / auditability.** 0 public tables carry any API-role privilege (new tables included); both new tables have RLS on; their functions are executable by the backend role only; secrets: none added to the repository (keys exist only in the untracked `.env`); production boot gates unchanged (mock OTP refused in production, dev bypass refused, activation switches need named approval). Audit logs and event payloads were not edited: the phone migration touched only `users`/`profiles`, and every old value is in `phone_canonicalization_log`.

## Final test record (2026-11-07)
Backend typecheck clean; root typecheck back to the 149-error pre-existing baseline, 0 new (an earlier run showed 5 new from a test-only type mismatch, fixed). Isolated suites run single-worker: auth + middleware + launch + security + reliability 313 passed (before the last additions; `tests/auth` 52 passed after them); transactions / utilities / groupSavings / rules / obligations / treasury 874 passed (6 expected-fail); intelligence, reconciliation, decisionSnapshots, financialIdentity, evidence, recovery, guard, support, notification, dashboard, systemIntegration, crossAccount, capital 1,155 passed. Real PostgreSQL: rate-limit function 7 passed (24 parallel sessions). Live suites (`otp-device-e2e`, `mock-otp-gating`, `session-*`) NOT run: the test-target guard denies Chiuba-dev, and it was not bypassed.

## Phase status (2026-11-07, device-testing hand-over)
**Security remediation phase (F1-F6): engineering remediation COMPLETE on Chiuba-dev, with decisions and deployment blockers preserved. The Onboarding Stage as a whole is NOT complete.**

Remaining-task checklist
- [x] F1 device-proof contract (Tested) · [x] F2 canonical identity + migration (Verified on Chiuba-dev) · [x] F3 lookup consistency (Tested) · [x] F4 shared rate limits (Verified on Chiuba-dev) · [x] F5 PIN protections (Tested; derived-password replacement still to build) · [x] F6 real-OTP safeguards (Implemented; hosted configuration outstanding)
- [ ] iPhone device tests 1-10 (below) · [ ] PIN-derived server password replacement (approved in principle; build + migration) · [ ] Phone change with new-number OTP · [ ] BVN/NIN uniqueness rule · [ ] Termii sender ID + DND route · [ ] Public HTTPS URL for the Send-SMS hook · [ ] Controlled OTP test number · [ ] Hosted Supabase Auth settings verification (incl. SMS signups) · [ ] Live suites on a disposable test project
- Lockout trade-off: existing protections retained; residual risk documented (decision 4 above).

## iPhone device tests (Expo Go, Chiuba-dev, mock OTP/KYC, no real customer data)
| # | Test | Result | Evidence / notes |
|---|---|---|---|
| 1 | First-time registration | **FAIL on attempt 1 (2026-11-07), fixed, RETEST PENDING** | Cause: my regex typo `phone.replace(/D/g, "")` in the app's `canonicalPhone()` (commit 9b7f72c) turned `+2348031234567` into `+234+2348031234567`, so `verify-otp` refused the number after a valid code. Evidence: backend log (request-otp 200 then verify-otp 400 in 0.36-0.45 s, the early-rejection timing) and a reproduction of the function. Replaced by the single phone contract below; not yet re-run on the iPhone |
| 2 | Existing customer PIN login | not started | |
| 3 | Trusted device authentication | not started | |
| 4 | New device authentication and device binding | not started | needs a second device or a reinstall (Expo Go has one device key per install) |
| 5 | Incorrect PIN handling and lockouts | not started | |
| 6 | Successful BVN verification | not started | dev mock accepts any 11 digits: proves the flow, not real verification |
| 7 | Successful NIN verification | not started | same caveat |
| 8 | Failed BVN/NIN verification | not started | mock provider never fails a well-formed number: expected BLOCKED except for client-side format errors |
| 9 | Network interruption during onboarding | not started | |
| 10 | App restart and session persistence | not started | |

## Phone-number contract (2026-11-07): one rule, app and backend
**Root causes found.** (1) `canonicalPhone()` regex typo `/D/g` for `/\D/g` (the backslash was lost when the edit was applied through a shell script). (2) The same number was transformed by hand in four app places (sign-up, change-phone, session helpers, login mask) and two of them silently truncated input (`.slice(0, 11)`, `maxLength={11}`), so a pasted `+2348031234567` or `2348031234567` became a different, invalid number. (3) The sign-up screen's loose check (`>= 10 characters`) accepted things the server then refused, with a generic message. (4) My earlier tests sent correctly built numbers straight to the routes, so they never ran the app's own function. (5) A test generator (`080` + 8 random digits) produced unassigned ranges about one run in ten (flaky, fixed).

**Design.** Customers may type `08031234567`, `8031234567`, `2348031234567` or `+2348031234567` (spaces, hyphens, dots, brackets ignored); all resolve to `+2348031234567`. The displayed `+234` is a label, never blindly prepended. Rules (identical in `src/lib/phoneCanonical.ts` for the app and `backend/src/lib/phone.ts` for the server): a leading `+` must be `+234`; `234` followed by 10 digits; `0` followed by 10 digits; or 10 digits; the 10 national digits must start 7, 8 or 9. Anything else is rejected with a reason (empty / characters / foreign country / wrong length / not a mobile range) and is never repaired or cut short. The server then adds the numbering check (libphonenumber-js "max" metadata, mobile type only). `tests/auth/phone-contract.isolated.test.ts` runs both implementations over the same inputs (parity), and a source guard fails the build if a bare-letter regex such as `replace(/D/g, ...)` or a hand-built `+234${...}` appears outside the allowed modules. No database change was needed (stored values were already canonical after migration `20261107100000`); the airtime/data **recipient** normaliser (`phoneNumber.ts`, local form, other people's numbers) is deliberately separate.

**Numbering evidence (checked, not assumed).** libphonenumber-js 1.13.15 is the current release (published 2026-10-08). Its Nigerian mobile ranges: `0701-0709` (with `0702` limited to `07020-07022, 07024-07029`), `0801-0818`, `0819` only `08190/08191`, `0901-0916`; `0700` is a personal-number type, `0800` toll-free. Public tables (Wikipedia, derived from NCC allocations) list 07020 Smile, 07025-07029 (MTN/Multi-Links/Starcomms), 0819 Starcomms, and **do not list 0900 or 0917-0919**; secondary sources conflict on 0917-0919 and one unreliable page claims them. Conclusion: the library agrees with the public tables; 0917-0919 and 0900 are **unassigned or unverified, not "valid numbers wrongly rejected"**, and 0819/0702 are only partly assigned. No rule was changed. Residual limitation: the NCC publishes allocations the library may lag; if a real customer is refused, the remedy is a library update after checking NCC, never a hand-patched range. The refusal message for this case is explicit ("we couldn't recognise that as a Nigerian mobile number") rather than a generic error.

**Proof.** 110 `tests/auth` tests pass (47 in the two phone files incl. parity over a generated corpus; the app-to-backend journey runs the real app functions and the real device-proof signer for six ways of typing a number, as a new customer and as an existing customer with a device proof). Mutation check: reintroducing `/D/g` makes the contract and password-digit tests fail. Live on Chiuba-dev (development mock OTP, no SMS): the four typings of four numbers each answered 200; malformed and unassigned numbers answered 400 with a plain-language reason. Backend typecheck clean; app typecheck at the 149 baseline, 0 new; floating-promise guard clean; 1,027 tests across auth/middleware/launch/security/reliability/utilities/groupSavings pass. **Not yet verified on a real iPhone.**
