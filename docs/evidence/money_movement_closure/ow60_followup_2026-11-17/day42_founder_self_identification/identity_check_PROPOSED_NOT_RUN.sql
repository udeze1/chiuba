-- PROPOSED ONLY. NOT EXECUTED. Not authorised. Run only after the founder's explicit written approval,
-- and only with the restricted read-only Supabase CLI method used on Day 39 (BEGIN READ ONLY ... ROLLBACK).
-- Target: project Chiuba-dev (ref pjvspgmciblnmmulkena), re-verified before running.
--
-- It compares ONE caller-supplied value against active administrator records and returns ONLY a role name
-- (or '(no role)') and booleans. It never returns an email, user id, phone number or any other user.
-- The caller-supplied value is the SHA-256 hash of the founder's own lower-case sign-in email, computed on the
-- founder's own machine (see 04), so the email itself is never disclosed to Claude or put in a file.
-- Replace the single placeholder below before running; it is deliberately not a valid hash so an unedited file matches nothing.

BEGIN READ ONLY;

WITH target AS (
  SELECT 'REPLACE_WITH_FOUNDER_EMAIL_SHA256_HEX_64_CHARS'::text AS email_sha256
),
matched_user AS (
  SELECT u.id
  FROM auth.users u, target t
  WHERE encode(sha256(convert_to(lower(u.email), 'utf8')), 'hex') = t.email_sha256
)
SELECT
  (SELECT count(*) FROM matched_user)                                             AS matching_auth_users,   -- expect 0 or 1
  (SELECT count(*)
     FROM public.admin_users a JOIN matched_user m ON m.id = a.user_id
    WHERE a.is_active IS TRUE)                                                    AS active_admin_records,  -- expect 0 or 1
  (SELECT COALESCE(r.name, '(no role)')
     FROM public.admin_users a
     JOIN matched_user m ON m.id = a.user_id
     LEFT JOIN public.admin_roles r ON r.id = a.role_id
    WHERE a.is_active IS TRUE
    LIMIT 1)                                                                      AS matching_role_name;

ROLLBACK;
