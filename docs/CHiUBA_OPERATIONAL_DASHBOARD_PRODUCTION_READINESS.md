# CHiUBA Operational Dashboard — Production Readiness

## STATUS: NOT DONE / NOT PRODUCTION-READY

**Last updated:** 2026-10-09, after Phases 0–8.
**Question this document answers:** can CHiUBA honestly call the Operational Dashboard production-ready? **No, not yet.** The dashboard now does what it is supposed to do against the development system, and the build is far more complete than at the start of the work. But the money-safety question "does our ledger agree with the money actually held at VFD?" cannot be answered while the provider is in mock mode, the finance and provider-fee inputs have not been entered, no hosting or deployment exists, and several production behaviours (paging, load, a full live reversal) have been implemented but not proven in a live environment. Each is listed below with what it takes to close.

Companion: `docs/CHiUBA_DASHBOARD_METRIC_INVENTORY.md` (all 118 metrics, each with its definition, source and status).

All work is **uncommitted**. Nothing was pushed or deployed. Five SQL migrations were applied to the **Chiuba-dev** Supabase project only (listed under "Database changes").

---

## 1. What exists now

| Area | State |
|---|---|
| **Command Center** (Overview) | 17 read-only checks grouped as money safety, compliance queues, platform, provider. Each is OK / Attention / Critical / **Unknown**; an unmeasurable check is never shown as OK. Overall status, an attention list, data age on every card, drill-down links. Includes: ledger invariants, reconciliation, suspense (items and account balance vs items), stuck pending, withheld withdrawals, treasury, jobs, system alerts, backend crashes/restarts, metrics freshness, platform state, KYC/AML/fraud/disputes/risk-flag queues, provider. |
| **Health score** | Fixed: missing data is Unknown, stale snapshots are flagged, rates use counts (no 1,000-row cap). |
| **Money operations** | Transaction search (id, reference, type, status, person, amount, date, shareable URL); transaction detail tracing person → ledger entries (with accounts, balanced check) → provider attempts → settlement state → related fee/reversal transactions → admin actions; account ledger with hash-chain verification; suspense queue with assign/refund; platform accounts; settlement batches; reverse / flag / fee-refund actions through the existing permissioned routes. |
| **Reconciliation & treasury** | Open mismatches (most severe first, mock-mode checks labelled), runs, treasury position, reserves, forecasts, accounts, liquidity events, resolve-with-reason. States plainly that the external check is not available in mock mode. |
| **Risk, compliance & KYC** | KYC review (documents, approve/reject), AML cases, STR workflow, fraud flags, disputes, risk flags. AML and STR are restricted by permission (tipping-off protection). |
| **People, trust & Financial Identity** | User search and a user page: wallet, transactions, Trust Engine record and progression, Financial Identity (class, traits, snapshots, evidence), behaviour, capacity, groups, risk, admin history, freeze/unfreeze. Reads existing tables only; no score of its own. |
| **Provider & infrastructure** | Outbound provider-call telemetry (outcome, latency, error) recorded for every provider operation; provider health page; webhook activity (the receipt record was being silently dropped and is fixed); explicit balance fetch; scheduled-jobs page with judged state, run-now, recent failures; built-in crash and restart recording; paging for failed **essential** jobs (RT-09). |
| **Control & security** | `manage_system` required for mutating job/analytics/reconciliation/treasury/financial-identity routes, every attempt audited; restricted reads (AML, STR, audit trail); audit-trail viewer; **MFA** (Supabase TOTP) enforced for admins, default ON in production; **maker-checker** approval for reversals and suspense refunds at or above ₦100,000 (default ON in production); 30-minute idle sign-out; refresh-token rotation bug fixed; search-input injection closed. |
| **Business intelligence** | Executive view and ten category pages (Growth, Group economics, Engagement, Money & scale, Revenue, Unit economics, Transaction quality, Risk & trust, Acquisition, Company health), daily chart, cohort retention matrix, group drill-down from members to profitability, period controls (24h / 7d / 30d / 12 months) with comparison to the previous period, per-metric definition and source, status Verified / Partial / Provisional / Unavailable. Business-inputs page for the figures only a person can supply. |

## 2. Decisions made by engineering (2026-10-09)

| Decision | Reasoning | Verified by |
|---|---|---|
| **TPV** = successful deposit, withdrawal, transfer, contribution, payout, airtime, data, bill. Not fees, refunds, reversals, rewards, Emergency Fund bookkeeping, suspense. | Those excluded rows are consequences or bookkeeping, not new customer money. They added ~20% in dev data. | One list in `lib/tpv.ts` and SQL `ops_tpv_types()`; a test fails if they differ. Dashboard TPV equals an independent scan of raw rows. |
| **Activated user** = first successful deposit. | Read from the transaction record, not a UI event. | `ops_growth`; cross-checked. |
| **Active user** = at least one successful TPV-type transaction in the window (DAU/WAU/MAU). | Financial activity, not app opens (a stated priority). | `ops_user_activity`. |
| **Active group** = status `active` and a contribution paid in the last 30 days. | Uses the real lifecycle status plus actual contribution activity. | `ops_group_summary`. |
| **Gross revenue** = operating-ledger credits for successful fee transactions. | A fee row without a ledger credit is not money kept. The old metric overstated dev revenue (₦244,700 vs ₦4,700). | Cross-checked against raw ledger rows. |
| **Success rate denominator** = all TPV-type transactions created in the period (pending counted as not yet successful). | Conservative; pending and reversed stay visible. | Stated on the metric. |
| **Test data** (users named `ZZ_TEST%`, groups named `ZZ%`) excluded from business metrics. | The dev database is 99% test accounts. None exist in production. | In every SQL function. |
| **Provider telemetry stored in `audit_logs`** (action `provider_call`). | Worked immediately without a new table. A dedicated table with retention is better (item R-26). | Unit and live tests; rows seen in the database. |
| **MFA** via Supabase Auth TOTP, enforced by the JWT `aal2` claim, default ON in production. | No secrets stored by CHiUBA; uses the platform's own factor handling. | Real HTTP and real-browser tests. |
| **Maker-checker** threshold ₦100,000 (production default), 24-hour approvals, state held as audit rows. | Needs no new table and the whole decision is in the audit trail. | Unit and HTTP tests. |

## 3. Changes to previously frozen areas (smallest change, reason, check)

| File | Change | Why | Check |
|---|---|---|---|
| `analytics.ts` | Daily rollup paged; revenue ledger-backed; volume/counts/rates over TPV types only | Row cap; revenue not tied to the ledger; inflated volume | Re-ran the job; history for 35 days recomputed; parity test with SQL |
| `systemIntelligence.ts`, `healthScoring.ts` (new) | Unknown instead of healthy; counts not rows | False healthy states | 14 unit tests |
| `treasury.ts` | Pending inflow/outflow sums read all pages | The 1,000-row cap understated outflows (overstating liquidity) | Treasury suite 6/6 |
| `reconciliation.ts` | `getOpenMismatches` ranks by severity (it sorted alphabetically, putting critical last); `resolveMismatch` throws on failure and records a reason (it reported success even if nothing changed) | Real defects | API test asserts order; route returns 404/500 truthfully |
| `scheduler.ts` | `getSchedulerStatus` reads each job's latest run (it read 1,000 rows, so daily jobs looked as if they never ran); failed essential jobs page admins | Real defect; paging gap | Command Center shows true state |
| `webhooks.ts` | `provider_webhook_received` audit write kept the non-UUID provider reference in metadata (it was dropped) | Webhook activity was invisible | Code + page |
| `payments/PaymentRouter.ts`, `instrument.ts` (new) | Every provider call is timed and recorded; the wrapper returns and throws exactly what the provider does, and a recording failure never affects the call | Provider health was unobservable | 13 unit tests; airtime/data journey suite 12/12 with the wrapper active |
| `eventRegistry.ts`, `notificationTemplates.ts`, `notificationEventMapping.ts`, `events.ts`, `opsAlerts.ts` | New alert event RT-09 (essential job failed) | Paging gap | Registry load checks; event-mapping suite |
| `routes/admin.ts` | AML list, audit trail gated; reversal and suspense refund gated by approvals; user search sanitised; settlement batches limited to 200 | Tipping-off, maker-checker, injection, unbounded list | HTTP end-to-end tests |
| `index.ts`, `middleware/*` | Guard chain moved to `adminGuard.ts` (shared by server and tests); MFA enforcement in `requireAdmin`; crash recording; `SCHEDULER_ENABLED=false` option | Security gaps; observability | End-to-end tests |
| `ops-dashboard` session handling | Rotated refresh token is now saved | The second silent refresh failed and signed the admin out about an hour in | Code review + browser test |

Not touched: ledger RPCs, transaction engine, rules, trust, group payout logic, notification engine.

## 4. Database changes (applied to Chiuba-dev only; none to any other database)

| Migration | Purpose |
|---|---|
| `20261009120000_ops_job_failure_alert_event.sql` | New `event_type` enum value for RT-09 |
| `20261009130000_dashboard_query_indexes.sql` | Indexes `transactions` was missing (created_at, initiator, reference, pending, type/status/created) and for `audit_logs`, `admin_actions`, `profiles`, `fraud_flags` |
| `20261009140000_business_metric_functions.sql` | Eleven read-only `ops_*` aggregation functions, service-role only |
| `20261009150000_business_inputs.sql` | `company_financials`, `marketing_spend`, `provider_cost_rates` (service-role only, RLS on) |
| `20261009160000_business_balances_function.sql` | `ops_balances()` |

They were applied with `supabase db query --linked`, so they are **not recorded in the migration history table** (the history was already out of step: R-22). Before production, apply them through the project's normal process; the indexes should use `CREATE INDEX CONCURRENTLY` on a large table.

## 5. Verification actually performed

| Check | Result |
|---|---|
| Backend `tsc --noEmit` | clean |
| Dashboard `tsc -b` and `vite build` | clean |
| New automated tests (`backend/tests/dashboard`) | 12 files; see the final run in section 6 |
| Cross-checks against independent calculations | TPV, transaction count, new users, gross revenue, treasury: match |
| Real browser (Playwright, real backend, real database) | **38/38 pages** pass as a full-permission admin (no error banners, no console errors, hash-chain verification works). As a limited admin 34/38: the four "failures" are the intended 403s for AML, STR, audit trail and AI findings |
| MFA in a real browser | first sign-in goes to set-up with QR; wrong code refused; right code opens the dashboard; second sign-in asks only for the code; a password-only session is refused and sent back to sign-in |
| Regression suites run | auth, middleware, support, reconciliation (external-partner, unbalanced), treasury, notification event-mapping and lock-screen, airtime/data journey: pass. See section 6 for the rest |

## 6. Final regression run

Run in batches on a 3.9 GB machine.

| Suite | Result |
|---|---|
| `tests/dashboard` (new, 12 files, ~150 tests) | Passed in the last two full runs except one race in the audit-write timing, **fixed** (a refusal is now recorded before the response) and re-verified in its own file (4/4 unit, 15/15 end-to-end) |
| `tests/auth`, `tests/middleware`, `tests/support`, `tests/reconciliation` (external-partner, unbalanced) | 107 passed, 1 skipped, 0 failed |
| `tests/systemIntegration` | 13/13 passed |
| `tests/treasury` | 6/6 passed |
| `tests/notification/event-mapping` and `lock-screen-privacy` | 34/34 passed |
| `tests/utilities/airtime-data-journey` (real HTTP, provider wrapper active) | 12/12 passed |
| `tests/security` | 101/101 passed |
| `tests/utilities` (both files) | 51/51 passed |
| `tests/groupSavings/emergency-fund-debt` | 16/16 passed |
| `tests/notification` (full directory, run under memory pressure) | 12 failures, mostly 60-second timeouts. Re-run file by file: `email-channel` 5/5, `push-receipts-and-money-health` 8/8 (one failure on the first run came from stale pending rows in the shared dev database), `roadmap-remaining-features` 34/36, `roadmap-phase1` 27/31. |
| **R-33 follow-up (2026-10-09): all notification files, one at a time** | After the fixes below: `roadmap-phase1` 31/31, `roadmap-remaining-features` 36/36, `email-channel` 5/5, `push-receipts-and-money-health` 8/8 (twice), `analytics-recording` 3/3 (twice), `dedup-and-replay` 2, `expiry` 2, `lock-screen-privacy` 7, `phase2-needs-wiring` 18, `preferences` 3, `push-tap-and-delivery-hardening` 11, `push-token-release` 8, `quiet-hours` 3, `retry-and-escalation` 3, `suppressions` 2, `worker-crash-recovery` 1, `event-mapping` 27. **Every notification test file passes.** Also `tests/support` 24/24 and the new `paged-read` unit tests 6/6. |

No regression was found in any suite run, and the six failures previously logged as R-33 are fixed (see R-33 below).

## 7. What remains. The reasons it is NOT DONE

Severity: **C** critical (blocks production use) · **H** high · **M** medium · **L** low.

| ID | Sev | Item, impact, current state | Why it remains | Dependency | Required action | Acceptance |
|---|---|---|---|---|---|---|
| R-08 | **C** | **No external reconciliation.** The dashboard cannot say whether the ledger agrees with money held at VFD. The provider runs in mock mode; `getProviderBalance` is only used by the reconciliation provider check; `mfb_mirror` checks itself. Provider health, latency and balance are simulated. | External: no live VFD access | Live VFD credentials, real settlement statements | Wire the live provider (a separate, existing decision); then the provider page, balance and reconciliation provider check become real. Build a statement-vs-ledger comparison | A live balance and statement agree with the ledger on screen, and a deliberate discrepancy is caught |
| R-20 | **C** | **No hosting or deployment** for the backend or the dashboard. `/health` is public and checks only the database. | Infrastructure decision not made | Host choice | Deploy; set `CORS_ALLOWED_ORIGINS`, `NODE_ENV=production`; leave MFA and approvals at their production defaults; extend `/health` to include job freshness | Deployed behind HTTPS; an admin can sign in with MFA; a failed job and a provider failure are visible |
| R-03/04/06 | **H** | **26 metrics need figures only the business can supply**: provider fee schedule (net revenue, margins, cost to serve, group profit), marketing spend (CAC, LTV:CAC, payback), company finances (cash, burn, runway, break-even, forecast vs actual). They show Unavailable with the reason until entered. | Business input. Nothing is estimated | Finance owner | Enter them under Business, Inputs (needs `manage_finance_inputs`, held by super admin) | The category pages show the metrics as numbers and match the owner's own calculation |
| R-27 | **H** | **Paging for failed essential jobs is built but not proven end to end.** The alert event and the database value exist and the unit and mapping tests pass, but no failing job has been run with the scheduler on and real admin push tokens. | Needs a live scheduler plus a device | A real device and push credentials | Force a failure of an essential job in a staging environment and confirm the push arrives, once | An admin's phone receives one alert per failure window |
| R-28 | **H** | **Not load-tested.** Verified against ~15,000 transactions and ~8,600 profiles. SQL aggregation and the new indexes are designed for scale, but query times at millions of rows are unmeasured. | No production-scale data | A staging copy or generated volume | Run the ops_* functions and search with realistic volume; add rollups if any exceeds a second or two | Overview and Business load in under 5 seconds at target volume |
| R-14b | **M** | **Admin tokens live in `localStorage`** (script-readable if the dashboard ever had an XSS flaw). Mitigations in place: helmet headers, MFA, 30-minute idle sign-out, session revocation, CORS allow-list. | An httpOnly-cookie design needs a CSRF scheme and a backend session change | Decision | Move to short-lived tokens in httpOnly cookies, or add a strict Content-Security-Policy on the dashboard host | CSP in place or cookie auth live |
| R-16b | **M** | **Maker-checker is proven at the gate, not through a full live reversal.** Tests prove request, pending, self-approval refused, approval by another admin, and that the retry passes the gate; they do not execute a real supported reversal end to end under approval. | A full run moves ledger money in dev | None | Execute one approved reversal of a small test withdrawal in staging | The reversal completes once and the approval cannot be reused |
| R-18 | **M** | **Crash recording covers the backend process only.** There is no mobile-app crash monitoring and no external error service. | Needs a service choice and credentials | Service choice | Add an error service for the app and backend, or extend recording to the app | A forced error in the app appears in the monitoring tool |
| R-13 | **M** | Reconciliation: full-run runtime over 20 minutes (R-038); test-data noise in two checks (R-039, R-040). Mock-mode structural mismatches are now labelled. In production there is no test data, so the noise is a development problem. | Not started; frozen and slow to verify | None | Apply the same test-exclusion filter to the two checks; profile the slow check | A full run completes in a time the operator can wait, with no test-data criticals |
| R-26 | **M** | Provider telemetry sits in `audit_logs`, with no retention; `scheduler_runs` also grows (about 4,300 rows a day from the every-minute jobs) and no purge was found. | Not built | Migration | Dedicated `provider_calls` table with retention; purge old scheduler runs | Tables stay bounded |
| R-22 | **M** | Migrations above applied outside the tracked history; history was already inconsistent. | Separate rebaseline project | Decision | Apply and record properly in the real environment | Fresh database from migrations equals live |
| R-29 | **M** | Dev database holds ~50 stale **active** test admin rows (from older test suites). Real admin alerts fan out to every active admin, so alerts would hit them. Does not exist in production. | Not part of this work | None | Deactivate the test admin rows | Only real admins are active |
| R-30 | **L** | Metrics that need new data: fraud loss (₦), average completion time, duplicate-attempt rate, geographic/market growth, true acquisition channel. Shown Unavailable with the reason. | Not recorded anywhere | Instrumentation | Record the underlying facts (completion timestamp, blocked-replay counter, loss amount, signup location/source) | Each metric becomes live |
| R-15 | **L** | Trust → outcome correlation (default, retention, balances) not built: almost all users are in the lowest band with little history, so no honest result exists yet. | Needs history | Time | Run the stated method once there are enough users per band | A correlation with sample sizes stated |
| R-31 | **L** | Frontend has no unit tests; checks are the browser scripts in `ops-dashboard/e2e` (manual run). Not tested on phone widths, other browsers, or for accessibility. | Out of scope for this pass | None | Add to CI; test responsive and accessibility | Scripts run in CI |
| R-23 | **L** | `docs/OPS_DASHBOARD_ARCHITECTURE.md` predates this work. | Not updated | None | Replace with this document's section 1 | Doc matches the system |
| R-33 | ~~M~~ **Resolved 2026-10-09** | **Six notification tests that failed before this work. Root causes found and fixed; the first cluster was a real production bug.** See section 7a. | Fixed | n/a | n/a | All 17 notification test files pass when run one at a time | Verified |
| R-32 | **L** | Environment: the development machine's disk was full during the work (a 2.1 GB npm cache was cleared; one write failure truncated `admin.ts` and it was restored from git with its edits re-applied, after which every edit uses a write-then-rename). | Machine, not product | None | Keep free disk space | n/a |

## 7a. R-33 root causes and fixes (2026-10-09)

The six failures looked like timeouts. They were three separate problems.

**1. Scheduled jobs only reached the first 1,000 users (RL-04, RL-03, SR-10, MM-18, SC-09). A real production defect.**
The anniversary/milestone, dormant-account, security-setup, monthly-money-summary and support-SLA jobs each read "all users" (or accounts, or tickets) with one bare query. The database returns at most 1,000 rows per request, silently. With about 8,600 users in the dev database, a job saw an arbitrary first 1,000 and never reached the rest, so the test's own user was often not processed (RL-04 failed on its assertion after about 10 seconds, and SR-10 passed or failed depending on row order, which is why it looked flaky). In production, once there are more than 1,000 users, most users would silently stop receiving milestone, re-engagement, security-reminder and monthly-summary notifications. Each job also made one extra query per row (about 0.5 s each here), so a full run took minutes, which produced the real timeouts for SC-09 and MM-18.

Fix (smallest correct change, behaviour otherwise identical):
- New `lib/pagedRead.ts` (`eachPage`, `readAll`, `chunk`): reads every row in stable-ordered pages and throws if a page fails, so a job fails visibly instead of quietly processing a partial list.
- `anniversaryTracking.ts`, `reengagement.ts`, `securitySetup.ts`, `moneySummary.ts`, `supportIntelligence.ts` now read every row, a page at a time. The per-row "already reminded / already flagged / already sent" lookups became one query per group of 100 (the SLA job now works out breached tickets first, then looks up "already flagged" for all of them at once; the money summary reads a month of ledger entries for 100 accounts per query).
- Each of the first four jobs takes an optional `userIds` / `ownerIds` scope (used by the tests and available for re-running one user). The scheduler calls them with no argument, so production behaviour is unchanged.
- The affected tests now scope the job to their own fixture user. Before, the unscoped job fired milestones for every old fixture sharing today's day-of-month, creating a backlog the test's single `processPendingEvents()` (100 events) could not clear. No assertion was weakened or changed, and no timeout was raised.
- Verified: each of the five tests passes individually; the full `roadmap-phase1` file passes 31/31; `paged-read.test.ts` proves every row of a 2,500-row table is reached and a failed page throws.

**2. Referral-policy tests (two failures): leftover state from an interrupted run.**
The test that switches the one active referral policy restores it in a `finally` block. A run killed in between (a timeout, the machine running out of memory, a manual stop) never reaches that block and leaves a `ZZ_TEST policy switch` policy active (10% on first payout), so the "seeded default" test and the referral-reward test fail on every later run. The seeded policy itself was correct (fixed ₦500 on first contribution); the expectations were not outdated. Several of the interrupted runs in this very session caused it, so the earlier note "fails identically on the original code" was true but incomplete: the original code would fail the same way after any interrupted run.
Fix: a `beforeAll` in `roadmap-remaining-features.test.ts` restores the most recent non-test policy, through the application's own `createReferralRewardPolicy`, and only when the active policy is a leftover `ZZ_TEST` one. It never replaces a real policy. Verified: the file passes 36/36.

**3. Shared notification queue backlog (email-channel, push-receipts, analytics-recording).**
Those tests process the queue once for 50 deliveries and assume theirs is among them. My own earlier unscoped job runs had left about 460 queued deliveries, so theirs was never reached. Fix: a `drainNotification()` helper (next to the existing `drainUntilProcessed`) that drains until none of this notification's deliveries is still due, used by `email-channel` and `analytics-recording`; the backlog was caught up with the repository's own `drain_stale_notification_queue.ts` (it dispatches through the real mock path and deletes nothing).
One more cause in `push-receipts`: receipt rows get `created_at` from the database clock, the job compares against this machine's clock with a minimum age of 0, and the database clock runs a second or more ahead, so a just-created receipt looked like it was in the future and was skipped whenever the test ran fast. Fix: the test setup now marks the receipts as a minute old (production only polls receipts at least 15 minutes old, so skew is irrelevant there). Verified 8/8 twice.

**Left alone, deliberately:** none of the six failures remains unresolved. One caution: the notification tests share one development database and depend on its queue and policy state, so an interrupted run can leave state that fails later runs. The two guards above remove the known cases; an isolated test database would remove the class.

## 8. Corrections to earlier statements

Earlier in this work it was reported that CORS was unrestricted and that session revocation did not exist. The code shows CORS is restricted to `CORS_ALLOWED_ORIGINS` (plus localhost outside production) and device/session revocation exists. Those were stale carry-forward notes.

## 9. The final gate

Production-ready requires, and does not yet have: a live provider so the ledger can be proven against external money (R-08); a deployed, monitored environment (R-20); the business inputs entered (R-03/04/06); paging proven on a real device (R-27); and a load test at target volume (R-28). Until those are closed, the dashboard is **NOT DONE / NOT PRODUCTION-READY**, though it is fit to run against the development system and for review.

---

## Monitoring & Alerts page (added 15 December 2026; PARKED)
A "Monitoring & Alerts" page (`ops-dashboard/src/pages/MonitoringPage.tsx`, route `/system/monitoring`, backend `/admin/monitoring`) exists in source. **It has not been opened in a browser, is not deployed, and no alert reaches a person.** Four decisions are open (durable storage, notification channel, browser verification, Render Free metrics and thresholds): status, dependencies, evidence and approvals are in `docs/CHIUBA_CAPACITY_AND_PERFORMANCE_MONITORING.md` section 11 and in the founder decisions register. Do not count this page toward operational readiness until D2 and D3 are closed.
