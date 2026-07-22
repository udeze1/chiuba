-- Layer 20 (System Intelligence & Control) review, 2026-07-21.
--
-- system_events_aggregated, system_state_metrics, and system_risk_clusters
-- already existed live (backend/src/lib/systemIntelligence.ts has depended
-- on them since Layer 20 was first built) but had NO tracked migration
-- creating them anywhere in this repo — the same "untracked baseline"
-- pattern already documented in docs/INFRASTRUCTURE_ARCHITECTURE.md §5.
-- This migration closes that specific gap by making the live schema
-- reproducible from supabase/migrations/, matching exactly what a live
-- introspection confirmed exists today (columns, defaults, CHECK
-- constraints, indexes, and both RLS policies per table — including the
-- extra unconditional 'backend_service_role' policy already present
-- alongside each table's original '*_service_only' policy; functionally
-- redundant since service_role bypasses RLS regardless, but tracked
-- verbatim rather than silently dropped).
--
-- Everything below is IF NOT EXISTS / DROP-then-CREATE — safe to run
-- against the already-provisioned live database (no-ops there) and
-- sufficient to stand up a fresh environment identically.

CREATE TABLE IF NOT EXISTS system_events_aggregated (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_type      TEXT NOT NULL,
  source_layer    INTEGER NOT NULL,
  source_table    TEXT,
  entity_type     TEXT,
  entity_id       UUID,
  severity        TEXT DEFAULT 'low'
    CHECK (severity IN ('low', 'medium', 'high', 'critical')),
  status          TEXT DEFAULT 'open'
    CHECK (status IN ('open', 'investigating', 'resolved')),
  metadata        JSONB DEFAULT '{}'::jsonb,
  created_at      TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS system_state_metrics (
  id                          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  global_health_score         NUMERIC(5,2) DEFAULT 100.00,
  fraud_risk_score            NUMERIC(5,2) DEFAULT 0.00,
  ledger_integrity_score      NUMERIC(5,2) DEFAULT 100.00,
  reconciliation_score        NUMERIC(5,2) DEFAULT 100.00,
  transaction_success_rate    NUMERIC(5,2) DEFAULT 100.00,
  infrastructure_health_score NUMERIC(5,2) DEFAULT 100.00,
  active_alerts_count         INTEGER DEFAULT 0,
  last_updated_at             TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS system_risk_clusters (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  cluster_type        TEXT NOT NULL,
  risk_level          TEXT DEFAULT 'low'
    CHECK (risk_level IN ('low', 'medium', 'high', 'critical')),
  confidence_score    NUMERIC(5,2),
  affected_entities   JSONB DEFAULT '[]'::jsonb,
  detection_reason    TEXT,
  status              TEXT DEFAULT 'open'
    CHECK (status IN ('open', 'monitoring', 'resolved')),
  resolved_by         UUID REFERENCES auth.users(id),
  resolution_note     TEXT,
  first_detected_at   TIMESTAMPTZ DEFAULT NOW(),
  resolved_at         TIMESTAMPTZ
);

-- ── Indexes ──────────────────────────────────────────────────────────────────

CREATE INDEX IF NOT EXISTS idx_system_events_type
  ON system_events_aggregated(event_type);
CREATE INDEX IF NOT EXISTS idx_system_events_source_layer
  ON system_events_aggregated(source_layer);
CREATE INDEX IF NOT EXISTS idx_system_events_entity
  ON system_events_aggregated(entity_id);
CREATE INDEX IF NOT EXISTS idx_system_events_created_at
  ON system_events_aggregated(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_system_events_severity_time
  ON system_events_aggregated(severity, created_at DESC)
  WHERE severity IN ('high', 'critical');

CREATE INDEX IF NOT EXISTS idx_system_metrics_updated
  ON system_state_metrics(last_updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_risk_clusters_type
  ON system_risk_clusters(cluster_type);
CREATE INDEX IF NOT EXISTS idx_risk_clusters_level
  ON system_risk_clusters(risk_level);
CREATE INDEX IF NOT EXISTS idx_risk_clusters_status
  ON system_risk_clusters(status);
CREATE INDEX IF NOT EXISTS idx_risk_clusters_open_high
  ON system_risk_clusters(risk_level, status)
  WHERE status IN ('open', 'monitoring')
  AND risk_level IN ('high', 'critical');

-- ── RLS ──────────────────────────────────────────────────────────────────────

ALTER TABLE system_events_aggregated ENABLE ROW LEVEL SECURITY;
ALTER TABLE system_state_metrics ENABLE ROW LEVEL SECURITY;
ALTER TABLE system_risk_clusters ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS system_events_aggregated_service_only ON system_events_aggregated;
CREATE POLICY system_events_aggregated_service_only
ON system_events_aggregated FOR ALL
USING (auth.role() = 'service_role')
WITH CHECK (auth.role() = 'service_role');

DROP POLICY IF EXISTS backend_service_role ON system_events_aggregated;
CREATE POLICY backend_service_role
ON system_events_aggregated FOR ALL
TO service_role
USING (true)
WITH CHECK (true);

DROP POLICY IF EXISTS system_state_metrics_service_only ON system_state_metrics;
CREATE POLICY system_state_metrics_service_only
ON system_state_metrics FOR ALL
USING (auth.role() = 'service_role')
WITH CHECK (auth.role() = 'service_role');

DROP POLICY IF EXISTS backend_service_role ON system_state_metrics;
CREATE POLICY backend_service_role
ON system_state_metrics FOR ALL
TO service_role
USING (true)
WITH CHECK (true);

DROP POLICY IF EXISTS system_risk_clusters_service_only ON system_risk_clusters;
CREATE POLICY system_risk_clusters_service_only
ON system_risk_clusters FOR ALL
USING (auth.role() = 'service_role')
WITH CHECK (auth.role() = 'service_role');

DROP POLICY IF EXISTS backend_service_role ON system_risk_clusters;
CREATE POLICY backend_service_role
ON system_risk_clusters FOR ALL
TO service_role
USING (true)
WITH CHECK (true);
