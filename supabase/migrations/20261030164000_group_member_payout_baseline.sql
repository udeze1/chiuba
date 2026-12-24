-- Stage 1 / M2b (phase 2 of 2): baseline of membership payout fields (docs/STAGE1_EVIDENCE_PROTECTION_DESIGN.md §10.2 procedure P-B).
-- Depends on 20261030163000 (the capture trigger) and M2a (the table). Chiuba-dev only until a separate production decision.
-- No rollback script is needed beyond removing nothing: baseline rows are evidence and are kept (see supabase/proposed/20261030164000_group_member_payout_baseline.down.sql).
--
-- NO TABLE LOCK. The statement locks only the rows it baselines (FOR UPDATE) and inserts only for members that have NO event yet, so:
--  * a member changed between trigger creation and this run already has a live event whose old value names the prior state: it is skipped;
--  * a concurrent change to a locked row waits, then fires the capture trigger AFTER this baseline (so a baseline never sorts after a newer live event);
--  * the statement is idempotent: re-running it (or running it in bounded chunks on a larger database) is safe.
-- Reads only group_members. Members with nothing set (the default state) get no baseline: the divergence check treats "no event" as the default state.

BEGIN;
SET LOCAL lock_timeout = '5s';

INSERT INTO public.group_schedule_events
  (entity, entity_id, group_id, user_id, event_type, provenance, new_payout_position, new_payout_collected, new_payout_collected_at, new_payout_amount,
   recorded_at, changes, after, detail)
SELECT 'member', m.id, m.group_id, m.user_id, 'baseline', 'baseline', m.payout_position, m.payout_collected, m.payout_collected_at, m.payout_amount,
       m.updated_at, '{}'::jsonb, public.gse_member_tracked(m),
       jsonb_build_object('installation_id', inst.id, 'installed_at', public.evidence_ts(now()), 'source', 'installation_snapshot', 'transition_time', 'unknown')
  FROM (SELECT gm.* FROM public.group_members gm
         WHERE gm.payout_position IS NOT NULL OR gm.payout_collected OR gm.payout_collected_at IS NOT NULL OR gm.payout_amount IS NOT NULL
           FOR UPDATE) m
  CROSS JOIN (SELECT gen_random_uuid() AS id) inst
 WHERE NOT EXISTS (SELECT 1 FROM public.group_schedule_events e WHERE e.entity = 'member' AND e.entity_id = m.id);

COMMIT;
