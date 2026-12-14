-- PROPOSAL ONLY (2026-11-12). NOT a tracked migration: it lives in supabase/proposed/ and has not been applied anywhere (not local twopin, not Chiuba-dev). It needs the founder's approval because the
-- Notification Platform is frozen (CLAUDE.md section 17). See docs/evidence/money_movement_closure/notification_priority_proposal_2026-11-12.md.
--
-- Purpose: let the dispatcher serve critical and high-priority deliveries first without scanning the whole table, so a backlog of ordinary messages cannot delay a PIN or a money alert.
-- Additive only: one defaulted column and two partial indexes. No existing row, status or column meaning changes. With the application flag off the dispatcher behaves exactly as today.
--
-- Rehearsed 2026-11-12 on the disposable twopin database inside a transaction that was rolled back (6,000 queued low-priority deliveries plus one critical): the critical delivery is in the first batch of
-- 20, the priority-first query takes 1.9 ms (index scan) versus 34 ms (full scan) for today's query on the same data, and the oldest-first slice takes 0.1 ms.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- 0 = critical, 1 = high, 2 = normal (also the default), 3 = low. Mirrors notifications.priority; written when the delivery row is created.
ALTER TABLE public.notification_deliveries ADD COLUMN IF NOT EXISTS priority_rank smallint NOT NULL DEFAULT 2;
ALTER TABLE public.notification_deliveries ADD CONSTRAINT notification_deliveries_priority_rank_chk CHECK (priority_rank BETWEEN 0 AND 3) NOT VALID;
COMMIT;

-- Backfill ONLY the rows that can still be dispatched (history needs no rank). Run in batches outside the transaction above so no long lock is held:
--   UPDATE public.notification_deliveries d SET priority_rank = CASE n.priority WHEN 'critical' THEN 0 WHEN 'high' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END
--     FROM public.notifications n WHERE n.id = d.notification_id AND d.status = 'queued' AND d.id IN (SELECT id FROM public.notification_deliveries WHERE status = 'queued' AND priority_rank = 2 LIMIT 1000);
-- Measured cost for ALL 76,690 local rows in one statement: 3.4 s; the queued-only backfill is far smaller.

-- Indexes (CREATE INDEX CONCURRENTLY cannot run inside a transaction; run each as its own statement):
CREATE INDEX CONCURRENTLY IF NOT EXISTS notification_deliveries_queued_priority_idx ON public.notification_deliveries (priority_rank, created_at) WHERE status = 'queued';
CREATE INDEX CONCURRENTLY IF NOT EXISTS notification_deliveries_queued_age_idx ON public.notification_deliveries (created_at) WHERE status = 'queued';
ALTER TABLE public.notification_deliveries VALIDATE CONSTRAINT notification_deliveries_priority_rank_chk;
