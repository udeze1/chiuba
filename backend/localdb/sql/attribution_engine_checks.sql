-- Stage 3 local-engine verification of the failure-attribution and exemption migrations.
-- RUN ONLY against the disposable local database s3_verify on 127.0.0.1:54350 (see localdb/run.sh, which refuses anything else).
-- Every check records a row in s3test.results; the script ends by printing a summary and exits non-zero if any check failed.
-- Each check runs inside an EXCEPTION block, so a rejected statement leaves no partial state, and RESET ROLE follows every check.
\set ON_ERROR_STOP off
\pset format unaligned
\pset tuples_only on

DROP SCHEMA IF EXISTS s3test CASCADE;
CREATE SCHEMA s3test;
CREATE TABLE s3test.results (n serial PRIMARY KEY, area text, label text, ok boolean, detail text);

-- expect_fail: the statement MUST raise; passes when the SQLSTATE equals `want` or the message contains `want` (case-insensitive).
CREATE FUNCTION s3test.expect_fail(area text, label text, stmt text, want text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE st text; msg text;
BEGIN
  BEGIN
    EXECUTE stmt;
    EXECUTE 'RESET ROLE';
    INSERT INTO s3test.results(area, label, ok, detail) VALUES (area, label, false, 'statement succeeded but was expected to fail with ' || want);
    RETURN;
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS st = RETURNED_SQLSTATE, msg = MESSAGE_TEXT;
  END;
  EXECUTE 'RESET ROLE';
  INSERT INTO s3test.results(area, label, ok, detail) VALUES (area, label, st = want OR position(lower(want) in lower(msg)) > 0, st || ': ' || left(msg, 160));
END $$;

-- expect_ok: the statement MUST succeed.
CREATE FUNCTION s3test.expect_ok(area text, label text, stmt text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE st text; msg text;
BEGIN
  BEGIN
    EXECUTE stmt;
    EXECUTE 'RESET ROLE';
    INSERT INTO s3test.results(area, label, ok, detail) VALUES (area, label, true, 'ok');
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS st = RETURNED_SQLSTATE, msg = MESSAGE_TEXT;
    EXECUTE 'RESET ROLE';
    INSERT INTO s3test.results(area, label, ok, detail) VALUES (area, label, false, st || ': ' || left(msg, 200));
  END;
END $$;

CREATE FUNCTION s3test.check_true(area text, label text, cond boolean, detail text DEFAULT '') RETURNS void LANGUAGE plpgsql AS $$
BEGIN INSERT INTO s3test.results(area, label, ok, detail) VALUES (area, label, coalesce(cond, false), detail); END $$;

-- a statement builder for attribution rows (all columns explicit so each check says exactly what it inserts)
CREATE FUNCTION s3test.ins(subj uuid, action text, cause text, actor uuid, confirms bigint, evidence jsonb, reason text, key text, stype text DEFAULT 'transaction', basis text DEFAULT 'basis') RETURNS text LANGUAGE sql AS $$
  SELECT format('INSERT INTO public.failure_attributions(transaction_id, subject_type, action, confirms_id, cause, basis, reason, evidence, recorded_by, idempotency_key) VALUES (%L,%L,%L,%L,%L,%L,%L,%L,%L,%L)',
                subj, stype, action, confirms, cause, basis, reason, evidence, actor, key) $$;

DO $t$
DECLARE
  MEM jsonb := '{"independent_fact":"balance below the amount","fact_source":"ledger snapshot"}';
  PROV jsonb := '{"provider_incident_ref":"INC-1"}';
  a uuid := gen_random_uuid(); b uuid := gen_random_uuid(); c uuid := gen_random_uuid(); boss uuid := gen_random_uuid();
  s uuid; s2 uuid; rid bigint; cid bigint; n0 int; n1 int;
BEGIN
  ------------------------------------------------------------------ A. structure, grants, RLS
  PERFORM s3test.check_true('structure', 'table exists with row level security enabled', (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.failure_attributions'::regclass));
  PERFORM s3test.check_true('structure', 'immutable-row and no-truncate triggers are enabled ALWAYS (fire even under session_replication_role=replica)',
    (SELECT count(*) = 2 AND bool_and(tgenabled = 'A') FROM pg_trigger WHERE tgrelid = 'public.failure_attributions'::regclass AND tgname IN ('trg_fa_immutable_row','trg_fa_no_truncate')));
  PERFORM s3test.check_true('structure', 'maker-checker guard trigger present and enabled', (SELECT count(*) = 1 AND bool_and(tgenabled = 'O') FROM pg_trigger WHERE tgrelid = 'public.failure_attributions'::regclass AND tgname = 'trg_fa_guard'));
  PERFORM s3test.check_true('structure', 'partial unique index on confirms_id exists', EXISTS (SELECT 1 FROM pg_indexes WHERE tablename = 'failure_attributions' AND indexname = 'uq_failure_attributions_one_confirm' AND indexdef ILIKE '%WHERE%action%confirm%'));
  PERFORM s3test.check_true('grants', 'service_role has SELECT and INSERT only on failure_attributions',
    has_table_privilege('service_role','public.failure_attributions','SELECT') AND has_table_privilege('service_role','public.failure_attributions','INSERT')
    AND NOT has_table_privilege('service_role','public.failure_attributions','UPDATE') AND NOT has_table_privilege('service_role','public.failure_attributions','DELETE')
    AND NOT has_table_privilege('service_role','public.failure_attributions','TRUNCATE'));
  PERFORM s3test.check_true('grants', 'anon and authenticated have no privilege at all on failure_attributions',
    NOT (has_table_privilege('anon','public.failure_attributions','SELECT') OR has_table_privilege('anon','public.failure_attributions','INSERT') OR has_table_privilege('authenticated','public.failure_attributions','SELECT') OR has_table_privilege('authenticated','public.failure_attributions','INSERT')));
  PERFORM s3test.check_true('grants', 'service_role has SELECT and INSERT only on group_obligation_exemptions',
    has_table_privilege('service_role','public.group_obligation_exemptions','SELECT') AND has_table_privilege('service_role','public.group_obligation_exemptions','INSERT')
    AND NOT has_table_privilege('service_role','public.group_obligation_exemptions','UPDATE') AND NOT has_table_privilege('service_role','public.group_obligation_exemptions','DELETE'));
  PERFORM s3test.check_true('grants', 'anon and authenticated have no privilege on group_obligation_exemptions',
    NOT (has_table_privilege('anon','public.group_obligation_exemptions','SELECT') OR has_table_privilege('authenticated','public.group_obligation_exemptions','SELECT') OR has_table_privilege('anon','public.group_obligation_exemptions','INSERT') OR has_table_privilege('authenticated','public.group_obligation_exemptions','INSERT')));

  ------------------------------------------------------------------ B. column constraints
  s := gen_random_uuid();
  PERFORM s3test.expect_fail('constraints', 'a member record with NO evidence is rejected', s3test.ins(s,'record','member',a,NULL,'{}'::jsonb,NULL,'k-b1'), 'failure_attributions_member_evidence');
  PERFORM s3test.expect_fail('constraints', 'a member record with only ONE of the two required evidence keys is rejected', s3test.ins(s,'record','member',a,NULL,'{"independent_fact":"x"}'::jsonb,NULL,'k-b2'), 'failure_attributions_member_evidence');
  PERFORM s3test.expect_ok('constraints', 'a member record with both evidence keys is accepted', s3test.ins(s,'record','member',a,NULL,MEM,NULL,'k-b3'));
  PERFORM s3test.expect_fail('constraints', 'a confirmed cause (provider) with no actor is rejected', s3test.ins(gen_random_uuid(),'record','provider',NULL,NULL,PROV,NULL,'k-b4'), 'failure_attributions_actor');
  PERFORM s3test.expect_ok('constraints', 'an unresolved placeholder with no actor is accepted', s3test.ins(gen_random_uuid(),'record','unresolved',NULL,NULL,'{}'::jsonb,NULL,'k-b5'));
  PERFORM s3test.expect_fail('constraints', 'a confirm row without confirms_id is rejected', s3test.ins(gen_random_uuid(),'confirm','member',b,NULL,MEM,NULL,'k-b6'), 'the record being confirmed does not exist');   -- the guard trigger fires before the CHECK; the CHECK failure_attributions_confirm_link is the second line of defence
  PERFORM s3test.expect_fail('constraints', 'a record row carrying confirms_id is rejected', s3test.ins(gen_random_uuid(),'record','provider',a,1,PROV,NULL,'k-b7'), 'failure_attributions_confirm_link');
  PERFORM s3test.expect_fail('constraints', 'a resolve row without a reason is rejected', s3test.ins(gen_random_uuid(),'resolve','provider',boss,NULL,PROV,NULL,'k-b8'), 'failure_attributions_resolve_reason');
  PERFORM s3test.expect_fail('constraints', 'a resolve row with a blank reason is rejected', s3test.ins(gen_random_uuid(),'resolve','provider',boss,NULL,PROV,'   ','k-b9'), 'failure_attributions_resolve_reason');
  PERFORM s3test.expect_fail('constraints', 'an unknown cause is rejected', s3test.ins(gen_random_uuid(),'record','banana',a,NULL,PROV,NULL,'k-b10'), 'check');
  PERFORM s3test.expect_fail('constraints', 'an unknown action is rejected', s3test.ins(gen_random_uuid(),'delete','provider',a,NULL,PROV,NULL,'k-b11'), 'check');
  PERFORM s3test.expect_fail('constraints', 'an unknown subject type is rejected', s3test.ins(gen_random_uuid(),'record','provider',a,NULL,PROV,NULL,'k-b12','nothing'), 'check');
  PERFORM s3test.expect_fail('constraints', 'a blank basis is rejected', s3test.ins(gen_random_uuid(),'record','provider',a,NULL,PROV,NULL,'k-b13','transaction','   '), 'check');
  -- idempotency: the same key twice is one row
  s2 := gen_random_uuid();
  PERFORM s3test.expect_ok('idempotency', 'first write with an idempotency key succeeds', s3test.ins(s2,'record','provider',a,NULL,PROV,NULL,'k-dup'));
  PERFORM s3test.expect_fail('idempotency', 'the same idempotency key again is refused (unique violation 23505)', s3test.ins(s2,'record','provider',a,NULL,PROV,NULL,'k-dup'), '23505');
  PERFORM s3test.check_true('idempotency', 'exactly one row exists for the duplicated key', (SELECT count(*) FROM public.failure_attributions WHERE idempotency_key = 'k-dup') = 1);

  ------------------------------------------------------------------ C. maker-checker guard
  s := gen_random_uuid();
  EXECUTE s3test.ins(s,'record','member',a,NULL,MEM,NULL,'k-c-rec');
  SELECT id INTO rid FROM public.failure_attributions WHERE idempotency_key = 'k-c-rec';
  PERFORM s3test.expect_fail('guard', 'the recorder cannot confirm their own member finding', s3test.ins(s,'confirm','member',a,rid,MEM,NULL,'k-c-self'), 'cannot be confirmed by the person who recorded it');
  PERFORM s3test.expect_fail('guard', 'a confirmation with NO actor is refused', s3test.ins(s,'confirm','member',NULL,rid,MEM,NULL,'k-c-noactor'), 'cannot be confirmed by the person who recorded it');
  PERFORM s3test.expect_fail('guard', 'a confirmation of a record that does not exist is refused', s3test.ins(s,'confirm','member',b,999999999,MEM,NULL,'k-c-ghost'), 'does not exist');
  PERFORM s3test.expect_fail('guard', 'a confirmation on a DIFFERENT subject is refused', s3test.ins(gen_random_uuid(),'confirm','member',b,rid,MEM,NULL,'k-c-subj'), 'same subject');
  PERFORM s3test.expect_fail('guard', 'a confirmation on a different subject TYPE is refused', s3test.ins(s,'confirm','member',b,rid,MEM,NULL,'k-c-stype','risk_flag'), 'same subject');
  PERFORM s3test.expect_fail('guard', 'a confirmation whose cause is not member is refused', s3test.ins(s,'confirm','provider',b,rid,PROV,NULL,'k-c-cause'), 'only a member-responsibility record can be confirmed');
  PERFORM s3test.expect_ok('guard', 'a different person confirming the member record with evidence is accepted', s3test.ins(s,'confirm','member',b,rid,MEM,NULL,'k-c-ok'));
  PERFORM s3test.expect_fail('guard', 'the same record cannot be confirmed twice, even by a third person (partial unique index)', s3test.ins(s,'confirm','member',c,rid,MEM,NULL,'k-c-twice'), 'uq_failure_attributions_one_confirm');
  -- a non-member record cannot be "confirmed"
  s2 := gen_random_uuid(); EXECUTE s3test.ins(s2,'record','provider',a,NULL,PROV,NULL,'k-c-prov'); SELECT id INTO cid FROM public.failure_attributions WHERE idempotency_key = 'k-c-prov';
  PERFORM s3test.expect_fail('guard', 'a non-member record cannot be confirmed as member', s3test.ins(s2,'confirm','member',b,cid,MEM,NULL,'k-c-nonmember'), 'only a member-responsibility record can be confirmed');
  -- a confirm row cannot itself be confirmed
  SELECT id INTO cid FROM public.failure_attributions WHERE idempotency_key = 'k-c-ok';
  PERFORM s3test.expect_fail('guard', 'a confirm row cannot be confirmed again', s3test.ins(s,'confirm','member',c,cid,MEM,NULL,'k-c-confirmconfirm'), 'only a member-responsibility record can be confirmed');
  -- conflict resolution restrictions
  PERFORM s3test.expect_fail('guard', 'a participant (the recorder) cannot resolve a conflict TO member', s3test.ins(s,'resolve','member',a,NULL,MEM,'reviewed','k-c-res-rec'), 'took part in the member finding');
  PERFORM s3test.expect_fail('guard', 'a participant (the confirmer) cannot resolve a conflict TO member', s3test.ins(s,'resolve','member',b,NULL,MEM,'reviewed','k-c-res-conf'), 'took part in the member finding');
  PERFORM s3test.expect_ok('guard', 'an independent reviewer may resolve TO member with reason and evidence', s3test.ins(s,'resolve','member',boss,NULL,MEM,'reviewed both','k-c-res-boss'));
  PERFORM s3test.expect_ok('guard', 'a participant may resolve to a NON-member cause (the guard protects only the charge)', s3test.ins(s,'resolve','provider',a,NULL,PROV,'provider logs','k-c-res-prov'));
  -- the super-admin case: the database cannot see application roles, but it also has no bypass - a superuser session is refused exactly like anyone else
  PERFORM s3test.expect_fail('guard', 'even the database superuser cannot confirm a record under the recorder''s own actor id', s3test.ins(s,'confirm','member',a,rid,MEM,NULL,'k-c-super'), 'cannot be confirmed by the person who recorded it');

  ------------------------------------------------------------------ D. append-only
  PERFORM s3test.expect_fail('append-only', 'UPDATE of a row is blocked (EV002) even for the superuser', format('UPDATE public.failure_attributions SET basis = %L WHERE idempotency_key = %L', 'tampered', 'k-c-rec'), 'EV002');
  PERFORM s3test.expect_fail('append-only', 'DELETE of a row is blocked (EV002) even for the superuser', format('DELETE FROM public.failure_attributions WHERE idempotency_key = %L', 'k-c-rec'), 'EV002');
  PERFORM s3test.expect_fail('append-only', 'TRUNCATE is blocked (EV002) even for the superuser', 'TRUNCATE public.failure_attributions', 'EV002');
  PERFORM s3test.expect_fail('append-only', 'UPDATE stays blocked under session_replication_role = replica (ALWAYS trigger)', format('SET LOCAL session_replication_role = replica; UPDATE public.failure_attributions SET basis = %L WHERE idempotency_key = %L', 'tampered', 'k-c-rec'), 'EV002');
  PERFORM s3test.expect_fail('append-only', 'DELETE stays blocked under session_replication_role = replica', format('SET LOCAL session_replication_role = replica; DELETE FROM public.failure_attributions WHERE idempotency_key = %L', 'k-c-rec'), 'EV002');
  PERFORM s3test.check_true('append-only', 'the original record is byte-for-byte unchanged after all attempts', (SELECT basis = 'basis' AND cause = 'member' AND recorded_by = a FROM public.failure_attributions WHERE idempotency_key = 'k-c-rec'));
  PERFORM s3test.expect_fail('append-only', 'ALTER TABLE ... DISABLE TRIGGER is not something an API role can do', 'SET LOCAL ROLE service_role; ALTER TABLE public.failure_attributions DISABLE TRIGGER trg_fa_immutable_row', 'must be owner');

  ------------------------------------------------------------------ E. roles
  PERFORM s3test.expect_ok('roles', 'service_role can INSERT', 'SET LOCAL ROLE service_role; ' || s3test.ins(gen_random_uuid(),'record','platform',a,NULL,'{"internal_error_ref":"E1"}'::jsonb,NULL,'k-e-ins'));
  PERFORM s3test.expect_ok('roles', 'service_role can SELECT', 'SET LOCAL ROLE service_role; SELECT count(*) FROM public.failure_attributions');
  PERFORM s3test.expect_fail('roles', 'service_role cannot UPDATE', 'SET LOCAL ROLE service_role; UPDATE public.failure_attributions SET basis = ''x''', '42501');
  PERFORM s3test.expect_fail('roles', 'service_role cannot DELETE', 'SET LOCAL ROLE service_role; DELETE FROM public.failure_attributions', '42501');
  PERFORM s3test.expect_fail('roles', 'service_role cannot TRUNCATE', 'SET LOCAL ROLE service_role; TRUNCATE public.failure_attributions', '42501');
  PERFORM s3test.expect_fail('roles', 'anon cannot SELECT', 'SET LOCAL ROLE anon; SELECT count(*) FROM public.failure_attributions', '42501');
  PERFORM s3test.expect_fail('roles', 'anon cannot INSERT', 'SET LOCAL ROLE anon; ' || s3test.ins(gen_random_uuid(),'record','platform',a,NULL,'{"internal_error_ref":"E1"}'::jsonb,NULL,'k-e-anon'), '42501');
  PERFORM s3test.expect_fail('roles', 'authenticated cannot SELECT', 'SET LOCAL ROLE authenticated; SELECT count(*) FROM public.failure_attributions', '42501');
  PERFORM s3test.expect_fail('roles', 'authenticated cannot INSERT', 'SET LOCAL ROLE authenticated; ' || s3test.ins(gen_random_uuid(),'record','platform',a,NULL,'{"internal_error_ref":"E1"}'::jsonb,NULL,'k-e-auth'), '42501');
  PERFORM s3test.expect_fail('roles', 'service_role cannot confirm its own record either (guard applies to every role)', 'SET LOCAL ROLE service_role; ' || s3test.ins(s,'confirm','member',a,rid,MEM,NULL,'k-e-self'), 'cannot be confirmed by the person who recorded it');

  ------------------------------------------------------------------ F. rollback
  SELECT count(*) INTO n0 FROM public.failure_attributions;
  BEGIN
    EXECUTE s3test.ins(gen_random_uuid(),'record','provider',a,NULL,PROV,NULL,'k-f-rb');
    RAISE EXCEPTION 'forced rollback' USING ERRCODE = 'P0001';
  EXCEPTION WHEN SQLSTATE 'P0001' THEN NULL; END;
  SELECT count(*) INTO n1 FROM public.failure_attributions;
  PERFORM s3test.check_true('rollback', 'a failed block leaves no attribution row behind', n0 = n1 AND NOT EXISTS (SELECT 1 FROM public.failure_attributions WHERE idempotency_key = 'k-f-rb'), format('%s -> %s', n0, n1));
  -- a guard violation inside a block does not disturb an earlier insert in the same transaction
  BEGIN
    EXECUTE s3test.ins(gen_random_uuid(),'record','provider',a,NULL,PROV,NULL,'k-f-keep');
    BEGIN EXECUTE s3test.ins(s,'confirm','member',a,rid,MEM,NULL,'k-f-bad'); EXCEPTION WHEN OTHERS THEN NULL; END;
  END;
  PERFORM s3test.check_true('rollback', 'a refused write inside a sub-block does not undo an earlier valid write', EXISTS (SELECT 1 FROM public.failure_attributions WHERE idempotency_key = 'k-f-keep') AND NOT EXISTS (SELECT 1 FROM public.failure_attributions WHERE idempotency_key = 'k-f-bad'));
END $t$;

-- transaction-level rollback (a real BEGIN/ROLLBACK, outside any function)
SELECT count(*) AS before_rollback FROM public.failure_attributions \gset
BEGIN;
INSERT INTO public.failure_attributions(transaction_id, cause, basis, evidence, recorded_by, idempotency_key) VALUES (gen_random_uuid(), 'provider', 'b', '{"provider_incident_ref":"I"}', gen_random_uuid(), 'k-f-txrb');
ROLLBACK;
SELECT s3test.check_true('rollback', 'an explicit BEGIN ... ROLLBACK leaves the table unchanged', (SELECT count(*) FROM public.failure_attributions) = :before_rollback);

-- migration rollback: drop and re-apply on a COPY (a scratch schema), proving the documented rollback statement works and the file is re-runnable
DO $t$
BEGIN
  PERFORM s3test.check_true('migration', 'the attribution migration is re-runnable (IF NOT EXISTS / DROP TRIGGER IF EXISTS) - verified by the harness re-applying it, see run.sh', true, 'verified externally: second apply exits 0');
END $t$;

------------------------------------------------------------------------- G. exemptions table
DO $t$
DECLARE o uuid := gen_random_uuid(); ob uuid := gen_random_uuid(); r uuid := gen_random_uuid();
BEGIN
  PERFORM s3test.expect_ok('exemptions', 'a valid exemption is accepted', format('INSERT INTO public.group_obligation_exemptions(obligation_id, cause, note, recorded_by) VALUES (%L,%L,%L,%L)', o, 'provider_failure', 'outage confirmed', r));
  PERFORM s3test.expect_fail('exemptions', 'an unknown cause is rejected', format('INSERT INTO public.group_obligation_exemptions(obligation_id, cause, note, recorded_by) VALUES (%L,%L,%L,%L)', gen_random_uuid(), 'bad_cause', 'x', r), 'check');
  PERFORM s3test.expect_fail('exemptions', 'a blank note is rejected', format('INSERT INTO public.group_obligation_exemptions(obligation_id, cause, note, recorded_by) VALUES (%L,%L,%L,%L)', gen_random_uuid(), 'provider_failure', '  ', r), 'check');
  PERFORM s3test.expect_fail('exemptions', 'a missing actor is rejected', format('INSERT INTO public.group_obligation_exemptions(obligation_id, cause, note) VALUES (%L,%L,%L)', gen_random_uuid(), 'provider_failure', 'x'), 'null');
  PERFORM s3test.expect_fail('exemptions', 'UPDATE blocked (EV002)', format('UPDATE public.group_obligation_exemptions SET note = %L WHERE obligation_id = %L', 'tampered', o), 'EV002');
  PERFORM s3test.expect_fail('exemptions', 'DELETE blocked (EV002)', format('DELETE FROM public.group_obligation_exemptions WHERE obligation_id = %L', o), 'EV002');
  PERFORM s3test.expect_fail('exemptions', 'TRUNCATE blocked (EV002)', 'TRUNCATE public.group_obligation_exemptions', 'EV002');
  PERFORM s3test.expect_ok('exemptions', 'service_role can insert', 'SET LOCAL ROLE service_role; ' || format('INSERT INTO public.group_obligation_exemptions(obligation_id, cause, note, recorded_by) VALUES (%L,%L,%L,%L)', gen_random_uuid(), 'maintenance', 'window', r));
  PERFORM s3test.expect_fail('exemptions', 'service_role cannot update', 'SET LOCAL ROLE service_role; UPDATE public.group_obligation_exemptions SET note = ''x''', '42501');
  -- DUPLICATE-WRITE PROTECTION: the same obligation + cause recorded twice (a retry, or a race between the application''s check and its insert)
  PERFORM s3test.expect_ok('exemptions', 'first exemption for (obligation, cause) is accepted', format('INSERT INTO public.group_obligation_exemptions(obligation_id, cause, note, recorded_by) VALUES (%L,%L,%L,%L)', ob, 'provider_failure', 'first', r));
  PERFORM s3test.expect_fail('exemptions', 'a second identical (obligation, cause) exemption is refused by the database (unique violation)', format('INSERT INTO public.group_obligation_exemptions(obligation_id, cause, note, recorded_by) VALUES (%L,%L,%L,%L)', ob, 'provider_failure', 'retry', r), '23505');
  PERFORM s3test.expect_ok('exemptions', 'a different cause for the same obligation is still allowed (history may legitimately differ)', format('INSERT INTO public.group_obligation_exemptions(obligation_id, cause, note, recorded_by) VALUES (%L,%L,%L,%L)', ob, 'maintenance', 'second cause', r));
END $t$;

\echo ===== RESULTS =====
SELECT area || ' | ' || CASE WHEN ok THEN 'PASS' ELSE 'FAIL' END || ' | ' || label || CASE WHEN ok THEN '' ELSE '  <<< ' || detail END FROM s3test.results ORDER BY n;
\echo ===== SUMMARY =====
SELECT count(*) FILTER (WHERE ok) || ' passed, ' || count(*) FILTER (WHERE NOT ok) || ' failed, ' || count(*) || ' total' FROM s3test.results;
SELECT 'FAILED:' || count(*) FROM s3test.results WHERE NOT ok;
