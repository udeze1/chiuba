-- Cross-Account / Collusion Intelligence — detection functions (item 4)
--
-- Pure read-only SQL (STABLE, no writes) — set-based aggregation over
-- transactions/accounts, not a per-row TS loop (this codebase already found,
-- this same production-closure pass, that N+1 per-candidate loops in
-- scheduled jobs become a real reliability problem at scale — these are
-- deliberately built as single bulk queries from the start).
--
-- transfer metadata shape (confirmed live before writing this):
-- {sender_account_id, recipient_account_id, sender_account_number,
--  recipient_account_number, description} — set by wallet.ts's real
-- transfer route, read-only here.

CREATE OR REPLACE FUNCTION detect_reciprocal_transfer_pairs(p_window_days integer DEFAULT 30, p_min_each_direction integer DEFAULT 3)
RETURNS TABLE(user_a uuid, user_b uuid, a_to_b_count bigint, b_to_a_count bigint, a_to_b_total numeric, b_to_a_total numeric)
LANGUAGE sql STABLE
AS $$
  WITH transfers AS (
    SELECT
      (metadata->>'sender_account_id')::uuid AS sender_account,
      (metadata->>'recipient_account_id')::uuid AS recipient_account,
      total_amount
    FROM transactions
    WHERE transaction_type = 'transfer' AND status = 'success'
      AND created_at > now() - (p_window_days || ' days')::interval
      AND metadata ? 'sender_account_id' AND metadata ? 'recipient_account_id'
  ),
  resolved AS (
    SELECT sa.owner_id AS sender_user, ra.owner_id AS recipient_user, t.total_amount
    FROM transfers t
    JOIN accounts sa ON sa.id = t.sender_account
    JOIN accounts ra ON ra.id = t.recipient_account
    WHERE sa.owner_type = 'user' AND ra.owner_type = 'user' AND sa.owner_id <> ra.owner_id
  ),
  pairs AS (
    SELECT LEAST(sender_user, recipient_user) AS user_a, GREATEST(sender_user, recipient_user) AS user_b,
      sender_user, total_amount
    FROM resolved
  )
  SELECT
    user_a, user_b,
    count(*) FILTER (WHERE sender_user = user_a) AS a_to_b_count,
    count(*) FILTER (WHERE sender_user = user_b) AS b_to_a_count,
    COALESCE(sum(total_amount) FILTER (WHERE sender_user = user_a), 0) AS a_to_b_total,
    COALESCE(sum(total_amount) FILTER (WHERE sender_user = user_b), 0) AS b_to_a_total
  FROM pairs
  GROUP BY user_a, user_b
  HAVING count(*) FILTER (WHERE sender_user = user_a) >= p_min_each_direction
     AND count(*) FILTER (WHERE sender_user = user_b) >= p_min_each_direction;
$$;

CREATE OR REPLACE FUNCTION detect_fan_concentration(p_window_days integer DEFAULT 7, p_min_counterparties integer DEFAULT 8)
RETURNS TABLE(user_id uuid, direction text, counterparty_count bigint, total_amount numeric)
LANGUAGE sql STABLE
AS $$
  WITH transfers AS (
    SELECT
      (metadata->>'sender_account_id')::uuid AS sender_account,
      (metadata->>'recipient_account_id')::uuid AS recipient_account,
      total_amount
    FROM transactions
    WHERE transaction_type = 'transfer' AND status = 'success'
      AND created_at > now() - (p_window_days || ' days')::interval
      AND metadata ? 'sender_account_id' AND metadata ? 'recipient_account_id'
  ),
  resolved AS (
    SELECT sa.owner_id AS sender_user, ra.owner_id AS recipient_user, t.total_amount
    FROM transfers t
    JOIN accounts sa ON sa.id = t.sender_account
    JOIN accounts ra ON ra.id = t.recipient_account
    WHERE sa.owner_type = 'user' AND ra.owner_type = 'user' AND sa.owner_id <> ra.owner_id
  ),
  fan_out AS (
    SELECT sender_user AS user_id, 'fan_out'::text AS direction, count(DISTINCT recipient_user) AS counterparty_count, COALESCE(sum(total_amount), 0) AS total_amount
    FROM resolved GROUP BY sender_user
  ),
  fan_in AS (
    SELECT recipient_user AS user_id, 'fan_in'::text AS direction, count(DISTINCT sender_user) AS counterparty_count, COALESCE(sum(total_amount), 0) AS total_amount
    FROM resolved GROUP BY recipient_user
  )
  SELECT * FROM fan_out WHERE counterparty_count >= p_min_counterparties
  UNION ALL
  SELECT * FROM fan_in WHERE counterparty_count >= p_min_counterparties;
$$;
