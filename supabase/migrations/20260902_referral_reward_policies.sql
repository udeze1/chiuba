-- Configurable Referral Reward Policy Engine — per explicit instruction:
-- the reward rules (₦ amount / percentage, qualifying milestone, timing)
-- are commercial decisions not yet finalized with VFD and must not be
-- hard-coded. Mirrors risk_policies (20260731e_risk_policies.sql) exactly —
-- same shape, same "one active policy per type" constraint, same
-- deactivate-then-insert update pattern. referrals.ts (the infrastructure —
-- attribution, invitation, status tracking, notification hooks) is
-- unchanged by this; only the reward *decision* moves out of code and into
-- this table.

CREATE TABLE IF NOT EXISTS referral_reward_policies (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name         text NOT NULL,
  policy_type  text NOT NULL DEFAULT 'referral_reward',  -- extensible, not an enum — same convention as risk_policies.policy_type
  config       jsonb NOT NULL DEFAULT '{}'::jsonb,
  is_active    boolean NOT NULL DEFAULT true,
  created_by   uuid,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);

-- At most one active policy per policy_type — same rationale as
-- risk_policies_one_active_per_type: two active policies for the same type
-- would make "which policy applies" ambiguous.
CREATE UNIQUE INDEX referral_reward_policies_one_active_per_type
  ON referral_reward_policies (policy_type)
  WHERE is_active = true;

ALTER TABLE referral_reward_policies ENABLE ROW LEVEL SECURITY;

CREATE POLICY backend_service_role ON referral_reward_policies
  FOR ALL
  USING (auth.role() = 'service_role')
  WITH CHECK (auth.role() = 'service_role');

-- Placeholder default — explicitly NOT a commercial commitment. config:
--   triggerType: "first_contribution" | "kyc_verified" | "first_payout"
--   rewardType:  "fixed" | "percentage"
--   rewardValue: naira amount (fixed) or 0-100 (percentage, applied to the
--                triggering event's own amount — e.g. the referred user's
--                first contribution/payout amount; ignored for kyc_verified,
--                which has no natural base amount)
-- Real call sites exist for all three trigger types (referrals.ts, wired
-- from groups.ts/auth.ts/payoutEngine.ts) — changing which one is "the"
-- trigger, or the amount/percentage, is an admin config change via
-- PATCH/POST /admin/referral-reward-policies, never a deploy.
INSERT INTO referral_reward_policies (name, policy_type, config, is_active)
VALUES (
  'Referral reward — placeholder default (pending VFD commercial terms)',
  'referral_reward',
  '{"triggerType": "first_contribution", "rewardType": "fixed", "rewardValue": 500}'::jsonb,
  true
);
