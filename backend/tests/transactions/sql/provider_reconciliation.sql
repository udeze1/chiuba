\set ON_ERROR_STOP on
-- Provider-to-internal reconciliation against a disposable PostgreSQL with migrations through 20261111130000. One transaction, rolled back. Provider name 'vfdtest' keeps the fixtures apart from any other data.
-- The statement lines are FIXTURES in the provider-neutral shape (mode 'live' only so the internal-only check is exercised); they are not VFD data.
BEGIN;
DO $$
DECLARE
  u uuid := gen_random_uuid(); acct uuid; op uuid;
  t_in uuid := gen_random_uuid(); t_out uuid := gen_random_uuid(); t_amt uuid := gen_random_uuid(); t_rev uuid := gen_random_uuid(); t_failp uuid := gen_random_uuid(); t_pend uuid := gen_random_uuid(); t_nf uuid := gen_random_uuid();
  t_dir uuid := gen_random_uuid(); t_noev uuid := gen_random_uuid(); t_fresh uuid := gen_random_uuid(); t_in_amt uuid := gen_random_uuid();
  b uuid; b2 uuid; bm uuid; r jsonb; r2 jsonb; k jsonb; n bigint; now_ timestamptz := now();
  ins text := 'insert into provider_statement_lines (batch_id, provider, line_key, provider_ref, session_id, direction, amount, occurred_at, status_code, status_class, raw)';
BEGIN
  INSERT INTO auth.users(id) VALUES (u); INSERT INTO users(id, phone_number) VALUES (u, '+2348055555501');
  INSERT INTO accounts(account_number, owner_id, owner_type, account_type, account_status, balance, currency) VALUES ('PR' || substr(u::text, 1, 8), u, 'user', 'user_main', 'active', 0, 'NGN') RETURNING id INTO acct;

  -- OUR records
  INSERT INTO transactions(id, transaction_type, total_amount, status, initiated_by, reference, created_at) VALUES (t_in, 'deposit', 5000, 'success', u, 'PRT-IN', now_ - interval '3 hours');
  PERFORM process_ledger_credit(acct, t_in, 5000, 'fixture deposit', t_in, 'deposit', '{}'::jsonb);
  INSERT INTO payment_references(transaction_id, provider, provider_reference, status) VALUES (t_in, 'vfdtest', 'R-IN-1', 'success');
  INSERT INTO transactions(id, transaction_type, total_amount, status, initiated_by, reference, created_at) VALUES (t_out, 'withdrawal', 2000, 'success', u, 'R-OUT-1', now_ - interval '3 hours');
  INSERT INTO transactions(id, transaction_type, total_amount, status, initiated_by, reference, created_at) VALUES (t_amt, 'withdrawal', 2500, 'success', u, 'R-AMT', now_ - interval '3 hours');
  INSERT INTO transactions(id, transaction_type, total_amount, status, initiated_by, reference, created_at) VALUES (t_rev, 'withdrawal', 700, 'reversed', u, 'R-REV', now_ - interval '3 hours');
  INSERT INTO transactions(id, transaction_type, total_amount, status, initiated_by, reference, created_at) VALUES (t_failp, 'withdrawal', 400, 'success', u, 'R-FAILP', now_ - interval '3 hours');
  INSERT INTO transactions(id, transaction_type, total_amount, status, initiated_by, reference, created_at) VALUES (t_pend, 'withdrawal', 600, 'pending', u, 'R-PEND', now_ - interval '3 hours');
  INSERT INTO transactions(id, transaction_type, total_amount, status, initiated_by, reference, created_at) VALUES (t_nf, 'withdrawal', 800, 'success', u, 'R-NF', now_ - interval '3 hours');
  INSERT INTO transactions(id, transaction_type, total_amount, status, initiated_by, reference, created_at) VALUES (t_dir, 'airtime', 300, 'success', u, 'R-DIR', now_ - interval '3 hours');
  INSERT INTO transactions(id, transaction_type, total_amount, status, initiated_by, reference, created_at) VALUES (t_noev, 'withdrawal', 1100, 'success', u, 'R-NOEV', now_ - interval '5 hours');          -- recorded by us, never on the statement, older than the grace window
  INSERT INTO transactions(id, transaction_type, total_amount, status, initiated_by, reference, created_at) VALUES (t_fresh, 'withdrawal', 1200, 'success', u, 'R-FRESH', now_ - interval '30 minutes');   -- inside the grace window: late statement is not a finding
  INSERT INTO transactions(id, transaction_type, total_amount, status, initiated_by, reference, created_at) VALUES (t_in_amt, 'deposit', 4000, 'success', u, 'PRT-IN-AMT', now_ - interval '3 hours');
  PERFORM process_ledger_credit(acct, t_in_amt, 4000, 'fixture deposit', t_in_amt, 'deposit', '{}'::jsonb);
  INSERT INTO payment_references(transaction_id, provider, provider_reference, status) VALUES (t_in_amt, 'vfdtest', 'R-IN-AMT', 'success');

  -- the statement (live-mode fixture)
  INSERT INTO provider_statement_batches(provider, source, mode, account_ref, period_from, period_to, content_hash, line_count) VALUES ('vfdtest', 'test_fixture', 'live', 'POOL', now_ - interval '2 days', now_, 'hash-' || gen_random_uuid(), 14) RETURNING id INTO b;
  EXECUTE ins || $q$ select $1, 'vfdtest', md5(x.ref || x.dir || x.amt::text || x.off::text), x.ref, null, x.dir, x.amt, $2 - (x.off || ' minutes')::interval, x.code, x.cls, '{}'::jsonb
      from (values ('R-IN-1','inflow',5000,200,'00','success'), ('R-OUT-1','outflow',2000,200,'00','success'), ('R-NEW','inflow',1500,180,'00','success'), ('R-ONLY-OUT','outflow',900,180,'00','success'),
                   ('R-AMT','outflow',3000,180,'00','success'), ('R-REV','outflow',700,180,'00','success'), ('R-FAILP','outflow',400,180,'99','failed'), ('R-PEND','outflow',600,180,'00','success'),
                   ('R-NF','outflow',800,180,'09','pending'), ('R-DIR','inflow',300,180,'00','success'), ('R-DUP','inflow',100,170,'00','success'), ('R-DUP','inflow',100,160,'00','success'),
                   ('R-IN-AMT','inflow',3500,170,'00','success')) as x(ref, dir, amt, off, code, cls) $q$ USING b, now_;
  r := reconcile_provider_statement(b);
  IF r->>'outcome' <> 'completed' THEN RAISE EXCEPTION 'R0 %', r; END IF;
  k := r->'findings_by_kind';
  IF (r->>'lines')::int <> 13 THEN RAISE EXCEPTION 'R1 lines %', r; END IF;
  IF COALESCE((k->>'provider_only_inflow')::int, 0) <> 3 THEN RAISE EXCEPTION 'R2 provider_only_inflow expected 3 (R-NEW and the two R-DUP lines) %', k; END IF;
  IF COALESCE((k->>'provider_only_outflow')::int, 0) <> 1 THEN RAISE EXCEPTION 'R3 provider_only_outflow %', k; END IF;
  IF COALESCE((k->>'provider_amount_mismatch')::int, 0) <> 2 THEN RAISE EXCEPTION 'R4 amount mismatch (outflow 3000 vs 2500, inflow 3500 vs credited 4000) %', k; END IF;
  IF COALESCE((k->>'provider_status_mismatch')::int, 0) <> 2 THEN RAISE EXCEPTION 'R5 status mismatch (paid-but-reversed, failed-but-success) %', k; END IF;
  IF COALESCE((k->>'provider_confirmed_internal_pending')::int, 0) <> 1 THEN RAISE EXCEPTION 'R6 provider settled, we are pending %', k; END IF;
  IF COALESCE((k->>'provider_not_final')::int, 0) <> 1 THEN RAISE EXCEPTION 'R7 we say success, provider pending %', k; END IF;
  IF COALESCE((k->>'provider_direction_mismatch')::int, 0) <> 1 THEN RAISE EXCEPTION 'R8 direction %', k; END IF;
  IF COALESCE((k->>'provider_duplicate_line')::int, 0) <> 1 THEN RAISE EXCEPTION 'R9 duplicate line %', k; END IF;
  IF COALESCE((k->>'internal_only_no_provider_evidence')::int, 0) < 1 THEN RAISE EXCEPTION 'R10 internal-only %', k; END IF;
  IF NOT EXISTS (SELECT 1 FROM reconciliation_mismatches WHERE issue_type = 'internal_only_no_provider_evidence' AND description LIKE '%R-NOEV%') THEN RAISE EXCEPTION 'R11 our unevidenced payout not reported'; END IF;
  IF EXISTS (SELECT 1 FROM reconciliation_mismatches WHERE description LIKE '%R-FRESH%') THEN RAISE EXCEPTION 'R12 a movement inside the grace window was reported'; END IF;
  -- the two exact matches are clean: no finding names them
  IF EXISTS (SELECT 1 FROM reconciliation_mismatches WHERE description LIKE '%subject=pstmt:%:R-IN-1]%' OR description LIKE '%subject=pstmt:%:R-OUT-1]%') THEN RAISE EXCEPTION 'R13 an exact match was reported'; END IF;
  IF (SELECT count(*) FROM reconciliation_items i WHERE i.run_id = (r->>'run_id')::uuid AND i.match_status = 'matched') <> 2 THEN RAISE EXCEPTION 'R14 matched items'; END IF;
  -- severities
  IF (SELECT severity FROM reconciliation_mismatches WHERE issue_type = 'provider_only_inflow' AND description LIKE '%R-NEW%') <> 'critical' THEN RAISE EXCEPTION 'R15 an inflow we do not know is critical'; END IF;
  IF (SELECT severity FROM reconciliation_mismatches WHERE issue_type = 'provider_status_mismatch' AND description LIKE '%R-REV%') <> 'critical' THEN RAISE EXCEPTION 'R16'; END IF;

  -- re-running creates nothing new (idempotent), and the run is recorded
  r2 := reconcile_provider_statement(b);
  IF (r2->>'new_findings')::bigint <> 0 THEN RAISE EXCEPTION 'R17 rerun created findings %', r2; END IF;
  IF (SELECT status FROM reconciliation_runs WHERE id = (r2->>'run_id')::uuid) <> 'completed' THEN RAISE EXCEPTION 'R18 run not recorded'; END IF;
  -- an operator resolves one finding; a re-run does not re-raise it
  UPDATE reconciliation_mismatches SET resolved = true WHERE issue_type = 'provider_only_outflow' AND description LIKE '%R-ONLY-OUT%';
  r2 := reconcile_provider_statement(b); IF (r2->>'new_findings')::bigint <> 0 THEN RAISE EXCEPTION 'R19 a resolved exception re-fired'; END IF;

  -- a mock-mode batch never raises "internal only" (a mock statement is not evidence about the provider)
  INSERT INTO provider_statement_batches(provider, source, mode, account_ref, period_from, period_to, content_hash, line_count) VALUES ('vfdtest', 'test_fixture', 'mock', 'POOL', now_ - interval '2 days', now_, 'hash-' || gen_random_uuid(), 0) RETURNING id INTO bm;
  r2 := reconcile_provider_statement(bm); IF COALESCE((r2->'findings_by_kind'->>'internal_only_no_provider_evidence')::int, 0) <> 0 THEN RAISE EXCEPTION 'R20 mock batch reported internal-only'; END IF;
  IF r2->>'mode' <> 'mock' THEN RAISE EXCEPTION 'R20b'; END IF;

  -- a LATE overlapping batch repeating an earlier line is ignored (exact duplicates are not stored twice); the same statement cannot be ingested twice
  INSERT INTO provider_statement_batches(provider, source, mode, account_ref, period_from, period_to, content_hash, line_count) VALUES ('vfdtest', 'test_fixture', 'live', 'POOL', now_ - interval '1 day', now_, 'hash-' || gen_random_uuid(), 1) RETURNING id INTO b2;
  EXECUTE ins || $q$ select $1, 'vfdtest', md5('R-IN-1' || 'inflow' || (5000)::text || (200)::text), 'R-IN-1', null, 'inflow', 5000, $2 - interval '200 minutes', '00', 'success', '{}'::jsonb on conflict (provider, line_key) do nothing $q$ USING b2, now_;
  IF (SELECT count(*) FROM provider_statement_lines WHERE batch_id = b2) <> 0 THEN RAISE EXCEPTION 'R21 an exact duplicate line was stored twice'; END IF;
  BEGIN INSERT INTO provider_statement_batches(provider, source, mode, period_from, period_to, content_hash) SELECT provider, source, mode, period_from, period_to, content_hash FROM provider_statement_batches WHERE id = b; RAISE EXCEPTION 'R22 the same statement ingested twice'; EXCEPTION WHEN unique_violation THEN NULL; END;

  -- the evidence is append-only
  BEGIN UPDATE provider_statement_lines SET amount = 1 WHERE batch_id = b; RAISE EXCEPTION 'R23 line edited'; EXCEPTION WHEN SQLSTATE 'AU001' THEN NULL; END;
  BEGIN DELETE FROM provider_statement_batches WHERE id = b; RAISE EXCEPTION 'R24 batch deleted'; EXCEPTION WHEN SQLSTATE 'AU001' THEN NULL; END;
  BEGIN TRUNCATE provider_statement_lines; RAISE EXCEPTION 'R25 truncated'; EXCEPTION WHEN SQLSTATE 'AU001' THEN NULL; END;

  -- no money moved and no adjustment was created by reconciling
  IF (SELECT balance FROM accounts WHERE id = acct) <> 9000 THEN RAISE EXCEPTION 'R26 balance changed: %', (SELECT balance FROM accounts WHERE id = acct); END IF;
  -- privileges
  IF has_function_privilege('anon', 'public.reconcile_provider_statement(uuid,interval)', 'EXECUTE') OR has_function_privilege('authenticated', 'public.reconcile_provider_statement(uuid,interval)', 'EXECUTE') OR has_table_privilege('authenticated', 'public.provider_statement_lines', 'SELECT') THEN RAISE EXCEPTION 'R27 api roles'; END IF;
  RAISE NOTICE 'ALL PROVIDER-RECONCILIATION CHECKS PASSED: %', k;
END $$;
ROLLBACK;
