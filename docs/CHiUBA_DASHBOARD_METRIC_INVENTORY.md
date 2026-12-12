# CHiUBA Dashboard — Metric Inventory

**Created:** 2026-10-09 · **Last updated:** 2026-10-09 (end of the Phase 1–8 build). **Status of the whole inventory: NOT COMPLETE.** Every metric below is either implemented in the dashboard or explicitly shown as unavailable with its reason. Nothing may be removed.
**Companion:** `docs/CHiUBA_OPERATIONAL_DASHBOARD_PRODUCTION_READINESS.md` (blockers and open work).

CHiUBA is group-savings-first. Group is a first-class dimension wherever a metric can be measured per group.

## How to read the status columns

Every metric has six independent statuses. **Captured** is Yes for every row below (the requirement is recorded). The other columns:

| Column | Meaning |
|---|---|
| **Src** | Source verified. **Y** = I read the code/schema and confirmed the table holds the data; **P** = partly (see note); **N** = no source exists; **?** = not yet checked. "Verified" means read in code or schema, not that live production data was inspected. |
| **Calc** | **Y** = implemented and correct. **~** = implemented, approximate or partial (see the note on the metric). **Y*** = implemented and live as soon as its business input is entered; shows Unavailable until then. **N** = cannot be calculated (no data exists or is recorded). |
| **UI** | Displayed in the dashboard (Business, or the Command Center). **Y** = a card or table shows it; **Y (shows why)** = the card is shown as Unavailable with the reason; **Y (table)** = shown in a breakdown table; **Y (role-gated)** = only for roles allowed to see it. |
| **Test** | **Y** = covered by the automated category tests (valid status, definition, source, a reason whenever a value is unknown) and the SQL/pure-maths tests. **Y+** = additionally cross-checked against an independent calculation from raw tables. |
| **Blk** | **B input** = waiting for finance/marketing/provider figures to be entered under Business, Inputs. **B instrumentation** = the system does not record the underlying fact yet. **B data** = no source data. **Df** = deferred until enough history exists. **-** = not blocked. |

Phase numbers refer to the dashboard closure phases (0 foundation … 8 business intelligence). Reporting frequency, where not stated, is daily rollup with weekly/monthly/annual aggregation derived from the daily rows. Annual views are only valid back to the first reliably recorded day; there is no verified historical completeness.

## Where metrics are shown

The Business section (Overview and ten category pages) shows every metric below with its value, change against the previous period, a status (Verified, Partial, Provisional, Unavailable) and, on demand, its definition and source. The Command Center (Overview page) shows operational health. Missing or stale data shows as Unknown or Unavailable, never as a healthy value or zero.

## Definitions decided or proposed

| Term | Definition | Status |
|---|---|---|
| Gross revenue | Credits to the `chiuba_operating` ledger account that belong to successful `fee` transactions. | **Applied** in the daily rollup and `ops_revenue`; cross-checked against raw ledger rows in tests. |
| Net revenue | Gross revenue minus fee refunds; provider costs are shown separately and, once the provider fee schedule is entered, give gross profit and margin. | **Applied**; shows Provisional until every transaction type that moved money has a provider rate. |
| TPV (gross money movement) | Successful `deposit`, `withdrawal`, `transfer`, `contribution`, `payout`, `airtime`, `data`, `bill`. Excludes `fee`, `fee_reversal`, `reversal`, `refund`, `reward`, `emergency_fund_*`, `suspense_credit`: consequences of a movement or internal bookkeeping, not new customer money. | **Applied** in the daily rollup (`lib/tpv.ts`) and in the SQL used by the Business view (`ops_tpv_types()`); a test keeps the two identical. Decided by engineering 2026-10-09 (R-02 closed). |
| Active user | Made at least one SUCCESSFUL TPV-type transaction in the window (DAU 24h, WAU 7d, MAU 30d). Financial activity, not app opens. | **Applied** (`ops_user_activity`). |
| Activated user | First successful wallet funding (a successful `deposit`) falls in the period. Read from the transaction record, not a UI event. | **Applied** (`ops_growth`). Decided 2026-10-09 (R-05 closed). |
| Active group | `status = 'active'` AND at least one contribution paid in the last 30 days. | **Applied** (`ops_group_summary`). Decided 2026-10-09 (R-05 closed). |
| Contribution on time | `group_cycle_contributions.status` in (`paid_early`, `paid_on_time`); late = `paid_late`; missed = `missed`; `recovered` counted separately. | Exists in schema. |
| Day boundary | Africa/Lagos (WAT), as in `analytics.ts`. | Existing. |

## 1. Growth

| # | Metric | Definition / source | Src | Calc | UI | Test | Blk | Phase |
|---|---|---|---|---|---|---|---|---|
| 1.1 | Total registered users | count of `profiles` | Y | Y | Y | Y | - | 8 |
| 1.2 | New users | `user_metrics.new_users` (profiles created per WAT day) | Y | Y | Y | Y+ | - | 8 |
| 1.3 | Verified users | profiles past KYC tier threshold; tier/verification timestamps not yet checked | P | Y | Y | Y | - | 8 |
| 1.4 | Activated users | undefined (see Definitions) | Y | Y | Y | Y | - | 8 |
| 1.5 | DAU | `user_metrics.active_users` = distinct initiators of successful transactions that day | Y | Y | Y | Y | - | 8 |
| 1.6 | WAU | distinct successful-transaction initiators over 7 days | Y | Y | Y | Y | - | 8 |
| 1.7 | MAU | same over 30 days | Y | Y | Y | Y | - | 8 |
| 1.8 | New groups | count of `groups` by `created_at` (test groups `ZZ_TEST*` must be excluded) | Y | Y | Y | Y | - | 8 |
| 1.9 | Active groups | undefined (see Definitions) | Y | Y | Y | Y | - | 8 |
| 1.10 | Users per active group | `group_members` active ÷ active groups | Y | Y | Y | Y | - | 8 |
| 1.11 | Group activation rate | undefined | Y | Y | Y | Y | - | 8 |
| 1.12 | User growth rate | period-over-period of 1.2 / 1.1 | Y | Y | Y | Y | - | 8 |
| 1.13 | Group growth rate | period-over-period of 1.8 | Y | Y | Y | Y | - | 8 |
| 1.14 | Geographic / market growth | no reliable location/market column on profiles found | N | N | Y (shows why) | Y | B data | 8 |

## 2. Engagement / product usage

| # | Metric | Definition / source | Src | Calc | UI | Test | Blk | Phase |
|---|---|---|---|---|---|---|---|---|
| 2.1 | % users who fund a wallet | users with a successful `deposit` ÷ registered | Y | Y | Y | Y | - | 8 |
| 2.2 | % with first transaction | users with ≥1 successful transaction ÷ registered | Y | Y | Y | Y | - | 8 |
| 2.3 | Time to first transaction | first success `created_at` − `profiles.created_at` | Y | Y | Y | Y | - | 8 |
| 2.4 | Transactions per active user | `financial_metrics.transaction_count` ÷ `user_metrics.active_users` | Y | Y | Y | Y | - | 8 |
| 2.5 | Contribution frequency | contributions per member per cycle, `group_cycle_contributions` | Y | Y | Y | Y | - | 8 |
| 2.6 | Average contribution | mean contribution amount | Y | Y | Y | Y | - | 8 |
| 2.7 | Repeat transaction rate | users with ≥2 successful transactions ÷ users with ≥1 | Y | Y | Y | Y | - | 8 |
| 2.8 | Weekly/monthly active transacting users | = 1.6 / 1.7 | Y | Y | Y | Y | - | 8 |
| 2.9 | Group participation rate | members who contributed this cycle ÷ members due | Y | Y | Y | Y | - | 8 |
| 2.10 | Group cycle completion rate | completed `group_cycles` ÷ scheduled | P | Y | Y | Y | - | 8 |
| 2.11 | 7 / 30 / 60 / 90-day retention | cohort of signups, active in day-N window. No stored cohort table. | P | Y | Y (table) | Y | Df | 8 |
| 2.12 | Churn | `user_metrics.churned_users` (active profiles with no success in 30 days). Query loads all profiles and 30-day transactions into memory (does not scale). | Y | Y | Y | Y | - | 8 |
| 2.13 | Cohort retention | needs signup-cohort × period table | P | Y | Y (table) | Y | Df | 8 |

Product telemetry (`analytics_events`, `productAnalytics.ts`) exists, but only 3 backend emit sites were found and whether the mobile app feeds it is unverified (R-12). App opens are intentionally not a priority metric.

## 3. Money / scale

| # | Metric | Definition / source | Src | Calc | UI | Test | Blk | Phase |
|---|---|---|---|---|---|---|---|---|
| 3.1 | TPV | `financial_metrics.transaction_volume` currently sums **all** success types (30-day dev check: ₦85.0M, of which deposits ₦61.1M). Not a clean TPV. | Y | Y | Y | Y+ | - | 0/8 |
| 3.2 | Transaction count | `financial_metrics.transaction_count` (success rows; now paged, no 1,000 cap) | Y | Y | Y | Y+ | - | 0 |
| 3.3 | Average transaction value | 3.1 ÷ 3.2 on the clean TPV | Y | Y | Y | Y+ | - | 8 |
| 3.4 | Money inflows | success `deposit` volume | Y | Y | Y | Y | - | 8 |
| 3.5 | Money outflows | success `withdrawal` volume | Y | Y | Y | Y | - | 8 |
| 3.6 | Group contribution volume | `financial_metrics.rosca_contributions` (`savings_contributions` is a duplicate of it) | Y | Y | Y | Y | - | 8 |
| 3.7 | Group payout volume | success `payout` volume; no stored column | Y | Y | Y | Y | - | 8 |
| 3.8 | Average wallet balance | `accounts` (customer wallets) | Y | Y | Y | Y | - | 8 |
| 3.9 | Total customer balances | Σ customer-wallet `accounts.balance` (authoritative) | Y | Y | Y | Y | - | 8 |
| 3.10 | Total group balances | Σ group pool + emergency-fund `accounts.balance` (authoritative) | Y | Y | Y | Y | - | 8 |
| 3.11 | Money held / custody position | `treasury.ts` total float, available liquidity (frozen, hourly snapshots). External VFD side unverified. | P | ~ | Y | Y | - | 3 |
| 3.12 | Volume by product | split of 3.1 by transaction type | Y | Y | Y (table) | Y | - | 8 |
| 3.13 | Volume by user cohort | needs cohorts | P | N | Y (shows why) | Y | B instrumentation | 8 |
| 3.14 | Volume by group | contribution/payout transactions by group | P | Y | Y (table) | Y | - | 8 |

## 4. Revenue

| # | Metric | Definition / source | Src | Calc | UI | Test | Blk | Phase |
|---|---|---|---|---|---|---|---|---|
| 4.1 | Gross revenue | ledger-backed (see Definitions). Dev check, last 30 days: ledger ₦4,700; old metric ₦244,700. The ₦240,000 gap was six synthetic `ZZT-DLW-*` fee rows with no ledger entries. | Y | Y | Y | Y+ | - | 0 |
| 4.2 | Net revenue | needs provider cost | N | Y* | Y | Y | B input | 8 |
| 4.3 | Revenue by product | fee transactions carry `metadata.reason` (e.g. `contribution_fee`) | P | Y | Y (table) | Y | - | 8 |
| 4.4 | Revenue by fee type | same | P | Y | Y | Y | - | 8 |
| 4.5 | Revenue per active user / ARPU | 4.1 ÷ active users | Y | Y | Y | Y | - | 8 |
| 4.6 | Take rate | 4.1 ÷ clean TPV | Y | Y | Y | Y | - | 8 |
| 4.7 | Gross profit | revenue − cost of service | N | Y* | Y | Y | B input | 8 |
| 4.8 | Gross margin | 4.7 ÷ 4.1 | N | Y* | Y | Y | B input | 8 |
| 4.9 | Net transaction margin | needs cost per transaction | N | Y* | Y | Y | B input | 8 |
| 4.10 | Payment/provider costs | **no column or table records VFD/provider cost** | N | Y* | Y | Y | B input | 8 |
| 4.11 | Revenue growth | period-over-period of 4.1 | Y | Y | Y | Y | - | 8 |
| 4.12 | Revenue concentration | share of revenue from top groups/users/fee types | P | ~ | Y | Y | - | 8 |

Revenue also moves through `chiuba_operating` debits (platform expenses: referral rewards, chargeback refunds, admin reversals funding). In the 30-day dev window those debits were ₦35,004 against ₦4,700 of fee credits, and the account balance was ₦-75,375. These are costs/incentives, not revenue reversals, and are not yet reported anywhere.

## 5. Unit economics

| # | Metric | Source | Src | Calc | UI | Test | Blk | Phase |
|---|---|---|---|---|---|---|---|---|
| 5.1 | CAC | needs marketing spend (none recorded) | N | Y* | Y | Y | B input | 8 |
| 5.2 | CAC by channel | needs spend and acquisition channel (not on `referrals` or `profiles`) | N | N | Y (shows why) | Y | B instrumentation | 8 |
| 5.3 | LTV | needs cohorts, revenue history and cost | N | Y* | Y | Y | B input | 8 |
| 5.4 | LTV:CAC | needs 5.1, 5.3 | N | Y* | Y | Y | B input | 8 |
| 5.5 | CAC payback | needs 5.1, margin | N | Y* | Y | Y | B input | 8 |
| 5.6 | Contribution margin per user | needs cost to serve | N | Y* | Y | Y | B input | 8 |
| 5.7 | Contribution margin per transaction | needs cost per transaction | N | Y* | Y | Y | B input | 8 |
| 5.8 | Contribution margin per group | revenue per group is derivable; cost is not | P | Y* | Y | Y | B input | 8 |
| 5.9 | Revenue per active user | = 4.5 | Y | Y | Y | Y | - | 8 |
| 5.10 | Cost to serve a user | needs cost allocation | N | Y* | Y | Y | B input | 8 |
| 5.11 | Cost to serve a transaction | needs provider cost | N | Y* | Y | Y | B input | 8 |

Displayed value for every row above until its input exists: **Awaiting business input** (never 0).

## 6. Transaction quality

| # | Metric | Definition / source | Src | Calc | UI | Test | Blk | Phase |
|---|---|---|---|---|---|---|---|---|
| 6.1 | Payment success rate | success ÷ all attempted rows in window. Now computed with count queries, so no row cap (`healthScoring.ts`). Denominator includes pending and reversed rows; proposed split into terminal-only vs all is open. | Y | Y | Y (table) | Y | - | 0 |
| 6.2 | Failure rate | failed ÷ attempted | Y | Y | Y (table) | Y | - | 8 |
| 6.3 | Pending rate | pending ÷ attempted | Y | Y | Y (table) | Y | - | 8 |
| 6.4 | Reversal rate | `financial_metrics.reversed_count` ÷ attempted | Y | Y | Y (table) | Y | - | 8 |
| 6.5 | Refund rate | `refund` transactions ÷ attempted | Y | Y | Y | Y | - | 8 |
| 6.6 | Avg completion time | `transactions` has no completed_at column (read: only `created_at`, `updated_at`); `transaction_attempts` may hold timings (not checked) | P | N | Y (shows why) | Y | B instrumentation | 6/8 |
| 6.7 | Provider failure rate | no provider call record exposed; provider in mock mode | N | Y | Y | Y | - | 6 |
| 6.8 | VFD latency | not recorded anywhere | N | Y | Y | Y | - | 6 |
| 6.9 | Duplicate-attempt rate | idempotency replays are handled but no counter is stored | N | N | Y (shows why) | Y | B instrumentation | 8 |
| 6.10 | Chargeback rate | `chargebacks` ÷ transactions | Y | Y | Y | Y | - | 8 |
| 6.11 | Failed transaction value | Σ failed `total_amount` | Y | Y | Y | Y | - | 8 |
| 6.12 | Money stuck / pending | reconciliation `stuck_pending` + `stranded_transaction_recovery` data | P | Y | Y | Y | - | 1/3 |

## 7. Risk / trust

| # | Metric | Source | Src | Calc | UI | Test | Blk | Phase |
|---|---|---|---|---|---|---|---|---|
| 7.1 | Fraud rate | `getFraudTrends` over `fraud_flags` | Y | Y | Y | Y | - | 8 |
| 7.2 | Fraud loss (₦) | `getPlatformRecoveryRate`; true loss definition not confirmed | P | N | Y (shows why) | Y | B instrumentation | 8 |
| 7.3 | AML cases | `aml_cases` | Y | Y | Y (role-gated) | Y | B instrumentation | 4 |
| 7.4 | STRs | STR reports in `admin.ts` | Y | Y | Y (role-gated) | Y | B instrumentation | 4 |
| 7.5 | Suspicious transaction rate | flagged ÷ transactions | P | ~ | Y | Y | - | 8 |
| 7.6 | Chargeback rate | = 6.10 | Y | Y | Y | Y | - | 8 |
| 7.7 | Default rate | `group_emergency_fund_debts` and missed contributions | Y | Y | Y | Y | - | 8 |
| 7.8 | Group missed-contribution rate | `group_cycle_contributions.status='missed'` ÷ due | Y | Y | Y | Y | - | 8 |
| 7.9 | Trust score distribution | `trust_metrics` / `trust_engine` (existing; no duplicate system) | Y | Y | Y | Y | - | 8 |
| 7.10 | Financial Identity coverage | users with a `financial_identity_snapshots` row ÷ users | Y | Y | Y | Y | - | 8 |
| 7.11 | Trust band movement (Emerging → Known → Trusted → Respected) | `trust_engine` has append-only history | Y | Y | Y (table) | Y | - | 8 |
| 7.12 | Trust → outcome correlation (default, retention, activity, balances) | history tables exist for trust, behaviour, group behaviour; the analysis is not built. With so little real-user history, a correlation now would be unreliable. | P | N | Y (shows why) | Y | B instrumentation | 8 (post-launch) |

## 8. Group economics (central)

| # | Metric | Source | Src | Calc | UI | Test | Blk | Phase |
|---|---|---|---|---|---|---|---|---|
| 8.1 | Active groups | = 1.9 | Y | Y | Y | Y | - | 8 |
| 8.2 | New groups | = 1.8 | Y | Y | Y | Y | - | 8 |
| 8.3 | Group activation rate | = 1.11 | Y | Y | Y | Y | - | 8 |
| 8.4 | Average group size | `group_members` | Y | Y | Y | Y | - | 8 |
| 8.5 | Total contribution volume | = 3.6 per group via `community_metrics` | Y | Y | Y | Y | - | 8 |
| 8.6 | Avg contribution per member | contributions ÷ members | Y | Y | Y | Y | - | 8 |
| 8.7 | Contribution frequency | = 2.5 | Y | Y | Y | Y | - | 8 |
| 8.8 | On-time contribution rate | `paid_early`+`paid_on_time` ÷ due | Y | Y | Y | Y | - | 8 |
| 8.9 | Missed contribution rate | `missed` ÷ due | Y | Y | Y | Y | - | 8 |
| 8.10 | Group completion rate | `group_cycles` outcomes | P | Y | Y | Y | - | 8 |
| 8.11 | Group retention / churn | group lifecycle states; members leaving | P | Y | Y | Y | - | 8 |
| 8.12 | Average group lifetime | group `created_at` to dissolution | P | Y | Y | Y | - | 8 |
| 8.13 | Group revenue / revenue per group | contribution fee transactions carry `group_id` in metadata | Y | ~ | Y | Y | - | 8 |
| 8.14 | Cost per group | no cost source | N | Y* | Y | Y | B input | 8 |
| 8.15 | Group profitability | needs 8.14 | N | Y* | Y | Y | B input | 8 |
| 8.16 | Successful payout rate | payouts succeeded ÷ due | P | Y | Y | Y | - | 8 |

**Group drill-down** (Members → Contributions → Cycles → Money → Reliability → Behaviour → Trust → Revenue → Cost → Profitability): the operational part (members, cycles, health, actions) already exists on the Groups page. `getGroupHealthKPIs`, `getGroupFourTrades`, `community_metrics` and group behaviour/trust data exist as APIs. Revenue is derivable; **Cost and Profitability are blocked** (R-03). Not built in UI.

## 9. Acquisition / distribution (scope limited)

| # | Metric | Definition / source | Src | Calc | UI | Test | Blk | Phase |
|---|---|---|---|---|---|---|---|---|
| 9.1 | Referral rate | referred joiners (`referrals.referred_user_id` set) ÷ new users. Denominator = new users in period. | Y | Y | Y | Y | - | 8 |
| 9.2 | Referral conversion rate | `status` joined/rewarded ÷ invited | Y | Y | Y | Y | - | 8 |
| 9.3 | Organic growth % | new users not in `referrals` ÷ new users. This is "not referred", not a measured organic channel. | P | Y | Y | Y | Df | 8 |

Minimal instrumentation if a true channel is wanted later: one `acquisition_source` column on `profiles` set at signup. Not started (R-04).

## 10. Financial health / company

| # | Metric | Source | Src | Calc | UI | Test | Blk | Phase |
|---|---|---|---|---|---|---|---|---|
| 10.1 | Cash balance | **no company-cash record exists.** Customer wallet balances are custody, not company cash. | N | Y* | Y | Y | B input | 8 |
| 10.2 | Monthly burn | no expense data | N | Y* | Y | Y | B input | 8 |
| 10.3 | Monthly operating expenses | no expense data | N | Y* | Y | Y | B input | 8 |
| 10.4 | Gross margin | needs provider cost | N | Y* | Y | Y | B input | 8 |
| 10.5 | Net margin | needs expenses | N | Y* | Y | Y | B input | 8 |
| 10.6 | Runway | needs cash and burn | N | Y* | Y | Y | B input | 8 |
| 10.7 | Revenue growth | = 4.11 | Y | Y | Y | Y | - | 8 |
| 10.8 | Expense growth | needs expenses | N | Y* | Y | Y | B input | 8 |
| 10.9 | Cost per active user | needs expenses | N | Y* | Y | Y | B input | 8 |
| 10.10 | Break-even point | needs fixed costs and margin | N | Y* | Y | Y | B input | 8 |
| 10.11 | Forecast vs actual | needs a forecast to compare | N | Y* | Y | Y | B input | 8 |

Required input for category 10: monthly figures supplied by the finance owner (cash at bank, operating expenses by line, forecast), imported manually or from accounting records. Format, owner and storage are open decisions.

## Summary count (2026-10-09, counted from the tables above)

Metric rows: **118** across all 10 categories. Shown in the dashboard: **118** (the rest: none). Cross-checked against an independent calculation: **5**. Waiting only for business inputs: **26** (they go live when the figures are entered). Waiting for instrumentation or source data that does not exist: **9**. Deferred for lack of history: **3**.

> **Four operating principles (2026-11-30):** this document's pillars are read through the Matching / Balancing / Risk Management / Trust & Transparency framework — see `docs/CHIUBA_FOUR_PRINCIPLES_OPERATING_FRAMEWORK.md` and register decision D-FP-01 (Part 10 of `docs/CHIUBA_FOUNDER_DECISIONS_AND_POLICY_REGISTER.md`). Its gaps FP-M/B/R/T are launch-readiness items alongside the pillars.
