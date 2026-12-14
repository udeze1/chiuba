\set ON_ERROR_STOP on
-- D-MF-06: the proposed transition-to-success trigger (supabase/migrations/20261111160000_success_requires_ledger.sql), against a disposable PostgreSQL that has it applied. One transaction, rolled back.
-- For every covered type: moving pending -> success WITHOUT a ledger entry is refused (CG005); WITH one it succeeds; INSERTing as success is not affected; types outside the list are not affected.
BEGIN;
DO $$
DECLARE
  u uuid := gen_random_uuid(); acct uuid; gp uuid; ge uuid; acc uuid; posted boolean; t uuid; ty text; refused int := 0; allowed int := 0;
  covered text[] := ARRAY['deposit','withdrawal','transfer','contribution','payout','airtime','data','bill','emergency_fund_disbursement','emergency_fund_repayment'];
  exempt  text[] := ARRAY['fee','fee_reversal','reversal','refund','reward','suspense_credit'];
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_guard_success_requires_ledger') THEN RAISE EXCEPTION 'S0 the trigger is not installed in this database'; END IF;
  INSERT INTO auth.users(id) VALUES (u); INSERT INTO users(id, phone_number) VALUES (u, '+2348066666601');
  INSERT INTO accounts(account_number, owner_id, owner_type, account_type, account_status, balance, currency) VALUES ('SR' || substr(u::text, 1, 8), u, 'user', 'user_main', 'active', 0, 'NGN') RETURNING id INTO acct;
  INSERT INTO accounts(account_number, owner_id, owner_type, account_type, account_status, balance, currency) VALUES ('SP' || substr(u::text, 1, 8), gen_random_uuid(), 'group', 'group_pool', 'active', 0, 'NGN') RETURNING id INTO gp;
  INSERT INTO accounts(account_number, owner_id, owner_type, account_type, account_status, balance, currency) VALUES ('SE' || substr(u::text, 1, 8), gen_random_uuid(), 'group', 'group_emergency_fund', 'active', 0, 'NGN') RETURNING id INTO ge;

  FOREACH ty IN ARRAY covered LOOP
    t := gen_random_uuid();
    INSERT INTO transactions(id, transaction_type, total_amount, status, initiated_by, reference) VALUES (t, ty, 100, 'pending', u, 'SR-' || ty || '-A');
    BEGIN
      UPDATE transactions SET status = 'success' WHERE id = t;
      RAISE EXCEPTION 'S1 % was marked success with no ledger entry', ty;
    EXCEPTION WHEN sqlstate 'CG005' THEN refused := refused + 1; END;
    IF (SELECT status::text FROM transactions WHERE id = t) <> 'pending' THEN RAISE EXCEPTION 'S2 % changed despite the refusal', ty; END IF;
    posted := false;                                                                           -- each type credits the account type the fund-segregation guard allows for it
    FOREACH acc IN ARRAY ARRAY[acct, gp, ge] LOOP
      EXIT WHEN posted;
      BEGIN PERFORM process_ledger_credit(acc, t, 100, 'fixture', t, ty, '{}'::jsonb); posted := true; EXCEPTION WHEN OTHERS THEN NULL; END;
    END LOOP;
    IF NOT posted THEN RAISE EXCEPTION 'S4 no allowed account type for a % posting', ty; END IF;
    UPDATE transactions SET status = 'success' WHERE id = t;                                   -- now allowed: the ledger has the movement
    IF (SELECT status::text FROM transactions WHERE id = t) <> 'success' THEN RAISE EXCEPTION 'S3 % not success after its ledger entry', ty; END IF;
    allowed := allowed + 1;
  END LOOP;

  FOREACH ty IN ARRAY exempt LOOP                                                              -- left to detection: not blocked
    t := gen_random_uuid();
    INSERT INTO transactions(id, transaction_type, total_amount, status, initiated_by, reference) VALUES (t, ty, 50, 'pending', u, 'SR-' || ty || '-B');
    UPDATE transactions SET status = 'success' WHERE id = t;
  END LOOP;

  FOREACH ty IN ARRAY covered LOOP                                                             -- an INSERT as success is not what this guards (documented limitation)
    INSERT INTO transactions(id, transaction_type, total_amount, status, initiated_by, reference) VALUES (gen_random_uuid(), ty, 10, 'success', u, 'SR-' || ty || '-C');
  END LOOP;

  t := gen_random_uuid();                                                                      -- other transitions are untouched: failed, reversed, processing
  INSERT INTO transactions(id, transaction_type, total_amount, status, initiated_by, reference) VALUES (t, 'withdrawal', 100, 'pending', u, 'SR-w-D');
  UPDATE transactions SET status = 'failed' WHERE id = t;
  t := gen_random_uuid();
  INSERT INTO transactions(id, transaction_type, total_amount, status, initiated_by, reference) VALUES (t, 'withdrawal', 100, 'pending', u, 'SR-w-E');
  UPDATE transactions SET status = 'processing' WHERE id = t;
  UPDATE transactions SET updated_at = now(), metadata = '{"x":1}'::jsonb WHERE id = t;      -- a non-status update on a pending row
  t := gen_random_uuid();                                                                      -- a row already success may be touched again (no re-check on success -> success)
  INSERT INTO transactions(id, transaction_type, total_amount, status, initiated_by, reference) VALUES (t, 'deposit', 100, 'success', u, 'SR-d-F');
  UPDATE transactions SET status = 'success', updated_at = now() WHERE id = t;

  IF refused <> 10 OR allowed <> 10 THEN RAISE EXCEPTION 'S9 counts refused=% allowed=%', refused, allowed; END IF;
  RAISE NOTICE 'SUCCESS-REQUIRES-LEDGER CHECKS PASSED: 10 covered types refused without a ledger entry and allowed with one; 6 exempt types and all other transitions unaffected';
END $$;
ROLLBACK;
