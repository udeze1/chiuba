-- Rollback for 20261030161000_group_emergency_fund_evidence.sql (M1b). Removes ONLY the capture machinery; the events already written stay in
-- group_obligation_events (evidence is never destroyed by a rollback).
DROP TRIGGER IF EXISTS trg_goe_ef_debt_insert ON public.group_emergency_fund_debts;
DROP TRIGGER IF EXISTS trg_goe_ef_debt_update ON public.group_emergency_fund_debts;
DROP TRIGGER IF EXISTS trg_goe_ef_repayment_insert ON public.group_emergency_fund_debt_repayments;
DROP FUNCTION IF EXISTS public.evidence_check_debts(uuid);
DROP FUNCTION IF EXISTS public.goe_ef_capture_repayment();
DROP FUNCTION IF EXISTS public.goe_ef_capture_debt();
DROP FUNCTION IF EXISTS public.goe_ef_tracked(public.group_emergency_fund_debts);
