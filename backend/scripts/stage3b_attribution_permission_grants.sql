-- Stage 3B D1 (2026-11-04): explicit attribution permission grant, applied to Chiuba-dev (pjvspgmciblnmmulkena) ONLY. A DATA change, deliberately NOT a migration.
-- confirm_failure_attribution -> risk_officer only (independent of the compliance/support roles that handle the underlying cases). Checked with hasExplicitPermission: wildcard roles do NOT satisfy it.
-- record_failure_cause and resolve_attribution_conflict are NOT granted to anyone: no role is designated yet (founder decision pending). Rollback: remove the key from risk_officer.
UPDATE public.admin_roles SET permissions = permissions || '{"confirm_failure_attribution": true}'::jsonb WHERE name = 'risk_officer' AND NOT (permissions ? 'confirm_failure_attribution');
