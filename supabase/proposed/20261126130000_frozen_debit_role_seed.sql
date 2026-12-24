-- PROPOSED (2026-11-22, Day 78), A1: NOT applied. DATA seed of the dedicated least-privilege role. It creates ONE role holding ONLY the protected key and assigns NOBODY. Assigning named individuals is a separate founder-controlled database operation (never through the API; lib/frozenDebitAuthority.ts refuses).
-- No wildcard, no other permission, no inheritance. Idempotent. Rollback: delete the role row only while no administrator is assigned to it.
INSERT INTO public.admin_roles (org_id, name, permissions)
SELECT org_id, 'Frozen Debit Authoriser', '{"authorise_frozen_debit": true}'::jsonb FROM (SELECT DISTINCT org_id FROM public.admin_roles) o
WHERE NOT EXISTS (SELECT 1 FROM public.admin_roles WHERE name = 'Frozen Debit Authoriser');
