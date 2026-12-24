-- Rollback for 20261030163000_group_member_payout_evidence.sql (M2b phase 1). Removes ONLY the capture machinery; events already written stay.
DROP TRIGGER IF EXISTS trg_gse_member_payout ON public.group_members;
DROP FUNCTION IF EXISTS public.evidence_check_members(uuid);
DROP FUNCTION IF EXISTS public.gse_capture_member();
DROP FUNCTION IF EXISTS public.gse_member_tracked(public.group_members);
