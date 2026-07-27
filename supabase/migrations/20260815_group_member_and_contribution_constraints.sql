-- Contribution & Group Rules items 7/9 — real DB constraints, not just
-- application-level validation. Closes a gap the original architecture
-- review found: groups.ts's code comments referenced a
-- "groups_valid_member_range: 5-20" DB constraint that could not actually be
-- verified anywhere in tracked migrations (the base `groups` table predates
-- migration tracking). This migration is the first place it's real.
--
-- Added NOT VALID: enforces the constraint on every new INSERT/UPDATE
-- immediately, without requiring every pre-existing row to already satisfy
-- it (a live table can't safely assume that — e.g. the old ₦100 contribution
-- floor was real before this session raised it to ₦500). Run
-- `VALIDATE CONSTRAINT` separately once existing data has been confirmed or
-- cleaned up; the constraint is fully enforced for new writes either way.

ALTER TABLE groups
  ADD CONSTRAINT groups_valid_member_range
  CHECK (max_members >= 5 AND max_members <= 20)
  NOT VALID;

ALTER TABLE groups
  ADD CONSTRAINT groups_min_contribution_amount
  CHECK (contribution_amount >= 500)
  NOT VALID;
