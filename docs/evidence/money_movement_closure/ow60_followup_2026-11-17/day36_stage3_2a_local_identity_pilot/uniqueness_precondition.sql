-- Day 36: precondition for the unique index "one ACTIVE admin_users row per user_id". READ ONLY. Active = is_active IS TRUE (the application's own test: requireAdmin uses .eq("is_active", true); active_owner_count uses AND au.is_active).
BEGIN READ ONLY;
SELECT 'database=' || current_database() || '|port=' || inet_server_port() || '|read_only=' || current_setting('transaction_read_only');
SELECT 'rows_total=' || count(*) || '|active(is_active=true)=' || count(*) FILTER (WHERE is_active IS TRUE) || '|inactive(false)=' || count(*) FILTER (WHERE is_active IS FALSE) || '|is_active_NULL=' || count(*) FILTER (WHERE is_active IS NULL) || '|user_id_NULL=' || count(*) FILTER (WHERE user_id IS NULL) FROM public.admin_users;
SELECT 'duplicate_active_user_ids=' || count(*) FROM (SELECT user_id FROM public.admin_users WHERE is_active IS TRUE GROUP BY user_id HAVING count(*) > 1) d;
SELECT 'DUPLICATE_ACTIVE|user_id_hash=' || left(md5(user_id::text), 8) || '|admin_user_ids=' || string_agg(id::text, ',' ORDER BY id) FROM public.admin_users WHERE is_active IS TRUE GROUP BY user_id HAVING count(*) > 1;
SELECT 'users_with_more_than_one_row_any_status=' || count(*) FROM (SELECT user_id FROM public.admin_users GROUP BY user_id HAVING count(*) > 1) d;
SELECT 'existing_unique_indexes_on_admin_users=' || coalesce(string_agg(indexname, ','), 'none') FROM pg_indexes WHERE schemaname = 'public' AND tablename = 'admin_users';
ROLLBACK;
