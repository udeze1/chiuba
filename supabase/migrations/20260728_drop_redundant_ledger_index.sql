-- idx_ledger_account_time (account_id, created_at DESC) is a strict subset
-- of idx_ledger_account_hash (account_id, created_at DESC) INCLUDE
-- (entry_hash) — any plan that could use the former can use the latter
-- equally well, since INCLUDE columns don't affect key ordering, only add a
-- covering payload. Pure write overhead with zero query benefit.

DROP INDEX IF EXISTS idx_ledger_account_time;
