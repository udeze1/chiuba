\set ON_ERROR_STOP on
BEGIN;
DO $$
DECLARE
  u uuid := gen_random_uuid(); tx uuid := gen_random_uuid(); r jsonb; ref uuid := gen_random_uuid(); h jsonb; n int; mark_id uuid; sid uuid;
BEGIN
  INSERT INTO auth.users(id) VALUES (u); INSERT INTO users(id, phone_number) VALUES (u,'+2348033333301');
  -- A) in flight (5 min old, no outcome) is NOT a finding
  INSERT INTO audit_logs(action,outcome,actor_type,user_id,request_id,created_at,metadata) VALUES ('payment_attempted','attempted','customer',u,'req-inflight',now()-interval '5 minutes','{"attempt_ref":"inflight-1"}');
  r := detect_audit_discrepancies();
  IF (SELECT count(*) FROM audit_discrepancies WHERE request_id='req-inflight')<>0 THEN RAISE EXCEPTION 'D1 in-flight flagged'; END IF;
  IF (r->>'in_flight_not_recorded')::int < 1 THEN RAISE EXCEPTION 'D1b in-flight not counted %', r; END IF;
  -- B) overdue (1h) no outcome => finding, recorded as MISSING not as a failure
  INSERT INTO audit_logs(action,outcome,actor_type,user_id,request_id,created_at,metadata) VALUES ('payment_attempted','attempted','customer',u,'req-overdue',now()-interval '1 hour','{"attempt_ref":"overdue-1"}') RETURNING id INTO sid;
  r := detect_audit_discrepancies();
  IF (SELECT count(*) FROM audit_discrepancies WHERE source_audit_id=sid AND kind='attempt_without_outcome' AND status='open')<>1 THEN RAISE EXCEPTION 'D2 no finding'; END IF;
  IF NOT (r->'new_attempts_without_outcome') @> to_jsonb(ARRAY[(SELECT id FROM audit_discrepancies WHERE source_audit_id=sid)]) THEN RAISE EXCEPTION 'D2b not reported as new %', r; END IF;
  IF EXISTS (SELECT 1 FROM audit_logs WHERE request_id='req-overdue' AND outcome='failed') THEN RAISE EXCEPTION 'D2c absent outcome relabelled as failure'; END IF;
  -- C) dedupe: second run raises no NEW alert, count increments
  r := detect_audit_discrepancies();
  IF jsonb_array_length(r->'new_attempts_without_outcome')<>0 THEN RAISE EXCEPTION 'D3 duplicate alert %', r; END IF;
  IF (SELECT detection_count FROM audit_discrepancies WHERE source_audit_id=sid)<2 THEN RAISE EXCEPTION 'D3b count'; END IF;
  IF (SELECT count(*) FROM audit_discrepancies WHERE source_audit_id=sid)<>1 THEN RAISE EXCEPTION 'D3c duplicate row'; END IF;
  -- D) a late outcome auto-closes the finding and says so
  INSERT INTO audit_logs(action,outcome,actor_type,user_id,request_id,transaction_id,metadata) VALUES ('payment_outcome','succeeded','customer',u,'req-overdue',NULL,'{"attempt_ref":"overdue-1"}');
  r := detect_audit_discrepancies();
  IF (SELECT status FROM audit_discrepancies WHERE source_audit_id=sid)<>'resolved' THEN RAISE EXCEPTION 'D4 not auto-closed'; END IF;
  IF NOT EXISTS (SELECT 1 FROM audit_logs WHERE action='audit_discrepancy_auto_resolved') THEN RAISE EXCEPTION 'D4b no audit of closure'; END IF;
  -- E) system attempt paired by attempt_ref, with a recorded FAILED outcome: confirmed failure, no finding
  INSERT INTO audit_logs(action,outcome,actor_type,request_id,created_at,metadata) VALUES ('system_payment_attempted','attempted','scheduler',NULL,now()-interval '2 hours',jsonb_build_object('attempt_ref',ref::text,'kind','scheduled_airtime'));
  INSERT INTO audit_logs(action,outcome,actor_type,created_at,metadata) VALUES ('system_payment_outcome','failed','scheduler',now()-interval '2 hours',jsonb_build_object('attempt_ref',ref::text,'kind','scheduled_airtime'));
  r := detect_audit_discrepancies();
  IF EXISTS (SELECT 1 FROM audit_discrepancies d JOIN audit_logs a ON a.id=d.source_audit_id WHERE a.metadata->>'attempt_ref'=ref::text) THEN RAISE EXCEPTION 'E1 confirmed failure flagged as missing'; END IF;
  -- F) system attempt WITHOUT outcome (crash) => finding for a scheduler actor
  INSERT INTO audit_logs(action,outcome,actor_type,created_at,metadata) VALUES ('system_payment_attempted','attempted','scheduler',now()-interval '2 hours',jsonb_build_object('attempt_ref','crashed-1','kind','group_payout')) RETURNING id INTO sid;
  r := detect_audit_discrepancies();
  IF (SELECT count(*) FROM audit_discrepancies WHERE source_audit_id=sid AND status='open')<>1 THEN RAISE EXCEPTION 'F1 system crash undetected'; END IF;
  -- G) unknown outcome with still-pending transaction => unresolved finding; settling it closes the finding
  INSERT INTO transactions(id,transaction_type,total_amount,status,initiated_by) VALUES (tx,'withdrawal',50000,'pending',u);
  INSERT INTO audit_logs(action,outcome,actor_type,user_id,transaction_id,created_at,metadata) VALUES ('payment_outcome','unknown','customer',u,tx,now()-interval '3 hours','{"attempt_ref":"unk-1"}') RETURNING id INTO sid;
  r := detect_audit_discrepancies();
  IF (SELECT count(*) FROM audit_discrepancies WHERE source_audit_id=sid AND kind='unknown_outcome_unresolved' AND status='open')<>1 THEN RAISE EXCEPTION 'G1 unknown not flagged'; END IF;
  r := detect_audit_discrepancies(); IF jsonb_array_length(r->'new_unknown_outcomes')<>0 THEN RAISE EXCEPTION 'G2 duplicate alert'; END IF;
  UPDATE transactions SET status='failed' WHERE id=tx;
  r := detect_audit_discrepancies();
  IF (SELECT status FROM audit_discrepancies WHERE source_audit_id=sid)<>'resolved' THEN RAISE EXCEPTION 'G3 not closed after settle'; END IF;
  -- H) financial_trace includes the transaction and findings; unknown transaction is not_found
  h := financial_trace(tx); IF (h->>'found')::boolean IS NOT TRUE THEN RAISE EXCEPTION 'H1 trace %', left(h::text,200); END IF;
  IF financial_trace(gen_random_uuid())->>'found' <> 'false' THEN RAISE EXCEPTION 'H2 unknown tx'; END IF;
  -- I) health report separates the failure kinds
  h := audit_health_report(24);
  IF NOT (h ? 'recorded_audit_write_failures' AND h ? 'transactions_without_audit_record' AND h ? 'open_attempts_without_outcome' AND h ? 'open_unknown_outcomes' AND h ? 'in_flight_attempts' AND h ? 'trace_service_failures') THEN RAISE EXCEPTION 'I1 report keys %', h; END IF;
  IF (h->>'open_attempts_without_outcome')::int < 1 THEN RAISE EXCEPTION 'I2 open missing not counted %', h; END IF;
  -- J) append-only audit trail and provider evidence
  BEGIN UPDATE audit_logs SET outcome='failed' WHERE id=sid; RAISE EXCEPTION 'J1 update allowed'; EXCEPTION WHEN sqlstate 'AU001' THEN NULL; END;
  BEGIN DELETE FROM audit_logs WHERE id=sid; RAISE EXCEPTION 'J2 delete allowed'; EXCEPTION WHEN sqlstate 'AU001' THEN NULL; END;
  INSERT INTO provider_interactions(provider,operation,mode,transaction_id,requested_at,outcome,timed_out,provider_status) VALUES ('vfd','transfer','mock',tx,now(),'unknown',true,'timeout') RETURNING id INTO mark_id;
  BEGIN UPDATE provider_interactions SET outcome='confirmed_success' WHERE id=mark_id; RAISE EXCEPTION 'J3 provider evidence mutable'; EXCEPTION WHEN sqlstate 'AU001' THEN NULL; END;
  BEGIN TRUNCATE audit_logs; RAISE EXCEPTION 'J4 truncate allowed'; EXCEPTION WHEN sqlstate 'AU001' THEN NULL; END;
  -- K) trace carries the provider interaction, flagged as unknown (not failure)
  h := financial_trace(tx); IF NOT (h::text LIKE '%"timed_out": true%') THEN RAISE EXCEPTION 'K1 provider timeout not in trace'; END IF;
  RAISE NOTICE 'ALL DETECTOR / EVIDENCE CHECKS PASSED';
END $$;
ROLLBACK;
