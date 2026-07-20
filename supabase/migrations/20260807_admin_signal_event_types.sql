-- Extends the shared event_type enum for admin decisions that change a
-- user's compliance/risk/dispute standing but had no way to become a
-- behavioral signal. kyc_approved, kyc_rejected, fraud_flag_resolved already
-- exist in this enum (reused as-is); these four are genuinely new.
ALTER TYPE event_type ADD VALUE IF NOT EXISTS 'aml_case_resolved';
ALTER TYPE event_type ADD VALUE IF NOT EXISTS 'dispute_resolved';
ALTER TYPE event_type ADD VALUE IF NOT EXISTS 'risk_flag_created';
ALTER TYPE event_type ADD VALUE IF NOT EXISTS 'risk_flag_resolved';
