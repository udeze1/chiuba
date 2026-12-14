-- ROLLBACK for 20261203160000: removes the seeded row only if no execution-log row refers to it (the log is evidence and keeps its reference).
BEGIN;
DELETE FROM public.rule_definitions WHERE id = 'b1c2d3e4-0020-0000-0000-000000000020' AND NOT EXISTS (SELECT 1 FROM public.rule_execution_log WHERE rule_id = 'b1c2d3e4-0020-0000-0000-000000000020');
COMMIT;
