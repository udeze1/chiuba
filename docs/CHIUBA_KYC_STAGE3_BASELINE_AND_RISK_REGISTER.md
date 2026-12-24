> **PRESERVED (2026-11-30):** Stage 3 evidence base. Its decisions D-S3-01…07 (and S3-08…12) live in `CHIUBA_FOUNDER_DECISIONS_AND_POLICY_REGISTER.md` Part 2. Stage 3 is paused until the founder accepts Stage 2.

# KYC Stage 3 — Identity Data Security and Protection: baseline and risk register (2026-11-30)

Method: read-only inspection of Chiuba-dev (catalog, grants, policies, triggers, storage) and of the integration code at `ebb2a78`. Nothing hosted was changed. Two code-only fixes were made in the working tree (uncommitted). Prior audit: `CHIUBA_KYC_SECURITY_PRIVACY_AND_DATA_INTEGRITY_AUDIT.md`; each item below was re-checked against the actual system, not copied from it.

## Verified baseline
| Area | Finding today |
|---|---|
| Identity data inventory | BVN/NIN only as 64-hex hashes (`profiles.bvn_hash` 36 rows, `nin_hash` 0, `bvn_checks`, `nin_checks`, `identity_claims`): 0 non-hash values. Plaintext: `profiles.full_name`, `date_of_birth`, `identity_documents.document_number`, provider flags and `liveness_score`. Selfies are never stored. Bucket `identity-documents`: private, 5 MB limit, 0 objects, no storage policy naming it (service-role only) |
| Database access | RLS enabled on all 12 identity-related tables; `anon` and `authenticated` hold no table privilege on any of them (0 grants); the customer-reachable policies are self-read or self-insert only (`profiles_self_access` is FOR ALL but is neutralised by the missing privilege: KYC-05) |
| Service-role boundary | one credential reads and writes every identity table; `backend_service_role` policies `USING true`. KYC decision writes now all go through `apply_kyc_decision` (Stage 2); the lock that would enforce it in the database (A-7) is deferred |
| Audit tamper resistance | **no immutability trigger exists on any identity or audit table** (`kyc_actions`, `identity_audit_logs`, `identity_claims`, `bvn_checks`, `nin_checks`, `sanctions_checks`, `consent_records`, `identity_verification`, `kyc_profiles`): the service role can update or delete them |
| Admin access | `view_sensitive_identity` exists on one inactive role; wildcard roles (Superadmin, dev-edition) can see everything; no four-eyes. Administrator document views were NOT recorded (fixed below) |
| Logging | no identity value is logged (grep of `routes` and `lib`); the request logger records no bodies. Two customer-facing raw database error texts existed (`auth.ts` liveness and phone-user creation) (fixed below); one admin-only remains (`auth.ts:1609`, revoke-access) |
| Encryption | at rest: platform default only (not independently verified); in transit: TLS assumed; **no application-level encryption** of any identity field |
| Key management | no key or pepper for identifiers exists (`crypto.createHash("sha256")` at `auth.ts:236`); the PIN pepper is separate; passphrase custody of backups is the open D-MF-61 |
| Backups | current backups are GnuPG AES-256 streams (verified, no plaintext on disk). **A legacy plaintext dump from 26 October (`C:\Users\DELL\chiuba-backups\chiuba-dev-public-2026-10-26.dump`, with bundles) still exists locally; it holds every hash and the full dataset.** Not touched |
| Retention / deletion | none defined for identity evidence, consent, sanctions results or documents; `DELETE /auth/account` has a financial guard but no identity-data policy |
| Third parties | provider calls are mock; real exposure (what leaves to VFD, what returns) cannot be assessed until production API access (KYC-15, KYC-19) |
| Test data | synthetic only; the repository scan found no real-looking identifier except a pre-existing synthetic test value |
| Incident response | no identity-specific runbook found; containment would be rotating the service key and revoking sessions (no session or device revocation: Layer 18 carry-forward) |

## Ranked risks (customer harm × exploitability)
| Rank | ID | Risk | Needs |
|---|---|---|---|
| 1 | S3-01 (KYC-01) | unkeyed SHA-256 of an 11-digit number is recoverable by exhaustive search if any hash table or backup leaks | founder decision: keyed HMAC with a pepper held outside the database, migration of 36 + hashes and claim rows, key custody and rotation plan, wording change to "never recoverable" in policies |
| 2 | S3-02 | local plaintext legacy dump of the whole database | founder approval to delete (and the bundles' contents reviewed first) |
| 3 | S3-03 (KYC-04) | identity and audit tables are mutable by the service role; no history | migration: append-only triggers or the A-7 lock plus history tables; founder approval |
| 4 | S3-04 | no application-level encryption for `full_name`, `date_of_birth`, `document_number` | design decision (field encryption or accept platform encryption) |
| 5 | S3-05 (KYC-10) | no retention or deletion policy | founder policy decision with legal input |
| 6 | S3-06 | wildcard administrators can view identity data; no four-eyes; document views were unaudited | decision on role split; view audit FIXED in code (below) |
| 7 | S3-07 | raw database error text to clients | FIXED for the two customer paths; admin path `auth.ts:1609` remains (low) |
| 8 | S3-08 (KYC-26) | consent policy version defaults to 1.0.0 when the client sends none | policy decision |
| 9 | S3-09 | no incident runbook for identity-data compromise | write after S3-01 and S3-03 decisions |

## Fixes made now (code only, uncommitted in the integration worktree)
`routes/auth.ts`: the liveness-record failure and the phone-user failure answer with plain messages and log only the error code; `routes/admin.ts`: `GET /admin/kyc/:userId/documents` records `kyc_documents_viewed` (actor, customer, document count, never content) before serving and no longer returns raw error text. Limit: `logAdminAction` logs and swallows a failed audit write (shared behaviour), so an audit outage does not block the view; making it fail closed is a decision (S3-06). Tests: `kyc-admin-decision.isolated.test.ts` (new view-audit test); the 19 auth test files (413 tests) pass; typecheck exit 0.

## Founder decisions required for Stage 3
D-S3-01 keyed hashing and the pepper custody (rank 1); D-S3-02 deletion of the plaintext dump and bundles (rank 2); D-S3-03 immutability for identity and audit tables (with or without A-7); D-S3-04 field-level encryption; D-S3-05 retention policy; D-S3-06 administrator role split, four-eyes and fail-closed audit; D-S3-07 commit of the uncommitted Stage 3 code (three files). Nothing in ranks 1–5 was implemented because each needs an irreversible or key-management decision.

## Status
Stage 3: baseline complete; two low-risk fixes made; **IN PROGRESS — founder decisions required for the high-ranked items.** Stage 4 not started.
