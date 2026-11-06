# Schema baseline and fresh-environment reproducibility

**Status (2026-11-06):** a fresh database built from this folder has a catalog identical to Chiuba-dev
(4,761 objects: columns, constraints, indexes, functions, triggers, RLS, policies, enums, grants; 0 missing,
0 extra, 0 different), on two engines (PGlite, and a native PostgreSQL 17.6 built with `scripts/build-fresh-database.sh`).

> **Security (finding B-SEC-01, fixed 2026-11-06):** the baseline was regenerated AFTER migration `20261106100000` was applied to
> Chiuba-dev, so it carries the fixed privilege model: `anon` and `authenticated` hold NO privilege on any public table, view or
> sequence, and new tables are granted to `service_role` only. A production project built from this baseline starts secure; the
> launch procedure verifies it (`docs/launch/CHIUBA_LAUNCH_TRIGGER_REGISTER.md`). Regenerate the baseline and fingerprint after
> every applied migration. Proven by `backend/tests/migration/fresh-baseline.isolated.test.ts` on a real
PostgreSQL engine, with a fault-injection check.

## Why a baseline was needed
The tracked migrations are **not** a complete, ordered description of the live schema:
* 49 legacy files have letter-suffixed versions (`20260704b_...`). The Supabase CLI only understands numeric
  versions, so they can never appear in the hosted history table. Their changes exist in Chiuba-dev (applied out of
  band, verified object by object) but a CLI-only build would skip them.
* Some older files describe an earlier design that was later changed **directly in the live database** with no
  migration file (for example `cycles_*` became `circles_*`, `consent_records.granted` became `accepted`,
  `identity_documents.storage_path` became `document_url`, `notifications.attempt_count/channel` and
  `scheduled_payments.recipient_account_number` no longer exist, `identity_documents.uploaded_at` is nullable).
  A fresh build from those files would not match the live database or the application code.
So the catalog, not the files, is the truth; the baseline is generated from it.

## What is here
| File | Purpose |
|---|---|
| `chiuba_schema_baseline_2026-11-06.sql` | schema-only baseline generated from Chiuba-dev (no data, no secrets); deterministic |
| `fresh_database_prerequisites.sql` | stand-ins for Supabase platform objects (API roles, `auth`/`storage` schemas, `auth.uid()` ...) for a **local** build |
| `schema_fingerprint.sql` | read-only catalog fingerprint; run on two databases and compare |
| `chiuba_schema_fingerprint_2026-11-06.json` | the fingerprint captured from Chiuba-dev (the expected result) |
| `../../scripts/generate-schema-baseline.js` | regenerates the baseline from a linked project (read-only) |
| `../../scripts/build-fresh-database.sh` | builds a fresh LOCAL database: prerequisites, baseline, then later migrations |
| `../../scripts/export-reference-data.js` | exports configuration tables (see "Reference data") for review |

## The process (repeatable)
1. Start a local PostgreSQL and run `scripts/build-fresh-database.sh <name> [port]`. It refuses non-local
   addresses and non-empty databases, applies prerequisites and the baseline, then any tracked migration whose
   version is newer than the baseline's last (`20261106100000`, the API-role revoke).
2. Run `schema_fingerprint.sql` on the new database and compare with `chiuba_schema_fingerprint_*.json`
   (the automated test does exactly this with PGlite).
3. Load reference data (below).
4. On a fresh **hosted** project, tell the CLI that the baseline's versions are already contained:
   `supabase migration repair --status applied <each numeric version up to 20261106100000>` (never run `db push`
   from an old history: it would try to execute the legacy files again).

## Rules that keep this safe
* The baseline lives in `supabase/baseline/`, **not** in `supabase/migrations/`, so the CLI never applies it to an
  existing environment. Existing environments (Chiuba-dev, and later production) keep their own history.
* No historical migration file was renamed, edited (apart from one stale comment) or marked applied without
  evidence. The 49 letter-suffixed files stay where they are as history.
* The **held** migration `20261104110000` (dual-run store, awaiting counsel) is not in the baseline, because it is
  not applied anywhere, and the build script never applies it. `supabase/proposed/*` is never applied by the script.
* After every new migration is applied to Chiuba-dev, regenerate the baseline and fingerprint and keep the test
  green (`node scripts/generate-schema-baseline.js ...`, then re-capture the fingerprint).

## Reference data (configuration) is not in the baseline
A working environment also needs configuration rows. They live in these tables (counts on Chiuba-dev, 2026-11-06):
`rule_definitions` 42, `data_retention_policies` 9, `fee_rules` 6, `compliance_tracking` 6, `risk_policies` 2,
`system_state` 1, `admin_roles` 64 (5 real, 59 test residue), `referral_reward_policies` 63 (1 active, 62 test
residue from 14 days of test runs). Because test residue sits beside the real rows, the export is **not** committed
automatically: `scripts/export-reference-data.js` writes it for review, with `--where` filters (for example
`--where referral_reward_policies="is_active"`). A reviewed export was loaded into a fresh database and the counts
matched. **Decision needed from the founder:** which rows are production-intended (fee and rule values are policy).

## Limits (stated plainly)
* Equivalence is proven for the **public** schema. Supabase-managed schemas (`auth`, `storage`, `graphql`, vault)
  are provided by the platform; the three avatar storage policies in the `storage` schema are not in this
  baseline and must be created on a hosted project (`20260812_avatar_system.sql` documents them).
* The proof ran on PGlite (a real PostgreSQL engine, version newer than Chiuba-dev's) and, when memory allowed, on
  the native local PostgreSQL (see the follow-up document). Differences between engine versions that are only
  catalog representation (PostgreSQL 18 lists NOT NULL as constraints) are excluded in the fingerprint.
* Sequence current values and all data are, by design, not part of a schema baseline.
