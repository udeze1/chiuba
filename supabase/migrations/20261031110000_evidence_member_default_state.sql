-- Stage 1 / M5: the member divergence check treats a member created after installation as consistent (docs/STAGE1_EVIDENCE_PROTECTION_DESIGN.md section 17).
-- WHY: found by the real-PostgreSQL monitoring test. M2b assumed a member with no event is in the default state payout_amount IS NULL, but the column defaults to 0, so
-- EVERY member created after installation (not yet assigned a position) was reported as an UNEXPLAINED divergence, which would have paged the admins every hour. A member
-- with no event is now expected to have no position, nothing collected and an amount of 0 or NULL. Members that do carry something with no event are still reported.
-- Chiuba-dev only. Forward-only: replaces ONE function body; no table, row, trigger, mode, owner or privilege changes.

BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.evidence_check_members(p_run uuid) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $fn$
DECLARE v_n integer;
BEGIN
  WITH last_state AS (
    SELECT DISTINCT ON (e.entity_id) e.entity_id, e.seq, e.after, e.occurred_at
      FROM public.group_schedule_events e WHERE e.entity = 'member' ORDER BY e.entity_id, e.seq DESC),
  diffs AS (
    SELECT m.id::text AS pk,
           COALESCE(l.after, jsonb_build_object('payout_position', NULL, 'payout_collected', false, 'payout_collected_at', NULL, 'payout_amount', 0)) AS expected,
           public.gse_member_tracked(m) AS observed, l.seq AS last_seq, l.occurred_at AS last_at
      FROM public.group_members m LEFT JOIN last_state l ON l.entity_id = m.id
     WHERE CASE
             -- a member with NO event is expected to be in the state a new row is created in: nothing assigned, nothing collected. payout_amount
             -- defaults to 0, and a row can equally carry NULL, so both mean "no payout recorded".
             WHEN l.after IS NULL THEN NOT (m.payout_position IS NULL AND m.payout_collected IS NOT TRUE AND m.payout_collected_at IS NULL AND COALESCE(m.payout_amount, 0) = 0)
             ELSE l.after IS DISTINCT FROM public.gse_member_tracked(m)
           END),
  ins AS (
    INSERT INTO public.evidence_divergence_findings (run_id, source_table, source_pk, kind, expected, observed, last_event_seq, failure_id)
    SELECT p_run, 'group_members', d.pk, CASE WHEN f.id IS NOT NULL THEN 'known_capture_failure' ELSE 'unexplained_divergence' END,
           d.expected, d.observed, d.last_seq, f.id
      FROM diffs d
      LEFT JOIN LATERAL (SELECT cf.id FROM public.evidence_capture_failures cf
                          WHERE cf.source_table = 'group_members' AND cf.source_pk = d.pk
                            AND (d.last_at IS NULL OR cf.failed_at >= d.last_at) ORDER BY cf.id DESC LIMIT 1) f ON true
    RETURNING 1)
  SELECT count(*) INTO v_n FROM ins;
  RETURN v_n;
END;
$fn$;

REVOKE ALL ON FUNCTION public.evidence_check_members(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.evidence_check_members(uuid) TO service_role;

COMMIT;
