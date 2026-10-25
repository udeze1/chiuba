-- Customer, group and platform balances by account type, for the dashboard's
-- Money view. Read-only; service_role only. Customer wallets exclude test users.
CREATE OR REPLACE FUNCTION ops_balances() RETURNS jsonb LANGUAGE sql STABLE AS $$
  WITH test_users AS (SELECT user_id FROM profiles WHERE full_name ILIKE 'ZZ_TEST%'),
  b AS (SELECT account_type, balance, owner_id FROM accounts WHERE account_status = 'active')
  SELECT jsonb_build_object(
    'byType', COALESCE((SELECT jsonb_object_agg(account_type, jsonb_build_object('accounts', n, 'balance', s))
                        FROM (SELECT account_type, count(*) AS n, COALESCE(sum(balance), 0) AS s FROM b GROUP BY 1) x), '{}'::jsonb),
    'userWallets', jsonb_build_object(
      'accounts', (SELECT count(*) FROM b WHERE account_type = 'user_main' AND owner_id NOT IN (SELECT user_id FROM test_users)),
      'balance',  COALESCE((SELECT sum(balance) FROM b WHERE account_type = 'user_main' AND owner_id NOT IN (SELECT user_id FROM test_users)), 0))
  )
$$;
REVOKE ALL ON FUNCTION ops_balances() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION ops_balances() TO service_role;
