# Account recovery and BVN/NIN uniqueness: what is implemented (2026-11-08)

Chiuba-dev only, uncommitted. Supersedes the "Proposed rules" of section 2 in `AUTH_RECOVERY_AND_LIVENESS_DESIGN.md` for the parts listed here. Migrations: `20261108130000_account_recovery_cases.sql`, `20261108140000_identity_claims.sql` (rollbacks in `supabase/proposed/`).

## 1. Forgotten-PIN recovery

**Rule.** `POST /auth/pin/reset` (`backend/src/routes/authPin.ts`) still needs a phone code accepted on this session in the last 10 minutes and the bound device. NEW: if the bound device was created or replaced by THIS session's phone code (`lib/accountRecovery.ts wasDeviceEstablishedInSession`: the device was activated no earlier than 2 minutes before the session's proof row; unknown timing counts as "new", fail closed), nothing is reset. A `recovery_pending` case is opened and the answer is `202 RECOVERY_PENDING`; the old PIN keeps working; asking again returns the same case. **There is no OTP-only fallback.** A device bound before the sign-in (the customer's own established phone) keeps the normal OTP reset.

**Approval.** Only a person holding `review_account_recovery` can decide, through `/admin/review/recovery-cases/:id/decision`. The permission is held by no role by default and lives in the existing role data (`admin_roles.permissions`, checked by `hasPermission`); no parallel permission system was added. The router is under `/admin`, so the admin guard, MFA and limiter apply. An approval needs a reason of 10 or more characters and every verification check attested (`identity_details_match`, `selfie_compared`; lost-number adds `ownership_proof`). The database function `decide_account_recovery_case` refuses: the customer reviewing their own case, the same reviewer twice, the staff member who opened a staff-opened case, an expired, already decided or replayed case, and an empty reason. Every decision is written to `audit_logs` (reviewer, time, reason, outcome) and `admin_actions`.

**Use of an approval.** Once, within 24 hours, on the device that requested it (`complete_account_recovery_case`), and a fresh phone code is still required. If the PIN could not be replaced after the approval was consumed, the approval is restored. A used or lapsed approval opens a new pending case. A rejected request cannot be re-submitted for 24 hours.

**Lost number.** Staff open a `lost_number` case from a verified support request (`POST /admin/review/recovery-cases`; not for their own account). It needs TWO different approvers, neither the opener, each attesting `ownership_proof`. **NOT built:** the final step that applies the new number after a lost-number approval. Today an approved lost-number case records the decision only; changing the number remains a separately authorised manual operation. Status: INCOMPLETE.

**What a reviewer sees.** Case reference, kind, timing, masked phone. Never identity numbers, hashes, documents or any other account.

**No access to money.** The two permission keys appear only in `routes/adminRecovery.ts`; that file imports no ledger, wallet or payment code and calls exactly three database functions. A test enforces both.

**Customer notification of the decision.** Not built. No independent verified channel exists (synthetic `@chiuba.local` emails are not contact channels; SMS to the registered number is not independent in a SIM swap). The customer learns by trying again. Do not describe SMS as an independent alert.

**Live liveness.** Not activated. When VFD's API is confirmed, `lib/kyc/livenessAttempt.ts` can satisfy the same case automatically. Mock liveness never counts.

### Staff review procedure (interim, before live liveness)
1. Open `/admin/review/recovery-cases?status=pending` (oldest first). Note the reference and masked number.
2. Verify the person outside the app against the verified BVN/NIN record (name, date of birth) and the photo already on file, with a call-back to a contact that existed BEFORE the request. Never use a number supplied in the request.
3. Approve with a specific reason, ticking only checks you actually performed; otherwise reject with the reason. Never decide a case for your own account or one you opened.
4. Lost-number cases: a second reviewer repeats step 2 independently before the case becomes approved.
5. An approval lasts 24 hours; the customer finishes on the same phone with a fresh phone code.

## 2. BVN / NIN uniqueness

**Rule.** One verified BVN and one verified NIN belong to one Chiuba account. Held in the database: `identity_claims` has `UNIQUE (identifier_type, identifier_hash)` and at most one active claim per type per account. `POST /auth/verify-identity` claims the identifier (`claim_identity`) after the provider confirms it and BEFORE consent, account creation or any verified flag. A conflict answers `409 IDENTITY_UNDER_REVIEW` with a neutral message, opens a review case, creates nothing and says nothing about the other holder. Nothing is merged or overwritten. Eight simultaneous claims on the local rehearsal database: 1 claimed, 7 conflicts.

**Why a registry and not a unique index on `profiles`.** Chiuba-dev already contains historical duplicates: 2 BVN hashes shared by 7 profiles (July and September 2026 test sign-ups). The instruction is to preserve identity history, so they are untouched. The migration back-filled the 7 unambiguous hashes as active claims, registered each duplicated hash as `held_for_review` (no owner, so nobody else can claim it) and opened one review case per affected account. `profiles`, `identity_verification`, `bvn_checks` and `nin_checks` were not changed. No NIN hashes exist yet.

**Review.** `review_identity_conflicts` (held by no role by default): `GET /admin/review/identity-conflicts` and `POST /admin/review/identity-conflicts/:id/resolve` with exactly two outcomes, `keep_existing` or `assign_held_to_claimant` (only for an ownerless held identifier; an owned identifier is never moved). Reason required, self-review and replay refused, audited.

**Known limits.** The provider returns a verification reference, not a normalised identifier, so the hash is of the submitted 11 digits (SHA-256, unsalted: existing behaviour, not changed here). A customer who legitimately holds a BVN already claimed elsewhere waits for staff review (nothing is lost; they can come back). A developer reusing one mock BVN across test accounts now reaches the review path: use a fresh 11-digit number per test customer.
