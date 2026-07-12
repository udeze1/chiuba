-- Adds 3 event_type enum values for the Group Management workstream
-- (docs/GROUP_MANAGEMENT_MODEL.md): leader-invite, system-driven removal,
-- and leadership transfer. Maps to canonical events GS-25, GS-15, GS-32,
-- which already exist in the frozen notification registry but have never
-- had a real trigger.
-- Purely additive — existing enum values and all existing rows are untouched.

ALTER TYPE event_type ADD VALUE IF NOT EXISTS 'member_invited';
ALTER TYPE event_type ADD VALUE IF NOT EXISTS 'member_removed';
ALTER TYPE event_type ADD VALUE IF NOT EXISTS 'group_leadership_changed';
