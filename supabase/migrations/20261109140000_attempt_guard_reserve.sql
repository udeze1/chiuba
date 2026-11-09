-- Two-PIN Security, lockout race fix (2026-11-09). The PIN lockout used to be "check the lock, verify the PIN, THEN count the failure". Those are separate steps: a burst of simultaneous guesses all passed
-- the "not locked yet" check before the first failure was counted, so more than the allowed five guesses were judged (a live test against the real counters judged 10 of 25 mixed attempts). The
-- allowance must be taken BEFORE the PIN is judged, atomically.
--
-- attempt_guard_reserve() does that in one step, under a per-key advisory lock so concurrent callers are serialised: it reads both lockout tiers (15 minutes / 24 hours), refuses the attempt if either
-- tier has already used its allowance, and otherwise counts this attempt in both tiers and allows it. A correct PIN afterwards clears the counters (rate_limit_reset), exactly as before, so a customer
-- who types the right PIN is never penalised; a locked customer's extra taps do NOT add to the counters (no inflation into the 24-hour tier). Existing counters and functions are untouched; the
-- counters table is the same shared table (rate_limit_counters). Only the backend (service_role) can call it.
-- ROLLBACK: supabase/proposed/20261109140000_attempt_guard_reserve.down.sql
BEGIN;

CREATE OR REPLACE FUNCTION public.attempt_guard_reserve(p_bucket1 text, p_window1_ms integer, p_max1 integer, p_bucket2 text, p_window2_ms integer, p_max2 integer)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  h1 integer := 0; h2 integer := 0; e1 timestamptz; e2 timestamptz; retry integer := 0;
BEGIN
  IF p_bucket1 IS NULL OR p_bucket2 IS NULL OR p_window1_ms <= 0 OR p_window2_ms <= 0 OR p_max1 <= 0 OR p_max2 <= 0 THEN
    RAISE EXCEPTION 'attempt_guard_reserve: buckets, positive windows and positive limits are required';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_bucket1, 0));
  SELECT hits, window_ends_at INTO h1, e1 FROM public.rate_limit_counters WHERE bucket = p_bucket1 AND window_ends_at > now();
  SELECT hits, window_ends_at INTO h2, e2 FROM public.rate_limit_counters WHERE bucket = p_bucket2 AND window_ends_at > now();
  h1 := COALESCE(h1, 0); h2 := COALESCE(h2, 0);
  IF h1 >= p_max1 OR h2 >= p_max2 THEN
    IF h1 >= p_max1 THEN retry := GREATEST(retry, ceil(extract(epoch FROM (e1 - now())))::integer); END IF;
    IF h2 >= p_max2 THEN retry := GREATEST(retry, ceil(extract(epoch FROM (e2 - now())))::integer); END IF;
    RETURN jsonb_build_object('allowed', false, 'locked_now', false, 'retry_seconds', GREATEST(retry, 1));
  END IF;
  INSERT INTO public.rate_limit_counters AS c (bucket, window_ends_at, hits)
  VALUES (p_bucket1, now() + make_interval(secs => p_window1_ms / 1000.0), 1)
  ON CONFLICT (bucket) DO UPDATE SET
    hits = CASE WHEN c.window_ends_at <= now() THEN 1 ELSE c.hits + 1 END,
    window_ends_at = CASE WHEN c.window_ends_at <= now() THEN now() + make_interval(secs => p_window1_ms / 1000.0) ELSE c.window_ends_at END
  RETURNING c.hits, c.window_ends_at INTO h1, e1;
  INSERT INTO public.rate_limit_counters AS c (bucket, window_ends_at, hits)
  VALUES (p_bucket2, now() + make_interval(secs => p_window2_ms / 1000.0), 1)
  ON CONFLICT (bucket) DO UPDATE SET
    hits = CASE WHEN c.window_ends_at <= now() THEN 1 ELSE c.hits + 1 END,
    window_ends_at = CASE WHEN c.window_ends_at <= now() THEN now() + make_interval(secs => p_window2_ms / 1000.0) ELSE c.window_ends_at END
  RETURNING c.hits, c.window_ends_at INTO h2, e2;
  -- this attempt used the last allowance of a tier: it is judged, and the account is locked for whatever follows
  IF h1 >= p_max1 THEN retry := GREATEST(retry, ceil(extract(epoch FROM (e1 - now())))::integer); END IF;
  IF h2 >= p_max2 THEN retry := GREATEST(retry, ceil(extract(epoch FROM (e2 - now())))::integer); END IF;
  RETURN jsonb_build_object('allowed', true, 'locked_now', retry > 0, 'retry_seconds', retry);
END;
$$;

REVOKE ALL ON FUNCTION public.attempt_guard_reserve(text, integer, integer, text, integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.attempt_guard_reserve(text, integer, integer, text, integer, integer) TO service_role;

COMMIT;
