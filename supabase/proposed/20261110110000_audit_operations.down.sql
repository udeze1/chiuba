-- Rollback of 20261110110000_audit_operations.sql. Drops the detector, the health report and the findings table; restores financial_trace to the previous (foundation) definition.
-- provider_interactions is KEPT (it is append-only evidence; dropping it would destroy it): archive it first if it must go. The actor_type constraint keeps 'webhook' (existing rows may use it).
BEGIN;
DROP FUNCTION IF EXISTS public.audit_health_report(integer);
DROP FUNCTION IF EXISTS public.audit_attempt_has_outcome(text, text, text);
DROP FUNCTION IF EXISTS public.detect_audit_discrepancies(interval, interval);
DROP TABLE IF EXISTS public.audit_discrepancies;
-- financial_trace: re-apply supabase/migrations/20261110100000_audit_foundation.sql (its CREATE OR REPLACE restores the earlier definition)
COMMIT;
