-- Restores the grants the schema baseline gives the service role on aml_cases. Immutability and history from M1 stay in force.
BEGIN;
GRANT UPDATE, DELETE, TRUNCATE ON public.aml_cases TO service_role;
COMMIT;
