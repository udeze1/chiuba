# KYC-24 / D-K13 implementation and test evidence (2026-11-30). Founder approved Option 1. Implemented in the integration working tree; NOT committed.

## What changed
| File | Change |
|---|---|
| `backend/src/lib/kycEligibility.ts` (new) | `evaluateMigrationKycEligibility(record, profileCopy)`: eligible only when the `kyc_profiles` record has an integer tier ≥ 1 AND status `tier1_verified` or `approved` AND the `profiles` copy has the same tier and status. Otherwise refused with a reason (`no_record`, `insufficient_tier`, `status_not_verified`, `inconsistent_records`) |
| `backend/src/lib/groupMigration.ts` (`linkMember`) | reads `kyc_profiles` and the profile copy; the old `profile.kyc_status !== "tier1_verified"` check is gone; the error text is unchanged ("This user has not completed KYC verification yet"); "No CHiUBA user found" unchanged; all later rules (membership, admission, Emergency Fund) untouched |
| Existing fixtures | verified test users now also get a `kyc_profiles` row: `migration-integrity.isolated`, `admission-limits.isolated`, and the live suites `checkpoint-lifecycle`, `hardening`, `notifications` (live suites could not be run in this pass; the change is a one-line upsert each) |
| `backend/tests/migration/kyc-link-eligibility.isolated.test.ts` (new) | 30 tests, below |

## Policy mapping
Eligible: self-service verified (`tier1_verified`) and administrator-approved (`approved`, tier 1, 2, 3). Refused: `not_started`, `pending`, `rejected`, `sanctions_review`, any unknown, empty or null status; tier 0, negative, fractional, text or missing tier; no record; profile copy missing or disagreeing with the record. A verified Tier 1 customer with a rejected Tier 2 request carries status `rejected` and stays ineligible until an authorised staff decision changes the record.

## Same interpretation as the Rule Engine? (finding, not changed)
The Rule Engine (`getUserKycTier`) reads only `kyc_profiles.kyc_tier` and does not read the status; when the row is missing it defaults to tier 1 for limits. So the two do NOT interpret status identically, and cannot be made to without editing the frozen Rule Engine. The migration rule is deliberately stricter: record verified status required, missing record refused, copy must agree. They agree on the source of truth (the `kyc_profiles` tier) and on the tier number. Recorded as an observation for the Stage 3 policy review; `rules.ts` was not touched.

## Founder-listed test cases
| Case | Test | Expected | Result |
|---|---|---|---|
| Self-service verified | pure and linkMember | eligible | pass |
| Administrator-approved (tiers 1, 2, 3) | pure and linkMember | eligible | pass |
| Pending / not_started | pure and linkMember | refused | pass |
| Rejected | pure and linkMember | refused (also verified Tier 1 + rejected) | pass |
| Sanctions-held | pure and linkMember | refused | pass |
| Unknown status (also empty, null, undefined) | pure and linkMember | refused | pass |
| Missing KYC profile | pure and linkMember (copy says verified) | refused | pass |
| Insufficient tier (0, −1, 1.5, "1", null, NaN) | pure | refused even when approved | pass |
| Inconsistent profile and record | pure (both directions, no copy) and linkMember (the 3 divergent shape and the 225 seeded shape) | refused | pass |
| Missing profile | linkMember | own message | pass |

## Results
- New file: 30 tests; with the 13 admin tests under the temporary out-of-repo config: **43 passed (43)**.
- `migration-integrity.isolated` + `admission-limits.isolated` with the updated fixtures: **116 passed (116)** (these two files are in the repo suite; the new file is not yet listed there).
- `tsc --noEmit`: clean.
- **Mutation check:** restoring the old gate makes 3 of the new tests fail; restoring the fix makes all 43 pass.
- The live migration suites were NOT run (they need a live database); their fixture change is unverified.

## Consequences recorded
- The 225 seeded ZZ_TEST profiles and the 3 historical divergent profiles are not linkable (the latter becomes linkable only after the A-5 repair makes the copy match). Already-linked members are not re-evaluated.
- `tests/isolation-manifest.json` does not list the new file; it can be run now only through a temporary config (A-4, extended to two new test files, awaits approval).
Status: KYC-24 IMPLEMENTED — NOT VERIFIED on the live database (isolated evidence only); D-K13 DECIDED.
