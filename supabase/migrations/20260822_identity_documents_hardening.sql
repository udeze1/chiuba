-- Correction to 20260821_identity_documents.sql, found immediately after
-- applying it: `identity_documents` was NOT a new table — it already existed
-- live (id, user_id, document_type, document_number, document_url, status
-- default 'pending', uploaded_at default now(), reviewed_at), with a real
-- FK to users(id) ON DELETE CASCADE, RLS already enabled, and three
-- policies (backend_service_role full-access, a self-insert and a
-- self-read policy scoped to auth.uid() = user_id). 0 rows, never wired to
-- any code (confirmed via a full repo grep). Same "pre-provisioned,
-- never-finished" pattern already documented elsewhere in this project
-- (groups.emergency_fund_balance) — this table is even named in
-- CHIUBA_ARCHITECTURE.md's Layer 2 (KYC & Compliance) core systems list and
-- in 20260719_seed_compliance_governance.sql's retention policy seed
-- ('identity_documents', 1825 days, 'anonymize') — it was always the
-- intended home for this feature, just never finished.
--
-- 20260821's CREATE TABLE IF NOT EXISTS was therefore a harmless no-op (the
-- real table's actual columns are used by the application code, not the
-- ones that migration proposed) — its storage bucket and event_type
-- additions were real and are kept. This migration hardens the real,
-- pre-existing table with the constraints it was always missing before any
-- application code writes to it.

ALTER TABLE identity_documents ALTER COLUMN user_id SET NOT NULL;

ALTER TABLE identity_documents
  ADD CONSTRAINT identity_documents_document_type_check
  CHECK (document_type IN ('national_id', 'passport', 'drivers_license', 'proof_of_address', 'other'));

ALTER TABLE identity_documents
  ADD CONSTRAINT identity_documents_status_check
  CHECK (status IN ('pending', 'approved', 'rejected'));

ALTER TABLE identity_documents ALTER COLUMN document_type SET NOT NULL;
ALTER TABLE identity_documents ALTER COLUMN document_url SET NOT NULL;

CREATE INDEX IF NOT EXISTS idx_identity_documents_user
  ON identity_documents (user_id, uploaded_at DESC);
