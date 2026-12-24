-- Rollback of 20261110100000_audit_foundation.sql. Removes the append-only / protection triggers and the trace function; the audit columns are KEPT on purpose (dropping them would destroy evidence
-- that has been written since). If the columns must go too, export audit_logs first and drop them by hand.
BEGIN;
DROP FUNCTION IF EXISTS public.financial_trace(uuid);
DROP TRIGGER IF EXISTS trg_events_no_truncate ON public.events;
DROP TRIGGER IF EXISTS trg_events_protect ON public.events;
DROP FUNCTION IF EXISTS public.events_protect();
DROP TRIGGER IF EXISTS trg_admin_actions_no_truncate ON public.admin_actions;
DROP TRIGGER IF EXISTS trg_admin_actions_append_only ON public.admin_actions;
DROP TRIGGER IF EXISTS trg_audit_logs_no_truncate ON public.audit_logs;
DROP TRIGGER IF EXISTS trg_audit_logs_append_only ON public.audit_logs;
DROP FUNCTION IF EXISTS public.audit_block_mutation();
COMMIT;
