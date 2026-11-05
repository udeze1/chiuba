-- Rollback for 20261030160000_group_obligation_evidence.sql (M1). Run AFTER rolling back M1b/M2a/M2b, which depend on the shared helpers.
-- Removes ONLY the capture machinery. The evidence tables, their rows and their protection triggers are KEPT on purpose: a rollback must
-- never destroy evidence. (Dropping a table is a deliberate, separate owner action and is not part of this script.)
DROP TRIGGER IF EXISTS trg_goe_insert ON public.group_cycle_contributions;
DROP TRIGGER IF EXISTS trg_goe_update ON public.group_cycle_contributions;
DROP TRIGGER IF EXISTS trg_goe_delete ON public.group_cycle_contributions;
DROP FUNCTION IF EXISTS public.evidence_note_obligation_divergence(uuid, text);
DROP FUNCTION IF EXISTS public.run_evidence_divergence_check();
DROP FUNCTION IF EXISTS public.evidence_check_obligations(uuid);
DROP FUNCTION IF EXISTS public.goe_capture();
DROP FUNCTION IF EXISTS public.goe_classify(public.group_cycle_contributions, public.group_cycle_contributions);
DROP FUNCTION IF EXISTS public.goe_tracked(public.group_cycle_contributions);
