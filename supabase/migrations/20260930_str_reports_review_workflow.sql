-- STR (Suspicious Transaction Report) Human Review Workflow — pre-AI
-- critical-gap Task 4 (docs/AI_OPERATIONAL_LAYER_PRE_AI_TASKS.md).
--
-- generateStr() (backend/src/lib/compliance.ts) already auto-drafts a real
-- str_reports row on AML severity >=4, with status:'draft' and a note baked
-- into `details` ("Requires compliance review before submission to CBN").
-- Confirmed live (2026-09-21): exactly 1 row exists today, status 'draft'.
-- Confirmed by exhaustive grep: zero admin routes anywhere reference
-- str_reports — no list, no detail, no status-transition route exists at
-- all. This is not a UI gap, it's a genuine backend absence: an
-- auto-drafted STR currently has no way for a human to ever review, escalate,
-- dismiss, or mark it submitted to CBN.
--
-- This migration is purely additive — five new nullable columns, one CHECK
-- constraint on the pre-existing `status` column (safe: the only value ever
-- written by generateStr() is 'draft', confirmed against live data before
-- writing this migration; zero existing rows would violate it). No existing
-- column is altered or dropped. compliance.ts's generateStr() insert shape
-- is completely unaffected — it never sets any of these new columns, and
-- none of them are NOT NULL, so its existing insert continues to work
-- byte-for-byte unchanged.
--
-- Status lifecycle (already named in compliance.ts's own header comment,
-- now actually enforced): draft -> pending_review -> submitted -> closed,
-- plus a 'dismissed' terminal state for a reviewed-but-not-submitted case
-- (e.g. a human determines the auto-draft doesn't actually warrant
-- submission to CBN). reviewed_by/reviewed_at/review_notes record a human
-- decision distinct from submitted_by/submitted_at — "a human looked at
-- this" is kept auditable as a separate fact from "this was actually sent
-- to the regulator," per the task's explicit requirement that submission
-- must always remain its own deliberate, human-initiated action, never
-- folded into or implied by a review decision.

ALTER TABLE public.str_reports
  ADD COLUMN reviewed_by  uuid REFERENCES auth.users(id),
  ADD COLUMN reviewed_at  timestamptz,
  ADD COLUMN review_notes text,
  ADD COLUMN submitted_by uuid REFERENCES auth.users(id),
  ADD COLUMN submitted_at timestamptz;

ALTER TABLE public.str_reports
  ADD CONSTRAINT str_reports_status_check
  CHECK (status IN ('draft', 'pending_review', 'submitted', 'dismissed', 'closed'));
