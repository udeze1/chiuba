# KYC Stage 3 — Batch 0: backup and recovery readiness (2026-11-30)

**Baseline verified first:** Stage 2 accepted; the three Stage 3 files hash to `31ebf57b…3483`, unstaged, on `ebb2a78`; commits `15efe3c`, `1fb9d55`, `ebb2a78` unchanged; Chiuba-dev history **258**; 36 profile hashes; 31 claims (29 active, 2 held); 36 `bvn_checks` over 31 distinct hashes; 9 cases (7 open legacy, 2 resolved synthetic); 33 `kyc_actions`; ledger 19,069; no backup deleted (13 entries in `chiuba-backups`, 9 in `encrypted`). Everything below added files only; nothing existing was modified, moved or deleted, nothing pushed.

## Status of the batch
| Item | Status | Evidence |
|---|---|---|
| Owner decrypt test of the October encrypted backups | **BLOCKED — awaiting the owner** (the passphrase never reaches me) | runbook `CHIUBA_KYC_STAGE3_OWNER_DECRYPT_TEST_RUNBOOK.md`; expected plaintext sha256 `5adeca2f2c2f3e40a829504ac3922aa71a1ecfd3524cb8bb47e067d438bd973a` (re-verified today against the plaintext file; equals the recorded value) |
| Level 1 — decrypts and is byte-identical (hash) | **BLOCKED** (not performed) | needs the owner |
| Level 2 — structurally valid (`pg_restore -l` = 148 table-data entries) | **BLOCKED** (not performed) | needs the owner; the plaintext file itself lists 148 |
| Level 3 — restores | **BLOCKED** (not performed; optional for the 26 Oct dump, the only full proof for the 27 Oct dump) | needs the owner |
| Git bundle contents and refs | **CLOSED** | `git bundle verify` passes for both original bundles and the new one; the all-refs bundle lists **14 refs including `refs/tags/pre-consolidation-1197078`**; the pre-history bundle contains HEAD **`7f98a427d23e70f7dd3ec7c0665b4ad3710e33ee`** |
| Local-only histories preserved in encrypted bundles | **CLOSED (on this laptop)** | encrypted copies below, each proven to decrypt to the byte-identical source |
| Two independent encrypted copies **outside the laptop** | **BLOCKED — owner action** (I cannot write outside this computer) | one verified encrypted set is staged in one folder, ready to copy to two separate locations; see "Placement" |
| Storage objects in routine backup | **IMPLEMENTED — VERIFIED (first run)** | `storage_backup.js`: 23 objects, 10,003,949 bytes (identical total to the 27 Oct archive), every object decrypts to its inventory SHA-256, inventory count equals live storage (23), no plaintext on disk |
| Worktree archive unique files preserved | **CLOSED (encrypted copy made)** | encrypted copy decrypts byte-identically; the original archive is untouched; its 10 files that exist nowhere in git are inside it |
| Original repository history | untouched | no rewrite, no push |

## Files created (all new; staging folders outside the repository)
`C:\Users\DELL\chiuba-backups-staging\2026-11-30_git-history-and-archives\`: `chiuba-all-refs-2026-10-07.bundle.gpg`, `chiuba-pre-history-clean-2026-10-27.bundle.gpg`, `chiuba-repo-all-2026-11-30.bundle.gpg` (a fresh bundle of the whole current repository, 9.7 MB, includes the local-only tag and the integration branch at `ebb2a78`), `chiuba-uncommitted-worktree-2026-10-07.tar.gz.gpg`, `MANIFEST_hashes.txt`.
`C:\Users\DELL\chiuba-backups-staging\2026-11-30_storage-objects\`: `objects\0001.gpg … 0023.gpg`, `inventory.json.gpg`, `INVENTORY_HASH.txt` (inventory plaintext sha256 `37f18d622e2575378dd9a804d7aff9532d6bc0c1a36342cfe79f0b0db8463982`).
Script (outside the repository): `C:\Users\DELL\chiuba-tools\storage_backup.js` (`backup` and `verify`; the service key is read from the backend env file by the process and never printed).

## Encrypted copies and their proof (SHA-256)
| Plain file | Plain sha256 | Encrypted sha256 | Decrypt round-trip |
|---|---|---|---|
| all-refs bundle (14 refs) | `8da9965d…743e` | `0cb03b09…6070` | IDENTICAL |
| pre-history-clean bundle (HEAD `7f98a427…`) | `fdb9e9b3…baf73` | `e9daa996…70e55` | IDENTICAL |
| whole-repository bundle (new) | `4e444d3a…bc54a` | `514f9dbc…afb9f` | IDENTICAL |
| worktree archive (29 files) | `90325411…be810` | `9d0e423c…6509` | IDENTICAL |
(Full 64-character values are in `MANIFEST_hashes.txt` next to the files.) Encryption: GnuPG AES-256, passphrase from the existing local backup passphrase file (the same custody as the November backups), never printed.

## Recovery instructions
**Git history:** `gpg -d chiuba-all-refs-2026-10-07.bundle.gpg > all.bundle` (prompt or passphrase file), `git bundle verify all.bundle`, then `git clone all.bundle recovered` or `git fetch all.bundle 'refs/tags/*:refs/tags/*'` into an existing clone. The whole-repository bundle restores every branch and tag; `chiuba-pre-history-clean…` restores HEAD `7f98a427…`. **Worktree archive:** decrypt to a file and `tar -xzf`; the 10 source files that exist nowhere in git are listed in the Batch 0 evidence below. **Storage objects:** `node storage_backup.js verify <folder>` proves integrity; to restore one object, decrypt `objects\NNNN.gpg` and look up its bucket and path in the decrypted `inventory.json.gpg`, then upload through the storage API. **Databases:** the November encrypted dumps are restored with the existing procedure (`docs/BACKUP_AND_RECOVERY_RUNBOOK.md`); the October dumps need the owner's passphrase.
**Placement (owner action):** copy `2026-11-30_git-history-and-archives` and `2026-11-30_storage-objects` to two separate locations outside this laptop (for example an external drive kept elsewhere, and a second drive or cloud storage you control). Because the files are already encrypted, losing a copy exposes nothing without the passphrase; the passphrase itself needs its own custody (D-S3-10). After copying, verify with `sha256sum -c` against `MANIFEST_hashes.txt` and tell me; I will record the verification.

## File-by-file retention and recovery register (no deletion performed or requested)
| File | Retain | Encrypted copy | Recovery evidence | Eventual fate |
|---|---|---|---|---|
| `chiuba-dev-public-2026-10-26.dump` (plaintext) | yes | `encrypted\…dump.gpg` (owner passphrase) | plaintext hash matches record; encrypted twin unproven | may be deleted only after the owner test and your separate approval |
| `superseded-incomplete-dump.partial` (plaintext) | yes | none | partial: no unique rows except one older notification row | same |
| `encrypted\` October dumps and storage archive | yes | already | unproven (owner) | keep |
| the two original bundles | yes | new encrypted copies (this batch) | verified | may be deleted later after off-laptop copies are verified and you approve |
| worktree archive | yes | new encrypted copy | verified | plaintext may be deleted later after off-laptop copies are verified and you approve |
| `BKP-2026-11-27 … 11-30-04` | yes | already | verified | rotation by the three-folder rule |
| new staging folders (above) | yes | encrypted | verified | keep |
**Remaining blockers:** the owner decrypt test (all three levels); placement of two encrypted copies outside the laptop; custody of the backup passphrase (D-S3-10). **Can Batch 1 begin?** Yes. Batch 0's only open items are owner actions, and Batch 1 takes its own fresh backup before any migration.
