# KYC audit — 2. Architecture and data-flow audit (2026-11-30; read-only; integration branch 6c575f0 code + Chiuba-dev catalog)

Confirmed in code and the database, not from documents. Identity values never appear here.

## 1. Lifecycle as actually built
1. **Start:** phone OTP (`POST /auth/request-otp`, `/verify-otp`) creates only an auth identity (no users/profiles row). The customer then reaches `VerifyIdentityScreen`.
2. **Collection:** BVN or NIN (a tab choice; 11 digits; client check only), sent as `{type, value, consents:{policyVersion}}` to `POST /auth/verify-identity`. The client hard-codes `policyVersion "1.0.0"`; there is no separate consent checkbox in the request, consent is recorded when the customer continues.
3. **Provider call:** `getKYCProvider()` always returns the VFD adapter. Mock (default when `VFD_MOCK_MODE` is not "false") returns success and the name "MOCK VERIFIED USER" with no personal data check; live mode throws "VFD KYC live mode not yet configured". Synchronous, no webhook, no timeout set in the adapter, no retry, no per-call audit (payment provider calls are audited as `provider_call`; KYC calls are not).
4. **Uniqueness claim:** the route computes `sha256(value)` (unkeyed) and calls `claim_identity` (SECURITY DEFINER, service_role only): outcomes claimed / already_yours / conflict / error. Conflict returns 409 `IDENTITY_UNDER_REVIEW` (never names the other holder) and opens an `identity_conflict_cases` row for staff.
5. **Consent:** `recordConsents` (consent_records) BEFORE any account row; failure returns 500 (nothing created).
6. **Provisioning:** `provisionChiubaAccount` (VFD virtual account through the payment provider, mock) then `create_user_onboarding` RPC (users, profiles, accounts, kyc_profiles, identity_verification, authentication in one transaction). A resumed partial attempt does not re-provision.
7. **Verification record:** `identity_verification` upsert (error checked), then `bvn_checks`/`nin_checks` insert and `profiles.bvn_hash/nin_hash` update (errors NOT checked).
8. **Event `kyc_submitted`**, then **sanctions screening** on the provider name (provider is a mock, section 5), then, if cleared and tier < 1: `kyc_profiles` upsert and `profiles` update in `Promise.all` (errors NOT checked) setting tier 1 / `tier1_verified`; then event `identity_verification_completed` (no dedupe key) and `creditReferralRewardIfEligible("kyc_verified")`. If not cleared: status `sanctions_review`, tier untouched, same outward behaviour to the customer.
9. **Account events and audit:** `account_created`, audit `kyc_verified`.
10. **Liveness:** `POST /auth/verify-liveness` (after identity verified; per-user limiter; own JSON parser up to 3 MB; JPEG validation: base64, SOI/EOI, size). Provider `verifyLiveness` (mock 0.97/0.95); on success stores `selfie_verified=true`, `liveness_score` only. The selfie is not stored or logged; the match score is discarded.
11. **PIN and device:** `set-pin` requires identity and selfie verified (order enforced server-side).
12. **Use downstream:** `enforceRules` reads `risk_state`, `selfie_verified` (liveness gate, Rule 0.5) and `kyc_profiles`/`profiles` tier for limits; Financial Identity reads verified facts; admin dashboards read `profiles.kyc_*`; `kyc_incomplete_reminders` job; `sanctions_rescreening` job.
13. **Admin path:** `GET /admin/kyc/pending`, `POST /admin/kyc/:id/approve {newTier 1|2|3}`, `/reject`, `GET /admin/kyc/:id/documents`, `PATCH /admin/kyc/documents/:id/review` (permission `review_kyc`); writes via `Promise.all` and a `kyc_actions` row; no evidence check that the tier requested is supported.
14. **Documents:** optional `GET /auth/identity-document-upload-url` then `POST /auth/identity-documents` (path check, type enum, optional `documentNumber` stored in `identity_documents.document_number`); 44 rows, all `national_id`, all `pending`, none with a number; private bucket `identity-documents` (0 objects).
15. **Correction/retrieval/retention/deletion:** name, DOB, gender, address, occupation editable by the customer through `PATCH /auth/profile` with no link to verified facts; email and phone have separate verified flows; `GET /auth/me`, `GET /auth/identity-documents` return the customer's own data; no retention schedule exists; `DELETE /auth/account` calls `delete_user_account` (tombstone) after the financial-obligation guard; effect on `identity_claims`, `bvn_checks`, consent and document rows is UNVERIFIED (KYC-14).

## 2. Data-flow diagram
```
App (VerifyIdentity) --BVN/NIN--> POST /auth/verify-identity --sha256(unkeyed)--> claim_identity() --> identity_claims (UNIQUE)
                                       |                                                   |--conflict--> identity_conflict_cases (staff)
                                       |--> VFD KYC adapter (MOCK today; live not built)
                                       |--> recordConsents --> consent_records
                                       |--> provisionChiubaAccount (VFD virtual account, mock) + create_user_onboarding (1 tx)
                                       |--> identity_verification (checked) ; bvn_checks / profiles.bvn_hash (unchecked)
                                       |--> sanctions screen (MOCK) --> sanctions_checks, audit_logs, fraud/aml pipeline on match
                                       |--> kyc_profiles + profiles.kyc_tier/status (Promise.all, UNCHECKED, two copies)
                                       |--> events: kyc_submitted, identity_verification_completed(no dedupe), account_created ; referral reward
App (Liveness) --selfie base64--> POST /auth/verify-liveness --> VFD liveness adapter (MOCK) --> identity_verification.selfie_verified, liveness_score
enforceRules() --reads--> risk_profiles, identity_verification.selfie_verified, kyc tier --> allow/block of every money route
Admin --review_kyc--> approve/reject (Promise.all) --> kyc_profiles, profiles, kyc_actions, admin audit
```

## 3. Component inventory
**Frontend:** `onboarding/VerifyIdentityScreen.tsx`, `LivenessCheckScreen.tsx`, `LoginScreen`, `LostNumberScreen`, `CreatePin/EnterPin`, `LegalDocumentScreen` (privacy), profile screens (`PersonalProfileScreen`), `src/lib/session.ts`, `imagePrep.ts`.
**Endpoints:** `/auth/verify-identity`, `/auth/verify-liveness`, `/auth/set-pin`, `/auth/onboarding-status`, `/auth/me`, `/auth/profile` (PATCH), `/auth/identity-document-upload-url`, `/auth/identity-documents` (GET, POST), `/auth/account` (DELETE); admin `/admin/kyc/*`, `adminRecovery` identity conflict review; lost-number recovery flows.
**Libraries:** `lib/kyc/{index,types,vfdProvider,livenessAttempt}.ts`, `lib/identityClaims.ts`, `lib/sanctionsScreening.ts`, `lib/sanctions/{index,mockProvider,types}.ts`, `lib/compliance.ts` (consents, audit, STR), `lib/kycReminder.ts`, `lib/selfieImage.ts`, `lib/financialIdentityRecord.ts`, `lib/rules.ts` (CBN_LIMITS, liveness gate), `lib/environmentIsolation.ts` (mock gate).
**Tables:** profiles (bvn_hash, nin_hash, kyc_tier, kyc_status, full_name, DOB, address), kyc_profiles, identity_verification, bvn_checks, nin_checks, identity_claims, identity_conflict_cases, kyc_actions, identity_documents, consent_records, sanctions_checks, aml_cases, verification_attempts (0 rows, unused), identity_audit_logs (0 rows, unused), financial_identity_* (4 tables, read side).
**Functions:** `claim_identity` (installed); `create_user_onboarding`; `delete_user_account`; ABSENT: `apply_kyc_decision`, `sync_profile` (deferred pair).
**Triggers:** only `trg_profile_test_origin` on profiles; none on identity_verification, kyc_profiles, identity_claims, bvn_checks, nin_checks (no protection of verified facts).
**Scheduled:** `sanctions_rescreening`, `kyc_incomplete_reminders` (scheduler is not running on Chiuba-dev).
**Provider adapters:** VFD KYC (mock), sanctions (mock), VFD virtual account (payment adapter, mock).

## 4. States the system distinguishes (confirmed)
Distinct and stored: identity verified (`identity_verification.verification_status` verified + `bvn_verified`/`nin_verified`), selfie verified (`selfie_verified`), tier and status (`kyc_profiles`: not_started, tier1_verified, sanctions_review, approved, rejected; `profiles` copy uses `pending` for not started). NOT distinguished: identity submitted vs provider-pending (a provider timeout returns 500 and nothing is stored), manual review other than sanctions, expired/refresh-required verification, partial verification (BVN only vs both). `verification_attempts` exists but is never written. A request or a provider call alone does not raise the tier: the tier is written only after the provider returned success and sanctions cleared (confirmed in code); but see KYC-04 (admin grants) and KYC-06 (tier 0 limits).

## 5. Architecture findings (each linked to its source)
KYC-03, KYC-07, KYC-08, KYC-09, KYC-11, KYC-12, KYC-14: see `CHIUBA_KYC_PRODUCTION_READINESS_REPORT.md` section 3 and `CHIUBA_KYC_REMEDIATION_AND_EXECUTION_PLAN.md`.
