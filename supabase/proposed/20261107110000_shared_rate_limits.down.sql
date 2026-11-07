-- Rollback for 20261107110000_shared_rate_limits.sql. The backend then falls back to in-memory limits automatically (RATE_LIMIT_STORE=memory, or the store's own fallback).
DROP FUNCTION IF EXISTS public.rate_limit_hit(text, integer);
DROP FUNCTION IF EXISTS public.rate_limit_release(text);
DROP FUNCTION IF EXISTS public.rate_limit_reset(text);
DROP TABLE IF EXISTS public.rate_limit_counters;
