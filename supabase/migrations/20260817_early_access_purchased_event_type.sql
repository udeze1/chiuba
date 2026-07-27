-- Payout System item 10 — Audit Logging: "Early Access Purchased" has no
-- existing event coverage (Payout Started/Completed/Emergency Fund Used/
-- Leadership Transfer already have real events; this one genuinely didn't).
-- Own migration file, no other statement — ALTER TYPE ... ADD VALUE cannot
-- run in the same transaction as a statement that uses the new value.

ALTER TYPE event_type ADD VALUE IF NOT EXISTS 'early_access_purchased';
