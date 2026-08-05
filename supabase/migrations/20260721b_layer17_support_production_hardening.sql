-- Layer 17 — Customer Support System, production hardening.
--
-- Full discovery confirmed the 5 support tables (support_tickets,
-- ticket_messages, ticket_attachments, ticket_escalations, chargeback_cases)
-- already exist live, matching the given schema column-for-column, with
-- correct indexes and FKs on every ticket_id reference — part of this repo's
-- pre-migrations-folder untracked baseline (same class as several other
-- tables documented elsewhere). No schema drift. This migration closes real
-- gaps found during the review, not a rebuild.

-- ── 1. Missing event_type enum values ──────────────────────────────────────────
-- support_ticket_created/replied/status_updated/resolved already existed
-- (added 20260713). Four more are needed for real, already-coded flows that
-- had no event to emit into: ticket assignment (SC-06), escalation (SC-07),
-- a user reply re-opening a resolved ticket (SC-03), and SLA breach detection
-- (SC-08) — all four are registered in eventRegistry.ts's Canonical Event
-- Registry already, just never had a matching enum value or emitEvent() call.
ALTER TYPE event_type ADD VALUE IF NOT EXISTS 'support_ticket_assigned';
ALTER TYPE event_type ADD VALUE IF NOT EXISTS 'support_ticket_escalated';
ALTER TYPE event_type ADD VALUE IF NOT EXISTS 'support_ticket_reopened';
ALTER TYPE event_type ADD VALUE IF NOT EXISTS 'support_ticket_sla_breached';

-- ── 2. chargeback_cases.transaction_id FK ──────────────────────────────────────
-- NOT NULL column with no FK, unlike every other money-adjacent reference
-- hardened in prior passes (ledger_entries.transaction_id, reconciliation_*).
-- 0 orphans confirmed live before adding.
ALTER TABLE chargeback_cases
  ADD CONSTRAINT chargeback_cases_transaction_id_fkey
  FOREIGN KEY (transaction_id) REFERENCES transactions(id);

-- ── 3. rule_definitions seed — CHARGEBACK_DENIED ───────────────────────────────
-- Only "denied" gets a signal: it's the one outcome that says something real
-- about the user (their claim was found unfounded). "refunded" confirms the
-- platform/provider was at fault, not a fact about the user's own behavior —
-- correctly emits no signal (see signals.ts RULES comment). "closed" is
-- ambiguous/withdrawn, also no signal.
INSERT INTO rule_definitions (id, event_type, outcome_status, scope, priority, risk_severity, signal_core, signal_value, description, is_active)
VALUES
  ('a1b2c3d4-0025-0000-0000-000000000025', 'support_ticket_resolved', 'failed', 'all', 5, 'medium', 'reliability', -0.3, 'Chargeback dispute resolved as denied — the claim was found unfounded', true)
ON CONFLICT (id) DO NOTHING;

-- ── 4. Permission taxonomy — extend support_admin role ─────────────────────────
-- support.ts's admin routes previously called only requireAdmin (any active
-- admin, any role) — never hasPermission(), unlike every route in admin.ts
-- since the Layer 16 privilege-escalation fix. Two new keys added in code:
-- manage_support (ticket status/assign/reply/escalate) and
-- resolve_chargebacks (open/resolve a chargeback case) — same fine-grained
-- separation convention as reverse_transactions vs flag_transactions.
-- support_admin is the obviously-correct role to hold both by name; existing
-- permissions preserved, just adding two keys via jsonb merge.
UPDATE admin_roles
SET permissions = permissions || '{"manage_support": true, "resolve_chargebacks": true}'::jsonb
WHERE name = 'support_admin'
  AND NOT (permissions ? 'manage_support');

-- ── 5. Defensive RLS — "user reads own" on all 5 tables ────────────────────────
-- Only backend_service_role (ALL) existed — safe today (RLS defaults to deny
-- for anon/authenticated with no other policy, and the frontend only ever
-- reads via the backend's service-role client, confirmed during discovery),
-- but adds the same defense-in-depth "user reads own" policy already applied
-- to every other user-facing table in this codebase, in case a future client
-- ever queries Supabase directly.
ALTER TABLE support_tickets ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tickets_user_read_own ON support_tickets;
CREATE POLICY tickets_user_read_own ON support_tickets FOR SELECT USING (user_id = auth.uid());

ALTER TABLE ticket_messages ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS ticket_messages_user_read_own ON ticket_messages;
CREATE POLICY ticket_messages_user_read_own ON ticket_messages FOR SELECT USING (
  EXISTS (SELECT 1 FROM support_tickets st WHERE st.id = ticket_messages.ticket_id AND st.user_id = auth.uid())
);

ALTER TABLE ticket_attachments ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS ticket_attachments_user_read_own ON ticket_attachments;
CREATE POLICY ticket_attachments_user_read_own ON ticket_attachments FOR SELECT USING (
  EXISTS (SELECT 1 FROM support_tickets st WHERE st.id = ticket_attachments.ticket_id AND st.user_id = auth.uid())
);

ALTER TABLE ticket_escalations ENABLE ROW LEVEL SECURITY;
-- No user-read policy: escalation trail is staff-internal by design (SC-07
-- is Internal, never shown to the ticket owner) — service-role-only stays
-- correct as-is.

ALTER TABLE chargeback_cases ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS chargeback_user_read_own ON chargeback_cases;
CREATE POLICY chargeback_user_read_own ON chargeback_cases FOR SELECT USING (
  EXISTS (SELECT 1 FROM support_tickets st WHERE st.id = chargeback_cases.ticket_id AND st.user_id = auth.uid())
);

-- ── 6. ticket-attachments Storage bucket ────────────────────────────────────────
-- GET /support/upload-url has called supabase.storage.from("ticket-attachments")
-- since this route was written, but the bucket itself was never provisioned —
-- confirmed live (only "statements" existed). Every real call to this route
-- has been failing. Private (matches "statements"), 5MB cap and PNG/JPG/PDF
-- only, matching the limits already enforced in support.ts's own validation
-- and the frontend's dropzone copy ("PNG/JPG/PDF max 5MB"). No storage.objects
-- RLS policies needed — same as "statements", access is entirely mediated by
-- server-generated signed URLs, never direct client access.
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('ticket-attachments', 'ticket-attachments', false, 5000000, ARRAY['image/png', 'image/jpeg', 'image/jpg', 'application/pdf'])
ON CONFLICT (id) DO NOTHING;
