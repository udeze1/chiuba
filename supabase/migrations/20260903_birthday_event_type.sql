-- RL-12 (Birthday celebration). No new table — profiles.date_of_birth
-- already existed and is already fully wired end-to-end (read via GET
-- /auth/profile, written via PATCH /auth/profile's dateOfBirth field, from
-- the Profile & Settings Production Pass) — DOB support was never actually
-- missing, only the scheduled job and event type were.

ALTER TYPE event_type ADD VALUE IF NOT EXISTS 'birthday_reached';
