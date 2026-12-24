# D-S3-02 — owner decrypt test of the October encrypted backups (runbook, 2026-11-30)

**Who:** the owner, on this computer. **Why:** the October `.gpg` backups need a passphrase held in your password manager; the passphrase file on this machine (`ow90_2026-11-27.pass`) belongs to the later backups and does not open them. Until you prove you can open them, deleting the October plaintext would risk losing the only readable copy of the October values. **Nothing is deleted by this runbook.** Do not give me the passphrase: type it at the prompt, never save it in a file, a shell history or a message.

## Preparation
Open Git Bash. Tools on this machine: `gpg` and `pg_restore` (`C:\Users\DELL\chiuba-tools\pgsql\bin`, add it to `PATH` for the session: `export PATH="/c/Users/DELL/chiuba-tools/pgsql/bin:$PATH"`). Folder: `/c/Users/DELL/chiuba-backups/encrypted`.

## Test 1 — the 26 October dump
1. `cd /c/Users/DELL/chiuba-backups/encrypted`
2. `gpg --pinentry-mode loopback -d chiuba-dev-public-2026-10-26.dump.gpg | sha256sum` (type the passphrase when asked).
   **Expected:** `5adeca2f2c2f3e40a829504ac3922aa71a1ecfd3524cb8bb47e067d438bd973a`. If you see `e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855` the passphrase was wrong (that is the hash of nothing).
3. `gpg --pinentry-mode loopback -d chiuba-dev-public-2026-10-26.dump.gpg | pg_restore -l | grep -c "TABLE DATA"`  **Expected:** `148`.

## Test 2 — the 27 October dump
4. `gpg --pinentry-mode loopback -d chiuba-pjvspgmc-public-2026-10-27.dump.gpg | sha256sum` **Expected:** `e083e0d02f89f63c20ce5ac578f796026a28d6cbfbc24f79af9d8143efdd9d71`.
5. Same stream into `pg_restore -l | grep -c "TABLE DATA"` **Expected:** `148`.

## Test 3 — the storage archive (the only backup of the 23 storage objects)
6. `gpg --pinentry-mode loopback -d chiuba-pjvspgmc-storage-2026-10-27.tar.gz.gpg | sha256sum` **Expected:** `f64f30e63ba294f7915f7c06b2c063614693608b33bb1defe9c3ef76d6e0b91a`.
7. `gpg --pinentry-mode loopback -d chiuba-pjvspgmc-storage-2026-10-27.tar.gz.gpg | tar -tz | wc -l` **Expected:** a listing of the files (the manifest records 23 files plus an `inventory.json`).

## What to send me (no secrets)
Only the three hash lines and the two counts, and "pass" or "fail" for each test. If any expected value does not match, **stop and tell me; do not retry with other passphrases in a way that saves them anywhere.**

## What each result proves (three different levels)
1. **It decrypts and is byte-identical (the hash matches).** For the 26 October file the plaintext dump on this computer already hashes to `5adeca2f…973a` (checked). If your decrypt produces the same hash, the encrypted file contains exactly the same bytes: **every historical value in the plaintext dump is preserved in the encrypted copy**, and the restore test done on 2026-10-26 (all 148 table counts identical) applies to it. No table-by-table comparison is needed, and I could not do one anyway because I never see the decrypted stream.
2. **It is structurally valid (the table-of-contents count matches).** `pg_restore -l` reading 148 table-data entries shows the archive is a readable PostgreSQL dump.
3. **It restores (an actual restore).** Only you can do this step, because it needs the passphrase: create a scratch local database and pipe the decrypted stream into `pg_restore`, then compare table counts with `table-counts-2026-10-27.txt`. It is **optional** for the 26 October dump (level 1 already covers it) and is the only end-to-end proof for the 27 October dump, which has no plaintext twin on disk. Do not delete the scratch database without telling me; it is a local test database.

## What I will do after it passes (each step still needs your approval where noted)
(a) Record your three results in the central register. (b) Re-check, from files on this computer only, that the plaintext dump still hashes to `5adeca2f…973a`. (c) Present the deletion request for the plaintext dump and the incomplete dump with the evidence; **deletion needs your separate approval and is not part of this test.**
