-- Layer 20 review — the /system/* mutating routes (POST /system/events,
-- PATCH /system/events/:id/status, POST /system/risk-clusters/detect,
-- PATCH /system/risk-clusters/:id/resolve, POST /system/metrics/compute,
-- POST /system/intelligence/run) had no permission gate beyond requireAdmin
-- — same class of hole the Layer 16 permission taxonomy was built to close,
-- just in a route file (index.ts) that pass didn't touch. Now gated behind
-- a new "manage_system" key (backend/src/routes/admin.ts header comment).
--
-- Grants it to risk_officer (already holds manage_risk_policies,
-- resolve_fraud, manage_aml_cases, manage_risk_flags — system health and
-- risk-cluster resolution fits the same risk-oversight remit) and
-- super_admin's existing "*": true already covers it. Starter mapping, not
-- a fixed policy — same caveat as the original seed migration.

UPDATE admin_roles
SET permissions = permissions || '{"manage_system": true}'::jsonb
WHERE org_id = '94b405cd-2136-4a48-8535-5128f681dd0c'
  AND name = 'risk_officer'
  AND NOT (permissions ? 'manage_system');
