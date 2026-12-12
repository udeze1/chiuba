-- ROLLBACK of 20261117150000_financial_integrity_findings: drops the read-only functions (every signature that has existed).
BEGIN;
DROP FUNCTION IF EXISTS public.financial_integrity_findings(text[], text[]);
DROP FUNCTION IF EXISTS public.financial_integrity_findings(text[]);
DROP FUNCTION IF EXISTS public.financial_integrity_report(text[], integer, text[]);
DROP FUNCTION IF EXISTS public.financial_integrity_report(text[], integer);
DROP FUNCTION IF EXISTS public.financial_integrity_report(text[]);
COMMIT;
