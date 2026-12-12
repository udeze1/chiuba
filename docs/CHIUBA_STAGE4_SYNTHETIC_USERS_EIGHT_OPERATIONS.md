# Synthetic ZZ_TEST_ accounts — the eight exact hosted operations (Option 1). PREPARED, NOT EXECUTED (2026-11-30)

Founder decision applied: Option 1. `test_origin_policy` stays default-deny; it is not opened, read through a write path, or modified. Accounts carry `is_test_origin=false` and are identified by the `ZZ_TEST_` name prefix only (the prefix already excluded by the metric functions and by reconciliation).

## Fixed inputs
| Item | Value |
|---|---|
| Target | Chiuba-dev only, through the integration backend on 127.0.0.1:3100 (launcher `run_integration_backend.js`), scheduler off, all providers mock |
| Phone numbers | +2348031000001 (LEADER), +2348031000002 (MEMBER_A), +2348031000003 (MEMBER_B). Checked 2026-11-30, read-only: 0 matches in `auth.users` (phone and `@chiuba.local` email), 0 in `profiles`, 0 existing `ZZ_TEST_STAGE4` names. Accepted by `parseNigerianMobile`. The OTP provider is mock, so no SMS is sent to anyone. |
| Names | ZZ_TEST_STAGE4_LEADER, ZZ_TEST_STAGE4_MEMBER_A, ZZ_TEST_STAGE4_MEMBER_B |
| Identity numbers (BVN, mock provider) | 11 digits each, obviously synthetic: 22000000001 / 22000000002 / 22000000003. Stored only as one-way hashes. The route reports a duplicate if one already exists; I would then pick the next number and tell you. |
| Selfie | one tiny generated JPEG (no face, no real image) created by me in the scratchpad |
| PINs | login PIN and transaction PIN chosen by me per account, not weak, transaction PIN different from login PIN; held in a scratchpad file only, never printed, deleted at the end |
| Device | a generated key pair per account in the scratchpad (for device binding), deleted at the end |

## The eight operations
| # | Operation | Route | Exact effect on Chiuba-dev | Expected result |
|---|---|---|---|---|
| 1 | Pre-flight, read-only: re-check numbers/names unused, capture baseline counts (auth.users 9,790; profiles 9,688; accounts 11,506; ledger 19,063; transactions 16,235; liquidity events 1,313; migration history 254) | none | no write | all zeros as above |
| 2 | Register by mock OTP, 3 times | POST /auth/request-otp then /auth/verify-otp (code 000000) | +1 `auth.users` row per account (3 total) with phone, synthetic `234...@chiuba.local` email, random password, both confirmed; audit/event rows | 3 sessions returned; auth.users 9,793; profiles still 9,688 |
| 3 | Mock identity verification, BVN, 3 times | POST /auth/verify-identity | `create_user_onboarding` inserts per account: `users`, `profiles`, `accounts` (user_main wallet, balance 0), `kyc_profiles`, `identity_verification`, `authentication` (+1 each); screening sets KYC tier 1 / `tier1_verified`; one mock virtual-account number via the mock payment provider; consent rows; events and audit rows | profiles 9,691; accounts 11,509 (or +virtual account row if separate); balances 0; tier 1; `provider_reference` like VFD-BVN-MOCK-... |
| 4 | Mock liveness, 3 times | POST /auth/verify-liveness | liveness record and flag per account; image not stored or logged | selfie_verified true |
| 5 | Login PIN, 3 times | POST /auth/set-pin | peppered PIN hash record (`pin_version` 1), `profiles.pin_set` and `onboarding_completed` true | success; PIN never logged |
| 6 | Transaction PIN, 3 times | POST /auth/tx-pin/create | transaction-PIN record, `transaction_pin_created` audit and event | success; weak/same-as-login refused (tested once with a refusal, no write) |
| 7 | Device binding, 3 times | GET /auth/device/challenge, POST /auth/device/bind | one device record per account | bound device listed for each |
| 8 | Read-only verification and evidence capture (replaces the policy operation of Option 2, which is dropped) | none | no write | the safety checks below; report before any money journey |
Not performed in this set: no deposit, no transfer, no group, no ledger entry, no treasury event, no policy change, no admin account, no upload, no provider call. Row counts above are the expected ones; the executed run will capture exact before/after counts for every table and report any difference.

## Safety checks run at operation 8 and reported
1. **No real funds:** the three accounts have balance 0 and no ledger entry; all 9,688 existing profiles and 138,005,199 naira of existing user balances unchanged (full before/after compare).
2. **Synthetic KYC, development only:** `provider_reference` contains MOCK, BVN numbers are the synthetic values above, no document upload, selfie is the generated image.
3. **PINs and OTP never in logs:** I search the backend log, evidence folder and report for each PIN value and for the OTP request bodies before reporting; the scratchpad file is deleted.
4. **Mock OTP unreachable off-machine:** only through the localhost launcher; `netstat` must show the listener on 127.0.0.1:3100 only; a request to the machine's LAN address must be refused; no tunnel process.
5. **Auditable:** every write attributable to the three new user ids in `audit_logs` and `events`; no write attributable to any existing user.
6. **Policy untouched:** `test_origin_policy.allow_test_origin` remains false and `changed_at` unchanged.

## Stop conditions
Any write to an existing user, any non-loopback listener, a PIN or OTP in a log, a provider call, or a different row count than expected without explanation: stop and report.

## Proposed founder approval wording
"I approve executing the eight operations in docs/CHIUBA_STAGE4_SYNTHETIC_USERS_EIGHT_OPERATIONS.md on Chiuba-dev (pjvspgmciblnmmulkena) through the localhost integration backend with mock providers, for the three accounts ZZ_TEST_STAGE4_LEADER / _MEMBER_A / _MEMBER_B with the phone numbers, identity numbers and safeguards stated there. Option 1: test_origin_policy is not opened or changed. No money journey, deposit, group or admin account is part of this approval."
