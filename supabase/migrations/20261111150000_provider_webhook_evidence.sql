-- D-MF-08: append-only evidence of what a payment provider told us, written BEFORE the callback is processed.
--
-- WHY: today a callback's meaning is kept only as the fields we parsed (payment_references.response_payload, audit metadata). If the provider later disputes
-- what it sent, or a parser bug mis-read it, the original is gone. This keeps the original (with secrets and signature material removed), independently of
-- whatever processing then does.
--
-- DESIGN
--   provider_webhook_events           one immutable row per delivery: provider, event identifiers, received time, redacted payload, SHA-256 of the exact bytes
--                                     received (so a copy held by the provider can be matched without storing anything secret), signature result, duplicate link.
--   provider_webhook_event_outcomes   immutable rows saying what happened afterwards (HTTP answer, processing status). A new row per fact; nothing is updated.
--   Both refuse UPDATE, DELETE and TRUNCATE for every role (same rule as ledger_entries). Row level security is on with no policy: only the service role
--   (the backend) can read or write; staff read through an audited admin route that needs a permission.
--   A repeat delivery is RECORDED as a duplicate (duplicate_of) and is NEVER suppressed here: a provider retry is how an interrupted first delivery gets completed,
--   and the money paths are already idempotent (claims, idempotency keys, ledger checks). Suppressing the retry would remove the recovery.
--   Retention is NOT decided: retain_until stays NULL until legal confirms a period (D-MF-08); nothing is ever deleted automatically.
-- NO existing table, balance or ledger entry is read or changed by this migration.

BEGIN;

CREATE TABLE IF NOT EXISTS public.provider_webhook_events (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  received_at        timestamptz NOT NULL DEFAULT now(),
  provider           text NOT NULL,
  provider_event_type text,
  provider_reference text,
  provider_event_time timestamptz,
  body_sha256        text NOT NULL,
  body_bytes         integer NOT NULL CHECK (body_bytes >= 0),
  raw_payload        jsonb,
  raw_text           text,
  headers_redacted   jsonb NOT NULL DEFAULT '{}'::jsonb,
  signature_present  boolean NOT NULL DEFAULT false,
  signature_verified boolean NOT NULL,
  verification_note  text,
  duplicate_of       uuid REFERENCES public.provider_webhook_events(id),
  request_id         text,
  retain_until       timestamptz,
  CHECK (raw_payload IS NOT NULL OR raw_text IS NOT NULL OR signature_verified = false)
);
CREATE INDEX IF NOT EXISTS provider_webhook_events_ref_idx   ON public.provider_webhook_events (provider, provider_reference, received_at);
CREATE INDEX IF NOT EXISTS provider_webhook_events_hash_idx  ON public.provider_webhook_events (provider, body_sha256);
CREATE INDEX IF NOT EXISTS provider_webhook_events_time_idx  ON public.provider_webhook_events (received_at DESC);

CREATE TABLE IF NOT EXISTS public.provider_webhook_event_outcomes (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id    uuid NOT NULL REFERENCES public.provider_webhook_events(id),
  recorded_at timestamptz NOT NULL DEFAULT now(),
  http_status integer,
  status      text NOT NULL CHECK (status IN ('processed', 'ignored', 'rejected', 'error')),
  detail      text
);
CREATE INDEX IF NOT EXISTS provider_webhook_event_outcomes_event_idx ON public.provider_webhook_event_outcomes (event_id, recorded_at);

CREATE OR REPLACE FUNCTION public.refuse_webhook_evidence_change() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  RAISE EXCEPTION 'provider webhook evidence is append-only: % on % is not allowed', TG_OP, TG_TABLE_NAME USING ERRCODE = 'CG006';
END $$;

DROP TRIGGER IF EXISTS trg_webhook_events_append_only ON public.provider_webhook_events;
CREATE TRIGGER trg_webhook_events_append_only BEFORE UPDATE OR DELETE ON public.provider_webhook_events FOR EACH ROW EXECUTE FUNCTION public.refuse_webhook_evidence_change();
DROP TRIGGER IF EXISTS trg_webhook_events_no_truncate ON public.provider_webhook_events;
CREATE TRIGGER trg_webhook_events_no_truncate BEFORE TRUNCATE ON public.provider_webhook_events FOR EACH STATEMENT EXECUTE FUNCTION public.refuse_webhook_evidence_change();
DROP TRIGGER IF EXISTS trg_webhook_outcomes_append_only ON public.provider_webhook_event_outcomes;
CREATE TRIGGER trg_webhook_outcomes_append_only BEFORE UPDATE OR DELETE ON public.provider_webhook_event_outcomes FOR EACH ROW EXECUTE FUNCTION public.refuse_webhook_evidence_change();
DROP TRIGGER IF EXISTS trg_webhook_outcomes_no_truncate ON public.provider_webhook_event_outcomes;
CREATE TRIGGER trg_webhook_outcomes_no_truncate BEFORE TRUNCATE ON public.provider_webhook_event_outcomes FOR EACH STATEMENT EXECUTE FUNCTION public.refuse_webhook_evidence_change();

ALTER TABLE public.provider_webhook_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.provider_webhook_event_outcomes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.provider_webhook_events, public.provider_webhook_event_outcomes FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON public.provider_webhook_events, public.provider_webhook_event_outcomes TO service_role;
REVOKE ALL ON FUNCTION public.refuse_webhook_evidence_change() FROM PUBLIC, anon, authenticated;

COMMIT;
