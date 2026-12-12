-- PROPOSED, NOT APPLIED, NEVER EXECUTED (founder instruction 14 December 2026: ownership and independent-approval abstraction, lib/responsibilityRoles.ts).
-- WHAT: public.responsibility_assignments, an APPEND-ONLY history of who holds which accountability (owner, reviewer, approver) at a given time. A revocation is a new row, never an edit. Nothing here grants a permission or changes an existing role; the existing admin roles and permission checks are untouched.
-- RULES IN THE DATABASE: the responsibility must be one of the catalogue names (kept in step with the application by a test); a reason of at least 10 characters; rows cannot be updated, deleted or truncated; a person cannot ASSIGN THEMSELVES to an independent (reviewer or approver) responsibility, only to the owner responsibilities, so a solo operator cannot satisfy an independent control by recording themselves.
-- NOT DONE HERE: no route reads or writes this table yet; no person is assigned. Objects are marked 'ra:v1'; exact-object collision refusal; the DOWN file REFUSES while any history row exists (history must be archived by a person first, never silently deleted).
-- NOT APPLIED to any database; needs a verified backup and a rehearsal on an authorised disposable database.
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $pre$
BEGIN
  IF to_regclass('public.responsibility_assignments') IS NOT NULL THEN RAISE EXCEPTION 'responsibility precheck: relation public.responsibility_assignments already exists'; END IF;
  IF to_regprocedure('public.responsibility_assignments_append_only()') IS NOT NULL THEN RAISE EXCEPTION 'responsibility precheck: function public.responsibility_assignments_append_only() already exists'; END IF;
END
$pre$;

CREATE TABLE public.responsibility_assignments (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  responsibility text NOT NULL CHECK (responsibility IN ('aml_compliance_owner', 'alert_owner', 'data_protection_officer', 'recovery_reviewer', 'confirmed_outflow_return', 'sanctions_release', 'frozen_debit_approval', 'str_filing_approval', 'erasure_approval')),
  person_id      uuid NOT NULL,
  action         text NOT NULL CHECK (action IN ('assigned', 'revoked')),
  effective_at   timestamptz NOT NULL DEFAULT now(),
  recorded_by    uuid NOT NULL,
  reason         text NOT NULL CHECK (length(btrim(reason)) >= 10),
  created_at     timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT responsibility_no_self_assignment_to_independent_role CHECK (action = 'revoked' OR recorded_by <> person_id OR responsibility IN ('aml_compliance_owner', 'alert_owner', 'data_protection_officer'))
);
CREATE INDEX responsibility_assignments_lookup ON public.responsibility_assignments (responsibility, effective_at, created_at);

CREATE FUNCTION public.responsibility_assignments_append_only() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $f$
BEGIN
  RAISE EXCEPTION 'responsibility_assignments is append-only: % is not allowed (record a revocation as a new row)', TG_OP USING ERRCODE = 'CG034';
END $f$;
CREATE TRIGGER trg_responsibility_assignments_no_change BEFORE UPDATE OR DELETE ON public.responsibility_assignments FOR EACH ROW EXECUTE FUNCTION public.responsibility_assignments_append_only();
CREATE TRIGGER trg_responsibility_assignments_no_truncate BEFORE TRUNCATE ON public.responsibility_assignments FOR EACH STATEMENT EXECUTE FUNCTION public.responsibility_assignments_append_only();

ALTER TABLE public.responsibility_assignments ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.responsibility_assignments FROM PUBLIC;
REVOKE ALL ON FUNCTION public.responsibility_assignments_append_only() FROM PUBLIC;
DO $acl$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN REVOKE ALL ON public.responsibility_assignments FROM anon; END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN REVOKE ALL ON public.responsibility_assignments FROM authenticated; END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN GRANT SELECT, INSERT ON public.responsibility_assignments TO service_role; END IF;
END $acl$;

COMMENT ON TABLE public.responsibility_assignments IS 'ra:v1';
COMMENT ON FUNCTION public.responsibility_assignments_append_only() IS 'ra:v1';
COMMENT ON TRIGGER trg_responsibility_assignments_no_change ON public.responsibility_assignments IS 'ra:v1';
COMMENT ON TRIGGER trg_responsibility_assignments_no_truncate ON public.responsibility_assignments IS 'ra:v1';
COMMIT;
