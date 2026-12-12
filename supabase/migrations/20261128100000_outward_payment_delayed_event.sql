-- PROPOSED (Day 104), DR-TL4: add the event type 'outward_payment_delayed' to the events enum.
-- It names an UNRESOLVED outward payment that has passed the 30-minute escalation (provider outcome not known): not a completion, not a reversal, not a risk hold, so no consumer can read it as a success.
-- events.event_type is a PostgreSQL ENUM: a value that is not in it makes the event insert FAIL (the code would log it and carry on, and the customer would never be told). Same isolation rule as every other new event type here:
-- ALTER TYPE ... ADD VALUE runs outside an explicit transaction block. Additive only: no table or row is touched; idempotent (IF NOT EXISTS).
-- ROLLBACK: PostgreSQL cannot drop an enum value; the value is harmless if unused (the code stops emitting it when the Stage A code is rolled back). See 20261128100000_outward_payment_delayed_event.down.sql.
ALTER TYPE event_type ADD VALUE IF NOT EXISTS 'outward_payment_delayed';
