-- KYC Stage 3, Batch 1 (2026-12-03 version number; authored 2026-11-30): protect identity and audit records against silent alteration or destruction.
-- Rollback: 20261203100000_identity_record_protection.down.sql. Requires 20261118100000 (apply_kyc_decision) and the existing audit_block_mutation().
-- SCOPE (founder decisions D-S3-03 and Decision 2): append-only: kyc_actions, identity_audit_logs, bvn_checks, nin_checks, sanctions_checks.
--   refuse DELETE and TRUNCATE (hard deletion): kyc_profiles, identity_verification, identity_documents, consent_records, aml_cases.
--   controlled UPDATE: identity_verification (a verified flag can only go forward), identity_documents (only the review fields), consent_records (only withdrawal).
--   column privileges: the service role can no longer write kyc_profiles, nor profiles.kyc_tier / profiles.kyc_status; every other profiles column stays writable
--   (the profile hash columns are NOT locked here: that belongs to the keyed-hash batch). SECURITY DEFINER functions (apply_kyc_decision, create_user_onboarding, ...) are unaffected.
-- NOT in this migration (counsel has not answered the claim-retention and release questions): triggers on identity_claims and identity_conflict_cases.
-- Corrections stay possible: a decision is corrected by a new kyc_actions row; consent withdrawal and document review are the permitted updates; erasure runs through its own functions.
-- TRAP: a column added to public.profiles later is NOT automatically writable by the service role after this migration (the grant list below is computed now).
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $g$
BEGIN
  IF to_regprocedure('public.apply_kyc_decision(uuid,text,integer,uuid,uuid,text,text)') IS NULL THEN RAISE EXCEPTION 'prerequisite missing: 20261118100000'; END IF;
  IF to_regprocedure('public.audit_block_mutation()') IS NULL THEN RAISE EXCEPTION 'prerequisite missing: audit_block_mutation()'; END IF;
END $g$;

-- guard functions (named, small, one purpose each) ---------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.identity_block_hard_delete() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $f$
BEGIN
  RAISE EXCEPTION 'identity_record_protected: % of %.% is not permitted (identity records are not hard-deleted; use the audited account-closure or erasure functions)', TG_OP, TG_TABLE_SCHEMA, TG_TABLE_NAME USING ERRCODE = 'AU002';
END $f$;

CREATE OR REPLACE FUNCTION public.identity_verification_forward_only() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $f$
BEGIN
  IF (OLD.phone_verified IS TRUE AND NEW.phone_verified IS NOT TRUE) OR (OLD.bvn_verified IS TRUE AND NEW.bvn_verified IS NOT TRUE)
     OR (OLD.nin_verified IS TRUE AND NEW.nin_verified IS NOT TRUE) OR (OLD.selfie_verified IS TRUE AND NEW.selfie_verified IS NOT TRUE)
     OR (OLD.address_verified IS TRUE AND NEW.address_verified IS NOT TRUE) THEN
    RAISE EXCEPTION 'identity_record_protected: a verified flag cannot be set back to false on identity_verification' USING ERRCODE = 'AU002';
  END IF;
  RETURN NEW;
END $f$;

CREATE OR REPLACE FUNCTION public.identity_documents_review_only() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $f$
BEGIN
  IF (to_jsonb(NEW) - 'status' - 'reviewed_at') IS DISTINCT FROM (to_jsonb(OLD) - 'status' - 'reviewed_at') THEN
    RAISE EXCEPTION 'identity_record_protected: only status and reviewed_at of an identity document can change' USING ERRCODE = 'AU002';
  END IF;
  RETURN NEW;
END $f$;

CREATE OR REPLACE FUNCTION public.consent_withdrawal_only() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $f$
BEGIN
  IF (to_jsonb(NEW) - 'withdrawn_at' - 'updated_at') IS DISTINCT FROM (to_jsonb(OLD) - 'withdrawn_at' - 'updated_at')
     OR (OLD.withdrawn_at IS NOT NULL AND NEW.withdrawn_at IS DISTINCT FROM OLD.withdrawn_at) THEN
    RAISE EXCEPTION 'identity_record_protected: a consent record can only be withdrawn (withdrawn_at set once)' USING ERRCODE = 'AU002';
  END IF;
  RETURN NEW;
END $f$;

-- append-only (existing audit_block_mutation) ----------------------------------------------------------------------------------------------------
DO $t$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['kyc_actions','identity_audit_logs','bvn_checks','nin_checks','sanctions_checks'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS trg_%1$s_append_only ON public.%1$I', t);
    EXECUTE format('CREATE TRIGGER trg_%1$s_append_only BEFORE UPDATE OR DELETE ON public.%1$I FOR EACH ROW EXECUTE FUNCTION public.audit_block_mutation()', t);
    EXECUTE format('DROP TRIGGER IF EXISTS trg_%1$s_no_truncate ON public.%1$I', t);
    EXECUTE format('CREATE TRIGGER trg_%1$s_no_truncate BEFORE TRUNCATE ON public.%1$I FOR EACH STATEMENT EXECUTE FUNCTION public.audit_block_mutation()', t);
  END LOOP;
  -- hard-delete refusal ------------------------------------------------------------------------------------------------------------------------
  FOREACH t IN ARRAY ARRAY['kyc_profiles','identity_verification','identity_documents','consent_records','aml_cases'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS trg_%1$s_no_hard_delete ON public.%1$I', t);
    EXECUTE format('CREATE TRIGGER trg_%1$s_no_hard_delete BEFORE DELETE ON public.%1$I FOR EACH ROW EXECUTE FUNCTION public.identity_block_hard_delete()', t);
    EXECUTE format('DROP TRIGGER IF EXISTS trg_%1$s_no_truncate ON public.%1$I', t);
    EXECUTE format('CREATE TRIGGER trg_%1$s_no_truncate BEFORE TRUNCATE ON public.%1$I FOR EACH STATEMENT EXECUTE FUNCTION public.identity_block_hard_delete()', t);
  END LOOP;
END $t$;

-- controlled updates -------------------------------------------------------------------------------------------------------------------------------
DROP TRIGGER IF EXISTS trg_identity_verification_forward_only ON public.identity_verification;
CREATE TRIGGER trg_identity_verification_forward_only BEFORE UPDATE ON public.identity_verification FOR EACH ROW EXECUTE FUNCTION public.identity_verification_forward_only();
DROP TRIGGER IF EXISTS trg_identity_documents_review_only ON public.identity_documents;
CREATE TRIGGER trg_identity_documents_review_only BEFORE UPDATE ON public.identity_documents FOR EACH ROW EXECUTE FUNCTION public.identity_documents_review_only();
DROP TRIGGER IF EXISTS trg_consent_withdrawal_only ON public.consent_records;
CREATE TRIGGER trg_consent_withdrawal_only BEFORE UPDATE ON public.consent_records FOR EACH ROW EXECUTE FUNCTION public.consent_withdrawal_only();

-- column privileges (the A-7 mechanism, re-issued; profile hash columns deliberately NOT included) -----------------------------------------------------
DO $c$
DECLARE v_cols text;
BEGIN
  REVOKE INSERT, UPDATE, DELETE ON public.kyc_profiles FROM service_role;
  REVOKE UPDATE ON public.profiles FROM service_role;
  SELECT string_agg(quote_ident(attname), ', ' ORDER BY attnum) INTO v_cols FROM pg_attribute
   WHERE attrelid = 'public.profiles'::regclass AND attnum > 0 AND NOT attisdropped AND attname NOT IN ('kyc_tier', 'kyc_status');
  EXECUTE format('GRANT UPDATE (%s) ON public.profiles TO service_role', v_cols);
END $c$;
COMMIT;
