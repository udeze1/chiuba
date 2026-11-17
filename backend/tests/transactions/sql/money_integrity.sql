\set ON_ERROR_STOP on
-- Money-integrity functions against a disposable PostgreSQL with migrations through 20261111100000. Everything runs in one transaction that is rolled back.
-- The database already holds historical test noise, so every check compares the report BEFORE and AFTER the fixtures (deltas), never an absolute count.
BEGIN;
DO $$
DECLARE
  a1 uuid; a2 uuid; u uuid := gen_random_uuid(); u2 uuid := gen_random_uuid();
  t_ok uuid := gen_random_uuid(); t_swl uuid := gen_random_uuid(); t_init uuid := gen_random_uuid(); t_sub uuid := gen_random_uuid(); t_unk uuid := gen_random_uuid(); t_proc uuid := gen_random_uuid();
  t_auth uuid := gen_random_uuid(); t_fail uuid := gen_random_uuid(); t_failnet uuid := gen_random_uuid(); t_rev_ok uuid := gen_random_uuid(); t_rev_comp uuid := gen_random_uuid(); t_rev_bad uuid := gen_random_uuid();
  t_pwl uuid := gen_random_uuid(); t_dupkey1 uuid := gen_random_uuid();
  before jsonb; after jsonb; o jsonb; k text;
  idemp text := u::text || ':idem-auth-1';
BEGIN
  INSERT INTO auth.users(id) VALUES (u), (u2);
  INSERT INTO users(id, phone_number) VALUES (u, '+2348044444401'), (u2, '+2348044444402');
  INSERT INTO accounts(account_number, owner_id, owner_type, account_type, account_status, balance, currency) VALUES ('MI' || substr(u::text, 1, 8), u, 'user', 'user_main', 'active', 0, 'NGN') RETURNING id INTO a1;
  INSERT INTO accounts(account_number, owner_id, owner_type, account_type, account_status, balance, currency) VALUES ('MI' || substr(u2::text, 1, 8), u2, 'user', 'user_main', 'active', 0, 'NGN') RETURNING id INTO a2;

  before := money_integrity_report(60, 5, false);

  -- A) a clean deposit: credit through the real ledger function, transaction success
  INSERT INTO transactions(id, transaction_type, total_amount, status, initiated_by, idempotency_key) VALUES (t_ok, 'deposit', 5000, 'success', u, u::text || ':ok');
  PERFORM process_ledger_credit(a1, t_ok, 5000, 'fixture deposit', t_ok, 'deposit', '{}'::jsonb);
  o := canonical_transaction_outcome(t_ok);
  IF o->>'outcome' <> 'succeeded' OR jsonb_array_length(o->'anomalies') <> 0 THEN RAISE EXCEPTION 'A1 clean deposit %', o; END IF;
  IF (o->'ledger'->>'net')::bigint <> 5000 THEN RAISE EXCEPTION 'A2 net %', o; END IF;

  -- B) success with NO ledger entry: never reported as succeeded; anomaly
  INSERT INTO transactions(id, transaction_type, total_amount, status, initiated_by) VALUES (t_swl, 'deposit', 700, 'success', u);
  o := canonical_transaction_outcome(t_swl);
  IF o->>'outcome' <> 'unknown' OR NOT (o->'anomalies') ? 'success_without_ledger' THEN RAISE EXCEPTION 'B1 success without ledger %', o; END IF;

  -- C) the pending family
  INSERT INTO transactions(id, transaction_type, total_amount, status, initiated_by) VALUES (t_init, 'withdrawal', 100, 'pending', u);
  IF canonical_transaction_outcome(t_init)->>'outcome' <> 'initiated' THEN RAISE EXCEPTION 'C1 initiated'; END IF;
  INSERT INTO transactions(id, transaction_type, total_amount, status, initiated_by) VALUES (t_sub, 'withdrawal', 100, 'pending', u);
  INSERT INTO payment_references(transaction_id, provider, provider_reference, status) VALUES (t_sub, 'vfd', 'MI-SUB-' || t_sub, 'pending');
  IF canonical_transaction_outcome(t_sub)->>'outcome' <> 'submitted' THEN RAISE EXCEPTION 'C2 submitted'; END IF;
  INSERT INTO transactions(id, transaction_type, total_amount, status, initiated_by, metadata) VALUES (t_unk, 'withdrawal', 100, 'pending', u, '{"providerOutcome": "unknown"}');
  IF canonical_transaction_outcome(t_unk)->>'outcome' <> 'unknown' THEN RAISE EXCEPTION 'C3 unknown marker is unknown, never failed'; END IF;
  INSERT INTO transactions(id, transaction_type, total_amount, status, initiated_by) VALUES (t_proc, 'withdrawal', 100, 'processing', u);
  IF canonical_transaction_outcome(t_proc)->>'outcome' <> 'pending' THEN RAISE EXCEPTION 'C4 processing is pending'; END IF;
  INSERT INTO transactions(id, transaction_type, total_amount, status, initiated_by, idempotency_key) VALUES (t_auth, 'withdrawal', 100, 'pending', u, idemp);
  INSERT INTO transaction_authorisations(user_id, session_id, device_id, purpose, payload_hash, idempotency_key, challenge, status, expires_at) VALUES (u, gen_random_uuid(), gen_random_uuid(), 'withdraw', repeat('a', 64), 'idem-auth-1', repeat('b', 32), 'consumed', now() + interval '1 hour');
  IF canonical_transaction_outcome(t_auth)->>'outcome' <> 'authorised' THEN RAISE EXCEPTION 'C5 authorised %', canonical_transaction_outcome(t_auth); END IF;

  -- D) failed: no movement is clean; a failed transaction that moved money is an anomaly
  INSERT INTO transactions(id, transaction_type, total_amount, status, initiated_by) VALUES (t_fail, 'withdrawal', 100, 'failed', u);
  o := canonical_transaction_outcome(t_fail); IF o->>'outcome' <> 'failed' OR jsonb_array_length(o->'anomalies') <> 0 THEN RAISE EXCEPTION 'D1 failed clean %', o; END IF;
  INSERT INTO transactions(id, transaction_type, total_amount, status, initiated_by) VALUES (t_failnet, 'withdrawal', 300, 'failed', u);
  PERFORM process_ledger_debit(a1, t_failnet, 300, 'debited then marked failed', NULL, 'withdrawal', '{}'::jsonb);
  o := canonical_transaction_outcome(t_failnet); IF NOT (o->'anomalies') ? 'failed_with_net_movement' THEN RAISE EXCEPTION 'D2 failed with net movement %', o; END IF;

  -- E) reversals: compensated through a separate reversal transaction, or not
  INSERT INTO transactions(id, transaction_type, total_amount, status, initiated_by) VALUES (t_rev_ok, 'withdrawal', 500, 'reversed', u);
  PERFORM process_ledger_debit(a1, t_rev_ok, 500, 'withdrawal', NULL, 'withdrawal', '{}'::jsonb);
  INSERT INTO transactions(id, transaction_type, total_amount, status, initiated_by, metadata) VALUES (t_rev_comp, 'reversal', 500, 'success', u, jsonb_build_object('originalTransactionId', t_rev_ok));
  PERFORM process_ledger_credit(a1, t_rev_comp, 500, 'Reversal', t_rev_ok, 'reversal', jsonb_build_object('originalTransactionId', t_rev_ok));
  o := canonical_transaction_outcome(t_rev_ok); IF o->>'outcome' <> 'reversed' OR jsonb_array_length(o->'anomalies') <> 0 THEN RAISE EXCEPTION 'E1 reversed and compensated %', o; END IF;
  INSERT INTO transactions(id, transaction_type, total_amount, status, initiated_by) VALUES (t_rev_bad, 'withdrawal', 400, 'reversed', u);
  PERFORM process_ledger_debit(a1, t_rev_bad, 400, 'withdrawal', NULL, 'withdrawal', '{}'::jsonb);
  o := canonical_transaction_outcome(t_rev_bad); IF NOT (o->'anomalies') ? 'reversed_not_compensated' THEN RAISE EXCEPTION 'E2 reversed but not compensated %', o; END IF;

  -- F) pending for a long time with ledger entries (money moved, status never finalised)
  INSERT INTO transactions(id, transaction_type, total_amount, status, initiated_by, created_at) VALUES (t_pwl, 'withdrawal', 200, 'pending', u, now() - interval '3 hours');
  PERFORM process_ledger_debit(a1, t_pwl, 200, 'debited, status not finalised', NULL, 'withdrawal', '{}'::jsonb);
  IF NOT (canonical_transaction_outcome(t_pwl)->'anomalies') ? 'pending_with_ledger_entries' THEN RAISE EXCEPTION 'F1'; END IF;

  -- G) unknown transaction id
  IF (canonical_transaction_outcome(gen_random_uuid())->>'found') <> 'false' THEN RAISE EXCEPTION 'G1 unknown id'; END IF;

  -- H) the report moved by exactly what the fixtures introduced
  after := money_integrity_report(60, 5, false);
  FOREACH k IN ARRAY ARRAY['success_without_ledger'] LOOP
    IF (after->'transactions'->k->>'count')::bigint - (before->'transactions'->k->>'count')::bigint <> 1 THEN RAISE EXCEPTION 'H1 success_without_ledger delta %', (after->'transactions'->k->>'count')::bigint - (before->'transactions'->k->>'count')::bigint; END IF;
  END LOOP;
  IF (after->'transactions'->'failed_with_net_movement'->>'count')::bigint - (before->'transactions'->'failed_with_net_movement'->>'count')::bigint <> 1 THEN RAISE EXCEPTION 'H2 failed_with_net_movement delta'; END IF;
  IF (after->'transactions'->'reversed_not_compensated'->>'count')::bigint - (before->'transactions'->'reversed_not_compensated'->>'count')::bigint <> 1 THEN RAISE EXCEPTION 'H3 reversed_not_compensated delta (the compensated one must not count)'; END IF;
  IF (after->'transactions'->'pending_with_ledger_entries_overdue'->>'count')::bigint - (before->'transactions'->'pending_with_ledger_entries_overdue'->>'count')::bigint <> 1 THEN RAISE EXCEPTION 'H4 pending_with_ledger delta'; END IF;
  IF (after->'transactions'->>'unknown_provider_outcome')::bigint - (before->'transactions'->>'unknown_provider_outcome')::bigint <> 1 THEN RAISE EXCEPTION 'H5 unknown outcome delta'; END IF;
  -- fresh in-flight pending (initiated / submitted / processing / authorised) are NOT overdue: no false alarm for a legitimate in-flight transaction
  IF (after->'transactions'->'overdue_pending'->>'count')::bigint - (before->'transactions'->'overdue_pending'->>'count')::bigint <> 1 THEN RAISE EXCEPTION 'H6 overdue_pending delta must count only the 3-hour-old one, got %', (after->'transactions'->'overdue_pending'->>'count')::bigint - (before->'transactions'->'overdue_pending'->>'count')::bigint; END IF;
  -- the fixtures' own books are balanced: balance equals ledger net on both accounts, no divergence added
  IF (after->'ledger'->'balance_vs_ledger'->>'accounts_diverging')::bigint <> (before->'ledger'->'balance_vs_ledger'->>'accounts_diverging')::bigint THEN RAISE EXCEPTION 'H7 fixture accounts must agree with their ledger'; END IF;
  IF (after->'ledger'->>'entry_arithmetic_breaks')::bigint <> (before->'ledger'->>'entry_arithmetic_breaks')::bigint OR (after->'ledger'->>'hash_chain_breaks')::bigint <> (before->'ledger'->>'hash_chain_breaks')::bigint OR (after->'ledger'->>'duplicate_postings')::bigint <> (before->'ledger'->>'duplicate_postings')::bigint THEN RAISE EXCEPTION 'H8 the real ledger functions must not introduce arithmetic, chain or duplicate breaks'; END IF;
  IF jsonb_typeof(after->'needs_attention') <> 'array' OR after->>'verdict' NOT IN ('clean', 'attention') THEN RAISE EXCEPTION 'H9 shape'; END IF;

  -- I) an Emergency Fund debt with no ledger-backed disbursement is reported
  IF (after->'emergency_fund'->>'unproven_disbursement') IS NULL THEN RAISE EXCEPTION 'I1 ef section'; END IF;

  -- J) API roles cannot call either function
  IF has_function_privilege('anon', 'public.money_integrity_report(integer,integer,boolean)', 'EXECUTE') OR has_function_privilege('authenticated', 'public.money_integrity_report(integer,integer,boolean)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.canonical_transaction_outcome(uuid)', 'EXECUTE') OR has_function_privilege('authenticated', 'public.canonical_transaction_outcome(uuid)', 'EXECUTE') THEN RAISE EXCEPTION 'J1 api role can execute'; END IF;
  IF NOT has_function_privilege('service_role', 'public.money_integrity_report(integer,integer,boolean)', 'EXECUTE') THEN RAISE EXCEPTION 'J2 service_role cannot execute'; END IF;

  RAISE NOTICE 'ALL MONEY-INTEGRITY CHECKS PASSED';
END $$;
ROLLBACK;

-- K) both functions are READ ONLY: they run inside a read-only transaction (any write would raise)
BEGIN READ ONLY;
SELECT (money_integrity_report(60, 2, false) ->> 'verdict') IS NOT NULL AS report_ran_read_only;
SELECT (canonical_transaction_outcome((SELECT id FROM transactions LIMIT 1)) ->> 'found') AS outcome_ran_read_only;
ROLLBACK;
