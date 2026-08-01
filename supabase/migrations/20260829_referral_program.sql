-- Roadmap continuation, Feature 8 of 9 — RW-04/RW-05/RL-07/RW-07 (referral
-- program). Genuinely new tracking table, but built on top of two columns
-- that already existed and were already correctly designed for this exact
-- purpose (same "pre-provisioned, never finished" pattern as several
-- earlier features this pass): profiles.referral_code (a user's own code,
-- generated at signup — auth.ts's createUserAccount already does this) and
-- profiles.referred_by (uuid, FK to auth.users, nullable — clearly meant to
-- record who referred this user, but nothing has ever written to it; no
-- registration flow accepts an entered referral code today).
--
-- One row per invite/referral relationship — both real paths this feature
-- supports collapse into the same row shape:
--   (a) explicit in-app invite: POST /referrals/invite creates a row with
--       referred_phone set, status='invited', before the invitee ever signs up.
--   (b) organic code sharing (WhatsApp, word of mouth): a new user enters a
--       referral code at signup with no prior invite row — created directly
--       at status='joined'.
-- Reward is earned once, on the referred user's first real contribution
-- (routes/groups.ts's existing first_contribution_completed detection, not
-- a new signal) — deliberately not on signup alone, to avoid rewarding a
-- referral for a fake/dormant account.

CREATE TABLE IF NOT EXISTS referrals (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  referrer_user_id  UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  referred_phone    TEXT,
  referred_user_id  UUID REFERENCES users(id) ON DELETE SET NULL,
  status            TEXT NOT NULL DEFAULT 'invited' CHECK (status IN ('invited', 'joined', 'rewarded')),
  reward_amount     BIGINT,
  invited_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  joined_at         TIMESTAMPTZ,
  rewarded_at       TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_referrals_referrer ON referrals (referrer_user_id, status);
CREATE INDEX IF NOT EXISTS idx_referrals_referred_user ON referrals (referred_user_id) WHERE referred_user_id IS NOT NULL;

ALTER TABLE referrals ENABLE ROW LEVEL SECURITY;
CREATE POLICY backend_service_role ON referrals FOR ALL TO service_role USING (true);
CREATE POLICY referrals_self_read ON referrals FOR SELECT USING (auth.uid() = referrer_user_id);

ALTER TYPE event_type ADD VALUE IF NOT EXISTS 'invitation_sent';
ALTER TYPE event_type ADD VALUE IF NOT EXISTS 'referral_reward_earned';
ALTER TYPE event_type ADD VALUE IF NOT EXISTS 'referral_milestone_achieved';
ALTER TYPE event_type ADD VALUE IF NOT EXISTS 'reward_earned';
