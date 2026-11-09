-- Two-PIN Security phase, decision 5: the four Transaction PIN notifications (SR-25 created, SR-26 changed, SR-27 reset, SR-28 locked) are emitted as the event types below, and the
-- events table's event_type is a PostgreSQL ENUM: a value that is not in it makes the event insert FAIL (the code logs it and carries on, so the customer would simply never be told).
-- Found by the live test tests/notification/transaction-pin-events.live.test.ts on a real database, not by the type checker.
-- 'pin_locked' (SR-24, Login PIN locked after wrong attempts, added on 2026-11-08) was NEVER added to the enum either: its notification could not have been delivered on any database built from
-- the tracked migrations. It is added here, in the same file, because it is the same defect in the same enum.
-- Each ALTER TYPE ... ADD VALUE runs outside an explicit transaction block (same isolation rule as every other new event type in this project). Additive only: nothing is changed or removed,
-- no table or row is touched, and the statements are idempotent (IF NOT EXISTS).
-- ROLLBACK: PostgreSQL cannot drop an enum value. The values are harmless if unused; supabase/proposed/20261109120000_transaction_pin_event_types.down.sql records this and refuses to pretend otherwise.
ALTER TYPE event_type ADD VALUE IF NOT EXISTS 'pin_locked';
ALTER TYPE event_type ADD VALUE IF NOT EXISTS 'transaction_pin_created';
ALTER TYPE event_type ADD VALUE IF NOT EXISTS 'transaction_pin_changed';
ALTER TYPE event_type ADD VALUE IF NOT EXISTS 'transaction_pin_reset';
ALTER TYPE event_type ADD VALUE IF NOT EXISTS 'transaction_pin_locked';
