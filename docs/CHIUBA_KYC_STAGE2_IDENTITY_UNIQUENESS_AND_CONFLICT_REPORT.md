# KYC Stage 2 — identity uniqueness and historical conflict report (2026-11-30; no identifiers shown)

## 1. Revalidation of the registry
Installed on Chiuba-dev (migration `20261108140000_identity_claims`, committed b9c0cd6): unique index `(identifier_type, identifier_hash)`, one ACTIVE claim per account per type, `claim_identity` (SECURITY DEFINER, service_role only), `identity_conflict_cases`, RLS on, no policy for API roles (anon and authenticated hold no privilege). Routes that submit an identity claim: only `POST /auth/verify-identity` (the only writer of identifier hashes; searched `backend/src`). The registry remains the authoritative uniqueness mechanism; nothing in Stage 2 changed it.

## 2. Concurrency evidence (real PostgreSQL, disposable restore; `kyc_stage2/claim_identity_concurrency.txt`)
- 12 different accounts claiming ONE identifier at the same moment: exactly **1 active claim** and **11 conflict cases** (kind `already_claimed`); no error, no duplicate.
- 6 simultaneous repeats by ONE account of one identifier: exactly **1 active claim**, no conflict, no duplicate.
- A second identifier of the same type for an account that already holds one: outcome `conflict` (kind `second_identifier_for_account`), the original claim unchanged.
- Total conflict cases opened by the test: 12 = 11 + 1, as expected. (Per-call outcome strings were not captured by the harness; the end state is the proof.)
Limits: this proves the database mechanism on a restore; it was not run through the HTTP route on Chiuba-dev, and it does not address the unkeyed hash (KYC-01, Stage 3).

## 3. The seven historical conflict cases (Chiuba-dev, all `held_legacy_duplicate`, status open, opened 2026-11-08)
Evidence, no identifiers: the 7 cases belong to 2 identifier groups, each held for review in `identity_claims` with no owner.
| Group | Accounts | Created | Tier | Transactions | Balance | Group memberships | Nature |
|---|---|---|---|---|---|---|---|
| 1 | 2 | 2026-09-25 (both) | 1 | 0 each | 0 | 0 | mock-verified test accounts that reused one test BVN |
| 2 | 5 | 2026-07-14 to 2026-07-19 | four tier 0, one tier 1 | four with 0; the tier 1 account has 6 transactions and a balance of 39,950 | only that one | 0 | mock-verified test accounts that reused one test BVN; one has activity |
All accounts carry the mock provider's placeholder name; none is a real customer. Nothing was deleted or overwritten to make uniqueness pass, and nothing was resolved in Stage 2.
Resolution options exist in the installed function `resolve_identity_conflict` (`keep_existing`, or `assign_held_to_claimant`; reviewer must differ from the claimant; reason of at least 10 characters; admin route `POST /admin/identity-conflicts/:id/resolve`, permission-gated and audited).
**Proposed evidence-based resolution (NOT executed; needs founder approval of the exact operations):** group 2: `assign_held_to_claimant` for the single account with activity (it holds the money and the transaction history; the identifier becomes its active claim), `keep_existing` for the other four; group 1: `keep_existing` for both (identical, no activity, no owner is justified). Each decision records the reason "historical test duplicate; mock provider; no customer data". Reviewer: an authorised administrator who is not a claimant (a staff identity is needed; none was created). 7 audited writes; no money, no tier change.
Status: H-U2 OPEN (evidence and proposal ready; resolution awaiting approval).

## 4. Other identity records requiring reconciliation
None found beyond the above and the divergent profiles (see the FI-013 evidence). 14 claims: 7 backfilled, 5 from live verification (the Stage 4 synthetic accounts), 2 held. Two historical duplicate hashes remain on `profiles` by design (the registry, not the profile table, enforces uniqueness).
