-- Layer 15 review — the central finding. financial_metrics, user_metrics,
-- community_metrics, and trust_metrics have ALL been completely empty (0
-- rows, confirmed live) since inception, cascading into their 4
-- *_intelligence tables also being permanently empty (each generate*
-- Intelligence() function reads its metrics table first and returns
-- immediately if empty). Root cause: the original schema defined plain
-- indexes (`create index idx_x_org_date on x(org_id, date_bucket)`) where
-- the code's `.upsert(..., { onConflict: "..." })` calls needed a real
-- UNIQUE constraint on those exact columns. A plain index doesn't satisfy
-- ON CONFLICT — every upsert has been throwing 42P10 and returning via the
-- catch-and-log path, forever. Same bug class as the settlement_states fix
-- (Wallet & Ledger pass) and the liquidity_metrics fix (Treasury pass) — this
-- is the third and largest occurrence, since it affects literally every
-- daily business KPI and every insight generated from them.
--
-- 0 rows in all four tables (confirmed live before writing this), so no
-- dedup is needed before adding the constraints.

ALTER TABLE financial_metrics
  ADD CONSTRAINT financial_metrics_org_date_unique UNIQUE (org_id, date_bucket);

ALTER TABLE user_metrics
  ADD CONSTRAINT user_metrics_org_date_unique UNIQUE (org_id, date_bucket);

ALTER TABLE community_metrics
  ADD CONSTRAINT community_metrics_group_date_unique UNIQUE (group_id, date_bucket);

ALTER TABLE trust_metrics
  ADD CONSTRAINT trust_metrics_user_date_unique UNIQUE (user_id, date_bucket);
