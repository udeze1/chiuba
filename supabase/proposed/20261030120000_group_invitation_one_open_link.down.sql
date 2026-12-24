-- Rollback for 20261030120000_group_invitation_one_open_link.sql. Removes only the index; no data is touched.
DROP INDEX IF EXISTS public.uq_group_invitation_links_one_open_per_group;
