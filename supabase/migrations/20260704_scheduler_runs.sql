-- Scheduler infrastructure: background job tracking + distributed run lock
--
-- scheduler_runs records every job execution for monitoring.
-- The partial unique index on (job_name) WHERE status='running' acts as a
-- distributed advisory lock — only one backend instance can run each job at
-- any point in time. A second instance that tries to INSERT fails with
-- unique_violation (23505) and skips gracefully.

CREATE TABLE IF NOT EXISTS scheduler_runs (
  id            UUID         DEFAULT gen_random_uuid() PRIMARY KEY,
  job_name      TEXT         NOT NULL,
  status        TEXT         NOT NULL DEFAULT 'running',  -- running | completed | failed
  started_at    TIMESTAMPTZ  NOT NULL DEFAULT now(),
  completed_at  TIMESTAMPTZ,
  duration_ms   INTEGER,
  errors        JSONB,
  instance_id   TEXT         -- hostname + PID of the instance that owns this run
);

-- Distributed lock: only ONE 'running' record is allowed per job_name.
-- INSERT fails with 23505 (unique_violation) if another instance holds the lock.
CREATE UNIQUE INDEX IF NOT EXISTS scheduler_runs_one_active_per_job
  ON scheduler_runs (job_name)
  WHERE (status = 'running');

-- Fast reverse-chronological queries per job for the monitoring dashboard.
CREATE INDEX IF NOT EXISTS idx_scheduler_runs_job_started
  ON scheduler_runs (job_name, started_at DESC);
