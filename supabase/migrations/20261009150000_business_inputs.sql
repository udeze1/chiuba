-- Business inputs the dashboard cannot know on its own. Until someone enters
-- them, the metrics that depend on them show "Awaiting business input" instead
-- of a made-up number (docs/CHiUBA_DASHBOARD_METRIC_INVENTORY.md categories 4, 5, 10).
--
--   company_financials  one row per calendar month: company cash, operating
--                       expenses, and the plan (forecast) for revenue/expenses.
--                       Company cash is NOT customer wallet money.
--   marketing_spend     money spent to acquire users, per period and channel.
--   provider_cost_rates what the payment provider charges CHiUBA per transaction
--                       type: a fixed fee plus a percentage of the amount.
--                       A negative value means commission earned.
--
-- Written only through the admin API (permission manage_finance_inputs), which
-- audits every change in admin_actions. Service-role only.

CREATE TABLE IF NOT EXISTS company_financials (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  month               date NOT NULL UNIQUE CHECK (month = date_trunc('month', month)::date),
  cash_balance        numeric(16,2),
  operating_expenses  numeric(16,2) CHECK (operating_expenses IS NULL OR operating_expenses >= 0),
  forecast_revenue    numeric(16,2) CHECK (forecast_revenue IS NULL OR forecast_revenue >= 0),
  forecast_expenses   numeric(16,2) CHECK (forecast_expenses IS NULL OR forecast_expenses >= 0),
  notes               text,
  entered_by          uuid,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS marketing_spend (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  period_start  date NOT NULL,
  period_end    date NOT NULL CHECK (period_end >= period_start),
  channel       text NOT NULL DEFAULT 'all',
  amount        numeric(16,2) NOT NULL CHECK (amount >= 0),
  notes         text,
  entered_by    uuid,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_marketing_spend_period ON marketing_spend (period_start, period_end);

CREATE TABLE IF NOT EXISTS provider_cost_rates (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider          text NOT NULL DEFAULT 'vfd',
  transaction_type  text NOT NULL,
  fixed_fee         numeric(12,2) NOT NULL DEFAULT 0 CHECK (fixed_fee BETWEEN -100000 AND 100000),
  percent_fee       numeric(7,4)  NOT NULL DEFAULT 0 CHECK (percent_fee BETWEEN -100 AND 100),
  effective_from    date NOT NULL DEFAULT current_date,
  notes             text,
  entered_by        uuid,
  created_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (provider, transaction_type, effective_from)
);

ALTER TABLE company_financials  ENABLE ROW LEVEL SECURITY;
ALTER TABLE marketing_spend     ENABLE ROW LEVEL SECURITY;
ALTER TABLE provider_cost_rates ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS backend_service_role ON company_financials;
DROP POLICY IF EXISTS backend_service_role ON marketing_spend;
DROP POLICY IF EXISTS backend_service_role ON provider_cost_rates;
CREATE POLICY backend_service_role ON company_financials  FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY backend_service_role ON marketing_spend     FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY backend_service_role ON provider_cost_rates FOR ALL TO service_role USING (true) WITH CHECK (true);
