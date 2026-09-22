-- AI Operational Layer V1, D2 (Durable AI Event Processing) — the AI event
-- consumer's own durable "how far have I actually processed" pointer,
-- replacing aiEventConsumer.ts's prior fixed 15-minute lookback window.
--
-- One row per independent AI events-table consumer. Today there is exactly
-- one: "ai_event_consumer" — the single AI subsystem that polls the shared
-- `events` table (see aiEventConsumer.ts's own header on why it is a second,
-- independent subscriber alongside eventProcessor.ts). Fraud/AML's daily
-- sweep and Security's hourly correlation sweep query their own source
-- tables (fraud_flags/aml_cases/str_reports, admin_actions/
-- cross_account_signals) directly each run — every open/stale row, not a
-- windowed slice — so they are inherently self-catching-up already and need
-- no cursor of their own. A future second events-table consumer (e.g. if
-- Fraud/AML ever gains a real event trigger, see KNOWN_TECHNICAL_DEBT.md's
-- AI-D2 entry) gets its own row here, keyed by its own consumer_name — never
-- sharing this one, so no independent consumer is a single failure point for
-- another.
--
-- The `events` table remains the sole source of truth for what happened.
-- This table represents ONLY what the AI observer has itself successfully
-- finished looking at — advanced exclusively by aiEventConsumer.ts's own
-- code, and only after a given event's dispatch has completed without an
-- unexpected exception (a recorded finding, a recorded dedup-skip, or a
-- recorded validation/analysis failure inside the domain module are all
-- successful OBSERVATIONS of that event; only a genuinely unhandled
-- exception at the consumer level halts advancement — see that file's own
-- comment for the full reasoning).
--
-- RLS: enabled, zero policies — identical pattern to ai_findings/
-- ai_investigation_runs (20260930d) — service-role-only, no anon/
-- authenticated client access, ever.

CREATE TABLE public.ai_consumer_checkpoints (
  consumer_name          text PRIMARY KEY,
  last_event_created_at  timestamptz,
  last_event_id          uuid,
  updated_at              timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.ai_consumer_checkpoints ENABLE ROW LEVEL SECURITY;

-- Seeded to "now" at migration time, deliberately — NOT to the beginning of
-- history. A live, read-only count on 2026-09-22 found 909 AI-relevant
-- events already in `events` from before this checkpoint existed, of which
-- ai_investigation_runs.trigger_event_id was NULL for every single one —
-- the 15-minute window had silently excluded all of them, continuously,
-- since the AI layer launched. Retroactively processing that backlog now
-- (almost entirely historical trust-score recomputes and device/session
-- signals from development/test activity — 504 trust_score_declining, 136
-- trust_band_changed, 75 device_registered, 75 new_device_login, plus
-- smaller security/reconciliation counts) would burst-create a large,
-- operationally meaningless batch of findings with no real evidentiary
-- value, purely as a side effect of fixing a reliability bug. That is
-- explicitly out of scope for this fix — see KNOWN_TECHNICAL_DEBT.md's D2
-- entry. This migration closes the GOING-FORWARD gap only: from the moment
-- it is applied, no AI-relevant event is ever skipped again, regardless of
-- how long the consumer is down for.
INSERT INTO public.ai_consumer_checkpoints (consumer_name, last_event_created_at, last_event_id)
VALUES ('ai_event_consumer', now(), NULL)
ON CONFLICT (consumer_name) DO NOTHING;
