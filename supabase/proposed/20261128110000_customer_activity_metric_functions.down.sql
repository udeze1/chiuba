-- Rolls back 20261128110000_customer_activity_metric_functions: restores the five activity functions to their pre-change bodies (read from Chiuba-dev on 2026-11-24), drops the new functions and the two additive user_metrics columns.
-- The dropped columns hold derived, non-financial metrics only. Nothing financial is touched.
BEGIN;
SET LOCAL lock_timeout = '5s';
CREATE OR REPLACE FUNCTION public.ops_growth(p_from timestamp with time zone, p_to timestamp with time zone, p_prev_from timestamp with time zone)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
AS $f$
  WITH test_users AS (SELECT user_id FROM profiles WHERE (full_name ILIKE 'ZZ_TEST%' OR is_test_origin)),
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
$f$;

CREATE OR REPLACE FUNCTION public.ops_user_activity(p_now timestamp with time zone)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
AS $f$
  WITH test_users AS (SELECT user_id FROM profiles WHERE (full_name ILIKE 'ZZ_TEST%' OR is_test_origin)),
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
$f$;

CREATE OR REPLACE FUNCTION public.ops_repeat_activity(p_from timestamp with time zone, p_to timestamp with time zone)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
AS $f$
  WITH test_users AS (SELECT user_id FROM profiles WHERE (full_name ILIKE 'ZZ_TEST%' OR is_test_origin)),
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
$f$;

CREATE OR REPLACE FUNCTION public.ops_retention(p_days integer, p_now timestamp with time zone)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
AS $f$
  WITH test_users AS (SELECT user_id FROM profiles WHERE (full_name ILIKE 'ZZ_TEST%' OR is_test_origin)),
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
$f$;

CREATE OR REPLACE FUNCTION public.ops_cohort_matrix(p_months integer)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
AS $f$
  WITH test_users AS (SELECT user_id FROM profiles WHERE (full_name ILIKE 'ZZ_TEST%' OR is_test_origin)),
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
$f$;

DROP FUNCTION IF EXISTS public.ops_group_participation(timestamp with time zone);
DROP FUNCTION IF EXISTS public.ops_system_types();
DROP FUNCTION IF EXISTS public.ops_group_activity_types();
DROP FUNCTION IF EXISTS public.ops_customer_activity_types();
ALTER TABLE public.user_metrics DROP COLUMN IF EXISTS activity_definition_version;
ALTER TABLE public.user_metrics DROP COLUMN IF EXISTS group_active_users;
COMMIT;
