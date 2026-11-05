-- Rollback of 20261105110000_decision_snapshot_trust_confidence_and_window.sql: restores the function body exactly as defined in 20261101100000_decision_snapshots.sql.
-- Snapshots already written keep any extra keys they captured (append-only); the reader treats those keys as optional, so nothing breaks.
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
                                            AND mm.user_id = gm.user_id AND mm.claimed_payout_received)
        ) ORDER BY gm.user_id)
        FROM public.group_members gm
        LEFT JOIN public.trust_engine te ON te.user_id = gm.user_id
        LEFT JOIN public.group_behavior_metrics gbm ON gbm.user_id = gm.user_id AND gbm.window_type = 'lifetime'
        WHERE gm.group_id = p_group_id AND gm.status = 'active'), '[]'::jsonb)));
END $$;

REVOKE ALL ON FUNCTION public.decision_payout_ranking_inputs(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.decision_payout_ranking_inputs(uuid) TO service_role;

COMMIT;
