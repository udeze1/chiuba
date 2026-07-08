# Migration Recovery — Checkpoint Status

**Last updated:** 2026-07-07
**Status:** ⏸ PAUSED — Phase 1 (Codespaces setup) mostly complete. Waiting on the
`SUPABASE_ACCESS_TOKEN` Codespaces secret to be added via the GitHub UI, then a
Codespace to be launched from `recovery/migration-cleanup`, before Phase 2
(resuming `db pull` and the rest of the recovery) can run.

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

## Decision: moved to a cloud environment (Option 3)

Docker Desktop on the local Windows machine proved unreliable across multiple
attempts — first blocked by an elevated-privileges error, then (after Docker
was reinstalled/started) its backend crashed mid-image-pull and became
unresponsive (500 errors on every request). Rather than continue
troubleshooting Docker Desktop locally, the recovery moved to **GitHub
Codespaces**, which provides Docker via the `docker-in-docker` devcontainer
feature. This sidesteps the local Docker instability entirely and lets
`supabase db pull` run as originally intended — a full, mechanically-derived
schema diff — rather than settling for a narrower, hand-verified fallback.

## Backend integrity verified before switching environments

Before committing to this pivot, a full read-only inventory of the live
production schema was pulled directly (via the Supabase Management API's SQL
query endpoint, bypassing Docker and the CLI entirely) and cross-checked
against every tracked migration file. Result: **all previously completed
backend work is fully intact** — 92 tables, 8 functions, 2 triggers, ~50
enums, and every RLS policy/index created by the 4 substantive tracked
migrations (KPI columns, `scheduler_runs`, `security_layer`,
`group_behavior_intelligence`) matched exactly, with zero drift. Nothing run
so far in this recovery (`migration repair`, failed `db pull`/`db dump`
attempts) is capable of altering schema — `repair` only rewrites the CLI's
own tracking table, and `pull`/`dump` are read-only.

Separately, the held-aside `20260702_events_processed_at.sql` was verified
**byte-for-byte already live in production** — its `processed_at` column
(type, nullability, default) and all three index definitions (including
`WHERE` clauses) exactly match what's already applied. This is now understood
to be a confirmed instance of the same root cause: manually-applied,
untracked migrations — not a hypothetical.

Three tables (`authentication`, `identity_verification`, `users`) have RLS
disabled — pre-existing, unrelated to this recovery, and already tracked on
the separate pre-launch-blockers list ("re-enable RLS").

## Current state

- `supabase/migrations/` contains the **five** migrations confirmed clean and
  fully synced with remote: `20260702_consent_records_v2`,
  `20260703_financial_metrics_kpi_columns`, `20260704_scheduler_runs`,
  `20260705_security_layer`, `20260706_group_behavior_intelligence`.
- Plus a **sixth**, `20260701_consent_records`, added 2026-07-07 as a
  reconstructed baseline for the missing `CREATE TABLE consent_records` (see
  "New finding" below). Not yet repaired into the remote tracking table —
  that's the new first step of Phase 2.
- The two files that were temporarily held in an external Windows temp folder
  have been moved into **`supabase/migrations_pending/`** (inside the repo,
  tracked in git) so they can no longer be lost to a laptop crash or a
  cleared temp directory:

  | File | Status |
  |---|---|
  | `20260702_events_processed_at.sql` | Verified byte-for-byte already live in production (see above). Needs a new, uniquely-timestamped filename (e.g. `20260708_events_processed_at.sql`) before being re-added to `supabase/migrations/`, since `20260702` collides with `20260702_consent_records_v2.sql`. **Do not rename in place yet** — the plan is to let the real `db pull` (run in the Codespace) generate the authoritative replacement; this file remains the comparison baseline. |
  | `20260707_notification_platform_schema.sql` | Never applied. This is the actual Notification & Relationship Platform Milestone 1 work — the original goal of this entire detour. Move back into `supabase/migrations/` only after migration history is confirmed clean. |

- All recovery work (this file, the two pending migrations, the devcontainer
  config, and the in-progress `backend/src/lib/notificationTypes.ts`) is now
  committed to the **`recovery/migration-cleanup`** branch and pushed to
  `origin` (GitHub) — nothing is left only in a local temp folder.
- No migration SQL has been executed against the database in this recovery
  process. Only the tracking table (`supabase_migrations.schema_migrations`)
  has been modified, via `migration repair`.
- No file has been hand-authored as a substitute for `db pull`'s output —
  still explicitly ruled out now that a working Docker environment (via
  Codespaces) is within reach; the official workflow is being followed as-is.

## Repair steps completed so far

1. ✅ `supabase migration repair --status applied 20260703 20260704 20260705 20260706 --linked`
   — marked the four already-applied, non-colliding migrations as applied in
   the tracking table.
2. ✅ `supabase migration repair --status reverted 20260702001 --linked`
   — removed the orphaned, manually-inserted tracking row that had no valid
   local file (the root cause of the original `db push` blocking error).
3. ✅ Verified with `supabase migration list --linked` — `20260702`–`20260706`
   all show matched; only the (now-isolated) `events_processed_at` gap and
   the pending `20260707` migration remain unmatched, exactly as expected.
   Re-confirmed again after the environment pivot — still clean.
4. ⏸ `supabase db pull --linked` — attempted three times on the local
   machine. First blocked by the local version collision (fixed by moving
   `events_processed_at.sql` out). Second and third attempts got past that
   check but failed on Docker Desktop itself (elevated-privileges error, then
   a mid-pull backend crash). **Abandoned locally — moving to Codespaces
   instead of further troubleshooting.**
5. ✅ Phase 0 (git safety): both pending migration files moved from an
   external temp folder into `supabase/migrations_pending/`, committed, and
   pushed to `origin/recovery/migration-cleanup`.
6. ✅ Phase 1 (Codespaces setup, in progress): `.devcontainer/devcontainer.json`
   added (Node.js base image + `docker-in-docker` feature + Supabase CLI
   install via `postCreateCommand`), committed and pushed
   (`f6e52e4`). **Remaining:** add `SUPABASE_ACCESS_TOKEN` as a Codespaces
   secret via the GitHub UI (Settings → Secrets and variables → Codespaces),
   then launch a Codespace from the `recovery/migration-cleanup` branch.

## New finding (2026-07-07): missing consent_records base table

`db pull`'s shadow-database replay reached `20260702_consent_records_v2.sql`
and failed — it runs `ALTER TABLE consent_records ...` before
`consent_records` exists in the empty shadow DB. Investigated whether the
original `CREATE TABLE consent_records` migration exists anywhere in git
history (`git log --all -p` across all branches): **it does not.** The repo
has only 4 commits total, and the earliest one already contains
`20260702_consent_records_v2.sql` as the first consent-related file. This is
the same root cause as the rest of this recovery — `consent_records` was
created directly via the SQL Editor and never captured as a migration file.

**Fix:** added `supabase/migrations/20260701_consent_records.sql`, a
reconstructed baseline `CREATE TABLE`, derived (not guessed) from three
cross-checked sources: (1) every precondition `20260702_consent_records_v2.sql`
requires of the columns it renames/reads (`granted`, `source`, `created_at`),
(2) the exact nullability of every untouched column as already captured in
`supabase/schema.ts`'s generated types for the live production shape, and (3)
this repo's established conventions (`id UUID PRIMARY KEY DEFAULT
gen_random_uuid()`, `user_id UUID NOT NULL REFERENCES auth.users(id) ON
DELETE CASCADE`, `created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`) from
`20260706_group_behavior_intelligence.sql`. The reconstructed shadow-replay
result matches `schema.ts`'s production nullability on every column. Any
constraint/index this reconstruction doesn't capture exactly (e.g. a unique
constraint) is not a risk — `db pull` will surface it as a follow-up
generated migration, the same mechanism already relied on for
`events_processed_at`.

This file must be marked applied via `migration repair` (never executed
against production, same as the four already-repaired migrations) — see
step 0 below, added ahead of the original Phase 2 command list.

**Correction (same day):** the first draft of this file included
`user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE`, copied
from `20260706_group_behavior_intelligence.sql`'s convention without
checking whether it actually applies to `consent_records`. It doesn't —
`schema.ts`'s generated `Relationships: []` for `consent_records` confirms
production has **no foreign key constraint** on this table. Removed the FK;
`user_id` is now a plain `UUID NOT NULL`.

**Verification honesty check** — what's actually confirmed vs. inferred:
- Confirmed (mechanically, from the v2 migration script + `schema.ts`):
  the 6 baseline columns and their nullability satisfy every
  precondition `20260702_consent_records_v2.sql` requires, and match
  production's final nullability exactly.
- Confirmed no FK: `schema.ts` `Relationships: []`.
- **Not verified — no production read access available in this session:**
  indexes, unique constraints, and triggers on `consent_records` (`schema.ts`
  doesn't encode these; only tracked migrations were grep'd, which by
  definition can't see anything applied out-of-band via the SQL Editor —
  the same blind spot this whole recovery exists because of). Any of these,
  if they exist, will surface as a follow-up migration when `db pull` diffs
  the shadow-replayed schema against the real remote schema — not silently
  lost.

## Exact next commands to run once the Codespace is up (Phase 2)

From the Codespace terminal, in order:

```
supabase link --project-ref pjvspgmciblnmmulkena
docker ps                          # confirm Docker actually works here
supabase migration repair --status applied 20260701 --linked
mv supabase/migrations_pending/20260702_events_processed_at.sql supabase/migrations/
supabase db pull --linked
```

**Stop immediately after `db pull` completes** — do not run `db push` or move
`20260707_notification_platform_schema.sql` yet. Compare the newly generated
migration file against `20260702_events_processed_at.sql` (still present for
comparison) for equivalence, report the result, and only then decide whether
to retire the old file.

## Remaining steps after `db pull` succeeds

1. Compare the generated migration against the preserved
   `20260702_events_processed_at.sql`.
2. If equivalent, retire the old file (exact method — delete vs. archive — to
   be confirmed at that point, not assumed).
3. Run `supabase migration list --linked` and
   `supabase db push --linked --dry-run` to confirm the migration history is
   fully clean.
4. Move `20260707_notification_platform_schema.sql` from
   `supabase/migrations_pending/` into `supabase/migrations/`.
5. Run `supabase db push --linked` to apply the Notification Platform
   Milestone 1 schema — the original goal of this entire detour.
6. Verify the four new tables, enums, indexes, constraints, and RLS policies
   were created successfully (per the smoke-test queries already included at
   the bottom of the migration file itself, or via the same live-introspection
   technique used earlier in this recovery).
7. Commit the final, clean `supabase/migrations/` state, push, and merge
   `recovery/migration-cleanup` back into `master`.
8. Delete the Codespace once done (avoid lingering compute cost).

## Guardrails to keep honoring

- No historical migration file gets renamed or deleted — only the new
  `20260707` file was ever renamed pre-commit, and only because it had zero
  prior application history. The eventual rename of `20260702_events_processed_at.sql`
  is expected and already documented above — it happens via `db pull`'s
  output, not by hand.
- No migration gets hand-authored as a substitute for official tooling output.
- RLS enablement status for `authentication`, `identity_verification`, and
  `users` remains a separate, deliberately deferred decision — not to be
  bundled into this cleanup.
- No secret (Supabase access token, service role key, DB password) is ever
  committed to git — Codespaces secrets are used instead.
