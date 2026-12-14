-- 20261030164000_group_member_payout_baseline.sql only INSERTS baseline evidence rows. Baseline rows are evidence and are never removed by a rollback
-- (the table is append-only for every role). There is therefore nothing to undo here; rolling back phase 1 (20261030163000) stops new capture.
SELECT 1;
