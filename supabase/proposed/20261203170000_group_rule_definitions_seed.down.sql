-- ROLLBACK for 20261203170000: removes the three seeded rows only when nothing references them (log, appeal and signal rows are evidence and keep their reference).
BEGIN;
DO $g$ BEGIN
  IF EXISTS (SELECT 1 FROM public.rule_execution_log WHERE rule_id IN ('b1c2d3e4-0014-0000-0000-000000000014','b1c2d3e4-0015-0000-0000-000000000015','b1c2d3e4-0016-0000-0000-000000000016'))
  OR EXISTS (SELECT 1 FROM public.rule_appeals WHERE rule_id IN ('b1c2d3e4-0014-0000-0000-000000000014','b1c2d3e4-0015-0000-0000-000000000015','b1c2d3e4-0016-0000-0000-000000000016'))
  OR EXISTS (SELECT 1 FROM public.behavioral_signals WHERE rule_id IN ('b1c2d3e4-0014-0000-0000-000000000014','b1c2d3e4-0015-0000-0000-000000000015','b1c2d3e4-0016-0000-0000-000000000016')) THEN
    RAISE EXCEPTION 'rule rows are referenced by log, appeal or signal rows; they are kept';
  END IF;
END $g$;
DELETE FROM public.rule_definitions WHERE id IN ('b1c2d3e4-0014-0000-0000-000000000014','b1c2d3e4-0015-0000-0000-000000000015','b1c2d3e4-0016-0000-0000-000000000016');
COMMIT;
