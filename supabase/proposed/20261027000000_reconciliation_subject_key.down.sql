-- Rollback for 20261027000000_reconciliation_subject_key.sql                PROPOSED, NOT APPLIED
DROP INDEX IF EXISTS public.reconciliation_mismatches_one_open_per_subject;
ALTER TABLE public.reconciliation_mismatches DROP COLUMN IF EXISTS subject_key;
