-- Obligation & Intent Intelligence (Phase 2, Tasks 19/23)
--
-- Strictly separates three kinds of intelligence, per the approved task map:
--   OBSERVED FACT      — group_cycle_contributions (existing, frozen, reused as-is)
--   INFERRED INTENT    — inferred_recurring_obligations / inferred_obligation_fulfillments (this file)
--   DECLARED INTENT    — declared_intents (this file, schema stub, not wired to any route)
-- Inferred rows are never presented as user-stated fact; declared rows are
-- never inferred from behavior. Same RLS shape as every other intelligence table.

CREATE TABLE inferred_recurring_obligations (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id             uuid NOT NULL REFERENCES auth.users(id),
  transaction_type    text NOT NULL,
  pattern_key         text NOT NULL,
  first_observed_at   timestamptz NOT NULL,
  last_observed_at    timestamptz NOT NULL,
  occurrence_count    integer NOT NULL DEFAULT 0,
  avg_interval_days   numeric,
  interval_variance_days numeric,
  expected_amount_avg numeric,
  next_expected_date  date,
  confidence          text NOT NULL DEFAULT 'low' CHECK (confidence IN ('low','moderate','high')),
  status              text NOT NULL DEFAULT 'active' CHECK (status IN ('active','dormant')),
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, pattern_key)
);

CREATE INDEX idx_inferred_obligations_user ON inferred_recurring_obligations (user_id);
CREATE INDEX idx_inferred_obligations_next_expected ON inferred_recurring_obligations (next_expected_date);

CREATE TABLE inferred_obligation_fulfillments (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  obligation_id      uuid NOT NULL REFERENCES inferred_recurring_obligations(id),
  transaction_id     uuid NOT NULL UNIQUE REFERENCES transactions(id),
  expected_date      date,
  actual_date        timestamptz NOT NULL,
  timing_classification text,
  amount_variance_pct numeric,
  created_at         timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_inferred_fulfillments_obligation ON inferred_obligation_fulfillments (obligation_id);

-- Declared intent (Task 23) — schema stub only. Not read or written by any
-- route/UI in this pass; reserved for a future explicit "this money is for
-- X" user-facing feature. References transactions directly (not any
-- Phase-1-only table) so it stays valid regardless of Phase 1/2 sequencing.
CREATE TABLE declared_intents (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id          uuid NOT NULL REFERENCES auth.users(id),
  transaction_id   uuid REFERENCES transactions(id),
  declared_purpose text NOT NULL,
  declared_amount  numeric,
  target_date      date,
  status           text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','fulfilled','abandoned')),
  source           text NOT NULL DEFAULT 'user_declared',
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_declared_intents_user ON declared_intents (user_id);

ALTER TABLE inferred_recurring_obligations ENABLE ROW LEVEL SECURITY;
ALTER TABLE inferred_obligation_fulfillments ENABLE ROW LEVEL SECURITY;
ALTER TABLE declared_intents ENABLE ROW LEVEL SECURITY;

CREATE POLICY backend_service_role ON inferred_recurring_obligations FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY inferred_obligations_select_service_only ON inferred_recurring_obligations FOR SELECT USING (auth.role() = 'service_role');
CREATE POLICY inferred_obligations_insert_service_only ON inferred_recurring_obligations FOR INSERT WITH CHECK (auth.role() = 'service_role');
CREATE POLICY inferred_obligations_update_service_only ON inferred_recurring_obligations FOR UPDATE USING (auth.role() = 'service_role');
CREATE POLICY inferred_obligations_no_delete ON inferred_recurring_obligations FOR DELETE USING (false);

CREATE POLICY backend_service_role ON inferred_obligation_fulfillments FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY inferred_fulfillments_select_service_only ON inferred_obligation_fulfillments FOR SELECT USING (auth.role() = 'service_role');
CREATE POLICY inferred_fulfillments_insert_service_only ON inferred_obligation_fulfillments FOR INSERT WITH CHECK (auth.role() = 'service_role');
CREATE POLICY inferred_fulfillments_update_service_only ON inferred_obligation_fulfillments FOR UPDATE USING (auth.role() = 'service_role');
CREATE POLICY inferred_fulfillments_no_delete ON inferred_obligation_fulfillments FOR DELETE USING (false);

CREATE POLICY backend_service_role ON declared_intents FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY declared_intents_select_service_only ON declared_intents FOR SELECT USING (auth.role() = 'service_role');
CREATE POLICY declared_intents_insert_service_only ON declared_intents FOR INSERT WITH CHECK (auth.role() = 'service_role');
CREATE POLICY declared_intents_update_service_only ON declared_intents FOR UPDATE USING (auth.role() = 'service_role');
CREATE POLICY declared_intents_no_delete ON declared_intents FOR DELETE USING (false);
