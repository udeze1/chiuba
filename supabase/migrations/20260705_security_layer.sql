-- Layer 18: Security — Row Level Security enablement
--
-- Spec rule: "Every table MUST have RLS enabled. No table is public by default."
-- Effect:
--   service_role client (Node.js backend) → bypasses RLS automatically → unchanged
--   anon key                              → blocked by default (no permissive policies)
--   authenticated user JWT (direct access) → blocked by default (no permissive policies)
--
-- All data access flows through the Node.js backend using the service_role key.
-- Direct client-side Supabase access is NOT permitted (CLAUDE.md architecture rule).
-- RLS is defense-in-depth: if service_role key is compromised, no direct data access.
--
-- Uses a safe loop: skips any table that doesn't exist yet (future migration safety).

DO $$
DECLARE
  t TEXT;
  tables TEXT[] := ARRAY[
    -- User data (highest protection)
    'profiles', 'accounts', 'wallets', 'transactions', 'ledger_entries',
    'groups', 'group_members', 'group_payouts',

    -- Identity / KYC
    'kyc_profiles', 'kyc_actions', 'consent_records', 'devices', 'sessions',

    -- Admin / ops (service_role only — no direct user access ever)
    'admin_actions', 'admin_roles', 'admin_users',
    'user_admin_state', 'transaction_admin_audit',
    'group_admin_actions', 'group_admin_state',
    'audit_logs', 'events',

    -- Analytics & intelligence
    'financial_metrics', 'financial_intelligence',
    'user_metrics', 'user_intelligence',
    'community_metrics', 'community_intelligence',
    'trust_metrics', 'trust_intelligence',
    'analytics_events', 'analytics_entity_map',
    'event_metric_lineage', 'ledger_invariants',

    -- Risk / fraud / AML
    'fraud_flags', 'risk_flags', 'risk_profiles', 'risk_signals', 'aml_cases',

    -- Rule engine
    'rule_definitions', 'rule_execution_log', 'rule_appeals', 'intent_classifications',

    -- Treasury / liquidity
    'treasury_accounts', 'treasury_snapshots',
    'liquidity_events', 'liquidity_health_snapshots',
    'liquidity_metrics', 'liquidity_intelligence',
    'settlement_reserves', 'settlement_forecasts',

    -- Reconciliation
    'reconciliation_runs', 'reconciliation_items', 'reconciliation_mismatches',

    -- Credit / trust scoring (Layer 13)
    'financial_identity_snapshots', 'behavioral_signals',
    'behavioral_metrics', 'capacity_metrics',

    -- Transaction details
    'payment_references', 'transaction_attempts', 'transaction_reversals',

    -- Roles
    'roles', 'user_roles',

    -- Infrastructure
    'scheduler_runs'
  ];
BEGIN
  FOREACH t IN ARRAY tables LOOP
    IF EXISTS (
      SELECT FROM information_schema.tables
      WHERE table_schema = 'public' AND table_name = t
    ) THEN
      EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    END IF;
  END LOOP;
END $$;
