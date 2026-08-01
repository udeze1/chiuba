-- Roadmap continuation, Feature 1 of 9 — IG-07 (Identity documents uploaded).
--
-- Today's real KYC flow (auth.ts's /kyc/verify) is BVN/NIN-only — a provider
-- check against a government database, no image ever changes hands. IG-07's
-- own registry description ("Identity documents uploaded") assumes a
-- distinct upload step (a photo ID, proof of address) that has never existed
-- in this codebase. This migration adds that: one row per uploaded document,
-- and a private Storage bucket, following the exact "ticket-attachments"
-- precedent (20260721_layer17_support_production_hardening.sql) — private,
-- size/mime-capped, no storage.objects RLS policies needed because access is
-- entirely server-mediated via signed URLs, never direct client access.

CREATE TABLE IF NOT EXISTS identity_documents (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  document_type TEXT NOT NULL CHECK (document_type IN ('national_id', 'passport', 'drivers_license', 'proof_of_address', 'other')),
  storage_path  TEXT NOT NULL,
  uploaded_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_identity_documents_user
  ON identity_documents (user_id, uploaded_at DESC);

ALTER TABLE identity_documents ENABLE ROW LEVEL SECURITY;

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('identity-documents', 'identity-documents', false, 5000000, ARRAY['image/png', 'image/jpeg', 'image/jpg', 'application/pdf'])
ON CONFLICT (id) DO NOTHING;

-- New event_type value in its own statement, consumed only by application
-- code after this migration commits — same safe-in-one-transaction rule this
-- project has followed since 20260731b (never USE a value ALTER TYPE just
-- added within the same transaction).
ALTER TYPE event_type ADD VALUE IF NOT EXISTS 'identity_documents_uploaded';
