# Migration Recovery — Checkpoint Status

**Last updated:** 2026-07-08
**Status:** ✅ COMPLETE — migration history is fully clean and the Notification &
Relationship Platform Milestone 1 schema is live in production.

## Why this existed

While applying Milestone 1 of the Notification & Relationship Platform (a new
migration, `notification_platform_schema`), an audit of the pending migration
backlog found that the remote database's migration history was out of sync
with the local `supabase/migrations/` folder — several migrations were applied
manually in the past (via the SQL Editor) without being recorded by the
Supabase CLI's tracking table. Two version-number collisions were also found
in the local filenames. This file tracked the recovery of that migration
history using Supabase's officially documented recovery procedure
(`migration repair` + verification) — not an ad hoc fix.

## Docker was abandoned, on purpose

Docker Desktop on the local Windows machine was never part of the actual goal
— it was only needed for `supabase db pull`'s shadow-database replay, used as
an extra double-check before adding new schema. Docker proved unreliable
across multiple attempts (elevated-privileges error, then a mid-pull backend
crash that filled the disk), and a follow-up attempt to move the check to
GitHub Codespaces was also abandoned once the disk-space problem was resolved
locally. The recovery was completed entirely without Docker, using two
Docker-free tools instead:

- `supabase migration repair --status applied|reverted <version> --linked` —
  writes only to the CLI's own tracking table (`supabase_migrations.schema_migrations`),
  never touches schema.
- `supabase db query --linked` — runs read-only SQL directly against the live
  database via the Management API, used to verify indexes/constraints/triggers
  and to compare recorded migration statements against local files.
- `supabase db push --linked` — pushes new migration files directly to the
  remote database. Does not require Docker.

## Final verification performed

- **`consent_records` baseline (`20260701_consent_records.sql`):** live table's
  indexes (`pg_indexes`), constraints (`pg_constraint`), and triggers
  (`pg_trigger`) queried directly — only the primary key exists, no other
  indexes/constraints/triggers. Reconstructed baseline columns/nullability/defaults
  were compared against live schema alongside `20260702_consent_records_v2.sql`'s
  `ALTER` statements (rename `granted`→`accepted`, six new columns, three new
  defaults) — baseline + v2, replayed conceptually, match the live schema
  exactly, column for column.
- **`events_processed_at`:** a prior (interrupted) session had already renamed
  and pushed this migration to production under version `20260708` — confirmed
  by pulling the exact recorded SQL statements from
  `supabase_migrations.schema_migrations` and diffing them line-for-line
  against the held file. Identical. The local file was renamed/moved to match
  (`supabase/migrations/20260708_events_processed_at.sql`) — no re-execution,
  pure bookkeeping to bring the repo back in sync with reality.
- **`20260701_consent_records.sql`** repaired as applied (`migration repair`,
  tracking-table only — the table already existed in production).
- **Full history confirmed clean:** `supabase migration list --linked` shows
  Local and Remote matching on every version (20260701–20260708), and
  `supabase db push --linked --dry-run` reported "Remote database is up to
  date" before the new migration was added.

## Notification & Relationship Platform Milestone 1 — applied

`20260707_notification_platform_schema.sql` moved from `supabase/migrations_pending/`
into `supabase/migrations/` and pushed with `supabase db push --linked --include-all`
(the `--include-all` flag was required only because this file's timestamp,
`20260707`, sorts before the already-applied `20260708` — a numbering artifact
of this same recovery, not a conflict; the migration touches entirely new
tables). Push succeeded. Verified live via the migration's own smoke-test
queries:

- Four tables created: `notifications`, `device_tokens`,
  `notification_preferences`, `notification_dead_letter`.
- Indexes present: 6 on `notifications`, 3 on `device_tokens`, 1 on
  `notification_preferences`, 2 on `notification_dead_letter`.
- Row Level Security enabled on all four tables.
- `supabase/schema.ts` regenerated from the linked remote database
  (`npx supabase gen types typescript --linked`) — confirmed valid TypeScript
  containing all four new table types.

## Final migration state

`supabase/migrations/` now contains eight migrations, fully synced with
remote: `20260701_consent_records`, `20260702_consent_records_v2`,
`20260703_financial_metrics_kpi_columns`, `20260704_scheduler_runs`,
`20260705_security_layer`, `20260706_group_behavior_intelligence`,
`20260707_notification_platform_schema`, `20260708_events_processed_at`.

`supabase/migrations_pending/` is now empty and has been removed.

## Guardrails honored throughout

- No historical migration file was renamed or deleted except the two files
  explicitly staged in `migrations_pending/` for this recovery, and only
  after their content was verified byte-for-byte / statement-for-statement
  against production.
- No migration was hand-authored as a substitute for direct verification —
  the `consent_records` baseline was reconstructed from documented,
  cross-checked sources (see prior verification notes in git history of this
  file) and then independently re-verified against live `pg_indexes` /
  `pg_constraint` / `pg_trigger` before being trusted.
- No secret (Supabase access token, service role key, DB password) was ever
  committed to git.
- RLS enablement status for `authentication`, `identity_verification`, and
  `users` remains a separate, deliberately deferred pre-launch item — not
  bundled into this cleanup.

## Next step

Merge `recovery/migration-cleanup` back into `master`.
