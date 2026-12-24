# Day 50: pre-hosted-migration Git checkpoint (prepared and staged; NOT committed)

HEAD 2d383b8 on branch expo-sdk-57-upgrade, repository <CHIUBA_REPO>. Nothing committed, pushed, reset, stashed, cleaned or deployed. No hosted connection of any kind (local checks only).

## What is staged
The administrator-authority, identity and founder-protection chain (Days 25-49 code that the Day 36-49 work depends on) plus Day 36-50 evidence. Everything else is untouched and unstaged. See file_inventory_classification.tsv (every changed path, 2,037 rows: state, class, reason) and staged_files.txt / staged_diff_stat.txt.

## Findings that changed the plan
1. Tracked migrations: the repository protocol requires deployable migrations in supabase/migrations, so the two identity migrations were COPIED there (originals untouched in supabase/proposed, hashes identical). Side effect proven on a fresh build from the staged tree: scripts/build-fresh-database.sh applies every migration newer than its CUTOFF, so it now applies both automatically. The Day 45/48 helper scripts that build and then apply them explicitly would fail ("relation already exists") if re-run unchanged.
2. Line endings: core.autocrlf=true rewrote carriage returns on staging. It broke the schema baseline (5 CR bytes inside a function body; the fresh-baseline fingerprint test failed on the staged copy) and 89 evidence files' recorded SHA-256. Fixed with a minimal .gitattributes (-text on exactly those paths) and re-staging; staged bytes now equal working bytes for every staged file, and all 13 evidence checksum manifests verify from the staged copy.
3. Coupling: tests/launch/trigger-register enforces that docs/launch/CHIUBA_LAUNCH_TRIGGER_REGISTER.md lists every trigger in the staged baseline, so that register is staged too (it contains unrelated financial entries). Founder option: drop baseline + register + build-script change together.

## Verification on the STAGED tree (exported from the index with LF endings, nothing else present)
- tsc --noEmit: exit 0.
- Full isolated suite, 207 files in 8 batches: all pass after the fixes above (earlier 2 failures: one caused by the baseline CR issue, one by the missing register; re-run green, 25/25 for those two files). Earlier CRLF-export failures were an artefact of my export method (documented, superseded logs kept).
- Founder-protection SQL suite on a database built from the staged tree: 75/75.
- Evidence checksums from the staged copy: 13 folders, 0 failures.
- Secret scan of every staged blob and of all unstaged changes: no JWT, no private key, no service-role key, no database password, no TOTP secret, no invitation token, no founder password. Only fake test keys (sb_secret_/sb_publishable_ placeholders), the founder's own address in 5 read-only comparison scripts/plan, local user-profile paths in 31 files.

## Not proven / risks (see chat report)
Live (hosted-database) suites were not re-run in the staged tree; hosted behaviour unverified; unrelated work remains uncommitted so hosted history will run ahead of git for those migrations.
