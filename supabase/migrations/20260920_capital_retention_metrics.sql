-- Capital Intelligence — retention rollup (Task 11)
-- Additive aggregation table over capital_lots/capital_deployments. Same
-- RLS shape as every other intelligence table (confirmed live pattern).

CREATE TABLE capital_retention_metrics (
  id                              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id                         uuid NOT NULL REFERENCES auth.users(id),
  window_type                     public.window_type NOT NULL,
  avg_dwell_time_seconds          numeric,
  median_dwell_time_seconds       numeric,
  p90_dwell_time_seconds          numeric,
  pct_retained_7d                 numeric,
  pct_retained_30d                numeric,
  deployment_velocity             numeric,
  deployment_fragmentation_index  numeric,
  total_capital_in                numeric NOT NULL DEFAULT 0,
  total_capital_deployed          numeric NOT NULL DEFAULT 0,
  total_capital_retained          numeric NOT NULL DEFAULT 0,
  reversed_deployment_count       integer NOT NULL DEFAULT 0,
  reversed_deployment_amount      numeric NOT NULL DEFAULT 0,
  computed_at                     timestamptz NOT NULL DEFAULT now(),
  idempotency_key                 text UNIQUE,
  created_at                      timestamptz NOT NULL DEFAULT now(),
  updated_at                      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, window_type)
);

CREATE INDEX idx_capital_retention_user ON capital_retention_metrics (user_id);

ALTER TABLE capital_retention_metrics ENABLE ROW LEVEL SECURITY;

CREATE POLICY backend_service_role ON capital_retention_metrics FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY capital_retention_select_service_only ON capital_retention_metrics FOR SELECT USING (auth.role() = 'service_role');
CREATE POLICY capital_retention_insert_service_only ON capital_retention_metrics FOR INSERT WITH CHECK (auth.role() = 'service_role');
CREATE POLICY capital_retention_update_service_only ON capital_retention_metrics FOR UPDATE USING (auth.role() = 'service_role');
CREATE POLICY capital_retention_no_delete ON capital_retention_metrics FOR DELETE USING (false);
