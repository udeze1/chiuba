# Day 51: privacy sanitisation and final staged review (staged, NOT committed)

Branch expo-sdk-57-upgrade, HEAD 2d383b8 (unchanged). NO COMMIT, NO HOSTED CHANGES, NO PUSH, NO DEPLOYMENT. Local disposable database only.

## What changed since Day 50
1. Privacy: the founder's e-mail address (5 files) became the placeholder <FOUNDER_EMAIL>; the Windows profile name, repo path, tools path, session scratch path and temp paths (51 files) became neutral placeholders or location-independent script paths. Nothing outside Day 36-50 evidence changed for privacy. Originals are kept OUTSIDE the repository (<HOME>/chiuba-tools/evidence_originals_day51) with their SHA-256 in original_sha256_of_files_to_be_modified.txt; the 10 original checksum manifests are kept in original_manifests_pre_redaction/; every changed hash is mapped in manifest_entry_changes_original_vs_new.json and redaction_manifest.tsv.
2. Build script: scripts/build-fresh-database.sh gained MIGRATIONS_UP_TO (default unchanged: every tracked migration newer than the baseline) plus refusals for protected or production-like database names and for a malformed bound. The seven helper scripts that built a database and then applied an identity migration explicitly now build with the bound, so each migration is applied exactly once; four other Day 36/45 scripts carry a note. Migration files and hashes are untouched.
3. Register: four rows of docs/launch/CHIUBA_LAUNCH_TRIGGER_REGISTER.md said PROPOSED, NOT APPLIED for migrations whose functions and triggers are byte-identical in the committed baseline (or recorded in the Chiuba-dev history); their status wording was corrected, nothing else.
4. README: one row documents the build script bound.

## Verification (on an export of the staged blobs)
tsc exit 0; 15 targeted isolated files, 388 tests passing (identity, authority, wildcard, forwarded RPC, migration baseline/fingerprint, launch trigger register, guard); staged helper scripts reproduce Day 48 (SQL 75/75 and 84/84, same error counts for the superseded suites, same concurrency outcomes); all 14 evidence manifests verify; privacy scans clean (see the scan files). The full 207-file isolated suite was last run on the Day 50 export; every TypeScript, JSON and SQL source blob is byte-identical since then. Live PostgREST suites: UNVERIFIED in this export.
