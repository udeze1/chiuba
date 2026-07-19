-- Reconciliation review, found live: the scheduled reconciliation_run cron
-- job goes through scheduler.ts's distributed lock (scheduler_runs' partial
-- unique index), but POST /reconciliation/run — the manual admin trigger —
-- calls runReconciliation() directly, with no lock at all. Two concurrent
-- calls (an admin double-click racing the 2am job, or two admins at once)
-- would run two full passes simultaneously: ~10 minutes of duplicate DB load
-- each, and two reconciliation_runs rows double-counting the same window.
-- Not a financial-correctness risk (every write here is additive/idempotent
-- — settlement_states' own unique constraint already prevents a bad upsert),
-- but a real, avoidable race. Unique index on a constant expression, filtered
-- to status='running', enforces "at most one reconciliation run in flight at
-- a time" the same way scheduler_runs_one_active_per_job does per job.

CREATE UNIQUE INDEX reconciliation_runs_one_active
  ON reconciliation_runs ((1))
  WHERE status = 'running';
