-- Emergency Fund Debt Attribution & Recovery — schema addendum.
-- Adds one rule_decision enum value for the repeated-EF-reliance detector
-- (rules.ts's checkAndFlagEfReliantMembers, same shape as
-- checkAndFlagFreeRiders / 'flag_as_free_rider' seeded alongside the
-- original free-rider enforcement loop). Purely additive.

ALTER TYPE rule_decision ADD VALUE IF NOT EXISTS 'flag_as_ef_reliant';
