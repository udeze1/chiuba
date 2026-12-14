-- Ends every Supabase sign-in session of one account (auth.sessions; refresh tokens cascade). Used by lost-number recovery after the phone number changed, so a phone that was lost
-- or stolen cannot keep an old session open. Service-role only. Touches no financial, identity or group data.
-- ROLLBACK: DROP FUNCTION public.revoke_user_sessions(uuid);
CREATE OR REPLACE FUNCTION public.revoke_user_sessions(p_user_id uuid)
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, auth
AS $$
DECLARE n integer;
BEGIN
  DELETE FROM auth.sessions WHERE user_id = p_user_id;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END;
$$;
REVOKE ALL ON FUNCTION public.revoke_user_sessions(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.revoke_user_sessions(uuid) TO service_role;
