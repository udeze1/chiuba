-- Layer 15 — Analytics & Intelligence: architectural extensions.
-- Product Analytics, Experiment Analytics, Prediction Intelligence.
--
-- All new tables follow the same RLS convention already live on every other
-- Layer 15 table (confirmed via pg_policies before writing this): a
-- 'backend_service_role' policy (role=service_role, USING(true)) for the
-- Node.js backend, plus an 'org access only' policy (role=public) matching
-- the JWT-claims org_id pattern the original schema used.

-- =====================================================
-- PRODUCT ANALYTICS
-- =====================================================
-- Reuses the existing analytics_events table as raw ingest
-- (source_layer='product') — no parallel event store. These tables are the
-- daily aggregation layer only, same role financial_metrics/user_metrics
-- play for their own domains.

create table product_funnels (
    id uuid primary key default gen_random_uuid(),
    name text not null unique,
    description text,
    steps jsonb not null, -- ordered [{step_order, event_type, label}]
    is_active boolean default true,
    created_at timestamptz default now()
);

alter table product_funnels enable row level security;
create policy "backend_service_role" on product_funnels for all to service_role using (true);

create table product_metrics (
    id uuid primary key default gen_random_uuid(),
    org_id uuid not null,
    date_bucket date not null,

    metric_type text not null,   -- 'screen_view' | 'feature_use'
    dimension_key text not null, -- screen_name or feature_name

    event_count int default 0,
    unique_users int default 0,

    created_at timestamptz default now(),
    unique (org_id, date_bucket, metric_type, dimension_key)
);

create index idx_product_metrics_org_date on product_metrics (org_id, date_bucket);
create index idx_product_metrics_dimension on product_metrics (metric_type, dimension_key);

alter table product_metrics enable row level security;
create policy "backend_service_role" on product_metrics for all to service_role using (true);
create policy "org access only" on product_metrics for select using (
    org_id = (current_setting('request.jwt.claims', true)::json->>'org_id')::uuid
);

create table product_funnel_metrics (
    id uuid primary key default gen_random_uuid(),
    org_id uuid not null,
    date_bucket date not null,

    funnel_id uuid not null references product_funnels(id),
    step_order int not null,
    step_label text,

    entered_count int default 0,
    completed_count int default 0,
    drop_off_count int default 0,

    created_at timestamptz default now(),
    unique (org_id, date_bucket, funnel_id, step_order)
);

create index idx_product_funnel_metrics_funnel on product_funnel_metrics (funnel_id, date_bucket);

alter table product_funnel_metrics enable row level security;
create policy "backend_service_role" on product_funnel_metrics for all to service_role using (true);
create policy "org access only" on product_funnel_metrics for select using (
    org_id = (current_setting('request.jwt.claims', true)::json->>'org_id')::uuid
);

-- =====================================================
-- EXPERIMENT ANALYTICS
-- =====================================================
-- Registry + attribution only. No experiment exists yet — this is
-- provisioned-ahead-of-need infrastructure, same category as the `reward`/
-- `interest`/`refund` transaction types: the engine is ready, nothing uses
-- it until a real experiment is created and a feature is actually flagged.

create table experiments (
    id uuid primary key default gen_random_uuid(),
    name text not null unique,
    description text,
    status text not null default 'draft', -- draft | running | completed | archived
    variants jsonb not null,              -- [{key, weight}], weights sum to 100
    started_at timestamptz,
    ended_at timestamptz,
    created_at timestamptz default now()
);

alter table experiments enable row level security;
create policy "backend_service_role" on experiments for all to service_role using (true);

create table experiment_assignments (
    id uuid primary key default gen_random_uuid(),
    experiment_id uuid not null references experiments(id),
    user_id uuid not null,
    variant_key text not null,
    assigned_at timestamptz default now(),
    unique (experiment_id, user_id)
);

create index idx_experiment_assignments_experiment on experiment_assignments (experiment_id);

alter table experiment_assignments enable row level security;
create policy "backend_service_role" on experiment_assignments for all to service_role using (true);

create table experiment_results (
    id uuid primary key default gen_random_uuid(),
    org_id uuid not null,
    experiment_id uuid not null references experiments(id),
    variant_key text not null,
    date_bucket date not null,

    participants int default 0,
    conversions int default 0,
    conversion_rate numeric default 0,

    created_at timestamptz default now(),
    unique (experiment_id, variant_key, date_bucket)
);

create index idx_experiment_results_experiment on experiment_results (experiment_id, date_bucket);

alter table experiment_results enable row level security;
create policy "backend_service_role" on experiment_results for all to service_role using (true);
create policy "org access only" on experiment_results for select using (
    org_id = (current_setting('request.jwt.claims', true)::json->>'org_id')::uuid
);

-- =====================================================
-- PREDICTION INTELLIGENCE
-- =====================================================
-- Generic prediction log — any layer can record a prediction it made and,
-- once ground truth is known, resolve it against the real outcome.
-- "Model learning history" is deliberately NOT a separate table — it's an
-- accuracy-over-time query against this same table (group by date), same
-- "don't duplicate state" principle applied everywhere else in Layer 15.

create table predictions (
    id uuid primary key default gen_random_uuid(),
    org_id uuid not null,

    prediction_type text not null, -- e.g. 'free_rider_risk'
    entity_type text not null,     -- e.g. 'user'
    entity_id uuid not null,

    predicted_value text not null, -- what was predicted (short label)
    confidence_score numeric,

    predicted_at timestamptz default now(),
    resolves_at timestamptz,       -- when we expect to know the real outcome (nullable)

    actual_outcome text,           -- null until resolved
    resolved_at timestamptz,
    was_accurate boolean,          -- null until resolved

    created_at timestamptz default now()
);

create index idx_predictions_type_date on predictions (prediction_type, predicted_at);
create index idx_predictions_entity on predictions (entity_type, entity_id);
create index idx_predictions_unresolved on predictions (prediction_type) where resolved_at is null;

alter table predictions enable row level security;
create policy "backend_service_role" on predictions for all to service_role using (true);
create policy "org access only" on predictions for select using (
    org_id = (current_setting('request.jwt.claims', true)::json->>'org_id')::uuid
);
