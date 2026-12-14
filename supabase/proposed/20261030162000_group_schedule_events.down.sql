-- Rollback for 20261030162000_group_schedule_events.sql (M2a). Run AFTER rolling back M2b. Removes ONLY the capture machinery; the
-- table group_schedule_events, its rows and its protection triggers are KEPT (evidence is never destroyed by a rollback).
DROP TRIGGER IF EXISTS trg_gse_cycle_insert ON public.group_cycles;
DROP TRIGGER IF EXISTS trg_gse_cycle_update ON public.group_cycles;
DROP TRIGGER IF EXISTS trg_gse_cycle_delete ON public.group_cycles;
DROP FUNCTION IF EXISTS public.evidence_check_cycles(uuid);
DROP FUNCTION IF EXISTS public.gse_capture_cycle();
DROP FUNCTION IF EXISTS public.gse_cycle_tracked(public.group_cycles);
