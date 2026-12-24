-- PROPOSED (2026-11-12, third closure mandate). Applied to the LOCAL disposable database only. NOT applied to Chiuba-dev (needs the founder's approval under the migration protocol) and NEVER to production.
-- It lives in supabase/proposed/ until approved; rollback beside it. See docs/evidence/money_movement_closure/test_origin_marker_design_2026-11-12.md.
--
-- WHY: "which records are test data" is today established only by a naming convention (profiles.full_name ILIKE 'ZZ_TEST%'), enforced nowhere. Fixture-looking profiles outside that prefix inflate
-- non-production reporting, a real customer whose name started with ZZ_TEST would be hidden, and nothing stops test data from being used in a production-like environment.
--
-- WHAT (additive only; no existing row, balance, ledger entry or audit record is changed):
--  1. test_origin_policy: a one-row switch, DEFAULT DENY, unreachable by every API role (all privileges revoked, RLS on, row cannot be deleted). Only a database administrator can open it, and every change is audited.
--     Production must leave it closed. When closed: no account can be marked test-origin and no transaction by a test-origin account can be created.
--  2. is_test_origin on profiles and transactions (NOT NULL DEFAULT false). The value is SYSTEM-CONTROLLED:
--       - a new profile always starts false; a new transaction takes its value from its initiator's profile and ignores anything supplied;
--       - the flag cannot be changed by UPDATE by anyone, including service_role, except inside mark_account_test_origin();
--       - mark_account_test_origin() refuses when the policy is closed, refuses a missing reason, and REFUSES ANY ACCOUNT THAT ALREADY HAS MONEY HISTORY (a transaction or a ledger entry), so a real account or a historical
--         real transaction can never be turned into test data. It writes an audit record. Historical test users are deliberately NOT touched (a separate, founder-approved, audited backfill is described in the design paper).
--  3. test_origin_summary(): reporting that distinguishes marked data from legacy name-prefix data, with ledger and audit counts reached by joining through the transaction (ledger_entries and audit_logs are not altered).
--  4. The 11 SQL metric functions that define "test user" by the name prefix now also exclude marked accounts: one uniform text rewrite (full_name ILIKE 'ZZ_TEST%' -> (full_name ILIKE 'ZZ_TEST%' OR is_test_origin)).
--     With no marked accounts every function returns exactly what it returned before (verified on the local database before and after).
BEGIN;
SET LOCAL lock_timeout = '5s';

-- 1. the policy switch --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.test_origin_policy (
  id                boolean PRIMARY KEY DEFAULT true CHECK (id),
  allow_test_origin boolean NOT NULL DEFAULT false,
  note              text,
  changed_at        timestamptz NOT NULL DEFAULT now()
);
INSERT INTO public.test_origin_policy (id, allow_test_origin, note) VALUES (true, false, 'default deny: test-origin accounts and instructions are not accepted') ON CONFLICT (id) DO NOTHING;
REVOKE ALL ON public.test_origin_policy FROM PUBLIC, anon, authenticated, service_role;
ALTER TABLE public.test_origin_policy ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.guard_test_origin_policy() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $fn$
BEGIN
  IF TG_OP IN ('DELETE', 'TRUNCATE') THEN RAISE EXCEPTION 'the test-origin policy row cannot be removed' USING ERRCODE = '42501'; END IF;
  IF NEW.allow_test_origin IS DISTINCT FROM OLD.allow_test_origin THEN
    NEW.changed_at := now();
    INSERT INTO public.audit_logs (action, entity_type, actor_type, outcome, source, reason, before_state, after_state)
    VALUES ('test_origin_policy_changed', 'test_origin_policy', 'system', 'succeeded', 'system', COALESCE(NEW.note, 'policy changed'),
            jsonb_build_object('allow_test_origin', OLD.allow_test_origin), jsonb_build_object('allow_test_origin', NEW.allow_test_origin));
  END IF;
  RETURN NEW;
END $fn$;
DROP TRIGGER IF EXISTS trg_test_origin_policy_update ON public.test_origin_policy;
CREATE TRIGGER trg_test_origin_policy_update BEFORE UPDATE ON public.test_origin_policy FOR EACH ROW EXECUTE FUNCTION public.guard_test_origin_policy();
DROP TRIGGER IF EXISTS trg_test_origin_policy_no_delete ON public.test_origin_policy;
CREATE TRIGGER trg_test_origin_policy_no_delete BEFORE DELETE ON public.test_origin_policy FOR EACH ROW EXECUTE FUNCTION public.guard_test_origin_policy();
DROP TRIGGER IF EXISTS trg_test_origin_policy_no_truncate ON public.test_origin_policy;
CREATE TRIGGER trg_test_origin_policy_no_truncate BEFORE TRUNCATE ON public.test_origin_policy FOR EACH STATEMENT EXECUTE FUNCTION public.guard_test_origin_policy();

CREATE OR REPLACE FUNCTION public.test_origin_allowed() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $fn$
  SELECT COALESCE((SELECT allow_test_origin FROM public.test_origin_policy WHERE id), false);
$fn$;
REVOKE ALL ON FUNCTION public.test_origin_allowed() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.test_origin_allowed() TO service_role;

-- 2. the marker columns and their guards --------------------------------------------------------------------------------------------------------------------------------------------------------
ALTER TABLE public.profiles     ADD COLUMN IF NOT EXISTS is_test_origin boolean NOT NULL DEFAULT false;
ALTER TABLE public.transactions ADD COLUMN IF NOT EXISTS is_test_origin boolean NOT NULL DEFAULT false;

CREATE OR REPLACE FUNCTION public.guard_profile_test_origin() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $fn$
BEGIN
  IF TG_OP = 'INSERT' THEN NEW.is_test_origin := false; RETURN NEW; END IF;      -- an account always starts as a real account; marking is a separate, audited act
  IF NEW.is_test_origin IS DISTINCT FROM OLD.is_test_origin AND COALESCE(current_setting('chiuba.test_origin_marking', true), '') <> 'on' THEN
    RAISE EXCEPTION 'the test-origin marker is system-controlled and cannot be changed here' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $fn$;
DROP TRIGGER IF EXISTS trg_profile_test_origin ON public.profiles;
CREATE TRIGGER trg_profile_test_origin BEFORE INSERT OR UPDATE ON public.profiles FOR EACH ROW EXECUTE FUNCTION public.guard_profile_test_origin();

CREATE OR REPLACE FUNCTION public.guard_transaction_test_origin() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $fn$
BEGIN
  IF TG_OP = 'INSERT' THEN
    -- the marker comes from the initiating account, never from the caller
    NEW.is_test_origin := COALESCE((SELECT p.is_test_origin FROM public.profiles p WHERE p.user_id = NEW.initiated_by), false);
    IF NEW.is_test_origin AND NOT public.test_origin_allowed() THEN
      RAISE EXCEPTION 'test-origin instructions are not accepted in this environment' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.is_test_origin IS DISTINCT FROM OLD.is_test_origin AND COALESCE(current_setting('chiuba.test_origin_marking', true), '') <> 'on' THEN
    RAISE EXCEPTION 'the test-origin marker is system-controlled and cannot be changed here' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $fn$;
DROP TRIGGER IF EXISTS trg_transaction_test_origin ON public.transactions;
CREATE TRIGGER trg_transaction_test_origin BEFORE INSERT OR UPDATE ON public.transactions FOR EACH ROW EXECUTE FUNCTION public.guard_transaction_test_origin();

-- 3. the only way to mark an account ------------------------------------------------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.mark_account_test_origin(p_user_id uuid, p_reason text) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $fn$
DECLARE v_marked boolean;
BEGIN
  IF NOT public.test_origin_allowed() THEN RAISE EXCEPTION 'test-origin accounts are not allowed in this environment' USING ERRCODE = '42501'; END IF;
  IF COALESCE(btrim(p_reason), '') = '' THEN RAISE EXCEPTION 'a reason is required to mark an account as test-origin' USING ERRCODE = '22023'; END IF;
  SELECT is_test_origin INTO v_marked FROM public.profiles WHERE user_id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'no such account' USING ERRCODE = '02000'; END IF;
  IF v_marked THEN RETURN false; END IF;                                          -- already marked: nothing to do
  IF EXISTS (SELECT 1 FROM public.transactions t WHERE t.initiated_by = p_user_id)
     OR EXISTS (SELECT 1 FROM public.ledger_entries e JOIN public.accounts a ON a.id = e.account_id WHERE a.owner_id = p_user_id) THEN
    RAISE EXCEPTION 'an account that already has money history cannot be re-marked as test-origin' USING ERRCODE = '42501';
  END IF;
  PERFORM set_config('chiuba.test_origin_marking', 'on', true);
  UPDATE public.profiles SET is_test_origin = true WHERE user_id = p_user_id;
  PERFORM set_config('chiuba.test_origin_marking', 'off', true);
  INSERT INTO public.audit_logs (action, user_id, entity_type, entity_id, actor_type, outcome, source, reason, after_state)
  VALUES ('test_origin_marked', p_user_id, 'profile', p_user_id, 'system', 'succeeded', 'system', p_reason, jsonb_build_object('is_test_origin', true));
  RETURN true;
END $fn$;
REVOKE ALL ON FUNCTION public.mark_account_test_origin(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mark_account_test_origin(uuid, text) TO service_role;

-- 4. reporting that distinguishes marked data from legacy name-prefix data ------------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.test_origin_summary() RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $fn$
  SELECT jsonb_build_object(
    'policy_allows_test_origin', public.test_origin_allowed(),
    'marked_accounts', (SELECT count(*) FROM public.profiles WHERE is_test_origin),
    'marked_transactions', (SELECT count(*) FROM public.transactions WHERE is_test_origin),
    'marked_transaction_amount', (SELECT COALESCE(sum(total_amount), 0) FROM public.transactions WHERE is_test_origin),
    'marked_ledger_entries', (SELECT count(*) FROM public.ledger_entries e JOIN public.transactions t ON t.id = e.transaction_id WHERE t.is_test_origin),
    'marked_audit_records', (SELECT count(*) FROM public.audit_logs a WHERE a.transaction_id IN (SELECT id FROM public.transactions WHERE is_test_origin) OR a.user_id IN (SELECT user_id FROM public.profiles WHERE is_test_origin)),
    'legacy_name_prefix_accounts_not_marked', (SELECT count(*) FROM public.profiles WHERE full_name ILIKE 'ZZ_TEST%' AND NOT is_test_origin),
    'legacy_name_prefix_transactions_not_marked', (SELECT count(*) FROM public.transactions t JOIN public.profiles p ON p.user_id = t.initiated_by WHERE p.full_name ILIKE 'ZZ_TEST%' AND NOT t.is_test_origin),
    'unmarked_accounts_total', (SELECT count(*) FROM public.profiles WHERE NOT is_test_origin),
    -- transactions with no initiator cannot inherit a marker at insert; these two numbers show how many there are and how many touch a marked account through the ledger
    'transactions_without_initiator', (SELECT count(*) FROM public.transactions WHERE initiated_by IS NULL),
    'transactions_without_initiator_touching_marked_accounts', (SELECT count(DISTINCT t.id) FROM public.transactions t JOIN public.ledger_entries e ON e.transaction_id = t.id JOIN public.accounts a ON a.id = e.account_id JOIN public.profiles p ON p.user_id = a.owner_id WHERE t.initiated_by IS NULL AND p.is_test_origin)
  );
$fn$;
REVOKE ALL ON FUNCTION public.test_origin_summary() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.test_origin_summary() TO service_role;

-- 5. metric functions: marked accounts are excluded wherever the name prefix already excluded test users ------------------------------------------------------------------------------------
DO $do$
DECLARE r record; v_old text; v_new text; v_changed int := 0; v_left int;
BEGIN
  FOR r IN SELECT p.oid, p.proname FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.prokind = 'f' AND p.proname <> 'test_origin_summary' AND p.prosrc LIKE '%full_name ILIKE ''ZZ_TEST%''%' LOOP
    v_old := pg_get_functiondef(r.oid);
    v_new := regexp_replace(v_old, $re$(?<![A-Za-z0-9_.])full_name ILIKE 'ZZ_TEST%'(?! OR is_test_origin)$re$, $rep$(full_name ILIKE 'ZZ_TEST%' OR is_test_origin)$rep$, 'g');
    IF v_new <> v_old THEN EXECUTE v_new; v_changed := v_changed + 1; END IF;
  END LOOP;
  SELECT count(*) INTO v_left FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.prokind = 'f' AND p.proname <> 'test_origin_summary' AND p.prosrc ~ $re$(?<![A-Za-z0-9_.])full_name ILIKE 'ZZ_TEST%'(?! OR is_test_origin)$re$;
  IF v_left <> 0 THEN RAISE EXCEPTION 'metric rewrite incomplete: % functions still use the bare name filter', v_left; END IF;
  RAISE NOTICE 'test-origin marker: % metric functions rewritten', v_changed;
END $do$;
COMMIT;
