-- Rollback of 20261110130000_evidence_retention.sql. Drops the functions and the hold table. erasure_operations is KEPT (append-only record of erasures already performed: dropping it would lose the only record
-- that lets a restore re-apply them). The added data_retention_policies columns are kept (configuration, harmless).
BEGIN;
DROP FUNCTION IF EXISTS public.reapply_erasures();
DROP FUNCTION IF EXISTS public.execute_erasure(uuid, uuid, uuid, text);
DROP FUNCTION IF EXISTS public.anonymise_personal_data(uuid);
DROP FUNCTION IF EXISTS public.plan_erasure(uuid);
DROP FUNCTION IF EXISTS public.erasure_blockers(uuid);
DROP TABLE IF EXISTS public.legal_holds;
COMMIT;
