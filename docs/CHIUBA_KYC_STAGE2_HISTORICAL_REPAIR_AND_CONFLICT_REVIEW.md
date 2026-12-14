# KYC Stage 2 gap 4 — historical profile and identity-conflict review (A-5, A-6) (2026-11-30; read-only; nothing executed)

Re-queried Chiuba-dev today: open conflict cases 7; held claims 2; divergent historical profiles 3. The exact records and the proposed calls are in `CHIUBA_KYC_STAGE2_REPAIR_AND_APPROVAL_PLANS.md` (unchanged). This document re-validates them after the KYC-24 investigation.

## A-5 — the three historical profiles
| Check | Result |
|---|---|
| Records reconfirmed | 77799149-6be1-430e-884b-ec1b465459b6, 245a67d2-56d1-41aa-a8ad-fb5369a57f3c, e788d852-957f-4582-9b8b-37c5332ce08c: record `kyc_profiles` tier 1 `tier1_verified`; copy `profiles` tier 0 `pending`; identity flag verified, selfie verified; mock provider; created 2026-07-15; 0 transactions, 0 ledger rows, 0 memberships |
| Before and after | `profiles.kyc_tier` 0 to 1 and `profiles.kyc_status` `pending` to `tier1_verified`; `kyc_profiles` unchanged; one `kyc_actions` row each (before 0/pending, after 1/tier1_verified); no event, no money |
| Unintended changes | none to transactions, balances, identity claims or history. The repair does not create or move an identity claim (two of the three own none; the third owns one) |
| Valid after KYC-24? | YES on the merits (the record is verified). Its PERMISSION effect depends on D-K13: under the current gate and Option 2 the three become eligible for migrated-member linking; under Option 1 (recommended) nothing about eligibility changes. Therefore D-K13 must be decided BEFORE A-5 |
| Dependency | A-1 (the repair uses `apply_kyc_decision` with `sync_profile`); a named authorised actor uuid and written notes |
| Not in scope | the 225 seeded ZZ_TEST rows (no verification evidence; excluded from monitors) |
Verdict: still valid; do not authorise until D-K13 is decided and A-1 is installed.

## A-6 — the seven identity conflict cases
| Check | Result |
|---|---|
| Cases reconfirmed | 7, all `held_legacy_duplicate`, open, opened 2026-11-08, two groups (2 and 5 accounts), each identifier held for review with no owner; no claimant holds an active claim of that type |
| Proposed outcomes | group 1 (2 cases): `keep_existing` x2; group 2 (5 cases): `assign_held_to_claimant` for case 4b4b3f80-fe80-4ae2-95c3-47c69c9c4646 (claimant b9951bcc-3767-44ba-8342-5297e5585431), `keep_existing` x4 |
| Evidence for the single assignment | the claimant is the only account of the five with financial history: deposit 50,000, transfer 5,000, withdrawals 2,000 + 2,000 + 1,000, fee 50 (net 39,950 = current balance), tier 1, created 2026-07-19; all accounts are mock-provider accounts; none is a real customer |
| Could assignment be the wrong person? | The data cannot prove who "owns" a shared mock identifier: all five used the same test number. The proposal assigns it to the account with history purely as a bookkeeping choice that destroys nothing; the other four keep their records and any profile hash. It does NOT create a claim for the other verified accounts. Recommendation: acceptable as a documented test-data exception; the safer alternative is `keep_existing` for all seven (leaves the identifier held and the cases closed). Founder chooses |
| Independent reviewer | must not be a claimant. Active administrators with an unrestricted role: "Superadmin" (user 98426aee-f47c-426a-a9d2-a94998f005ff) and "dev_edition_super_admin" (742a65c4-7853-4acf-93b9-549b2df2ea48); both hold the wildcard permission (so `review_identity_conflicts`), and neither is a claimant (checked: 0 claimant rows). Three further active administrator rows have no role name and are not suitable. The approval must name the reviewer; the reviewer must act (or sign off) personally |
| Financial effect | none: identity claim table and case table only; 7 audit rows; no ledger or transaction row |
| Execution method | admin route `POST /admin/identity-conflicts/:id/resolve` with the reviewer's session, or a service-role call of `resolve_identity_conflict` with the reviewer's uuid as `p_reviewer`; both audited |
Verdict: valid and safe if approved as stated; no identifier is deleted, merged or moved to an unrelated person; not executed.

## Interplay to keep in view
Two of the A-5 accounts are also group-2 claimants. After A-6 they remain verified at Tier 1 per their record without owning an identity claim, as today. Whether a verified account must own a claim is a later-stage policy question (KYC-04 / tier evidence); it is recorded, not repaired.
