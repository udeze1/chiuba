# KYC Stage 2 gap 2 — atomic decision implementation review (2026-11-30; code read in full; tests cited, not repeated)

Reviewed: `lib/kycDecision.ts`, `apply_kyc_decision` (migration `20261118100000`, sha256 `b2533add8bc51f273cd68e4f1f73a70db98565ff245f4f873a639f33615cbc62`), `routes/auth.ts` (verify-identity), `routes/admin.ts` (approve, reject), sanctions-hold, audit rows, identity events, referral side effects. The function is NOT installed on Chiuba-dev; "verified" below means verified on a restore of Chiuba-dev (real PostgreSQL) or against a contract stub, as stated.

## 1. Checklist
| Property | Result | Evidence and where it is proven |
|---|---|---|
| Transaction boundary | both tables and the audit row change in ONE function call; rows locked in a fixed order (profiles, then kyc_profiles) | function source; OW-69 E1, E2 (either write fails: both roll back), E3 (statement timeout: nothing written), real PostgreSQL restore |
| Idempotency | the same key returns the stored outcome and writes nothing (`replayed: true`); keys: `kyc-verify:<user>:<BVN or NIN>`, `kyc-hold:<user>:<providerReference or type>`, `kyc-approve:<user>:<requestId>`, `kyc-reject:<user>:<requestId>`; admin without a client request id: administrator, tier and the current minute | OW-69 B2, B3; admin tests (same request id and stable key) |
| Concurrent requests | row locks serialise decisions; G1 (10 concurrent verifications: one audit row), G2 (5 approves racing 5 rejects: tables always equal, 10 audit rows) | OW-69 on the restore; route test with two simultaneous requests (stub) |
| Retry after partial failure | a failed decision returns 500 and writes nothing; the retry finishes the step without a second provider call or account; evidence writes are checked and idempotent | route tests (stub) and OW-69 E4 |
| Audit completeness | one `kyc_actions` row per CHANGED decision with before and after tier and status and the key; no row for a no-op (already verified, replay, already in sync); self-serve and sanctions-hold rows carry no actor (system actions) | function source; OW-69 A2, B1 |
| HTTP responses | self-serve: decision error: 500 `KYC_DECISION_FAILED`; divergence: 409 `IDENTITY_UNDER_REVIEW`; evidence not saved: 500 `IDENTITY_NOT_SAVED`; admin: 500 `KYC_DECISION_FAILED`, 409 `KYC_RECORDS_DIVERGED`, 403, 400, 404 | route tests |
| No false success | after any error, divergence or hold: no `identity_verification_completed`, no reward, no tier; the step is never reported complete over a missing decision (`kycStepComplete`) | route tests incl. mutation check |
| No duplicate referral rewards | reward only after a NEW completed event (created only when the decision changed state or by the crash-gap repair); the payment itself is atomic and keyed per referral; the active policy trigger is `first_contribution`, so the `kyc_verified` path is a no-op and was not activated | referral test 4/4; route tests; policy read |
| No unintended tier change | `verify_cleared` never downgrades; `sanctions_hold` and `reject` never change the tier; only `approve` sets a tier (including a LOWER one: an administrator may downgrade, and the route emits `tier_downgraded`) | OW-69 B3, B4, C1, C2 |
| Fail-closed fallback (D-S2-1) | the sequential fallback runs only when `APP_ENV === "development"` and `NODE_ENV !== "production"`; any other environment with the function missing: 500, alert, no write, no event, no reward; with the function installed the environment is irrelevant | 5 self-serve and 2 admin tests |
| Fallback not removed | still present, by instruction, until A-1 and A-9 pass and removal is approved (A-11) | |

## 2. Observations (no defect that blocks closure; each is recorded)
1. **`reject` conflates "last review rejected" with "not verified"**: tier untouched, status `rejected`. A verified customer whose Tier 2 request is rejected carries tier 1 with status `rejected`; the Rule Engine (tier only) keeps Tier 1 limits. Interacts with D-K13 (see that document).
2. **`approve` has no downgrade guard and no evidence rule**: the administrator's authority is not constrained by the function (KYC-04, later stage). The audit row records before and after.
3. **A repeat admin approve with a NEW request id on an already approved customer writes a second audited decision** (by design of the function); the same request id replays.
4. **A customer held for sanctions review who repeats the step receives the normal "already verified" 200** (no tip-off): deliberate; tested.
5. **Provider-reference keys:** the hold key includes the provider reference; the mock gives a different reference per attempt, so repeated hold attempts write the same status once (`changed` false after the first) rather than many rows; a real provider must be checked for reference stability (KYC-15).
6. **Pre-existing, outside the decision:** two simultaneous FIRST-time `verify-identity` requests for a brand-new customer can both reach account provisioning; the second fails on the duplicate and the customer retries (the claim and decision are idempotent). Not changed.
7. **Event once-only on the main path is guaranteed by "emit only when the decision changed state"**; the lookup is a second guard. Durable guarantee: migration A-10.

## 3. What the review could not establish
The function and the routes have not run together against an installed function on Chiuba-dev. The routes were tested against a stub that mirrors the function contract (checked: 7 parameters and 5 actions identical). Real-route evidence (A-9): the synthetic accounts, the mock provider, hosted, before and after counts. Until then FI-013 and FI-026 stay IMPLEMENTED — NOT VERIFIED.
