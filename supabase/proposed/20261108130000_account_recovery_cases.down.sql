-- Rollback of 20261108130000_account_recovery_cases.sql. Drops the recovery functions and the case table (the audit_logs rows they wrote are kept: they are history).
BEGIN;
DROP FUNCTION IF EXISTS public.complete_account_recovery_case(uuid, uuid, uuid);
DROP FUNCTION IF EXISTS public.decide_account_recovery_case(uuid, uuid, text, text, jsonb);
DROP FUNCTION IF EXISTS public.open_account_recovery_case(uuid, text, uuid, uuid, boolean, uuid);
DROP TABLE IF EXISTS public.account_recovery_cases;
COMMIT;
