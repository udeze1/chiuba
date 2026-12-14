-- RT-09: page the on-call admins when an ESSENTIAL scheduled job fails.
-- Adds the event_type enum value the alert is emitted with (see
-- backend/src/lib/jobAlerting.ts, scheduler.ts, eventRegistry.ts RT-09).
-- Additive and idempotent. Until this is applied, the alert's emitEvent() call
-- is rejected by the database, logged, and ignored: the job failure itself is
-- still recorded (scheduler_runs, system_events_aggregated) and shown on the
-- dashboard. Nothing else depends on it.
ALTER TYPE event_type ADD VALUE IF NOT EXISTS 'scheduled_job_failure_alert';
