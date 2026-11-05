-- Stage 3 local-engine verification: the existing history triggers preserve inputs_snapshot (and the evidence references inside it) when the live row is updated.
-- RUN ONLY against the disposable local database s3_verify (localdb/run.sh refuses anything else). Test users are inserted into the disposable auth.users only.
\set ON_ERROR_STOP off
\pset format unaligned
\pset tuples_only on
DROP SCHEMA IF EXISTS s3hist CASCADE; CREATE SCHEMA s3hist; CREATE TABLE s3hist.results (n serial PRIMARY KEY, area text, label text, ok boolean, detail text);
CREATE FUNCTION s3hist.rec(area text, label text, ok boolean, detail text DEFAULT '') RETURNS void LANGUAGE sql AS $$ INSERT INTO s3hist.results(area,label,ok,detail) VALUES (area,label,coalesce(ok,false),detail) $$;
CREATE FUNCTION s3hist.expect_fail(area text, label text, stmt text, want text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE msg text; st text; BEGIN
  BEGIN EXECUTE stmt; PERFORM s3hist.rec(area,label,false,'succeeded but should fail'); RETURN;
  EXCEPTION WHEN OTHERS THEN GET STACKED DIAGNOSTICS st = RETURNED_SQLSTATE, msg = MESSAGE_TEXT; END;
  PERFORM s3hist.rec(area,label, st = want OR position(lower(want) in lower(msg)) > 0, st||': '||left(msg,150)); END $$;

-- try_tamper: runs the statement, records whether the database let it change rows, then ALWAYS rolls it back. A finding is recorded when the change is allowed.
CREATE FUNCTION s3hist.try_tamper(tbl text, op text, stmt text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE n bigint := -1; msg text;
BEGIN
  BEGIN
    EXECUTE stmt; GET DIAGNOSTICS n = ROW_COUNT;
    RAISE EXCEPTION 'rollback the tamper attempt' USING ERRCODE = 'P0001';
  EXCEPTION WHEN SQLSTATE 'P0001' THEN NULL;
            WHEN OTHERS THEN GET STACKED DIAGNOSTICS msg = MESSAGE_TEXT; n := -2; END;
  INSERT INTO s3hist.results(area, label, ok, detail) VALUES ('protection', tbl || ' ' || op || ' by the superuser: ' || CASE WHEN n > 0 THEN 'ALLOWED (' || n || ' rows) - FINDING: not append-only at database level' WHEN n = -2 THEN 'blocked (' || left(msg, 80) || ')' ELSE 'no rows' END, n <= 0, 'rows=' || n);
END $$;

DO $t$
DECLARE u uuid := gen_random_uuid(); snap1 jsonb; snap2 jsonb; hist jsonb; n int;
BEGIN
  INSERT INTO auth.users(id) VALUES (u);

  ------------------------------------------------------------ group_behavior_metrics (carries post_payout_performance + evidence)
  snap1 := jsonb_build_object('computed_at','2026-11-01T00:00:00Z','post_payout_performance', jsonb_build_object('version','post-payout-v1','per_payout', jsonb_build_array(jsonb_build_object('transaction_id','tx-1','payout_at','2026-10-10T08:00:00Z','post_outstanding',1))),
                              'evidence', jsonb_build_object('cross_group_consistency','insufficient','groups_with_data',0));
  INSERT INTO public.group_behavior_metrics(user_id, window_type, window_start, window_end, group_behavior_score, inputs_snapshot) VALUES (u,'lifetime','2026-01-01','2026-11-01',0.2,snap1);
  PERFORM s3hist.rec('group_behavior_metrics','an INSERT writes no history row yet', (SELECT count(*) FROM public.group_behavior_metrics_history WHERE user_id = u) = 0);
  snap2 := jsonb_set(snap1, '{post_payout_performance,per_payout,0,post_outstanding}', '0');
  UPDATE public.group_behavior_metrics SET inputs_snapshot = snap2, group_behavior_score = 0.3, computed_at = now() WHERE user_id = u AND window_type = 'lifetime';
  SELECT count(*) INTO n FROM public.group_behavior_metrics_history WHERE user_id = u;
  PERFORM s3hist.rec('group_behavior_metrics','an UPDATE writes exactly one history row', n = 1, 'rows='||n);
  SELECT inputs_snapshot INTO hist FROM public.group_behavior_metrics_history WHERE user_id = u;
  PERFORM s3hist.rec('group_behavior_metrics','the history row holds the OLD inputs_snapshot exactly (post-payout evidence, transaction reference, payout time, evidence block)', hist = snap1, left(hist::text,120));
  PERFORM s3hist.rec('group_behavior_metrics','the live row holds the NEW snapshot', (SELECT inputs_snapshot FROM public.group_behavior_metrics WHERE user_id = u) = snap2);
  PERFORM s3hist.rec('group_behavior_metrics','the history row preserves the old score and the evidence reference together', (SELECT group_behavior_score = 0.2 AND inputs_snapshot #>> '{post_payout_performance,per_payout,0,transaction_id}' = 'tx-1' FROM public.group_behavior_metrics_history WHERE user_id = u));
  UPDATE public.group_behavior_metrics SET group_behavior_score = 0.4 WHERE user_id = u AND window_type = 'lifetime';
  PERFORM s3hist.rec('group_behavior_metrics','a second UPDATE adds a second history row and keeps the first untouched', (SELECT count(*) FROM public.group_behavior_metrics_history WHERE user_id = u) = 2 AND EXISTS (SELECT 1 FROM public.group_behavior_metrics_history WHERE user_id = u AND inputs_snapshot = snap1));
  PERFORM s3hist.rec('group_behavior_metrics','an UPDATE that changes nothing in the evidence still preserves the prior snapshot', (SELECT count(*) FROM public.group_behavior_metrics_history WHERE user_id = u AND inputs_snapshot = snap2) = 1);

  ------------------------------------------------------------ trust_engine (carries evidence block: unknown inputs, input states)
  snap1 := jsonb_build_object('evidence', jsonb_build_object('unknown_inputs_read_as_zero', jsonb_build_object('unknown', jsonb_build_array(jsonb_build_object('input','capacity_score'))), 'input_states', jsonb_build_object('inputs', jsonb_build_array(jsonb_build_object('input','failure_ratio','state','insufficient','reads_as_favourable',true)))));
  INSERT INTO public.trust_engine(user_id, window_type, window_start, window_end, chiuba_trust_score, inputs_snapshot) VALUES (u,'30_day','2026-10-01','2026-11-01',0.1,snap1);
  UPDATE public.trust_engine SET chiuba_trust_score = 0.2, inputs_snapshot = '{"evidence":{}}'::jsonb WHERE user_id = u AND window_type = '30_day';
  PERFORM s3hist.rec('trust_engine','the history row preserves the old Trust evidence block (unknown inputs and input states) exactly', (SELECT inputs_snapshot = snap1 AND chiuba_trust_score = 0.1 FROM public.trust_engine_history WHERE user_id = u));

  ------------------------------------------------------------ behavioral_metrics and capacity_metrics
  snap1 := '{"exclusions":{"payout":2,"contribution":3}}'::jsonb;
  INSERT INTO public.capacity_metrics(user_id, window_type, window_start, window_end, inputs_snapshot) VALUES (u,'30_day','2026-10-01','2026-11-01',snap1);
  UPDATE public.capacity_metrics SET inputs_snapshot = '{}'::jsonb WHERE user_id = u;
  PERFORM s3hist.rec('capacity_metrics','the history row preserves the old classification exclusions', (SELECT inputs_snapshot = snap1 FROM public.capacity_metrics_history WHERE user_id = u));
  INSERT INTO public.behavioral_metrics(user_id, product_context, window_type, window_start, window_end, inputs_snapshot) VALUES (u,'combined','30_day','2026-10-01','2026-11-01','{"k":"v"}'::jsonb);
  UPDATE public.behavioral_metrics SET inputs_snapshot = '{}'::jsonb WHERE user_id = u;
  PERFORM s3hist.rec('behavioral_metrics','the history row preserves the old snapshot', (SELECT inputs_snapshot = '{"k":"v"}'::jsonb FROM public.behavioral_metrics_history WHERE user_id = u));

  ------------------------------------------------------------ are the history tables themselves protected? (characterisation; each attempt is rolled back, nothing is changed)
  PERFORM s3hist.try_tamper('group_behavior_metrics_history', 'UPDATE', format('UPDATE public.group_behavior_metrics_history SET inputs_snapshot = %L WHERE user_id = %L', '{}', u));
  PERFORM s3hist.try_tamper('group_behavior_metrics_history', 'DELETE', format('DELETE FROM public.group_behavior_metrics_history WHERE user_id = %L', u));
  PERFORM s3hist.rec('protection','after the (rolled back) tamper attempts the preserved snapshots are intact', (SELECT count(*) FROM public.group_behavior_metrics_history WHERE user_id = u) = 2);
END $t$;

\echo ===== RESULTS =====
SELECT area || ' | ' || CASE WHEN ok THEN 'PASS' ELSE 'FAIL' END || ' | ' || label || CASE WHEN ok THEN '' ELSE '  <<< ' || detail END FROM s3hist.results ORDER BY n;
\echo ===== SUMMARY =====
SELECT count(*) FILTER (WHERE ok) || ' passed, ' || count(*) FILTER (WHERE NOT ok) || ' failed, ' || count(*) || ' total' FROM s3hist.results;
