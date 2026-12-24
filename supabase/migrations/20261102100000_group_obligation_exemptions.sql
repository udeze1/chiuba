-- Stage 3 / Phase 2: append-only exemption records for obligations whose non-payment is attributable to a confirmed provider, platform or administrative cause.
-- WRITTEN BUT NOT APPLIED. Do not run this against any database until it has been reviewed and verified (docs/stage3-review/FINANCIAL_INTELLIGENCE_EXECUTION_ROADMAP.md).
-- Depends on 20261030160000 (public.evidence_block_mutation, the same append-only guard used by group_obligation_events).
--
-- WHY: a member must not be recorded as a personal defaulter for a failure that was not theirs, and the history must still show what happened. The obligation, its
-- events and the miss are never changed; an exemption is a separate, attributed row that the read-only classification overlays.
-- Rollback: DROP TABLE public.group_obligation_exemptions; (nothing else depends on it).

BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS public.group_obligation_exemptions (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  obligation_id uuid        NOT NULL,   -- group_cycle_contributions.id; deliberately NO foreign key (must outlive deletion, like the evidence log)
  cause         text        NOT NULL CHECK (cause IN ('provider_failure','platform_failure','maintenance','group_freeze','admin_action','other_documented')),
  note          text        NOT NULL CHECK (length(btrim(note)) > 0),
  evidence      jsonb       NOT NULL DEFAULT '{}'::jsonb,
  recorded_by   uuid        NOT NULL,
  recorded_at   timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS idx_goex_obligation ON public.group_obligation_exemptions (obligation_id, recorded_at);
-- Found by the local-engine verification (2026-11-03): without this, a retry or a race between the application's check and its insert could record the same exemption twice.
-- One exemption per (obligation, cause); a different cause for the same obligation is still a legitimate separate record.
CREATE UNIQUE INDEX IF NOT EXISTS uq_goex_obligation_cause ON public.group_obligation_exemptions (obligation_id, cause);

ALTER TABLE public.group_obligation_exemptions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.group_obligation_exemptions FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON TABLE public.group_obligation_exemptions TO service_role;
REVOKE ALL ON SEQUENCE public.group_obligation_exemptions_id_seq FROM PUBLIC, anon, authenticated;
GRANT USAGE ON SEQUENCE public.group_obligation_exemptions_id_seq TO service_role;

-- append-only for every role, ALWAYS mode (same protection as the evidence log)
DROP TRIGGER IF EXISTS trg_goex_immutable_row ON public.group_obligation_exemptions;
CREATE TRIGGER trg_goex_immutable_row BEFORE UPDATE OR DELETE ON public.group_obligation_exemptions
  FOR EACH ROW EXECUTE FUNCTION public.evidence_block_mutation();
ALTER TABLE public.group_obligation_exemptions ENABLE ALWAYS TRIGGER trg_goex_immutable_row;
DROP TRIGGER IF EXISTS trg_goex_no_truncate ON public.group_obligation_exemptions;
CREATE TRIGGER trg_goex_no_truncate BEFORE TRUNCATE ON public.group_obligation_exemptions
  FOR EACH STATEMENT EXECUTE FUNCTION public.evidence_block_mutation();
ALTER TABLE public.group_obligation_exemptions ENABLE ALWAYS TRIGGER trg_goex_no_truncate;

COMMIT;
