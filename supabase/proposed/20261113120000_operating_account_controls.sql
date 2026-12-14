-- PROPOSED (2026-11-13, D-MF-29 operating-account controls). Applied to the LOCAL disposable database only. NOT applied to Chiuba-dev (the founder authorised only the test-origin marker migration for Chiuba-dev) and NEVER to production.
-- Independent of the test-origin marker migration: the discretionary gate deliberately counts EVERY real money movement, marked or not (a safety limit must never skip money that really left the account). Rollback: 20261113120000_operating_account_controls.down.sql.
--
-- WHY: the operating account (chiuba_operating) pays referral rewards, chargeback refunds and administrative reversals but (a) nothing stopped an optional reward being paid from an empty account, and (b) there was no controlled way
-- to put company money into it. This implements the founder's seven rules at the database boundary, where they cannot be bypassed by a caller:
--  1. operating_policy: the operating FLOOR (NULL = not configured = adequacy UNKNOWN) and the MONTHLY DISCRETIONARY BUDGET (default 0). No API role can read or change it; only a database administrator can, and every change is audited.
--  2. Discretionary spending gate inside process_platform_expense, after the account rows are locked: refused when the floor is not configured, when the budget is not configured, when it would take the balance (after pending customer obligations
--     and reserved discretionary amounts) below the floor, or when it would exceed the month's budget. Customer obligations are never gated.
--  3. operating_funding_requests + functions: the ONLY way company money enters the operating account besides fee revenue. A proposal needs a bank reference, a reason, an amount, an initiator and an idempotency key; it is approved by TWO DIFFERENT people holding
--     the EXPLICIT keys operating_funds_founder and operating_funds_controller (a wildcard role does not count, so technical or superadmin access is not a bypass); the controller must also differ from the initiator; a bank reference can fund only once.
--     Posting is atomic and idempotent: one transaction (type operating_funding), one ledger credit, one audit trail, all in one database transaction.
--  4. GOVERNANCE MODE (founder decision 2026-11-13): Chiuba has one founder and one 100% owner, so the founder must be able to propose, approve and post operating funding alone until a second officer is formally appointed.
--     operating_governance.mode is 'sole_founder' (the default) or 'dual_approval'. In sole-founder mode ONLY the single authorised founder (the founder permission held by exactly one active account) may propose, approve and post,
--     and approving needs a written reason; every step is audited with its actor, time and reason. Enabling 'dual_approval' is a ONE-WAY ratchet enforced by a trigger: it needs an appointed second officer (an active holder of the
--     controller permission who is not also the founder), a written reason, and no open funding request; once enabled it can never be switched off by an update, so the founder cannot bypass the two-person rule afterwards.
--     Only a database administrator can change the mode (the table is closed to every API role). Every request records, immutably, the mode it was proposed under. Propose, approve and post read the mode under a shared
--     row lock and the switch takes it exclusively, so the switch and a funding action in flight are strictly ordered (no request can be left under a replaced mode); the switch audit records the database login.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- the new company-funding transaction type (the only schema change to a frozen table: one more allowed value) -----------------------------------------------------------------------------------------------------
ALTER TABLE public.transactions DROP CONSTRAINT IF EXISTS transactions_transaction_type_check;
ALTER TABLE public.transactions ADD CONSTRAINT transactions_transaction_type_check CHECK (transaction_type = ANY (ARRAY['deposit'::text, 'withdrawal'::text, 'transfer'::text, 'contribution'::text, 'payout'::text, 'reversal'::text, 'fee'::text, 'airtime'::text, 'bill'::text, 'data'::text, 'emergency_fund_disbursement'::text, 'utility_payment'::text, 'reward'::text, 'interest'::text, 'refund'::text, 'fee_reversal'::text, 'emergency_fund_repayment'::text, 'suspense_credit'::text, 'operating_funding'::text])) NOT VALID;
ALTER TABLE public.transactions VALIDATE CONSTRAINT transactions_transaction_type_check;

-- 1. the policy (floor and budget) ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.operating_policy (
  id                                 boolean PRIMARY KEY DEFAULT true CHECK (id),
  operating_floor_naira              bigint CHECK (operating_floor_naira IS NULL OR operating_floor_naira >= 0),   -- NULL = NOT configured: adequacy is unknown and discretionary spending fails closed
  monthly_discretionary_budget_naira bigint NOT NULL DEFAULT 0 CHECK (monthly_discretionary_budget_naira >= 0),    -- 0 until the founder approves a budget
  budget_timezone                    text   NOT NULL DEFAULT 'Africa/Lagos',
  note                               text,
  changed_at                         timestamptz NOT NULL DEFAULT now()
);
INSERT INTO public.operating_policy (id, note) VALUES (true, 'unconfigured: no floor, budget 0 (discretionary spending fails closed)') ON CONFLICT (id) DO NOTHING;
REVOKE ALL ON public.operating_policy FROM PUBLIC, anon, authenticated, service_role;
ALTER TABLE public.operating_policy ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.guard_operating_policy() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $fn$
BEGIN
  IF TG_OP IN ('DELETE', 'TRUNCATE') THEN RAISE EXCEPTION 'the operating policy row cannot be removed' USING ERRCODE = '42501'; END IF;
  NEW.changed_at := now();
  INSERT INTO public.audit_logs (action, entity_type, actor_type, outcome, source, reason, before_state, after_state)
  VALUES ('operating_policy_changed', 'operating_policy', 'system', 'succeeded', 'system', COALESCE(NEW.note, 'policy changed'),
          jsonb_build_object('operating_floor_naira', OLD.operating_floor_naira, 'monthly_discretionary_budget_naira', OLD.monthly_discretionary_budget_naira, 'budget_timezone', OLD.budget_timezone),
          jsonb_build_object('operating_floor_naira', NEW.operating_floor_naira, 'monthly_discretionary_budget_naira', NEW.monthly_discretionary_budget_naira, 'budget_timezone', NEW.budget_timezone));
  RETURN NEW;
END $fn$;
DROP TRIGGER IF EXISTS trg_operating_policy_update ON public.operating_policy;
CREATE TRIGGER trg_operating_policy_update BEFORE UPDATE ON public.operating_policy FOR EACH ROW EXECUTE FUNCTION public.guard_operating_policy();
DROP TRIGGER IF EXISTS trg_operating_policy_no_delete ON public.operating_policy;
CREATE TRIGGER trg_operating_policy_no_delete BEFORE DELETE ON public.operating_policy FOR EACH ROW EXECUTE FUNCTION public.guard_operating_policy();
DROP TRIGGER IF EXISTS trg_operating_policy_no_truncate ON public.operating_policy;
CREATE TRIGGER trg_operating_policy_no_truncate BEFORE TRUNCATE ON public.operating_policy FOR EACH STATEMENT EXECUTE FUNCTION public.guard_operating_policy();

-- A trigger function is never a callable API function. PostgreSQL checks EXECUTE on a trigger function only when the trigger is CREATED (by the owner, here), not each time it fires, so nobody needs EXECUTE on it.
REVOKE ALL ON FUNCTION public.guard_operating_policy() FROM PUBLIC, anon, authenticated, service_role;

-- 2. what counts as discretionary, the numbers behind a decision, and the gate ---------------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.is_discretionary_expense_type(p_type text) RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $fn$
  SELECT COALESCE(p_type IN ('reward'), false);        -- the ONE place that defines optional spending; customer obligations (refund, reversal, fee_reversal) are deliberately absent
$fn$;
-- Nobody outside the database needs EXECUTE on this. Its only callers are the SECURITY DEFINER functions operating_spend_context and process_platform_expense below, which run as the function owner (who always may execute
-- it); no backend or test code calls it. So it is closed to every API role, service_role included.
REVOKE ALL ON FUNCTION public.is_discretionary_expense_type(text) FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.operating_spend_context(p_operating_account_id uuid, p_exclude_transaction_id uuid DEFAULT NULL) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $fn$
DECLARE pol public.operating_policy; v_balance numeric; v_month_start timestamptz; v_spent numeric; v_ob_n bigint; v_ob_amt numeric; v_res_n bigint; v_res_amt numeric;
BEGIN
  SELECT * INTO pol FROM public.operating_policy WHERE id;
  SELECT balance INTO v_balance FROM public.accounts WHERE id = p_operating_account_id;
  v_month_start := date_trunc('month', now() AT TIME ZONE pol.budget_timezone) AT TIME ZONE pol.budget_timezone;
  SELECT count(*), COALESCE(sum(t.total_amount), 0) INTO v_ob_n, v_ob_amt FROM public.transactions t
    WHERE t.transaction_type IN ('refund', 'reversal', 'fee_reversal') AND t.status::text IN ('pending', 'processing');
  SELECT count(*), COALESCE(sum(t.total_amount), 0) INTO v_res_n, v_res_amt FROM public.transactions t
    WHERE public.is_discretionary_expense_type(t.transaction_type)
      -- when deciding ONE payment, only claims created BEFORE it reserve against it (the earliest claim wins deterministically; claims that came after it cannot block it, and it is never counted against itself)
      AND (p_exclude_transaction_id IS NULL OR (t.id <> p_exclude_transaction_id AND (t.created_at, t.id) < (SELECT x.created_at, x.id FROM public.transactions x WHERE x.id = p_exclude_transaction_id)))
      AND (t.status::text IN ('pending', 'processing') OR (t.status::text = 'success' AND NOT EXISTS (SELECT 1 FROM public.ledger_entries e WHERE e.transaction_id = t.id)));
  SELECT COALESCE(sum(e.amount), 0) INTO v_spent FROM public.ledger_entries e JOIN public.transactions t ON t.id = e.transaction_id
    WHERE e.account_id = p_operating_account_id AND e.entry_type = 'debit' AND public.is_discretionary_expense_type(t.transaction_type) AND e.created_at >= v_month_start;
  RETURN jsonb_build_object(
    'floor_configured', pol.operating_floor_naira IS NOT NULL, 'operating_floor_naira', pol.operating_floor_naira,
    'budget_configured', pol.monthly_discretionary_budget_naira > 0, 'monthly_discretionary_budget_naira', pol.monthly_discretionary_budget_naira,
    'budget_timezone', pol.budget_timezone, 'month_start', v_month_start,
    'operating_balance', v_balance,
    'pending_customer_obligations', jsonb_build_object('count', v_ob_n, 'amount', v_ob_amt),
    'reserved_discretionary', jsonb_build_object('count', v_res_n, 'amount', v_res_amt),
    'discretionary_spent_this_month', v_spent,
    'budget_remaining', GREATEST(pol.monthly_discretionary_budget_naira - v_spent - v_res_amt, 0));
END $fn$;
REVOKE ALL ON FUNCTION public.operating_spend_context(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.operating_spend_context(uuid, uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.assert_discretionary_spend_allowed(p_operating_account_id uuid, p_transaction_id uuid, p_amount numeric) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $fn$
DECLARE c jsonb; v_floor numeric; v_budget numeric; v_balance numeric; v_ob numeric; v_res numeric; v_spent numeric; v_after numeric;
BEGIN
  c := public.operating_spend_context(p_operating_account_id, p_transaction_id);
  IF NOT (c->>'floor_configured')::boolean THEN
    RAISE EXCEPTION 'DISCRETIONARY_SPEND_BLOCKED: floor_not_configured: the operating floor is not configured, so adequacy of company funds is unknown and optional spending is not permitted' USING ERRCODE = 'CG010';
  END IF;
  IF NOT (c->>'budget_configured')::boolean THEN
    RAISE EXCEPTION 'DISCRETIONARY_SPEND_BLOCKED: budget_not_configured: the monthly discretionary budget is not configured (0), so optional spending is not permitted' USING ERRCODE = 'CG010';
  END IF;
  v_floor := (c->>'operating_floor_naira')::numeric; v_budget := (c->>'monthly_discretionary_budget_naira')::numeric; v_balance := (c->>'operating_balance')::numeric;
  v_ob := (c->'pending_customer_obligations'->>'amount')::numeric; v_res := (c->'reserved_discretionary'->>'amount')::numeric; v_spent := (c->>'discretionary_spent_this_month')::numeric;
  v_after := v_balance - v_ob - v_res - p_amount;
  IF v_after < v_floor THEN
    RAISE EXCEPTION 'DISCRETIONARY_SPEND_BLOCKED: below_floor: paying % would leave % after pending customer obligations (%) and reserved optional spending (%), below the operating floor of %', p_amount, v_after, v_ob, v_res, v_floor USING ERRCODE = 'CG010';
  END IF;
  IF v_spent + v_res + p_amount > v_budget THEN
    RAISE EXCEPTION 'DISCRETIONARY_SPEND_BLOCKED: budget_exceeded: paying % would take this month''s optional spending to % against a budget of %', p_amount, v_spent + v_res + p_amount, v_budget USING ERRCODE = 'CG010';
  END IF;
END $fn$;
-- Its ONLY caller is the SECURITY DEFINER function process_platform_expense below, which runs as the function owner (who always may execute it). No backend or test code calls it and no external call path exists, so it is
-- closed to every API role, service_role included. The application's pre-check uses operating_spend_context (granted to service_role above), not this function.
REVOKE ALL ON FUNCTION public.assert_discretionary_spend_allowed(uuid, uuid, numeric) FROM PUBLIC, anon, authenticated, service_role;

-- the authoritative boundary: process_platform_expense (the live definition, plus the gate lines only) ---------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.process_platform_expense(p_operating_account_id uuid, p_recipient_account_id uuid, p_transaction_id uuid, p_amount numeric, p_description text DEFAULT 'Platform expense'::text)
 RETURNS TABLE(operating_balance_before numeric, operating_balance_after numeric, recipient_balance_before numeric, recipient_balance_after numeric)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'extensions', 'pg_temp'
AS $function$
DECLARE
  v_operating_balance NUMERIC; v_recipient_balance NUMERIC;
  v_operating_after NUMERIC;   v_recipient_after NUMERIC;
  v_operating_prev_hash TEXT;  v_recipient_prev_hash TEXT;
  v_operating_hash TEXT;       v_recipient_hash TEXT;
  v_now TIMESTAMPTZ;
  v_now_epoch TEXT;
  v_ids uuid[];
  v_type text;
BEGIN
  -- Money amounts are whole naira (the ledger columns are bigint). Refuse anything else instead of letting the
  -- assignment to bigint round it silently, which could create or destroy money.
  PERFORM public.assert_whole_naira(p_amount, 'expense amount');
  v_ids := ARRAY(SELECT unnest(ARRAY[p_operating_account_id, p_recipient_account_id]) ORDER BY 1);
  PERFORM 1 FROM accounts WHERE id = v_ids[1] FOR UPDATE;
  PERFORM 1 FROM accounts WHERE id = v_ids[2] FOR UPDATE;

  SELECT balance INTO v_operating_balance FROM accounts WHERE id = p_operating_account_id;
  SELECT balance INTO v_recipient_balance FROM accounts WHERE id = p_recipient_account_id;

  IF v_operating_balance IS NULL THEN RAISE EXCEPTION 'Operating account not found'; END IF;
  IF v_recipient_balance IS NULL THEN RAISE EXCEPTION 'Recipient account not found'; END IF;

  -- OPERATING-ACCOUNT RULE 3 (D-MF-29): DISCRETIONARY spending (referral rewards and any other optional incentive) is blocked unless the operating floor and the monthly budget are configured AND it fits inside them. This runs
  -- AFTER both account rows are locked above, so two simultaneous requests are serialised on the operating account and the second one sees the first one's spend: they cannot overspend together. Obligations to customers
  -- (refunds, reversals, fee returns) are NOT discretionary and are never blocked here.
  SELECT t.transaction_type INTO v_type FROM transactions t WHERE t.id = p_transaction_id;
  IF public.is_discretionary_expense_type(v_type) THEN
    PERFORM public.assert_discretionary_spend_allowed(p_operating_account_id, p_transaction_id, p_amount);
  END IF;

  v_operating_after := v_operating_balance - p_amount;  -- deliberately unchecked
  v_recipient_after := v_recipient_balance + p_amount;  -- a credit, always allowed
  v_now             := clock_timestamp();
  v_now_epoch       := extract(epoch from v_now)::TEXT;

  SELECT entry_hash INTO v_operating_prev_hash FROM ledger_entries WHERE account_id = p_operating_account_id ORDER BY created_at DESC LIMIT 1;
  SELECT entry_hash INTO v_recipient_prev_hash FROM ledger_entries WHERE account_id = p_recipient_account_id ORDER BY created_at DESC LIMIT 1;
  IF v_operating_prev_hash IS NULL THEN v_operating_prev_hash := 'GENESIS'; END IF;
  IF v_recipient_prev_hash IS NULL THEN v_recipient_prev_hash := 'GENESIS'; END IF;

  v_operating_hash := encode(digest(p_operating_account_id::TEXT || ':' || p_transaction_id::TEXT || ':debit:'  || p_amount::TEXT || ':' || v_operating_balance::TEXT || ':' || v_operating_after::TEXT || ':' || v_operating_prev_hash || ':' || v_now_epoch, 'sha256'), 'hex');
  v_recipient_hash := encode(digest(p_recipient_account_id::TEXT || ':' || p_transaction_id::TEXT || ':credit:' || p_amount::TEXT || ':' || v_recipient_balance::TEXT || ':' || v_recipient_after::TEXT || ':' || v_recipient_prev_hash || ':' || v_now_epoch, 'sha256'), 'hex');

  INSERT INTO ledger_entries (account_id, transaction_id, entry_type, amount, balance_before, balance_after, currency, description, entry_hash, previous_hash, created_at)
  VALUES (p_operating_account_id, p_transaction_id, 'debit', p_amount, v_operating_balance, v_operating_after, 'NGN', p_description, v_operating_hash, v_operating_prev_hash, v_now);
  INSERT INTO ledger_entries (account_id, transaction_id, entry_type, amount, balance_before, balance_after, currency, description, entry_hash, previous_hash, created_at)
  VALUES (p_recipient_account_id, p_transaction_id, 'credit', p_amount, v_recipient_balance, v_recipient_after, 'NGN', p_description, v_recipient_hash, v_recipient_prev_hash, v_now);

  UPDATE accounts SET balance = v_operating_after, updated_at = now() WHERE id = p_operating_account_id;
  UPDATE accounts SET balance = v_recipient_after, updated_at = now() WHERE id = p_recipient_account_id;

  RETURN QUERY SELECT v_operating_balance, v_operating_after, v_recipient_balance, v_recipient_after;
END;
$function$;

-- 2b. governance mode: who may fund the operating account ---------------------------------------------------------------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.operating_governance (
  id         boolean PRIMARY KEY DEFAULT true CHECK (id),
  mode       text NOT NULL DEFAULT 'sole_founder' CHECK (mode IN ('sole_founder', 'dual_approval')),
  note       text,
  changed_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO public.operating_governance (id, mode, note) VALUES (true, 'sole_founder', 'sole founder: one founder and one owner; dual approval is enabled by a database administrator once a second officer is formally appointed') ON CONFLICT (id) DO NOTHING;
REVOKE ALL ON public.operating_governance FROM PUBLIC, anon, authenticated, service_role;
ALTER TABLE public.operating_governance ENABLE ROW LEVEL SECURITY;

-- the mode in force. A missing or unreadable row fails CLOSED to the stricter mode.
CREATE OR REPLACE FUNCTION public.operating_governance_mode() RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $fn$
  SELECT COALESCE((SELECT g.mode FROM public.operating_governance g WHERE g.id), 'dual_approval');
$fn$;
REVOKE ALL ON FUNCTION public.operating_governance_mode() FROM PUBLIC, anon, authenticated, service_role;

-- The mode in force, read WITH A SHARED ROW LOCK on the governance row, held until the calling transaction ends. propose, approve and post use THIS reader, as their first database access, so that:
--  * a funding action in flight blocks the administrator's switch to dual approval until that action commits (the switch's UPDATE needs an exclusive lock on the same row, which a shared lock refuses), and the
--    switch then counts the request that action created or advanced as OPEN and refuses; and
--  * once the switch has committed, a funding action starting afterwards reads the NEW mode (a locking read waits for the switch and then sees its result), never a stale one.
-- So no request can be created or advanced under a mode that has already been replaced: the stale-mode request the switch could previously leave behind is no longer possible. Shared locks do not block each other,
-- so ordinary funding actions still run in parallel. VOLATILE, not STABLE: a locking read must not be cached or reordered. The plain operating_governance_mode() above (no lock) remains for read-only reporting.
-- DEADLOCK REVIEW: every funding action takes the governance row FIRST and nothing before it that anyone could hold (operating_actor() takes no lock); after it they lock the request row, then account rows (inside
-- process_ledger_credit), the same order as before. The switch takes the governance row first and then only READS other tables (plain reads never wait on row locks), so no lock cycle exists. The switch can WAIT for
-- an in-flight funding action; it never makes one wait on anything it holds. An administrator should run the switch as its own statement (not inside a long transaction) and may set a lock_timeout.
CREATE OR REPLACE FUNCTION public.operating_governance_mode_locked() RETURNS text LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $fn$
DECLARE v_mode text;
BEGIN
  SELECT g.mode INTO v_mode FROM public.operating_governance g WHERE g.id FOR SHARE;
  RETURN COALESCE(v_mode, 'dual_approval');                                                    -- a missing row still fails CLOSED
END $fn$;
REVOKE ALL ON FUNCTION public.operating_governance_mode_locked() FROM PUBLIC, anon, authenticated, service_role;

-- how many ACTIVE accounts hold an explicit permission key (a wildcard does not count)
CREATE OR REPLACE FUNCTION public.operating_active_key_holders(p_key text) RETURNS bigint LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $fn$
  SELECT count(DISTINCT au.user_id) FROM public.admin_users au JOIN public.admin_roles r ON r.id = au.role_id WHERE au.is_active AND (r.permissions ->> p_key) = 'true';
$fn$;
REVOKE ALL ON FUNCTION public.operating_active_key_holders(text) FROM PUBLIC, anon, authenticated, service_role;

-- THE SOLE FOUNDER: this account holds the explicit founder permission AND it is held by exactly ONE active account. If a second account ever holds it, sole-founder mode refuses every action (fail closed): "sole" is
-- no longer true and a person must resolve that, not the code.
CREATE OR REPLACE FUNCTION public.operating_is_sole_founder(p_user uuid) RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $fn$
BEGIN   -- plpgsql, not sql: operating_funds_holds_key is created further down and a SQL-language body is checked when it is created
  RETURN public.operating_funds_holds_key(p_user, 'operating_funds_founder') AND public.operating_active_key_holders('operating_funds_founder') = 1;
END $fn$;
REVOKE ALL ON FUNCTION public.operating_is_sole_founder(uuid) FROM PUBLIC, anon, authenticated, service_role;

-- the ONE-WAY ratchet. The only permitted change to this table is sole_founder -> dual_approval, and only when: a written reason is given, a second officer exists (an active holder of the controller permission who does not also
-- hold the founder permission), and no funding request is still open. dual_approval can never be changed back by an update, so the founder cannot bypass the two-person rule once it is in force. (Leaving it later would need a
-- reviewed migration, deliberately: a person leaving must never silently re-open single-person control.) The row cannot be deleted. The change is audited.
CREATE OR REPLACE FUNCTION public.guard_operating_governance() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $fn$
DECLARE v_second bigint; v_open bigint;
BEGIN
  IF TG_OP IN ('DELETE', 'TRUNCATE') THEN RAISE EXCEPTION 'the operating governance row cannot be removed' USING ERRCODE = '42501'; END IF;
  IF NEW.mode IS NOT DISTINCT FROM OLD.mode THEN RAISE EXCEPTION 'the only permitted change to the operating governance is enabling dual approval' USING ERRCODE = '42501'; END IF;
  IF OLD.mode = 'dual_approval' THEN RAISE EXCEPTION 'dual approval, once in force, cannot be switched off; leaving it needs a reviewed migration' USING ERRCODE = '42501'; END IF;
  IF NEW.mode <> 'dual_approval' THEN RAISE EXCEPTION 'unknown governance mode' USING ERRCODE = '22023'; END IF;
  -- Take the exclusive lock on the governance row BEFORE reading anything else. Funding actions hold a SHARED lock on it (operating_governance_mode_locked), so this WAITS for every in-flight propose, approve and post to
  -- commit, and the open-request count below then sees what they committed. (The UPDATE normally holds this lock already when the trigger fires; stating it here means correctness does not depend on that.)
  PERFORM 1 FROM public.operating_governance WHERE id FOR UPDATE;
  IF length(btrim(COALESCE(NEW.note, ''))) < 10 THEN RAISE EXCEPTION 'a written reason (at least 10 characters) is required to enable dual approval' USING ERRCODE = '22023'; END IF;
  SELECT count(DISTINCT au.user_id) INTO v_second FROM public.admin_users au JOIN public.admin_roles r ON r.id = au.role_id
   WHERE au.is_active AND (r.permissions ->> 'operating_funds_controller') = 'true'
     AND NOT EXISTS (SELECT 1 FROM public.admin_users au2 JOIN public.admin_roles r2 ON r2.id = au2.role_id WHERE au2.user_id = au.user_id AND au2.is_active AND (r2.permissions ->> 'operating_funds_founder') = 'true');
  IF v_second < 1 THEN RAISE EXCEPTION 'dual approval needs a formally appointed second officer: an active account that holds the controller permission and not the founder permission' USING ERRCODE = '42501'; END IF;
  SELECT count(*) INTO v_open FROM public.operating_funding_requests WHERE status IN ('pending', 'approved');
  IF v_open > 0 THEN RAISE EXCEPTION 'dual approval cannot be enabled while % funding request(s) are still open (pending, or approved but not posted); post, reject or cancel them first', v_open USING ERRCODE = '42501'; END IF;
  NEW.changed_at := now();
  INSERT INTO public.audit_logs (action, entity_type, actor_type, outcome, source, reason, before_state, after_state)
  VALUES ('operating_governance_changed', 'operating_governance', 'system', 'succeeded', 'system', btrim(NEW.note), jsonb_build_object('mode', OLD.mode), jsonb_build_object('mode', NEW.mode, 'second_officers', v_second, 'database_login', session_user));
  -- 'database_login' (session_user) is the database LOGIN the change was made through. LIMITS: it identifies a login, not necessarily one human (a shared or administrator login such as the platform's own admin role
  -- is used by whoever holds it); it is not a signed-in staff identity (no session claims exist on a direct connection); and a superuser can change it (SET SESSION AUTHORIZATION). Treat it as evidence of WHICH
  -- credential was used, to be matched against who held that credential, not as proof of who acted.
  RETURN NEW;
END $fn$;
REVOKE ALL ON FUNCTION public.guard_operating_governance() FROM PUBLIC, anon, authenticated, service_role;
DROP TRIGGER IF EXISTS trg_operating_governance_update ON public.operating_governance;
CREATE TRIGGER trg_operating_governance_update BEFORE UPDATE ON public.operating_governance FOR EACH ROW EXECUTE FUNCTION public.guard_operating_governance();
DROP TRIGGER IF EXISTS trg_operating_governance_no_delete ON public.operating_governance;
CREATE TRIGGER trg_operating_governance_no_delete BEFORE DELETE ON public.operating_governance FOR EACH ROW EXECUTE FUNCTION public.guard_operating_governance();
DROP TRIGGER IF EXISTS trg_operating_governance_no_truncate ON public.operating_governance;
CREATE TRIGGER trg_operating_governance_no_truncate BEFORE TRUNCATE ON public.operating_governance FOR EACH STATEMENT EXECUTE FUNCTION public.guard_operating_governance();

-- 3. explicit company funding: one founder in sole-founder mode, two different explicit approvers in dual-approval mode; one bank reference once; atomic idempotent posting -----------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.operating_funding_requests (
  id                     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  amount                 bigint NOT NULL CHECK (amount > 0),
  bank_reference         text   NOT NULL CHECK (length(btrim(bank_reference)) >= 6),
  reason                 text   NOT NULL CHECK (length(btrim(reason)) >= 10),
  initiated_by           uuid   NOT NULL,
  idempotency_key        text   NOT NULL UNIQUE,
  status                 text   NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'cancelled', 'posted')),
  founder_approved_by    uuid, founder_approved_at    timestamptz,
  controller_approved_by uuid, controller_approved_at timestamptz,
  rejected_by uuid, rejected_at timestamptz, rejection_reason text,
  cancelled_by uuid, cancelled_at timestamptz,
  posted_transaction_id  uuid, posted_at timestamptz,
  governance_mode        text   NOT NULL,                      -- the mode in force when the request was proposed: immutable, so a request is always judged by the rules it was made under
  created_at             timestamptz NOT NULL DEFAULT now(),
  updated_at             timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT operating_funding_two_different_approvers CHECK (founder_approved_by IS NULL OR controller_approved_by IS NULL OR founder_approved_by <> controller_approved_by),
  CONSTRAINT operating_funding_controller_not_initiator CHECK (controller_approved_by IS NULL OR controller_approved_by <> initiated_by)
);
-- a table that already exists (from the superseded design) gains the column; its rows were created under two-person approval, so they are labelled dual_approval. New rows always set it explicitly (no default).
ALTER TABLE public.operating_funding_requests ADD COLUMN IF NOT EXISTS governance_mode text NOT NULL DEFAULT 'dual_approval';
ALTER TABLE public.operating_funding_requests ALTER COLUMN governance_mode DROP DEFAULT;
ALTER TABLE public.operating_funding_requests DROP CONSTRAINT IF EXISTS operating_funding_governance_mode_check;
ALTER TABLE public.operating_funding_requests ADD CONSTRAINT operating_funding_governance_mode_check CHECK (governance_mode IN ('sole_founder', 'dual_approval'));
CREATE UNIQUE INDEX IF NOT EXISTS operating_funding_bank_reference_once ON public.operating_funding_requests (lower(btrim(bank_reference))) WHERE status NOT IN ('rejected', 'cancelled');
REVOKE ALL ON public.operating_funding_requests FROM PUBLIC, anon, authenticated, service_role;
ALTER TABLE public.operating_funding_requests ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.guard_operating_funding_request() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $fn$
BEGIN
  IF TG_OP IN ('DELETE', 'TRUNCATE') THEN RAISE EXCEPTION 'a funding request is evidence and cannot be deleted' USING ERRCODE = '42501'; END IF;
  IF NEW.amount IS DISTINCT FROM OLD.amount OR NEW.bank_reference IS DISTINCT FROM OLD.bank_reference OR NEW.reason IS DISTINCT FROM OLD.reason OR NEW.initiated_by IS DISTINCT FROM OLD.initiated_by
     OR NEW.idempotency_key IS DISTINCT FROM OLD.idempotency_key OR NEW.created_at IS DISTINCT FROM OLD.created_at OR NEW.governance_mode IS DISTINCT FROM OLD.governance_mode THEN
    RAISE EXCEPTION 'the facts of a funding request cannot be changed' USING ERRCODE = '42501';
  END IF;
  IF (OLD.founder_approved_by IS NOT NULL AND NEW.founder_approved_by IS DISTINCT FROM OLD.founder_approved_by) OR (OLD.controller_approved_by IS NOT NULL AND NEW.controller_approved_by IS DISTINCT FROM OLD.controller_approved_by)
     OR (OLD.posted_transaction_id IS NOT NULL AND NEW.posted_transaction_id IS DISTINCT FROM OLD.posted_transaction_id) THEN
    RAISE EXCEPTION 'an approval or posting, once recorded, cannot be changed' USING ERRCODE = '42501';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status AND NOT ((OLD.status = 'pending' AND NEW.status IN ('approved', 'rejected', 'cancelled')) OR (OLD.status = 'approved' AND NEW.status IN ('posted', 'rejected', 'cancelled'))) THEN
    RAISE EXCEPTION 'a funding request cannot move from % to %', OLD.status, NEW.status USING ERRCODE = '42501';
  END IF;
  -- sole-founder requests need the founder approval; dual-approval requests need BOTH, and the founder can never satisfy that alone
  IF NEW.status IN ('approved', 'posted') AND (NEW.founder_approved_by IS NULL OR (NEW.governance_mode = 'dual_approval' AND NEW.controller_approved_by IS NULL)) THEN
    RAISE EXCEPTION 'the approvals this request requires are not all recorded (dual-approval requests need both the founder and the controller)' USING ERRCODE = '42501';
  END IF;
  IF NEW.governance_mode = 'sole_founder' AND NEW.controller_approved_by IS NOT NULL THEN
    RAISE EXCEPTION 'a controller approval is not used by a sole-founder request' USING ERRCODE = '42501';
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END $fn$;
DROP TRIGGER IF EXISTS trg_operating_funding_update ON public.operating_funding_requests;
CREATE TRIGGER trg_operating_funding_update BEFORE UPDATE ON public.operating_funding_requests FOR EACH ROW EXECUTE FUNCTION public.guard_operating_funding_request();
DROP TRIGGER IF EXISTS trg_operating_funding_no_delete ON public.operating_funding_requests;
CREATE TRIGGER trg_operating_funding_no_delete BEFORE DELETE ON public.operating_funding_requests FOR EACH ROW EXECUTE FUNCTION public.guard_operating_funding_request();
DROP TRIGGER IF EXISTS trg_operating_funding_no_truncate ON public.operating_funding_requests;
CREATE TRIGGER trg_operating_funding_no_truncate BEFORE TRUNCATE ON public.operating_funding_requests FOR EACH STATEMENT EXECUTE FUNCTION public.guard_operating_funding_request();

-- trigger function: never a callable API function (EXECUTE is checked when a trigger is created, not when it fires). Its writers are the SECURITY DEFINER funding functions (running as the owner) and a database administrator.
REVOKE ALL ON FUNCTION public.guard_operating_funding_request() FROM PUBLIC, anon, authenticated, service_role;

-- the first design took the acting person as a PARAMETER, which any service-key caller could forge: those signatures are removed so no callable overload survives
DROP FUNCTION IF EXISTS public.propose_operating_funding(uuid, bigint, text, text, text);
DROP FUNCTION IF EXISTS public.approve_operating_funding(uuid, uuid, text);
DROP FUNCTION IF EXISTS public.reject_operating_funding(uuid, uuid, text);
DROP FUNCTION IF EXISTS public.cancel_operating_funding(uuid, uuid);
-- approve and post gain an OPTIONAL written reason (required for the founder's own approval in sole-founder mode); the previous signatures are removed so no second overload survives
DROP FUNCTION IF EXISTS public.approve_operating_funding(uuid, text);
DROP FUNCTION IF EXISTS public.post_operating_funding(uuid);

-- is this admin allowed to hold the slot? EXPLICIT key only: a wildcard role does NOT satisfy it
CREATE OR REPLACE FUNCTION public.operating_funds_holds_key(p_user uuid, p_key text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $fn$
  SELECT EXISTS (SELECT 1 FROM public.admin_users au JOIN public.admin_roles r ON r.id = au.role_id WHERE au.user_id = p_user AND au.is_active AND (r.permissions ->> p_key) = 'true');
$fn$;
REVOKE ALL ON FUNCTION public.operating_funds_holds_key(uuid, text) FROM PUBLIC, anon, authenticated, service_role;

-- WHO IS ACTING is NEVER a parameter. It is the subject of the caller's own signed session token, as verified by PostgREST (request.jwt.claims). It must be an ordinary signed-in session ('authenticated', never
-- the service role or anon) that completed the second factor (aal2). A caller holding only the service key has no human session and cannot name anyone: the functions below are not executable by service_role at all.
CREATE OR REPLACE FUNCTION public.operating_actor() RETURNS uuid LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $fn$
DECLARE c jsonb; v_sub text;
BEGIN
  BEGIN c := NULLIF(current_setting('request.jwt.claims', true), '')::jsonb; EXCEPTION WHEN OTHERS THEN c := NULL; END;
  IF c IS NULL OR COALESCE(c ->> 'role', '') <> 'authenticated' THEN RAISE EXCEPTION 'a signed-in staff session is required (the service key cannot act as a person)' USING ERRCODE = '42501'; END IF;
  IF COALESCE(c ->> 'aal', '') <> 'aal2' THEN RAISE EXCEPTION 'this action needs a session that completed the second factor' USING ERRCODE = '42501'; END IF;
  v_sub := c ->> 'sub';
  IF v_sub IS NULL OR v_sub !~ '^[0-9a-fA-F-]{36}$' THEN RAISE EXCEPTION 'the session has no valid subject' USING ERRCODE = '42501'; END IF;
  RETURN v_sub::uuid;
END $fn$;
REVOKE ALL ON FUNCTION public.operating_actor() FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.operating_funding_audit(p_action text, p_request uuid, p_actor uuid, p_outcome text, p_reason text, p_after jsonb) RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $fn$
  INSERT INTO public.audit_logs (action, user_id, entity_type, entity_id, actor_type, actor_id, outcome, source, reason, after_state) VALUES (p_action, p_actor, 'operating_funding_request', p_request, 'staff', p_actor, p_outcome, 'api', p_reason, p_after);
$fn$;
REVOKE ALL ON FUNCTION public.operating_funding_audit(text, uuid, uuid, text, text, jsonb) FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.propose_operating_funding(p_amount bigint, p_bank_reference text, p_reason text, p_idempotency_key text) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $fn$
DECLARE v_actor uuid := public.operating_actor(); v_id uuid; r public.operating_funding_requests; v_mode text := public.operating_governance_mode_locked();
BEGIN
  IF v_mode = 'sole_founder' THEN
    IF NOT public.operating_is_sole_founder(v_actor) THEN RAISE EXCEPTION 'in sole-founder mode only the single authorised founder (the founder permission held by exactly one active account) may propose funding' USING ERRCODE = '42501'; END IF;
  ELSIF NOT public.operating_funds_holds_key(v_actor, 'manage_operating_funds') THEN RAISE EXCEPTION 'the caller does not hold the explicit manage_operating_funds permission' USING ERRCODE = '42501'; END IF;
  IF COALESCE(btrim(p_idempotency_key), '') = '' THEN RAISE EXCEPTION 'an idempotency key is required' USING ERRCODE = '22023'; END IF;
  SELECT * INTO r FROM public.operating_funding_requests WHERE idempotency_key = p_idempotency_key;
  IF FOUND THEN
    IF r.amount <> p_amount OR lower(btrim(r.bank_reference)) <> lower(btrim(p_bank_reference)) OR r.initiated_by <> v_actor THEN RAISE EXCEPTION 'that idempotency key was already used for a different funding request' USING ERRCODE = '23505'; END IF;
    RETURN r.id;                                                                       -- a retry of the same request: the same answer, nothing new
  END IF;
  INSERT INTO public.operating_funding_requests (amount, bank_reference, reason, initiated_by, idempotency_key, governance_mode) VALUES (p_amount, btrim(p_bank_reference), btrim(p_reason), v_actor, p_idempotency_key, v_mode) RETURNING id INTO v_id;
  PERFORM public.operating_funding_audit('operating_funding_proposed', v_id, v_actor, 'succeeded', btrim(p_reason), jsonb_build_object('amount', p_amount, 'bank_reference', btrim(p_bank_reference), 'status', 'pending', 'governance_mode', v_mode));
  RETURN v_id;
END $fn$;

CREATE OR REPLACE FUNCTION public.approve_operating_funding(p_request_id uuid, p_slot text, p_reason text DEFAULT NULL) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $fn$
DECLARE v_approver uuid := public.operating_actor(); r public.operating_funding_requests; v_key text; v_mode text := public.operating_governance_mode_locked(); v_reason text := btrim(COALESCE(p_reason, ''));
BEGIN
  IF p_slot NOT IN ('founder', 'controller') THEN RAISE EXCEPTION 'the approval slot must be founder or controller' USING ERRCODE = '22023'; END IF;
  v_key := CASE p_slot WHEN 'founder' THEN 'operating_funds_founder' ELSE 'operating_funds_controller' END;
  IF v_mode = 'sole_founder' THEN
    -- the single founder gives the one approval this mode needs, in the founder slot only
    IF p_slot <> 'founder' THEN RAISE EXCEPTION 'the controller approval is not used while sole-founder mode is in force' USING ERRCODE = '42501'; END IF;
    IF NOT public.operating_is_sole_founder(v_approver) THEN RAISE EXCEPTION 'in sole-founder mode only the single authorised founder (the founder permission held by exactly one active account) may approve' USING ERRCODE = '42501'; END IF;
    IF length(v_reason) < 10 THEN RAISE EXCEPTION 'a written reason (at least 10 characters) is required to approve funding in sole-founder mode' USING ERRCODE = '22023'; END IF;
  ELSIF NOT public.operating_funds_holds_key(v_approver, v_key) THEN RAISE EXCEPTION 'the approver does not hold the explicit % permission', v_key USING ERRCODE = '42501'; END IF;
  SELECT * INTO r FROM public.operating_funding_requests WHERE id = p_request_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'no such funding request' USING ERRCODE = '02000'; END IF;
  IF r.governance_mode <> v_mode THEN RAISE EXCEPTION 'the governance mode changed after this request was proposed; propose it again' USING ERRCODE = '42501'; END IF;
  IF r.status <> 'pending' THEN RAISE EXCEPTION 'this funding request is % and can no longer be approved', r.status USING ERRCODE = '42501'; END IF;
  IF v_mode = 'sole_founder' THEN
    IF r.founder_approved_by IS NOT NULL THEN RAISE EXCEPTION 'the founder approval is already recorded' USING ERRCODE = '42501'; END IF;
    UPDATE public.operating_funding_requests SET founder_approved_by = v_approver, founder_approved_at = now(), status = 'approved' WHERE id = p_request_id RETURNING * INTO r;
  ELSIF p_slot = 'founder' THEN
    IF r.founder_approved_by IS NOT NULL THEN RAISE EXCEPTION 'the founder approval is already recorded' USING ERRCODE = '42501'; END IF;
    IF r.controller_approved_by IS NOT NULL AND r.controller_approved_by = v_approver THEN RAISE EXCEPTION 'the same person cannot give both approvals' USING ERRCODE = '42501'; END IF;
    UPDATE public.operating_funding_requests SET founder_approved_by = v_approver, founder_approved_at = now(), status = CASE WHEN controller_approved_by IS NOT NULL THEN 'approved' ELSE status END WHERE id = p_request_id RETURNING * INTO r;
  ELSE
    IF r.controller_approved_by IS NOT NULL THEN RAISE EXCEPTION 'the controller approval is already recorded' USING ERRCODE = '42501'; END IF;
    IF r.initiated_by = v_approver THEN RAISE EXCEPTION 'the person who proposed the funding cannot be the controller' USING ERRCODE = '42501'; END IF;
    IF r.founder_approved_by IS NOT NULL AND r.founder_approved_by = v_approver THEN RAISE EXCEPTION 'the same person cannot give both approvals' USING ERRCODE = '42501'; END IF;
    UPDATE public.operating_funding_requests SET controller_approved_by = v_approver, controller_approved_at = now(), status = CASE WHEN founder_approved_by IS NOT NULL THEN 'approved' ELSE status END WHERE id = p_request_id RETURNING * INTO r;
  END IF;
  PERFORM public.operating_funding_audit('operating_funding_approved', p_request_id, v_approver, 'succeeded', COALESCE(NULLIF(v_reason, ''), 'approved as ' || p_slot), jsonb_build_object('slot', p_slot, 'status', r.status, 'governance_mode', v_mode, 'proposer', r.initiated_by));
  RETURN r.status;
END $fn$;

CREATE OR REPLACE FUNCTION public.post_operating_funding(p_request_id uuid, p_reason text DEFAULT NULL) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $fn$
DECLARE v_actor uuid := public.operating_actor(); r public.operating_funding_requests; v_op uuid; v_tx uuid := gen_random_uuid(); v_n int; v_credit record; v_mode text := public.operating_governance_mode_locked(); v_reason text := btrim(COALESCE(p_reason, ''));
BEGIN
  IF v_mode = 'sole_founder' THEN
    IF NOT public.operating_is_sole_founder(v_actor) THEN RAISE EXCEPTION 'in sole-founder mode only the single authorised founder (the founder permission held by exactly one active account) may post funding' USING ERRCODE = '42501'; END IF;
  ELSIF NOT public.operating_funds_holds_key(v_actor, 'manage_operating_funds') THEN RAISE EXCEPTION 'the caller does not hold the explicit manage_operating_funds permission' USING ERRCODE = '42501'; END IF;
  SELECT * INTO r FROM public.operating_funding_requests WHERE id = p_request_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'no such funding request' USING ERRCODE = '02000'; END IF;
  IF r.status = 'posted' THEN RETURN jsonb_build_object('transactionId', r.posted_transaction_id, 'alreadyPosted', true); END IF;      -- a retry changes nothing
  IF r.governance_mode <> v_mode THEN RAISE EXCEPTION 'the governance mode changed after this request was proposed; it cannot be posted' USING ERRCODE = '42501'; END IF;
  IF v_mode = 'sole_founder' THEN
    -- one approval, by the sole founder, who must STILL be the sole founder now
    IF r.status <> 'approved' OR r.founder_approved_by IS NULL OR r.controller_approved_by IS NOT NULL THEN
      RAISE EXCEPTION 'funding can be posted only after the founder approval (status is %)', r.status USING ERRCODE = '42501';
    END IF;
    IF NOT public.operating_is_sole_founder(r.founder_approved_by) THEN RAISE EXCEPTION 'the approver is no longer the single authorised founder; the funding is not posted' USING ERRCODE = '42501'; END IF;
  ELSE
    IF r.status <> 'approved' OR r.founder_approved_by IS NULL OR r.controller_approved_by IS NULL OR r.founder_approved_by = r.controller_approved_by THEN
      RAISE EXCEPTION 'funding can be posted only after two different explicit approvals (status is %)', r.status USING ERRCODE = '42501';
    END IF;
    IF NOT public.operating_funds_holds_key(r.founder_approved_by, 'operating_funds_founder') OR NOT public.operating_funds_holds_key(r.controller_approved_by, 'operating_funds_controller') THEN
      RAISE EXCEPTION 'an approver no longer holds the explicit permission; the funding is not posted' USING ERRCODE = '42501';
    END IF;
  END IF;
  SELECT count(*), (array_agg(id))[1] INTO v_n, v_op FROM public.accounts WHERE account_type = 'chiuba_operating' AND account_status = 'active';
  IF v_n <> 1 THEN RAISE EXCEPTION 'exactly one active operating account is required (found %)', v_n; END IF;
  INSERT INTO public.transactions (id, reference, transaction_type, status, total_amount, currency, initiated_by, idempotency_key, metadata)
  VALUES (v_tx, 'FND-' || to_char(now(), 'YYYYMMDD') || '-' || substr(replace(r.id::text, '-', ''), 1, 8), 'operating_funding', 'success', r.amount, 'NGN', r.initiated_by, 'operating-funding-' || r.id::text,
          jsonb_build_object('kind', 'operating_funding', 'fundingRequestId', r.id, 'bankReference', r.bank_reference, 'reason', r.reason, 'governanceMode', r.governance_mode, 'founderApprovedBy', r.founder_approved_by, 'controllerApprovedBy', r.controller_approved_by, 'postedBy', v_actor));
  SELECT * INTO v_credit FROM public.process_ledger_credit(v_op, v_tx, r.amount, 'Company funding: ' || r.bank_reference, r.id, 'operating_funding', jsonb_build_object('fundingRequestId', r.id));
  UPDATE public.operating_funding_requests SET status = 'posted', posted_transaction_id = v_tx, posted_at = now() WHERE id = r.id;
  PERFORM public.operating_funding_audit('operating_funding_posted', r.id, v_actor, 'succeeded', COALESCE(NULLIF(v_reason, ''), 'posted to the operating account'), jsonb_build_object('transaction_id', v_tx, 'amount', r.amount, 'balance_before', v_credit.balance_before, 'balance_after', v_credit.balance_after, 'governance_mode', r.governance_mode, 'founder', r.founder_approved_by, 'controller', r.controller_approved_by));
  RETURN jsonb_build_object('transactionId', v_tx, 'amount', r.amount, 'balanceBefore', v_credit.balance_before, 'balanceAfter', v_credit.balance_after, 'alreadyPosted', false);
END $fn$;

CREATE OR REPLACE FUNCTION public.reject_operating_funding(p_request_id uuid, p_reason text) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $fn$
DECLARE v_actor uuid := public.operating_actor(); r public.operating_funding_requests;
BEGIN
  IF COALESCE(btrim(p_reason), '') = '' THEN RAISE EXCEPTION 'a reason is required to reject a funding request' USING ERRCODE = '22023'; END IF;
  IF NOT (public.operating_funds_holds_key(v_actor, 'operating_funds_founder') OR public.operating_funds_holds_key(v_actor, 'operating_funds_controller')) THEN RAISE EXCEPTION 'only an approver can reject a funding request' USING ERRCODE = '42501'; END IF;
  SELECT * INTO r FROM public.operating_funding_requests WHERE id = p_request_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'no such funding request' USING ERRCODE = '02000'; END IF;
  IF r.status NOT IN ('pending', 'approved') THEN RAISE EXCEPTION 'this funding request is % and cannot be rejected', r.status USING ERRCODE = '42501'; END IF;
  UPDATE public.operating_funding_requests SET status = 'rejected', rejected_by = v_actor, rejected_at = now(), rejection_reason = btrim(p_reason) WHERE id = p_request_id;
  PERFORM public.operating_funding_audit('operating_funding_rejected', p_request_id, v_actor, 'rejected', btrim(p_reason), jsonb_build_object('status', 'rejected'));
  RETURN 'rejected';
END $fn$;

CREATE OR REPLACE FUNCTION public.cancel_operating_funding(p_request_id uuid) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $fn$
DECLARE v_actor uuid := public.operating_actor(); r public.operating_funding_requests;
BEGIN
  SELECT * INTO r FROM public.operating_funding_requests WHERE id = p_request_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'no such funding request' USING ERRCODE = '02000'; END IF;
  IF r.initiated_by <> v_actor THEN RAISE EXCEPTION 'only the person who proposed the funding can cancel it' USING ERRCODE = '42501'; END IF;
  IF r.status NOT IN ('pending', 'approved') THEN RAISE EXCEPTION 'this funding request is % and cannot be cancelled', r.status USING ERRCODE = '42501'; END IF;
  UPDATE public.operating_funding_requests SET status = 'cancelled', cancelled_by = v_actor, cancelled_at = now() WHERE id = p_request_id;
  PERFORM public.operating_funding_audit('operating_funding_cancelled', p_request_id, v_actor, 'succeeded', 'cancelled by its proposer', jsonb_build_object('status', 'cancelled'));
  RETURN 'cancelled';
END $fn$;

-- the five actions are executable ONLY by a signed-in session ('authenticated'); the service role cannot call them, so it cannot name a person.
-- R-053 EXCEPTION (deliberate and explicit): migration 20261031120000 removed EXECUTE on every public function from anon and authenticated, so that customers can reach no function directly. These five are the ONLY
-- exception, because a person's own session is the only thing that can establish who is acting and a signed-in staff member's database role is 'authenticated'. A customer holding that role is refused INSIDE each
-- function (no explicit funding permission, no second factor). The exception list is pinned by tests/security/operating-funding-grants.isolated.test.ts (text of this file) and by the live drift guard
-- tests/security/operating-funding-identity.live.test.ts (the exact set of public functions executable by authenticated). Re-running the R-053 sweep would strip these grants and disable funding (fail closed): re-apply this
-- section after any R-053 re-run.
REVOKE ALL ON FUNCTION public.propose_operating_funding(bigint, text, text, text) FROM PUBLIC, anon, service_role;
REVOKE ALL ON FUNCTION public.approve_operating_funding(uuid, text, text) FROM PUBLIC, anon, service_role;
REVOKE ALL ON FUNCTION public.post_operating_funding(uuid, text) FROM PUBLIC, anon, service_role;
REVOKE ALL ON FUNCTION public.reject_operating_funding(uuid, text) FROM PUBLIC, anon, service_role;
REVOKE ALL ON FUNCTION public.cancel_operating_funding(uuid) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.propose_operating_funding(bigint, text, text, text), public.approve_operating_funding(uuid, text, text), public.post_operating_funding(uuid, text), public.reject_operating_funding(uuid, text), public.cancel_operating_funding(uuid) TO authenticated;

-- Funding authority cannot be INCREASED through the API. The guard fires only when a write would GIVE someone funding authority: (a) a role newly carrying a protected key, or (b) a person newly assigned, re-activated or
-- re-pointed into such a role. EFFECTIVE POLICY: such a grant can be made ONLY by a database administrator connected directly (session user not one of the API logins). Writes that only REDUCE authority are never blocked:
-- deactivating an approver, removing a key from a role, or editing a role without adding a protected key must always work through the API, so that access can be withdrawn quickly.
-- The branch below that lets a signed-in session holding the explicit founder key through is RESERVED and NOT REACHABLE today: a signed-in session runs as the role `authenticated`, which has no write privilege on admin_users
-- or admin_roles, and no function executable by `authenticated` writes them, so such a write is denied by privilege before this trigger runs. No founder-session grant route exists or has been proved; do not rely on one.
CREATE OR REPLACE FUNCTION public.guard_protected_funding_grants() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $fn$
DECLARE v_new jsonb; v_old jsonb; v_grants boolean := false; v_actor uuid;
BEGIN
  -- every API request reaches the database as session user authenticator (PostgREST then switches role); a database administrator connects as itself
  IF session_user NOT IN ('authenticator', 'anon', 'authenticated', 'service_role') THEN RETURN NEW; END IF;
  IF TG_TABLE_NAME = 'admin_roles' THEN
    v_new := COALESCE(to_jsonb(NEW.permissions), '{}'::jsonb);
    v_old := CASE WHEN TG_OP = 'UPDATE' THEN COALESCE(to_jsonb(OLD.permissions), '{}'::jsonb) ELSE '{}'::jsonb END;
    v_grants := (COALESCE(v_new ->> 'operating_funds_founder', '') = 'true'    AND COALESCE(v_old ->> 'operating_funds_founder', '') <> 'true')
             OR (COALESCE(v_new ->> 'operating_funds_controller', '') = 'true' AND COALESCE(v_old ->> 'operating_funds_controller', '') <> 'true');
  ELSE   -- admin_users: an active assignment into a role that carries a protected key
    SELECT r.permissions INTO v_new FROM public.admin_roles r WHERE r.id = NEW.role_id;
    IF COALESCE(v_new ->> 'operating_funds_founder', '') = 'true' OR COALESCE(v_new ->> 'operating_funds_controller', '') = 'true' THEN
      v_grants := COALESCE(NEW.is_active, false) AND (
           TG_OP = 'INSERT'
        OR NEW.role_id IS DISTINCT FROM OLD.role_id                      -- moved into the role
        OR NEW.user_id IS DISTINCT FROM OLD.user_id                      -- the assignment re-pointed at another account
        OR NOT COALESCE(OLD.is_active, false));                          -- re-activated
    END IF;
  END IF;
  IF NOT v_grants THEN RETURN NEW; END IF;
  BEGIN v_actor := public.operating_actor(); EXCEPTION WHEN OTHERS THEN v_actor := NULL; END;
  IF v_actor IS NOT NULL AND public.operating_funds_holds_key(v_actor, 'operating_funds_founder') THEN RETURN NEW; END IF;   -- RESERVED, unreachable today (see the comment above the function)
  RAISE EXCEPTION 'operating-funds approval permissions can only be granted by a database administrator; they cannot be granted through the API' USING ERRCODE = '42501';
END $fn$;
REVOKE ALL ON FUNCTION public.guard_protected_funding_grants() FROM PUBLIC, anon, authenticated, service_role;
DROP TRIGGER IF EXISTS trg_guard_funding_grants_roles ON public.admin_roles;
CREATE TRIGGER trg_guard_funding_grants_roles BEFORE INSERT OR UPDATE ON public.admin_roles FOR EACH ROW EXECUTE FUNCTION public.guard_protected_funding_grants();
DROP TRIGGER IF EXISTS trg_guard_funding_grants_users ON public.admin_users;
CREATE TRIGGER trg_guard_funding_grants_users BEFORE INSERT OR UPDATE ON public.admin_users FOR EACH ROW EXECUTE FUNCTION public.guard_protected_funding_grants();

-- read-only listing for the admin route (the table itself is closed to every API role)
CREATE OR REPLACE FUNCTION public.list_operating_funding_requests(p_limit int DEFAULT 100) RETURNS SETOF public.operating_funding_requests LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $fn$
  SELECT * FROM public.operating_funding_requests ORDER BY created_at DESC LIMIT LEAST(GREATEST(COALESCE(p_limit, 100), 1), 200);
$fn$;
REVOKE ALL ON FUNCTION public.list_operating_funding_requests(int) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.list_operating_funding_requests(int) TO service_role;

COMMIT;
