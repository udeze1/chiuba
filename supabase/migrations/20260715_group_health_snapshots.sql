-- Ops Dashboard: Group Health Monitor
--
-- groupHealth.ts already computes a health band (resilient/healthy/stable/
-- fragile/unhealthy) and a low/medium/high-risk member composition breakdown
-- every time it runs, but historically only persisted the raw score to
-- groups.group_health_score and console.logged the rest — meaning no trend
-- over time was ever recoverable. This table captures one row per
-- computation so the Ops Dashboard can show a real history/trend, not just
-- a single point-in-time number.

CREATE TABLE IF NOT EXISTS group_health_snapshots (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id              UUID NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  score                 INTEGER NOT NULL,
  band                  TEXT NOT NULL,
  low_risk_members      INTEGER NOT NULL,
  medium_risk_members   INTEGER NOT NULL,
  high_risk_members     INTEGER NOT NULL,
  performance_score     NUMERIC,
  composition_score     NUMERIC,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_group_health_snapshots_group_time
  ON group_health_snapshots (group_id, created_at DESC);

ALTER TABLE group_health_snapshots ENABLE ROW LEVEL SECURITY;
