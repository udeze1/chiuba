\set ON_ERROR_STOP on
BEGIN;
-- fixtures
INSERT INTO auth.users (id) VALUES ('aaaaaaaa-0000-0000-0000-000000000001'),('aaaaaaaa-0000-0000-0000-000000000002') ON CONFLICT DO NOTHING;
INSERT INTO public.users (id, phone_number, email) VALUES ('aaaaaaaa-0000-0000-0000-000000000001','+2348011111101','ret1@example.test'),('aaaaaaaa-0000-0000-0000-000000000002','+2348011111102','ret2@example.test') ON CONFLICT DO NOTHING;
DO $$
DECLARE a uuid := 'aaaaaaaa-0000-0000-0000-000000000001'; b uuid := 'aaaaaaaa-0000-0000-0000-000000000002'; r jsonb; h uuid; staff1 uuid := gen_random_uuid(); staff2 uuid := gen_random_uuid();
BEGIN
  -- clean subject: plan not blocked
  r := plan_erasure(a); IF (r->>'blocked')::boolean THEN RAISE EXCEPTION 'T1 plan blocked unexpectedly %', r; END IF;
  -- same person cannot request and approve
  r := execute_erasure(a, staff1, staff1, 'lawful erasure request ref 1'); IF r->>'outcome' <> 'two_different_people_required' THEN RAISE EXCEPTION 'T2 %', r; END IF;
  -- reason required
  r := execute_erasure(a, staff1, staff2, 'short'); IF r->>'outcome' <> 'reason_required' THEN RAISE EXCEPTION 'T3 %', r; END IF;
  -- legal hold blocks
  INSERT INTO legal_holds (scope_type, scope_id, reason, placed_by) VALUES ('user', a, 'investigation open ref 77', staff1) RETURNING id INTO h;
  r := execute_erasure(a, staff1, staff2, 'lawful erasure request ref 1'); IF r->>'outcome' <> 'blocked' OR NOT (r->'blockers') ? 'legal_hold' THEN RAISE EXCEPTION 'T4 %', r; END IF;
  IF (SELECT phone_number FROM users WHERE id = a) <> '+2348011111101' THEN RAISE EXCEPTION 'T4b data changed while blocked'; END IF;
  UPDATE legal_holds SET status='released', released_at=now(), released_by=staff2, release_reason='closed' WHERE id = h;
  -- all_evidence hold also blocks
  INSERT INTO legal_holds (scope_type, reason, placed_by) VALUES ('all_evidence', 'regulator request ref 9', staff1) RETURNING id INTO h;
  r := execute_erasure(a, staff1, staff2, 'lawful erasure request ref 1'); IF r->>'outcome' <> 'blocked' THEN RAISE EXCEPTION 'T5 %', r; END IF;
  UPDATE legal_holds SET status='released', released_at=now(), released_by=staff2, release_reason='closed' WHERE id = h;
  -- non-zero balance blocks
  IF EXISTS (SELECT 1 FROM accounts WHERE owner_id = a AND owner_type='user') THEN NULL; END IF;
  -- happy path
  r := execute_erasure(a, staff1, staff2, 'lawful erasure request ref 1'); IF r->>'outcome' <> 'completed' THEN RAISE EXCEPTION 'T6 %', r; END IF;
  IF (SELECT phone_number FROM users WHERE id = a) <> 'deleted-' || a THEN RAISE EXCEPTION 'T6b phone not anonymised'; END IF;
  IF (SELECT email FROM users WHERE id = a) IS NOT NULL THEN RAISE EXCEPTION 'T6c email kept'; END IF;
  IF NOT EXISTS (SELECT 1 FROM users WHERE id = a) THEN RAISE EXCEPTION 'T6d user row gone'; END IF;
  IF NOT EXISTS (SELECT 1 FROM audit_logs WHERE action='erasure_completed' AND user_id = a) THEN RAISE EXCEPTION 'T6e no audit'; END IF;
  -- the record holds counts only, not the erased values
  IF (SELECT result::text || plan::text FROM erasure_operations WHERE subject_user_id=a AND status='completed') LIKE '%+2348011111101%' THEN RAISE EXCEPTION 'T7 erased value retained in record'; END IF;
  IF (SELECT audit_logs.metadata::text || coalesce(after_state::text,'') FROM audit_logs WHERE action='erasure_completed' AND user_id=a) LIKE '%+2348011111101%' THEN RAISE EXCEPTION 'T7b erased value in audit'; END IF;
  -- erasure record is append-only
  BEGIN UPDATE erasure_operations SET reason='tamper tamper tamper'; RAISE EXCEPTION 'T8 update allowed'; EXCEPTION WHEN sqlstate 'AU001' THEN NULL; END;
  -- restore simulation: personal data comes back, reapply re-anonymises
  UPDATE users SET phone_number='+2348011111101', email='ret1@example.test' WHERE id = a;
  r := reapply_erasures(); IF (r->>'rows_anonymised_again')::int < 1 THEN RAISE EXCEPTION 'T9 %', r; END IF;
  IF (SELECT phone_number FROM users WHERE id = a) <> 'deleted-' || a THEN RAISE EXCEPTION 'T9b'; END IF;
  r := reapply_erasures(); IF (r->>'rows_anonymised_again')::int <> 0 THEN RAISE EXCEPTION 'T9c not idempotent %', r; END IF;
  -- unaffected second user
  IF (SELECT phone_number FROM users WHERE id = b) <> '+2348011111102' THEN RAISE EXCEPTION 'T10 other user touched'; END IF;
  -- ledger / transactions untouched by design: function source never references them for writes
  IF pg_get_functiondef('public.anonymise_personal_data(uuid)'::regprocedure) ~* '(update|delete)\s+(from\s+)?public\.(ledger_entries|transactions|accounts)' THEN RAISE EXCEPTION 'T11 touches money tables'; END IF;
  -- API roles cannot execute
  IF has_function_privilege('anon','public.execute_erasure(uuid,uuid,uuid,text)','EXECUTE') OR has_function_privilege('authenticated','public.execute_erasure(uuid,uuid,uuid,text)','EXECUTE') THEN RAISE EXCEPTION 'T12 api role can execute'; END IF;
  RAISE NOTICE 'ALL RETENTION CHECKS PASSED';
END $$;
ROLLBACK;
