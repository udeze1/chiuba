# Migration Recovery — Checkpoint Status

**Last updated:** 2026-07-06
**Status:** ⏸ PAUSED — waiting on Docker Desktop to be installed and running with elevated privileges before continuing.

## Why this exists

While applying Milestone 1 of the Notification & Relationship Platform (a new
migration, `notification_platform_schema`), an audit of the pending migration
backlog found that the remote database's migration history was out of sync
with the local `supabase/migrations/` folder — several migrations were applied
manually in the past (via the SQL Editor) without being recorded by the
Supabase CLI's tracking table. Two version-number collisions were also found
in the local filenames. This file tracks the recovery of that migration
history using Supabase's officially documented recovery procedure
(`migration repair` + `db pull`) — not an ad hoc fix.

## Current state

- `supabase/migrations/` contains only the **five** migrations that are
  confirmed clean and fully synced with remote: `20260702_consent_records_v2`,
  `20260703_financial_metrics_kpi_columns`, `20260704_scheduler_runs`,
  `20260705_security_layer`, `20260706_group_behavior_intelligence`.
- Two files are temporarily held **outside** the migrations folder, unmodified,
  pending the next step:

  | File | Location | Why it's held |
  |---|---|---|
  | `20260702_events_processed_at.sql` | `C:\Users\DELL\AppData\Local\Temp\claude\C--Users-DELL-chiuba\9809fd2e-c969-4148-acf3-0b9688568502\scratchpad\migration_holding\` | Shared version `20260702` with `consent_records_v2` — needs `db pull` to generate a correctly, uniquely timestamped replacement. **Do not rename or delete — content preserved for comparison.** |
  | `20260707_notification_platform_schema.sql` | same holding folder | The actual Milestone 1 work (renamed from `20260706` to avoid colliding with `group_behavior_intelligence`). Never applied. Moved aside only so `db pull` could run against a fully-reconciled folder. **This is the real goal — bring it back once the historical cleanup is done.** |

- No migration SQL has been executed against the database in this recovery
  process. Only the tracking table (`supabase_migrations.schema_migrations`)
  has been modified, via `migration repair`.
- No file has been hand-authored as a substitute for `db pull`'s output —
  explicitly ruled out; the official workflow is being followed as-is.

## Repair steps completed so far

1. ✅ `supabase migration repair --status applied 20260703 20260704 20260705 20260706 --linked`
   — marked the four already-applied, non-colliding migrations as applied in
   the tracking table.
2. ✅ `supabase migration repair --status reverted 20260702001 --linked`
   — removed the orphaned, manually-inserted tracking row that had no valid
   local file (the root cause of the original `db push` blocking error).
3. ✅ Verified with `supabase migration list` — `20260702`–`20260706` all show
   matched; only the (now-isolated) `events_processed_at` gap and the new
   `20260707` migration remain unmatched, exactly as expected.
4. ⏸ `supabase db pull --linked` — attempted twice. First blocked by the local
   version collision (fixed by moving `events_processed_at.sql` out). Second
   attempt got past that check but failed needing a Docker-based shadow
   database:
   `failed to inspect docker image: ... the docker client must be run with
   elevated privileges to connect`. **This is the current blocker.**

## Exact next command to run once Docker Desktop is installed and running (with elevated privileges if Windows requires it)

From the project root:

```
cd C:\Users\DELL\chiuba
supabase db pull --linked
```

**Stop immediately after this command completes** — do not run `db push` or
move any files yet. The next step is to compare the newly generated migration
file against the preserved original
(`...\migration_holding\20260702_events_processed_at.sql`) for equivalence,
report the result, and only then decide whether to retire the old file.

## Remaining steps after `db pull` succeeds (unchanged from the original plan)

1. Compare the generated migration against the preserved
   `20260702_events_processed_at.sql`.
2. If equivalent, retire the old file (exact method — delete vs. archive — to
   be confirmed at that point, not assumed).
3. Run `supabase migration list` and `supabase db push --linked --dry-run` to
   confirm the migration history is fully clean.
4. Move `20260707_notification_platform_schema.sql` back into
   `supabase/migrations/`.
5. Run `supabase db push --linked` to apply the Notification Platform
   Milestone 1 schema — the original goal of this entire detour.
6. Verify the four new tables, enums, indexes, constraints, and RLS policies
   were created successfully (per the smoke-test queries already included at
   the bottom of the migration file itself).

## Guardrails to keep honoring

- No historical migration file gets renamed or deleted — only the new
  `20260707` file was ever renamed, and only because it had zero prior
  application history.
- No migration gets hand-authored as a substitute for official tooling output.
- RLS enablement status (`20260705_security_layer.sql`'s actual effect) remains
  a separate, deliberately deferred decision — not to be bundled into this
  cleanup.
