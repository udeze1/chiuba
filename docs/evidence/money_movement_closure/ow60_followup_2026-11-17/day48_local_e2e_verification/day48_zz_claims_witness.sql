-- DISPOSABLE-database witness of what PostgREST hands the database (claims + real role); created BEFORE PostgREST starts so its schema cache contains it
create or replace function public.zz_d48_claims() returns jsonb language sql stable as $fn$ select jsonb_build_object('claims', nullif(current_setting('request.jwt.claims', true), '')::jsonb, 'db_role', current_user) $fn$;
grant execute on function public.zz_d48_claims() to anon, authenticated;
