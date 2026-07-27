-- Paid Early Access — infrastructure only, per docs/post-launch/paid-early-
-- access.md. Feature-flagged off (ENABLE_PAID_EARLY_ACCESS = false in
-- groupSavingsConfig.ts) — no route charges real money against this table
-- yet. `paid_at` is a stand-in for a real payment timestamp so the ranking
-- logic (rankPaidEarlyAccessCandidates in payoutEngine.ts) is fully real and
-- testable today; wiring an actual fee charge later only needs to insert a
-- row here after a real debit succeeds, no schema change.

CREATE TABLE group_early_access_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id uuid NOT NULL REFERENCES groups(id),
  cycle_number integer NOT NULL,
  member_id uuid NOT NULL REFERENCES group_members(id),
  user_id uuid NOT NULL,
  paid_at timestamptz NOT NULL DEFAULT NOW(),
  created_at timestamptz NOT NULL DEFAULT NOW(),
  UNIQUE (group_id, cycle_number, member_id)
);

CREATE INDEX idx_group_early_access_requests_group_cycle
  ON group_early_access_requests (group_id, cycle_number);
