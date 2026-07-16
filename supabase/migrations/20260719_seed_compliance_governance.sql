-- Compliance governance: seed compliance_tracking + data_retention_policies
--
-- Both tables existed with zero rows and zero backend code touching them —
-- schema without governance. This does NOT build automated enforcement
-- (deleting/archiving data automatically) — that stays a deliberate human
-- decision, especially for anything touching financial records, given
-- CLAUDE.md's ledger-immutability rule ("no deletion of ledger records").
-- What this does: seed real, honest tracking rows reflecting actual current
-- state (not aspirational claims) so compliance_tracking becomes a real
-- governance surface an admin/auditor can read, and data_retention_policies
-- encodes the actual intended retention behavior per data type — most
-- importantly, that financial/audit data is retain_forever, never delete,
-- while genuinely disposable operational data (stale push tokens, old
-- notification history) is not.

-- Neither table had a uniqueness guarantee on its natural key — added so
-- ON CONFLICT below is actually idempotent (re-running this migration
-- updates the seeded rows instead of duplicating them) and so two rows
-- can never silently exist for the same regulation/data type.
ALTER TABLE compliance_tracking ADD CONSTRAINT compliance_tracking_regulation_type_key UNIQUE (regulation_type);
ALTER TABLE data_retention_policies ADD CONSTRAINT data_retention_policies_data_type_key UNIQUE (data_type);

INSERT INTO compliance_tracking (regulation_type, status, notes) VALUES
  ('CBN_KYC_TIERING', 'implemented',
   'Three-tier KYC (Tier 1/2/3) with daily transaction and balance limits enforced centrally in enforceRules() (backend/src/lib/rules.ts), reading kyc_profiles.kyc_tier. Limits match CBN Tiered KYC framework.'),
  ('AML_CFT_MONITORING', 'implemented',
   'Behavioral fraud detection (velocity, structuring, round-trip, spend-spike) in backend/src/lib/fraud.ts, escalating to aml_cases and auto-generating str_reports (draft, pending compliance review before CBN/NFIU submission) for critical-severity cases.'),
  ('SANCTIONS_SCREENING', 'implemented_mock_provider',
   'Provider-abstracted sanctions/watchlist screening (backend/src/lib/sanctions/) runs at KYC verification and via a daily re-screening job. Currently backed by a mock provider — swap to a real provider (banking partner or dedicated vendor) by implementing SanctionsProvider and flipping SANCTIONS_MOCK_MODE=false; no business logic changes needed.'),
  ('NDPR_DATA_PROTECTION', 'partial',
   'Consent recording (consent_records, all 6 required + 1 optional consent type) and PII scrub on account deletion (delete_user_account) exist. Not yet built: a formal data processing register, DPO contact designation, and subject-access-request handling workflow.'),
  ('CBN_CONSUMER_PROTECTION', 'partial',
   'Audit trail (audit_logs) and immutable transaction history exist. Support ticket system (support_tickets) exists for complaint handling. Not yet built: formal complaint-resolution SLA tracking against CBN''s consumer protection timelines.'),
  ('DATA_RETENTION_GOVERNANCE', 'partial',
   'Retention policy per data type defined in data_retention_policies (this migration). Not yet built: an automated enforcement job — retention actions currently require a human compliance decision to execute, by design, given the ledger-immutability rule.')
ON CONFLICT (regulation_type) DO UPDATE SET status = EXCLUDED.status, notes = EXCLUDED.notes;

INSERT INTO data_retention_policies (data_type, retention_period_days, action_on_expiry) VALUES
  ('ledger_entries',   NULL, 'retain_forever'),      -- immutable financial ledger — CLAUDE.md: never deleted
  ('transactions',     NULL, 'retain_forever'),
  ('str_reports',      NULL, 'retain_forever'),       -- regulatory filings
  ('aml_cases',        NULL, 'retain_forever'),
  ('audit_logs',       2555, 'archive_to_cold_storage'), -- 7 years, then move off primary DB — never hard-deleted
  ('consent_records',  NULL, 'retain_forever'),       -- proof of consent is the legal defense; never deleted
  ('identity_documents', 1825, 'anonymize'),          -- 5 years — scrub PII, keep the fact a check occurred
  ('notification_deliveries', 365, 'delete'),         -- operational history only, not financial/audit record
  ('device_tokens',    180, 'delete')                 -- stale push tokens, safe to purge
ON CONFLICT (data_type) DO UPDATE SET retention_period_days = EXCLUDED.retention_period_days, action_on_expiry = EXCLUDED.action_on_expiry;
