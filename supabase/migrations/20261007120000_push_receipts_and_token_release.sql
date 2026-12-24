-- Notifications R-2 / R-4 remaining-gap pass.
--
-- R-2: Expo's "accepted" response is only a ticket. Whether the push reached
-- APNs/FCM is reported later, in a receipt. One send can fan out to several
-- devices, so the ticket is tracked per (delivery, device token) here instead
-- of as a single column on notification_deliveries.
CREATE TABLE IF NOT EXISTS notification_push_receipts (
  id              uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  delivery_id     uuid        NOT NULL REFERENCES notification_deliveries(id),
  device_token    text        NOT NULL,
  expo_ticket_id  text        NOT NULL UNIQUE,
  status          text        NOT NULL DEFAULT 'pending'
                  CHECK (status IN ('pending', 'ok', 'error', 'expired')),
  error_code      text,
  error_message   text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  checked_at      timestamptz
);

CREATE INDEX IF NOT EXISTS notification_push_receipts_pending_idx
  ON notification_push_receipts (created_at) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS notification_push_receipts_delivery_idx
  ON notification_push_receipts (delivery_id);

-- Same posture as every other table: RLS on, no policies -> only the backend's
-- service role can read or write it.
ALTER TABLE notification_push_receipts ENABLE ROW LEVEL SECURITY;

-- R-4: proof of possession for releasing a push token without a session.
-- After an offline logout the app has no valid session, so it cannot call the
-- authenticated DELETE /notifications/push-token. The server hands the app a
-- random secret at registration and stores only its hash; presenting
-- (token, secret) later is enough to deactivate that token. Re-registering
-- (by anyone) rotates the secret, so an old pending release can never
-- deactivate a newer registration.
ALTER TABLE device_tokens ADD COLUMN IF NOT EXISTS release_secret_hash text;
