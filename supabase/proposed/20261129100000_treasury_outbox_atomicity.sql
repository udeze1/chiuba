-- PROPOSED (2026-11-27), OW-90 stage 4: treasury outbox ATOMICITY, claim/lease safety, mirror semantics and terminal states. NOT applied to Chiuba-dev or production until its own preflight; applied to disposable databases for verification. Rollback: 20261127100000_treasury_outbox_atomicity.down.sql.
-- REQUIRES 20261119100000_treasury_event_durability (the outbox, apply_treasury_event, treasury_event_gaps). It raises if that migration is missing.
-- WHAT THIS ADDS (additive; no existing financial row is rewritten; no existing writer or migration is edited):
--   1. ATOMIC INTENT: an AFTER INSERT/UPDATE-OF-status trigger on public.transactions writes the treasury intent in the SAME transaction as the guarded transition to success, for withdrawal, airtime, data, bill (float debit)
--      and deposit, suspense_credit (float credit). A committed success therefore implies a durable intent; a rolled-back or killed transaction leaves neither. The trigger is fail-closed: if the intent cannot be written the transition
--      rolls back and the payment stays pending and visible (money is never lost).
--   2. WORKER PROTOCOL on the outbox: claim with a lease and a fencing token (FOR UPDATE SKIP LOCKED), complete/block/fail only with the current token, a bounded classified retry, an audited reset of a failed intent, and a transition guard
--      (done is final, failed leaves only through the reset, no deletes, payload columns immutable). The API role loses its direct UPDATE on the outbox: state changes go through the functions.
--   3. MIRROR SEMANTICS: a new 'blocked' state with failure class insufficient_liquidity (event and counter stay applied once; the intent stays open and visible; it is NOT a technical failure and no liquidity is manufactured).
--   4. UNIQUENESS: a partial unique index on liquidity_events (event_type, reference_id) from the moment of application (historical duplicates are not touched), named like the OW-70 'file 8' index so file 8 later skips it.
--   5. VISIBILITY WITHOUT A SCHEDULER: treasury_outbox_health() and treasury_outbox_stuck(); treasury_event_gaps() now also knows suspense_credit (OW-97 partial).
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $c$ BEGIN
  IF to_regclass('public.treasury_event_outbox') IS NULL OR to_regproc('public.apply_treasury_event') IS NULL OR to_regproc('public.treasury_event_gaps') IS NULL THEN
    RAISE EXCEPTION 'migration 20261119100000 (treasury event durability) must be installed first' USING ERRCODE = 'CG060';
  END IF;
END $c$;

-- 1. outbox columns and constraints ----------------------------------------------------------------------------------------------------------------------------------------
ALTER TABLE public.treasury_event_outbox
  ADD COLUMN IF NOT EXISTS source text NOT NULL DEFAULT 'application',
  ADD COLUMN IF NOT EXISTS claimed_by text,
  ADD COLUMN IF NOT EXISTS claim_token uuid,
  ADD COLUMN IF NOT EXISTS claimed_until timestamptz,
  ADD COLUMN IF NOT EXISTS failure_class text,
  ADD COLUMN IF NOT EXISTS mirror_state text NOT NULL DEFAULT 'pending',
  ADD COLUMN IF NOT EXISTS next_attempt_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS blocked_since timestamptz,
  ADD COLUMN IF NOT EXISTS reset_count integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS last_reset_by uuid,
  ADD COLUMN IF NOT EXISTS last_reset_reason text;
UPDATE public.treasury_event_outbox SET mirror_state = 'posted' WHERE status = 'done' AND mirror_state = 'pending';   -- intents completed by the earlier code had their mirror step finished before the done mark
ALTER TABLE public.treasury_event_outbox DROP CONSTRAINT IF EXISTS treasury_event_outbox_status_check;
ALTER TABLE public.treasury_event_outbox ADD CONSTRAINT treasury_event_outbox_status_check CHECK (status IN ('pending', 'claimed', 'blocked', 'done', 'failed'));
ALTER TABLE public.treasury_event_outbox DROP CONSTRAINT IF EXISTS treasury_event_outbox_source_check;
ALTER TABLE public.treasury_event_outbox ADD CONSTRAINT treasury_event_outbox_source_check CHECK (source IN ('application', 'trigger'));
ALTER TABLE public.treasury_event_outbox DROP CONSTRAINT IF EXISTS treasury_event_outbox_failure_class_check;
ALTER TABLE public.treasury_event_outbox ADD CONSTRAINT treasury_event_outbox_failure_class_check CHECK (failure_class IS NULL OR failure_class IN ('transient', 'insufficient_liquidity', 'permanent'));
ALTER TABLE public.treasury_event_outbox DROP CONSTRAINT IF EXISTS treasury_event_outbox_mirror_state_check;
ALTER TABLE public.treasury_event_outbox ADD CONSTRAINT treasury_event_outbox_mirror_state_check CHECK (mirror_state IN ('pending', 'posted', 'not_applicable', 'blocked_insufficient_liquidity', 'failed'));
CREATE INDEX IF NOT EXISTS treasury_event_outbox_claimable ON public.treasury_event_outbox (next_attempt_at, created_at) WHERE status IN ('pending', 'blocked', 'claimed');

CREATE TABLE IF NOT EXISTS public.treasury_outbox_resets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  outbox_id uuid NOT NULL REFERENCES public.treasury_event_outbox(id),
  actor uuid NOT NULL,
  reason text NOT NULL CHECK (length(btrim(reason)) >= 10),
  previous_failure_class text,
  previous_error text,
  reset_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.treasury_outbox_resets ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.treasury_outbox_resets FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.treasury_outbox_resets TO service_role;
DROP POLICY IF EXISTS backend_service_role ON public.treasury_outbox_resets;
CREATE POLICY backend_service_role ON public.treasury_outbox_resets TO service_role USING (true) WITH CHECK (false);

-- 2. uniqueness on the events (cut-off = the moment of application; same name as the OW-70 file 8 index) --------------------------------------------------------------------
DO $idx$ DECLARE v_cut text := to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"');
BEGIN
  EXECUTE format('CREATE UNIQUE INDEX IF NOT EXISTS liquidity_events_once_per_reference ON public.liquidity_events (event_type, reference_id) WHERE reference_id IS NOT NULL AND created_at >= %L::timestamptz', v_cut);
END $idx$;

-- 3. the transition guard ------------------------------------------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.guard_treasury_outbox_transitions() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $f$
BEGIN
  IF TG_OP = 'TRUNCATE' THEN RAISE EXCEPTION 'treasury outbox rows are never deleted' USING ERRCODE = 'CG061'; END IF;
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'treasury outbox rows are never deleted' USING ERRCODE = 'CG061'; END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'pending' OR NEW.claim_token IS NOT NULL OR NEW.claimed_by IS NOT NULL OR NEW.mirror_state <> 'pending' OR NEW.attempts <> 0 OR NEW.event_id IS NOT NULL THEN
      RAISE EXCEPTION 'a treasury intent is created pending, unclaimed and unprocessed' USING ERRCODE = 'CG062';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.event_type <> OLD.event_type OR NEW.amount <> OLD.amount OR NEW.reference_id IS DISTINCT FROM OLD.reference_id OR NEW.reference_type <> OLD.reference_type
     OR NEW.reverses_event_id IS DISTINCT FROM OLD.reverses_event_id OR NEW.created_at <> OLD.created_at OR NEW.source <> OLD.source THEN
    RAISE EXCEPTION 'the payload of a treasury intent is immutable' USING ERRCODE = 'CG062';
  END IF;
  IF OLD.status = 'done' THEN
    IF NEW IS NOT DISTINCT FROM OLD THEN RETURN NEW; END IF;
    RAISE EXCEPTION 'a done treasury intent is final' USING ERRCODE = 'CG063';
  END IF;
  IF OLD.status = 'failed' AND NEW.status <> 'failed' THEN
    IF NEW.status <> 'pending' OR coalesce(current_setting('chiuba.outbox_reset', true), '') <> 'on' THEN
      RAISE EXCEPTION 'a failed treasury intent leaves that state only through reset_failed_treasury_intent' USING ERRCODE = 'CG064';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status AND NOT (
       (OLD.status = 'pending' AND NEW.status = 'claimed') OR (OLD.status = 'blocked' AND NEW.status = 'claimed')
    OR (OLD.status = 'claimed' AND NEW.status IN ('claimed', 'pending', 'blocked', 'done', 'failed'))) THEN
    RAISE EXCEPTION 'illegal treasury intent transition % -> %', OLD.status, NEW.status USING ERRCODE = 'CG064';
  END IF;
  IF NEW.status = 'done' AND NEW.mirror_state NOT IN ('posted', 'not_applicable') THEN RAISE EXCEPTION 'a treasury intent is done only after its mirror step is posted or not applicable' USING ERRCODE = 'CG064'; END IF;
  IF NEW.status = 'claimed' AND (NEW.claim_token IS NULL OR NEW.claimed_until IS NULL) THEN RAISE EXCEPTION 'a claimed treasury intent carries its token and lease' USING ERRCODE = 'CG064'; END IF;
  IF NEW.status = 'blocked' AND NEW.failure_class IS NULL THEN RAISE EXCEPTION 'a blocked treasury intent names its failure class' USING ERRCODE = 'CG064'; END IF;
  RETURN NEW;
END $f$;
REVOKE ALL ON FUNCTION public.guard_treasury_outbox_transitions() FROM PUBLIC, anon, authenticated, service_role;
DROP TRIGGER IF EXISTS trg_treasury_outbox_guard ON public.treasury_event_outbox;
CREATE TRIGGER trg_treasury_outbox_guard BEFORE INSERT OR UPDATE OR DELETE ON public.treasury_event_outbox FOR EACH ROW EXECUTE FUNCTION public.guard_treasury_outbox_transitions();
DROP TRIGGER IF EXISTS trg_treasury_outbox_no_truncate ON public.treasury_event_outbox;
CREATE TRIGGER trg_treasury_outbox_no_truncate BEFORE TRUNCATE ON public.treasury_event_outbox FOR EACH STATEMENT EXECUTE FUNCTION public.guard_treasury_outbox_transitions();

-- the API role may read and create intents (the application fast path) but no longer updates them directly
REVOKE UPDATE ON public.treasury_event_outbox FROM service_role;
REVOKE UPDATE (status, attempts, last_error, event_id, processed_at) ON public.treasury_event_outbox FROM service_role;

-- 4. the atomic enqueue trigger -----------------------------------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.treasury_enqueue_intent() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $f$
DECLARE v_event text;
BEGIN
  IF NEW.status::text <> 'success' THEN RETURN NULL; END IF;
  IF TG_OP = 'UPDATE' AND OLD.status::text = 'success' THEN RETURN NULL; END IF;
  v_event := CASE NEW.transaction_type::text
    WHEN 'withdrawal' THEN 'withdrawal_processed' WHEN 'airtime' THEN 'utility_payment_processed' WHEN 'data' THEN 'utility_payment_processed' WHEN 'bill' THEN 'utility_payment_processed'
    WHEN 'deposit' THEN 'deposit_received' WHEN 'suspense_credit' THEN 'deposit_received' ELSE NULL END;
  IF v_event IS NULL THEN RETURN NULL; END IF;
  IF NEW.total_amount IS NULL OR NEW.total_amount <= 0 OR NEW.total_amount <> trunc(NEW.total_amount) THEN RETURN NULL; END IF;   -- an amount the outbox cannot represent never blocks the payment; the gap function reports it
  INSERT INTO public.treasury_event_outbox (event_type, amount, reference_id, reference_type, source)
  VALUES (v_event, NEW.total_amount::bigint, NEW.id, 'transaction', 'trigger')
  ON CONFLICT (event_type, reference_id) WHERE reference_id IS NOT NULL DO NOTHING;
  RETURN NULL;
END $f$;
REVOKE ALL ON FUNCTION public.treasury_enqueue_intent() FROM PUBLIC, anon, authenticated, service_role;
DROP TRIGGER IF EXISTS trg_treasury_enqueue_intent ON public.transactions;
CREATE TRIGGER trg_treasury_enqueue_intent AFTER INSERT OR UPDATE OF status ON public.transactions FOR EACH ROW EXECUTE FUNCTION public.treasury_enqueue_intent();

-- 5. the worker protocol ------------------------------------------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.claim_treasury_intents(p_worker text, p_limit integer DEFAULT 20, p_lease_seconds integer DEFAULT 120, p_min_age_seconds integer DEFAULT 0)
RETURNS TABLE (id uuid, event_type text, amount bigint, reference_id uuid, reference_type text, reverses_event_id uuid, attempts integer, claim_token uuid, mirror_state text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $f$
BEGIN
  IF p_worker IS NULL OR btrim(p_worker) = '' THEN RAISE EXCEPTION 'a worker name is required' USING ERRCODE = '22023'; END IF;
  -- a claim whose lease has expired NINE times is a poison intent: it is failed visibly instead of crashing workers forever
  UPDATE public.treasury_event_outbox o SET status = 'failed', failure_class = 'transient', last_error = 'the claim lease expired repeatedly (worker died or timed out 10 times)', claimed_by = NULL, claim_token = NULL, claimed_until = NULL, attempts = o.attempts + 1
   WHERE o.status = 'claimed' AND o.claimed_until < now() AND o.attempts >= 9;
  RETURN QUERY
  WITH picked AS (
    SELECT o.id AS pid FROM public.treasury_event_outbox o
     WHERE (o.status = 'pending' AND o.next_attempt_at <= now() AND o.created_at <= now() - make_interval(secs => greatest(p_min_age_seconds, 0)))
        OR (o.status = 'blocked' AND o.next_attempt_at <= now())
        OR (o.status = 'claimed' AND o.claimed_until < now())
     ORDER BY o.created_at LIMIT greatest(p_limit, 0) FOR UPDATE SKIP LOCKED)
  UPDATE public.treasury_event_outbox t
     SET status = 'claimed', claimed_by = p_worker, claim_token = gen_random_uuid(), claimed_until = now() + make_interval(secs => greatest(p_lease_seconds, 1)),
         attempts = CASE WHEN t.status = 'claimed' THEN t.attempts + 1 ELSE t.attempts END
    FROM picked WHERE t.id = picked.pid
  RETURNING t.id, t.event_type, t.amount, t.reference_id, t.reference_type, t.reverses_event_id, t.attempts, t.claim_token, t.mirror_state;
END $f$;

CREATE OR REPLACE FUNCTION public.claim_treasury_intent(p_event_type text, p_reference_id uuid, p_worker text, p_lease_seconds integer DEFAULT 120)
RETURNS TABLE (id uuid, event_type text, amount bigint, reference_id uuid, reference_type text, reverses_event_id uuid, attempts integer, claim_token uuid, mirror_state text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $f$
BEGIN
  IF p_worker IS NULL OR btrim(p_worker) = '' THEN RAISE EXCEPTION 'a worker name is required' USING ERRCODE = '22023'; END IF;
  RETURN QUERY
  WITH picked AS (
    SELECT o.id AS pid FROM public.treasury_event_outbox o
     WHERE o.event_type = p_event_type AND o.reference_id = p_reference_id
       AND ((o.status = 'pending' AND o.next_attempt_at <= now()) OR (o.status = 'blocked' AND o.next_attempt_at <= now()) OR (o.status = 'claimed' AND o.claimed_until < now()))
     FOR UPDATE SKIP LOCKED)
  UPDATE public.treasury_event_outbox t
     SET status = 'claimed', claimed_by = p_worker, claim_token = gen_random_uuid(), claimed_until = now() + make_interval(secs => greatest(p_lease_seconds, 1)),
         attempts = CASE WHEN t.status = 'claimed' THEN t.attempts + 1 ELSE t.attempts END
    FROM picked WHERE t.id = picked.pid
  RETURNING t.id, t.event_type, t.amount, t.reference_id, t.reference_type, t.reverses_event_id, t.attempts, t.claim_token, t.mirror_state;
END $f$;

CREATE OR REPLACE FUNCTION public.complete_treasury_intent(p_id uuid, p_token uuid, p_event_id uuid, p_mirror_state text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $f$
DECLARE n integer;
BEGIN
  IF p_mirror_state NOT IN ('posted', 'not_applicable') THEN RAISE EXCEPTION 'an intent is completed only with a posted or not-applicable mirror step' USING ERRCODE = 'CG064'; END IF;
  UPDATE public.treasury_event_outbox SET status = 'done', event_id = coalesce(p_event_id, event_id), mirror_state = p_mirror_state, processed_at = now(), claimed_by = NULL, claim_token = NULL, claimed_until = NULL, failure_class = NULL, last_error = NULL
   WHERE id = p_id AND status = 'claimed' AND claim_token = p_token;
  GET DIAGNOSTICS n = ROW_COUNT; RETURN n = 1;
END $f$;

CREATE OR REPLACE FUNCTION public.block_treasury_intent(p_id uuid, p_token uuid, p_class text, p_error text, p_retry_after_seconds integer DEFAULT 300, p_event_id uuid DEFAULT NULL) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $f$
DECLARE n integer;
BEGIN
  IF p_class <> 'insufficient_liquidity' THEN RAISE EXCEPTION 'only insufficient_liquidity blocks an intent' USING ERRCODE = 'CG064'; END IF;
  UPDATE public.treasury_event_outbox SET status = 'blocked', failure_class = p_class, mirror_state = 'blocked_insufficient_liquidity', last_error = left(p_error, 500), event_id = coalesce(p_event_id, event_id),
         next_attempt_at = now() + make_interval(secs => greatest(p_retry_after_seconds, 1)), blocked_since = coalesce(blocked_since, now()), claimed_by = NULL, claim_token = NULL, claimed_until = NULL
   WHERE id = p_id AND status = 'claimed' AND claim_token = p_token;
  GET DIAGNOSTICS n = ROW_COUNT; RETURN n = 1;
END $f$;

CREATE OR REPLACE FUNCTION public.fail_treasury_intent(p_id uuid, p_token uuid, p_class text, p_error text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $f$
DECLARE r public.treasury_event_outbox%ROWTYPE; v_attempts integer; v_status text;
BEGIN
  IF p_class NOT IN ('transient', 'permanent') THEN RAISE EXCEPTION 'failure class must be transient or permanent' USING ERRCODE = 'CG064'; END IF;
  SELECT * INTO r FROM public.treasury_event_outbox WHERE id = p_id AND status = 'claimed' AND claim_token = p_token FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  v_attempts := r.attempts + 1;
  v_status := CASE WHEN p_class = 'permanent' OR v_attempts >= 10 THEN 'failed' ELSE 'pending' END;
  UPDATE public.treasury_event_outbox SET status = v_status, attempts = v_attempts, failure_class = p_class, last_error = left(p_error, 500),
         next_attempt_at = CASE WHEN v_status = 'pending' THEN now() + make_interval(secs => least(30 * power(2, r.attempts)::int, 900)) ELSE next_attempt_at END,
         claimed_by = NULL, claim_token = NULL, claimed_until = NULL
   WHERE id = p_id;
  RETURN v_status;
END $f$;

CREATE OR REPLACE FUNCTION public.reset_failed_treasury_intent(p_id uuid, p_actor uuid, p_reason text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $f$
DECLARE r public.treasury_event_outbox%ROWTYPE;
BEGIN
  IF p_actor IS NULL THEN RAISE EXCEPTION 'a reset names its actor' USING ERRCODE = 'CG065'; END IF;
  IF p_reason IS NULL OR length(btrim(p_reason)) < 10 THEN RAISE EXCEPTION 'a reset needs a reason of at least 10 characters' USING ERRCODE = 'CG065'; END IF;
  SELECT * INTO r FROM public.treasury_event_outbox WHERE id = p_id AND status = 'failed' FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  INSERT INTO public.treasury_outbox_resets (outbox_id, actor, reason, previous_failure_class, previous_error) VALUES (r.id, p_actor, btrim(p_reason), r.failure_class, r.last_error);
  PERFORM set_config('chiuba.outbox_reset', 'on', true);
  UPDATE public.treasury_event_outbox SET status = 'pending', attempts = 0, failure_class = NULL, next_attempt_at = now(), reset_count = r.reset_count + 1, last_reset_by = p_actor, last_reset_reason = btrim(p_reason) WHERE id = p_id;
  PERFORM set_config('chiuba.outbox_reset', 'off', true);
  RETURN true;
END $f$;

-- 6. visibility without a scheduler ------------------------------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.treasury_outbox_health() RETURNS TABLE (status text, mirror_state text, failure_class text, n bigint, oldest_open timestamptz, expired_claims bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $f$
  SELECT o.status, o.mirror_state, o.failure_class, count(*), min(o.created_at) FILTER (WHERE o.status <> 'done'), count(*) FILTER (WHERE o.status = 'claimed' AND o.claimed_until < now())
  FROM public.treasury_event_outbox o GROUP BY 1, 2, 3 ORDER BY 1, 2, 3
$f$;

CREATE OR REPLACE FUNCTION public.treasury_outbox_stuck(p_older_than interval DEFAULT interval '10 minutes')
RETURNS TABLE (id uuid, event_type text, reference_id uuid, amount bigint, status text, reason text, age interval, attempts integer, failure_class text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $f$
  SELECT o.id, o.event_type, o.reference_id, o.amount, o.status,
         CASE WHEN o.status = 'claimed' AND o.claimed_until < now() THEN 'claim expired (worker died or timed out)'
              WHEN o.status = 'claimed' THEN 'claimed (in progress)'
              WHEN o.status = 'blocked' THEN 'blocked: ' || coalesce(o.failure_class, 'unknown')
              WHEN o.status = 'failed' THEN 'failed: ' || coalesce(o.failure_class, 'unknown') || ' (needs a person)'
              ELSE 'pending and not yet processed' END,
         now() - o.created_at, o.attempts, o.failure_class
  FROM public.treasury_event_outbox o
  WHERE o.status <> 'done' AND (now() - o.created_at) >= p_older_than AND NOT (o.status = 'claimed' AND o.claimed_until >= now())
  ORDER BY o.created_at
$f$;

-- 7. the gap detector now also knows suspense_credit (OW-97 partial; same body otherwise) ------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.treasury_event_gaps(p_since timestamptz DEFAULT now() - interval '30 days')
RETURNS TABLE (transaction_id uuid, transaction_type text, expected_event_type text, amount bigint, created_at timestamptz) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $f$
  SELECT t.id, t.transaction_type, m.ev, t.total_amount, t.created_at
  FROM public.transactions t
  JOIN (VALUES ('withdrawal', 'withdrawal_processed'), ('airtime', 'utility_payment_processed'), ('data', 'utility_payment_processed'), ('bill', 'utility_payment_processed'), ('deposit', 'deposit_received'), ('suspense_credit', 'deposit_received')) AS m(tt, ev) ON m.tt = t.transaction_type::text
  WHERE t.status::text = 'success' AND t.created_at >= p_since AND EXISTS (SELECT 1 FROM public.ledger_entries l WHERE l.transaction_id = t.id)
    AND NOT EXISTS (SELECT 1 FROM public.liquidity_events e WHERE e.event_type = m.ev AND e.reference_id = t.id)
    AND NOT EXISTS (SELECT 1 FROM public.treasury_event_outbox o WHERE o.event_type = m.ev AND o.reference_id = t.id AND o.status <> 'failed')
$f$;

DO $g$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'claim_treasury_intents(text, integer, integer, integer)', 'claim_treasury_intent(text, uuid, text, integer)', 'complete_treasury_intent(uuid, uuid, uuid, text)',
    'block_treasury_intent(uuid, uuid, text, text, integer, uuid)', 'fail_treasury_intent(uuid, uuid, text, text)', 'reset_failed_treasury_intent(uuid, uuid, text)',
    'treasury_outbox_health()', 'treasury_outbox_stuck(interval)', 'treasury_event_gaps(timestamptz)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon, authenticated', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO service_role', f);
  END LOOP;
END $g$;
COMMIT;
