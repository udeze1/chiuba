-- ROLLBACK for 20261203100000_identity_record_protection.sql: drops the triggers and guard functions it created and restores the service role's table privileges.
-- The audit_block_mutation() function itself is NOT dropped (it is older and used by audit_logs and admin_actions). No record is changed.
BEGIN;
SET LOCAL lock_timeout = '5s';
DO $t$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['kyc_actions','identity_audit_logs','bvn_checks','nin_checks','sanctions_checks'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS trg_%1$s_append_only ON public.%1$I', t);
    EXECUTE format('DROP TRIGGER IF EXISTS trg_%1$s_no_truncate ON public.%1$I', t);
  END LOOP;
  FOREACH t IN ARRAY ARRAY['kyc_profiles','identity_verification','identity_documents','consent_records','aml_cases'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS trg_%1$s_no_hard_delete ON public.%1$I', t);
    EXECUTE format('DROP TRIGGER IF EXISTS trg_%1$s_no_truncate ON public.%1$I', t);
  END LOOP;
END $t$;
DROP TRIGGER IF EXISTS trg_identity_verification_forward_only ON public.identity_verification;
DROP TRIGGER IF EXISTS trg_identity_documents_review_only ON public.identity_documents;
DROP TRIGGER IF EXISTS trg_consent_withdrawal_only ON public.consent_records;
DROP FUNCTION IF EXISTS public.identity_block_hard_delete();
DROP FUNCTION IF EXISTS public.identity_verification_forward_only();
DROP FUNCTION IF EXISTS public.identity_documents_review_only();
DROP FUNCTION IF EXISTS public.consent_withdrawal_only();
GRANT INSERT, UPDATE, DELETE ON public.kyc_profiles TO service_role;
GRANT UPDATE ON public.profiles TO service_role;
COMMIT;
