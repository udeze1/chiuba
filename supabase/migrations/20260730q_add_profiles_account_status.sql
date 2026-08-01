-- Real bug found while building the Platform Broadcast System (Notification
-- Roadmap Phase 2.3): admin.ts's freeze/unfreeze routes (and analytics.ts's
-- daily active-user count) have always referenced profiles.account_status,
-- but no migration ever created that column — it only ever existed on
-- accounts.account_status (a real Postgres enum). Every call to
-- POST /admin/users/:userId/freeze or /unfreeze, and the analytics job's
-- active-user count, has been throwing "column account_status does not
-- exist" since Layer 16 was built — confirmed live: zero rows in
-- user_admin_state (the freeze audit table) despite the feature existing in
-- code for months. Reuses the existing account_status enum type rather than
-- inventing a second value set. Backfilled to 'active' for every existing
-- profile — live-verified zero frozen users exist today, so this is a safe,
-- lossless default.

ALTER TABLE profiles ADD COLUMN account_status account_status NOT NULL DEFAULT 'active';
