-- Notification Roadmap Phase 1.8 — GS-33 (group anniversary) and RL-04
-- (membership milestone). Both in one file, safe together (neither is USED
-- by a SQL statement in this same file, only ALTER TYPE ADD VALUE — same
-- rule this project has followed since 20260731b).

ALTER TYPE event_type ADD VALUE IF NOT EXISTS 'group_anniversary';
ALTER TYPE event_type ADD VALUE IF NOT EXISTS 'membership_milestone_reached';
