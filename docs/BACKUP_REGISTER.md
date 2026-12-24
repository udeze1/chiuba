# CHiUBA permanent database backup register

Standing requirement (founder, 2026-11-27): **no migration or material database/schema write against any Chiuba environment may proceed without a fresh, verified, encrypted, independently stored manual backup recorded here first.** Chiuba-dev on Supabase stays the working database; Supabase Pro backups/PITR are not purchased for development, so these manual backups are the recovery point. Procedure: `docs/BACKUP_AND_RECOVERY_RUNBOOK.md` section 0.

This register holds metadata only. Dumps, passphrases, connection strings and credentials never go in Git or evidence documents.

## Entries

### BKP-2026-11-27-01 — pre-OW-90 (taken before the first OW-90 migration)

| Field | Value |
|---|---|
| Taken (UTC) | 2026-11-27 19:36:40 (dump 226 s), project `pjvspgmciblnmmulkena` (Chiuba-dev, Postgres 17.6) |
| Database state at backup | migration history 246 rows, latest `20261128120000`; `20261119100000`, `20261129100000`, `20261104110000` absent; float counter −578,079; 1,312 liquidity events; 19,062 ledger entries; 16,234 transactions; 12 `scheduler_runs` stuck `running` |
| Method | `pg_dump -Fc -Z 6 --role postgres --schema=public --quote-all-identifiers` (client 17) over the short-lived CLI login credential (`supabase db dump --linked --dry-run`, held in memory only, never printed), one connection |
| Contents | public schema: 193 tables, 351,151 rows, 224 functions, 139 triggers, 625 indexes, 725 constraints, 363 policies; migration history (246 versions, JSON); source fingerprint (per-table counts, catalog counts, role names (16) and extension names/versions (6)) |
| NOT contained | `auth` schema (users, hashes: not readable by the temporary role), **Storage object contents** (see Storage requirement), role passwords, project settings and secrets, the `supabase_migrations` table as SQL (exported as JSON instead) |
| Dump SHA-256 (inner) | `eed8e02035c3aac82e803eaae7fbf36160b6fd894f2dd7eb0858719b9d50b140` |
| Encrypted file | `chiuba-dev-public-20261127T193640Z.bundle.tar.gpg`, 27,081,139 bytes, GnuPG symmetric AES-256 |
| Encrypted SHA-256 | `406a0fee846d781befd2555b4574646841d5e7c008b81f052bd2dd85dec24b37` |
| Location 1 (laptop) | `C:\Users\DELL\chiuba-backups\2026-11-27_pre-OW90\` |
| Location 2 (independent) | Personal OneDrive cloud, `ChiubaBackups\2026-11-27_pre-OW90\`. **Round trip verified**: the file was made online-only, re-downloaded from the cloud and its SHA-256 matched the recorded value |
| Passphrase | `C:\Users\DELL\chiuba-backup-secrets\ow90_2026-11-27.pass` (laptop only). **GAP: a single copy.** If the laptop is lost the cloud copy cannot be decrypted. Founder action: put the passphrase in the password manager with a named custodian. Not placed in any cloud service by the engineer |
| Export check | exit 0, 0 bytes of stderr, 28,357,522-byte dump, `pg_restore -l` lists 193 `TABLE DATA` entries |
| Restore test | **PASS, 2026-11-27**, from the decrypted copy into a new disposable local database (never Chiuba-dev): 193/193 tables, **351,151/351,151 rows identical** to the fingerprint; functions/triggers/indexes/constraints/policies equal (224/139/625/725/363); float counter, event/ledger/transaction counts and stuck rows identical; `UPDATE` and `DELETE` on `ledger_entries` still refused. Only message: `schema "public" already exists`. Evidence: `docs/evidence/money_movement_closure/ow60_followup_2026-11-17/ow90_backup_evidence/` |
| Restore-test limits | logical restore with stub `auth` and no Supabase-managed schemas; proves the application data and its protections restore, not that users could log in |
| Status | VERIFIED. Retained as the recovery point until the next verified backup; never deleted when superseded |

### BKP-2026-11-27-02 - Storage objects (taken 2026-11-27, same database state as BKP-01)

| Field | Value |
|---|---|
| Scope | all 4 buckets of Chiuba-dev Storage: `statements` (2 objects, 3,759 bytes, generated statement exports), `ticket-attachments` (21 objects, 10,000,190 bytes, PNG/PDF support attachments), `avatars` (0), `identity-documents` (0). Total **23 objects, 10,003,949 bytes**, equal to the database listing (`storage.objects`) in count and size |
| Method | read-only download through the Storage API (service key read in-process from backend/.env, never printed); per-object SHA-256 in an inventory (`ow90_backup_evidence/storage_inventory.json`, paths and hashes only); tar, then GnuPG AES-256 with the same passphrase file |
| Encrypted file | `chiuba-dev-storage-20261127.tar.gpg` (17,819 bytes; the test images compress heavily), SHA-256 `2eef12816dbcd72d6fa5843e2f2406d96232e873122594c74c30dc7b9416ca52` |
| Locations | laptop `C:\Users\DELL\chiuba-backups\2026-11-27_pre-OW90\` and personal OneDrive `ChiubaBackups\2026-11-27_pre-OW90\` (the small file's cloud copy was not separately re-downloaded; the 27 MB database bundle was) |
| Verification | decrypted and every one of the 23 objects re-hashed: 23 match, 0 mismatch |
| Restore procedure | decrypt, extract, re-upload each file to the same bucket and path with the Storage API (or dashboard), compare SHA-256 with the inventory. Not rehearsed against Chiuba-dev (never restore over it); rehearse into a disposable project when one exists |
| Classification | synthetic test data on a development project; the same procedure applies once real customer files exist (identity documents then need the strictest handling) |
| Status | VERIFIED (integrity); Storage restore not rehearsed |

## Policy note (2026-11-28)
The blanket custody requirement is superseded for ordinary Chiuba-dev verification by the revised policy in `BACKUP_AND_RECOVERY_RUNBOOK.md` section 0.1 (D-MF-58). Custody below stays OPEN and is a pre-launch item; it is not claimed complete.

### BKP-2026-11-28-01 - pre-OW-94 (taken before the OW-94 option B hosted installation; streamed, no plaintext dump on disk)

| Field | Value |
|---|---|
| Taken (UTC) | 2026-11-28 08:05:44 (dump 477 s), project `pjvspgmciblnmmulkena` (Chiuba-dev, Postgres 17.6) |
| State at backup | migration history 248, latest `20261129100000`; float counter -578,579; mirror 19; 1,313 liquidity events; 19,063 ledger entries; 16,235 transactions; outbox 1 (blocked); 12 scheduler rows stuck `running` (untouched) |
| Method | `pg_dump -Fc -Z 6 --role postgres --schema=public --quote-all-identifiers` piped through `tee` (stream sha256) straight into GnuPG symmetric AES-256 with a passphrase FILE; credential from `supabase db dump --linked --dry-run` held in memory only; exit codes 0/0/0; 0 stderr bytes |
| Contents | public schema: 195 tables, 351,185 rows, 236 functions, 142 triggers, 631 indexes, 734 constraints, 365 policies; history JSON; fingerprint. NOT contained: auth schema, Storage object contents (BKP-2026-11-27-02 covers the 23 objects, unchanged since), role passwords, project secrets |
| Encrypted file | `chiuba-dev-public-20261128T080533Z.dump.gpg`, 27,045,621 bytes, sha256 `4a42421e63df2751e184dcf86ae19be598f78da07d6a81f4172c3a22e838b603` |
| Plain stream sha256 | `558e2c82c0734751e94755e7cfbcfad7c3108d92f5026b1e769bf932a0f20246` (the decrypted stream re-hashed to the same value without writing plaintext) |
| Locations | laptop `C:\Users\DELL\chiuba-backups\2026-11-28_pre-OW94\`; personal OneDrive `ChiubaBackups\2026-11-28_pre-OW94\` (hash equal at copy time; synced; now online-only). **Cloud round-trip re-read NOT achieved: the re-download failed with "cloud sync provider failed ... low system resources" because C: had about 64 MB free. Retry when space allows** |
| Passphrase | same file as BKP-2026-11-27-01 (laptop only); custody still OPEN (pre-launch item, D-MF-58) |
| Table inventory | `pg_restore -l` from the decrypted stream: 195 TABLE DATA entries = 195 source tables (193 before plus the two OW-90 tables) |
| Source evidence | `.fingerprint.json` (per-table counts, catalog counts, roles, extensions, storage), `.migration-history.json`. Differences from BKP-2026-11-27-01 are fully explained: +1 withdrawal's rows (transactions, ledger_entries, liquidity_events, payment_references, transaction_attempts, settlement_reserves, events, audit_logs +4, provider_interactions +4, metrics and history rows, operational_outcomes, trust history) and the two new OW-90 tables (outbox 1 row); catalog +12 functions, +3 triggers, +6 indexes, +9 constraints, +2 policies = the OW-90 objects |
| Restore test | **schema-only PASS** into the NEW disposable local database `ow94_bkp_schema_check_1` (never Chiuba-dev): 195 tables, 236/142/631/734/365 equal to the source fingerprint, OW-90 objects present, OW-94 wrapper absent (as expected); only message `schema "public" already exists`. **Full data restore NOT performed** (needs an estimated 150-200 MB; disk). The database is KEPT (deletion needs separate approval). Evidence: `ow94_bkp_schema_restore_check.txt` |
| Status | VERIFIED for the OW-94 development gate (checksums, decrypt-stream, inventory, fingerprint, schema restore); cloud round-trip and full data restore OPEN |

## Passphrase custody (status 2026-11-27)
Single copy: `C:\Users\DELL\chiuba-backup-secrets\ow90_2026-11-27.pass` (laptop only). **BLOCKED - FOUNDER ACTION REQUIRED.** The engineer cannot verify a password-manager entry and has deliberately not placed the passphrase in any cloud service. Until the founder confirms (a) it is stored in an approved password manager, (b) a named second custodian can retrieve it independently of this laptop, and (c) a test retrieval succeeded, **both encrypted backups are recoverable only while this laptop and its secrets folder survive.** Access today: the laptop user only. Recovery once custody is confirmed: retrieve the passphrase from the manager, `gpg --batch --pinentry-mode loopback --passphrase-file <file> -d <backup>.gpg`, verify the inner checksum from this register, restore per runbook section 3.

## Storage objects (separate requirement; first export now done, see BKP-2026-11-27-02)
Chiuba uses Supabase Storage: buckets `statements` (2 objects), `ticket-attachments` (21 objects, ~10 MB), `avatars` and `identity-documents` (0 objects). A database dump does not contain them. They hold generated statements and support attachments (regenerable or customer-supplied). **Requirement:** export and encrypt the Storage objects (`scripts/backup/chiuba-backup.js` storage component) on the same cadence, and before any change that touches Storage or its policies. **Status for BKP-2026-11-27-01: superseded by BKP-2026-11-27-02.** Last Storage export on record: 2026-10-27 (encrypted, laptop only).

## Historical audit (what existed before this register, 2026-11-27)
- 2026-10-26: public-schema dump of Chiuba-dev (25 MB, restore-tested locally), encrypted copies 2026-10-27 incl. a Storage archive; laptop only, no off-machine copy; now a month stale (hosted has had many migrations since).
- Many pre-change JSON table exports and local rehearsal dumps (`chiuba-tools/backups`, 2026-11-05 to 11-16): scoped to specific tables or to local databases, not complete hosted backups.
- `scripts/backup/hosted_logical_backup.sh` existed but had never been run; no pgpass file exists.
- No restore of any backup into a disposable database had been recorded for a hosted dump after 2026-10-26.
- Supabase `backups: []` is the managed-backup status only; it never reflected these manual backups.


**BKP-2026-11-28-02 (2026-11-28, pre-Pillar-3 hosted install):** one encrypted `.dump.gpg` of Chiuba-dev public schema, 27,046,404 bytes; encrypted SHA-256 `e27bcaba...814e` and decrypted-stream SHA-256 `84175aec...9789` both verified; `pg_restore -l` OK (2,759 lines); fingerprint: history 249, ledger 19,063, transactions 16,235, float counter -578,579. Folder chiuba-backups/2026-11-28_pre-PILLAR3. Not restore-tested in full. Newest three kept.


**Founder decision 2026-11-29 (Stage 4 Session A):** independent backup custody is temporarily WAIVED for Chiuba-dev development data only; it does not apply to production, customer funds or launch readiness; independent recovery access remains MANDATORY before launch (D-MF-61 stays a launch blocker). Backup Option 1 selected: BKP-2026-11-28-02 retained as current; no fourth backup; no backup folder deleted. Restore test PASSED (CHIUBA_STAGE4_SESSION_A_RESTORE_TEST_EVIDENCE.md). No migration approved yet.


**2026-11-29:** disposable database opfund_verify_s4a_restore dropped on founder approval (restore-test evidence preserved in CHIUBA_STAGE4_SESSION_A_RESTORE_TEST_EVIDENCE.md and docs/evidence/.../stage4_session_a/). Backup folders unchanged.


**2026-11-29:** disposable database opfund_verify_m2_review dropped on founder approval; backup folders unchanged.


**2026-11-29:** two disposable review databases (opfund_verify_m345_review, opfund_verify_m345_full) exist awaiting founder drop approval; restore of BKP-2026-11-28-02 used again (no new backup, folders unchanged).


**2026-11-29:** a fresh backup for Session B (BKP-2026-11-29-01) is proposed but NOT created: awaiting the founder retention decision (delete exactly 2026-11-27_pre-OW90 after verification, or keep four folders). Disposable DBs opfund_verify_m345_review and opfund_verify_m345_full dropped on approval; backup folders unchanged.

### BKP-2026-11-29-01 - pre-Session-B (taken 2026-11-29 21:59 UTC, after Session A)
Encrypted database dump `chiuba-dev-public-20261129T215553Z.dump.gpg` (27,050,870 bytes, SHA-256 `b36dd66eee4ac394c5f56dfe760b9d4c4afdd1b0ab16880ce3e9546a5e455896`; decrypted stream `536c072b...3fd9`) and Storage export `chiuba-dev-storage-20261129.tar.gpg` (SHA-256 `4196dbd39aa56184774045686f0e591c01980e71d42ad2204d514316f3c13664`, 23/23 objects verified). Restored to a disposable DB and compared to live: 18/18 match. Location: `C:/Users/DELL/chiuba-backups/2026-11-29_pre-SESSION-B/` (moved into the root 2026-11-30). Replaced `2026-11-28_pre-OW94` (founder approval 2026-11-30; sidecars kept in evidence). Retention set: OW90, PILLAR3, SESSION-B. Custody still OPEN (pre-launch).


## Preservation record: KYC Stage 3 to 8 work (2026-12-02)
Detail and founder procedures: `CHIUBA_KYC_FOUNDER_DECISION_BRIEF_2026-12-02.md` sections 3.1 to 3.3. **This is preservation, not custody, and not off-device.**
| Item | Location | Status (2026-12-02) |
|---|---|---|
| Original archive: 5,016 files, `SHA256_MANIFEST.txt`, git bundle of all refs | `C:\Users\DELL\chiuba-preservation\2026-12-02_post-stage8\` | VERIFIED: 0 re-hash failures; **unencrypted, same drive** |
| Delta 1: 10 files changed after the archive | `...\2026-12-02_post-stage8_delta1\` | VERIFIED (0 failures) |
| Delta 2: 12 files (11 plus README) | `...\2026-12-02_post-stage8_delta2\` | VERIFIED (0 failures) |
| Delta 3: files changed in the founder closure programme | `...\2026-12-02_post-stage8_delta3\` | see the "v3" lines below |
| Encrypted package v1 (archive plus delta 1) | `C:\Users\DELL\chiuba-backups-staging\2026-12-02_post-stage8-kyc-work\chiuba-kyc-work-preservation-20261202.tar.gpg`, 33,122,852 B, sha256 `119f86e1134f...` | VERIFIED integrity (hash and hash-only decrypt round trip); superseded by v3; kept |
| Encrypted package v2 (archive plus deltas 1 and 2) | `...\chiuba-kyc-work-preservation-20261202-v2.tar.gpg`, 33,352,954 B, sha256 `013cec6983be...`; plain stream `133dac98e97a...` | VERIFIED: re-hash equals recorded; a regenerated tar of the three folders hashes to the recorded plain stream (contents match the manifests); superseded by v3; kept |
| Cipher and key | GnuPG symmetric AES-256 with the existing laptop-only passphrase file `C:\Users\DELL\chiuba-backup-secrets\ow90_2026-11-27.pass` | **single copy; no custody** (see D-S3-10) |
**Excluded from the package:** 14 credential-like `chiuba-tools` files (names in the archive's `tools_EXCLUDED_credential_like_names.txt`), `chiuba-tools` binaries and database/rehearsal directories (`pgsql`, `postgrest`, `backups`, `backup_rehearsal`, `reg`, `pw`, `s1live`, `rehearsal-data-*`, `runs`), ignored/reinstallable files, the passphrase file.
**Off-device copy: NOT PERFORMED.** **Passphrase custody: NOT PERFORMED.** **Restore verification of any Stage 3+ backup: NOT PERFORMED.** Free space on C: 6.1 GB (90% used); no further local duplication after v3. Founder actions (copy to two locations you control; passphrase in a password manager plus a sealed copy elsewhere; one decrypt test elsewhere): brief 3.2 and 3.3. Record your completion here: date, the two places described in words, hash verified yes/no.
**v3 (the package to copy), recorded after creation (this paragraph is therefore not inside v3):** `C:\Users\DELL\chiuba-backups-staging\2026-12-02_post-stage8-kyc-work\chiuba-kyc-work-preservation-20261202-v3.tar.gpg` (+ `.sha256`), 33,556,436 bytes, contains the original archive and deltas 1 to 3. Encrypted sha256 `26f8c75a7f2d436fbf02fdb14828ba334cc1b93c8ef98d1c8c8e6ccbeb1ac157`. Plain stream sha256 (the value a decrypt test must reproduce) `77dd45ef1f9e8f39ce5c5631e9fbfc45c9364bd31acfe5a3dcbd7055d62685d2`. VERIFIED: hash-only decrypt round trip identical; a regenerated tar of the four folders hashes to the plain stream; every current modified or untracked file of both worktrees (main 3,630, integration 83) is held by the archive plus deltas at its current content (checked 2026-12-02 before v3). **Off-device copy, custody and restore: NOT PERFORMED.**
**Delta 4 (release-line review completion, 2026-12-02):** the founder decision brief (third pass) and the central register changed after v3 was made, so they are **not inside v3**. They are held in `C:\Users\DELL\chiuba-preservation\2026-12-02_post-stage8_delta4\` (unencrypted, same drive) and in a small separate encrypted package `chiuba-kyc-work-delta4-20261202.tar.gpg` in the same staging folder. **Copy v3 and the delta 4 package (each with its `.sha256`).** Off-device copy, custody and restore: **NOT PERFORMED.**
**Delta 4 package, recorded after creation (not inside delta 4):** `chiuba-kyc-work-delta4-20261202.tar.gpg`, 132987 bytes, encrypted sha256 `7f6c9e21e6b20e64c2cb3cf861982c00dbfa42205502f0b04487404356111336`, plain stream sha256 `e94c3c0c6aa0bca444ce083bcfe13b2969e8191e745cceb6a06787a1b880c7d0`; hash-only round trip identical. VERIFIED integrity only.
**Delta 5 (founder approval record and Fraud/AML discovery, 2026-12-02), recorded after creation:** `chiuba-work-delta5-20261202.tar.gpg` in the same staging folder, 149648 bytes, encrypted sha256 `e8c7613df6aeb4a192c6fc77a41d70f1977b3c82fe973574137d5f14ae02970b`, plain stream sha256 `a142de41e13f306fc0867967efb7f1c50a073ddee41a73d0de57a8b8c2cea384`; hash-only round trip identical. **Copy v3, delta 4 and delta 5 (each with its .sha256).** Off-device copy, custody and restore: NOT PERFORMED.

## Preservation record: Fraud/AML Phase 1-3 documents, delta 6 (2026-12-03)
Preservation only: **not custody, not off-device, no restore test.** Plain copy (unencrypted, same drive): `C:\Users\DELL\chiuba-preservation\2026-12-03_fraud-aml-phase3_delta6\` (34 manifest files verified, including copies of public legal sources). Encrypted package: `C:\Users\DELL\chiuba-backups-staging\2026-12-03_fraud-aml-phase3\chiuba-fraud-aml-delta6-20261203.tar.gpg`, 11296505 bytes, GnuPG AES-256 with the existing laptop-only passphrase file. Encrypted sha256 `266955f6d24a0a2a891512ddf5f3721cc847a85ec8c3dccb176fbf16f8795086`; plain stream sha256 `d27e7b749c59feb0fd463beb84c5952031fec195791ccccc472af7a400608cc4`; hash-only decrypt and a regenerated tar both equal it; gpg stderr empty. Earlier packages (v1, v2, v3, delta 4, delta 5) re-verified unchanged.

| File under docs/ (as preserved) | Bytes | Modified (local) | SHA-256 |
|---|---|---|---|
| BACKUP_REGISTER.md | 18762 | 2026-12-02 14:32:32 | `32a981264ec3a303a0c8f2beb60703fb8ca9ab33e313c5e28a0c6a8af87d4563` |
| CHIUBA_FOUNDER_DECISIONS_AND_POLICY_REGISTER.md | 281091 | 2026-12-03 12:09:11 | `9db7e529623c4f867ff20ab8bb9bc28d74769bace300b3d46fd68b585e22e20c` |
| CHIUBA_FRAUD_AML_ARCHITECTURE_DISCOVERY.md | 59475 | 2026-12-03 11:01:17 | `d86b7dbcacd05b6831ec92aad3409817103dee0100336606e7184fbbe9124425` |
| CHIUBA_FRAUD_AML_CONTROL_ARCHITECTURE.md | 20800 | 2026-12-03 12:09:13 | `1438f0175453446e5a8f2a235ba32bd78919829b6d7234deb183035f2a6398fd` |
| CHIUBA_FRAUD_AML_DATA_LOCALISATION_ASSESSMENT.md | 8737 | 2026-12-03 12:09:11 | `5134bd512cfb46bc60e9ab5b0052d9836f2e514f1c51790f93d0ba7b874a8159` |
| CHIUBA_FRAUD_AML_FG26_32_AND_DECISIONS.md | 7233 | 2026-12-03 12:09:12 | `68fa7ec3d044fecf5d87f9468370b114cb83f57afe34fbfa0eeaee67e05ec3af` |
| CHIUBA_FRAUD_AML_INSTANT_PAYMENTS_GAP.md | 6052 | 2026-12-03 12:09:11 | `e4a1417bd1f52525d075d38dbd1aa6778e39a42c2e73d3211a8f82ee5b522b69` |
| CHIUBA_FRAUD_AML_OBLIGATIONS_REGISTER.md | 24573 | 2026-12-03 12:09:11 | `595c7dfcbc875c57561a04b0074bc0f5416a406a944537c106ce14b2eb9e8a30` |
| CHIUBA_FRAUD_AML_PHASE_2_REPORT.md | 20557 | 2026-12-03 12:09:10 | `d462829e8362fac80d1f8ddb8f50875027b4dae18b2a90910a53d7282cd3bc17` |
| CHIUBA_FRAUD_AML_PHASE_3_REPORT.md | 3489 | 2026-12-03 12:09:13 | `b88b617c3085cc301d52f5c8a8ad7e0a3d9f9ba528d5c04a33e24b18bbf4a286` |
| CHIUBA_FRAUD_AML_RISK_ASSESSMENT.md | 29107 | 2026-12-03 11:22:55 | `706b249e184cd08111545d0eaca04ac179bb16591ccabf1225d749914062ee7e` |
| CHIUBA_FRAUD_AML_SANCTIONS_AND_COUNSEL_BRIEFING.md | 8099 | 2026-12-03 12:09:12 | `0a70e5d5b44dcf27be23171c8f14ab94611e3723964d7e058015664cc1d8de8b` |
| CHIUBA_VFD_RESPONSIBILITY_MATRIX.md | 5696 | 2026-12-03 11:22:31 | `ec665772a10441042d329d663959e42ac2ff79a3ecfcf82a3b0798d1ef16d6fd` |

**Delta 7 (recorded after creation, so this paragraph is not inside it):** `chiuba-fraud-aml-delta7-20261203.tar.gpg`, 127265 bytes, encrypted sha256 `37b2f0be780112ef874d396e3510bdb9e711e7a02cb849d43b766278a5879ff7`, plain stream sha256 `1cccc1db931040b40e2de04616961963fb7e8ef556fdf0283bcdb2f3e85901cf`; hash-only decrypt identical; plain copy `chiuba-preservation\2026-12-03_fraud-aml-phase3_delta7`. Contains the Phase 3 architecture review (sha256 `6b41f4202c6d396c63c96ecfdebe1abe154bda3e236f59eb68cff35164e1c15a`). **Copy delta 6 and delta 7 (with .sha256) off this laptop.** Off-device copy, custody and restore: NOT PERFORMED.

## Preservation record: consolidated Phase 3 programme, delta 8 (2026-12-03, recorded after creation)
Delta 6 and delta 7 re-verified this day (encrypted hash, decrypt-to-hash, folder manifest, file list). New package `chiuba-fraud-aml-delta8-20261203.tar.gpg`, 160918 bytes, encrypted sha256 `d39214515b2a5fb6848d0f75ee49bf5c6885ade15e02209dadf75e4d533bff43`, plain stream sha256 `d6fddec5081e440b5fadcf5753d90ab341393252190c28c0b796c284383031ef`, 17 files, hash-only decrypt identical. Plain copy `chiuba-preservation�6-12-03_fraud-aml-phase3_delta8`. This paragraph is not inside the package.
**Outstanding founder actions (BLOCKED):** name two independent off-device destinations; copy 2 December packages (v3, delta 4, delta 5) and 3 December deltas 6, 7, 8 with .sha256; place the passphrase in a named password manager and with a named custodian, never beside the packages; verify hashes and one real extraction from a destination copy. Procedure: consolidated review section 2.1. No independent recovery is claimed.

## Preservation record: priority fixes, delta 10 (2026-12-03, recorded after creation)
`chiuba-fraud-aml-delta10-20261203.tar.gpg`, 411622 bytes, encrypted sha256 `74b4e0171a03be0e335c4d28975f31586804f2ea43f42c903781931c91aa0129`, plain stream sha256 `d62527bb2d89bbe7881dfff725b1c8a312b4063629174216de10d6ca82d2b435`; hash-only decrypt identical; plain copy `chiuba-preservation\2026-12-03_priority-fixes_delta10` (pre-change originals also in `..._delta9-prechange`, plain only). The code changes are **uncommitted**; these copies are the only second copy and are on this laptop. Off-device copy, custody and restore: NOT PERFORMED.

## Preservation record: security verification review, delta 11 (2026-12-03, recorded after creation)
`chiuba-fraud-aml-delta11-20261203.tar.gpg`, 36604 bytes, encrypted sha256 `84917424b5a0aa645f573097e89c51a8c7e1bda9ccef373361c8b3e5657043b3`, plain stream sha256 `a85196623c860a6ec6b8249050160377a87db82da561f5753fdddaba61e2f534`; hash-only decrypt identical. Laptop only. Off-device copy, custody and restore: NOT PERFORMED.

## Preservation record: account security review, delta 12 (2026-12-03, recorded after creation)
`chiuba-fraud-aml-delta12-20261203.tar.gpg`, 150060 bytes, encrypted sha256 `25e6245ecc31b672b0f05c2271d75fddd4c0dbd0af0f2600c44b1aa51dd9a7ac`, plain stream sha256 `027018341ea6fcb51a90028a96a3fd3e8e87950a04a1f4f8418291fd15c627f6`; hash-only decrypt identical. A document and evidence package, not a database backup; no backup was deleted or replaced. Laptop only; off-device copy, custody and restore NOT PERFORMED.

### SRC-2026-12-07-01 - Fraud and AML Phase 3 SOURCE preservation (not a database backup)
Authorised by the founder directive of 4 December 2026. `chiuba-phase3-source-20261207.tar.gpg`, 1,597,228 bytes, encrypted SHA-256 `c72e6c849eb72425f32158008c6e82d2173a90dbba8a8282de395fecaca017c8`, plain stream SHA-256 `2ddeedca017d671cf0bccec74bd138a02aa334e51ccc2867e53455e7be243200`. 211 files: the uncommitted files of `chiuba-integration` (head ebb2a78), the Fraud and AML documents and proposals, the founder and backup registers, CLAUDE.md and 00_POST_LAUNCH_DAILY_OS. No database, secrets, environment files or installed libraries. Verified: decrypted stream re-hashed equal; archive lists 211 files; extracted and compared: 209 identical, 2 differed only because another session appended to the founder register and the assumption ledger at 06:42 on 7 December, after packaging (extraction removed; those two later appends are NOT in this package). Locations: `chiuba-backups-staging\2026-12-07_phase3-source-preservation\` and personal OneDrive `ChiubaBackups\2026-12-07_phase3-source-preservation\` (local hash equal at copy time; **cloud upload and round-trip not confirmed**). Passphrase: the same laptop file as earlier sets; **the founder still needs to hold a copy off the laptop**. This does not satisfy any database backup requirement.

### SRC-2026-12-07-02 - Fraud and AML Phase 3 SOURCE preservation, second package (not a database backup)
Authorised by the founder instruction of 7 December 2026 (item 7). `chiuba-phase3-source-20261207-2.tar.gpg`, 1,713,671 bytes, encrypted SHA-256 `4b0fe19fb74f10dde745ea70dba8a62aa1b8f58f4e3a62aec32a35a914b3eae0`, plain stream SHA-256 `5225f542128fb4c73294997426e25c4a909bf85f5474fff91ea27f99dc5fc5be`. 234 files: 124 uncommitted entries of `chiuba-integration` (head ebb2a78, waves 1 to 3 included), Fraud and AML documents, proposals and the review export, the founder and backup registers (as before this entry), CLAUDE.md and 00_POST_LAUNCH_DAILY_OS. No database, secrets, environment files or installed libraries. Verified: decrypted stream re-hashed equal; all 234 files extracted and byte-identical (extraction removed). Locations: `chiuba-backups-staging\2026-12-07_phase3-source-preservation-2\` and OneDrive `ChiubaBackups\2026-12-07_phase3-source-preservation-2\` (local hash equal at copy time; **cloud upload not confirmed**). SRC-2026-12-07-01 kept, unchanged. Passphrase: same laptop file; founder to hold a copy elsewhere.

## SRC-2026-12-08-03: Phase 3 SOURCE package (not a database backup)
Wave 4 state. 237 files (127 integration), encrypted with GnuPG AES256: `chiuba-backups-staging/2026-12-08_phase3-source-preservation-3/chiuba-phase3-source-20261208-3.tar.gpg`, 1,723,209 bytes, SHA-256 begins `8b9fd0eb92749eed` (sidecar beside it). Verified: decrypted stream hash matched; every file extracted and compared identical; no .env or key files. Copied to `OneDrive/ChiubaBackups/` (copy checksum matched); **cloud upload not confirmed**. Earlier packages unchanged. Wave 5 changes are NOT included.

## SRC-2026-12-08-04: Phase 3 SOURCE package (not a database backup)
Complete wave 5 state. 242 files (131 integration), GnuPG AES256: `chiuba-backups-staging/2026-12-08_phase3-source-preservation-4/chiuba-phase3-source-20261208-4.tar.gpg`, 1,762,086 bytes, SHA-256 begins `7009698d38f7672d`. Verified: decrypted stream hash matched; all 242 files extracted and identical; no .env or key files; earlier packages re-checksummed unchanged. Copied to `OneDrive/ChiubaBackups/` (checksum matched); **cloud upload not confirmed**. Wave 6 changes are NOT included.

## SRC-2026-12-08-05: Phase 3 SOURCE package (not a database backup)
Complete wave 6 state. 245 files (133 integration), GnuPG AES256: `chiuba-backups-staging/2026-12-08_phase3-source-preservation-5/chiuba-phase3-source-20261208-5.tar.gpg`, 1,775,202 bytes, SHA-256 begins `abe040cb96de4351`. Verified: decrypted stream hash matched; all files extracted and identical; no .env or key files; earlier packages checksum-unchanged. Copied to `OneDrive/ChiubaBackups/` (checksum matched); **cloud upload not confirmed**. Wave 7 changes NOT included.

## SRC-2026-12-08-06: Phase 3 SOURCE package (not a database backup)
Wave 7 state. 247 files (134 integration), all identical after decryption; 1,791,229 bytes; sha256 begins 547a57348bfa82be; local and OneDrive copies match; cloud upload not confirmed. Earlier packages checksum-ok and untouched.

## SRC-2026-12-08-07: Phase 3 SOURCE package (not a database backup)
Final wave 8 state. 257 files (144 integration), all identical after decryption; 1,830,817 bytes; sha256 begins 17da1a5427e47822; local and OneDrive-folder copies match; cloud upload not confirmed. Earlier packages checksum-ok and untouched. This register entry was written after packaging.

## WAIVER-2026-12-16-01: fresh-backup gate waived for ONE migration on Chiuba-dev (founder decision, 16 December 2026)
**This is a narrow, one-time waiver. It is NOT a fresh backup, it does NOT change the backup policy in `BACKUP_AND_RECOVERY_RUNBOOK.md` section 0, and it does NOT apply to any other migration, environment or date.**
- **Decision.** The founder instructed (16 December 2026, in the instruction that ordered "push, migrate, verify, deploy, close") that the fresh-backup ceremony will not delay the development/staging SMS ledger migration, and explicitly accepted proceeding without the fresh-backup gate (runbook section 0.1: "a fresh verified backup is still required before material hosted schema changes") for this one migration only.
- **Migration.** `20261216100000_sms_hook_deliveries` (file `supabase/proposed/20261216100000_sms_hook_deliveries_PROPOSED.sql`, SHA-256 prefix `82d7a63633cb75b7`, byte-identical to the file rehearsed on a disposable PostgreSQL 17.6 database).
- **Project.** Chiuba-dev, ref `pjvspgmciblnmmulkena`, eu-west-1 (the only project visible to the logged-in CLI account; the project the Render staging service uses).
- **Recovery points that exist.** `BKP-2026-11-29-01` (encrypted dump and Storage export taken 2026-11-29 21:59 UTC; 17 days old on 2026-12-16, NOT fresh, and the database has changed since: 277 migrations are recorded as applied, the latest `20261214130000`). Supabase-managed backups: none (backup list empty) and point-in-time recovery disabled (read-only report, 16 December 2026).
- **What the migration adds (nothing is altered or removed).** One new table `public.sms_hook_deliveries` (row-level security enabled, no policies, all privileges revoked from PUBLIC, anon and authenticated; holds only a SHA-256 hash of a webhook id, a state word, an owner token, lease and expiry times, a provider reference; no customer data, no phone number, no code); three new functions `sms_hook_begin`, `sms_hook_mark_sending`, `sms_hook_finish` (SECURITY DEFINER, `search_path` pinned, EXECUTE only for service_role); one row in `supabase_migrations.schema_migrations`. No existing table, function, policy, grant, data row or migration record is modified.
- **Rollback and its limits.** `DROP FUNCTION public.sms_hook_finish(text, text, text, text), public.sms_hook_mark_sending(text, text, integer), public.sms_hook_begin(text, text, integer, integer); DROP TABLE public.sms_hook_deliveries;` plus deleting the one history row. It removes only what this migration added; it does not restore any earlier state because nothing earlier is changed. If the migration failed part-way it is applied inside one transaction so a failure leaves nothing behind. Because there is no fresh backup, a defect OUTSIDE this migration's own objects could not be reversed by restore; none is expected because the SQL touches nothing else.
- **Scope.** Development/staging only. Production, other migrations, the 170 hosted versions without a file here, the one repository file not recorded as applied (`20261104110000_financial_identity_dual_runs.sql`) and `supabase/proposed/monitoring_incidents_PROPOSED.sql` are NOT covered and must not be applied under this waiver. `supabase db push` must not be used.
- **Fresh backup status.** NOT PERFORMED. The passphrase custody item above remains BLOCKED - FOUNDER ACTION REQUIRED.
- **Outcome of WAIVER-2026-12-16-01 (recorded 16 December 2026).** The migration was applied to Chiuba-dev at about 17:09 UTC in one transaction and verified (structure, privileges, behaviour; 278 migrations now recorded; the ledger table holds 0 rows). No restore was needed and none was possible (no fresh backup exists). The waiver is **spent**: it covered this migration only and does not cover any other change. The fresh-backup gate and the passphrase-custody item remain exactly as before.
