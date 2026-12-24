-- Rollback for 20261204100000_aml_case_evidence.sql. It REFUSES to drop history that contains anything beyond the automatic starting markers: recorded evidence is never discarded by a rollback.
BEGIN;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.aml_case_events WHERE event_type <> 'history_started') THEN
    RAISE EXCEPTION 'aml_case_events holds recorded decisions; rollback refused' USING ERRCODE = 'AM002';
  END IF;
END $$;
DROP FUNCTION public.aml_case_transition(uuid, text, text, uuid, text, uuid);
DROP TRIGGER trg_aml_cases_protect_evidence ON public.aml_cases;
DROP TRIGGER trg_aml_cases_evidence_no_delete ON public.aml_cases;
DROP TRIGGER trg_aml_cases_evidence_no_truncate ON public.aml_cases;
DROP FUNCTION public.aml_cases_protect_evidence();
DROP TABLE public.aml_case_events;
DROP FUNCTION public.aml_evidence_block_mutation();
COMMIT;
