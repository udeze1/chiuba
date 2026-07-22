-- Layer 21 (Maintenance Mode System) production-readiness review, 2026-07-22.
--
-- system_state, state_events, and state_history already existed live —
-- maintenanceMode.ts has depended on them since Layer 21 was first built —
-- but had NO tracked migration anywhere in this repo, same "untracked
-- baseline" pattern already closed for Layer 20 (20260809) and Operational
-- Intelligence (20260810b). Tracked here as they actually exist live,
-- confirmed via direct introspection — NOT the literal column/enum shapes
-- from a separately-supplied spec draft, which used different names
-- (previous_state/new_state instead of from_state/to_state on state_history;
-- source_layer/description/severity instead of from_state/to_state/message
-- on state_events) and a completely different value set for current_state
-- ('active'/'maintenance'/'degraded'/'emergency' lowercase vs the live,
-- real 'NORMAL'/'MAINTENANCE'/'DEGRADED'/'EMERGENCY' uppercase CHECK). The
-- live uppercase values are what's actually enforced by
-- system_state_current_state_check and are authoritative here — this
-- migration documents reality, it does not re-derive it from that draft.
--
-- Central finding this pass: maintenanceMode.ts's code had been using the
-- WRONG value set (lowercase, and "active" instead of "NORMAL") against this
-- real constraint since it was written — every transitionState() call had
-- been failing since day one. Confirmed live before the fix: system_state
-- held exactly one row (the original 2026-06-20 seed, 'NORMAL', never
-- updated since), and state_history/state_events both had ZERO rows, ever.
-- Fixed in application code (backend/src/lib/maintenanceMode.ts) — this
-- migration only tracks the schema, already correct and untouched here.
--
-- Everything below is IF NOT EXISTS / DROP-then-CREATE — safe to run against
-- the already-provisioned live database (no-ops there) and sufficient to
-- stand up a fresh environment identically.

CREATE TABLE IF NOT EXISTS system_state (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  current_state TEXT NOT NULL CHECK (
    current_state IN ('NORMAL', 'DEGRADED', 'MAINTENANCE', 'EMERGENCY')
  ),
  reason        TEXT,
  changed_by    UUID REFERENCES auth.users(id),
  created_at    TIMESTAMPTZ DEFAULT NOW(),
  updated_at    TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS state_events (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_type    TEXT NOT NULL,
  from_state    TEXT,
  to_state      TEXT,
  triggered_by  UUID REFERENCES auth.users(id),
  message       TEXT,
  metadata      JSONB,
  created_at    TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS state_history (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  from_state        TEXT,
  to_state          TEXT NOT NULL,
  changed_by        UUID REFERENCES auth.users(id),
  reason            TEXT,
  duration_seconds  INTEGER,
  metadata          JSONB,
  created_at        TIMESTAMPTZ DEFAULT NOW()
);

-- ── Indexes ──────────────────────────────────────────────────────────────────

CREATE INDEX IF NOT EXISTS idx_system_state_current ON system_state(current_state);
CREATE INDEX IF NOT EXISTS idx_state_events_type ON state_events(event_type);
CREATE INDEX IF NOT EXISTS idx_state_events_created ON state_events(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_state_history_to_state ON state_history(to_state);
CREATE INDEX IF NOT EXISTS idx_state_history_created ON state_history(created_at DESC);

-- ── RLS ──────────────────────────────────────────────────────────────────────
-- Real, live gap found this pass: state_events and state_history had RLS
-- enabled but ZERO policies of any kind — not a security hole (default-deny
-- for anon/authenticated, and service_role bypasses RLS entirely regardless
-- of policies), but real drift from system_state's own already-correct
-- backend_service_role + *_service_only pair. Closed for consistency and so
-- a fresh environment matches system_state's pattern from the start.

ALTER TABLE system_state ENABLE ROW LEVEL SECURITY;
ALTER TABLE state_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE state_history ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS system_state_service_only ON system_state;
CREATE POLICY system_state_service_only
ON system_state FOR ALL
USING (auth.role() = 'service_role')
WITH CHECK (auth.role() = 'service_role');

DROP POLICY IF EXISTS backend_service_role ON system_state;
CREATE POLICY backend_service_role
ON system_state FOR ALL
TO service_role
USING (true)
WITH CHECK (true);

DROP POLICY IF EXISTS state_events_service_only ON state_events;
CREATE POLICY state_events_service_only
ON state_events FOR ALL
USING (auth.role() = 'service_role')
WITH CHECK (auth.role() = 'service_role');

DROP POLICY IF EXISTS backend_service_role ON state_events;
CREATE POLICY backend_service_role
ON state_events FOR ALL
TO service_role
USING (true)
WITH CHECK (true);

DROP POLICY IF EXISTS state_history_service_only ON state_history;
CREATE POLICY state_history_service_only
ON state_history FOR ALL
USING (auth.role() = 'service_role')
WITH CHECK (auth.role() = 'service_role');

DROP POLICY IF EXISTS backend_service_role ON state_history;
CREATE POLICY backend_service_role
ON state_history FOR ALL
TO service_role
USING (true)
WITH CHECK (true);

-- Belt-and-suspenders against anon/authenticated (who already have zero
-- other policies and thus zero access) — kept because the original spec
-- calls for it explicitly and it costs nothing.
DROP POLICY IF EXISTS state_history_no_update ON state_history;
CREATE POLICY state_history_no_update
ON state_history FOR UPDATE
USING (false);

DROP POLICY IF EXISTS state_history_no_delete ON state_history;
CREATE POLICY state_history_no_delete
ON state_history FOR DELETE
USING (false);

-- ── Immutability trigger ─────────────────────────────────────────────────────
-- The real guarantee: RLS's *_no_update/*_no_delete policies above only bind
-- the `public` role — service_role (what the backend actually authenticates
-- as) bypasses RLS entirely and would still be able to UPDATE/DELETE through
-- those policies alone. Same gap, same fix as ledger_entries' own
-- immutability trigger (migration 20260724) — a BEFORE trigger fires
-- regardless of role or RLS policy.

CREATE OR REPLACE FUNCTION public.prevent_state_history_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'state_history is immutable — % is not permitted on any row (attempted on id=%)',
    TG_OP, COALESCE(OLD.id, NULL);
END;
$$;

DROP TRIGGER IF EXISTS trg_prevent_state_history_mutation ON public.state_history;

CREATE TRIGGER trg_prevent_state_history_mutation
  BEFORE UPDATE OR DELETE ON public.state_history
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_state_history_mutation();

-- ── Initial state record ─────────────────────────────────────────────────────
-- Already live (seeded 2026-06-20) — this INSERT is a no-op guard only, for
-- a genuinely fresh environment.

INSERT INTO system_state (current_state, reason)
SELECT 'NORMAL', 'System initialized'
WHERE NOT EXISTS (SELECT 1 FROM system_state);
