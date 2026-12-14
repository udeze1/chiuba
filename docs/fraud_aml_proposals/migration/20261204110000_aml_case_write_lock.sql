-- PROPOSED v2, M2 of 2. NOT applied. Install ONLY after every application route that changes status or assignment calls aml_case_transition() and that release is running.
BEGIN;
REVOKE UPDATE, DELETE, TRUNCATE ON public.aml_cases FROM service_role;
GRANT UPDATE (metadata, updated_at) ON public.aml_cases TO service_role;
COMMIT;
