# KYC Stage 2 — OW-69 implementation and verification evidence (2026-11-30)

## 1. What OW-69 was designed to fix, and what now implements it
Design: one database function `apply_kyc_decision` (migration `20261118100000`, sha256 `b2533add8bc51f273cd68e4f1f73a70db98565ff245f4f873a639f33615cbc62`) plus a later lock (`20261118100500`, `7232f0554a20fde7836f7a9338b2ffc39c631e3992ccbd6f266f0ad63c7d2b49`) so that tier and status can only change through the function. Application side (this stage): `lib/kycDecision.ts` and the four route sites (see the FI-013 evidence). The function is still NOT installed on Chiuba-dev (history 255 rows, no `apply_kyc_decision`).

## 2. Re-validation against the CURRENT schema (not the 2026-11-18 template)
`evidence/money_movement_closure/ow60_followup_2026-11-17/ow69_kyc_atomic_tests_current_baseline.sh` is the original script with only the database selection changed (it no longer clones or drops a database; it runs on `opfund_verify_bkp_sb`, a local disposable restore of the 2026-11-29 backup: full Chiuba-dev schema and data, 9,688 profiles, 195 tables). Command: `bash ow69_kyc_atomic_tests_current_baseline.sh` (local PostgreSQL 17 on 127.0.0.1:5432). Result file: `ow69_kyc_atomic_tests_current_baseline_result.txt`.
**Result: 44 PASS, 1 FAIL of 45 (first run).** The single FAIL is `M1`: "divergence count across all fixture users after the tests (F17 predicate), expected 0, got 228". Cause: the old template contained only fixture users; the real restore carries the known Chiuba-dev divergences. Classification of divergent users on that database after ALL tests: 225 ZZ_TEST seeds, 3 historical mock profiles, and 1 test fixture user created deliberately by assertion P6 (a direct write after the lock rollback). **No divergence was created by any decision call** (E1-E4 failure and timeout rollbacks, G1 ten concurrent verifications, G2 five approves racing five rejects). So the function behaves on the current schema; M1's expected value must be scoped to fixture users in any future run (KYC-23 follow-up).
All other sections pass unchanged: legacy defect demonstrated (L1, L2), repair via `sync_profile` (A1-A3), success, idempotency and no downgrade (B1-B4), sanctions hold and reject (C1, C2), authorisation and validation (D1-D9, including anon and authenticated refused and a non-uuid organisation id failing loudly), full rollback on either write failing or a database timeout (E1-E4), concurrency (G1, G2), phase 2 lock and rollback (P1-P6), function rollback keeping audit columns (R1).

## 3. Additional checks added in Stage 2
| Check | Result | Evidence |
|---|---|---|
| Route RPC contract equals the function signature | 7 parameters, same names and count; actions identical | `kyc_stage2/rpc_contract_check.txt` |
| Disposable database restored after the run | function absent, anon and authenticated hold no privilege on 8 KYC tables, service_role UPDATE on `profiles.kyc_tier` restored | same file |
| FI-014 on Chiuba-dev after Stage 2 | anon and authenticated: 0 of 18 KYC-related tables with any privilege; hosted history 255, no function, 0 kyc_actions | same file |
| Route-level tests (stub database mirroring the function contract) | 11 new self-serve tests and 11 admin tests pass; 10 of 11 new self-serve tests fail against the original route | FI-013 and FI-026 evidence documents |
| Type check | `tsc --noEmit` exit 0 | run after every change |

## 4. Mapping to the Day 8 required tests K1-K11
| Test | Covered by | Level |
|---|---|---|
| K1 success | self-serve success test; admin approve test; B1 | route (stub) and function (real PostgreSQL) |
| K2 either write fails | E1, E2 (function); route: failed decision then retry | function real; route stub |
| K3 replay of the same key | B2; admin replay test; self-serve repeat test | both |
| K4 crash between commit and emit | crash-gap test | route (stub) |
| K5 admin double click (same and different ids) | admin same-key and stable-key tests; G2 | both; "different ids on an already approved user" returns a second audited decision (not `already_verified`): approve is allowed to repeat with a new id (design of the function), see limits |
| K6 sanctions hold | route test; C1 | both |
| K7 `diverged_needs_sync` | route tests (self-serve 409, admin 409); A1 | both |
| K8 admin tier 2 then self-serve | B4 | function |
| K9 non-uuid organisation id | route test; D9 | both |
| K10 unauthorised caller | admin permission test; D1, D2 | both |
| K11 F17 after live use | M1 (scoped) | function, disposable |

## 5. Limits and what remains unverified
- The function is verified on a RESTORE of Chiuba-dev, not on Chiuba-dev; the routes have not run against a real database (GoTrue is required by `verify-identity`); the stub mirrors the contract only.
- A fresh admin approve with a NEW request id on an already approved customer writes a second audited decision (by design); a stricter "already approved at this tier" no-op is not part of the migration.
- Status: OW-69 IMPLEMENTED — NOT VERIFIED on Chiuba-dev (database-verified on a disposable restore; route-level verified with a stub; hosted installation and a run through the real routes pending approval).

## Addendum (2026-11-30, completion pass): the final 45/45 and the run history
Result files in `evidence/money_movement_closure/ow60_followup_2026-11-17/`: `ow69_kyc_atomic_tests_current_baseline_result_v1_44of45.txt` (first run; M1 only), `..._v2_rerun_keys_collided_28of45.txt`, `..._v3_44of45_E3_key_reused.txt`, `..._v4_42of45_leftover_zz_slow_function.txt`, and the final `ow69_kyc_atomic_tests_current_baseline_result.txt` = **45 PASS, 0 FAIL**. Script versions: `ow69_kyc_atomic_tests_current_baseline.v1_unscoped.sh` (first) and the current script. Corrections to the script (re-run artefacts, not code defects): per-run idempotency keys (a same-key call is a correct replay), `create or replace` for the helper function, and M1 rewritten as "no NEW divergence: the count must equal the count taken before any test" (M1 still fails on any new divergence; historical rows untouched). A first run on a fresh restore gave 44/45 for M1 only; a fresh-restore 45/45 would need a new local database (approval).
