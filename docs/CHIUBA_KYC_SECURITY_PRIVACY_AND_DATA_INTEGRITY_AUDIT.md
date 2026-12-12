# KYC audit — 3. Security, privacy and data-integrity audit (2026-11-30; read-only; Chiuba-dev development data; no identity values reproduced)

## 1. What identity information is stored (confirmed)
| Data | Where | Form | Notes |
|---|---|---|---|
| BVN / NIN | `profiles.bvn_hash`/`nin_hash`, `bvn_checks.bvn_hash`, `nin_checks.nin_hash`, `identity_claims.identifier_hash` | one-way **unkeyed** SHA-256, 64 hex | raw number never stored or logged (grep of `auth.ts`: no log statement carries the value; request logger logs no bodies) |
| Verified legal name | `profiles.full_name` (also in provider response, audit metadata has only the provider reference) | plaintext | **editable by the customer** (KYC-02) |
| DOB, gender, address, occupation | `profiles` | plaintext, self-declared | not distinguished from verified facts (KYC-02) |
| Provider evidence | `identity_verification` (flags, provider, provider_reference, liveness_score), `bvn_checks.match_score` | plaintext | selfie match score discarded (KYC-03) |
| Selfie image | not stored, not logged | validated in memory only | good |
| ID document images | private Storage bucket `identity-documents` (0 objects), `identity_documents` rows (44 pending, no number) | file path; `document_number` plaintext if supplied | KYC-13 |
| Consent | `consent_records` (70 rows: policy_version, ip_address, device_id, accepted_at, withdrawn_at) | plaintext | |
| Sanctions | `sanctions_checks` (48 rows), `aml_cases` | plaintext | provider is a mock (KYC-07) |
No field-level encryption exists for any of these; protection is access control plus Supabase storage encryption at rest (platform default, not verified by me).

## 2. Hashing (KYC-01, HIGH, OPEN)
`crypto.createHash("sha256").update(value)` with no secret. An 11-digit number has 10^11 possibilities; if the hash table leaks, every value can be recovered by exhaustive search in hours. The statement "never recoverable" (CLAUDE.md, Privacy Policy section 2, `legal/IMPLEMENTATION_AND_VERIFICATION_GUIDE.md` 3.3 "accurate as written") is therefore too strong. No pepper exists for identifiers; the PIN pepper (`PIN_PEPPER_*`) is a different secret, versioned and rotatable for PINs only. Moving to an HMAC changes the value of every stored hash: raw numbers are not kept, so existing hashes cannot be recomputed. A safe design is dual-recognition: new claims keyed, legacy plain hashes re-keyed at the customer's next verification, and the uniqueness check looking up both forms until all are migrated. This needs a founder decision (secret custody, rotation, migration).

## 3. Uniqueness and concurrency (PARTIAL)
`identity_claims` installed: UNIQUE `(identifier_type, identifier_hash)`, at most one active claim per type per account, `claim_identity` atomic and race-safe by the constraint, conflicts routed to `identity_conflict_cases` (7 open, historical test duplicates; `adminRecovery.ts` has the review route). Verified live in the catalog; not verified by a concurrent hosted route test (none found). Uniqueness is only as strong as the hash: because it is unkeyed and deterministic it is consistent, so duplicates are still detected.

## 4. Atomicity (FI-013, FI-026: OPEN, confirmed)
Failure windows in `verify-identity` after the claim: account provisioning, `identity_verification` (checked), then three unchecked writes (`bvn_checks`, `profiles.bvn_hash`, tier pair) and events. Consequences confirmed in data: 3 real profiles with tier 1 in `kyc_profiles` and 0 in `profiles`; the retry condition reads only `kyc_profiles` so the copy is never repaired. Events (`identity_verification_completed`, referral reward) are emitted after the unchecked write and have no dedupe key. A claim written before a later failure is retained (the customer can resume: `already_yours`). The same pattern exists in admin approve/reject. The deferred pair repairs the tier/status dual write and the audit row; it does not address `bvn_checks`/hash writes or the claim.

## 5. Verified facts can be silently changed
Name: yes (KYC-02). Tier/status: any code with the service key can write them directly (service_role holds UPDATE on profiles and kyc_profiles; the lock file is deferred) (KYC-04). Hash columns: service_role UPDATE/DELETE on `identity_claims`, `bvn_checks`, `kyc_profiles`, `identity_verification` is granted (no immutability triggers, no history tables; `kyc_actions` has 0 rows, `identity_audit_logs` 0 rows). Corrections therefore do not preserve history. There is no correction workflow.

## 6. Access control
- **Customers:** `authenticated` and `anon` have no table privileges on any KYC table (verified for 8 tables). RLS enabled on all; `profiles_self_access` (FOR ALL, role public, `auth.uid()=user_id`) means row-level policy alone would allow a customer to rewrite their tier: the revoked table privilege is the only barrier (KYC-05). Cross-user reads blocked by privilege and by `auth.uid()` policies.
- **Admin:** `review_kyc` permission gates approve/reject/document review; staff identity is now database-derived (6c575f0). No four-eyes control; one reviewer can grant Tier 3; the grant requires no evidence (KYC-04). No audit of who VIEWED identity documents or KYC rows (no access log).
- **Service role:** one credential reads/writes everything, including identity tables.
- **Functions:** `claim_identity` executable by service_role only.

## 7. Secrets, transport, logging, errors
Provider credentials: none present (mock); production secret handling unverified. TLS to Supabase/provider assumed. Pepper custody for any future identifier key: not designed. Errors to clients are generic (`IDENTITY_UNAVAILABLE`, `IDENTITY_UNDER_REVIEW`); the earlier raw-message leak was fixed. The liveness error path returns `Could not record your verification: ${upsertError.message}` (database text to the client; KYC-11b, low). Logs: no identity values found; `[ONBOARDING]` lines carry error text only.

## 8. API controls
Rate limiting: `/auth` shared limiter 10 requests per 15 minutes per IP (observed during Stage 4: it throttled legitimate onboarding behind one IP) plus a per-user liveness limiter. No per-user or per-day cap on `verify-identity` calls; each live call will be billed (₦20 to ₦100 depending on type) so an attacker with a valid session can only spend what the per-IP limiter allows, but a shared IP can starve genuine customers (KYC-11). Replay: not applicable (synchronous); idempotency by claim (`already_yours`) and by `resumingPartial`. Webhooks: none for KYC. Input validation: type enum, 11-digit regex, JPEG validation, document path ownership check.

## 9. Privacy
Data minimisation: raw identifiers and selfies are not retained (good). Consent: recorded before account creation with IP and device, policy version supplied by the CLIENT (hard-coded "1.0.0") (KYC-16); no specific consent record for biometric/liveness processing; withdrawal column exists, no flow. Retention: none defined (KYC-10). Access and correction rights: access through `/auth/me`; correction of verified identity: no process. Deletion: `delete_user_account` tombstones the user after the obligation guard; whether `identity_claims`, `bvn_checks`, consent and document rows are removed, retained for AML or left orphaned is UNVERIFIED (KYC-14); the claim registry intentionally outlives the account to stop reuse, which must be a documented lawful-retention decision. Auditability of access to identity data: absent.

## 10. Data-quality observations on Chiuba-dev (test data; not corrected)
profiles/kyc_profiles divergence 9,679 rows: 9,451 pure vocabulary (kyc_profiles `not_started` vs profiles `pending`), 225 seeded ZZ_TEST rows (profiles tier 1, kyc_profiles tier 0), 3 real divergences (FI-013); 195 ZZ_TEST profiles with tier ≥ 1 and no verified identity; 3,912 rows with verified identity flags at tier 0 (3,855 ZZ_TEST seeds); `selfie_verified` is true for all 9,688 pre-existing profiles (backfill migration 20261001; grandfathering, not evidence); only 19 profiles hold an identity hash (14 mock-verified, 5 ZZ_TEST); 2 duplicate BVN hashes (historical). Production must be built fresh (founder) so these are not production risk, but they show that no database rule ties a tier to evidence (KYC-18).
