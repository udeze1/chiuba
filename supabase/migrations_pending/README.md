# Migrations Pending (recovery staging — not real migrations)

These two files are held here deliberately, **outside** `supabase/migrations/`, as
part of the migration-history recovery documented in `RECOVERY_STATUS.md`. Do not
move them into `supabase/migrations/` except as described there.

| File | Status |
|---|---|
| `20260702_events_processed_at.sql` | Already applied live in production (verified byte-for-byte: column type, nullability, default, and all three index definitions match). Needs a new, uniquely-timestamped filename before it can be re-added to `supabase/migrations/`, since `20260702` collides with `20260702_consent_records_v2.sql`. |
| `20260707_notification_platform_schema.sql` | Never applied. This is the actual Notification & Relationship Platform Milestone 1 work — the goal of this whole recovery detour. Move back into `supabase/migrations/` only after the migration history is confirmed clean. |

See `RECOVERY_STATUS.md` at the repo root for the full recovery plan and current checkpoint.
