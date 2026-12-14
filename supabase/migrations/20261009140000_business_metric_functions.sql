-- Business metrics for the Operational Dashboard (docs/CHiUBA_DASHBOARD_METRIC_INVENTORY.md).
--
-- Every function is READ-ONLY (STABLE), computes from the authoritative tables
-- (transactions, ledger_entries, accounts, profiles, groups, group_cycles,
-- group_cycle_contributions, trust_engine, referrals...), and returns jsonb. They
-- exist so aggregation happens in the database with indexes instead of the API
-- reading thousands of rows into memory and silently truncating at a row cap.
--
-- Definitions (also in the inventory document):
--   TPV types ........ deposit, withdrawal, transfer, contribution, payout,
--                      airtime, data, bill. Never fee, refund, reversal, reward,
--                      emergency_fund_*, suspense_credit, fee_reversal.
--   Active user ...... initiated at least one SUCCESSFUL TPV-type transaction.
--   Activated user ... made their first successful deposit (wallet funding).
--   Active group ..... status = 'active' AND at least one contribution paid in
--                      the last 30 days.
--   Gross revenue .... credits to the chiuba_operating ledger account that belong
--                      to successful `fee` transactions.
--   Test data ........ users named ZZ_TEST% and groups named ZZ% are excluded.
--                      (None exist in production; the dev database is full of them.)
--
-- Day boundaries are Africa/Lagos. Callers pass timestamptz windows [from, to).
-- Execution is restricted to service_role (the API); they are not exposed to
-- anon/authenticated users.

CREATE OR REPLACE FUNCTION ops_tpv_types() RETURNS text[] LANGUAGE sql IMMUTABLE AS $$
  SELECT ARRAY['deposit','withdrawal','transfer','contribution','payout','airtime','data','bill']
$$;

-- ── Money / scale + transaction quality ───────────────────────────────────────
CREATE OR REPLACE FUNCTION ops_money_summary(p_from timestamptz, p_to timestamptz) RETURNS jsonb
LANGUAGE sql STABLE AS $$
  WITH test_users AS (SELECT user_id FROM profiles WHERE full_name ILIKE 'ZZ_TEST%'),
  t AS (
    SELECT transaction_type, status::text AS status, total_amount
    FROM transactions
    WHERE created_at >= p_from AND created_at < p_to
      AND transaction_type = ANY (ops_tpv_types())
      AND (initiated_by IS NULL OR initiated_by NOT IN (SELECT user_id FROM test_users))
  ),
  by_type AS (
    SELECT transaction_type,
      count(*) FILTER (WHERE status = 'success')                        AS success_count,
      COALESCE(sum(total_amount) FILTER (WHERE status = 'success'), 0)  AS success_volume,
      count(*) FILTER (WHERE status = 'failed')                         AS failed_count,
      COALESCE(sum(total_amount) FILTER (WHERE status = 'failed'), 0)   AS failed_value,
      count(*) FILTER (WHERE status = 'pending')                        AS pending_count,
      COALESCE(sum(total_amount) FILTER (WHERE status = 'pending'), 0)  AS pending_value,
      count(*) FILTER (WHERE status = 'reversed')                       AS reversed_count,
      COALESCE(sum(total_amount) FILTER (WHERE status = 'reversed'), 0) AS reversed_value,
      count(*)                                                          AS attempted
    FROM t GROUP BY transaction_type
  )
  SELECT jsonb_build_object(
    'byType',        COALESCE((SELECT jsonb_object_agg(transaction_type, to_jsonb(b) - 'transaction_type') FROM by_type b), '{}'::jsonb),
    'tpv',           COALESCE((SELECT sum(success_volume)  FROM by_type), 0),
    'successCount',  COALESCE((SELECT sum(success_count)   FROM by_type), 0),
    'failedCount',   COALESCE((SELECT sum(failed_count)    FROM by_type), 0),
    'failedValue',   COALESCE((SELECT sum(failed_value)    FROM by_type), 0),
    'pendingCount',  COALESCE((SELECT sum(pending_count)   FROM by_type), 0),
    'pendingValue',  COALESCE((SELECT sum(pending_value)   FROM by_type), 0),
    'reversedCount', COALESCE((SELECT sum(reversed_count)  FROM by_type), 0),
    'attempted',     COALESCE((SELECT sum(attempted)       FROM by_type), 0)
  )
$$;

-- ── Growth: users, verification, activation ───────────────────────────────────
CREATE OR REPLACE FUNCTION ops_growth(p_from timestamptz, p_to timestamptz, p_prev_from timestamptz) RETURNS jsonb
LANGUAGE sql STABLE AS $$
  WITH test_users AS (SELECT user_id FROM profiles WHERE full_name ILIKE 'ZZ_TEST%'),
  u AS (SELECT user_id, created_at FROM profiles WHERE user_id NOT IN (SELECT user_id FROM test_users)),
  first_dep AS (
    SELECT initiated_by AS uid, min(created_at) AS f FROM transactions
    WHERE transaction_type = 'deposit' AND status = 'success' AND initiated_by IS NOT NULL
      AND initiated_by NOT IN (SELECT user_id FROM test_users) GROUP BY 1
  ),
  first_tx AS (
    SELECT initiated_by AS uid, min(created_at) AS f FROM transactions
    WHERE transaction_type = ANY (ops_tpv_types()) AND status = 'success' AND initiated_by IS NOT NULL
      AND initiated_by NOT IN (SELECT user_id FROM test_users) GROUP BY 1
  )
  SELECT jsonb_build_object(
    'totalUsers',    (SELECT count(*) FROM u),
    'newUsers',      (SELECT count(*) FROM u WHERE created_at >= p_from AND created_at < p_to),
    'newUsersPrev',  (SELECT count(*) FROM u WHERE created_at >= p_prev_from AND created_at < p_from),
    'verifiedUsers', (SELECT count(*) FROM kyc_profiles k WHERE k.kyc_status LIKE 'tier%' AND k.user_id IN (SELECT user_id FROM u)),
    'activated',     (SELECT count(*) FROM first_dep WHERE f >= p_from AND f < p_to),
    'activatedPrev', (SELECT count(*) FROM first_dep WHERE f >= p_prev_from AND f < p_from),
    'everFunded',    (SELECT count(*) FROM first_dep),
    'everTransacted',(SELECT count(*) FROM first_tx),
    'timeToFirstTxMedianHours', (
       SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM (ft.f - u2.created_at)) / 3600.0)
       FROM first_tx ft JOIN u u2 ON u2.user_id = ft.uid
       WHERE u2.created_at >= p_from AND u2.created_at < p_to),
    'cohortWithFirstTx', (SELECT count(*) FROM first_tx ft JOIN u u2 ON u2.user_id = ft.uid WHERE u2.created_at >= p_from AND u2.created_at < p_to)
  )
$$;

-- ── Engagement: active users, churn, repeat rate ──────────────────────────────
CREATE OR REPLACE FUNCTION ops_user_activity(p_now timestamptz) RETURNS jsonb
LANGUAGE sql STABLE AS $$
  WITH test_users AS (SELECT user_id FROM profiles WHERE full_name ILIKE 'ZZ_TEST%'),
  act AS (
    SELECT initiated_by AS uid, created_at FROM transactions
    WHERE status = 'success' AND transaction_type = ANY (ops_tpv_types()) AND initiated_by IS NOT NULL
      AND created_at >= p_now - interval '60 days' AND created_at < p_now
      AND initiated_by NOT IN (SELECT user_id FROM test_users)
  ),
  recent AS (SELECT DISTINCT uid FROM act WHERE created_at >= p_now - interval '30 days'),
  prior  AS (SELECT DISTINCT uid FROM act WHERE created_at <  p_now - interval '30 days')
  SELECT jsonb_build_object(
    'dau', (SELECT count(DISTINCT uid) FROM act WHERE created_at >= p_now - interval '1 day'),
    'wau', (SELECT count(DISTINCT uid) FROM act WHERE created_at >= p_now - interval '7 days'),
    'mau', (SELECT count(*) FROM recent),
    'priorMau', (SELECT count(*) FROM prior),
    'priorActiveStillActive', (SELECT count(*) FROM prior WHERE uid IN (SELECT uid FROM recent))
  )
$$;

CREATE OR REPLACE FUNCTION ops_repeat_activity(p_from timestamptz, p_to timestamptz) RETURNS jsonb
LANGUAGE sql STABLE AS $$
  WITH test_users AS (SELECT user_id FROM profiles WHERE full_name ILIKE 'ZZ_TEST%'),
  per_user AS (
    SELECT initiated_by AS uid, count(*) AS n, sum(total_amount) AS v FROM transactions
    WHERE status = 'success' AND transaction_type = ANY (ops_tpv_types()) AND initiated_by IS NOT NULL
      AND created_at >= p_from AND created_at < p_to AND initiated_by NOT IN (SELECT user_id FROM test_users)
    GROUP BY 1
  )
  SELECT jsonb_build_object(
    'activeUsers', (SELECT count(*) FROM per_user),
    'repeatUsers', (SELECT count(*) FROM per_user WHERE n >= 2),
    'transactions', COALESCE((SELECT sum(n) FROM per_user), 0)
  )
$$;

-- N-day retention for the cohort that signed up in the 30 days ending N days ago:
-- the share who made a successful TPV-type transaction at least N days after signing up.
CREATE OR REPLACE FUNCTION ops_retention(p_days int, p_now timestamptz) RETURNS jsonb
LANGUAGE sql STABLE AS $$
  WITH test_users AS (SELECT user_id FROM profiles WHERE full_name ILIKE 'ZZ_TEST%'),
  cohort AS (
    SELECT user_id, created_at FROM profiles
    WHERE created_at >= p_now - make_interval(days => p_days + 30) AND created_at < p_now - make_interval(days => p_days)
      AND user_id NOT IN (SELECT user_id FROM test_users)
  )
  SELECT jsonb_build_object(
    'days', p_days,
    'cohort', (SELECT count(*) FROM cohort),
    'retained', (SELECT count(*) FROM cohort c WHERE EXISTS (
        SELECT 1 FROM transactions t
        WHERE t.initiated_by = c.user_id AND t.status = 'success' AND t.transaction_type = ANY (ops_tpv_types())
          AND t.created_at >= c.created_at + make_interval(days => p_days) AND t.created_at < p_now))
  )
$$;

-- Signup-month cohorts x months since signup: users from each cohort with at least one successful TPV transaction in that month.
CREATE OR REPLACE FUNCTION ops_cohort_matrix(p_months int) RETURNS jsonb
LANGUAGE sql STABLE AS $$
  WITH test_users AS (SELECT user_id FROM profiles WHERE full_name ILIKE 'ZZ_TEST%'),
  c AS (
    SELECT user_id, date_trunc('month', timezone('Africa/Lagos', created_at)) AS m FROM profiles
    WHERE timezone('Africa/Lagos', created_at) >= date_trunc('month', timezone('Africa/Lagos', now())) - make_interval(months => p_months - 1)
      AND user_id NOT IN (SELECT user_id FROM test_users)
  ),
  a AS (
    SELECT initiated_by AS uid, date_trunc('month', timezone('Africa/Lagos', created_at)) AS am FROM transactions
    WHERE status = 'success' AND transaction_type = ANY (ops_tpv_types()) AND initiated_by IS NOT NULL
      AND initiated_by IN (SELECT user_id FROM c)
    GROUP BY 1, 2
  ),
  sizes AS (SELECT m, count(*) AS size FROM c GROUP BY m),
  act AS (
    SELECT c.m, ((extract(year FROM a.am) - extract(year FROM c.m)) * 12 + (extract(month FROM a.am) - extract(month FROM c.m)))::int AS k, count(*) AS n
    FROM c JOIN a ON a.uid = c.user_id AND a.am >= c.m GROUP BY 1, 2
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'cohort', to_char(s.m, 'YYYY-MM'), 'size', s.size,
    'active', COALESCE((SELECT jsonb_object_agg(k::text, n) FROM act WHERE act.m = s.m), '{}'::jsonb)
  ) ORDER BY s.m), '[]'::jsonb) FROM sizes s
$$;

-- ── Group economics ───────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION ops_group_summary(p_from timestamptz, p_to timestamptz, p_prev_from timestamptz) RETURNS jsonb
LANGUAGE sql STABLE AS $$
  WITH g AS (SELECT id, name, status, created_at, updated_at, current_member_count, location FROM groups WHERE name NOT ILIKE 'ZZ%'),
  active_groups AS (
    SELECT g.id, g.current_member_count FROM g
    WHERE g.status = 'active' AND EXISTS (
      SELECT 1 FROM group_cycle_contributions c
      WHERE c.group_id = g.id AND c.status IN ('paid_on_time','paid_early','paid_late','recovered') AND c.paid_at >= p_to - interval '30 days')
  ),
  cyc AS (
    SELECT gc.group_id, gc.cycle_number, gc.status FROM group_cycles gc JOIN g ON g.id = gc.group_id
    WHERE gc.due_date >= p_from AND gc.due_date < p_to AND gc.due_date < now()
  ),
  contrib AS (
    SELECT c.status FROM group_cycle_contributions c JOIN cyc ON cyc.group_id = c.group_id AND cyc.cycle_number = c.cycle_number
  ),
  paid AS (
    SELECT c.group_id, t.total_amount, c.user_id FROM group_cycle_contributions c JOIN g ON g.id = c.group_id
    JOIN transactions t ON t.id = c.transaction_id AND t.status = 'success'
    WHERE c.paid_at >= p_from AND c.paid_at < p_to
  ),
  payouts AS (
    SELECT status::text AS status FROM transactions WHERE transaction_type = 'payout' AND created_at >= p_from AND created_at < p_to
  ),
  top_groups AS (
    SELECT p.group_id, g.name, g.current_member_count, sum(p.total_amount) AS volume, count(*) AS contributions
    FROM paid p JOIN g ON g.id = p.group_id GROUP BY 1, 2, 3 ORDER BY volume DESC LIMIT 10
  )
  SELECT jsonb_build_object(
    'activeGroups',        (SELECT count(*) FROM active_groups),
    'membersInActiveGroups', COALESCE((SELECT sum(current_member_count) FROM active_groups), 0),
    'groupsByStatus',      COALESCE((SELECT jsonb_object_agg(status, n) FROM (SELECT status, count(*) AS n FROM g GROUP BY status) s), '{}'::jsonb),
    'newGroups',           (SELECT count(*) FROM g WHERE created_at >= p_from AND created_at < p_to),
    'newGroupsPrev',       (SELECT count(*) FROM g WHERE created_at >= p_prev_from AND created_at < p_from),
    'newGroupsActivated',  (SELECT count(*) FROM g WHERE created_at >= p_from AND created_at < p_to AND status <> 'forming'),
    'contributionsOnTime', (SELECT count(*) FROM contrib WHERE status IN ('paid_on_time','paid_early')),
    'contributionsLate',   (SELECT count(*) FROM contrib WHERE status IN ('paid_late','recovered')),
    'contributionsMissed', (SELECT count(*) FROM contrib WHERE status = 'missed'),
    'contributionsOpen',   (SELECT count(*) FROM contrib WHERE status = 'pending'),
    'cyclesDue',           (SELECT count(*) FROM cyc),
    'cyclesCompleted',     (SELECT count(*) FROM cyc WHERE status = 'completed'),
    'contributionVolume',  COALESCE((SELECT sum(total_amount) FROM paid), 0),
    'contributionCount',   (SELECT count(*) FROM paid),
    'contributingMembers', (SELECT count(DISTINCT user_id) FROM paid),
    'completedInWindow',   (SELECT count(*) FROM g WHERE status = 'completed' AND updated_at >= p_from AND updated_at < p_to),
    'dissolvedInWindow',   (SELECT count(*) FROM g WHERE status = 'dissolved' AND updated_at >= p_from AND updated_at < p_to),
    'avgLifetimeDaysCompleted', (SELECT avg(extract(epoch FROM (updated_at - created_at)) / 86400.0) FROM g WHERE status = 'completed'),
    'avgLifetimeDaysDissolved', (SELECT avg(extract(epoch FROM (updated_at - created_at)) / 86400.0) FROM g WHERE status = 'dissolved'),
    'payoutsSucceeded',    (SELECT count(*) FROM payouts WHERE status = 'success'),
    'payoutsFailed',       (SELECT count(*) FROM payouts WHERE status = 'failed'),
    'payoutsPending',      (SELECT count(*) FROM payouts WHERE status = 'pending'),
    'locations',           COALESCE((SELECT jsonb_agg(jsonb_build_object('location', location, 'groups', n) ORDER BY n DESC)
                                     FROM (SELECT COALESCE(NULLIF(trim(location), ''), 'Not stated') AS location, count(*) AS n FROM g WHERE status IN ('active','forming') GROUP BY 1 ORDER BY n DESC LIMIT 10) l), '[]'::jsonb),
    'topGroups',           COALESCE((SELECT jsonb_agg(to_jsonb(tg) ORDER BY tg.volume DESC) FROM top_groups tg), '[]'::jsonb)
  )
$$;

-- ── Revenue (ledger-backed) ───────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION ops_revenue(p_from timestamptz, p_to timestamptz) RETURNS jsonb
LANGUAGE sql STABLE AS $$
  WITH test_users AS (SELECT user_id FROM profiles WHERE full_name ILIKE 'ZZ_TEST%'),
  op AS (SELECT id FROM accounts WHERE account_type = 'chiuba_operating' AND account_status = 'active' LIMIT 1),
  rev AS (
    SELECT t.id, t.initiated_by, COALESCE(t.metadata->>'reason', 'unspecified') AS reason,
           CASE WHEN t.metadata->>'group_id' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN (t.metadata->>'group_id')::uuid END AS group_id,
           le.amount
    FROM transactions t
    JOIN ledger_entries le ON le.transaction_id = t.id AND le.entry_type = 'credit'
    JOIN op ON le.account_id = op.id
    WHERE t.transaction_type = 'fee' AND t.status = 'success' AND t.created_at >= p_from AND t.created_at < p_to
      AND (t.initiated_by IS NULL OR t.initiated_by NOT IN (SELECT user_id FROM test_users))
  ),
  reversed AS (
    SELECT COALESCE(sum(le.amount), 0) AS amt, count(*) AS n FROM ledger_entries le JOIN op ON le.account_id = op.id
    WHERE le.entry_type = 'debit' AND le.description ILIKE '%revenue reversed%' AND le.created_at >= p_from AND le.created_at < p_to
  ),
  costs AS (
    SELECT COALESCE(t.transaction_type, 'unknown') AS typ, sum(le.amount) AS amt, count(*) AS n
    FROM ledger_entries le JOIN op ON le.account_id = op.id LEFT JOIN transactions t ON t.id = le.transaction_id
    WHERE le.entry_type = 'debit' AND (le.description IS NULL OR le.description NOT ILIKE '%revenue reversed%')
      AND le.created_at >= p_from AND le.created_at < p_to
    GROUP BY 1
  ),
  payers AS (SELECT initiated_by, sum(amount) AS amt FROM rev WHERE initiated_by IS NOT NULL GROUP BY 1 ORDER BY amt DESC LIMIT 10),
  by_group AS (SELECT group_id, sum(amount) AS amt FROM rev WHERE group_id IS NOT NULL GROUP BY 1 ORDER BY amt DESC LIMIT 10)
  SELECT jsonb_build_object(
    'operatingAccountFound', EXISTS (SELECT 1 FROM op),
    'gross',        COALESCE((SELECT sum(amount) FROM rev), 0),
    'feeCount',     (SELECT count(*) FROM rev),
    'byReason',     COALESCE((SELECT jsonb_object_agg(reason, amt) FROM (SELECT reason, sum(amount) AS amt FROM rev GROUP BY 1) r), '{}'::jsonb),
    'feeReversals', (SELECT to_jsonb(r) FROM reversed r),
    'platformCosts', jsonb_build_object(
        'total', COALESCE((SELECT sum(amt) FROM costs), 0),
        'byType', COALESCE((SELECT jsonb_object_agg(typ, amt) FROM costs), '{}'::jsonb)),
    'topPayersShareOfGross', CASE WHEN COALESCE((SELECT sum(amount) FROM rev), 0) = 0 THEN NULL
                                  ELSE COALESCE((SELECT sum(amt) FROM payers), 0)::numeric / (SELECT sum(amount) FROM rev) END,
    'payingUsers',  (SELECT count(DISTINCT initiated_by) FROM rev),
    'byGroup',      COALESCE((SELECT jsonb_agg(jsonb_build_object('groupId', group_id, 'revenue', amt)) FROM by_group), '[]'::jsonb)
  )
$$;

-- ── Daily series for charts: TPV, successful transactions, gross revenue, new users ──
CREATE OR REPLACE FUNCTION ops_daily_series(p_from_date date, p_to_date date) RETURNS jsonb
LANGUAGE sql STABLE AS $$
  WITH test_users AS (SELECT user_id FROM profiles WHERE full_name ILIKE 'ZZ_TEST%'),
  days AS (SELECT d::date AS day FROM generate_series(p_from_date, p_to_date, interval '1 day') d),
  bounds AS (SELECT day, (day::timestamp AT TIME ZONE 'Africa/Lagos') AS s, ((day + 1)::timestamp AT TIME ZONE 'Africa/Lagos') AS e FROM days),
  op AS (SELECT id FROM accounts WHERE account_type = 'chiuba_operating' AND account_status = 'active' LIMIT 1)
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'date', to_char(b.day, 'YYYY-MM-DD'),
    'tpv', (SELECT COALESCE(sum(total_amount), 0) FROM transactions t WHERE t.created_at >= b.s AND t.created_at < b.e AND t.status = 'success' AND t.transaction_type = ANY (ops_tpv_types()) AND (t.initiated_by IS NULL OR t.initiated_by NOT IN (SELECT user_id FROM test_users))),
    'transactions', (SELECT count(*) FROM transactions t WHERE t.created_at >= b.s AND t.created_at < b.e AND t.status = 'success' AND t.transaction_type = ANY (ops_tpv_types()) AND (t.initiated_by IS NULL OR t.initiated_by NOT IN (SELECT user_id FROM test_users))),
    'revenue', (SELECT COALESCE(sum(le.amount), 0) FROM transactions t JOIN ledger_entries le ON le.transaction_id = t.id AND le.entry_type = 'credit' JOIN op ON le.account_id = op.id
                WHERE t.transaction_type = 'fee' AND t.status = 'success' AND t.created_at >= b.s AND t.created_at < b.e AND (t.initiated_by IS NULL OR t.initiated_by NOT IN (SELECT user_id FROM test_users))),
    'newUsers', (SELECT count(*) FROM profiles p WHERE p.created_at >= b.s AND p.created_at < b.e AND p.user_id NOT IN (SELECT user_id FROM test_users))
  ) ORDER BY b.day), '[]'::jsonb) FROM bounds b
$$;

-- ── Risk / trust ──────────────────────────────────────────────────────────────
-- Where users sit now, and how the band moved between p_from and now
-- (band at p_from = the Trust Engine row that was current then, from the
-- append-only history; users with no row at p_from are counted as "new").
CREATE OR REPLACE FUNCTION ops_trust_summary(p_from timestamptz) RETURNS jsonb
LANGUAGE sql STABLE AS $$
  WITH test_users AS (SELECT user_id FROM profiles WHERE full_name ILIKE 'ZZ_TEST%'),
  now_band AS (SELECT user_id, trust_band::text AS trust_band, COALESCE(updated_at, computed_at) AS since FROM trust_engine WHERE window_type = '30_day' AND user_id NOT IN (SELECT user_id FROM test_users)),
  start_hist AS (
    SELECT DISTINCT ON (user_id) user_id, trust_band::text AS trust_band FROM trust_engine_history
    WHERE window_type = '30_day' AND valid_from <= p_from AND valid_to > p_from AND user_id NOT IN (SELECT user_id FROM test_users)
    ORDER BY user_id, valid_to DESC
  ),
  start_band AS (
    SELECT n.user_id, COALESCE(h.trust_band, CASE WHEN n.since <= p_from THEN n.trust_band END) AS trust_band
    FROM now_band n LEFT JOIN start_hist h ON h.user_id = n.user_id
  ),
  moves AS (SELECT s.trust_band AS from_band, n.trust_band AS to_band, count(*) AS users
            FROM now_band n JOIN start_band s ON s.user_id = n.user_id GROUP BY 1, 2)
  SELECT jsonb_build_object(
    'distribution', COALESCE((SELECT jsonb_object_agg(trust_band, n) FROM (SELECT trust_band, count(*) AS n FROM now_band GROUP BY 1) d), '{}'::jsonb),
    'usersWithTrustRecord', (SELECT count(*) FROM now_band),
    'financialIdentities', (SELECT count(*) FROM financial_identities fi WHERE fi.user_id NOT IN (SELECT user_id FROM test_users)),
    'identityClasses', COALESCE((SELECT jsonb_object_agg(identity_class, n) FROM (SELECT identity_class, count(*) AS n FROM financial_identities fi WHERE fi.user_id NOT IN (SELECT user_id FROM test_users) GROUP BY 1) c), '{}'::jsonb),
    'bandMovement', COALESCE((SELECT jsonb_agg(jsonb_build_object('from', COALESCE(from_band, 'new'), 'to', to_band, 'users', users)) FROM moves), '[]'::jsonb),
    'usersWithHistory', (SELECT count(DISTINCT user_id) FROM trust_engine_history WHERE window_type = '30_day' AND user_id NOT IN (SELECT user_id FROM test_users))
  )
$$;

-- Lock execution down to the API (service_role).
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'ops_tpv_types()', 'ops_money_summary(timestamptz,timestamptz)', 'ops_growth(timestamptz,timestamptz,timestamptz)',
    'ops_user_activity(timestamptz)', 'ops_repeat_activity(timestamptz,timestamptz)', 'ops_retention(int,timestamptz)',
    'ops_cohort_matrix(int)', 'ops_group_summary(timestamptz,timestamptz,timestamptz)', 'ops_revenue(timestamptz,timestamptz)',
    'ops_daily_series(date,date)', 'ops_trust_summary(timestamptz)'
  ] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', f);
  END LOOP;
END $$;
