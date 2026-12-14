# CHIUBA KYC Stage 3 — Batch 7: provider-dependent work (D-S3-11, third-party exposure)

Date: 2026-12-01. **Status: BLOCKED — PRODUCTION API REQUIRED** for the provider-facing review. Safe local preparation is complete and listed below. Nothing here was verified against a real provider; no provider response was fabricated; no real provider call was made (all KYC, liveness and sanctions providers are in mock mode and the backend launcher refuses to start with any provider credential present).

## 1. What was prepared (complete, locally verified)
1. **Data-flow inventory from the code** (below) — what would leave Chiuba, what returns, what is stored, what is never sent.
2. **Leakage controls verified:** the presented BVN/NIN never appears in any log line or any database/RPC argument in either hashing mode (`onboarding-state` tests, key-less and keyed); the identity hash can only be derived in `lib/identityHash.ts`; staff never receive document paths or URLs (Batch 4); misconfigured hashing refuses instead of downgrading (Batch 5).
3. **Provider boundary is a single interface** (`lib/kyc/types.ts`): `verifyBVN(bvn)`, `verifyNIN(nin)`, `verifyLiveness(selfieImageBase64)`; sanctions has its own (`lib/sanctions`). Replacing the mock changes only the adapter file; nothing else needs to know the provider.
4. **Verification evidence required once the real API exists** is defined in section 4, so the review can be done in one pass.

## 2. Data-flow inventory (current code)
| Flow | What leaves Chiuba (when live) | What returns / is stored | Not sent / not stored | Today |
|---|---|---|---|---|
| BVN / NIN verification (`POST /auth/verify-identity`) | the **raw 11-digit number** (the adapter argument) | `success`, `verifiedFullName`, `providerReference`, `matchScore`. Stored: `providerReference` in `identity_verification`, `matchScore` in `bvn_checks`/`nin_checks`, the name on the profile; the **number itself is never stored** — only its hash (legacy now; keyed after Batch 5 activation) | the number is not logged, not in any RPC argument, not in audit rows | mock: always succeeds as "MOCK VERIFIED USER"; the live branch throws "not yet configured" |
| Liveness / image match (`POST /auth/verify-liveness`) | the **selfie image (base64)** | `livenessScore`, `matchScore`, `providerReference`, success flag | the image is not written to the database or storage by this route (to be re-confirmed against the real flow) | mock |
| Sanctions screening (`lib/sanctionsScreening`) | **full name and date of birth** (candidate screening, including the periodic re-screen) | match result and matches | no BVN/NIN is sent | mock fixture list |
| Payments/virtual accounts (VFD) | out of scope for this review (frozen Transfers & Payments) | — | — | mock |
Scale and cost facts recorded elsewhere: VFD KYC priced at about ₦230 per user (decision: all-VFD, not Mono).

## 3. What cannot be done without the production API (each item BLOCKED — PRODUCTION API REQUIRED)
| # | Item | Why blocked | Smallest unblocking action |
|---|---|---|---|
| P1 | The real BVN and NIN lookup contract (fields sent, fields returned, error taxonomy) | the live adapter branch is a stub; no real documentation or sandbox exercised for KYC | VFD KYC sandbox/production access and documentation |
| P2 | Whether NIN-only verification is permitted and sufficient | VFD answer not received (Transfers & Payments carry-forward) | written VFD answer |
| P3 | Liveness and image-match: one call or two, request shape (image vs video/multipart), thresholds | modelled as one call by assumption; the real contract unknown | VFD liveness documentation and sandbox |
| P4 | What the provider retains about a presented BVN/NIN/selfie, for how long, where it is processed, and its sub-processors | contractual and technical facts only the provider can state | provider data-processing terms; then counsel review (brief Q9-Q10) |
| P5 | Sanctions provider selection and its contract (fields sent: name, date of birth; match semantics; latency; false-positive handling) | a mock fixture list only | choose a provider; sandbox access |
| P6 | Minimisation review of what returns (do we store more than needed: full name, any address/photo fields the real API adds) | the real response shape is unknown | real sample responses with synthetic or consented test identities |
| P7 | Webhook/callback field names for any asynchronous KYC result | none defined | provider documentation |
| P8 | Failure behaviour under real latency, timeouts, partial outages and rate limits (customer is never silently approved or rejected) | cannot be measured against a mock | sandbox load/failure tests |
| P9 | Real sanctions-hold true-positive handling with a real list (the Batch 3 guard is verified; the match source is not) | mock list | sandbox with test names |
| P10 | Third-party exposure statement for the privacy policy and the incident runbook (D-S3-12) | depends on P1-P5 | after the above |

## 4. Verification evidence required at production API access
For each of P1-P10: (a) the written contract or documentation reference; (b) a recorded request/response pair using synthetic or explicitly consented identities, with the number and image **redacted in the record**; (c) proof by log and database inspection that the raw number and image are not persisted or logged; (d) the provider's stated retention and sub-processors, held in the register; (e) timeout, outage and error tests showing the customer is never silently approved; (f) a counsel-reviewed third-party exposure paragraph. Until then the registers keep D-S3-11 at BLOCKED — PRODUCTION API REQUIRED and the launch register must not describe KYC as verified against a real provider.

## 5. Founder action
None for the safe scope. When production KYC access exists: supply it and the provider's data-processing terms; then Batch 7 resumes at P1.
**Blocks the next batch: no. Blocks production readiness: yes** (real KYC cannot go live on a mock).
