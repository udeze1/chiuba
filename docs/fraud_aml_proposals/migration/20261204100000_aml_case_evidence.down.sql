-- Rollback of M1. REFUSES once any case has been opened or changed since installation: recorded evidence is never discarded; correct forward instead.
BEGIN;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM public.aml_case_events WHERE event_type <> 'history_started') THEN RAISE EXCEPTION 'aml_case_events holds recorded history; rollback refused' USING ERRCODE = 'AM002'; END IF;
END $$;
DROP FUNCTION public.aml_case_transition(uuid, text, text, uuid, text, uuid);
DROP TRIGGER trg_aml_cases_record_changes ON public.aml_cases;
DROP FUNCTION public.aml_cases_record_changes();
DROP TRIGGER trg_aml_cases_protect_evidence ON public.aml_cases;
DROP TRIGGER trg_aml_cases_evidence_no_delete ON public.aml_cases;
DROP TRIGGER trg_aml_cases_evidence_no_truncate ON public.aml_cases;
DROP FUNCTION public.aml_cases_protect_evidence();
DROP TABLE public.aml_case_events;
DROP FUNCTION public.aml_evidence_block_mutation();
ALTER TABLE public.aml_cases DROP CONSTRAINT aml_cases_status_valid;
COMMIT;
