-- PROPOSED ONLY (16 December 2026). NOT APPROVED, NOT APPLIED, NOT REHEARSED on any database. Needs the founder's explicit approval, then the standing migration protocol
-- (backup-first gate, tracked file in supabase/migrations, apply to Chiuba-dev, history, hosted catalog check) and a rehearsal on a DISPOSABLE database before it is trusted.
--
-- Why this exists: the Supabase "Send SMS" hook must never send a second SMS for one signed webhook-id unless there is evidence the first was NOT accepted by Termii. Termii documents no idempotency key and
-- no lookup other than by the message_id of a SUCCESS response, so an ambiguous outcome (timeout, reset, 5xx) must stay ambiguous: the id is never re-sent automatically.
--
-- Why the existing rate_limit_hit / rate_limit_release are NOT enough (read from migration 20261107110000):
--   * they are COUNTERS: no state (claimed / sending / accepted / unknown), no owner, no lease, no compare-and-set;
--   * rate_limit_release is an unconditional "hits - 1" with no owner check: a late or stale caller decrements somebody else's claim, or the NEXT window's count after expiry;
--   * every duplicate that calls rate_limit_hit RAISES the count, so one cross-instance duplicate followed by a release by the failed first sender leaves the count at 1 and the retry then reads "duplicate" and is
--     answered 200 with NO SMS (a defect in the first version of the duplicate fix, removed in this change);
--   * the claim time is not readable, so "claimed but never sent" cannot be told from "send in progress".
--
-- State model (mirrors backend/src/lib/smsHookLedger.ts MemoryHookLedger exactly; the TypeScript tests exercise those rules):
--   CLAIMED -> SENDING (only by the owner, lease valid)  -> ACCEPTED | FAILED_DEFINITIVELY | UNKNOWN | RECONCILIATION_REQUIRED
--   CLAIMED with an expired lease: taken over by the next caller (the provider was never called).   SENDING with an expired lease: becomes RECONCILIATION_REQUIRED and is NEVER taken over.
--   FAILED_DEFINITIVELY: the next caller may claim again.   ACCEPTED / UNKNOWN / RECONCILIATION_REQUIRED: terminal until the row expires.
-- The webhook-id is stored only as a SHA-256 hash. The table holds no phone number, no code and no message.

CREATE TABLE IF NOT EXISTS public.sms_hook_deliveries (
  id_hash      text PRIMARY KEY CHECK (length(id_hash) = 64),
  state        text NOT NULL CHECK (state IN ('CLAIMED','SENDING','ACCEPTED','FAILED_DEFINITIVELY','UNKNOWN','RECONCILIATION_REQUIRED')),
  owner        text NOT NULL,
  lease_until  timestamptz NOT NULL,
  provider_ref text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  expires_at   timestamptz NOT NULL
);
ALTER TABLE public.sms_hook_deliveries ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.sms_hook_deliveries FROM PUBLIC, anon, authenticated;
COMMENT ON TABLE public.sms_hook_deliveries IS 'Delivery ledger for the Supabase Send SMS hook: one row per signed webhook-id (hashed). Operational state, not financial or audit data; expired rows are purged opportunistically.';

CREATE OR REPLACE FUNCTION public.sms_hook_begin(p_id_hash text, p_owner text, p_claim_lease_ms integer, p_ttl_ms integer)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE r public.sms_hook_deliveries%ROWTYPE;
BEGIN
  IF p_id_hash IS NULL OR length(p_id_hash) <> 64 OR p_owner IS NULL OR length(p_owner) = 0 OR p_claim_lease_ms IS NULL OR p_claim_lease_ms <= 0 OR p_ttl_ms IS NULL OR p_ttl_ms <= 0 THEN
    RAISE EXCEPTION 'sms_hook_begin: invalid arguments';
  END IF;
  IF random() < 0.01 THEN DELETE FROM public.sms_hook_deliveries WHERE expires_at < now() - interval '1 hour'; END IF;
  INSERT INTO public.sms_hook_deliveries (id_hash, state, owner, lease_until, expires_at)
  VALUES (p_id_hash, 'CLAIMED', p_owner, now() + make_interval(secs => p_claim_lease_ms / 1000.0), now() + make_interval(secs => p_ttl_ms / 1000.0))
  ON CONFLICT (id_hash) DO NOTHING;
  IF FOUND THEN RETURN 'owned'; END IF;
  SELECT * INTO r FROM public.sms_hook_deliveries WHERE id_hash = p_id_hash FOR UPDATE;       -- serialises concurrent callers on this id
  IF NOT FOUND OR r.expires_at <= now() THEN
    INSERT INTO public.sms_hook_deliveries (id_hash, state, owner, lease_until, expires_at)
    VALUES (p_id_hash, 'CLAIMED', p_owner, now() + make_interval(secs => p_claim_lease_ms / 1000.0), now() + make_interval(secs => p_ttl_ms / 1000.0))
    ON CONFLICT (id_hash) DO UPDATE SET state = 'CLAIMED', owner = EXCLUDED.owner, lease_until = EXCLUDED.lease_until, provider_ref = NULL, updated_at = now(), expires_at = EXCLUDED.expires_at;
    RETURN 'owned';
  END IF;
  IF r.state = 'ACCEPTED' THEN RETURN 'accepted'; END IF;
  IF r.state IN ('UNKNOWN','RECONCILIATION_REQUIRED') THEN RETURN 'unknown'; END IF;
  IF r.state = 'SENDING' THEN
    IF r.lease_until <= now() THEN UPDATE public.sms_hook_deliveries SET state = 'RECONCILIATION_REQUIRED', updated_at = now() WHERE id_hash = p_id_hash; RETURN 'unknown'; END IF;
    RETURN 'in_progress';
  END IF;
  IF r.state = 'CLAIMED' THEN
    IF r.lease_until <= now() THEN      -- the owner never started the provider call (SENDING is written first): safe to take over
      UPDATE public.sms_hook_deliveries SET owner = p_owner, lease_until = now() + make_interval(secs => p_claim_lease_ms / 1000.0), updated_at = now() WHERE id_hash = p_id_hash;
      RETURN 'owned';
    END IF;
    RETURN 'in_progress';
  END IF;
  -- FAILED_DEFINITIVELY: the provider refused, nothing was queued: a retry may send
  UPDATE public.sms_hook_deliveries SET state = 'CLAIMED', owner = p_owner, lease_until = now() + make_interval(secs => p_claim_lease_ms / 1000.0), provider_ref = NULL, updated_at = now() WHERE id_hash = p_id_hash;
  RETURN 'owned';
END;
$$;

-- Must succeed BEFORE the provider is called. Only the current owner, only while its claim lease is valid.
CREATE OR REPLACE FUNCTION public.sms_hook_mark_sending(p_id_hash text, p_owner text, p_sending_lease_ms integer)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  UPDATE public.sms_hook_deliveries
     SET state = 'SENDING', lease_until = now() + make_interval(secs => p_sending_lease_ms / 1000.0), updated_at = now()
   WHERE id_hash = p_id_hash AND state = 'CLAIMED' AND owner = p_owner AND lease_until > now() AND expires_at > now();
  RETURN FOUND;
END;
$$;

-- Records the outcome. Only the owner, only from SENDING. 'accepted' -> ACCEPTED, 'rejected' -> FAILED_DEFINITIVELY, anything else -> UNKNOWN.
CREATE OR REPLACE FUNCTION public.sms_hook_finish(p_id_hash text, p_owner text, p_outcome text, p_provider_ref text)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  UPDATE public.sms_hook_deliveries
     SET state = CASE p_outcome WHEN 'accepted' THEN 'ACCEPTED' WHEN 'rejected' THEN 'FAILED_DEFINITIVELY' ELSE 'UNKNOWN' END,
         provider_ref = left(p_provider_ref, 200), updated_at = now()
   WHERE id_hash = p_id_hash AND owner = p_owner AND state = 'SENDING';
  RETURN FOUND;
END;
$$;

REVOKE ALL ON FUNCTION public.sms_hook_begin(text, text, integer, integer), public.sms_hook_mark_sending(text, text, integer), public.sms_hook_finish(text, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sms_hook_begin(text, text, integer, integer), public.sms_hook_mark_sending(text, text, integer), public.sms_hook_finish(text, text, text, text) TO service_role;

-- ROLLBACK (for the migration protocol's .down file): DROP FUNCTION public.sms_hook_finish(text, text, text, text), public.sms_hook_mark_sending(text, text, integer), public.sms_hook_begin(text, text, integer, integer); DROP TABLE public.sms_hook_deliveries;
