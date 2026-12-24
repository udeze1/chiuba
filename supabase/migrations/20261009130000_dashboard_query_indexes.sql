-- Indexes the Operational Dashboard (and the app's history screens) need.
--
-- Found by inspecting pg_indexes: `transactions` had NO index on created_at,
-- initiated_by, status or reference (only type, settlement batch, idempotency
-- key and the primary key), so every "recent transactions", "transactions for
-- this user", "pending older than 30 minutes" and date-range query was a full
-- table scan. Harmless at 15k rows, a production problem at millions.
-- `audit_logs` had only its primary key, so every lookup by action (webhook
-- health, provider call telemetry, the audit viewer) scanned the whole table.
--
-- Additive and idempotent. On a large production table, create these with
-- CREATE INDEX CONCURRENTLY instead (outside a transaction) to avoid blocking
-- writes; the statements and names are the same.

CREATE INDEX IF NOT EXISTS idx_transactions_created_at          ON transactions (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_transactions_initiator_created   ON transactions (initiated_by, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_transactions_reference           ON transactions (reference) WHERE reference IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_transactions_pending_created     ON transactions (created_at) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS idx_transactions_type_status_created ON transactions (transaction_type, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_audit_logs_action_created        ON audit_logs (action, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_entity                ON audit_logs (entity_type, entity_id);

CREATE INDEX IF NOT EXISTS idx_admin_actions_target             ON admin_actions (target_entity_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_admin_actions_type_created       ON admin_actions (action_type, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_admin_actions_actor_created      ON admin_actions (actor_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_profiles_created_at              ON profiles (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_fraud_flags_created_at           ON fraud_flags (created_at DESC);
