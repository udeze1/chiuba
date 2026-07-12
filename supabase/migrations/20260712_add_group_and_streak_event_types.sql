-- Adds 3 new event_type enum values for real triggers that already run in
-- production but have never had a corresponding audit-trail event:
--   group_activated       — groups.ts's POST /:groupId/activate (real, working, never emitted)
--   group_health_degraded — groupHealth.ts's computeGroupHealth crossing into fragile/unhealthy
--   streak_milestone      — metrics.ts's lifetime contribution streak crossing a milestone
-- Purely additive — existing enum values and all existing rows are untouched.

ALTER TYPE event_type ADD VALUE IF NOT EXISTS 'group_activated';
ALTER TYPE event_type ADD VALUE IF NOT EXISTS 'group_health_degraded';
ALTER TYPE event_type ADD VALUE IF NOT EXISTS 'streak_milestone';
