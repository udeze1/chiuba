-- PROPOSED (Day 104), DR-TL2 Stage B: three activity categories in the business metric functions.
-- Customer-initiated activity (who is ACTIVE) no longer counts a group payout RECEIVED or any system-generated row; group participation and system types get their own definitions. TPV (money volume) is UNCHANGED and keeps ops_tpv_types().
-- Categories (success only): CUSTOMER-INITIATED = deposit, withdrawal, transfer, contribution, airtime, data, bill, utility_payment. GROUP PARTICIPATION = contribution, payout. SYSTEM-GENERATED = fee, fee_reversal, reversal, refund, reward, interest,
-- suspense_credit, emergency_fund_disbursement. A contribution is initiated by the customer AND is group participation: it appears in both series (an overlay, never summed into TPV, which counts each transaction once through ops_tpv_types()).
-- REPLACED (bodies read from Chiuba-dev on 2026-11-24, only the activity predicate changes ops_tpv_types() -> ops_customer_activity_types(); signatures, language, volatility and the existing ACL are preserved by CREATE OR REPLACE):
--   ops_growth (everTransacted, time to first transaction, cohort with first transaction), ops_user_activity (DAU, WAU, MAU, prior MAU, retained), ops_repeat_activity, ops_retention, ops_cohort_matrix.
-- NOT changed: ops_tpv_types, ops_money_summary, ops_daily_series, ops_revenue, ops_group_summary, ops_trust_summary, ops_balances. ARPU and LTV (businessMetrics.ts) divide revenue by MAU from ops_user_activity, so they follow the new MAU.
-- NEW: ops_customer_activity_types(), ops_group_activity_types(), ops_system_types(), ops_group_participation(p_now). user_metrics gains two additive columns: group_active_users (NULL for existing rows) and activity_definition_version (existing rows = 1, the legacy definition; new computations write 2).
-- NO stored row is rewritten, no transaction, ledger or balance is touched. Derived reports (ops_* functions are computed live) recalculate with the new definition for ALL dates: see the release note in the evidence folder.
-- ROLLBACK: 20261128110000_customer_activity_metric_functions.down.sql restores the five bodies and drops the new objects (the two new columns are dropped; they hold derived metrics only).
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.ops_customer_activity_types() RETURNS text[] LANGUAGE sql IMMUTABLE AS $f$
  SELECT ARRAY['deposit','withdrawal','transfer','contribution','airtime','data','bill','utility_payment']
$f$;
CREATE OR REPLACE FUNCTION public.ops_group_activity_types() RETURNS text[] LANGUAGE sql IMMUTABLE AS $f$
  SELECT ARRAY['contribution','payout']
$f$;
CREATE OR REPLACE FUNCTION public.ops_system_types() RETURNS text[] LANGUAGE sql IMMUTABLE AS $f$
  SELECT ARRAY['fee','fee_reversal','reversal','refund','reward','interest','suspense_credit','emergency_fund_disbursement']
$f$;

CREATE OR REPLACE FUNCTION public.ops_group_participation(p_now timestamp with time zone) RETURNS jsonb LANGUAGE sql STABLE AS $f$
  WITH test_users AS (SELECT user_id FROM profiles WHERE (full_name ILIKE 'ZZ_TEST%' OR is_test_origin)),
  act AS (
    SELECT initiated_by AS uid, created_at FROM transactions
    WHERE status = 'success' AND transaction_type = ANY (ops_group_activity_types()) AND initiated_by IS NOT NULL
      AND created_at >= p_now - interval '60 days' AND created_at < p_now
      AND initiated_by NOT IN (SELECT user_id FROM test_users)
  )
  SELECT jsonb_build_object(
    'dau', (SELECT count(DISTINCT uid) FROM act WHERE created_at >= p_now - interval '1 day'),
    'wau', (SELECT count(DISTINCT uid) FROM act WHERE created_at >= p_now - interval '7 days'),
    'mau', (SELECT count(DISTINCT uid) FROM act WHERE created_at >= p_now - interval '30 days')
  )
$f$;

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
    WHERE transaction_type = ANY (ops_customer_activity_types()) AND status = 'success' AND initiated_by IS NOT NULL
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
    WHERE status = 'success' AND transaction_type = ANY (ops_customer_activity_types()) AND initiated_by IS NOT NULL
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
    WHERE status = 'success' AND transaction_type = ANY (ops_customer_activity_types()) AND initiated_by IS NOT NULL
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
        WHERE t.initiated_by = c.user_id AND t.status = 'success' AND t.transaction_type = ANY (ops_customer_activity_types())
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
    WHERE status = 'success' AND transaction_type = ANY (ops_customer_activity_types()) AND initiated_by IS NOT NULL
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

REVOKE ALL ON FUNCTION public.ops_customer_activity_types(), public.ops_group_activity_types(), public.ops_system_types(), public.ops_group_participation(timestamp with time zone) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ops_customer_activity_types(), public.ops_group_activity_types(), public.ops_system_types(), public.ops_group_participation(timestamp with time zone) TO service_role;

ALTER TABLE public.user_metrics ADD COLUMN IF NOT EXISTS group_active_users integer;
ALTER TABLE public.user_metrics ADD COLUMN IF NOT EXISTS activity_definition_version smallint NOT NULL DEFAULT 1;
COMMENT ON COLUMN public.user_metrics.activity_definition_version IS '1 = legacy (TPV types, includes payouts received); 2 = customer-initiated activity (DR-TL2, Day 104). Existing rows stay 1.';

-- self-check: the activity functions no longer reference the TPV list, the money functions still do, and the category lists are disjoint where required
DO $c$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname IN ('ops_growth','ops_user_activity','ops_repeat_activity','ops_retention','ops_cohort_matrix') AND prosrc LIKE '%ops_tpv_types()%') THEN RAISE EXCEPTION 'an activity function still uses ops_tpv_types()'; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname = 'ops_money_summary' AND prosrc LIKE '%ops_tpv_types()%') THEN RAISE EXCEPTION 'ops_money_summary lost the TPV list'; END IF;
  IF 'payout' = ANY (ops_customer_activity_types()) THEN RAISE EXCEPTION 'payout must not be customer-initiated'; END IF;
  IF ops_customer_activity_types() && ops_system_types() THEN RAISE EXCEPTION 'customer and system categories overlap'; END IF;
  IF ops_group_activity_types() && ops_system_types() THEN RAISE EXCEPTION 'group and system categories overlap'; END IF;
END $c$;
COMMIT;
