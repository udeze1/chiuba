-- Stage 3B / Decision Snapshot alignment: the payout-ranking snapshot must preserve, per member, how confident the Trust score was and over which period it was observed.
-- Before this change decision_payout_ranking_inputs() captured the Trust score and its computed time but NOT its confidence, its observation window, its model version or whether it
-- was a cold start, so a ranking snapshot could not say how sufficient the evidence behind a Trust score was. This replaces ONE function body; no table, column, trigger or grant changes.
--
-- RULES (nothing is invented):
--   * Every key the function returned before is returned unchanged. New keys are only ADDED.
--   * trust_engine.confidence_band / confidence_score / window_* have column DEFAULTS (confidence_band defaults to 'low'). A default is not a measurement, so these values are reported ONLY
--     when the Trust row carries the engine's own evidence block (inputs_snapshot -> 'evidence'), the proof that the row was really computed by the current engine. For any other row they are
--     NULL and trust_evidence_recorded is false: the confidence / observation start of that historical row is UNKNOWN and is shown as unknown, never filled in, and never replaced by today's date.
--   * Group Behaviour's own stored window (group_behavior_metrics.window_start / window_end) is reported as stored (NULL stays NULL).
--   * Existing snapshots are untouched (append-only tables); only snapshots taken after this change carry the new keys.
-- Depends on: public.decision_payout_ranking_inputs(uuid) (20261101100000). Grants are re-asserted below (CREATE OR REPLACE keeps them; this makes the intent explicit).
-- ROLLBACK: 20261105110000_decision_snapshot_trust_confidence_and_window.down.sql (restores the previous function body exactly). Safe: the TypeScript reader treats every new key as optional.

BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.decision_payout_ranking_inputs(p_group_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, extensions, pg_temp AS $$
BEGIN
  RETURN (
    SELECT jsonb_build_object(
      'read_at', clock_timestamp(),
      'group_id', p_group_id,
      'migration_checkpoint_id', (SELECT g.migration_checkpoint_id FROM public.groups g WHERE g.id = p_group_id),
      'members', coalesce((
        SELECT jsonb_agg(jsonb_build_object(
          'member_id', gm.id, 'user_id', gm.user_id,
          'made', gm.total_contributions_made, 'missed', gm.total_contributions_missed, 'joined_at', gm.joined_at,
          'trust_row_present', te.user_id IS NOT NULL, 'trust_score', te.chiuba_trust_score, 'trust_computed_at', te.computed_at,
          'behavior_row_present', gbm.user_id IS NOT NULL, 'behavior_score', gbm.group_behavior_score, 'behavior_computed_at', gbm.computed_at,
          'migration_paid_claim', EXISTS (SELECT 1 FROM public.group_migration_members mm
                                          WHERE mm.checkpoint_id = (SELECT g2.migration_checkpoint_id FROM public.groups g2 WHERE g2.id = p_group_id)
                                            AND mm.user_id = gm.user_id AND mm.claimed_payout_received),
          -- added by this migration (all optional for the reader) ------------------------------------------------------------------------------------------
          'trust_evidence_recorded', (te.inputs_snapshot -> 'evidence') IS NOT NULL,
          'trust_confidence_band',   CASE WHEN (te.inputs_snapshot -> 'evidence') IS NOT NULL THEN te.confidence_band::text END,
          'trust_confidence_score',  CASE WHEN (te.inputs_snapshot -> 'evidence') IS NOT NULL THEN te.confidence_score END,
          'trust_window_start',      CASE WHEN (te.inputs_snapshot -> 'evidence') IS NOT NULL THEN te.window_start END,
          'trust_window_end',        CASE WHEN (te.inputs_snapshot -> 'evidence') IS NOT NULL THEN te.window_end END,
          'trust_model_version',     CASE WHEN (te.inputs_snapshot -> 'evidence') IS NOT NULL THEN te.trust_model_version END,
          'trust_cold_start',        CASE WHEN (te.inputs_snapshot -> 'evidence') IS NOT NULL THEN te.is_cold_start END,
          'behavior_window_start', gbm.window_start, 'behavior_window_end', gbm.window_end
        ) ORDER BY gm.user_id)
        FROM public.group_members gm
        LEFT JOIN public.trust_engine te ON te.user_id = gm.user_id
        LEFT JOIN public.group_behavior_metrics gbm ON gbm.user_id = gm.user_id AND gbm.window_type = 'lifetime'
        WHERE gm.group_id = p_group_id AND gm.status = 'active'), '[]'::jsonb)));
END $$;

REVOKE ALL ON FUNCTION public.decision_payout_ranking_inputs(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.decision_payout_ranking_inputs(uuid) TO service_role;

COMMIT;
