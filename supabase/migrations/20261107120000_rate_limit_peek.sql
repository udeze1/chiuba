-- Onboarding Stage F5: read a rate-limit counter WITHOUT counting (needed to refuse a locked account before the password is even checked, while counting only failures).
-- Read-only, backend-only. Companion to rate_limit_hit / rate_limit_reset (20261107110000).
CREATE OR REPLACE FUNCTION public.rate_limit_peek(p_bucket text)
RETURNS TABLE (total_hits integer, reset_at timestamptz)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT c.hits, c.window_ends_at FROM public.rate_limit_counters c WHERE c.bucket = p_bucket AND c.window_ends_at > now();
$$;
REVOKE ALL ON FUNCTION public.rate_limit_peek(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rate_limit_peek(text) TO service_role;
