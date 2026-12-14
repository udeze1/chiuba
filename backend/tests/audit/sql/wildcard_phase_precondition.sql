-- Day 31 precondition test (disposable V ONLY, always rolled back). psql variables: c_up = stripped constraint migration path, mode = real | fixture.
--  real    : V's own data (it holds 4 malformed ZZ_TEST roles from the Day 25/28 live tests): the migration must REFUSE and name them.
--  fixture : those 4 residue roles are neutralised INSIDE this transaction, then 3 fresh malformed roles of different kinds are created; the migration must refuse and name exactly those 3.
-- In both: no role value is changed or converted by the migration, and the constraint is not created. ON_ERROR_STOP is off on purpose: the migration is EXPECTED to raise.
\set ON_ERROR_STOP off
BEGIN;
\if :is_fixture
UPDATE public.admin_roles SET permissions = permissions - '*' - 'all' WHERE jsonb_typeof(permissions) = 'object' AND ((permissions ? '*' AND jsonb_typeof(permissions -> '*') <> 'boolean') OR (permissions ? 'all' AND jsonb_typeof(permissions -> 'all') <> 'boolean'));
CREATE TEMP TABLE t_fixture AS SELECT * FROM (SELECT gen_random_uuid() AS id, 'null-all' AS kind, '{"all": null}'::jsonb AS p UNION ALL SELECT gen_random_uuid(), 'array-star', '{"*": [1]}' UNION ALL SELECT gen_random_uuid(), 'string-true-and-number-all', '{"*": "true", "all": 2, "manage_support": true}') f;
INSERT INTO public.admin_roles (id, org_id, name, permissions) SELECT id, (SELECT org_id FROM public.admin_roles LIMIT 1), 'ZZ_TEST d31 fixture ' || kind, p FROM t_fixture;
SELECT 'FIXTURE_ID|' || id || '|' || kind FROM t_fixture ORDER BY id;
\endif
SELECT 'FP_BEFORE|' || md5(string_agg(id::text || permissions::text, ',' ORDER BY id)) || '|roles=' || count(*) FROM public.admin_roles;
SELECT 'EXPECTED_OFFENDERS|' || coalesce(string_agg(id::text, ',' ORDER BY id), '') FROM public.admin_roles WHERE jsonb_typeof(permissions) = 'object' AND ((permissions ? '*' AND jsonb_typeof(permissions -> '*') <> 'boolean') OR (permissions ? 'all' AND jsonb_typeof(permissions -> 'all') <> 'boolean'));
SAVEPOINT s;
\i :c_up
ROLLBACK TO s;
SELECT 'FP_AFTER_REFUSAL|' || md5(string_agg(id::text || permissions::text, ',' ORDER BY id)) || '|roles=' || count(*) FROM public.admin_roles;
SELECT 'CONSTRAINT_PRESENT_AFTER_REFUSAL|' || count(*) FROM pg_constraint WHERE conname = 'admin_roles_wildcard_keys_boolean';
\if :is_fixture
SELECT 'STRING_TRUE_STILL_A_STRING|' || (SELECT jsonb_typeof(permissions -> '*') FROM public.admin_roles WHERE name = 'ZZ_TEST d31 fixture string-true-and-number-all');
\endif
ROLLBACK;
