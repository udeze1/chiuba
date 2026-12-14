-- Onboarding Stage F4: shared, persistent, atomic rate-limit counters.
--
-- Why: the OTP and sign-in limits lived in each backend process's memory. A restart reset them, and two backend instances each kept their own count, so the real
-- limit was (limit x instances) and a crash gave an attacker a fresh allowance. These counters live in the database every instance already uses, so a restart or a
-- second instance sees the same count. No new infrastructure (no Redis) is introduced.
--
-- rate_limit_hit() is a single INSERT ... ON CONFLICT DO UPDATE: Postgres locks the row, so concurrent requests are counted exactly once each and in order. It starts a new
-- window when the previous one has ended. Only the backend (service_role) can call it; the table is closed to the API roles and carries no customer data (only a hashed
-- bucket name, a count and a window end).
CREATE TABLE IF NOT EXISTS public.rate_limit_counters (
  bucket          text PRIMARY KEY,
  window_ends_at  timestamptz NOT NULL,
  hits            integer NOT NULL CHECK (hits >= 0)
);
ALTER TABLE public.rate_limit_counters ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.rate_limit_counters FROM PUBLIC, anon, authenticated;
COMMENT ON TABLE public.rate_limit_counters IS 'Shared rate-limit counters (Onboarding Stage F4). Operational state, not financial or audit data; expired rows are purged opportunistically by rate_limit_hit().';

CREATE OR REPLACE FUNCTION public.rate_limit_hit(p_bucket text, p_window_ms integer)
RETURNS TABLE (total_hits integer, reset_at timestamptz)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF p_bucket IS NULL OR length(p_bucket) = 0 OR p_window_ms IS NULL OR p_window_ms <= 0 THEN
    RAISE EXCEPTION 'rate_limit_hit: bucket and a positive window are required';
  END IF;
  -- housekeeping: about 1 call in 100 removes counters that ended over an hour ago, so the table stays small without a scheduled job
  IF random() < 0.01 THEN
    DELETE FROM public.rate_limit_counters WHERE window_ends_at < now() - interval '1 hour';
  END IF;
  RETURN QUERY
  INSERT INTO public.rate_limit_counters AS c (bucket, window_ends_at, hits)
  VALUES (p_bucket, now() + make_interval(secs => p_window_ms / 1000.0), 1)
  ON CONFLICT (bucket) DO UPDATE SET
    hits           = CASE WHEN c.window_ends_at <= now() THEN 1 ELSE c.hits + 1 END,
    window_ends_at = CASE WHEN c.window_ends_at <= now() THEN now() + make_interval(secs => p_window_ms / 1000.0) ELSE c.window_ends_at END
  RETURNING c.hits, c.window_ends_at;
END;
$$;

-- Used when a counted request should not have counted (express-rate-limit "skip successful/failed" options) and by an administrator clearing a bucket by hand.
CREATE OR REPLACE FUNCTION public.rate_limit_release(p_bucket text)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  UPDATE public.rate_limit_counters SET hits = greatest(hits - 1, 0) WHERE bucket = p_bucket;
$$;
CREATE OR REPLACE FUNCTION public.rate_limit_reset(p_bucket text)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  DELETE FROM public.rate_limit_counters WHERE bucket = p_bucket;
$$;

REVOKE ALL ON FUNCTION public.rate_limit_hit(text, integer), public.rate_limit_release(text), public.rate_limit_reset(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rate_limit_hit(text, integer), public.rate_limit_release(text), public.rate_limit_reset(text) TO service_role;
