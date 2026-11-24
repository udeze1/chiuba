-- PROPOSED (Day 78), A4: NOT applied anywhere. Durable hold record for a group payout whose recipient's wallet is restricted (frozen, closed or otherwise not active).
-- One HELD row per (group, cycle): the partial unique index is what makes a second concurrent hold, and therefore a second notification, impossible. Rows are never deleted;
-- a hold ends by an UPDATE to status 'released' (released_at, release_note) or sets notified_at once. Only service_role (the backend) can write; no API role can read.
BEGIN;
SET LOCAL lock_timeout = '5s';
CREATE TABLE IF NOT EXISTS public.group_payout_holds (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id          uuid NOT NULL REFERENCES public.groups(id),
  cycle_number      integer NOT NULL CHECK (cycle_number > 0),
  recipient_user_id uuid NOT NULL,
  account_id        uuid NOT NULL REFERENCES public.accounts(id),
  reason            text NOT NULL CHECK (reason IN ('account_frozen', 'account_closed', 'account_restricted')),
  account_status    text NOT NULL,
  status            text NOT NULL DEFAULT 'held' CHECK (status IN ('held', 'released')),
  created_at        timestamptz NOT NULL DEFAULT now(),
  notified_at       timestamptz,
  released_at       timestamptz,
  release_note      text,
  CONSTRAINT group_payout_holds_release_pair CHECK ((status = 'released') = (released_at IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_group_payout_holds_one_held ON public.group_payout_holds (group_id, cycle_number) WHERE status = 'held';
CREATE INDEX IF NOT EXISTS idx_group_payout_holds_recipient ON public.group_payout_holds (recipient_user_id, status);
ALTER TABLE public.group_payout_holds ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.group_payout_holds FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT ON public.group_payout_holds TO service_role;
GRANT UPDATE (status, notified_at, released_at, release_note) ON public.group_payout_holds TO service_role;
COMMIT;
