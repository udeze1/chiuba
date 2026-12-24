# KYC Stage 2 — migration readiness and outstanding approval register (2026-11-30)

Nothing below was installed, repaired, staged or committed. `db push` was not used. Chiuba-dev history: 255 rows, `apply_kyc_decision` absent, `kyc_actions` 0 rows.

## 1. Is the deferred pair still required?
| File | Still required | Why | Status |
|---|---|---|---|
| `20261118100000_kyc_atomic_decision.sql` (+ `.down.sql`) | YES | the routes now call `apply_kyc_decision`; until it is installed they run the checked, NON-atomic fallback; FI-013 cannot be CLOSED without it | READY FOR APPROVAL (installation) |
| `20261118100500_kyc_direct_write_lock.sql` (+ `.down.sql`) | YES, LATER | closes direct tier writes by the service key; must follow the routes being live on a running backend and F17 staying at 0; never first | NOT READY: depends on deployed routes and a hosted run; recompute the column list at apply time |

## 2. Pre-install checklist for the function migration (all must be true; each step needs the founder's explicit approval)
| # | Item | State today |
|---|---|---|
| 1 | Exact filename | `20261118100000_kyc_atomic_decision.sql` |
| 2 | Full SHA-256 | `b2533add8bc51f273cd68e4f1f73a70db98565ff245f4f873a639f33615cbc62` (rollback `a2d53dfae3203c2624a7f69ed0ae00fa690cd17e1fa6472afcbcbc4d58522d99`) |
| 3 | Target and method | Chiuba-dev `pjvspgmciblnmmulkena` only; `supabase db query --linked -f <file>` (own transaction, lock timeout 5 s), then `supabase migration repair --status applied 20261118100000` from an isolated work directory; no `db push` |
| 4 | Dependencies | `kyc_actions`, `kyc_profiles`, `profiles` exist; no other migration required; additive: five audit columns and a unique index on `kyc_actions`, one SECURITY DEFINER function (service_role only) |
| 5 | Verified against the current schema | yes: OW-69 on a restore of the 2026-11-29 backup: 44/45 with the explained M1; contract check against the routes: match |
| 6 | Fresh verified backup | REQUIRED before installation and not yet taken: BKP-2026-11-30-01 (staged) predates the fixture group and the Stage 2 work; take a new encrypted backup immediately before (three-folder retention rule: replacement of one retained folder needs a decision) |
| 7 | Expected effects | `apply_kyc_decision` exists and is executable by service_role only; `kyc_actions` gains 5 columns and a unique index; no row in any table changes; routes switch from the fallback to the function |
| 8 | Post-install checks | catalog (function, ACL, columns, index); anon and authenticated cannot call it; one synthetic verification and one admin approve through the real routes with the Stage 4 synthetic accounts and mock provider; F17 unchanged at 228 (225 seeds + 3 historical); history row recorded only after the checks pass |
| 9 | Rollback | `.down.sql` drops the function; audit columns are kept if decisions exist |
| 10 | Frozen-area approval | the route changes are in frozen Auth/KYC code: commit approval needed |
Approval statement (not given): "I approve installing 20261118100000_kyc_atomic_decision.sql (SHA-256 b2533add8bc51f273cd68e4f1f73a70db98565ff245f4f873a639f33615cbc62) on Chiuba-dev (pjvspgmciblnmmulkena) individually, after a fresh verified backup, with the checks in section 2 of the migration readiness register, and then recording the history row; no lock, no db push, no repair of any profile."

## 3. Outstanding approvals (none requested yet; none assumed)
| ID | Operation | Needs |
|---|---|---|
| A-1 | install the function migration (above) | exact approval statement + backup |
| A-2 | commit the Stage 2 code (kycDecision.ts, auth.ts, admin.ts, two test files) to the integration branch | approval of the exact file list (manifest) |
| A-3 | commit the KYC package (pair, evidence, audit documents) to version control | approval of the exact manifest |
| A-4 | add `tests/auth/kyc-admin-decision.isolated.test.ts` to `tests/isolation-manifest.json` | approval (config file) |
| A-5 | `sync_profile` for the 3 historical divergent profiles (LR-021) | approval after A-1; 3 audited calls |
| A-6 | resolve the 7 historical conflict cases (proposal in the uniqueness report) | approval; needs an authorised reviewer identity |
| A-7 | the lock migration | later; after routes live, F17 stable |
| A-8 | delete local disposable databases left by testing (at least `opfund_verify_bkp_sb`) | explicit approval per database (founder rule) |
| A-9 | a hosted run of the routes through the real device flow with the mock provider after A-1 | approval of the bounded test (synthetic accounts) |

## 4. Order that is safe
A-3 and A-2 (preserve and review) then fresh backup then A-1 then A-9 (verification) then A-5 and A-6 then, much later, A-7. Nothing here touches Trust, tier limits, BVN-or-NIN, the ₦230 package or the active first-contribution referral policy.

## Addendum (2026-11-30, completion pass)
- **A-1 backup requirement: SATISFIED for preparation.** BKP-2026-11-30-02 taken and verified, staged outside the retention root at `C:\Users\DELL\chiuba-backups-staging\2026-11-30_pre-KYC-A1\` (encrypted SHA-256 `faed583c4b62c5fadded3d386a53931578184e4570e3fc4cb6608e0ea9636add`; decrypted-stream hash equals the recorded `d9597a68bdb77804a3a0534185269c386260fdb2f27ec9c6e12647325b64d1b5`; 195 table-data entries; 351,482 rows and 255 history rows equal live at 13:04 UTC 2026-11-30; no plaintext on disk). The retention root still holds exactly OW90, PILLAR3 and SESSION-B; the staging area holds two folders (STEP6 and KYC-A1). Taken before the final Stage 2 hosted state could change; re-check "history 255, no function" immediately before installing. The founder's approval for the A-1 statement is still required.
- **A-10 (new): install `20261202100000_identity_event_once.sql`** (sha256 `d65a75e71c5a4e506730137eec4926003a6413d9ad12504a1cfd838f93b8d9fc`; rollback `b8d2e9f3f517d62f4c8b5ec6c3c591a31f11a9068eb834874517319a24d171c7`): one partial unique index; refuses on duplicates (none among real aggregates); no other change; installable in the same session as A-1 after A-1's checks. Not installed.
- **A-11 (new): delete the non-atomic fallback** (`legacyDecision`) after A-1 and A-9 pass; precondition for A-7.
- **D-S2-1 (new, founder confirmation requested):** the fallback is restricted to `APP_ENV=development` and fails closed elsewhere (already in the working tree).
- Exact records for A-4, A-5, A-6, A-7, A-10: `CHIUBA_KYC_STAGE2_REPAIR_AND_APPROVAL_PLANS.md`.
