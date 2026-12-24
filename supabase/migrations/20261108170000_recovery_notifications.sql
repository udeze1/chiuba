-- Delivery record for account-recovery messages (lost-number recovery). One row per (case, event, audience): the row IS the idempotency guard, so duplicate events (a retry, a double click,
-- a restart) never send twice, and it records honestly what happened: 'provider_accepted' means the provider took the message, NOT that the phone received it.
-- Nothing here can approve, reject or complete a recovery: notification failure never changes a case. No message text, no BVN/NIN, no full phone number is stored.
-- ROLLBACK: supabase/proposed/20261108170000_recovery_notifications.down.sql
BEGIN;

CREATE TABLE IF NOT EXISTS public.recovery_notifications (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  dedupe_key          text NOT NULL UNIQUE,
  case_id             uuid,
  event               text NOT NULL CHECK (event IN ('request_ack', 'request_received', 'approved', 'rejected', 'completed')),
  audience            text NOT NULL CHECK (audience IN ('requester_sms', 'holder_sms', 'holder_push')),
  destination_masked  text,
  status              text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'provider_accepted', 'failed', 'skipped')),
  attempts            integer NOT NULL DEFAULT 1,
  provider_reference  text,
  provider_mock       boolean NOT NULL DEFAULT false,
  last_error          text,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS recovery_notifications_failed_idx ON public.recovery_notifications (status, updated_at) WHERE status IN ('failed', 'pending');
ALTER TABLE public.recovery_notifications ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.recovery_notifications FROM PUBLIC, anon, authenticated;

-- Claim the right to send: 'claimed' (first time), 'retry' (a failed or stuck attempt, at most 3 attempts, not more often than once a minute), or 'duplicate' (already sent / being sent / gave up).
CREATE OR REPLACE FUNCTION public.claim_recovery_notification(p_dedupe_key text, p_case_id uuid, p_event text, p_audience text, p_destination_masked text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
DECLARE v_id uuid; r public.recovery_notifications%ROWTYPE;
BEGIN
  INSERT INTO public.recovery_notifications (dedupe_key, case_id, event, audience, destination_masked) VALUES (p_dedupe_key, p_case_id, p_event, p_audience, p_destination_masked)
  ON CONFLICT (dedupe_key) DO NOTHING RETURNING id INTO v_id;
  IF v_id IS NOT NULL THEN RETURN jsonb_build_object('outcome', 'claimed', 'id', v_id, 'attempt', 1); END IF;
  SELECT * INTO r FROM public.recovery_notifications WHERE dedupe_key = p_dedupe_key FOR UPDATE;
  IF (r.status = 'failed' OR (r.status = 'pending' AND r.updated_at < now() - interval '5 minutes')) AND r.attempts < 3 AND r.updated_at < now() - interval '1 minute' THEN
    UPDATE public.recovery_notifications SET status = 'pending', attempts = attempts + 1, updated_at = now(), destination_masked = COALESCE(p_destination_masked, destination_masked) WHERE id = r.id;
    RETURN jsonb_build_object('outcome', 'retry', 'id', r.id, 'attempt', r.attempts + 1);
  END IF;
  RETURN jsonb_build_object('outcome', 'duplicate', 'id', r.id, 'status', r.status);
END;
$$;

CREATE OR REPLACE FUNCTION public.record_recovery_notification_result(p_id uuid, p_status text, p_provider_reference text, p_mock boolean, p_error text)
RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
  UPDATE public.recovery_notifications SET status = p_status, provider_reference = p_provider_reference, provider_mock = COALESCE(p_mock, false), last_error = left(p_error, 300), updated_at = now()
   WHERE id = p_id AND status = 'pending' AND p_status IN ('provider_accepted', 'failed', 'skipped');
$$;

REVOKE ALL ON FUNCTION public.claim_recovery_notification(text, uuid, text, text, text), public.record_recovery_notification_result(uuid, text, text, boolean, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_recovery_notification(text, uuid, text, text, text), public.record_recovery_notification_result(uuid, text, text, boolean, text) TO service_role;

COMMIT;
