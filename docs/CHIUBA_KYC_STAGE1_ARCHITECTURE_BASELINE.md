# KYC Stage 1 — 1. Architecture baseline (2026-11-30; read-only; traced in code and the live catalog; no identity values)

## 1. Project baseline
| Item | Value (inspected 2026-11-30) |
|---|---|
| Authorised target | Chiuba-dev, project `pjvspgmciblnmmulkena`, region eu-west-1, status ACTIVE_HEALTHY, PostgreSQL 17.6 (platform build 17.6.1.084); the linked CLI project ref is the same; no production infrastructure exists or was touched |
| Main tree | `C:\Users\DELL\chiuba`, branch `expo-sdk-57-upgrade`, HEAD `6ad0eba`; 91 modified and 1,088 untracked files (this includes the five KYC audit documents, the OW-69 evidence and the KYC migration pair, all untracked) |
| Integration worktree | `C:\Users\DELL\chiuba-integration`, branch `integration/release-candidate-1`, HEAD `6c575f0`, clean; `backend/src/routes/auth.ts` and `lib/referrals.ts` are byte-identical (ignoring line endings) to the main-tree working copies, so the code traced below is the code in both |
| Hosted migration history | 255 rows, latest `20261201100000`; KYC/identity-related installed versions: consent_records (20260701, 20260702), identity_verification_rls_enable (20260723b), kyc_incomplete_reminder_event_type (20260730r), create_user_onboarding overload fix (20260819), identity_documents (20260821, 20260822), device binding set (20261004120000 to 20261004150000, 20261108120000), liveness_verification_backfill (20261001), account_pin_and_phone_change (20261108100000), **identity_claims (20261108140000)**, login/transaction PIN set (20261109*), staff_identity_pilot (20261122090000), frozen_debit_authority_identity (20261126130000). NOT in history: `20261118100000_kyc_atomic_decision`, `20261118100500_kyc_direct_write_lock` |
| Existing test evidence executed in this stage | 9 KYC-related isolated suites: 189 tests, 0 failures (batch 1: onboarding-routes, onboarding-state, resume-onboarding, liveness-attempt = 86; batch 2: liveness-upload, lost-number, admin-recovery-review, financial-identity-record, api-role-write-privileges = 103). Isolated = fakes, no database, no provider. Saved in `evidence/money_movement_closure/kyc_stage1/`. |
| Not executed | the OW-69 disposable suite (45/45) was not re-run: it needs a local PostgreSQL and a template database (`opfund_verify_w`) that this stage does not start (see the migration inventory) |

## 2. Actual onboarding sequence (traced)
| # | Step | Code / database | Status in reality |
|---|---|---|---|
| 1 | Phone OTP | `POST /auth/request-otp`, `/verify-otp`; Supabase Auth user (no users/profiles row yet) | mandatory; **mocked** in development (code 000000, triple gated); real SMS provider not connected |
| 2 | BVN or NIN submission | `VerifyIdentityScreen` (tab BVN or NIN; 11 digits client-side) to `POST /auth/verify-identity` | mandatory; either one (founder-confirmed) |
| 3 | Provider verification | `getKYCProvider()` to the VFD adapter | **mock** returns success and "MOCK VERIFIED USER"; live branch throws "not yet configured" |
| 4 | Uniqueness claim | `sha256(value)` (unkeyed) then RPC `claim_identity` (SECURITY DEFINER, service_role) | mandatory; installed; the only route that claims identifiers |
| 5 | Consent | `recordConsents` then `consent_records`; client sends policy version "1.0.0" | mandatory, before any account row |
| 6 | Account creation | `provisionChiubaAccount` (payment-provider virtual account, mock) then `create_user_onboarding` (users, profiles, accounts, kyc_profiles tier 0 `not_started`, identity_verification `pending`, authentication) in one transaction | mandatory; skipped when resuming a partial attempt |
| 7 | Verification record | `identity_verification` upsert (checked), `bvn_checks`/`nin_checks` insert and `profiles.bvn_hash/nin_hash` update (unchecked) | |
| 8 | Sanctions screening | `runSanctionsScreening` on the provider name; `getSanctionsProvider()` returns the **mock** | mandatory step; mock outcome |
| 9 | Tier assignment | if cleared and tier < 1: `kyc_profiles` upsert and `profiles` update in `Promise.all` (tier 1, `tier1_verified`), unchecked; if held: status `sanctions_review`, tier untouched | conditional; non-atomic (FI-013) |
| 10 | Events and reward | `kyc_submitted`; `identity_verification_completed` (no dedupe key); `creditReferralRewardIfEligible("kyc_verified")` (no-op today: the active policy trigger is `first_contribution`); `account_created`; audit `kyc_verified` | |
| 11 | Selfie and liveness | `POST /auth/verify-liveness` (after identity verified; JPEG validation; per-user limiter); adapter returns liveness and match scores | mandatory before PIN; **mock**; only `liveness_score` stored, match score discarded |
| 12 | Login PIN | `POST /auth/set-pin` requires identity and selfie verified (server-enforced order) | mandatory |
| 13 | Device binding | `GET /auth/device/challenge`, `POST /auth/device/bind` (P-256 proof) | mandatory for money routes; tested |
| 14 | Transaction PIN | `POST /auth/tx-pin/create` at first payment (device-signed) | mandatory for payments |
| 15 | Financial permission | `enforceRules`: risk state, **liveness gate** (`selfie_verified`), CBN tier limits (`CBN_LIMITS`), balance cap, other rules; tier 0 is treated as Tier 1 | enforced on money routes; does not require verified BVN/NIN itself |
Mandatory: 1-6, 11, 12 (plus 13-14 for payments). Conditional: sanctions hold branch, resume path, document upload (optional), manual admin approval for Tier 2/3. Mocked: OTP (dev), VFD KYC, VFD liveness, sanctions, virtual account. Not implemented: real provider calls, selfie match use, expiry/refresh, manual-review states other than sanctions, KYC attempt records, access logging, keyed hashing, retention.

## 3. Components traced
**Routes:** `/auth/verify-identity`, `/auth/verify-liveness`, `/auth/set-pin`, `/auth/onboarding-status`, `/auth/me`, `PATCH /auth/profile`, `/auth/identity-document-upload-url`, `/auth/identity-documents`, `DELETE /auth/account`; admin `GET /admin/kyc/pending`, `POST /admin/kyc/:id/approve|reject`, `GET /admin/kyc/:id/documents`, `PATCH /admin/kyc/documents/:id/review`; `adminRecovery.ts` `GET /identity-conflicts`, `GET /identity-conflicts/:id`, `POST /identity-conflicts/:id/resolve`.
**Libraries:** `lib/kyc/*`, `identityClaims.ts`, `sanctionsScreening.ts`, `sanctions/*`, `compliance.ts`, `kycReminder.ts`, `selfieImage.ts`, `financialIdentityRecord.ts`, `rules.ts`, `environmentIsolation.ts`, `referrals.ts`, `events.ts`.
**Tables:** profiles, kyc_profiles, kyc_actions, identity_verification, bvn_checks, nin_checks, identity_claims, identity_conflict_cases, identity_documents, consent_records, sanctions_checks, aml_cases, verification_attempts (unused), identity_audit_logs (unused), referrals, referral_reward_policies, financial_identity_*.
**Functions:** `claim_identity`, `create_user_onboarding`, `delete_user_account`, `financial_integrity_report` (F17 divergence monitor); ABSENT: `apply_kyc_decision`, `sync_profile`.
**Triggers:** `trg_profile_test_origin` only (nothing guards verified facts).
**Scheduled (scheduler not running on Chiuba-dev):** `sanctions_rescreening`, `kyc_incomplete_reminders`.
**Events:** kyc_submitted, identity_verification_completed, kyc_approved, kyc_rejected, identity_documents_uploaded, kyc_incomplete_reminder, account_created. (`kyc_verified` is an audit action, not an event type.)

## 4. Confirmed external and business constraints (founder context, taken as fixed)
BVN OR NIN accepted (both not mandatory); ₦230 per customer for the full onboarding package; VFD says its sandbox is unstable and advised completing internal readiness before requesting production API access; VFD intends real-time testing against its production API; a failed verification must be escalated and communicated to VFD and never approved silently; production API access and real provider verification are not available. The earlier audit's "BVN-or-NIN versus VFD's ₦100 BVN+NIN fee" doubt (KYC-15) is therefore SUPERSEDED for the product rule and price; the provider contract (API shape, scores, timeouts, signatures) is still unknown.

## 5. What can be prepared internally before production API access
Atomic KYC writes and the four-site route change (plan K1-K11); protection of the verified name and facts; keyed hashing design and secret custody; per-attempt records and a status model (pending, failed, review, expired); an escalation record for failed verifications to hand to VFD; cost and abuse caps; consent and biometric-consent records; retention schedule and deletion matrix; operating routine; a provider-adapter contract test harness against recorded sample payloads; thresholds configuration (fail-closed when unset); tier and gating policy; tests on disposable databases. What genuinely needs VFD: the real request and response formats, score scales and thresholds, error codes, timeouts and retry rules, signature or authenticity checks, escalation channel and SLA, production testing arrangements, and billing reconciliation.
