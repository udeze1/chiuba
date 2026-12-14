# Notification reliability: investigation and proposed change — 2026-11-12

Status: **INVESTIGATED; PROPOSAL ONLY. Nothing in `src/`, no migration and no schema was changed.** The Notification Platform is frozen (CLAUDE.md section 17), so the change below needs the founder's explicit approval. Evidence level: disposable-PostgreSQL measurements inside rolled-back transactions (0 rows left afterwards; the proposed column does not exist after rollback) plus code reading. Nothing here touches Chiuba-dev or a provider.

## 1. Which messages are critical
The event registry (`lib/eventRegistry.ts`, 135 events) already assigns every event a tier: **25 critical, 39 high, 49 normal, 22 low**. The tier table (`PRIORITY_TIER_DEFAULTS`) gives critical: push → SMS → WhatsApp, bypasses quiet hours, 3 retries (30 s, 2 min, 10 min), 72 h expiry; high: push → SMS, 2 retries, 24 h; normal: in-app → push, 12 h, no retry; low: 168 h.
- Critical: money (MM-08, MM-13, MM-22), group money (GS-13, GS-17, GS-24), security including the PIN/recovery messages (SR-05, SR-06, SR-09, SR-12, SR-13, SR-14, SR-16, SR-18, SR-19, SR-23, SR-24, SR-26, SR-27, SR-28), recovery/treasury operations (RT-01, RT-07, RT-08, RT-09) and AI-02.
- High: 13 money-movement and 17 group events, plus identity/support items.
- Everything else is ordinary or non-urgent.
So the platform already knows what matters; the **dispatcher ignores it**.

## 2. Findings (measured and read)
1. **Strict FIFO, 20 deliveries per minute.** `processNotificationQueue(20)` runs once a minute and takes the oldest due rows (`ORDER BY created_at`), because one delivery costs 1.4-1.8 s (documented in `scheduler.ts`). Events are processed oldest-first, 200 per minute. Priority is not consulted.
2. **Measured head-of-line blocking.** On the disposable database (rolled back): with 6,000 queued low-priority deliveries, a critical delivery created afterwards had **6,004 due rows ahead of it = 300 minutes (5 h) at 20 per minute**. Locally a 1,419-row backlog also timed out four PIN-delivery tests until the queue was dispatched (534 s with the mock providers).
3. **No index serves the dispatcher's query.** The only index on `notification_deliveries` that touches status is the retry index for failed rows. The "due, oldest first" query is a **full scan** of a table that also holds all delivered history (76,690 rows locally; 26-34 ms and growing linearly), every minute.
4. **No claim.** A row stays `queued` while it is being sent, so two overlapping runs (the scheduler comment records an abandoned batch that kept running after its timeout) can send the same delivery twice. Delivery is at-least-once with a window for duplicates; for PIN/OTP a duplicate is harmless, for money alerts it is noise.
5. **Expiry under backlog.** A normal-tier message expires after 12 h and a high-tier one after 24 h, then is marked failed unsent. A backlog longer than that silently drops ordinary messages (critical has 72 h and is dead-lettered to ops if it expires).
6. **Crash recovery is correct for loss, weak for duplicates.** A worker crash mid-batch leaves the remaining rows `queued`, so the next run picks them up (`worker-crash-recovery` 1/1). A crash between the provider send and the status write re-sends that one delivery.
7. **Not starving forever, but unbounded delay.** The drain is monotonic: a backlog of N delays a new message by about N/20 minutes (270 queued ≈ 14 min; Chiuba-dev's 1,352 ≈ 68 min; 6,000 ≈ 5 h). Sustained arrivals above 20 per minute would never drain.

## 3. Smallest safe proposed change (three independent, separately approvable parts)
**Part A: priority-aware ordering (fixes 1, 2, 3).**
- Additive migration (`supabase/proposed/20261113100000_notification_delivery_priority_rank.sql`, rollback beside it): `notification_deliveries.priority_rank smallint NOT NULL DEFAULT 2` (0 critical, 1 high, 2 normal, 3 low), a CHECK constraint, and two partial indexes `(priority_rank, created_at) WHERE status='queued'` and `(created_at) WHERE status='queued'`.
- Application: the Decision Engine writes `priority_rank` when it creates a delivery row (it already has the notification's priority), and `processNotificationQueue` selects with `ORDER BY priority_rank, created_at` **behind a flag `NOTIFICATION_PRIORITY_DISPATCH`, default off** (off = exactly today's FIFO query).
- Anti-starvation: of each batch of N, take ceil(0.8N) by `(priority_rank, created_at)` and the rest oldest-first regardless of priority, so low-priority messages still progress under a sustained critical flood.
- Rehearsal (rolled back): the critical delivery is in the **first batch of 20**; priority-first query **1.9 ms** (index scan) against **34 ms** (full scan) for today's query on the same data; oldest-first slice **0.1 ms**; backfilling every one of 76,690 rows took 3.4 s, but only queued rows need it.
**Part B: claim lease (fixes 4, 6).** Before sending, a worker claims a delivery with a single conditional update that sets `next_retry_at = now() + 90 s` on the still-queued row (using the existing "do not attempt before T" meaning); only the winner sends. A crash returns the row after 90 s. No schema change; it turns "possible duplicate at any time" into "at most one duplicate, only after a crash inside the lease".
**Part C: throughput (fixes 7).** Dispatch with a small bounded concurrency (4) once Part B exists: about 80 per minute inside the 45-second budget. The real push/SMS providers' rate limits are unknown to me; the founder or the provider must confirm them before this is raised.

## 4. Data flow and failure behaviour
Event → (processor, unchanged) → notification and delivery rows (rank set at insert) → dispatcher takes a batch (priority slice + age slice) → claim → provider → status write.
- Provider failure: unchanged retry ladder per tier; a failed row returns by `next_retry_at`.
- Worker crash: unclaimed rows stay queued; claimed rows return after the lease; at-least-once is preserved and loss is impossible.
- Rank missing or wrong: the column defaults to normal (2), so the worst case equals today's behaviour.
- Flag off or column absent: today's query runs unchanged.
- Deduplication and ordering of the same user's messages: unchanged (the unique key on notification/channel/attempt stays).

## 5. Backward compatibility
Additive column with a default and indexes; no enum change; old code ignores the column. The only behavioural change is dispatch order and only when the flag is on. Mixed-version deploys are safe (old workers keep FIFO). One risk: ordinary messages are delayed by critical bursts (bounded by the 20% age slice).

## 6. Tests required before any approval
Isolated: ordering and mix function (critical before normal; age slice always taken; flag off equals FIFO). Disposable PostgreSQL: a 6,000-row backlog with a critical row behind it is served first; the age slice still drains low rows; claim race (two workers, one winner); crash after claim returns after the lease; expiry still dead-letters critical; the existing `worker-crash-recovery`, `transaction-pin-delivery`, `roadmap-*` and notification files rerun unchanged with the flag on and off.

## 7. Rollback
Flag off (immediate, no data change); then drop the indexes, constraint and column with the `.down.sql` file. No data is lost: the column is derived.

## 8. Can it be implemented in isolation today?
The migration could be applied to the disposable database only, but the application change edits `notificationQueue.ts` and the Decision Engine, which are frozen files, so I **did not implement it**. The investigation and the rolled-back rehearsal are complete.

## 9. Decision needed from the founder
Approve (or reject) Part A behind the flag, Part B, and Part C separately; confirm the push/SMS provider rate limits for Part C. Until then OW-41 stays open and the launch gate must assume a critical message can wait N/20 minutes behind a backlog; operationally, keep queue depth monitored (the `notification_queue` control already reports queued-over-30-minutes) and do not run bulk fan-outs without watching it.
