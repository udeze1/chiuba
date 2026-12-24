-- Rollback for 20261107120000_rate_limit_peek.sql (the backend then falls back to per-process lock state).
DROP FUNCTION IF EXISTS public.rate_limit_peek(text);
