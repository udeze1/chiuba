# KYC Stage 2 gap 1 — KYC-24 and founder decision D-K13: migrated-member linking gate (2026-11-30; read-only; no code changed)

## 1. What the gate is
`lib/groupMigration.ts` `linkMember()` is an ADMINISTRATOR action (the actor is `actorAdminId`): it links a registered Chiuba user to a claim row of a migrated group, creating that user's `group_members` row with status `invited`. Before linking it requires `profiles.kyc_status === "tier1_verified"` and otherwise refuses with "This user has not completed KYC verification yet". The comment states the intent: "a real, registered, KYC-verified member". After linking, the member must still confirm their own claim and pass the normal admission rules (Emergency Fund debt gate, membership limit; confirmation re-checks atomically). It is the only explicit "is this customer KYC-verified" check in the migration path; the Rule Engine's `group_join` does not read KYC status.

## 2. What the two tables mean (verified in code and data)
| Field | Role | Written by | Read by |
|---|---|---|---|
| `kyc_profiles.kyc_tier` / `kyc_status` | the VERIFICATION RECORD; authoritative | the decision process (four sites) | the Rule Engine (`getUserKycTier`: limits), Financial Identity, admin KYC views |
| `profiles.kyc_tier` / `kyc_status` | denormalised COPY for dashboards | the same decision process, in the same transaction once the function is installed | admin user screens, `adminRecovery`, **this gate** |
Status vocabulary actually produced by code: `not_started` (record) / `pending` (copy) = not verified; `tier1_verified` = self-service verified Tier 1; `approved` = administrator-approved Tier 1, 2 or 3; `sanctions_review` = held (tier untouched); `rejected` = administrator rejection (tier untouched). Data today: `kyc_profiles` has only `not_started` (9,676) and `tier1_verified` (17); `profiles` has `pending` (9,454) and `tier1_verified` (239). No account currently carries `approved`, `rejected` or `sanctions_review` in either table, so the defects below are latent in the code, not yet present in the data.

## 3. Findings
1. **Administrator-approved customers are refused.** `approve` writes status `approved`, never `tier1_verified`, so a Tier 1, 2 or 3 customer approved by an administrator cannot be linked. This looks unintended.
2. **The gate reads the copy, not the record.** While the two can diverge (FI-013) the gate can disagree with what the Rule Engine uses for limits. After the atomic function is installed and the lock applied the copy cannot diverge, but a permission-relevant read of a denormalised field remains fragile.
3. **The 3 historical divergent profiles** (record verified, copy `pending`) are refused today; the A-5 repair would make them eligible under the current gate.
4. **All 175 migration claims already linked belong to the 225 seeded ZZ_TEST profiles** (copy `tier1_verified`, record tier 0, no verification evidence). Under a gate on the record none of them would pass; existing links are not re-evaluated (the gate runs only at link time), but the migration test fixtures that seed only the profile copy would stop working.
5. **A tier alone is not enough.** `reject` and `sanctions_hold` leave the tier unchanged, so a customer can have tier ≥ 1 and status `rejected` or `sanctions_review`. A gate on tier alone would admit a customer an administrator rejected or a customer held for screening.
6. **`rejected` conflates two things:** "my last review was rejected" and "I am not verified". A verified Tier 1 customer whose Tier 2 request is rejected ends with tier 1 and status `rejected`. This is a design property of the decision function (tier untouched on reject) and must be decided, not assumed.

## 4. Impact matrix (what changes if the gate changes), computed on Chiuba-dev data
| Population | Count | Current gate (profile status = tier1_verified) | Option 1 (record: tier ≥ 1 and status in tier1_verified, approved) | Option 2 (copy, status in tier1_verified, approved) |
|---|---|---|---|---|
| ZZ_TEST seeds with copy verified and record tier 0 | 225 | eligible | **not eligible** | eligible |
| ZZ_TEST with both verified | 5 | eligible | eligible | eligible |
| mock-provider accounts verified in both | 9 | eligible | eligible | eligible |
| the 3 historical divergent (record verified, copy pending) | 3 | not eligible | **eligible** (correctly: they are verified) | not eligible until A-5 |
| mock accounts unverified | 2 | no | no | no |
| not verified (all other) | 9,449 | no | no | no |
| administrator-approved, rejected, held | 0 today | approved: no; held and rejected: no | approved: yes; rejected, held: no | approved: yes; rejected, held: no |
Nobody who is unverified becomes eligible under either option; Option 1 removes eligibility from 225 test seeds and grants it to 3 verified mock accounts.

## 5. Options and recommendation for D-K13
- **Option 1 (recommended): gate on the verification record.** Eligible if and only if `kyc_profiles.kyc_tier >= 1` AND `kyc_profiles.kyc_status IN ('tier1_verified','approved')`. `sanctions_review` and `rejected` are NOT eligible until a staff decision clears them. Implementation: one small shared helper (read-only query of `kyc_profiles`) used by `linkMember`; no migration; the copy stays a dashboard field. Needs: founder approval (frozen migration code), a fixture update (the migration tests must create a `kyc_profiles` row), and tests for each status.
- Option 2: keep reading the copy but accept `approved` too. Smallest change; leaves the second source of truth in a permission read; A-5 would still alter eligibility.
- Option 3: leave as is. Rejects administrator-approved customers.
Why Option 1: it uses the record the rest of the platform already trusts for limits; it fixes the administrator-approved case; it makes A-5 irrelevant to migration eligibility; it fails closed for held and rejected customers; it adds no database change. The founder should also decide the policy point in finding 6 (does a rejected Tier 2 upgrade request block a verified Tier 1 customer from being linked?). The conservative reading (it does, until a staff decision restores `approved` or the status) is built into Option 1; if that is wrong, the alternative is a separate "last review" field, which is a later-stage design.
Status mapping to adopt (proposed policy): not_started, pending: no; tier1_verified, approved: yes; sanctions_review, rejected: no; any unknown status: no (fail closed).

## 6. Sequencing consequence
Resolve D-K13 BEFORE A-5. With Option 1 the three-profile repair no longer changes who can be linked (it becomes a dashboard consistency repair only). With Options 2 or 3 the repair grants eligibility to three accounts; that effect must then be approved knowingly.

## 7. Required tests if D-K13 = Option 1 (not implemented)
Each status (`not_started`, `pending`, `tier1_verified`, `approved`, `rejected`, `sanctions_review`, unknown) with tier 0, 1, 2, 3; a verified record with a stale copy (linkable); an unverified record with a verified-looking copy (not linkable: the 225 seed shape); a missing `kyc_profiles` row (not linkable); the error text unchanged; existing linked members unaffected. Fixtures for the existing migration tests must add a `kyc_profiles` row.
Status: KYC-24 OPEN, investigation complete, awaiting D-K13.
