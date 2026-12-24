-- PROPOSED (2026-11-18, Day 4), OW-70 phase 1: NOT applied to Chiuba-dev or production; applied only to LOCAL DISPOSABLE databases. Rollback: 20261118110000_treasury_event_model.down.sql. Additive and COMPATIBLE with today's backend (which keeps writing events and updating the counter).
-- WHY: liquidity_events (verified 2026-11-18) has no constraint at all: any text is an event type, any bigint an amount (negative, zero), nothing is unique, there is no effective time (only the recorded time), no currency, no provider reference, no reversal link and no
-- authorisation. Settlement and reserve event types have no writer; provider charges have no type. A derived float is only as sound as its events, so this makes the events a sound, append-only, idempotent, evidenced record.
-- WHAT IT ADDS (existing rows are never rewritten; new constraints are NOT VALID, so legacy rows are untouched and only new rows are checked):
--   columns: currency, provider, provider_reference, effective_at (when the cash moved; NULL on legacy rows means "same as created_at"), reverses_event_id, authorised_by, evidence_reference, idempotency_key
--   types: provider_charge (debit), provider_charge_reversal (credit), opening_balance (credit, once per account, evidenced), manual_adjustment_credit / manual_adjustment_debit (evidenced; the ONLY sanctioned correction, never an overwrite)
--   idempotency: unique idempotency_key; unique (event_type, reference_id) and (provider, provider_reference, event_type) for rows recorded after the migration (cut-off = the moment of application, so legacy duplicates are not touched); one reversal per event
--   append-only: no UPDATE or DELETE of an event, for anyone including the owner (CG031): a reversal is a NEW event that points at the original (full amount only, same account, matching type)
--   public.treasury_float_derived(account_type, as_of, basis): the reported position as a pure function of the events (effective or recorded time)
--   public.record_treasury_event(...): the single, validated, idempotent write path for the new types (SECURITY DEFINER, EXECUTE service_role only)
-- NOT in phase 1: the trigger that maintains treasury_accounts.balance from events (phase 2, 20261118110500, must land WITH the backend change that stops applyTreasuryDelta, or the counter would be applied twice).
-- The 15,500 historical difference is NOT adjusted by anything here: the stored counter is not touched and F08 keeps reporting it.
BEGIN;
SET LOCAL lock_timeout = '5s';
ALTER TABLE public.liquidity_events
  ADD COLUMN IF NOT EXISTS currency text NOT NULL DEFAULT 'NGN', ADD COLUMN IF NOT EXISTS provider text, ADD COLUMN IF NOT EXISTS provider_reference text, ADD COLUMN IF NOT EXISTS effective_at timestamptz,
  ADD COLUMN IF NOT EXISTS reverses_event_id uuid REFERENCES public.liquidity_events(id), ADD COLUMN IF NOT EXISTS authorised_by uuid, ADD COLUMN IF NOT EXISTS evidence_reference text, ADD COLUMN IF NOT EXISTS idempotency_key text;
DO $c$ BEGIN ALTER TABLE public.liquidity_events ADD CONSTRAINT liquidity_events_amount_positive CHECK (amount > 0) NOT VALID; EXCEPTION WHEN duplicate_object THEN NULL; END $c$;
DO $c$ BEGIN ALTER TABLE public.liquidity_events ADD CONSTRAINT liquidity_events_currency_ngn CHECK (currency = 'NGN') NOT VALID; EXCEPTION WHEN duplicate_object THEN NULL; END $c$;
DO $c$ BEGIN ALTER TABLE public.liquidity_events ADD CONSTRAINT liquidity_events_known_type CHECK (event_type IN ('deposit_received','withdrawal_processed','utility_payment_processed','payout_disbursed','reversal_credit','reserve_funded','reserve_released','settlement_received','settlement_sent',
  'reconciliation_adjust','provider_charge','provider_charge_reversal','opening_balance','manual_adjustment_credit','manual_adjustment_debit')) NOT VALID; EXCEPTION WHEN duplicate_object THEN NULL; END $c$;
DO $c$ BEGIN ALTER TABLE public.liquidity_events ADD CONSTRAINT liquidity_events_evidenced_types CHECK (event_type NOT IN ('opening_balance','manual_adjustment_credit','manual_adjustment_debit','provider_charge','provider_charge_reversal')
  OR (authorised_by IS NOT NULL AND evidence_reference IS NOT NULL AND length(btrim(evidence_reference)) >= 3 AND (event_type NOT IN ('provider_charge','provider_charge_reversal') OR provider_reference IS NOT NULL))) NOT VALID; EXCEPTION WHEN duplicate_object THEN NULL; END $c$;
CREATE UNIQUE INDEX IF NOT EXISTS liquidity_events_idempotency_key_uniq ON public.liquidity_events (idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS liquidity_events_one_opening_per_account ON public.liquidity_events (treasury_account_id) WHERE event_type = 'opening_balance';
CREATE UNIQUE INDEX IF NOT EXISTS liquidity_events_one_reversal ON public.liquidity_events (reverses_event_id) WHERE reverses_event_id IS NOT NULL;
DO $idx$ DECLARE v_cut text := to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"');
BEGIN
  EXECUTE format('CREATE UNIQUE INDEX IF NOT EXISTS liquidity_events_once_per_reference ON public.liquidity_events (event_type, reference_id) WHERE reference_id IS NOT NULL AND created_at >= %L::timestamptz', v_cut);
  EXECUTE format('CREATE UNIQUE INDEX IF NOT EXISTS liquidity_events_once_per_provider_reference ON public.liquidity_events (provider, provider_reference, event_type) WHERE provider_reference IS NOT NULL AND created_at >= %L::timestamptz', v_cut);
END $idx$;

CREATE OR REPLACE FUNCTION public.liquidity_event_sign(p_type text) RETURNS integer LANGUAGE sql IMMUTABLE AS $f$
  SELECT CASE WHEN p_type IN ('deposit_received','reversal_credit','reserve_funded','settlement_received','provider_charge_reversal','opening_balance','manual_adjustment_credit') THEN 1
              WHEN p_type IN ('withdrawal_processed','utility_payment_processed','reserve_released','settlement_sent','provider_charge','manual_adjustment_debit') THEN -1 ELSE 0 END $f$;

CREATE OR REPLACE FUNCTION public.guard_liquidity_event_rows() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $fn$
DECLARE o record;
BEGIN
  IF TG_OP IN ('UPDATE', 'DELETE') THEN RAISE EXCEPTION 'liquidity events are append-only: a correction is a new event that points at the original (CG031)' USING ERRCODE = 'CG031'; END IF;
  IF NEW.reverses_event_id IS NOT NULL THEN
    SELECT * INTO o FROM public.liquidity_events WHERE id = NEW.reverses_event_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'the event being reversed does not exist' USING ERRCODE = 'CG031'; END IF;
    IF o.treasury_account_id <> NEW.treasury_account_id OR o.amount <> NEW.amount THEN RAISE EXCEPTION 'a reversal must be on the same account and for the full amount of the original event' USING ERRCODE = 'CG031'; END IF;
    IF NOT ((o.event_type IN ('withdrawal_processed','utility_payment_processed') AND NEW.event_type = 'reversal_credit') OR (o.event_type = 'provider_charge' AND NEW.event_type = 'provider_charge_reversal')) THEN
      RAISE EXCEPTION 'event type % cannot reverse an event of type %', NEW.event_type, o.event_type USING ERRCODE = 'CG031'; END IF;
  ELSIF NEW.event_type IN ('provider_charge_reversal') THEN RAISE EXCEPTION 'a provider charge reversal must name the charge it reverses' USING ERRCODE = 'CG031';
  END IF;
  IF NEW.event_type = 'opening_balance' THEN
    IF NEW.effective_at IS NULL OR NEW.effective_at > now() THEN RAISE EXCEPTION 'an opening balance needs an effective time that is not in the future' USING ERRCODE = 'CG031'; END IF;
    IF EXISTS (SELECT 1 FROM public.liquidity_events e WHERE e.treasury_account_id = NEW.treasury_account_id AND coalesce(e.effective_at, e.created_at) <= NEW.effective_at) THEN
      RAISE EXCEPTION 'an opening balance must be effective BEFORE every existing event of the account' USING ERRCODE = 'CG031'; END IF;
  END IF;
  RETURN NEW;
END $fn$;
REVOKE ALL ON FUNCTION public.guard_liquidity_event_rows() FROM PUBLIC, anon, authenticated, service_role;
DROP TRIGGER IF EXISTS trg_liquidity_events_guard_ins ON public.liquidity_events;
CREATE TRIGGER trg_liquidity_events_guard_ins BEFORE INSERT ON public.liquidity_events FOR EACH ROW EXECUTE FUNCTION public.guard_liquidity_event_rows();
DROP TRIGGER IF EXISTS trg_liquidity_events_append_only ON public.liquidity_events;
CREATE TRIGGER trg_liquidity_events_append_only BEFORE UPDATE OR DELETE ON public.liquidity_events FOR EACH ROW EXECUTE FUNCTION public.guard_liquidity_event_rows();

CREATE OR REPLACE FUNCTION public.treasury_float_derived(p_account_type text DEFAULT 'float', p_asof timestamptz DEFAULT now(), p_basis text DEFAULT 'effective') RETURNS numeric LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $f$
  SELECT coalesce(sum(public.liquidity_event_sign(e.event_type) * e.amount), 0) FROM public.liquidity_events e JOIN public.treasury_accounts a ON a.id = e.treasury_account_id
  WHERE a.account_type = p_account_type AND CASE WHEN p_basis = 'recorded' THEN e.created_at ELSE coalesce(e.effective_at, e.created_at) END <= p_asof $f$;
REVOKE ALL ON FUNCTION public.treasury_float_derived(text, timestamptz, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.treasury_float_derived(text, timestamptz, text) TO service_role;

CREATE OR REPLACE FUNCTION public.record_treasury_event(p_account_type text, p_event_type text, p_amount numeric, p_reference_id uuid, p_reference_type text, p_provider text, p_provider_reference text, p_effective_at timestamptz, p_reverses uuid, p_authorised_by uuid, p_evidence_reference text, p_idempotency_key text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $fn$
DECLARE v_acct uuid; v_id uuid;
BEGIN
  IF p_idempotency_key IS NULL OR length(btrim(p_idempotency_key)) < 8 THEN RAISE EXCEPTION 'an idempotency key of at least 8 characters is required' USING ERRCODE = '22023'; END IF;
  PERFORM public.assert_whole_naira(p_amount, 'amount');
  SELECT id INTO v_id FROM public.liquidity_events WHERE idempotency_key = p_idempotency_key;
  IF v_id IS NOT NULL THEN RETURN v_id; END IF;                       -- replay: the original event id, nothing written
  SELECT id INTO v_acct FROM public.treasury_accounts WHERE account_type = p_account_type AND status = 'active';
  IF v_acct IS NULL THEN RAISE EXCEPTION 'no active treasury account of type %', p_account_type USING ERRCODE = '22023'; END IF;
  INSERT INTO public.liquidity_events (treasury_account_id, event_type, amount, reference_id, reference_type, status, provider, provider_reference, effective_at, reverses_event_id, authorised_by, evidence_reference, idempotency_key)
  VALUES (v_acct, p_event_type, p_amount, p_reference_id, coalesce(p_reference_type, 'transaction'), 'recorded', p_provider, p_provider_reference, coalesce(p_effective_at, now()), p_reverses, p_authorised_by, p_evidence_reference, p_idempotency_key)
  ON CONFLICT (idempotency_key) WHERE idempotency_key IS NOT NULL DO NOTHING RETURNING id INTO v_id;
  IF v_id IS NULL THEN SELECT id INTO v_id FROM public.liquidity_events WHERE idempotency_key = p_idempotency_key; END IF;   -- lost a concurrent race on the same key: return the winner
  RETURN v_id;
END $fn$;
REVOKE ALL ON FUNCTION public.record_treasury_event(text, text, numeric, uuid, text, text, text, timestamptz, uuid, uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_treasury_event(text, text, numeric, uuid, text, text, text, timestamptz, uuid, uuid, text, text) TO service_role;
COMMIT;
