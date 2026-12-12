# KYC Stage 1 — 4. Implementation and migration inventory (2026-11-30; read-only)

## 1. Migrations
| Migration | Location | Hosted (Chiuba-dev) | In Git | On integration branch | Status |
|---|---|---|---|---|---|
| `20261108140000_identity_claims` | `supabase/migrations` | installed (history row) | committed b9c0cd6 | yes | INSTALLED, database-verified (unique indexes, function, RLS, 0 policies); no hosted concurrent-route test |
| `20260701`/`20260702` consent_records; `20260723b` identity_verification RLS; `20260821/22` identity_documents; `20261001` liveness backfill; `20260819` onboarding overload fix; `20261004*`/`20261108120000` device binding set; `20261108100000`, `20261109*` PIN set | `supabase/migrations` | installed | committed | yes | INSTALLED (liveness backfill set `selfie_verified` true for every pre-existing profile: grandfathering) |
| `20261118100000_kyc_atomic_decision` (+ `.down`) | `supabase/proposed` (main tree only) | NOT installed (`apply_kyc_decision` absent; kyc_actions has 7 columns, 0 rows) | **untracked** | **absent** | DEFERRED (D-MF-42/D-MF-37); valid; sha256 `b2533add8bc51f273cd68e4f1f73a70db98565ff245f4f873a639f33615cbc62` (down `a2d53dfae3203c2624a7f69ed0ae00fa690cd17e1fa6472afcbcbc4d58522d99`) |
| `20261118100500_kyc_direct_write_lock` (+ `.down`) | same | NOT installed (service_role still holds UPDATE on profiles and kyc_profiles) | **untracked** | **absent** | DEFERRED; must follow the route change; sha256 `7232f0554a20fde7836f7a9338b2ffc39c631e3992ccbd6f266f0ad63c7d2b49` (down `aa3a77cf932340357096d23d2409eb5140d35066ce1a62369630f58aef2e7169`) |
No migration was created, installed or repaired in Stage 1.

## 2. The deferred pair: validity, dependencies, conflicts
- **Still valid:** yes. The defect it fixes is unchanged in code (four unchecked dual-write sites: `auth.ts` verify branch and sanctions-hold branch; `admin.ts` approve and reject) and in data (3 mock-verified profiles with tier 1 in `kyc_profiles` and tier 0 in `profiles`, created 2026-07-15, no transactions).
- **Superseded:** no. `identity_claims` solved uniqueness, a different problem. `create_user_onboarding` writes the initial tier-0 rows only.
- **Why not installed:** D-MF-37 never approved (route plan was "not ready", revised Day 8, not approved); D-MF-42 deferred KYC as a separate workstream; the lock must never precede the route change (silent failure of the four sites).
- **Dependencies:** `kyc_actions`, `kyc_profiles`, `profiles` exist. The function adds five audit columns and a unique index to `kyc_actions`, one SECURITY DEFINER function (service_role only); the lock revokes table-level UPDATE on `profiles`, re-grants every other column (columns added later are not writable until granted).
- **Other tier writers that the lock would affect:** only the four route sites; `create_user_onboarding` and `delete_user_account` are SECURITY DEFINER (run as owner); `financial_integrity_report` and `ops_growth` only read.
- **Possible conflicts:** none found with installed migrations; the OW-69 test script assumes the profiles shape of 2026-11-18 (later migrations did not add profile columns that matter, to be re-confirmed in the disposable re-test); the lock computes the column list at apply time.
- **Existing data:** neither file changes rows; the function adds a repair path (`sync_profile`) for the 3 divergent profiles (LR-021, requires founder approval).
- **Rollback:** both have `.down` files; tested in the OW-69 run (R1 audit columns kept if decisions exist, P6 lock rollback).

## 3. OW-69 evidence and reproducibility
Result file: 45 PASS, 0 FAIL, 2026-11-18, sections: legacy defect, atomic function, idempotency, no downgrade, sanctions hold/reject, authorisation, failure rollback, concurrency, F17 monitor, lock, rollback. The script needs local PostgreSQL and a template database `opfund_verify_w` (clones to `opfund_verify_w26`) that is not part of the repository, and it leaves a database behind (the founder rule requires approval to delete local databases). **Not reproduced in Stage 1.** Applicability to the current baseline is plausible (functions touch only profiles, kyc_profiles, kyc_actions) but UNPROVEN until re-run on a restore of the current backup (KYC-23). The tests do not cover the route sites; the route plan's tests K1-K11 do not exist yet.

## 4. Code inventory by status
| Area | Status |
|---|---|
| Identity uniqueness registry and review route (`identityClaims.ts`, `adminRecovery.ts`) | IMPLEMENTED, database-verified; routes unit-tested |
| `verify-identity` / `verify-liveness` / `set-pin` ordering | IMPLEMENTED, isolated-test verified (189 passes) and Stage 4 hosted mock run |
| Atomic KYC decisions | NOT in code (migration pair only; routes unchanged) |
| Real VFD KYC / liveness / image match | NOT implemented (throws) |
| Sanctions screening | mock only |
| Liveness thresholds and attempt contract (`livenessAttempt.ts`) | PREPARED, NOT WIRED |
| KYC attempt records / escalation to the provider | NOT implemented (tables exist, unused) |
| Verified-name protection | NOT implemented |
| Keyed hashing, retention, access logging | NOT implemented |
| Financial Identity verified-facts section | IMPLEMENTED, isolated-test verified |
| Referral reward on `kyc_verified` | IMPLEMENTED, atomic and keyed per referral (`postOperatingCreditResilient`), but INACTIVE: the active reward policy trigger is `first_contribution` |
| Reminders and sanctions re-screening jobs | IMPLEMENTED; scheduler not running on Chiuba-dev |

## 5. Preservation risk (KYC-22)
The pair, its rollbacks, the OW-69 spec, the Day 8 plan and the OW-69 test script and result are untracked in the main tree and absent from the integration branch. Nothing is lost today; they are not under version control. No commit is made in Stage 1 (read-only); committing them is a recommended Stage 2 housekeeping step requiring approval.
