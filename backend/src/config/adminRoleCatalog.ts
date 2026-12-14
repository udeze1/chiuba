// Stage 3 (Batch 2, founder Decision 3): the explicit least-privilege role catalog and the permission-to-role matrix, as code, so a test can prove it stays complete.
// Rules: every permission the backend enforces has a home here, either in a named role or in FOUNDER_ONLY (held through the founder_owner break-glass role, never invented
// for a person); no named role carries the wildcard; no role is assigned to anyone by this file (assignments are the founder's); Tier 2/3 approval and the assignment of a
// disputed identity are NOT permissions at all, they are disabled in code and in the database until independent two-person review exists.
// investigate_signals was granted to a role but guarded no route; it is retired (a control that does not exist must not be claimed).
export const RETIRED_PERMISSIONS: readonly string[] = ["investigate_signals"];

export const ROLE_CATALOG: Record<string, readonly string[]> = {
  compliance_officer: ["freeze_user", "manage_aml_cases", "manage_disputes", "manage_risk_flags", "review_kyc"],
  compliance_investigation: ["manage_aml_cases", "manage_risk_flags", "resolve_fraud", "review_kyc", "review_str", "view_audit_health", "view_financial_trace", "view_sensitive_identity", "review_identity_conflicts", "review_account_recovery", "view_retention"],
  finance_reconciliation: ["investigate_audit_discrepancies", "manage_finance_inputs", "release_withdrawal", "resolve_chargebacks", "reverse_transactions", "view_audit_health", "view_financial_trace", "manage_provider_reconciliation", "view_money_integrity"],
  operations: ["flag_transactions", "manage_disputes", "manage_support", "view_audit_health", "view_financial_trace", "manage_broadcasts", "migrate_group", "seed_group"],
  read_only_auditor: ["view_audit_health", "view_financial_trace", "view_retention", "view_money_integrity", "view_decisions"],
  risk_officer: ["freeze_user", "manage_aml_cases", "manage_risk_flags", "manage_risk_policies", "manage_system", "resolve_fraud", "reverse_transactions", "view_decisions", "review_ai_findings", "correct_failure_attribution"],
  support_admin: ["flag_transactions", "freeze_group", "manage_disputes", "manage_support", "resolve_chargebacks"],
};

/** Held only through the founder_owner break-glass role (wildcard), because no second person exists to share them. */
export const FOUNDER_ONLY: readonly string[] = [
  "manage_admins", "manage_fees", "manage_referral_policies", "manage_system_state", "dissolve_group", "remove_member", "log_actions", "dev_tools",
  "manage_retention", "manage_legal_holds", "approve_erasure",
];
