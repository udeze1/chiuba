-- PROPOSED (2026-12-03), FAD-02: NOT applied to any database. Needs separate founder approval and the database migration protocol (verified backup first). Rollback: 20261204100000_aml_case_evidence.down.sql.
-- WHAT: (1) aml_case_events, an add-only history; (2) the original evidence of a case can no longer be changed or removed, and a case can no longer be deleted;
-- (3) aml_case_transition(), which changes a case status and records it in one transaction, only from the status the caller saw.
-- NOT DONE HERE: the application still writes aml_cases directly; switching the routes to aml_case_transition() is a follow-up change that must ship after this is installed.
-- No row of existing evidence is rewritten.
BEGIN;

CREATE TABLE public.aml_case_events (
  id          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  case_id     uuid        NOT NULL REFERENCES public.aml_cases (id),
  event_type  text        NOT NULL CHECK (event_type IN ('history_started', 'assigned', 'resolution', 'note', 'evidence_added')),
  actor_id    uuid,
  from_status text,
  to_status   text,
  reason      text        NOT NULL CHECK (length(btrim(reason)) > 0),
  payload     jsonb       NOT NULL DEFAULT '{}'::jsonb,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX aml_case_events_case_idx ON public.aml_case_events (case_id, created_at);

CREATE FUNCTION public.aml_evidence_block_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'aml_evidence_immutable: % on % is not allowed', TG_OP, TG_TABLE_NAME USING ERRCODE = 'AM001';
END $$;

CREATE TRIGGER trg_aml_case_events_append_only BEFORE UPDATE OR DELETE ON public.aml_case_events FOR EACH ROW EXECUTE FUNCTION public.aml_evidence_block_mutation();
CREATE TRIGGER trg_aml_case_events_no_truncate BEFORE TRUNCATE ON public.aml_case_events FOR EACH STATEMENT EXECUTE FUNCTION public.aml_evidence_block_mutation();
CREATE TRIGGER trg_aml_cases_evidence_no_delete BEFORE DELETE ON public.aml_cases FOR EACH ROW EXECUTE FUNCTION public.aml_evidence_block_mutation();
CREATE TRIGGER trg_aml_cases_evidence_no_truncate BEFORE TRUNCATE ON public.aml_cases FOR EACH STATEMENT EXECUTE FUNCTION public.aml_evidence_block_mutation();

-- The original case stays as it was written. Metadata keys may be ADDED; an existing key keeps its value; decision_history may only grow at the end.
CREATE FUNCTION public.aml_cases_protect_evidence() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE k text; old_len int;
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.user_id IS DISTINCT FROM OLD.user_id OR NEW.reason IS DISTINCT FROM OLD.reason OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'aml_evidence_immutable: the original case fields cannot change' USING ERRCODE = 'AM001';
  END IF;
  FOR k IN SELECT jsonb_object_keys(COALESCE(OLD.metadata, '{}'::jsonb)) LOOP
    IF NOT (COALESCE(NEW.metadata, '{}'::jsonb) ? k) THEN
      RAISE EXCEPTION 'aml_evidence_immutable: evidence key "%" cannot be removed', k USING ERRCODE = 'AM001';
    END IF;
    IF k = 'decision_history' THEN
      old_len := jsonb_array_length(OLD.metadata -> k);
      IF jsonb_array_length(NEW.metadata -> k) < old_len
         OR EXISTS (SELECT 1 FROM generate_series(0, old_len - 1) i WHERE (NEW.metadata -> k -> i) IS DISTINCT FROM (OLD.metadata -> k -> i)) THEN
        RAISE EXCEPTION 'aml_evidence_immutable: earlier decisions cannot change' USING ERRCODE = 'AM001';
      END IF;
    ELSIF (NEW.metadata -> k) IS DISTINCT FROM (OLD.metadata -> k) THEN
      RAISE EXCEPTION 'aml_evidence_immutable: evidence key "%" cannot change', k USING ERRCODE = 'AM001';
    END IF;
  END LOOP;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_aml_cases_protect_evidence BEFORE UPDATE ON public.aml_cases FOR EACH ROW EXECUTE FUNCTION public.aml_cases_protect_evidence();

-- Status change and history row together, or neither.
CREATE FUNCTION public.aml_case_transition(p_case_id uuid, p_expected_status text, p_new_status text, p_actor uuid, p_reason text, p_assign_to uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE c public.aml_cases%ROWTYPE; v_type text; v_event uuid;
BEGIN
  IF p_actor IS NULL OR p_reason IS NULL OR length(btrim(p_reason)) = 0 THEN RETURN jsonb_build_object('outcome', 'actor_and_reason_required'); END IF;
  SELECT * INTO c FROM public.aml_cases WHERE id = p_case_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('outcome', 'not_found'); END IF;
  IF c.case_status IS DISTINCT FROM p_expected_status THEN RETURN jsonb_build_object('outcome', 'stale', 'status', c.case_status); END IF;
  IF c.case_status NOT IN ('open', 'investigating', 'escalated') THEN RETURN jsonb_build_object('outcome', 'already_decided', 'status', c.case_status); END IF;
  IF p_new_status NOT IN ('investigating', 'escalated', 'cleared', 'closed') THEN RETURN jsonb_build_object('outcome', 'invalid_status'); END IF;
  v_type := CASE WHEN p_assign_to IS NOT NULL THEN 'assigned' ELSE 'resolution' END;
  IF v_type = 'resolution' AND p_new_status = c.case_status THEN RETURN jsonb_build_object('outcome', 'no_change'); END IF;

  UPDATE public.aml_cases SET case_status = p_new_status, assigned_to = COALESCE(p_assign_to, assigned_to), updated_at = now() WHERE id = c.id;
  INSERT INTO public.aml_case_events (case_id, event_type, actor_id, from_status, to_status, reason, payload)
  VALUES (c.id, v_type, p_actor, c.case_status, p_new_status, p_reason, CASE WHEN p_assign_to IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('assigned_to', p_assign_to) END)
  RETURNING id INTO v_event;
  RETURN jsonb_build_object('outcome', 'recorded', 'event_id', v_event, 'status', p_new_status);
END $$;

-- Existing cases: mark where trustworthy history begins, without touching them.
INSERT INTO public.aml_case_events (case_id, event_type, from_status, to_status, reason, payload)
SELECT id, 'history_started', case_status, case_status, 'History recording began; earlier changes are not guaranteed.', jsonb_build_object('metadata_at_start', metadata)
FROM public.aml_cases;

ALTER TABLE public.aml_case_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.aml_case_events FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT ON public.aml_case_events TO service_role;
REVOKE ALL ON FUNCTION public.aml_case_transition(uuid, text, text, uuid, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.aml_case_transition(uuid, text, text, uuid, text, uuid) TO service_role;

COMMIT;
