-- Rollback for 20261028150000_leadership_cap_guard.sql. Removes only the two triggers and their functions; no data is touched.
DROP TRIGGER IF EXISTS trg_enforce_leadership_cap_on_group_revival ON public.groups;
DROP FUNCTION IF EXISTS public.enforce_leadership_cap_on_group_revival();
DROP TRIGGER IF EXISTS trg_enforce_leadership_cap ON public.group_members;
DROP FUNCTION IF EXISTS public.enforce_leadership_cap();
