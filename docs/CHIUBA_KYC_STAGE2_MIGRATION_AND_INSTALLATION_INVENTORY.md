# KYC Stage 2 gap 5 — consolidated migration and installation inventory (2026-11-30; NOTHING INSTALLED)

Hosted state checked read-only today: Chiuba-dev `pjvspgmciblnmmulkena`, history 255 rows, latest `20261201100000`; none of the three KYC versions present; `apply_kyc_decision` absent; `kyc_actions` has 7 columns; index `events_identity_once_per_user` absent. `db push` is not used; history rows are recorded individually with `supabase migration repair --status applied <version>` from an isolated workdir after each file's own checks (the Session B method).

## 1. Files, hashes, state
| Order | Migration | Rollback | SHA-256 (migration / rollback) | Hosted state | Stage |
|---|---|---|---|---|---|
| 1 | `20261118100000_kyc_atomic_decision.sql` | `.down.sql` | `b2533add8bc51f273cd68e4f1f73a70db98565ff245f4f873a639f33615cbc62` / `a2d53dfae3203c2624a7f69ed0ae00fa690cd17e1fa6472afcbcbc4d58522d99` | ABSENT | Stage 2 (A-1) |
| 2 | `20261202100000_identity_event_once.sql` | `.down.sql` | `d65a75e71c5a4e506730137eec4926003a6413d9ad12504a1cfd838f93b8d9fc` / `b8d2e9f3f517d62f4c8b5ec6c3c591a31f11a9068eb834874517319a24d171c7` | ABSENT | Stage 2 (A-10) |
| 3 (later) | `20261118100500_kyc_direct_write_lock.sql` | `.down.sql` | `7232f0554a20fde7836f7a9338b2ffc39c631e3992ccbd6f266f0ad63c7d2b49` / `aa3a77cf932340357096d23d2409eb5140d35066ce1a62369630f58aef2e7169` | ABSENT | NOT Stage 2 closure; after A-9 and A-11 (A-7) |
All six files are in `C:\Users\DELL\chiuba\supabase\proposed` (main tree, untracked, absent from the integration branch: KYC-22). Hashes re-verified today. The version numbers of files 1 and 3 sort before the latest hosted version (`20261201100000`); this is the same situation as the already installed Session B migration (`20261118110500`) and is handled the same way (individual execution then a history repair row), not by `db push`.
No additional migration is required for Stage 2. The KYC-24 change (D-K13) is code only; the profile repairs (A-5) use the function of migration 1; the conflict resolutions (A-6) use the already installed `resolve_identity_conflict`; none creates a migration. The "partially applied" category: none; each file is wholly absent.

## 2. Required execution order and dependencies
1. Backup gate, then migration 1 (function), then its post-checks.
2. A-9: bounded real-route check (synthetic accounts, mock provider) that uses the installed function.
3. Migration 2 (index) with its post-checks (may be run in the same session as 1 if you prefer; running it before 1 would not fail but would pre-empt the code path being verified).
4. A-5 (profile repairs) only AFTER migration 1 and AFTER D-K13; A-6 any time after approval (independent of migrations).
5. A-11 delete the fallback only after steps 1 to 3 pass; A-7 (lock) only after A-11 and F17 stable.
Dependency on historical repairs: none of the migrations depends on A-5 or A-6; A-5 depends on migration 1. Migration 2 refuses to run if duplicate identity events exist (none today).

## 3. Preconditions and post-installation checks
| Migration | Preconditions | Post-installation checks | Rollback |
|---|---|---|---|
| 1 | exact file and hash; target is Chiuba-dev; fresh verified backup; history still 255 rows and no function (re-checked immediately before) | function present and SECURITY DEFINER; EXECUTE for service_role only (not anon, authenticated); `kyc_actions` gains 5 columns and the unique index; no row changed anywhere; anon and authenticated still hold no privilege on the 18 KYC tables; history row recorded only after these pass | `.down.sql` drops the function; audit columns stay if decisions exist |
| 2 | exact file and hash; 0 duplicate identity events (the file itself checks); backup as above | index present; a second identity event for one customer is refused; `account_created` and `kyc_approved` unaffected; nothing else changed; history row after the checks | `.down.sql` drops the index |
| 3 (later) | routes live and exercised, fallback deleted, F17 stable, the column list recomputed | service_role cannot update `profiles.kyc_tier` or `kyc_status`; other profile columns still writable; the function still works | `.down.sql` restores direct writes |

## 4. Backup and recovery
BKP-2026-11-30-02: staged at `C:\Users\DELL\chiuba-backups-staging\2026-11-30_pre-KYC-A1\`, outside the three-folder retention root (root unchanged: OW90, PILLAR3, SESSION-B). Encrypted SHA-256 `faed583c4b62c5fadded3d386a53931578184e4570e3fc4cb6608e0ea9636add` re-verified today (equals the recorded file); decrypted-stream hash `d9597a68bdb77804a3a0534185269c386260fdb2f27ec9c6e12647325b64d1b5` and 195 table-data entries verified when it was taken; 351,482 rows, history 255 equal to live at that time. Backup availability is NOT installation approval. Recovery: restore into a disposable database only; Chiuba-dev is never restored over. Passphrase custody remains the open pre-launch item (D-MF-61). If any hosted change happens between this backup and installation, re-check or retake.

## 5. Related records
Findings: FI-013, FI-026 (migrations 1 and 2), OW-69 and the lock (migration 3); decisions D-S2-1, D-K13; approvals A-1, A-5, A-6, A-7, A-9, A-10, A-11 in the approval register.

## Update 2026-11-30 (execution)
| Order | Migration | Hosted state now | Evidence |
|---|---|---|---|
| 1 | `20261118100000_kyc_atomic_decision.sql` (sha `b2533add…cbc62`) | **INSTALLED and history recorded** (history 256, one row) | `CHIUBA_KYC_STAGE2_A1_INSTALLATION_EVIDENCE.md` |
| 2 | `20261202100000_identity_event_once.sql` | ABSENT, ready, awaiting its own approval (D-A10) | `CHIUBA_KYC_STAGE2_PACKAGES_3_TO_9_RECORD.md` |
| 3 | `20261118100500_kyc_direct_write_lock.sql` | ABSENT, deferred recommendation (D-A7) | same |

## Update 2026-11-30 (sequential execution)
| Order | Migration | sha256 | Hosted state |
|---|---|---|---|
| 1 | `20261118100000_kyc_atomic_decision.sql` | `b2533add…cbc62` | INSTALLED, history recorded |
| 2 | `20261202100000_identity_event_once.sql` | `d65a75e71c5a4e506730137eec4926003a6413d9ad12504a1cfd838f93b8d9fc` | **INSTALLED**, history recorded once; rollback `b8d2e9f3…171c7` not executed |
| 3 | `20261202110000_claim_identity_same_user_race.sql` (NEW, A-9 finding KYC-28) | `bfbf40241cc158a9571050325831ca821449d4a17029b78dce61d81ddf516e18` (rollback `4466fc15…1182`) | ABSENT; tested on the local restore; awaiting D-A12 |
| 4 | `20261118100500_kyc_direct_write_lock.sql` | `7232f0554a20fde7836f7a9338b2ffc39c631e3992ccbd6f266f0ad63c7d2b49` | ABSENT; deferred (D-A7) |
Hosted history now 257 rows (255 at the A-1 backup, +A-1, +A-10). Backup BKP-2026-11-30-02 row counts equalled live before A-10 (195 tables, 351,482 rows).

## Update 2026-11-30 (final defect correction)
| Order | Migration | Hosted state |
|---|---|---|
| 1 | `20261118100000_kyc_atomic_decision.sql` | INSTALLED (history recorded) |
| 2 | `20261202100000_identity_event_once.sql` | INSTALLED (history recorded) |
| 3 | `20261202110000_claim_identity_same_user_race.sql` sha256 `bfbf40241cc158a9571050325831ca821449d4a17029b78dce61d81ddf516e18`, rollback sha256 `4466fc156dd17e512a464e9372898d0151f539b064ad452407f44de9f9c61182` | **INSTALLED** (history recorded once); rollback not executed |
| 4 | `20261118100500_kyc_direct_write_lock.sql` | ABSENT, deferred (D-A7) |
Hosted history: 255 at the A-1 backup; 256 after A-1; 257 after A-10; 258 after KYC-28. Latest backup BKP-2026-11-30-03.
