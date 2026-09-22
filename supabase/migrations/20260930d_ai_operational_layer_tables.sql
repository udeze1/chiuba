-- AI Operational Layer V1, Phase 2 — shared finding/evidence data model
-- (docs/AI_OPERATIONAL_LAYER_V1_ARCHITECTURE.md, Section 6).
--
-- Two new, additive tables. This is the ONLY write surface the AI layer
-- has anywhere in the system — no existing table is altered by this
-- migration, and no AI code path anywhere writes to any table other than
-- these two (verified by code review, same discipline pre-AI Task 2's
-- read-only trust-engine route was held to).
--
-- ai_findings — one row per validated AI investigation output. `domain`
-- discriminates the 4 domains (reconciliation/treasury share one domain
-- value per the architecture doc's own Section 3.1, since Treasury alerts
-- flow through the same reconciliation_critical_finding-adjacent trigger
-- path) rather than 4 separate tables — mirrors this codebase's own
-- established precedent of one reconciliation_mismatches table serving 9
-- check types via an issue_type column, not 9 tables.
--
-- evidence is a JSON array of {table, id} pointers into REAL source rows —
-- never inlined/copied data. The dashboard always re-resolves these live
-- (Section 6's own "evidence-lineage guarantee").
--
-- status is the FINDING's own lifecycle (open -> acknowledged/escalated/
-- dismissed/resolved), entirely separate from whatever the underlying
-- deterministic system's own status already is (reconciliation_mismatches.
-- resolved, aml_cases.case_status, etc.) — this table never touches those.
--
-- RLS: enabled, zero policies — identical pattern to every other
-- backend-only table in this codebase (see 20260705_security_layer.sql).
-- service_role (the Node backend) bypasses RLS by design; no anon/
-- authenticated client can read or write either table directly, ever.

CREATE TABLE public.ai_findings (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id              text NOT NULL DEFAULT 'chiuba-main',
  domain              text NOT NULL CHECK (domain IN ('reconciliation', 'fraud_aml', 'trust', 'security')),
  finding_type        text NOT NULL,
  severity            text NOT NULL CHECK (severity IN ('informational', 'notable', 'high', 'critical')),
  entity_type         text,
  entity_id           text,
  evidence            jsonb NOT NULL DEFAULT '[]'::jsonb,
  narrative           text NOT NULL,
  recommended_action  text,
  model_version       text,
  prompt_version      text,
  status              text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'acknowledged', 'escalated', 'dismissed', 'resolved', 'validation_failed', 'analysis_failed')),
  related_event_id    uuid REFERENCES public.events(id),
  created_at          timestamptz NOT NULL DEFAULT now(),
  acknowledged_by     uuid REFERENCES auth.users(id),
  acknowledged_at     timestamptz,
  resolved_by         uuid REFERENCES auth.users(id),
  resolved_at         timestamptz,
  resolution_notes    text
);

CREATE INDEX idx_ai_findings_domain_status ON public.ai_findings (domain, status);
CREATE INDEX idx_ai_findings_entity ON public.ai_findings (entity_type, entity_id);
CREATE INDEX idx_ai_findings_severity_status ON public.ai_findings (severity, status);
CREATE INDEX idx_ai_findings_created_at ON public.ai_findings (created_at DESC);

ALTER TABLE public.ai_findings ENABLE ROW LEVEL SECURITY;

-- ai_investigation_runs — the observability/cost-control audit trail
-- (architecture doc Section 14). One row per OBSERVE->REPORT attempt,
-- success or failure, never user-facing. finding_id is nullable — an
-- investigation can conclude "nothing notable" and produce no finding at
-- all, which is a normal, successful outcome, not a failure.

CREATE TABLE public.ai_investigation_runs (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id            text NOT NULL DEFAULT 'chiuba-main',
  domain            text NOT NULL CHECK (domain IN ('reconciliation', 'fraud_aml', 'trust', 'security')),
  trigger_type      text NOT NULL CHECK (trigger_type IN ('event', 'scheduled', 'manual')),
  trigger_event_id  uuid REFERENCES public.events(id),
  status            text NOT NULL CHECK (status IN ('running', 'completed', 'failed', 'validation_failed')),
  finding_id        uuid REFERENCES public.ai_findings(id),
  model_provider     text,
  model_version      text,
  input_tokens       integer,
  output_tokens       integer,
  latency_ms          integer,
  error_message       text,
  started_at          timestamptz NOT NULL DEFAULT now(),
  completed_at         timestamptz
);

CREATE INDEX idx_ai_investigation_runs_domain_status ON public.ai_investigation_runs (domain, status);
CREATE INDEX idx_ai_investigation_runs_started_at ON public.ai_investigation_runs (started_at DESC);

ALTER TABLE public.ai_investigation_runs ENABLE ROW LEVEL SECURITY;
