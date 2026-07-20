-- Layer 16 review — only one role ("Superadmin", {"*": true}) existed live.
-- The schema's own comment names 4 roles (super_admin, support_admin,
-- compliance_officer, risk_officer); only the first existed as real data.
-- Seeds the other 3 with a reasonable starter permission set matching the
-- taxonomy documented in admin.ts's header comment. This is a starting
-- point, not a fixed policy — refine via the already-real POST /admin/roles
-- endpoint (now correctly gated behind manage_admins) to match your actual
-- team structure. See docs/RECOMMENDATIONS.md.

INSERT INTO admin_roles (org_id, name, permissions)
SELECT '94b405cd-2136-4a48-8535-5128f681dd0c', 'support_admin', '{
  "manage_disputes": true,
  "flag_transactions": true,
  "freeze_group": true
}'::jsonb
WHERE NOT EXISTS (
  SELECT 1 FROM admin_roles WHERE org_id = '94b405cd-2136-4a48-8535-5128f681dd0c' AND name = 'support_admin'
);

INSERT INTO admin_roles (org_id, name, permissions)
SELECT '94b405cd-2136-4a48-8535-5128f681dd0c', 'compliance_officer', '{
  "review_kyc": true,
  "manage_aml_cases": true,
  "manage_disputes": true,
  "manage_risk_flags": true,
  "freeze_user": true
}'::jsonb
WHERE NOT EXISTS (
  SELECT 1 FROM admin_roles WHERE org_id = '94b405cd-2136-4a48-8535-5128f681dd0c' AND name = 'compliance_officer'
);

INSERT INTO admin_roles (org_id, name, permissions)
SELECT '94b405cd-2136-4a48-8535-5128f681dd0c', 'risk_officer', '{
  "manage_risk_policies": true,
  "resolve_fraud": true,
  "manage_aml_cases": true,
  "manage_risk_flags": true,
  "reverse_transactions": true,
  "freeze_user": true
}'::jsonb
WHERE NOT EXISTS (
  SELECT 1 FROM admin_roles WHERE org_id = '94b405cd-2136-4a48-8535-5128f681dd0c' AND name = 'risk_officer'
);
